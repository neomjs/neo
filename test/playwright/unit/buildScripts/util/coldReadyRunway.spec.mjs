import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';

import {
    COLD_READY_CONTRACT_VERSION,
    COLD_READY_EVIDENCE_SHELF,
    COLD_READY_EXCLUDED_CONTEXT_LABELS,
    COLD_READY_MEANINGFUL_CANDIDATE_CHECKS,
    COLD_READY_RUNWAY_POLICY,
    buildColdReadyReferenceStatesQuery,
    deduplicateCuratedIssues,
    decideMergeComment,
    detectProseBlockers,
    evaluateColdReadyIssue,
    evaluateColdReadyRunway,
    evaluateRunwayObservation,
    nextIssues,
    normalizeGraphqlColdReadyIssue,
    resolveColdReadyCandidates
} from '../../../../../buildScripts/util/contributorStanding.mjs';

const
    REPO_FULL      = 'neomjs/neo',
    REPO_URL       = 'https://github.com/neomjs/neo',
    POST_CUT_AT    = '2026-12-27T12:00:00Z',
    CLAIM_WORKFLOW = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
    MERGE_WORKFLOW = path.resolve(process.cwd(), '.github/workflows/merge-comment.yml');

/**
 * @summary Builds a complete, verified cold-ready issue fixture with optional overrides.
 * @param {Object} [overrides]
 * @returns {Object}
 */
function coldIssue(overrides = {}) {
    return {
        assignees       : [],
        blockedBy       : [],
        blocking        : [],
        body            : 'Reproducible bug with source witness and unit test acceptance criteria.',
        comments        : [],
        created_at      : '2026-12-26T12:00:00Z',
        events          : [],
        id              : 7200000000 + (overrides.number ?? 25001),
        isPrivate       : false,
        labels          : [{name: 'good first issue'}, {name: 'help wanted'}],
        number          : 25001,
        openPullRequests: [],
        repository      : REPO_FULL,
        state           : 'open',
        user            : {id: 100, login: 'neo-gemini-maryam', type: 'User'},
        ...overrides
    }
}

/**
 * @summary Builds a REST-shaped issue comment fixture.
 * @param {String} login
 * @param {String} createdAt
 * @param {String} body
 * @param {Object} [options]
 * @returns {Object}
 */
function issueComment(login, createdAt, body, {association = 'NONE', editsIncomplete, id, type = 'User', updatedAt, userContentEdits, userId} = {}) {
    return {
        author_association: association,
        body,
        created_at        : createdAt,
        id                : id ?? Date.parse(createdAt),
        ...(updatedAt ? {updated_at: updatedAt} : {}),
        ...(Array.isArray(userContentEdits) ? {userContentEdits} : {}),
        ...(editsIncomplete ? {editsIncomplete: true} : {}),
        user              : {id: userId ?? (type === 'Bot' ? 1 : 9001), login, type}
    }
}

/**
 * @summary Builds a live GitHub GraphQL issue node for cold-ready candidate enrichment tests.
 * @param {Object} [overrides]
 * @returns {Object}
 */
function graphqlColdNode({
    assignees   = [],
    blockedBy   = [],
    blockedByHasNext = false,
    blockedByTotal,
    blocking    = [],
    body        = 'Verified reproducible defect.',
    comments    = [],
    commentsHasPrev = false,
    createdAt   = '2026-12-26T12:00:00Z',
    labels      = ['good first issue', 'help wanted'],
    linkedPrs   = [],
    linkedPrsHasNext = false,
    number      = 25014,
    state       = 'OPEN',
    timeline    = []
} = {}) {
    return {
        assignees        : {nodes: assignees, pageInfo: {hasNextPage: false}},
        author           : {__typename: 'User', login: 'neo-gemini-maryam'},
        authorAssociation: 'MEMBER',
        blockedBy        : {
            nodes     : blockedBy,
            pageInfo  : {hasNextPage: blockedByHasNext},
            totalCount: blockedByTotal ?? blockedBy.length
        },
        blocking                      : {nodes: blocking, pageInfo: {hasNextPage: false}, totalCount: blocking.length},
        body,
        closedByPullRequestsReferences: {nodes: linkedPrs, pageInfo: {hasNextPage: linkedPrsHasNext}},
        comments                      : {nodes: comments, pageInfo: {hasPreviousPage: commentsHasPrev}},
        createdAt,
        databaseId                    : 7200000000 + number,
        labels                        : {nodes: labels.map(name => ({name})), pageInfo: {hasNextPage: false}},
        number,
        state,
        timelineItems                 : {nodes: timeline, pageInfo: {hasPreviousPage: false}}
    }
}

/**
 * Specimen issue body containing both a past-tense precedent mention and a prose-only merge dependency.
 */
const BODY_24738 = [
    '## Context',
    'Found while reviewing #24710, which makes the arrow keys of `Neo.tree.List` start from the focused item.',
    '## The choice',
    '- A, recommended: Left and Right start from the focused row, as in `Neo.tree.List` after #24704.',
    '## Related',
    '#24704, #24710, #24152, #24229',
    'unowned-rationale: Ready for a contributor once #24710 is merged, because its helper finds the focused record; maintainers provide planning and review.'
].join('\n\n');

