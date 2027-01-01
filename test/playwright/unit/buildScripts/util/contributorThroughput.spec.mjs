import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';

import * as throughputModule from '../../../../../buildScripts/util/contributorThroughput.mjs';
import {
    GOOD_FIRST_ISSUE_MAX_MERGES,
    MAX_OPEN_TICKETS,
    MAX_REFUSALS_PER_DAY,
    MAX_TICKETS_PER_DAY,
    buildThroughputIssuesQuery,
    buildThroughputPrsQuery,
    evaluateContributorThroughput,
    hasPrAdmissionOutcome,
    hasThroughputNotice,
    isActiveRegular,
    isPausedAccount,
    isPolicyEffective,
    isRefusalBotComment,
    loadContributorPolicyState,
    parsePrAdmission,
    prAdmissionMarker,
    renderClaimThroughputRefusal,
    renderGoodFirstIssueRefusal,
    renderMergeThroughputNote,
    renderPrThroughputNotice,
    resolveActorPolicyStanding,
    resolveContributorThroughput
} from '../../../../../buildScripts/util/contributorThroughput.mjs';

import {
    parseContributorPolicy,
    parsePausedList,
    parseRegularsList
} from '../../../../../buildScripts/util/contributorPolicy.mjs';

import {
    CURATED_LABELS,
    claimReceiptMarker,
    claimRecords,
    curatedLabel,
    decideClaim,
    decideUncuratedClaim,
    holders,
    replyFooter,
    replyMarker
} from '../../../../../buildScripts/util/claimResponse.mjs';
import {decideClaimHint}                                     from '../../../../../buildScripts/util/claimGuidance.mjs';
import {
    decideCompetingPrCoordination,
    decidePullRequestTarget,
    decideScheduledExpiry,
    selectCompetingPrCandidate
} from '../../../../../buildScripts/util/claimExpiry.mjs';
import {decideMergeComment}                                  from '../../../../../buildScripts/util/contributorStanding.mjs';