test.describe('cold-ready contributor runway (#24979 / ADR 0043 slice B)', () => {
    test.describe('AC-1: canonical 6-clause predicate, deduplication, #24738/#24757 specimens, truncation and read failures', () => {
        test('counts single-label issues and deduplicates duplicate both-label entries across label queries', () => {
            const
                gfiOnly     = coldIssue({labels: [{name: 'good first issue'}, {name: 'grid'}], number: 25001}),
                hwOnly      = coldIssue({labels: [{name: 'help wanted'}, {name: 'core'}], number: 25002}),
                bothFromGfi = coldIssue({labels: [{name: 'good first issue'}, {name: 'help wanted'}], number: 25003}),
                bothFromHw  = coldIssue({labels: [{name: 'help wanted'}, {name: 'good first issue'}], number: 25003});

            const runway = evaluateColdReadyRunway({
                at   : POST_CUT_AT,
                pages: [
                    {items: [gfiOnly, bothFromGfi], label: 'good first issue', total_count: 2},
                    {items: [hwOnly, bothFromHw], label: 'help wanted', total_count: 2}
                ],
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 15}
            });

            expect(runway.complete).toBe(true);
            expect(runway.state).toBe('complete');
            expect(runway.readyCount).toBe(3);
            expect(runway.readyNumbers).toEqual([25001, 25002, 25003]);
            expect(runway.deduplication).toEqual({distinctCount: 3, duplicateCount: 1, rawCount: 4});
            expect(runway.readyIssues.find(i => i.number === 25001).hasBothCuratedLabels).toBe(false);
            expect(runway.readyIssues.find(i => i.number === 25002).hasBothCuratedLabels).toBe(false);
            expect(runway.readyIssues.find(i => i.number === 25003).hasBothCuratedLabels).toBe(true);
            expect(runway.runway.signal).toBe('low-water')
        });

        test('evaluates 25 or more genuine candidates as healthy non-red runway without triggering refill', () => {
            for (const count of [25, 50]) {
                const issues = Array.from({length: count}, (_, i) =>
                    coldIssue({labels: i % 2 === 0 ? [{name: 'good first issue'}] : [{name: 'good first issue'}, {name: 'help wanted'}], number: 25100 + i})
                );
                const runway = evaluateColdReadyRunway({
                    at        : POST_CUT_AT,
                    issues,
                    repository: REPO_FULL,
                    runner    : {medianMinutes: 18},
                    stock     : {openIssues: 42, openPullRequests: 25}
                });

                expect(runway.complete).toBe(true);
                expect(runway.readyCount).toBe(count);
                expect(runway.runway.signal).toBe('healthy');
                expect(runway.runway.lowWater).toBe(false);
                expect(runway.runway.needsRefill).toBe(false);
                expect(runway.runway.action).toBe('none');
                expect(runway.mutationsPerformed).toBe(0)
            }
        });

        test('excludes closed, PR, uncurated, assigned, open upstream PR, native open blocker, and private/release-critical issues', () => {
            const
                closed     = coldIssue({number: 25201, state: 'closed'}),
                pullReq    = coldIssue({number: 25202, pull_request: {url: 'https://api.github.com/repos/neomjs/neo/pulls/25202'}}),
                uncurated  = coldIssue({labels: [{name: 'bug'}, {name: 'ai'}], number: 25203}),
                assigned   = coldIssue({assignees: [{login: 'alice'}], comments: undefined, events: undefined, number: 25204}),
                openPr     = coldIssue({number: 25205, openPullRequests: [{author: 'bob', isDraft: true, number: 25900, repository: REPO_FULL, state: 'OPEN'}]}),
                forkPrOnly = coldIssue({number: 25206, openPullRequests: [{author: 'bob', number: 7, repository: 'bob/neo', state: 'OPEN'}]}),
                closedPr   = coldIssue({linkedPullRequests: [{author: 'bob', number: 25901, repository: REPO_FULL, state: 'CLOSED'}], number: 25207, openPullRequests: undefined}),
                nativeBlk  = coldIssue({blockedBy: [{number: 24978, repository: REPO_FULL, state: 'OPEN'}], number: 25208}),
                closedBlk  = coldIssue({blockedBy: [{number: 24978, repository: REPO_FULL, state: 'CLOSED'}], number: 25209}),
                privBlk    = coldIssue({blockedBy: [null], number: 25210}),
                relLabel   = coldIssue({labels: [{name: 'good first issue'}, {name: 'release'}], number: 25211}),
                secLabel   = coldIssue({labels: [{name: 'help wanted'}, {name: 'security'}], number: 25212}),
                privFlag   = coldIssue({isPrivate: true, number: 25213}),
                relFlag    = coldIssue({number: 25214, releaseCritical: true}),
                shelfIssue = coldIssue({number: COLD_READY_EVIDENCE_SHELF.number});

            const runway = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [closed, pullReq, uncurated, assigned, openPr, forkPrOnly, closedPr, nativeBlk, closedBlk, privBlk, relLabel, secLabel, privFlag, relFlag, shelfIssue],
                repository: REPO_FULL,
                stock     : {openIssues: 35, openPullRequests: 10}
            });

            expect(runway.complete).toBe(true);
            expect(runway.readyNumbers).toEqual([25206, 25207, 25209]);
            expect(runway.readyCount).toBe(3);

            const reasonOf = num => runway.excludedIssues.find(e => e.number === num)?.reasons;
            expect(reasonOf(25201)).toContain('closed');
            expect(reasonOf(25202)).toContain('pull-request');
            expect(reasonOf(25203)).toContain('not-curated');
            expect(reasonOf(25204)).toContain('assigned');
            expect(reasonOf(25205)).toContain('open-linked-pr');
            expect(reasonOf(25208)).toContain('native-open-blocker');
            expect(reasonOf(25210)).toContain('private-context');
            expect(reasonOf(25211)).toContain('release-critical-context');
            expect(reasonOf(25212)).toContain('private-context');
            expect(reasonOf(25213)).toContain('private-context');
            expect(reasonOf(25214)).toContain('release-critical-context');
            expect(reasonOf(COLD_READY_EVIDENCE_SHELF.number)).toContain('evidence-shelf')
        });

        test('reuses #24978 claim authority: active valid claim excludes, expired/withdrawn/pre-reopen/denied claims do not consume availability', () => {
            const
                activeClaim = coldIssue({
                    comments: [issueComment('alice', '2026-12-27T02:00:00Z', '/claim', {id: 101})],
                    number  : 25301
                }),
                expiredClaim = coldIssue({
                    comments: [issueComment('alice', '2026-12-26T11:00:00Z', '/claim', {id: 102})],
                    number  : 25302
                }),
                withdrawnClaim = coldIssue({
                    comments: [
                        issueComment('alice', '2026-12-27T08:00:00Z', '/claim', {id: 103}),
                        issueComment('alice', '2026-12-27T09:00:00Z', '/unclaim', {id: 104})
                    ],
                    number  : 25303
                }),
                proseWithdrawn = coldIssue({
                    comments: [
                        issueComment('bob', '2026-12-27T08:00:00Z', "I'd like to work on this.", {id: 105}),
                        issueComment('bob', '2026-12-27T09:00:00Z', "I'm stepping back from this one.", {id: 106})
                    ],
                    number  : 25304
                }),
                preReopenClaim = coldIssue({
                    comments: [issueComment('carol', '2026-12-27T08:00:00Z', '/claim', {id: 107})],
                    events  : [{created_at: '2026-12-27T10:00:00Z', event: 'reopened'}],
                    number  : 25305
                }),
                extendedClaim = coldIssue({
                    comments: [
                        issueComment('dave', '2026-12-26T10:30:00Z', '/claim', {id: 108}),
                        issueComment('neo-opus-ada', '2026-12-27T09:00:00Z', '/extend-claim @dave until 2026-12-28T12:00:00Z', {association: 'MEMBER', id: 109})
                    ],
                    number  : 25306
                }),
                editedIntoClaim = coldIssue({
                    comments: [issueComment('eve', '2026-12-26T10:30:00Z', '/claim', {
                        id              : 110,
                        updatedAt       : '2026-12-27T10:00:00Z',
                        userContentEdits: [
                            {diff: 'Nice idea', editedAt: '2026-12-26T10:30:00Z'},
                            {diff: '/claim', editedAt: '2026-12-27T10:00:00Z'}
                        ]
                    })],
                    number  : 25307
                });

            const runway = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [activeClaim, expiredClaim, withdrawnClaim, proseWithdrawn, preReopenClaim, extendedClaim, editedIntoClaim],
                repository: REPO_FULL,
                stock     : {openIssues: 35, openPullRequests: 10}
            });

            expect(runway.complete).toBe(true);
            expect(runway.readyNumbers).toEqual([25302, 25303, 25304, 25305]);
            expect(runway.excludedIssues.map(e => [e.number, e.reasons])).toEqual([
                [25301, ['active-claim']],
                [25306, ['active-claim']],
                [25307, ['active-claim']]
            ])
        });

        test('retains #24757 specimen: denied capacity-cap claim does not consume availability; subsequent valid claim does', () => {
            const
                deniedClaim = issueComment('2300031984', '2026-12-25T11:00:46Z', 'I would like to claim this issue.\n\n**Plan**...', {
                    association: 'NONE', id: 8064145693, userId: 2300031984
                }),
                botRefusal = issueComment('github-actions[bot]', '2026-12-25T11:01:13Z', [
                    'Thanks, @2300031984! You already hold #24756. From five merged pull requests you can hold two at once. Please claim this again once a slot opens.',
                    '',
                    '<sub>An automatic reply. [How claims work](https://github.com/neomjs/neo/blob/dev/CONTRIBUTING.md)</sub>',
                    '<!-- claim-responder:@2300031984 -->',
                    '<!-- claim-refused:8064145693 -->'
                ].join('\n'), {association: 'CONTRIBUTOR', id: 8064154628, type: 'Bot'}),
                tadaClaim = issueComment('tadatrolai', '2026-12-25T11:08:27Z', 'Claiming this one — will wire afterSetFilterBy.', {
                    association: 'CONTRIBUTOR', id: 8064300360, userId: 49409904
                });

            // 1. After the first claimant was refused at capacity (11:05Z), the issue MUST remain cold-ready
            const afterDenial = evaluateColdReadyIssue(coldIssue({
                comments: [deniedClaim, botRefusal],
                number  : 24757
            }), {at: '2026-12-25T11:05:00Z', repository: REPO_FULL});

            expect(afterDenial.ready).toBe(true);
            expect(afterDenial.status).toBe('ready');
            expect(afterDenial.reasons).toEqual([]);

            // 1b. Same specimen arriving via GitHub GraphQL (where bot login is 'github-actions' without '[bot]')
            const gqlNormalized = normalizeGraphqlColdReadyIssue(graphqlColdNode({
                comments: [
                    {
                        author           : {__typename: 'User', databaseId: 2300031984, login: '2300031984'},
                        authorAssociation: 'NONE',
                        body             : deniedClaim.body,
                        createdAt        : deniedClaim.created_at,
                        databaseId       : deniedClaim.id,
                        updatedAt        : deniedClaim.created_at,
                        userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
                    },
                    {
                        author           : {__typename: 'Bot', login: 'github-actions'},
                        authorAssociation: 'CONTRIBUTOR',
                        body             : botRefusal.body,
                        createdAt        : botRefusal.created_at,
                        databaseId       : botRefusal.id,
                        updatedAt        : botRefusal.created_at,
                        userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
                    }
                ],
                number  : 24757
            }), {repository: REPO_FULL});

            const afterDenialGql = evaluateColdReadyIssue(gqlNormalized, {at: '2026-12-25T11:05:00Z', repository: REPO_FULL});
            expect(afterDenialGql.ready).toBe(true);

            // 2. Once a later contributor posts a live valid claim (11:08:30Z, before bot assignment), the issue is excluded
            const afterValidClaim = evaluateColdReadyIssue(coldIssue({
                comments: [deniedClaim, botRefusal, tadaClaim],
                number  : 24757
            }), {at: '2026-12-25T11:08:30Z', repository: REPO_FULL});

            expect(afterValidClaim.ready).toBe(false);
            expect(afterValidClaim.status).toBe('excluded');
            expect(afterValidClaim.reasons).toEqual(['active-claim'])
        });

        test('retains #24738 specimen: prose-only blocker excludes until wired/merged without false-positive on #24704', () => {
            // detectProseBlockers must match the wait-dependency phrase and ignore the past-tense precedent phrase
            const detected = detectProseBlockers(BODY_24738, {excludeNumber: 24738, repository: REPO_FULL});
            expect(detected.map(entry => entry.number)).toEqual([24710]);

            // Quoted and fenced-code dependency phrases are ignored
            expect(detectProseBlockers('> blocked by #999\n```\ndepends on #888\n```\n`waiting on #777`', {excludeNumber: 24738, repository: REPO_FULL})).toEqual([]);

            // 1. When native blockedBy is empty and the prose dependency is still open -> excluded, flagged for native repair
            const proseOpen = evaluateColdReadyIssue(coldIssue({
                blockedBy: [],
                body     : BODY_24738,
                labels   : [{name: 'help wanted'}, {name: 'bug'}],
                number   : 24738
            }), {at: '2026-12-25T10:25:00Z', referenceStates: {'#24710': 'OPEN'}, repository: REPO_FULL});

            expect(proseOpen.ready).toBe(false);
            expect(proseOpen.status).toBe('excluded');
            expect(proseOpen.reasons).toContain('prose-open-blocker');
            expect(proseOpen.needsNativeBlockerRepair).toBe(true);

            // 2. Without referenceStates, an unwired prose dependency fails closed (never counted as ready)
            const proseUnverified = evaluateColdReadyIssue(coldIssue({
                blockedBy: [],
                body     : BODY_24738,
                labels   : [{name: 'help wanted'}],
                number   : 24738
            }), {at: '2026-12-25T10:25:00Z', repository: REPO_FULL});

            expect(proseUnverified.ready).toBe(false);
            expect(proseUnverified.status).toBe('excluded');
            expect(proseUnverified.reasons).toContain('prose-unverified-blocker');
            expect(proseUnverified.needsNativeBlockerRepair).toBe(true);

            // 3. Once repaired in place via native blockedBy (OPEN) -> excluded as native-open-blocker
            const nativeWiredOpen = evaluateColdReadyIssue(coldIssue({
                blockedBy: [{number: 24710, repository: REPO_FULL, state: 'OPEN'}],
                body     : BODY_24738,
                labels   : [{name: 'help wanted'}],
                number   : 24738
            }), {at: '2026-12-25T10:25:00Z', repository: REPO_FULL});

            expect(nativeWiredOpen.ready).toBe(false);
            expect(nativeWiredOpen.reasons).toContain('native-open-blocker');
            expect(nativeWiredOpen.needsNativeBlockerRepair).toBe(false);

            // 4. After the dependency merges (either native CLOSED blocker OR verified referenceStates MERGED) -> cold-ready!
            const afterNativeClosed = evaluateColdReadyIssue(coldIssue({
                blockedBy: [{number: 24710, repository: REPO_FULL, state: 'CLOSED'}],
                body     : BODY_24738,
                labels   : [{name: 'help wanted'}],
                number   : 24738
            }), {at: '2026-12-25T23:00:00Z', repository: REPO_FULL});
            expect(afterNativeClosed.ready).toBe(true);

            const afterRefMerged = evaluateColdReadyIssue(coldIssue({
                blockedBy: [],
                body     : BODY_24738,
                labels   : [{name: 'help wanted'}],
                number   : 24738
            }), {at: '2026-12-25T23:00:00Z', referenceStates: {'neomjs/neo#24710': 'MERGED'}, repository: REPO_FULL});
            expect(afterRefMerged.ready).toBe(true)
        });

        test('detectProseBlockers handles colon/markdown blocker wordings and skips negated forms', () => {
            const nums = body => detectProseBlockers(body, {excludeNumber: 99999, repository: REPO_FULL}).map(entry => entry.number);

            // Colon and markdown-emphasized blocker wordings are detected
            expect(nums('Blocked by: #12')).toEqual([12]);
            expect(nums('**Blocked by** #12')).toEqual([12]);
            expect(nums('**Blocked by:** #12')).toEqual([12]);
            expect(nums('**Blocked by**: #12')).toEqual([12]);
            expect(nums('__Blocked by__ #12')).toEqual([12]);
            expect(nums('Depends on: #12 and #13')).toEqual([12, 13]);
            expect(nums('Start once #24801 is merged.')).toEqual([24801]);
            expect(nums('Not until #24801 is merged.')).toEqual([24801]);

            // Negated forms are never falsely detected as blockers
            expect(nums("This isn't blocked by #12")).toEqual([]);
            expect(nums('This isn\u2019t blocked by #12')).toEqual([]);
            expect(nums('This is not blocked by #12')).toEqual([]);
            expect(nums('This is no longer blocked by #12')).toEqual([]);
            expect(nums("This isn't **blocked by** #12")).toEqual([]);
            expect(nums("Doesn't depend on #12")).toEqual([]);
            expect(nums('Does not require #12 to be merged')).toEqual([]);
            expect(nums('Unblocked by #12')).toEqual([])
        });

        test('preserves unknown on pagination truncation, incomplete metadata, and read failures (never counts unknown as ready)', () => {
            const validOne = coldIssue({number: 25401});

            // 1. Search pagination truncation (total_count > items.length)
            const truncatedCount = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                pages     : [{items: [validOne], label: 'good first issue', total_count: 52}],
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 10}
            });
            expect(truncatedCount.complete).toBe(false);
            expect(truncatedCount.state).toBe('unknown');
            expect(truncatedCount.readyCount).toBeNull();
            expect(truncatedCount.unknownReasons).toContain('pagination-truncated');
            expect(truncatedCount.runway.signal).toBe('hold-unknown');
            expect(truncatedCount.runway.capacityAllowsRefill).toBe(false);

            // 2. GraphQL pageInfo.hasNextPage: true
            const hasNextPage = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                pages     : [{nodes: [validOne], pageInfo: {hasNextPage: true}}],
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 10}
            });
            expect(hasNextPage.state).toBe('unknown');
            expect(hasNextPage.readyCount).toBeNull();
            expect(hasNextPage.unknownReasons).toContain('pagination-truncated');

            // 3. GitHub Search incomplete_results: true
            const incompleteSearch = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                pages     : [{incomplete_results: true, items: [validOne]}],
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 10}
            });
            expect(incompleteSearch.state).toBe('unknown');
            expect(incompleteSearch.readyCount).toBeNull();
            expect(incompleteSearch.unknownReasons).toContain('incomplete-results');

            // 4. Read failure
            const readFailed = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [],
                readError : new Error('GitHub API 503'),
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 10}
            });
            expect(readFailed.state).toBe('unknown');
            expect(readFailed.readyCount).toBeNull();
            expect(readFailed.unknownReasons).toContain('read-failure');

            // 5. Per-issue incomplete metadata (missing blockedBy, truncated comments, editsIncomplete) never counts as ready
            const
                missingBlockers = coldIssue({blockedBy: undefined, number: 25402}),
                truncatedBlks   = coldIssue({blockedBy: {nodes: [], pageInfo: {hasNextPage: true}, totalCount: 3}, number: 25403}),
                editsIncomplete = coldIssue({
                    comments: [issueComment('alice', '2026-12-27T10:00:00Z', '/claim', {editsIncomplete: true, id: 501})],
                    number  : 25404
                }),
                commentsTrunc   = coldIssue({commentsIncomplete: true, number: 25405});

            const perIssueUnknown = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [validOne, missingBlockers, truncatedBlks, editsIncomplete, commentsTrunc],
                repository: REPO_FULL,
                stock     : {openIssues: 40, openPullRequests: 10}
            });

            expect(perIssueUnknown.complete).toBe(false);
            expect(perIssueUnknown.state).toBe('unknown');
            expect(perIssueUnknown.readyCount).toBeNull();
            expect(perIssueUnknown.readyNumbers).toEqual([25401]);
            expect(perIssueUnknown.unknownIssues.map(u => u.number)).toEqual([25402, 25403, 25404, 25405]);
            expect(perIssueUnknown.runway.signal).toBe('hold-unknown')
        });
    });

    test.describe('AC-3: red queue guard (>25 PRs), projected edge, runner hold, unknown hold, non-red low-water shelf-first', () => {
        test('holds discretionary refill when red (>25 PRs or the projected edge) even at 0 cold-ready', () => {
            const cases = [
                {expectedReason: 'prs-ceiling-exceeded',           openIssues: 40, openPullRequests: 26},
                {expectedReason: 'projected-prs-ceiling-exceeded', openIssues: 40, openPullRequests: 25, plannedNewPullRequests: 1}
            ];

            for (const c of cases) {
                const runway = evaluateColdReadyRunway({
                    at        : POST_CUT_AT,
                    issues    : [],
                    repository: REPO_FULL,
                    stock     : {
                        openIssues      : c.openIssues,
                        openPullRequests: c.openPullRequests,
                        ...(c.plannedNewPullRequests !== undefined ? {plannedNewPullRequests: c.plannedNewPullRequests} : {})
                    }
                });

                expect(runway.complete).toBe(true);
                expect(runway.readyCount).toBe(0);
                expect(runway.stock.state).toBe('red');
                expect(runway.stock.redReasons).toContain(c.expectedReason);
                expect(runway.runway.signal).toBe('drain-red');
                expect(runway.runway.action).toBe('drain');
                expect(runway.runway.capacityAllowsRefill).toBe(false);
                expect(runway.runway.needsRefill).toBe(false);
                expect(runway.runway.lowWater).toBe(false);
                expect(runway.runway.belowLowWater).toBe(true);
                expect(runway.runway.evidenceShelfFirst).toBe(false);
                expect(runway.runway.captureShelfOnRed).toEqual(COLD_READY_EVIDENCE_SHELF);
                expect(runway.runway.recommendedRefillRange).toEqual({max: 0, min: 0})
            }
        });

        test('300 open issues with 10 open PRs are non-red, and four free tickets call for 1 to 4 more', () => {
            const runway = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : Array.from({length: 4}, (_, i) => coldIssue({number: 25100 + i})),
                repository: REPO_FULL,
                stock     : {openIssues: 300, openPullRequests: 10}
            });

            expect(runway.stock.state).toBe('non-red');
            expect(runway.stock.openIssues).toBe(300);
            expect(runway.runway.signal).toBe('low-water');
            expect(runway.runway.capacityAllowsRefill).toBe(true);
            expect(runway.runway.lowWater).toBe(true);
            expect(runway.runway.action).toBe('refill-from-evidence-shelf');
            expect(runway.runway.evidenceShelfFirst).toBe(true);
            expect(runway.runway.evidenceShelf).toEqual(COLD_READY_EVIDENCE_SHELF);
            expect(runway.runway.recommendedRefillRange).toEqual({max: 4, min: 1});
            expect(runway.runway.isQuota).toBe(false);
            expect(runway.runway.promoteOnlyThroughExplicitTriage).toBe(true);
            expect(runway.runway.meaningfulCandidateChecks).toEqual(COLD_READY_MEANINGFUL_CANDIDATE_CHECKS)
        });

        test('five free tickets are enough, and so are forty', () => {
            for (const length of [5, 40]) {
                const {runway} = evaluateColdReadyRunway({
                    at        : POST_CUT_AT,
                    issues    : Array.from({length}, (_, i) => coldIssue({number: 25100 + i})),
                    repository: REPO_FULL,
                    runner    : {medianMinutes: 12, sampleSize: 12},
                    stock     : {openIssues: 188, openPullRequests: 10}
                });

                expect([runway.signal, runway.action, runway.needsRefill], `${length} free`).toEqual(['healthy', 'none', false]);
                expect(runway.recommendedRefillRange).toEqual({max: 0, min: 0})
            }
        });

        test('non-red low-water (<5) prioritizes evidence shelf #24968 toward the 5–8 band (not quota) and respects runner >30m hold', () => {
            const lowWater = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [coldIssue({number: 25501}), coldIssue({number: 25502})],
                repository: REPO_FULL,
                runner    : {medianMinutes: 20, sampleSize: 12},
                stock     : {openIssues: 40, openPullRequests: 15}
            });

            expect(lowWater.readyCount).toBe(2);
            expect(lowWater.runway.signal).toBe('low-water');
            expect(lowWater.runway.lowWater).toBe(true);
            expect(lowWater.runway.action).toBe('refill-from-evidence-shelf');
            expect(lowWater.runway.evidenceShelfFirst).toBe(true);
            expect(lowWater.runway.recommendedRefillRange).toEqual({max: 6, min: 3});

            // Runner median > 30 min holds discretionary refill even when stock is non-red
            const runnerRed = evaluateColdReadyRunway({
                at        : POST_CUT_AT,
                issues    : [coldIssue({number: 25501})],
                repository: REPO_FULL,
                runner    : {medianMinutes: 31, sampleSize: 12},
                stock     : {openIssues: 40, openPullRequests: 15}
            });
            expect(runnerRed.runner.state).toBe('red');
            expect(runnerRed.runway.signal).toBe('hold-runner-pressure');
            expect(runnerRed.runway.capacityAllowsRefill).toBe(false);
            expect(runnerRed.runway.lowWater).toBe(false);

            // Unknown stock or unknown runner telemetry fails closed
            for (const opts of [
                {stock: undefined},
                {stock: {error: 'timeout'}},
                {stock: {openIssues: 40, openPullRequests: 15, stale: true}},
                {runner: {medianMinutes: 15, stale: true}, stock: {openIssues: 40, openPullRequests: 15}},
                {runner: {error: 'unavailable'}, stock: {openIssues: 40, openPullRequests: 15}}
            ]) {
                const held = evaluateColdReadyRunway({at: POST_CUT_AT, issues: [coldIssue({number: 25501})], repository: REPO_FULL, ...opts});
                expect(held.runway.signal).toBe('hold-unknown');
                expect(held.runway.capacityAllowsRefill).toBe(false);
                expect(held.runway.needsRefill).toBe(false)
            }
        });

        test('resolveColdReadyCandidates performs zero mutations, omits -linked:pr so closed-PR issues stay ready, and resolves prose blockers in one batched query', async () => {
            const
                writeAttempted = [],
                searchQueries  = [],
                graphqlQueries = [];

            const nodesByNumber = new Map([
                [25601, graphqlColdNode({labels: ['good first issue', 'help wanted'], number: 25601})],
                [25602, graphqlColdNode({
                    labels   : ['good first issue'],
                    linkedPrs: [{author: {__typename: 'User', login: 'former-dev'}, number: 25901, repository: {nameWithOwner: REPO_FULL}, state: 'CLOSED'}],
                    number   : 25602
                })],
                [25603, graphqlColdNode({body: 'Start once #24801 is merged.', labels: ['help wanted'], number: 25603})],
                [25604, graphqlColdNode({body: 'Blocked by: #24802', labels: ['help wanted'], number: 25604})],
                [25605, graphqlColdNode({body: '**Blocked by** #24803', labels: ['help wanted'], number: 25605})],
                [25606, graphqlColdNode({body: 'Blocked by: #24804', labels: ['help wanted'], number: 25606})],
                [25607, graphqlColdNode({body: "This isn't blocked by #24803", labels: ['help wanted'], number: 25607})],
                [24738, graphqlColdNode({body: BODY_24738, labels: ['help wanted'], number: 24738})]
            ]);

            const refStatesByNumber = new Map([
                [24710, {__typename: 'PullRequest', state: 'OPEN'}],
                [24801, {__typename: 'PullRequest', state: 'MERGED'}],
                [24802, {__typename: 'Issue', state: 'CLOSED'}],
                [24803, {__typename: 'Issue', state: 'OPEN'}],
                [24804, null]
            ]);

            const github = {
                graphql: async (query, vars) => {
                    graphqlQueries.push({query, vars});
                    if (query.includes('ColdReadyCandidates')) {
                        const repoObj = {isPrivate: false};
                        for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                            repoObj[m[1]] = nodesByNumber.get(Number(m[2])) ?? null
                        }
                        return {repository: repoObj}
                    }
                    if (query.includes('ColdReadyReferenceStates')) {
                        const repoObj = {isPrivate: false};
                        for (const m of query.matchAll(/(ref_\d+):\s*issueOrPullRequest\(number:\s*(\d+)\)/g)) {
                            repoObj[m[1]] = refStatesByNumber.get(Number(m[2])) ?? null
                        }
                        return {repository: repoObj}
                    }
                    throw new Error(`Unexpected GraphQL query: ${query}`)
                },
                rest: {
                    issues: {
                        addAssignees : async () => { writeAttempted.push('addAssignees') },
                        create       : async () => { writeAttempted.push('issues.create') },
                        createComment: async () => { writeAttempted.push('createComment') }
                    },
                    pulls : {
                        create: async () => { writeAttempted.push('pulls.create') }
                    },
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            searchQueries.push(q);
                            if (q.includes('help appreciated')) {
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                            return {
                                data: {
                                    incomplete_results: false,
                                    items             : q.includes('good first issue')
                                        ? [{number: 25601}, {number: 25602}]
                                        : [{number: 25601}, {number: 25603}, {number: 25604}, {number: 25605}, {number: 25606}, {number: 25607}, {number: 24738}],
                                    total_count       : q.includes('good first issue') ? 2 : 7
                                }
                            }
                        }
                    }
                }
            };

            const result = await resolveColdReadyCandidates({
                at   : POST_CUT_AT,
                github,
                owner: 'neomjs',
                repo : 'neo',
                stock: {openIssues: 40, openPullRequests: 12}
            });

            // Search queries omit -linked:pr so Clause 4 alone decides open vs closed linked PRs
            expect(searchQueries).toEqual([
                'repo:neomjs/neo is:issue is:open label:"good first issue" no:assignee',
                'repo:neomjs/neo is:issue is:open label:"help wanted" no:assignee',
                'repo:neomjs/neo is:issue is:open label:"help appreciated" no:assignee'
            ]);
            expect(searchQueries.join(' ')).not.toContain('linked');

            // One batched ColdReadyReferenceStates query resolves every referenced blocker number
            const refQueries = graphqlQueries.filter(entry => entry.query.includes('ColdReadyReferenceStates'));
            expect(refQueries).toHaveLength(1);
            expect(refQueries[0].query).toBe(buildColdReadyReferenceStatesQuery([24710, 24801, 24802, 24803, 24804]));

            expect(writeAttempted).toEqual([]);
            expect(result.mutationsPerformed).toBe(0);
            expect(result.complete).toBe(true);
            // Admitted: 25601 (clean), 25602 (closed PR only), 25603 (merged PR blocker), 25604 (closed issue blocker), 25607 (negated blocker)
            expect(result.readyNumbers).toEqual([25601, 25602, 25603, 25604, 25607]);
            // Excluded: 24738 (open PR blocker), 25605 (open issue blocker), 25606 (null/missing ref fails closed)
            expect(result.excludedIssues.map(e => [e.number, e.reasons])).toEqual([
                [24738, ['prose-open-blocker']],
                [25605, ['prose-open-blocker']],
                [25606, ['prose-unverified-blocker']]
            ]);
            expect(result.deduplication).toEqual({distinctCount: 8, duplicateCount: 1, rawCount: 9});

            // Truncated second page returns unknown (never ready)
            const truncated = await resolveColdReadyCandidates({
                at    : POST_CUT_AT,
                github: {
                    graphql: async () => { throw new Error('must not enrich truncated search') },
                    rest   : {
                        search: {
                            issuesAndPullRequests: async () => ({
                                data: {incomplete_results: false, items: [{number: 25601}], total_count: 80}
                            })
                        }
                    }
                },
                maxSearchPages: 1,
                owner         : 'neomjs',
                repo          : 'neo'
            });
            expect(truncated.state).toBe('unknown');
            expect(truncated.readyCount).toBeNull();
            expect(truncated.readyNumbers).toEqual([]);
            expect(truncated.unknownReasons).toContain('pagination-truncated')
        });
    });

    test.describe('AC-2: one shared predicate reused by claim-responder.yml findCandidates and contributorStanding.mjs / merge-comment.yml', () => {
        test('claim-responder.yml findCandidates filters via contributorStanding cold-ready predicate (excludes #24738/claimed/blocked/PR, keeps #24757)', async () => {
            const
                raw    = fs.readFileSync(CLAIM_WORKFLOW, 'utf8'),
                script = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                run    = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
                posted = [],
                warns  = [];

            // Outside contributor runs /claim on an uncurated issue -> responder invokes findCandidates to offer alternatives
            const
                slashClaim = issueComment('newcomer', '2026-12-27T12:00:00Z', '/claim', {id: 9010, userId: 4010}),
                target     = {
                    assignees         : [],
                    author_association: 'MEMBER',
                    body              : 'Internal maintenance task.',
                    created_at        : '2026-12-26T10:00:00Z',
                    labels            : [{name: 'ai'}, {name: 'enhancement'}],
                    number            : 24463,
                    state             : 'open',
                    user              : {id: 100, login: 'neo-opus-ada', type: 'User'}
                };

            const deniedComment = {
                author           : {__typename: 'User', databaseId: 2300031984, login: '2300031984'},
                authorAssociation: 'NONE',
                body             : 'I would like to claim this issue.',
                createdAt        : '2026-12-27T11:00:00Z',
                databaseId       : 8064145693,
                updatedAt        : '2026-12-27T11:00:00Z',
                userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
            };
            const botDenial = {
                author           : {__typename: 'Bot', login: 'github-actions'},
                authorAssociation: 'CONTRIBUTOR',
                body             : 'Thanks, @2300031984! You already hold #24756.\n\n<!-- claim-responder:@2300031984 -->\n<!-- claim-refused:8064145693 -->',
                createdAt        : '2026-12-27T11:01:00Z',
                databaseId       : 8064154628,
                updatedAt        : '2026-12-27T11:01:00Z',
                userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
            };
            const liveClaimNow    = new Date(Date.now() - 60 * 60 * 1000).toISOString();
            const activeClaimNode = {
                author           : {__typename: 'User', databaseId: 7777, login: 'busy-dev'},
                authorAssociation: 'NONE',
                body             : '/claim',
                createdAt        : liveClaimNow,
                databaseId       : 8064999999,
                updatedAt        : liveClaimNow,
                userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
            };

            const nodesByNumber = new Map([
                [24738, graphqlColdNode({body: BODY_24738, labels: ['good first issue', 'help wanted'], number: 24738})],
                [24757, graphqlColdNode({comments: [deniedComment, botDenial], labels: ['good first issue', 'help wanted'], number: 24757})],
                [25011, graphqlColdNode({blockedBy: [{number: 24978, repository: {isPrivate: false, nameWithOwner: REPO_FULL}, state: 'OPEN'}], labels: ['good first issue'], number: 25011})],
                [25012, graphqlColdNode({comments: [activeClaimNode], labels: ['good first issue'], number: 25012})],
                [25013, graphqlColdNode({labels: ['good first issue'], linkedPrs: [{author: {__typename: 'User', login: 'pr-dev'}, number: 25999, repository: {nameWithOwner: REPO_FULL}, state: 'OPEN'}], number: 25013})],
                [25014, graphqlColdNode({labels: ['good first issue'], number: 25014})]
            ]);

            const github = {
                graphql: async query => {
                    if (query.includes('ColdReadyCandidates')) {
                        const repoObj = {isPrivate: false};
                        for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                            repoObj[m[1]] = nodesByNumber.get(Number(m[2])) ?? null
                        }
                        return {repository: repoObj}
                    }
                    return {repository: {issue: {closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                },
                paginate: async fn => {
                    if (fn === github.rest.issues.listComments) return [slashClaim];
                    return []
                },
                rest: {
                    issues: {
                        createComment: async args => { posted.push(args); return {data: {}} },
                        get          : async () => ({data: target}),
                        listComments : Symbol('listComments'),
                        listEvents   : Symbol('listEvents'),
                        listForRepo  : Symbol('listForRepo')
                    },
                    repos : {
                        getCollaboratorPermissionLevel: async () => ({data: {permission: 'none'}}),
                        getContent                    : async ({path: file}) => {
                            const payloads = {
                                'contributors/paused.json': '[]',
                                'contributors/policy.json': JSON.stringify({
                                    schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
                                    maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
                                    offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
                                }),
                                'contributors/regulars.json': '[]'
                            };
                            if (Object.hasOwn(payloads, file)) return {data: {content: Buffer.from(payloads[file]).toString('base64'), encoding: 'base64'}};
                            throw Object.assign(new Error('404'), {status: 404})
                        }
                    },
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            if (q.startsWith('org:')) return {data: {incomplete_results: false, items: [], total_count: 0}};
                            return {
                                data: {
                                    incomplete_results: false,
                                    items             : [24738, 24757, 25011, 25012, 25013, 25014].map(number => ({number})),
                                    total_count       : 6
                                }
                            }
                        }
                    }
                }
            };

            const prev = process.env.GITHUB_WORKSPACE;
            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                await run(github, {eventName: 'issue_comment', payload: {action: 'created', comment: slashClaim, issue: {number: 24463}}, repo: {owner: 'neomjs', repo: 'neo'}}, {
                    info   : () => {},
                    warning: msg => warns.push(msg)
                })
            } finally {
                if (prev === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prev
            }

            expect(warns).toEqual([]);
            expect(posted).toHaveLength(1);
            expect(posted[0].body).toContain('#24757');
            expect(posted[0].body).toContain('#25014');
            expect(posted[0].body).not.toContain('#24738');
            expect(posted[0].body).not.toContain('#25011');
            expect(posted[0].body).not.toContain('#25012');
            expect(posted[0].body).not.toContain('#25013')
        });

        test('contributorStanding nextIssues / decideMergeComment reuses the same predicate and never recommends prose-blocked #24738 or unknown reads', () => {
            const
                pr = {
                    author_association: 'CONTRIBUTOR',
                    merged            : true,
                    merged_at         : POST_CUT_AT,
                    number            : 24732,
                    user              : {id: 4242, login: 'Outside-Dev', type: 'User'}
                },
                blocked24738 = coldIssue({body: BODY_24738, labels: [{name: 'help wanted'}, {name: 'accessibility'}], number: 24738}),
                ready24757   = coldIssue({
                    comments: [
                        issueComment('2300031984', '2026-12-27T11:00:00Z', 'I would like to claim this issue.', {id: 8064145693}),
                        issueComment('github-actions[bot]', '2026-12-27T11:01:00Z', 'Thanks, @2300031984! You already hold #24756.\n<!-- claim-responder:@2300031984 -->\n<!-- claim-refused:8064145693 -->', {id: 8064154628, type: 'Bot'})
                    ],
                    labels: [{name: 'good first issue'}, {name: 'help wanted'}, {name: 'core'}],
                    number: 24757
                }),
                assignedOne  = coldIssue({assignees: [{login: 'alice'}], labels: [{name: 'good first issue'}], number: 25701});

            // 1. Prose-blocked issue alone -> never recommended; falls back honestly to empty Engine prompt
            const onlyBlocked = decideMergeComment({
                at          : POST_CUT_AT,
                candidates  : [blocked24738, assignedOne],
                closedLabels: ['accessibility'],
                mergedBefore: 1,
                pullRequest : pr,
                repoUrl     : REPO_URL
            });
            expect(onlyBlocked.body).not.toContain('#24738');
            expect(onlyBlocked.body).not.toContain('#25701');
            expect(onlyBlocked.body).toContain('No unclaimed curated Engine issues were found.');

            // 2. Duplicate ready candidate across both label queries + prose-blocked candidate -> suggests the ready candidate once, omits the blocked one
            const mixed = decideMergeComment({
                at          : POST_CUT_AT,
                candidates  : [blocked24738, ready24757, {...ready24757}, assignedOne],
                closedLabels: ['core'],
                mergedBefore: 1,
                pullRequest : pr,
                repoUrl     : REPO_URL
            });
            expect(mixed.body).toContain('#24757 (also `core`) is open and unclaimed');
            expect(mixed.body).not.toContain('#24738');

            // 3. Unknown/incomplete candidate read -> omits next paragraph instead of falsely reporting 0 issues
            const unknownRead = decideMergeComment({
                at                : POST_CUT_AT,
                candidates        : [],
                candidatesComplete: false,
                mergedBefore      : 1,
                pullRequest       : pr,
                repoUrl           : REPO_URL
            });
            expect(unknownRead.body).not.toContain('No unclaimed curated Engine issues were found.');
            expect(unknownRead.body).not.toContain('**Next, if you want one:**');

            // 4. nextIssues directly excludes prose/native blockers & deduplicates
            expect(nextIssues({
                at        : POST_CUT_AT,
                candidates: [blocked24738, ready24757, {...ready24757}],
                repository: REPO_FULL,
                seed      : 'Outside-Dev'
            })).toEqual([{number: 24757, reason: null}])
        });

        test('merge-comment.yml reuses contributorStanding resolveColdReadyCandidates end-to-end (excludes #24738, keeps #24757, handles multi-page search and unknown reads)', async () => {
            const
                mergeRaw = fs.readFileSync(MERGE_WORKFLOW, 'utf8'),
                claimRaw = fs.readFileSync(CLAIM_WORKFLOW, 'utf8'),
                script   = mergeRaw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                runMerge = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script);

            expect(mergeRaw).toContain('resolveColdReadyCandidates');
            expect(claimRaw).toContain('resolveColdReadyCandidates');

            const runScenario = async ({graphqlFail = false} = {}) => {
                const posted = [], warns = [], searchPages = [];
                const pr     = {
                    author_association: 'CONTRIBUTOR',
                    merged            : true,
                    merged_at         : POST_CUT_AT,
                    number            : 24732,
                    user              : {id: 4242, login: 'Outside-Dev', type: 'User'}
                };
                const deniedComment = {
                    author           : {__typename: 'User', databaseId: 2300031984, login: '2300031984'},
                    authorAssociation: 'NONE',
                    body             : 'I would like to claim this issue.',
                    createdAt        : '2026-12-27T11:00:00Z',
                    databaseId       : 8064145693,
                    updatedAt        : '2026-12-27T11:00:00Z',
                    userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
                };
                const botDenial = {
                    author           : {__typename: 'Bot', login: 'github-actions'},
                    authorAssociation: 'CONTRIBUTOR',
                    body             : 'Thanks, @2300031984! You already hold #24756.\n<!-- claim-responder:@2300031984 -->\n<!-- claim-refused:8064145693 -->',
                    createdAt        : '2026-12-27T11:01:00Z',
                    databaseId       : 8064154628,
                    updatedAt        : '2026-12-27T11:01:00Z',
                    userContentEdits : {nodes: [], pageInfo: {hasPreviousPage: false}}
                };
                const nodes = new Map([
                    [24738, graphqlColdNode({body: BODY_24738, labels: ['help wanted', 'accessibility'], number: 24738})],
                    [24757, graphqlColdNode({comments: [deniedComment, botDenial], labels: ['good first issue', 'help wanted', 'core'], number: 24757})]
                ]);
                const github = {
                    graphql: async query => {
                        if (query.includes('ColdReadyCandidates')) {
                            if (graphqlFail) throw new Error('GraphQL outage');
                            const repoObj = {isPrivate: false};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                repoObj[m[1]] = nodes.get(Number(m[2])) ?? null
                            }
                            return {repository: repoObj}
                        }
                        return {repository: {pullRequest: {closingIssuesReferences: {nodes: [{labels: {nodes: [{name: 'core'}]}}]}}}}
                    },
                    paginate: async () => [],
                    rest    : {
                        issues: {createComment: async args => { posted.push(args); return {data: {}} }, listComments: Symbol('lc')},
                        pulls : {listFiles: async () => ({data: [{filename: 'src/grid/Body.mjs'}]})},
                        repos : {
                            getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                            getContent                    : async ({path: file}) => {
                                const payloads = {
                                    'contributors/paused.json': '[]',
                                    'contributors/policy.json': JSON.stringify({
                                        schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
                                        maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
                                        offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
                                    }),
                                    'contributors/regulars.json': '[]'
                                };
                                if (Object.hasOwn(payloads, file)) return {data: {content: Buffer.from(payloads[file]).toString('base64'), encoding: 'base64'}};
                                if (file === 'badges/optout.json') return {data: {content: Buffer.from('[]').toString('base64')}};
                                throw Object.assign(new Error('404'), {status: 404})
                            }
                        },
                        search: {
                            issuesAndPullRequests: async ({page, q}) => {
                                if (q.startsWith('org:')) return {data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? 1 : 0}};
                                searchPages.push({page: page ?? 1, q});
                                // Simulate 2-page pagination for `help wanted` returning both the blocked candidate and the duplicate ready candidate
                                if (q.includes('help wanted')) {
                                    return page === 2
                                        ? {data: {incomplete_results: false, items: [{number: 24757}], total_count: 2}}
                                        : {data: {incomplete_results: false, items: [{number: 24738}], total_count: 2}}
                                }
                                return {data: {incomplete_results: false, items: [{number: 24757}], total_count: 1}}
                            }
                        }
                    }
                };
                const summary = {addCodeBlock() { return summary }, addHeading() { return summary }, async write() { return summary }};
                const prevW   = process.env.GITHUB_WORKSPACE, prevF = process.env.FETCH_OUTCOME;
                process.env.GITHUB_WORKSPACE = process.cwd();
                process.env.FETCH_OUTCOME    = 'success';
                try {
                    await runMerge(github, {eventName: 'pull_request_target', payload: {pull_request: pr}, repo: {owner: 'neomjs', repo: 'neo'}}, {
                        info: () => {}, summary, warning: msg => warns.push(msg)
                    })
                } finally {
                    if (prevW === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prevW;
                    if (prevF === undefined) delete process.env.FETCH_OUTCOME; else process.env.FETCH_OUTCOME = prevF
                }
                return {posted, searchPages, warns}
            };

            // 1. Multi-page search completes, deduplicates the ready candidate, excludes the blocked one, and recommends the ready candidate
            const ok = await runScenario();
            expect(ok.searchPages.filter(p => p.q.includes('help wanted')).map(p => p.page)).toEqual([1, 2]);
            expect(ok.posted).toHaveLength(1);
            expect(ok.posted[0].body).toContain('#24757 (also `core`) is open and unclaimed');
            expect(ok.posted[0].body).not.toContain('#24738');
            expect(ok.warns).toEqual([]);

            // 2. GraphQL enrichment outage -> omits next paragraph instead of falsely claiming 0 Engine issues
            const failed = await runScenario({graphqlFail: true});
            expect(failed.posted).toHaveLength(1);
            expect(failed.posted[0].body).not.toContain('No unclaimed curated Engine issues were found.');
            expect(failed.posted[0].body).not.toContain('#24757');
            expect(failed.warns.some(w => w.includes('GraphQL outage'))).toBe(true)
        });

        test('3 verified free tickets + 1 unreadable ticket (51+ comments) serves the 3 verified tickets and logs the unreadable ticket in both workflows', async () => {
            const
                claimRaw   = fs.readFileSync(CLAIM_WORKFLOW, 'utf8'),
                mergeRaw   = fs.readFileSync(MERGE_WORKFLOW, 'utf8'),
                claimRun   = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', claimRaw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n')),
                mergeRun   = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', mergeRaw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n')),
                nodesByNum = new Map([
                    [25801, graphqlColdNode({labels: ['good first issue', 'core'], number: 25801})],
                    [25802, graphqlColdNode({labels: ['good first issue', 'grid'], number: 25802})],
                    [25803, graphqlColdNode({labels: ['good first issue', 'help wanted'], number: 25803})],
                    [25899, graphqlColdNode({commentsHasPrev: true, labels: ['good first issue', 'help wanted'], number: 25899})]
                ]),
                makeGraphql = fallback => async query => {
                    if (query.includes('ColdReadyCandidates')) {
                        const repoObj = {isPrivate: false};
                        for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                            repoObj[m[1]] = nodesByNum.get(Number(m[2])) ?? null
                        }
                        return {repository: repoObj}
                    }
                    return fallback()
                };

            // 1. Direct collector: returns complete: false, the 3 verified readyNumbers, and the unreadable ticket in unknownIssues
            const direct = await resolveColdReadyCandidates({
                at    : POST_CUT_AT,
                github: {
                    graphql: makeGraphql(() => ({})),
                    rest   : {
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.startsWith('org:')) return {data: {incomplete_results: false, items: [], total_count: 0}};
                                return {
                                    data: {incomplete_results: false, items: [25801, 25802, 25803, 25899].map(number => ({number})), total_count: 4}
                                }
                            }
                        }
                    }
                },
                labels: ['good first issue'],
                owner : 'neomjs',
                repo  : 'neo'
            });
            expect(direct.complete).toBe(false);
            expect(direct.readyCount).toBeNull();
            expect(direct.verifiedReadyCount).toBe(3);
            expect(direct.readyNumbers).toEqual([25801, 25802, 25803]);
            expect(direct.unknownIssues.map(u => [u.number, u.unknownReasons])).toEqual([[25899, ['incomplete-claim-history']]]);

            const prevW = process.env.GITHUB_WORKSPACE, prevF = process.env.FETCH_OUTCOME;
            process.env.GITHUB_WORKSPACE = process.cwd();
            process.env.FETCH_OUTCOME    = 'success';
            try {
                // 2. claim-responder.yml: logs the unreadable ticket once, excludes it, and serves all 3 verified alternatives
                const
                    claimPosted = [],
                    claimWarns  = [],
                    slashClaim  = issueComment('newcomer', POST_CUT_AT, '/claim', {id: 9510, userId: 4510}),
                    targetIssue = {
                        assignees         : [],
                        author_association: 'MEMBER',
                        body              : 'Internal task.',
                        created_at        : '2026-12-26T10:00:00Z',
                        labels            : [{name: 'ai'}, {name: 'enhancement'}],
                        number            : 24463,
                        state             : 'open',
                        user              : {id: 100, login: 'neo-opus-ada', type: 'User'}
                    };

                const claimGithub = {
                    graphql : makeGraphql(() => ({repository: {issue: {closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}})),
                    paginate: async fn => fn === claimGithub.rest.issues.listComments ? [slashClaim] : [],
                    rest    : {
                        issues: {
                            createComment: async args => { claimPosted.push(args); return {data: {}} },
                            get          : async () => ({data: targetIssue}),
                            listComments : Symbol('listComments'),
                            listEvents   : Symbol('listEvents'),
                            listForRepo  : Symbol('listForRepo')
                        },
                        repos                         : {
                        getCollaboratorPermissionLevel: async () => ({data: {permission: 'none'}}),
                        getContent                    : async ({path: file}) => {
                            const payloads = {
                                'contributors/paused.json': '[]',
                                'contributors/policy.json': JSON.stringify({
                                    schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
                                    maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
                                    offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
                                }),
                                'contributors/regulars.json': '[]'
                            };
                            if (Object.hasOwn(payloads, file)) return {data: {content: Buffer.from(payloads[file]).toString('base64'), encoding: 'base64'}};
                            throw Object.assign(new Error('404'), {status: 404})
                        }
                    },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.startsWith('org:')) return {data: {incomplete_results: false, items: [], total_count: 0}};
                                return {
                                    data: {incomplete_results: false, items: [25801, 25802, 25803, 25899].map(number => ({number})), total_count: 4}
                                }
                            }
                        }
                    }
                };

                await claimRun(claimGithub, {eventName: 'issue_comment', payload: {action: 'created', comment: slashClaim, issue: {number: 24463}}, repo: {owner: 'neomjs', repo: 'neo'}}, {
                    info   : () => {},
                    warning: msg => claimWarns.push(msg)
                });

                expect(claimWarns).toHaveLength(1);
                expect(claimWarns[0]).toContain('#25899');
                expect(claimWarns[0]).toContain('incomplete-claim-history');
                expect(claimPosted).toHaveLength(1);
                expect(claimPosted[0].body).toContain('#25801');
                expect(claimPosted[0].body).toContain('#25802');
                expect(claimPosted[0].body).toContain('#25803');
                expect(claimPosted[0].body).not.toContain('#25899');

                // 3. merge-comment.yml: logs the unreadable ticket once, excludes it, and recommends from the 3 verified tickets
                const
                    mergePosted = [],
                    mergeWarns  = [],
                    summary     = {addCodeBlock() { return summary }, addHeading() { return summary }, async write() { return summary }},
                    mergedPr    = {
                        author_association: 'CONTRIBUTOR',
                        merged            : true,
                        merged_at         : POST_CUT_AT,
                        number            : 25850,
                        user              : {id: 4242, login: 'Outside-Dev', type: 'User'}
                    };

                const mergeGithub = {
                    graphql : makeGraphql(() => ({repository: {pullRequest: {closingIssuesReferences: {nodes: [{labels: {nodes: [{name: 'core'}]}}]}}}})),
                    paginate: async () => [],
                    rest    : {
                        issues: {createComment: async args => { mergePosted.push(args); return {data: {}} }, listComments: Symbol('lc')},
                        pulls : {listFiles: async () => ({data: [{filename: 'src/grid/Body.mjs'}]})},
                        repos : {
                            getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                            getContent                    : async ({path: file}) => {
                                const payloads = {
                                    'contributors/paused.json': '[]',
                                    'contributors/policy.json': JSON.stringify({
                                        schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
                                        maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
                                        offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
                                    }),
                                    'contributors/regulars.json': '[]'
                                };
                                if (Object.hasOwn(payloads, file)) return {data: {content: Buffer.from(payloads[file]).toString('base64'), encoding: 'base64'}};
                                if (file === 'badges/optout.json') return {data: {content: Buffer.from('[]').toString('base64')}};
                                throw Object.assign(new Error('404'), {status: 404})
                            }
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.startsWith('org:')) return {data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? 1 : 0}};
                                return {data: {incomplete_results: false, items: [25801, 25802, 25803, 25899].map(number => ({number})), total_count: 4}}
                            }
                        }
                    }
                };

                await mergeRun(mergeGithub, {eventName: 'pull_request_target', payload: {pull_request: mergedPr}, repo: {owner: 'neomjs', repo: 'neo'}}, {
                    info   : () => {},
                    summary,
                    warning: msg => mergeWarns.push(msg)
                });

                expect(mergeWarns).toHaveLength(1);
                expect(mergeWarns[0]).toContain('#25899');
                expect(mergeWarns[0]).toContain('incomplete-claim-history');
                expect(mergePosted).toHaveLength(1);
                expect(mergePosted[0].body).toContain('**Next, if you want one:**');
                expect(mergePosted[0].body).toContain('#25801 (also `core`)');
                expect(mergePosted[0].body).not.toContain('#25899');
                expect(mergePosted[0].body).not.toContain('No unclaimed curated Engine issues were found.')
            } finally {
                if (prevW === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prevW;
                if (prevF === undefined) delete process.env.FETCH_OUTCOME; else process.env.FETCH_OUTCOME = prevF
            }
        });
    });

    test.describe('AC-4: stable Brain consumer contract and post-deployment observation/falsifier evaluator', () => {
        test('exports frozen policy constants and contract version for downstream Brain consumption', () => {
            expect(COLD_READY_CONTRACT_VERSION).toBe(2);
            expect(Object.isFrozen(COLD_READY_EVIDENCE_SHELF)).toBe(true);
            expect(COLD_READY_EVIDENCE_SHELF).toEqual({
                number    : 24968,
                repository: REPO_FULL,
                url       : 'https://github.com/neomjs/neo/issues/24968'
            });
            expect(Object.isFrozen(COLD_READY_RUNWAY_POLICY)).toBe(true);
            expect(COLD_READY_RUNWAY_POLICY).toMatchObject({
                invalidStartEscalationRatio: 0.2,
                lowWaterThreshold          : 5,
                maxOpenPullRequests        : 25,
                maxRunnerMedianMinutes     : 30,
                targetMax                  : 8,
                targetMin                  : 5
            });
            expect(Object.isFrozen(COLD_READY_EXCLUDED_CONTEXT_LABELS)).toBe(true);
            expect(Object.isFrozen(COLD_READY_MEANINGFUL_CANDIDATE_CHECKS)).toBe(true);
            expect(typeof deduplicateCuratedIssues).toBe('function')
        });

        test('evaluateRunwayObservation triggers adjust on >20% invalid starts or increased response wait and returns unknown on incomplete data', () => {
            // Exact 20% (1/5) without wait regression is within tolerance
            const boundary = evaluateRunwayObservation({
                baselineResponseWaitMinutes: 15,
                currentResponseWaitMinutes : 15,
                invalidStartCount          : 1,
                promotedCount              : 5
            });
            expect(boundary.status).toBe('ok');
            expect(boundary.adjust).toBe(false);
            expect(boundary.invalidStartRatio).toBeCloseTo(0.2);

            // >20% (2/9) triggers adjustment
            const highInvalid = evaluateRunwayObservation({
                baselineResponseWaitMinutes: 15,
                currentResponseWaitMinutes : 12,
                invalidStartCount          : 2,
                promotedCount              : 9
            });
            expect(highInvalid.status).toBe('adjust');
            expect(highInvalid.adjust).toBe(true);
            expect(highInvalid.invalidStartRateExceeded).toBe(true);
            expect(highInvalid.reasons).toContain('invalid-start-rate-exceeded');

            // Increased response wait triggers adjustment even with 0 invalid starts
            const slowerWait = evaluateRunwayObservation({
                baselineResponseWaitMinutes: 15,
                currentResponseWaitMinutes : 28,
                invalidStartCount          : 0,
                promotedCount              : 5
            });
            expect(slowerWait.status).toBe('adjust');
            expect(slowerWait.adjust).toBe(true);
            expect(slowerWait.responseWaitIncreased).toBe(true);
            expect(slowerWait.reasons).toContain('response-wait-increased');

            // Zero promoted sample without wait increase reports insufficient-sample (never fabricates healthy ratio)
            const noSample = evaluateRunwayObservation({invalidStartCount: 0, promotedCount: 0});
            expect(noSample.status).toBe('insufficient-sample');
            expect(noSample.adjust).toBe(false);
            expect(noSample.invalidStartRatio).toBeNull();

            // Incomplete or malformed observations report unknown (never fabricate success)
            for (const bad of [
                {incomplete: true, invalidStartCount: 0, promotedCount: 5},
                {invalidStartCount: 6, promotedCount: 5},
                {invalidStartCount: -1, promotedCount: 5},
                {invalidStartCount: null, promotedCount: 5},
                {baselineResponseWaitMinutes: -1, currentResponseWaitMinutes: 5, invalidStartCount: 0, promotedCount: 5}
            ]) {
                const res = evaluateRunwayObservation(bad);
                expect(res.status).toBe('unknown');
                expect(res.adjust).toBeNull()
            }
        });
    });
});