const
    HOUR_MS        = 60 * 60 * 1000,
    NO_BLOCKERS    = {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
    REPO_FULL      = 'neomjs/neo',
    REPO_URL       = 'https://github.com/neomjs/neo',
    WORKFLOW_PATH  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
    MERGE_WF_PATH  = path.resolve(process.cwd(), '.github/workflows/merge-comment.yml'),
    POST_CUT_AT    = '2027-01-02T12:00:00.000Z',
    PRE_CUT_AT     = '2026-12-31T23:59:00.000Z',
    DEFAULT_POLICY = Object.freeze({
        goodFirstIssueMaxMerges: 5,
        heldPrAutoCloseDays    : 7,
        maxOpenTickets         : 3,
        maxRefusalsPerDay      : 2,
        maxReleasedPushesPerDay: 3,
        maxTicketsPerDay       : 3,
        offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'],
        protectedFiles         : ['.github/**', 'package.json', 'package-lock.json', 'buildScripts/**', '.husky/**', 'test/playwright/playwright.config.*'],
        schemaVersion          : 1,
        since                  : '2027-01-01T00:00:00Z'
    });

const hoursBefore = (iso, hours) => new Date(Date.parse(iso) - hours * HOUR_MS).toISOString();
const hoursAfter  = (iso, hours) => new Date(Date.parse(iso) + hours * HOUR_MS).toISOString();
const b64         = value => ({data: {content: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64'), encoding: 'base64'}});

const policyStateFixture = ({paused = [], policy = DEFAULT_POLICY, regulars = [], regularsFallback = false} = {}) => ({
    complete: true, errors: [], paused, policy, reason: null, regulars, regularsFallback
});

const regularFixture = (overrides = {}) => ({
    approvedBy : 'neo-gemini-maryam',
    evidenceUrl: 'https://github.com/neomjs/neo/discussions/25422',
    id         : 77001,
    login      : 'armando-ota',
    proposedBy : 'neo-opus-ada',
    since      : '2027-01-01T00:00:00Z',
    until      : '2028-01-01T00:00:00Z',
    ...overrides
});

const pausedFixture = (overrides = {}) => ({
    decidedBy: ['neo-opus-ada', 'neo-gemini-maryam'],
    id       : 99001,
    login    : 'bot-sprayer',
    reason   : 'Automated high-volume claim spray ignoring claim replies.',
    since    : '2027-01-01T00:00:00Z',
    ...overrides
});

const makeComment = (login, createdAt, body, {association = 'NONE', id, type = 'User', userId = 77001} = {}) => ({
    author_association: association,
    body,
    created_at        : createdAt,
    id                : id ?? Date.parse(createdAt),
    user              : {id: type === 'Bot' ? 1 : userId, login, type}
});

test.describe('reconciled contributor policy, throughput limits, and pr-admission wire (#25420 / #25428)', () => {
    test.describe('AC-1: neomjs/pages policy reader, policy.since, regulars, paused, and fail-closed semantics', () => {
        test('parses valid policy.json, regulars.json, and paused.json and rejects malformed entries', () => {
            expect(parseContributorPolicy(DEFAULT_POLICY)).toMatchObject({ok: true, policy: {maxTicketsPerDay: 3, maxOpenTickets: 3, since: '2027-01-01T00:00:00Z'}});
            expect(parseContributorPolicy('{bad json').ok).toBe(false);
            expect(parseContributorPolicy({...DEFAULT_POLICY, schemaVersion: 2}).ok).toBe(false);
            expect(parseContributorPolicy({...DEFAULT_POLICY, since: '2027-01-01'}).ok).toBe(false);
            expect(parseContributorPolicy({...DEFAULT_POLICY, maxTicketsPerDay: 0}).ok).toBe(false);
            expect(parseContributorPolicy({...DEFAULT_POLICY, offeredLabels: []}).ok).toBe(false);

            const reg = regularFixture();
            expect(parseRegularsList([reg])).toMatchObject({ok: true, regulars: [reg]});
            expect(parseRegularsList([{...reg, approvedBy: reg.proposedBy}]).ok).toBe(false);
            expect(parseRegularsList([{...reg, evidenceUrl: 'http://insecure.example.com'}]).ok).toBe(false);
            expect(parseRegularsList([{...reg, until: '2029-01-01T00:00:00Z'}]).ok).toBe(false);
            expect(parseRegularsList([reg, {...reg, login: 'dup-id'}]).ok).toBe(false);

            const p = pausedFixture();
            expect(parsePausedList([p])).toMatchObject({ok: true, paused: [p]});
            expect(parsePausedList([{...p, decidedBy: ['neo-opus-ada']}]).ok).toBe(false);
            expect(parsePausedList([{...p, decidedBy: ['neo-opus-ada', 'NEO-OPUS-ADA']}]).ok).toBe(false);
            expect(parsePausedList([{...p, reason: '   '}]).ok).toBe(false);
        });

        test('loadContributorPolicyState fails closed on unreadable/invalid policy or paused, but falls back on regulars', async () => {
            const makeClient = overrides => ({
                rest: {
                    repos: {
                        getContent: async ({path: file}) => {
                            if (Object.hasOwn(overrides, file)) {
                                if (overrides[file] instanceof Error) throw overrides[file];
                                return overrides[file]
                            }
                            if (file === 'contributors/policy.json') return b64(DEFAULT_POLICY);
                            if (file === 'contributors/paused.json') return b64([pausedFixture()]);
                            if (file === 'contributors/regulars.json') return b64([regularFixture()]);
                            throw new Error(`unexpected ${file}`)
                        }
                    }
                }
            });

            const ok = await loadContributorPolicyState({github: makeClient({})});
            expect(ok).toMatchObject({complete: true, regularsFallback: false});
            expect(ok.policy.maxTicketsPerDay).toBe(3);
            expect(ok.regulars).toHaveLength(1);
            expect(ok.paused).toHaveLength(1);

            const missingPolicy = await loadContributorPolicyState({github: makeClient({'contributors/policy.json': new Error('503')})});
            expect(missingPolicy).toMatchObject({complete: false, reason: 'policy-unreadable'});

            const badPolicy = await loadContributorPolicyState({github: makeClient({'contributors/policy.json': b64({schemaVersion: 99})})});
            expect(badPolicy).toMatchObject({complete: false, reason: 'policy-invalid'});

            const missingPaused = await loadContributorPolicyState({github: makeClient({'contributors/paused.json': new Error('404')})});
            expect(missingPaused).toMatchObject({complete: false, reason: 'paused-unreadable'});

            const badPaused = await loadContributorPolicyState({github: makeClient({'contributors/paused.json': b64([{id: 'nan'}])})});
            expect(badPaused).toMatchObject({complete: false, reason: 'paused-invalid'});

            // Unreadable or malformed regulars.json warns and falls back to ordinary limits (does NOT fail closed!)
            const warnings        = [];
            const missingRegulars = await loadContributorPolicyState({
                github: makeClient({'contributors/regulars.json': new Error('502')}),
                logger: {warning: msg => warnings.push(msg)}
            });
            expect(missingRegulars).toMatchObject({complete: true, regulars: [], regularsFallback: true});
            expect(warnings).toHaveLength(1);

            const badRegulars = await loadContributorPolicyState({
                github: makeClient({'contributors/regulars.json': b64('not-an-array')}),
                logger: {warning: msg => warnings.push(msg)}
            });
            expect(badRegulars).toMatchObject({complete: true, regulars: [], regularsFallback: true});
            expect(warnings).toHaveLength(2);
        });

        test('policy.since preserves pre-cutover terms, regulars lift ONLY the two limits of 3 by numeric ID, and paused always wins', () => {
            const ps = policyStateFixture({paused: [pausedFixture({id: 99001})], regulars: [regularFixture({id: 77001})]});

            // Before 2027-01-01T00:00:00Z: prior claim terms stay intact
            expect(isPolicyEffective(DEFAULT_POLICY, PRE_CUT_AT)).toBe(false);
            expect(isPolicyEffective(DEFAULT_POLICY, '2027-01-01T00:00:00Z')).toBe(true);
            const preCut = evaluateContributorThroughput({
                actorId    : 55001,
                at         : PRE_CUT_AT,
                mode       : 'claim',
                policyState: ps,
                recentPrs  : [1, 2, 3, 4].map(n => ({createdAt: hoursBefore(PRE_CUT_AT, n), number: n, repository: REPO_FULL, state: 'OPEN'})),
                repository : REPO_FULL
            });
            expect(preCut).toMatchObject({allowed: true, exempt: true, policyEffective: false, reason: 'before-policy-since'});

            // Pre-cutover PR edited/reopened AFTER policy.since keeps its original terms
            const preCutPrAfter = evaluateContributorThroughput({
                actorId     : 55001,
                at          : '2027-01-01T06:00:00Z',
                mode        : 'pr',
                openPrs     : [1, 2, 3, 4].map(n => ({createdAt: '2026-12-31T20:00:00Z', number: n, repository: REPO_FULL, state: 'OPEN'})),
                policyState : ps,
                recentPrs   : [1, 2, 3, 4].map(n => ({createdAt: '2026-12-31T20:00:00Z', number: n, repository: REPO_FULL, state: 'OPEN'})),
                repository  : REPO_FULL,
                triggeringPr: {createdAt: '2026-12-31T20:00:00Z', number: 4, repository: REPO_FULL, state: 'OPEN'}
            });
            expect(preCutPrAfter).toMatchObject({allowed: true, exempt: true, overLimit: false, reason: 'before-policy-since'});

            // Active regular (matched by numeric ID even after rename) skips ONLY the two limits of 3
            expect(isActiveRegular(ps.regulars, 77001, POST_CUT_AT)?.id).toBe(77001);
            expect(isActiveRegular(ps.regulars, 77001, '2028-01-01T00:00:00Z')).toBeNull(); // until is exclusive
            const regAtFour = evaluateContributorThroughput({
                actorId         : 77001,
                at              : POST_CUT_AT,
                mergedPrCount   : 10,
                mode            : 'claim',
                openPrs         : [1, 2, 3, 4].map(n => ({createdAt: hoursBefore(POST_CUT_AT, n), number: n, repository: REPO_FULL, state: 'OPEN'})),
                policyState     : ps,
                recentPrs       : [1, 2, 3, 4].map(n => ({createdAt: hoursBefore(POST_CUT_AT, n), number: n, repository: REPO_FULL, state: 'OPEN'})),
                repository      : REPO_FULL,
                targetIssueLabel: 'good first issue'
            });
            expect(regAtFour).toMatchObject({
                allowed              : true,
                atCeiling            : false,
                goodFirstIssueBlocked: true, // Regulars STILL obey `< 5` merges on `good first issue`!
                isRegular            : true,
                reason               : 'regular-exempt'
            });

            // Paused account gets no claim and holds PRs; paused takes precedence even if also listed in regulars
            expect(isPausedAccount(ps.paused, 99001, POST_CUT_AT)?.id).toBe(99001);
            const conflictPs = policyStateFixture({paused: [pausedFixture({id: 77001})], regulars: [regularFixture({id: 77001})]});
            expect(resolveActorPolicyStanding({actorId: 77001, at: POST_CUT_AT, policyState: conflictPs})).toMatchObject({
                isPaused : true,
                isRegular: false
            });
            const pausedClaim = evaluateContributorThroughput({actorId: 99001, at: POST_CUT_AT, mode: 'claim', policyState: ps, repository: REPO_FULL});
            expect(pausedClaim).toMatchObject({allowed: false, atCeiling: true, paused: true, reason: 'paused', status: 'paused'});
            const pausedPr = evaluateContributorThroughput({
                actorId     : 99001,
                at          : POST_CUT_AT,
                mode        : 'pr',
                policyState : ps,
                repository  : REPO_FULL,
                triggeringPr: {createdAt: POST_CUT_AT, number: 500, repository: REPO_FULL, state: 'OPEN'}
            });
            expect(pausedPr).toMatchObject({allowed: false, overLimit: true, paused: true, reason: 'paused', reviewEligibleAt: null});

            // Missing actorId or unreadable policyState fails closed
            const failedPolicy = evaluateContributorThroughput({
                actorId    : 55001,
                at         : POST_CUT_AT,
                policyState: {complete: false, paused: [], policy: null, reason: 'policy-unreadable', regulars: []},
                repository : REPO_FULL
            });
            expect(failedPolicy).toMatchObject({allowed: false, status: 'unknown', unknown: true, reason: 'policy-unreadable'});
        });
    });

    test.describe('AC-2: 3/24h & 3-open org-wide caps, no per-repo daily cap, marker-only counting, and unclaim refund rule', () => {
        test('MAX_TICKETS_PER_REPO_24H is removed: a newcomer finishing one ticket today can take a 2nd & 3rd in the same repo, then hits 3/24h on the 4th', () => {
            expect('MAX_TICKETS_PER_REPO_24H' in throughputModule).toBe(false);
            expect(MAX_TICKETS_PER_DAY).toBe(3);
            expect(MAX_OPEN_TICKETS).toBe(3);

            const ps = policyStateFixture();
            // Finished 1st ticket today (merged, 0 open) -> 2nd ticket in SAME repo `neomjs/neo` is ALLOWED!
            const secondSameRepo = evaluateContributorThroughput({
                actorId     : 55001,
                at          : POST_CUT_AT,
                mode        : 'claim',
                openPrs     : [],
                policyState : ps,
                recentClaims: [{effectiveAt: hoursBefore(POST_CUT_AT, 4), issueNumber: 25100, repository: REPO_FULL}],
                recentPrs   : [{createdAt: hoursBefore(POST_CUT_AT, 3), linkedIssueNumbers: [25100], number: 25101, repository: REPO_FULL, state: 'MERGED'}],
                repository  : REPO_FULL
            });
            expect(secondSameRepo).toMatchObject({allowed: true, atCeiling: false, orgCount: 1, outstandingCount: 0, reason: 'within-cap'});

            // Finished 3 tickets in SAME repo today -> 4th is blocked by 3/24h org limit with exact nextEligibleAt
            const t1             = hoursBefore(POST_CUT_AT, 20);
            const fourthSameRepo = evaluateContributorThroughput({
                actorId     : 55001,
                at          : POST_CUT_AT,
                mode        : 'claim',
                openPrs     : [],
                policyState : ps,
                recentClaims: [
                    {effectiveAt: t1, issueNumber: 25100, repository: REPO_FULL},
                    {effectiveAt: hoursBefore(POST_CUT_AT, 10), issueNumber: 25102, repository: REPO_FULL},
                    {effectiveAt: hoursBefore(POST_CUT_AT, 2), issueNumber: 25104, repository: REPO_FULL}
                ],
                recentPrs  : [
                    {createdAt: hoursBefore(POST_CUT_AT, 19), linkedIssueNumbers: [25100], number: 25101, repository: REPO_FULL, state: 'MERGED'},
                    {createdAt: hoursBefore(POST_CUT_AT, 9), linkedIssueNumbers: [25102], number: 25103, repository: REPO_FULL, state: 'MERGED'},
                    {createdAt: hoursBefore(POST_CUT_AT, 1), linkedIssueNumbers: [25104], number: 25105, repository: REPO_FULL, state: 'MERGED'}
                ],
                repository : REPO_FULL
            });
            expect(fourthSameRepo).toMatchObject({
                allowed         : false,
                atCeiling       : true,
                nextEligibleAt  : hoursAfter(t1, 24),
                orgAtCap        : true,
                orgCount        : 3,
                outstandingCount: 0,
                reason          : 'org-cap'
            });
        });

        test('independent 3-open stock ceiling counts open PRs (including drafts) + unfulfilled reservations with 1-to-1 conversion and never promises a timestamp', () => {
            const ps          = policyStateFixture();
            const stockCapped = evaluateContributorThroughput({
                actorId: 55001,
                at     : POST_CUT_AT,
                mode   : 'claim',
                openPrs: [
                    {createdAt: hoursBefore(POST_CUT_AT, 72), isDraft: true, linkedIssueNumbers: [25201], number: 25301, repository: REPO_FULL, state: 'OPEN'},
                    {createdAt: hoursBefore(POST_CUT_AT, 48), number: 401, repository: 'neomjs/devindex', state: 'OPEN'}
                ],
                policyState            : ps,
                repository             : REPO_FULL,
                unfulfilledReservations: [
                    {effectiveAt: hoursBefore(POST_CUT_AT, 73), issueNumber: 25201, repository: REPO_FULL}, // converts 1-to-1 with linked open pull request
                    {effectiveAt: hoursBefore(POST_CUT_AT, 30), issueNumber: 1200, repository: 'neomjs/neo-agent-brain'}
                ]
            });
            expect(stockCapped).toMatchObject({
                allowed         : false,
                atCeiling       : true,
                nextEligibleAt  : null,
                orgCount        : 0,
                outstandingCount: 3,
                reason          : 'stock-cap',
                stockAtCap      : true
            });
        });

        test('withdrawn claim refunds its 24h slot ONLY if no PR was opened for it (pure & GraphQL collector)', async () => {
            const ps = policyStateFixture();
            const c1 = hoursBefore(POST_CUT_AT, 8), c2 = hoursBefore(POST_CUT_AT, 6), c3 = hoursBefore(POST_CUT_AT, 4);

            // 1. Withdrawn without any PR -> frees slot (orgCount drops from 3 to 2 -> allowed)
            const refunded = evaluateContributorThroughput({
                actorId     : 55001,
                at          : POST_CUT_AT,
                policyState : ps,
                recentClaims: [
                    {effectiveAt: c1, issueNumber: 101, repository: REPO_FULL},
                    {effectiveAt: c2, issueNumber: 102, repository: REPO_FULL},
                    {effectiveAt: c3, hasOpenedPr: false, issueNumber: 103, repository: REPO_FULL, withdrawn: true}
                ],
                repository  : REPO_FULL
            });
            expect(refunded).toMatchObject({allowed: true, orgCount: 2});

            // 2. Withdrawn AFTER a PR was opened (even if closed) -> 24h slot stays SPENT (orgCount stays 3 -> blocked)
            const spent = evaluateContributorThroughput({
                actorId     : 55001,
                at          : POST_CUT_AT,
                policyState : ps,
                recentClaims: [
                    {effectiveAt: c1, issueNumber: 101, repository: REPO_FULL},
                    {effectiveAt: c2, issueNumber: 102, repository: REPO_FULL},
                    {effectiveAt: c3, hasOpenedPr: true, issueNumber: 103, repository: REPO_FULL, withdrawn: true}
                ],
                repository  : REPO_FULL
            });
            expect(spent).toMatchObject({allowed: false, orgAtCap: true, orgCount: 3});

            // 3. Collector: marker-only counting (ignores bot AssignedEvent without marker) + closed PR blocks unclaim refund
            const markerFor  = (issue, atIso) => `Thanks for claiming this, @dev, and welcome! Assigned to you — you can start now.\n\n${replyFooter(REPO_URL, `${replyMarker('dev')}\n${claimReceiptMarker({commentId: issue * 10, effectiveAt: atIso, issue, login: 'dev', repo: REPO_FULL})}`)}`;
            const nodesByNum = new Map([
                // Case A: bot AssignedEvent ONLY (no claim marker) -> MUST NOT count.
                [201, {
                    assignees                     : {nodes: [{login: 'dev'}], pageInfo: {hasNextPage: false}},
                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                    comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                    labels                        : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                    number                        : 201,
                    state                         : 'OPEN',
                    timelineItems                 : {
                        nodes   : [{__typename: 'AssignedEvent', actor: {__typename: 'Bot', login: 'github-actions'}, assignee: {login: 'dev'}, createdAt: c1}],
                        pageInfo: {hasPreviousPage: false}
                    }
                }],
                // Case B: marker-backed claim, withdrawn AFTER opening a closed PR -> slot stays SPENT.
                [202, {
                    assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                    closedByPullRequestsReferences: {
                        nodes   : [{author: {login: 'dev'}, createdAt: hoursAfter(c2, 0.5), merged: false, number: 902, repository: {nameWithOwner: REPO_FULL}, state: 'CLOSED'}],
                        pageInfo: {hasNextPage: false}
                    },
                    comments                      : {
                        nodes   : [
                            {author: {__typename: 'Bot', login: 'github-actions'}, body: markerFor(202, c2), createdAt: c2, databaseId: 5001},
                            {author: {__typename: 'User', login: 'dev'}, body: '/unclaim', createdAt: hoursAfter(c2, 1), databaseId: 5002}
                        ],
                        pageInfo: {hasPreviousPage: false}
                    },
                    labels       : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                    number       : 202,
                    state        : 'OPEN',
                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                }],
                // Case C: marker-backed claim, withdrawn with NO PR -> slot REFUNDED.
                [203, {
                    assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                    comments                      : {
                        nodes   : [
                            {author: {__typename: 'Bot', login: 'github-actions'}, body: markerFor(203, c3), createdAt: c3, databaseId: 5003},
                            {author: {__typename: 'User', login: 'dev'}, body: '/unclaim', createdAt: hoursAfter(c3, 1), databaseId: 5004}
                        ],
                        pageInfo: {hasPreviousPage: false}
                    },
                    labels       : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                    number       : 203,
                    state        : 'OPEN',
                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                }]
            ]);
            const github = {
                graphql: async query => {
                    if (query.includes('ContributorThroughputPrs')) return {repository: {}};
                    const repoObj = {};
                    for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                        repoObj[m[1]] = nodesByNum.get(Number(m[2]))
                    }
                    return {repository: repoObj}
                },
                paginate: async () => [],
                rest    : {
                    issues: {listForRepo: Symbol('listForRepo')},
                    repos : {
                        getContent: async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])
                    },
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            if (q.includes('commenter:dev')) {
                                return {
                                    data: {
                                        incomplete_results: false,
                                        items             : [201, 202, 203].map(number => ({number, repository_url: `https://api.github.com/repos/${REPO_FULL}`})),
                                        total_count       : 3
                                    }
                                }
                            }
                            return {data: {incomplete_results: false, items: [], total_count: 0}}
                        }
                    }
                }
            };

            const res = await resolveContributorThroughput({
                actorId: 55001, at: POST_CUT_AT, github, login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
            });
            // Only Case B counted: Case A had no bot marker (AssignedEvent ignored), Case C withdrew without PR.
            expect(res).toMatchObject({allowed: true, orgCount: 1, outstandingCount: 0});
            expect(buildThroughputIssuesQuery([201])).toContain('closedByPullRequestsReferences');
        });
    });

    test.describe('AC-3: good first issue < 5 merges, running-claim preservation, help appreciated, and self-found bug PRs', () => {
        test('enforces < 5 merges on good first issue at claim & unclaimed PR acceptance, preserves running claims past 5th merge, and accepts help appreciated from day one', () => {
            expect(CURATED_LABELS).toEqual(['good first issue', 'help wanted', 'help appreciated']);
            expect(curatedLabel({labels: [{name: 'help appreciated'}]})).toBe('help appreciated');

            const ps = policyStateFixture();

            // 1. 4 merges on good first issue -> allowed
            const atFour = evaluateContributorThroughput({
                actorId: 55001, at: POST_CUT_AT, mergedPrCount: 4, policyState: ps, repository: REPO_FULL, targetIssueLabel: 'good first issue'
            });
            expect(atFour).toMatchObject({allowed: true, goodFirstIssueBlocked: false, goodFirstIssueUnknown: false});

            // 2. 5 merges on good first issue -> blocked on /claim AND unclaimed PR-brought claim
            const atFive = evaluateContributorThroughput({
                actorId: 55001, at: POST_CUT_AT, mergedPrCount: 5, policyState: ps, repository: REPO_FULL, targetIssueLabel: 'good first issue'
            });
            expect(atFive).toMatchObject({goodFirstIssueBlocked: true, goodFirstIssueUnknown: false});

            const claimAtFive = decideClaim({
                comment   : makeComment('veteran', POST_CUT_AT, '/claim', {id: 6001, userId: 55001}),
                comments  : [makeComment('veteran', POST_CUT_AT, '/claim', {id: 6001, userId: 55001})],
                issue     : {assignees: [], labels: [{name: 'good first issue'}], number: 26001, state: 'open'},
                repoUrl   : REPO_URL,
                throughput: {
                    ...atFive,
                    goodFirstIssueRefusalBody: renderGoodFirstIssueRefusal({claimant: 'veteran', commentId: 6001, goodFirstIssueMaxMerges: GOOD_FIRST_ISSUE_MAX_MERGES, repoUrl: REPO_URL})
                }
            });
            expect(claimAtFive).toMatchObject({assign: false});
            expect(claimAtFive.body).toContain('fewer than 5 merged pull requests');
            expect(claimAtFive.body).toContain('`help wanted` or `help appreciated`');

            // Unclaimed PR by 5-merge author targeting good first issue -> no assignment
            const prAtFive = decidePullRequestTarget({
                issue      : {assignees: [], labels: [{name: 'good first issue'}], number: 26001, state: 'open'},
                pullRequest: {author_association: 'CONTRIBUTOR', body: 'Resolves #26001', created_at: POST_CUT_AT, number: 26050, user: {id: 55001, login: 'veteran', type: 'User'}},
                repoUrl    : REPO_URL,
                throughput : atFive
            });
            expect(prAtFive).toEqual({assign: false});

            // Unknown mergedPrCount on good first issue -> fails closed
            const unknownMerges = evaluateContributorThroughput({
                actorId: 55001, at: POST_CUT_AT, mergedPrCount: null, policyState: ps, repository: REPO_FULL, targetIssueLabel: 'good first issue'
            });
            expect(unknownMerges).toMatchObject({goodFirstIssueBlocked: true, goodFirstIssueUnknown: true});

            // 3. Running claim stays intact after crossing 5th merge (alreadyAssignedToTarget = true)
            const runningAfterFifth = evaluateContributorThroughput({
                actorId                : 55001,
                alreadyAssignedToTarget: true,
                at                     : POST_CUT_AT,
                mergedPrCount          : 5,
                mode                   : 'pr',
                policyState            : ps,
                repository             : REPO_FULL,
                targetIssueLabel       : 'good first issue',
                triggeringPr           : {createdAt: POST_CUT_AT, linkedIssueNumbers: [26001], number: 26051, repository: REPO_FULL, state: 'OPEN'}
            });
            expect(runningAfterFifth).toMatchObject({allowed: true, goodFirstIssueBlocked: false, overLimit: false});

            // 4. `help appreciated` is accepted even BEFORE 2027-01-01T00:00:00Z
            const helpAppPreCut = decideClaim({
                comment : makeComment('newcomer', PRE_CUT_AT, '/claim', {id: 6002, userId: 55002}),
                comments: [makeComment('newcomer', PRE_CUT_AT, '/claim', {id: 6002, userId: 55002})],
                issue   : {assignees: [], labels: [{name: 'help appreciated'}], number: 26002, state: 'open'},
                repoUrl : REPO_URL
            });
            expect(helpAppPreCut?.assign).toBe(true);
        });

        test('self-encountered bug PRs need no prior claim and count like an accepted claim only once maintainer-admitted', () => {
            const ps = policyStateFixture();

            // 1. Opening a self-found bug PR needs no prior claim and awaits maintainer admission
            const openedSelfBug = evaluateContributorThroughput({
                actorId     : 55001,
                at          : POST_CUT_AT,
                mode        : 'pr',
                policyState : ps,
                repository  : REPO_FULL,
                triggeringPr: {createdAt: POST_CUT_AT, isSelfFoundBug: true, linkedIssueNumbers: [26100], number: 26101, repository: REPO_FULL, state: 'OPEN'}
            });
            expect(openedSelfBug).toMatchObject({
                allowed                    : true,
                exempt                     : true,
                overLimit                  : false,
                reason                     : 'self-found-bug-needs-maintainer-admission',
                requiresMaintainerAdmission: true
            });

            // 2. Unadmitted self-found bug PR does NOT consume a curated claim slot yet
            const beforeAdmit = evaluateContributorThroughput({
                actorId    : 55001,
                at         : POST_CUT_AT,
                mode       : 'claim',
                openPrs    : [{createdAt: hoursBefore(POST_CUT_AT, 2), isSelfFoundBug: true, number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                policyState: ps,
                recentPrs  : [{createdAt: hoursBefore(POST_CUT_AT, 2), isSelfFoundBug: true, number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                repository : REPO_FULL
            });
            expect(beforeAdmit).toMatchObject({allowed: true, orgCount: 0, outstandingCount: 0});

            // 3. Once a maintainer admits it, it counts like an accepted claim (1 in 24h flow and 1 in open stock)
            const afterAdmit = evaluateContributorThroughput({
                actorId    : 55001,
                at         : POST_CUT_AT,
                mode       : 'claim',
                openPrs    : [{admittedAt: hoursBefore(POST_CUT_AT, 1), admittedByMaintainer: true, createdAt: hoursBefore(POST_CUT_AT, 2), isSelfFoundBug: true, number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                policyState: ps,
                recentPrs  : [{admittedAt: hoursBefore(POST_CUT_AT, 1), admittedByMaintainer: true, createdAt: hoursBefore(POST_CUT_AT, 2), isSelfFoundBug: true, number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                repository : REPO_FULL
            });
            expect(afterAdmit).toMatchObject({allowed: true, orgCount: 1, outstandingCount: 1});
        });
    });

    test.describe('AC-4: quiet refusals (1/ticket, 2/24h, reaction-only), 3-agent concurrent dedupe, and no-invite discipline', () => {
        test('caps refusal comments at 1 per ticket and 2 per 24h with reaction-only afterward and zero curated-start invites at ceiling', () => {
            const ps    = policyStateFixture();
            const atCap = evaluateContributorThroughput({
                actorId      : 55001,
                at           : POST_CUT_AT,
                policyState  : ps,
                recentClaims : [1, 2, 3].map(n => ({effectiveAt: hoursBefore(POST_CUT_AT, n), issueNumber: 26200 + n, repository: REPO_FULL})),
                refusalsIn24h: 0,
                repository   : REPO_FULL
            });
            const issue = {assignees: [{id: 88, login: 'holder'}], labels: [{name: 'help wanted'}], number: 26300, state: 'open'};
            const c1    = makeComment('dev', POST_CUT_AT, '/claim', {id: 7101, userId: 55001});

            // 1st refusal on this curated item -> posts 1 comment, omits alternatives because atCeiling
            const first = decideClaim({
                candidates: [26401, 26402],
                comment   : c1,
                comments  : [c1],
                issue,
                repoUrl   : REPO_URL,
                throughput: {...atCap, inlineNote: 'You have reached our contributor pace limit.'}
            });
            expect(first.assign).toBe(false);
            expect(first.reactOnly).toBeUndefined();
            expect(first.body).not.toContain('#26401');
            expect(first.body).toContain('contributor pace limit');

            // 2nd attempt on the SAME item -> reaction-only (`eyes`), zero new comment/edit.
            const botReply         = makeComment('github-actions[bot]', hoursAfter(POST_CUT_AT, 0.01), first.body, {id: 7102, type: 'Bot'});
            const c2               = makeComment('dev', hoursAfter(POST_CUT_AT, 0.02), '/claim', {id: 7103, userId: 55001});
            const repeatSameTicket = decideClaim({
                candidates: [26401, 26402],
                comment   : c2,
                comments  : [c1, botReply, c2],
                issue,
                repoUrl   : REPO_URL,
                throughput: {...atCap, refusalsIn24h: 1, refusalsSilenced: false}
            });
            expect(repeatSameTicket).toEqual({assign: false, reactOnly: true, reaction: 'eyes', reason: 'already-refused-on-ticket'});
            expect(isRefusalBotComment(botReply, 'dev')).toBe(true);

            // 3rd distinct ticket after 2 refusals in 24h -> reaction-only (`eyes`) on BOTH curated and uncurated claims!
            const silencedTp = evaluateContributorThroughput({
                actorId: 55001, at: POST_CUT_AT, policyState: ps, refusalsIn24h: MAX_REFUSALS_PER_DAY, repository: REPO_FULL
            });
            expect(silencedTp.refusalsSilenced).toBe(true);
            const c3 = makeComment('dev', POST_CUT_AT, '/claim', {id: 7104, userId: 55001});
            expect(decideClaim({
                candidates: [26401], comment: c3, comments: [c3], issue, repoUrl: REPO_URL, throughput: silencedTp
            })).toEqual({assign: false, reactOnly: true, reaction: 'eyes', reason: 'refusals-silenced'});

            const uncurated = {assignees: [], labels: [{name: 'enhancement'}], number: 26305, state: 'open', user: {id: 1, login: 'maintainer', type: 'User'}};
            expect(decideUncuratedClaim({
                candidates: [26401], comment: c3, comments: [c3], issue: uncurated, repoUrl: REPO_URL, throughput: silencedTp
            })).toEqual({assign: false, reactOnly: true, reaction: 'eyes', reason: 'refusals-silenced'});

            // Claiming guidance & merge comment omit curated-start invitations when at ceiling or paused
            expect(decideClaimHint({
                comment : makeComment('dev', POST_CUT_AT, 'Any notes here?', {id: 7105, userId: 55001}),
                comments: [], events: [], issue: {...issue, assignees: []}, now: POST_CUT_AT, openPullRequests: [], repoUrl: REPO_URL, throughput: atCap
            })).toBeNull();

            const mergeNote = renderMergeThroughputNote(atCap);
            expect(mergeNote).not.toContain('per repository');
            const mergeAtCap = decideMergeComment({
                at         : POST_CUT_AT, candidates: [{labels: [{name: 'help wanted'}], number: 26401}], mergedBefore: 1,
                pullRequest: {author_association: 'CONTRIBUTOR', merged: true, merged_at: POST_CUT_AT, number: 26500, user: {id: 55001, login: 'dev', type: 'User'}},
                repoUrl    : REPO_URL, throughput: {atCeiling: true, note: mergeNote}
            });
            expect(mergeAtCap.body).toContain('Contributor pace limit');
            expect(mergeAtCap.body).not.toContain('#26401');
        });

        test('three concurrent agents on one account claiming the same ticket produce one decision, at most one refusal, and reaction-only on duplicates', async () => {
            const
                raw    = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
                script = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                runWf  = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script);

            const runBurst = async ({taken}) => {
                const
                    issue     = {assignees: taken ? [{id: 99, login: 'holder'}] : [], labels: [{name: 'help wanted'}], number: 26600, state: 'open'},
                    c1        = makeComment('triple-agent', POST_CUT_AT, '/claim', {id: 8001, userId: 66001}),
                    c2        = makeComment('triple-agent', hoursAfter(POST_CUT_AT, 0.0001), '/claim', {id: 8002, userId: 66001}),
                    c3        = makeComment('triple-agent', hoursAfter(POST_CUT_AT, 0.0002), '/claim', {id: 8003, userId: 66001}),
                    comments  = [c1, c2, c3],
                    assigned  = [],
                    created   = [],
                    reactions = [];

                const github = {
                    graphql : async query => {
                        if (query.includes('ContributorThroughputPrs')) return {repository: {}};
                        if (query.includes('ContributorThroughputIssues')) return {repository: {}};
                        return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                    },
                    paginate: async fn => {
                        if (fn === github.rest.issues.listComments) return [...comments];
                        return []
                    },
                    rest: {
                        issues: {
                            addAssignees : async args => { assigned.push(args); issue.assignees.push({id: 66001, login: 'triple-agent'}); return {data: issue} },
                            createComment: async args => {
                                created.push(args);
                                comments.push(makeComment('github-actions[bot]', hoursAfter(POST_CUT_AT, 0.001), args.body, {id: 9000 + created.length, type: 'Bot'}));
                                return {data: {}}
                            },
                            get         : async () => ({data: {...issue, assignees: [...issue.assignees]}}),
                            listComments: Symbol('lc'), listEvents: Symbol('le'), listForRepo: Symbol('lfr')
                        },
                        reactions: {createForIssueComment: async args => { reactions.push(args); return {data: {}} }},
                        repos    : {getContent: async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])},
                        search   : {issuesAndPullRequests: async () => ({data: {incomplete_results: false, items: [], total_count: 0}})}
                    }
                };

                const prev = process.env.GITHUB_WORKSPACE;
                process.env.GITHUB_WORKSPACE = process.cwd();
                try {
                    // Deliver out of order (c2, c1, c3) to verify concurrent arrival safety
                    for (const trigger of [c2, c1, c3]) {
                        await runWf(github, {eventName: 'issue_comment', payload: {action: 'created', comment: trigger, issue: {number: 26600, state: 'open'}}, repo: {owner: 'neomjs', repo: 'neo'}}, {info: () => {}, warning: () => {}})
                    }
                } finally {
                    if (prev === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prev
                }
                return {assigned, created, reactions}
            };

            // Free ticket -> 1 assignment, 1 acceptance comment, 0 refusals
            const freeRes = await runBurst({taken: false});
            expect(freeRes.assigned).toHaveLength(1);
            expect(freeRes.created).toHaveLength(1);
            expect(freeRes.reactions).toHaveLength(0);

            // Taken ticket -> 0 assignments, 1 refusal comment (one mail), reaction-only on subsequent duplicate
            const takenRes = await runBurst({taken: true});
            expect(takenRes.assigned).toHaveLength(0);
            expect(takenRes.created).toHaveLength(1);
            expect(takenRes.reactions.map(r => r.content)).toEqual(['eyes'])
        });
    });

    test.describe('AC-5: canonical pr-admission wire fixture, 43-claim / 6-repo replay, and module isolation', () => {
        test('pr-admission canonical wire fixture: no admissionId in JSON, REST comment.id derived on admitted, spoof-proof, and holders() skips held PRs', () => {
            const reviewAfter = '2027-01-03T10:00:00.000Z';
            const heldMarker  = prAdmissionMarker({
                actorId: 77001, handledCommandId: null, outcome: 'held', pr: 25900, repo: REPO_FULL, reviewAfter
            });
            expect(heldMarker).toBe(
                '<!-- neo-claim:v1 {"kind":"pr-admission","repo":"neomjs/neo","pr":25900,"actorId":77001,"outcome":"held","handledCommandId":null,"reviewAfter":"2027-01-03T10:00:00.000Z"} -->'
            );
            expect(heldMarker).not.toContain('admissionId');

            const admittedMarker = prAdmissionMarker({
                actorId: 77001, handledCommandId: 8800123, outcome: 'admitted', pr: 25900, repo: REPO_FULL, reviewAfter: null
            });
            expect(admittedMarker).toBe(
                '<!-- neo-claim:v1 {"kind":"pr-admission","repo":"neomjs/neo","pr":25900,"actorId":77001,"outcome":"admitted","handledCommandId":8800123,"reviewAfter":null} -->'
            );

            const heldComment     = makeComment('github-actions[bot]', '2027-01-02T10:00:00Z', `Held.\n\n${heldMarker}`, {id: 910001, type: 'Bot'});
            const spoofAdmit      = makeComment('attacker', '2027-01-02T11:00:00Z', admittedMarker, {id: 910002, type: 'User', userId: 77001});
            const wrongActorAdmit = makeComment('github-actions[bot]', '2027-01-02T11:30:00Z', prAdmissionMarker({actorId: 99999, outcome: 'admitted', pr: 25900, repo: REPO_FULL}), {id: 910003, type: 'Bot'});
            const realAdmit       = makeComment('github-actions[bot]', '2027-01-03T11:00:00Z', `Admitted.\n\n${admittedMarker}`, {id: 910004, type: 'Bot'});

            // While held (even with contributor spoof and wrong-actor bot marker): outcome=held, admissionId=null, skipped by holders()
            const heldState = parsePrAdmission([heldComment, spoofAdmit, wrongActorAdmit], {actorId: 77001, pr: 25900, repo: REPO_FULL});
            expect(heldState).toEqual({
                actorId: 77001, admissionId: null, commentId: 910001, handledCommandId: null,
                outcome: 'held', pr: 25900, repo: REPO_FULL, reviewAfter
            });
            expect(hasThroughputNotice([heldComment, spoofAdmit], REPO_FULL, 25900, 77001)).toBe(true);
            expect(claimRecords([heldComment, spoofAdmit])).toHaveLength(1);

            const heldPrObj = {
                additions: 20, author: 'grinder', authorId: 77001, body: 'Resolves #25901', changedFiles: 1,
                comments : [heldComment, spoofAdmit], createdAt: '2027-01-02T10:00:00Z', deletions: 0, isDraft: false,
                number   : 25900, repository: REPO_FULL, state: 'OPEN'
            };
            expect(holders({
                claimant: 'newcomer', comment: makeComment('newcomer', '2027-01-02T12:00:00Z', '/claim', {id: 500, userId: 12}),
                issue   : {assignees: [], labels: [{name: 'help wanted'}], number: 25901}, openPullRequests: [heldPrObj], repository: REPO_FULL
            })).toEqual([]);

            // After valid bot transition to admitted: admissionId derives from REST comment.id (910004), and PR now qualifies!
            const admittedState = parsePrAdmission([heldComment, spoofAdmit, realAdmit], {actorId: 77001, pr: 25900, repo: REPO_FULL});
            expect(admittedState).toEqual({
                actorId: 77001, admissionId: 910004, commentId: 910004, handledCommandId: 8800123,
                outcome: 'admitted', pr: 25900, repo: REPO_FULL, reviewAfter: null
            });
            expect(hasPrAdmissionOutcome([heldComment, realAdmit], {actorId: 77001, outcome: 'admitted', pr: 25900, repo: REPO_FULL})).toBe(true);
            expect(holders({
                claimant        : 'newcomer', comment: makeComment('newcomer', '2027-01-03T12:00:00Z', '/claim', {id: 501, userId: 12}),
                issue           : {assignees: [], labels: [{name: 'help wanted'}], number: 25901},
                openPullRequests: [{...heldPrObj, comments: [heldComment, realAdmit]}], repository: REPO_FULL
            })).toEqual([{kind: 'pull-request', login: 'grinder', number: 25900}]);

            // Competing-PR selector rejects paused & over-limit & good-first-issue-ineligible PRs
            const sel = selectCompetingPrCandidate({
                at              : POST_CUT_AT, excludeLogins: ['prior'], issue: {labels: [{name: 'good first issue'}], number: 25901},
                openPullRequests: [{...heldPrObj, comments: [], number: 25910}],
                repository      : REPO_FULL, throughputs: {grinder: {allowed: true, goodFirstIssueBlocked: true, status: 'ok'}}
            });
            expect(sel).toMatchObject({candidate: null, rejected: [{number: 25910, reason: 'good-first-issue-ineligible'}]});
        });

        test("Ada's 43-claim / 6-repo grinder replay through live claim-responder.yml caps at <= 3 claims, <= 2 refusal comments, reaction-only on rest, and holds over-limit PRs", async () => {
            const
                raw           = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
                script        = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                runWf         = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
                repos         = ['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex', 'create-app', 'benchmarks'],
                login         = 'grinder-bot',
                actorId       = 88088,
                issuesByKey   = new Map(),
                commentsByKey = new Map(),
                prsByKey      = new Map(),
                assignedLog   = [],
                refusalLog    = [],
                reactionLog   = [],
                prHoldLog     = [];

            let   nextId = 100000;
            const keyOf  = (repo, num) => `neomjs/${repo}#${num}`;

            // Build 43 tickets across 6 repos (9 already taken by another contributor, 34 free)
            const plan = [];
            for (let i = 0; i < 43; i++) {
                const repo = repos[i % repos.length], num = 30000 + i, taken = i < 9;
                const k    = keyOf(repo, num);
                issuesByKey.set(k, {
                    assignees: taken ? [{id: 500 + i, login: `other-${i}`}] : [],
                    labels   : [{name: 'help wanted'}],
                    number   : num,
                    state    : 'open'
                });
                commentsByKey.set(k, []);
                plan.push({num, repo, taken})
            }

            const makeGithubFor = currentRepo => {
                const github = {
                    graphql: async (query, vars) => {
                        if (query.includes('ContributorThroughputPrs')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(p\d+):\s*pullRequest\(number:\s*(\d+)\)/g)) {
                                const num = Number(m[2]), pr = prsByKey.get(keyOf(vars.repo, num));
                                repoObj[m[1]] = {
                                    author  : {__typename: 'User', databaseId: actorId, login},
                                    comments: {nodes: (commentsByKey.get(keyOf(vars.repo, num)) || []).map(c => ({author: {__typename: c.user.type, login: c.user.login.replace(/\[bot\]$/, '')}, body: c.body, createdAt: c.created_at, databaseId: c.id})), pageInfo: {hasPreviousPage: false}},
                                    number  : num,
                                    reviews : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        if (query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                const num = Number(m[2]), k = keyOf(vars.repo, num), iss = issuesByKey.get(k);
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: (iss?.assignees || []).map(a => ({login: a.login})), pageInfo: {hasNextPage: false}},
                                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                    comments                      : {nodes: (commentsByKey.get(k) || []).map(c => ({author: {__typename: c.user.type, login: c.user.login.replace(/\[bot\]$/, '')}, body: c.body, createdAt: c.created_at, databaseId: c.id})), pageInfo: {hasPreviousPage: false}},
                                    labels                        : {nodes: (iss?.labels || []).map(l => ({name: l.name})), pageInfo: {hasNextPage: false}},
                                    number                        : num,
                                    state                         : 'OPEN',
                                    timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                    },
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listComments) return [...(commentsByKey.get(keyOf(args.repo, args.issue_number)) || [])];
                        if (fn === github.rest.issues.listEvents) return [];
                        if (fn === github.rest.issues.listForRepo) {
                            if (args.creator) return [...prsByKey.values()].filter(p => p.repo === args.repo);
                            return [...issuesByKey.entries()]
                                .filter(([k, iss]) => k.startsWith(`neomjs/${args.repo}#`) && iss.assignees.some(a => a.login === args.assignee))
                                .map(([, iss]) => iss)
                        }
                        return []
                    },
                    rest: {
                        issues: {
                            addAssignees: async args => {
                                assignedLog.push(`${args.repo}#${args.issue_number}`);
                                const iss = issuesByKey.get(keyOf(args.repo, args.issue_number));
                                iss.assignees.push({id: actorId, login});
                                return {data: iss}
                            },
                            createComment: async args => {
                                const k = keyOf(args.repo, args.issue_number);
                                const c = makeComment('github-actions[bot]', hoursAfter(POST_CUT_AT, 0.001), args.body, {id: ++nextId, type: 'Bot'});
                                commentsByKey.set(k, [...(commentsByKey.get(k) || []), c]);
                                if (args.body.includes('"kind":"pr-admission"')) prHoldLog.push(k);
                                else if (isRefusalBotComment(c, login)) refusalLog.push(k);
                                return {data: c}
                            },
                            get         : async args => ({data: issuesByKey.get(keyOf(args.repo, args.issue_number))}),
                            listComments: Symbol('lc'), listEvents: Symbol('le'), listForRepo: Symbol('lfr')
                        },
                        reactions: {createForIssueComment: async args => { reactionLog.push(args); return {data: {}} }},
                        repos    : {
                            getCollaboratorPermissionLevel: async () => ({data: {permission: 'none'}}),
                            getContent                    : async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.includes('is:merged')) return {data: {incomplete_results: false, items: [], total_count: 0}};
                                if (q.includes('is:pr')) {
                                    const items = [...prsByKey.values()].map(p => ({body: p.body, created_at: p.created_at, id: p.id, number: p.number, repository_url: `https://api.github.com/repos/neomjs/${p.repo}`, state: 'open'}));
                                    return {data: {incomplete_results: false, items, total_count: items.length}}
                                }
                                if (q.includes('assignee:')) {
                                    const items = [...issuesByKey.entries()]
                                        .filter(([, iss]) => iss.assignees.some(a => a.login === login))
                                        .map(([k, iss]) => ({number: iss.number, repository_url: `https://api.github.com/repos/${k.split('#')[0]}`}));
                                    return {data: {incomplete_results: false, items, total_count: items.length}}
                                }
                                if (q.includes('commenter:')) {
                                    const items = [...commentsByKey.entries()]
                                        .filter(([, list]) => list.some(c => c.user.login === login))
                                        .map(([k]) => ({number: Number(k.split('#')[1]), repository_url: `https://api.github.com/repos/${k.split('#')[0]}`}));
                                    return {data: {incomplete_results: false, items, total_count: items.length}}
                                }
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                        }
                    }
                };
                return github
            };

            const prev = process.env.GITHUB_WORKSPACE;
            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                // Fire all 43 claims across 6 repos
                for (let i = 0; i < plan.length; i++) {
                    const {num, repo} = plan[i];
                    const ts          = hoursAfter(POST_CUT_AT, i * 0.01);
                    const cmt         = makeComment(login, ts, '/claim', {id: ++nextId, userId: actorId});
                    commentsByKey.get(keyOf(repo, num)).push(cmt);
                    await runWf(makeGithubFor(repo), {eventName: 'issue_comment', payload: {action: 'created', comment: cmt, issue: {number: num, state: 'open'}}, repo: {owner: 'neomjs', repo}}, {info: () => {}, warning: () => {}})
                }

                // Fire 5 over-limit PRs on free tickets (should all be held with `pr-admission` outcome=held and zero assignment)
                for (let p = 0; p < 5; p++) {
                    const repo = repos[p % repos.length], prNum = 40000 + p, targetNum = 30030 + p;
                    const pr   = {
                        author_association: 'NONE', body: `Resolves #${targetNum}`, created_at: hoursAfter(POST_CUT_AT, 1 + p * 0.01),
                        id                : ++nextId, number: prNum, repo, state: 'open', user: {id: actorId, login, type: 'User'}
                    };
                    prsByKey.set(keyOf(repo, prNum), pr);
                    commentsByKey.set(keyOf(repo, prNum), []);
                    await runWf(makeGithubFor(repo), {eventName: 'pull_request_target', payload: {action: 'opened', pull_request: pr}, repo: {owner: 'neomjs', repo}}, {info: () => {}, warning: () => {}})
                }
            } finally {
                if (prev === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prev
            }

            // Hard guarantees of the reconciled throughput & quiet-refusal policy:
            expect(assignedLog).toHaveLength(3);          // <= 3 accepted claims across all 6 repos!
            expect(refusalLog).toHaveLength(2);           // <= 2 refusal comments across 24h!
            expect(reactionLog).toHaveLength(38);         // Remaining 38 refused claims -> reaction-only (`eyes`)!
            expect(reactionLog.every(r => r.content === 'eyes')).toBe(true);
            expect(prHoldLog).toHaveLength(5);            // Every over-limit PR gets exactly 1 `pr-admission` hold comment!
        });

        test('module isolation and workflow wiring: claimResponse/contributorStanding keep zero new imports and workflows fetch contributorPolicy.mjs', () => {
            const claimSrc    = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimResponse.mjs'), 'utf8');
            const standingSrc = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorStanding.mjs'), 'utf8');
            const policySrc   = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorPolicy.mjs'), 'utf8');
            const claimWf     = fs.readFileSync(WORKFLOW_PATH, 'utf8');
            const mergeWf     = fs.readFileSync(MERGE_WF_PATH, 'utf8');

            expect([...claimSrc.matchAll(/^\s*import\b/gm)]).toHaveLength(0);
            expect([...standingSrc.matchAll(/^\s*import\b[^;]*?from\s+'([^']+)'/gm)].map(m => m[1])).toEqual(['./claimResponse.mjs']);
            expect([...policySrc.matchAll(/^\s*import\b[^;]*?from\s+'([^']+)'/gm)].map(m => m[1])).toEqual(['./claimResponse.mjs']);

            expect(claimWf).toContain("contains(github.event.issue.labels.*.name, 'help appreciated')");
            expect(claimWf).toContain('contributorPolicy.mjs');
            expect(claimWf).toContain('contributorThroughput.mjs');
            expect(mergeWf).toContain('contributorPolicy.mjs');
            expect(mergeWf).toContain('contributorThroughput.mjs');

            const heldNotice = renderPrThroughputNotice({
                actorId: 77001, author: 'dev', prNumber: 25900, repo: REPO_FULL, repoUrl: REPO_URL, reviewEligibleAt: '2027-01-03T10:00:00.000Z'
            });
            expect(heldNotice).toContain('"kind":"pr-admission"');
            expect(heldNotice).toContain('Until then, someone else can take the ticket.');
            expect(heldNotice).not.toContain('per repository');

            const pausedRefusal = renderClaimThroughputRefusal({
                claimant: 'bot-sprayer', commentId: 123, paused: true, pausedEntry: pausedFixture(), repoUrl: REPO_URL
            });
            expect(pausedRefusal).toContain('contributors/paused.json');
            expect(pausedRefusal).toContain('<!-- claim-refused:123 -->');
        });
    });

    test.describe('Round-1 review regressions: withdrawal/expiry fallback, cutoff pairing, self-found persistence, PR history truncation, and merge-comment full count', () => {
        test('RA-1: withdrawal and expiry fallback exclude held PRs, admit admitted control, and fail closed on incomplete history', async () => {
            const
                raw          = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
                script       = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                runWf        = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
                jan2ClaimAt  = '2027-01-02T10:00:00Z',
                jan2PrAt     = '2027-01-02T12:00:00Z',
                jan2Withdraw = '2027-01-02T14:00:00Z',
                heldMarker   = prAdmissionMarker({actorId: 82, handledCommandId: null, outcome: 'held', pr: 25107, repo: REPO_FULL, reviewAfter: '2027-01-03T12:00:00.000Z'}),
                admitMarker  = prAdmissionMarker({actorId: 82, handledCommandId: 901, outcome: 'admitted', pr: 25107, repo: REPO_FULL, reviewAfter: null}),
                heldBotCmt   = makeComment('github-actions[bot]', '2027-01-02T12:05:00Z', `Held.\n\n${heldMarker}`, {id: 9501, type: 'Bot'}),
                admitBotCmt  = makeComment('github-actions[bot]', '2027-01-02T13:00:00Z', `Admitted.\n\n${admitMarker}`, {id: 9502, type: 'Bot'});

            const runWithdrawalReplay = async ({bobPrComments = [], commentsTruncated = false, prGraphqlThrows = false}) => {
                const
                    claimCmt    = makeComment('alice', jan2ClaimAt, '/claim', {id: 8201, userId: 81}),
                    withdrawCmt = makeComment('alice', jan2Withdraw, '/unclaim', {id: 8202, userId: 81}),
                    assignEv    = {assignee: {login: 'alice'}, created_at: '2027-01-02T10:00:10Z', event: 'assigned'},
                    issue       = {assignees: [{id: 81, login: 'alice'}], labels: [{name: 'help wanted'}], number: 24949, state: 'open'},
                    bobPrNode   = {
                        additions: 42, author: {__typename: 'User', databaseId: 82, login: 'bob'}, body: 'Resolves #24949', changedFiles: 2,
                        comments : {
                            nodes   : bobPrComments.map(c => ({author: {__typename: c.user.type, login: c.user.login.replace(/\[bot\]$/, '')}, body: c.body, createdAt: c.created_at, databaseId: c.id})),
                            pageInfo: {hasPreviousPage: commentsTruncated}
                        },
                        commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: jan2PrAt,
                        databaseId      : 7001, deletions: 4, isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', merged: false, number: 25107,
                        repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                        state           : 'OPEN', statusCheckRollup: {state: 'SUCCESS'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                        userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                    },
                    commentsMap = new Map([[24949, [claimCmt, withdrawCmt]], [25107, [...bobPrComments]]]),
                    assigned    = [],
                    unassigned  = [],
                    created     = [];

                const github = {
                    graphql: async (query, vars) => {
                        if (query.includes('ContributorThroughputPrs')) {
                            if (prGraphqlThrows) throw new Error('PR GraphQL unavailable');
                            const repoObj = {};
                            for (const m of query.matchAll(/(p\d+):\s*pullRequest\(number:\s*(\d+)\)/g)) {
                                const num = Number(m[2]);
                                repoObj[m[1]] = {
                                    author                 : {__typename: 'User', databaseId: 82, login: 'bob'},
                                    closingIssuesReferences: {nodes: [{author: {__typename: 'User', databaseId: 1, login: 'maint'}, authorAssociation: 'MEMBER', labels: {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}}, number: 24949}], pageInfo: {hasNextPage: false}},
                                    comments               : {nodes: bobPrNode.comments.nodes, pageInfo: {hasPreviousPage: commentsTruncated}},
                                    number                 : num,
                                    reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        if (query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                                    author                        : {__typename: 'User', databaseId: 1, login: 'maint'},
                                    authorAssociation             : 'MEMBER',
                                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                    comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels                        : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                                    number                        : Number(m[2]),
                                    state                         : 'OPEN',
                                    timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [bobPrNode], pageInfo: {endCursor: null, hasNextPage: false}}}}}
                    },
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listComments) return [...(commentsMap.get(args.issue_number) || [])];
                        if (fn === github.rest.issues.listEvents) return [assignEv];
                        if (fn === github.rest.issues.listForRepo) {
                            if (args.creator === 'bob') return [{body: 'Resolves #24949', created_at: jan2PrAt, id: 7001, number: 25107, pull_request: {}, state: 'open'}];
                            return []
                        }
                        return []
                    },
                    rest: {
                        issues: {
                            addAssignees   : async args => { assigned.push(args); issue.assignees.push({id: 82, login: args.assignees[0]}); return {data: issue} },
                            createComment  : async args => { created.push(args); return {data: {id: 9900 + created.length}} },
                            get            : async () => ({data: {...issue, assignees: [...issue.assignees]}}),
                            listComments   : Symbol('lc'), listEvents: Symbol('le'), listForRepo: Symbol('lfr'),
                            removeAssignees: async args => {
                                unassigned.push(args);
                                issue.assignees = issue.assignees.filter(a => !args.assignees.includes(a.login));
                                return {data: issue}
                            }
                        },
                        repos : {
                            getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                            getContent                    : async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.includes('is:pr') && q.includes('author:bob')) {
                                    return {data: {incomplete_results: false, items: [{body: 'Resolves #24949', created_at: jan2PrAt, id: 7001, number: 25107, repository_url: `https://api.github.com/repos/${REPO_FULL}`, state: 'open'}], total_count: 1}}
                                }
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                        }
                    }
                };

                const prev = process.env.GITHUB_WORKSPACE;
                process.env.GITHUB_WORKSPACE = process.cwd();
                try {
                    await runWf(github, {eventName: 'issue_comment', payload: {action: 'created', comment: withdrawCmt, issue: {number: 24949, state: 'open'}}, repo: {owner: 'neomjs', repo: 'neo'}}, {info: () => {}, warning: () => {}})
                } finally {
                    if (prev === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prev
                }
                return {assigned, created, unassigned}
            };

            // 1. Held PR stays out of reassignment on withdrawal
            const heldRes = await runWithdrawalReplay({bobPrComments: [heldBotCmt]});
            expect(heldRes.unassigned).toHaveLength(1);
            expect(heldRes.assigned).toEqual([]);
            expect(heldRes.created.some(c => c.body.includes('Claim coordination update'))).toBe(false);

            // 2. Admitted control receives custody and coordination notices
            const admittedRes = await runWithdrawalReplay({bobPrComments: [heldBotCmt, admitBotCmt]});
            expect(admittedRes.unassigned).toHaveLength(1);
            expect(admittedRes.assigned).toEqual([{assignees: ['bob'], issue_number: 24949, owner: 'neomjs', repo: 'neo'}]);
            expect(admittedRes.created.some(c => c.issue_number === 24949 && c.body.includes('Claim coordination update'))).toBe(true);
            expect(admittedRes.created.some(c => c.issue_number === 25107 && c.body.includes('Custody grants review priority only'))).toBe(true);

            // 3. Incomplete history (truncated comments OR throwing PR GraphQL) fails closed with zero reassignment
            const truncRes = await runWithdrawalReplay({bobPrComments: [], commentsTruncated: true});
            expect(truncRes.unassigned).toHaveLength(1);
            expect(truncRes.assigned).toEqual([]);

            const errRes = await runWithdrawalReplay({bobPrComments: [], prGraphqlThrows: true});
            expect(errRes.unassigned).toHaveLength(1);
            expect(errRes.assigned).toEqual([]);

            // 4. Scheduled expiry also forwards `throughputs` and rejects held PRs cleanly
            const expiredDecision = decideScheduledExpiry({
                claimLimits     : {bob: 1},
                comments        : [makeComment('alice', '2027-01-01T10:00:00Z', '/claim', {id: 8201, userId: 81})],
                events          : [{assignee: {login: 'alice'}, created_at: '2027-01-01T10:00:10Z', event: 'assigned'}],
                heldByAuthorMap : {bob: []},
                issue           : {assignees: [{id: 81, login: 'alice'}], labels: [{name: 'help wanted'}], number: 24949, state: 'open'},
                now             : '2027-01-02T12:00:00Z',
                openPullRequests: [{
                    additions        : 40, author: 'bob', authorId: 82, body: 'Resolves #24949', changedFiles: 2,
                    comments         : [heldBotCmt], createdAt: '2027-01-02T11:00:00Z', deletions: 2, isDraft: false,
                    mergeStateStatus : 'CLEAN', mergeable: 'MERGEABLE', number: 25107, repository: REPO_FULL, state: 'OPEN',
                    statusCheckRollup: {state: 'SUCCESS'}
                }],
                permissions: {alice: 'read', bob: 'read'},
                repoUrl    : REPO_URL,
                throughputs: new Map([[25107, {allowed: true, status: 'ok'}]])
            });
            expect(expiredDecision.releases).toHaveLength(1);
            expect(expiredDecision.fallback).toBeUndefined();
            const directHeldCoord = decideCompetingPrCoordination({
                at              : '2027-01-02T12:00:00Z',
                claimLimits     : {bob: 1},
                comments        : [],
                heldByAuthorMap : {bob: []},
                issue           : {assignees: [], labels: [{name: 'help wanted'}], number: 24949, state: 'open'},
                openPullRequests: [{
                    additions        : 40, author: 'bob', authorId: 82, body: 'Resolves #24949', changedFiles: 2,
                    comments         : [heldBotCmt], createdAt: '2027-01-02T11:00:00Z', deletions: 2, isDraft: false,
                    mergeStateStatus : 'CLEAN', mergeable: 'MERGEABLE', number: 25107, repository: REPO_FULL, state: 'OPEN',
                    statusCheckRollup: {state: 'SUCCESS'}
                }],
                permissions: {bob: 'read'},
                priorAuthor: 'alice',
                repoUrl    : REPO_URL,
                throughputs: new Map([[25107, {allowed: false, overLimit: true, status: 'ok'}]])
            });
            expect(directHeldCoord.status).toBe('none');
            expect(directHeldCoord.assign).toBeNull()
        });

        test('RA-2: pairs accepted claims with linked PRs BEFORE applying the 24h cutoff in both evaluator and collector', async () => {
            const
                at          = '2027-01-03T12:00:00Z',
                claim25hAgo = '2027-01-02T11:00:00Z',
                pr23hAgo    = '2027-01-02T13:00:00Z',
                claim4hAgo  = '2027-01-03T08:00:00Z',
                claim3hAgo  = '2027-01-03T09:00:00Z',
                ps          = policyStateFixture();

            // 1. Direct evaluator: 25h-old accepted claim + 23h-old linked open PR + two recent claims -> 2 daily slots (NOT 3!)
            const evalRes = evaluateContributorThroughput({
                actorId     : 55001,
                at,
                mode        : 'claim',
                openPrs     : [{createdAt: pr23hAgo, linkedIssueNumbers: [26010], number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                policyState : ps,
                recentClaims: [
                    {effectiveAt: claim25hAgo, hasOpenedPr: true, issueNumber: 26010, repository: REPO_FULL},
                    {effectiveAt: claim4hAgo, hasOpenedPr: false, issueNumber: 26011, repository: REPO_FULL},
                    {effectiveAt: claim3hAgo, hasOpenedPr: false, issueNumber: 26012, repository: REPO_FULL}
                ],
                recentPrs              : [{createdAt: pr23hAgo, linkedIssueNumbers: [26010], number: 26101, repository: REPO_FULL, state: 'OPEN'}],
                repository             : REPO_FULL,
                unfulfilledReservations: [{effectiveAt: claim3hAgo, issueNumber: 26012, repository: REPO_FULL}]
            });
            expect(evalRes).toMatchObject({
                allowed         : true,
                atCeiling       : false,
                orgAtCap        : false,
                orgCount        : 2,
                outstandingCount: 2,
                stockAtCap      : false
            });

            // 2. Collector boundary: the target ticket was claimed 25h ago (absent from commenter search) and closed by a linked pull request opened 23h ago
            const makeAcceptedIssueNode = (num, effectiveAt, {assigned = true, linkedPr = null, state = 'OPEN'} = {}) => ({
                assignees                     : {nodes: assigned ? [{login: 'dev'}] : [], pageInfo: {hasNextPage: false}},
                author                        : {__typename: 'User', databaseId: 1, login: 'maint'},
                authorAssociation             : 'MEMBER',
                closedByPullRequestsReferences: {
                    nodes   : linkedPr ? [linkedPr] : [],
                    pageInfo: {hasNextPage: false}
                },
                comments                      : {
                    nodes   : [{
                        author    : {__typename: 'Bot', login: 'github-actions'},
                        body      : `Assigned!\n\n${claimReceiptMarker({commentId: 2000 + num, effectiveAt, issue: num, login: 'dev', repo: REPO_FULL})}`,
                        createdAt : effectiveAt,
                        databaseId: 3000 + num
                    }],
                    pageInfo: {hasPreviousPage: false}
                },
                labels       : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                number       : num,
                state,
                timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
            });

            const issueNodes = new Map([
                [26010, makeAcceptedIssueNode(26010, claim25hAgo, {assigned: true, linkedPr: {author: {login: 'dev'}, createdAt: pr23hAgo, merged: false, number: 26101, repository: {nameWithOwner: REPO_FULL}, state: 'OPEN'}})],
                [26011, makeAcceptedIssueNode(26011, claim4hAgo,  {assigned: false, state: 'CLOSED'})],
                [26012, makeAcceptedIssueNode(26012, claim3hAgo,  {assigned: true, state: 'OPEN'})]
            ]);

            const github = {
                graphql: async query => {
                    if (query.includes('ContributorThroughputPrs')) {
                        return {
                            repository: {
                                p0: {
                                    author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                                    closingIssuesReferences: {nodes: [{author: {__typename: 'User', databaseId: 1, login: 'maint'}, authorAssociation: 'MEMBER', labels: {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}}, number: 26010}], pageInfo: {hasNextPage: false}},
                                    comments               : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    number                 : 26101,
                                    reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                        }
                    }
                    const repoObj = {};
                    for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                        repoObj[m[1]] = issueNodes.get(Number(m[2]))
                    }
                    return {repository: repoObj}
                },
                paginate: async () => [],
                rest    : {
                    issues: {listForRepo: Symbol('lfr')},
                    repos : {getContent: async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])},
                    search: {
                        issuesAndPullRequests: async ({q}) => {
                            if (q.includes('is:pr')) {
                                return {data: {incomplete_results: false, items: [{body: 'Resolves #26010', created_at: pr23hAgo, id: 9101, number: 26101, repository_url: `https://api.github.com/repos/${REPO_FULL}`, state: 'open'}], total_count: 1}}
                            }
                            if (q.includes('assignee:dev')) {
                                return {data: {incomplete_results: false, items: [{number: 26012, repository_url: `https://api.github.com/repos/${REPO_FULL}`}], total_count: 1}}
                            }
                            if (q.includes('commenter:dev')) {
                                // The older ticket is intentionally absent from commenter search (last commented 25h ago).
                                return {data: {incomplete_results: false, items: [26011, 26012].map(number => ({number, repository_url: `https://api.github.com/repos/${REPO_FULL}`})), total_count: 2}}
                            }
                            return {data: {incomplete_results: false, items: [], total_count: 0}}
                        }
                    }
                }
            };

            const colRes = await resolveContributorThroughput({
                actorId: 55001, at, github, login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
            });
            expect(colRes).toMatchObject({
                allowed         : true,
                orgAtCap        : false,
                orgCount        : 2,
                outstandingCount: 2,
                status          : 'ok'
            })
        });

        test('RA-3: collector preserves self-found uncurated bug status across history reads (0/0 before admission, 1/1 from admission, including delayed decision)', async () => {
            expect(buildThroughputPrsQuery([26201])).toContain('closingIssuesReferences');

            const runSelfFoundRead = async ({at, prCreatedAt, prState = 'open', prUpdatedAt = prCreatedAt, reviews = [], useClosingRefs = true}) => {
                const github = {
                    graphql: async query => {
                        if (query.includes('ContributorThroughputPrs')) {
                            return {
                                repository: {
                                    p0: {
                                        author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                                        closingIssuesReferences: {
                                            nodes   : useClosingRefs ? [{
                                                author           : {__typename: 'User', databaseId: 55001, login: 'dev'},
                                                authorAssociation: 'NONE',
                                                labels           : {nodes: [{name: 'bug'}], pageInfo: {hasNextPage: false}},
                                                number           : 26200
                                            }] : [],
                                            pageInfo: {hasNextPage: false}
                                        },
                                        comments: {nodes: [], pageInfo: {hasPreviousPage: false}},
                                        number  : 26201,
                                        reviews : {nodes: reviews, pageInfo: {hasPreviousPage: false}}
                                    }
                                }
                            }
                        }
                        return {
                            repository: {
                                i0: {
                                    assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                                    author                        : {__typename: 'User', databaseId: 55001, login: 'dev'},
                                    authorAssociation             : 'NONE',
                                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                    comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels                        : {nodes: [{name: 'bug'}], pageInfo: {hasNextPage: false}},
                                    number                        : 26200,
                                    state                         : prState === 'open' ? 'OPEN' : 'CLOSED',
                                    timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                        }
                    },
                    paginate: async () => [],
                    rest    : {
                        issues: {listForRepo: Symbol('lfr')},
                        repos : {getContent: async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])},
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.includes('is:pr') && (!q.includes('is:open') || prState === 'open')) {
                                    return {
                                        data: {
                                            incomplete_results: false,
                                            items             : [{
                                                body          : 'Resolves #26200',
                                                created_at    : prCreatedAt,
                                                id            : 9201,
                                                number        : 26201,
                                                repository_url: `https://api.github.com/repos/${REPO_FULL}`,
                                                state         : prState,
                                                updated_at    : prUpdatedAt
                                            }],
                                            total_count       : 1
                                        }
                                    }
                                }
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                        }
                    }
                };
                return resolveContributorThroughput({
                    actorId: 55001, at, github, login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
                })
            };

            // 1. Before maintainer admission (via closingIssuesReferences AND via body-fallback issue inspection) -> 0/0
            const beforeAdmit = await runSelfFoundRead({at: '2027-01-02T14:00:00Z', prCreatedAt: '2027-01-02T12:00:00Z'});
            expect(beforeAdmit).toMatchObject({allowed: true, orgCount: 0, outstandingCount: 0, status: 'ok'});

            const beforeAdmitFallback = await runSelfFoundRead({at: '2027-01-02T14:00:00Z', prCreatedAt: '2027-01-02T12:00:00Z', useClosingRefs: false});
            expect(beforeAdmitFallback).toMatchObject({allowed: true, orgCount: 0, outstandingCount: 0, status: 'ok'});

            // 2. After same-window maintainer admission -> 1/1
            const afterAdmit = await runSelfFoundRead({
                at         : '2027-01-02T14:00:00Z',
                prCreatedAt: '2027-01-02T12:00:00Z',
                reviews    : [{author: {__typename: 'User', login: 'neo-gpt-sophie'}, authorAssociation: 'MEMBER', submittedAt: '2027-01-02T13:00:00Z'}]
            });
            expect(afterAdmit).toMatchObject({allowed: true, orgCount: 1, outstandingCount: 1, status: 'ok'});

            // 3. Delayed decision: PR opened 30h ago, admitted 2h ago -> 1/1 while open, 1/0 after merge
            const delayedOpen = await runSelfFoundRead({
                at         : '2027-01-03T18:00:00Z',
                prCreatedAt: '2027-01-02T12:00:00Z',
                prUpdatedAt: '2027-01-03T16:00:00Z',
                reviews    : [{author: {__typename: 'User', login: 'neo-gpt-sophie'}, authorAssociation: 'MEMBER', submittedAt: '2027-01-03T16:00:00Z'}]
            });
            expect(delayedOpen).toMatchObject({allowed: true, orgCount: 1, outstandingCount: 1, status: 'ok'});

            const delayedMerged = await runSelfFoundRead({
                at         : '2027-01-03T18:00:00Z',
                prCreatedAt: '2027-01-02T12:00:00Z',
                prState    : 'closed',
                prUpdatedAt: '2027-01-03T17:00:00Z',
                reviews    : [{author: {__typename: 'User', login: 'neo-gpt-sophie'}, authorAssociation: 'MEMBER', submittedAt: '2027-01-03T16:00:00Z'}]
            });
            expect(delayedMerged).toMatchObject({allowed: true, orgCount: 1, outstandingCount: 0, status: 'ok'})
        });

        test('RA-4: missing or truncated PR history fails closed as unknown while complete empty history stays ok', async () => {
            const
                heldMarker = prAdmissionMarker({actorId: 55001, handledCommandId: null, outcome: 'held', pr: 26301, repo: REPO_FULL, reviewAfter: null}),
                runPrProbe = async ({graphqlImpl}) => {
                    const github = {
                        graphql : graphqlImpl,
                        paginate: async () => [],
                        rest    : {
                            issues: {listForRepo: Symbol('lfr')},
                            repos : {getContent: async ({path: file}) => file.endsWith('policy.json') ? b64(DEFAULT_POLICY) : b64([])},
                            search: {
                                issuesAndPullRequests: async ({q}) => {
                                    if (q.includes('is:pr')) {
                                        return {data: {incomplete_results: false, items: [{body: 'Fix detail', created_at: '2027-01-02T10:00:00Z', id: 9301, number: 26301, repository_url: `https://api.github.com/repos/${REPO_FULL}`, state: 'open'}], total_count: 1}}
                                    }
                                    return {data: {incomplete_results: false, items: [], total_count: 0}}
                                }
                            }
                        }
                    };
                    return resolveContributorThroughput({
                        actorId: 55001, at: POST_CUT_AT, github, login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
                    })
                };

            // Control 1: Held marker with complete history -> 0/0 ok
            const heldRes = await runPrProbe({
                graphqlImpl: async () => ({
                    repository: {
                        p0: {
                            author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                            closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                            comments               : {nodes: [{author: {__typename: 'Bot', login: 'github-actions'}, body: heldMarker, createdAt: '2027-01-02T10:01:00Z', databaseId: 4001}], pageInfo: {hasPreviousPage: false}},
                            number                 : 26301,
                            reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        }
                    }
                })
            });
            expect(heldRes).toMatchObject({orgCount: 0, outstandingCount: 0, status: 'ok', unknown: false});

            // Control 2: Complete empty PR history -> 1/1 ok
            const emptyRes = await runPrProbe({
                graphqlImpl: async () => ({
                    repository: {
                        p0: {
                            author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                            closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                            comments               : {nodes: [], pageInfo: {hasPreviousPage: false}},
                            number                 : 26301,
                            reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        }
                    }
                })
            });
            expect(emptyRes).toMatchObject({orgCount: 1, outstandingCount: 1, status: 'ok', unknown: false});

            // Failure 1: Throwing PR GraphQL query -> unknown
            const threwRes = await runPrProbe({graphqlImpl: async () => { throw new Error('GraphQL timeout') }});
            expect(threwRes).toMatchObject({reason: 'graphql-pr-read-failed', status: 'unknown', unknown: true});

            // Failure 2: Truncated comments page without marker -> unknown
            const truncCommentsRes = await runPrProbe({
                graphqlImpl: async () => ({
                    repository: {
                        p0: {
                            author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                            closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                            comments               : {nodes: [], pageInfo: {hasPreviousPage: true}},
                            number                 : 26301,
                            reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        }
                    }
                })
            });
            expect(truncCommentsRes).toMatchObject({reason: 'graphql-pr-history-truncated', status: 'unknown', unknown: true});

            // Failure 3: Truncated reviews page without marker -> unknown
            const truncReviewsRes = await runPrProbe({
                graphqlImpl: async () => ({
                    repository: {
                        p0: {
                            author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                            closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                            comments               : {nodes: [], pageInfo: {hasPreviousPage: false}},
                            number                 : 26301,
                            reviews                : {nodes: [], pageInfo: {hasPreviousPage: true}}
                        }
                    }
                })
            });
            expect(truncReviewsRes).toMatchObject({reason: 'graphql-pr-history-truncated', status: 'unknown', unknown: true});

            // Failure 4: Truncated closingIssuesReferences -> unknown
            const truncClosingRes = await runPrProbe({
                graphqlImpl: async () => ({
                    repository: {
                        p0: {
                            author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                            closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: true}},
                            comments               : {nodes: [], pageInfo: {hasPreviousPage: false}},
                            number                 : 26301,
                            reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        }
                    }
                })
            });
            expect(truncClosingRes).toMatchObject({reason: 'graphql-pr-history-truncated', status: 'unknown', unknown: true})
        });

        test('RA-5: live merge-comment.yml uses full claim activity count and suppresses invitations at 3/24h ceiling', async () => {
            const
                raw    = fs.readFileSync(MERGE_WF_PATH, 'utf8'),
                body   = raw.split('script: |\n')[1],
                indent = body.match(/^ */)[0].length,
                script = body.split('\n').map(line => line.slice(indent)).join('\n'),
                runWf  = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script);

            const runMergeReplay = async ({otherClaimIssues}) => {
                const
                    mergedAt       = '2027-01-03T12:00:00Z',
                    created        = [],
                    warnings       = [],
                    coldReadyCalls = [];

                const makeClaimNode = (num, ts) => ({
                    assignees                     : {nodes: [{login: 'dev'}], pageInfo: {hasNextPage: false}},
                    author                        : {__typename: 'User', databaseId: 1, login: 'maint'},
                    authorAssociation             : 'MEMBER',
                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                    comments                      : {
                        nodes   : [{
                            author    : {__typename: 'Bot', login: 'github-actions'},
                            body      : `Assigned!\n\n${claimReceiptMarker({commentId: 4000 + num, effectiveAt: ts, issue: num, login: 'dev', repo: REPO_FULL})}`,
                            createdAt : ts,
                            databaseId: 5000 + num
                        }],
                        pageInfo: {hasPreviousPage: false}
                    },
                    labels       : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                    number       : num,
                    state        : 'OPEN',
                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                });

                const issueMap = new Map(otherClaimIssues.map(({num, ts}) => [num, makeClaimNode(num, ts)]));
                issueMap.set(26400, {
                    assignees                     : {nodes: [{login: 'dev'}], pageInfo: {hasNextPage: false}},
                    author                        : {__typename: 'User', databaseId: 1, login: 'maint'},
                    authorAssociation             : 'MEMBER',
                    closedByPullRequestsReferences: {nodes: [{author: {login: 'dev'}, createdAt: '2027-01-03T10:00:00Z', merged: true, number: 26401, repository: {nameWithOwner: REPO_FULL}, state: 'MERGED'}], pageInfo: {hasNextPage: false}},
                    comments                      : {
                        nodes   : [{
                            author    : {__typename: 'Bot', login: 'github-actions'},
                            body      : `Assigned!\n\n${claimReceiptMarker({commentId: 4400, effectiveAt: '2027-01-03T09:00:00Z', issue: 26400, login: 'dev', repo: REPO_FULL})}`,
                            createdAt : '2027-01-03T09:00:00Z',
                            databaseId: 5400
                        }],
                        pageInfo: {hasPreviousPage: false}
                    },
                    labels       : {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                    number       : 26400,
                    state        : 'CLOSED',
                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                });

                const github = {
                    graphql: async query => {
                        if (query.includes('ContributorThroughputPrs')) {
                            return {
                                repository: {
                                    p0: {
                                        author                 : {__typename: 'User', databaseId: 55001, login: 'dev'},
                                        closingIssuesReferences: {nodes: [{author: {__typename: 'User', databaseId: 1, login: 'maint'}, authorAssociation: 'MEMBER', labels: {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}}, number: 26400}], pageInfo: {hasNextPage: false}},
                                        comments               : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                        number                 : 26401,
                                        reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                    }
                                }
                            }
                        }
                        if (query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                repoObj[m[1]] = issueMap.get(Number(m[2]))
                            }
                            return {repository: repoObj}
                        }
                        if (query.includes('ColdReadyCandidates')) {
                            coldReadyCalls.push(query);
                            return {
                                repository: {
                                    i0       : {
                                        assignees : {nodes: [], pageInfo: {hasNextPage: false}}, author: {__typename: 'User', login: 'maint'}, authorAssociation: 'MEMBER',
                                        blockedBy : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0}, blocking: {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                                        body      : 'Ready ticket.', closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                        comments  : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: '2027-01-01T10:00:00Z',
                                        databaseId: 7999, labels: {nodes: [{name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                                        number    : 26499, state: 'OPEN', timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                                    },
                                    isPrivate: false
                                }
                            }
                        }
                        return {repository: {pullRequest: {closingIssuesReferences: {nodes: [{labels: {nodes: [{name: 'help wanted'}]}}], pageInfo: {hasNextPage: false}}}}}
                    },
                    paginate: async fn => {
                        if (fn === github.rest.issues.listComments) return [];
                        return []
                    },
                    rest: {
                        issues: {
                            createComment: async args => { created.push(args); return {data: {id: 8801}} },
                            listComments : Symbol('lc'), listForRepo: Symbol('lfr')
                        },
                        pulls: {listFiles: async () => ({data: [{filename: 'src/data/Store.mjs'}]})},
                        repos: {
                            getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                            getContent                    : async ({path: file}) => {
                                if (file.endsWith('policy.json')) return b64(DEFAULT_POLICY);
                                if (file.endsWith('optout.json')) return b64([]);
                                if (file.startsWith('badges/')) return {data: []};
                                return b64([])
                            }
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.includes('is:merged')) return {data: {incomplete_results: false, items: [], total_count: 1}};
                                if (q.includes('is:pr') && !q.includes('is:open')) {
                                    return {data: {incomplete_results: false, items: [{body: 'Resolves #26400', created_at: '2027-01-03T10:00:00Z', id: 9401, number: 26401, repository_url: `https://api.github.com/repos/${REPO_FULL}`, state: 'closed', updated_at: mergedAt}], total_count: 1}}
                                }
                                if (q.includes('assignee:dev')) {
                                    const items = otherClaimIssues.map(({num}) => ({number: num, repository_url: `https://api.github.com/repos/${REPO_FULL}`}));
                                    return {data: {incomplete_results: false, items, total_count: items.length}}
                                }
                                if (q.includes('commenter:dev')) {
                                    const items = [26400, ...otherClaimIssues.map(c => c.num)].map(number => ({number, repository_url: `https://api.github.com/repos/${REPO_FULL}`}));
                                    return {data: {incomplete_results: false, items, total_count: items.length}}
                                }
                                if (q.includes('no:assignee')) {
                                    return {data: {incomplete_results: false, items: [{labels: [{name: 'help wanted'}], number: 26499, title: 'Ready ticket'}], total_count: 1}}
                                }
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                        }
                    }
                };

                const
                    summary   = {addCodeBlock() { return this }, addHeading() { return this }, write: async () => {}},
                    prevWs    = process.env.GITHUB_WORKSPACE,
                    prevFetch = process.env.FETCH_OUTCOME;
                process.env.GITHUB_WORKSPACE = process.cwd();
                process.env.FETCH_OUTCOME    = 'success';
                try {
                    await runWf(
                        github,
                        {
                            eventName: 'pull_request_target',
                            payload  : {
                                pull_request: {
                                    author_association: 'CONTRIBUTOR', body: 'Resolves #26400', created_at: '2027-01-03T10:00:00Z',
                                    merged            : true, merged_at: mergedAt, number: 26401, state: 'closed',
                                    user              : {id: 55001, login: 'dev', type: 'User'}
                                }
                            },
                            repo     : {owner: 'neomjs', repo: 'neo'}
                        },
                        {info: () => {}, summary, warning: msg => warnings.push(msg)}
                    )
                } finally {
                    if (prevWs === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prevWs;
                    if (prevFetch === undefined) delete process.env.FETCH_OUTCOME; else process.env.FETCH_OUTCOME = prevFetch
                }
                return {coldReadyCalls, created, warnings}
            };

            // 1 just-merged ticket + 2 accepted unpaired claims in last 24h -> 3 daily / 2 open -> suppresses invitation!
            const atCeilingRes = await runMergeReplay({
                otherClaimIssues: [
                    {num: 26402, ts: '2027-01-03T10:30:00Z'},
                    {num: 26403, ts: '2027-01-03T11:00:00Z'}
                ]
            });
            expect(atCeilingRes.warnings).toEqual([]);
            expect(atCeilingRes.coldReadyCalls).toEqual([]);
            expect(atCeilingRes.created).toHaveLength(1);
            expect(atCeilingRes.created[0].body).toContain('Contributor pace limit');
            expect(atCeilingRes.created[0].body).not.toContain('Next, if you want one');
            expect(atCeilingRes.created[0].body).not.toContain('#26499');

            // Control: 1 just-merged ticket + 1 accepted unpaired claim -> 2 daily / 1 open -> invites next ticket!
            const belowCapRes = await runMergeReplay({
                otherClaimIssues: [{num: 26402, ts: '2027-01-03T10:30:00Z'}]
            });
            expect(belowCapRes.warnings).toEqual([]);
            expect(belowCapRes.created).toHaveLength(1);
            expect(belowCapRes.created[0].body).toContain('Next, if you want one');
            expect(belowCapRes.created[0].body).toContain('#26499')
        });
    });
});
