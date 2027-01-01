import {execFileSync} from 'node:child_process';
import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';
import * as yaml      from 'js-yaml';

import * as claimResponseModule from '../../../../../buildScripts/util/claimResponse.mjs';
import {
    CLAIM_24H_SINCE,
    CLAIM_RELEASE_SINCE,
    CLAIM_WINDOW_DAYS,
    CLAIM_WINDOW_HOURS,
    LEGACY_CLAIM_WINDOW_DAYS,
    REVIEW_RESPONSE_WINDOW_HOURS,
    TEAM_ASSOCIATIONS,
    claimReceiptMarker,
    claimRecords,
    claimText,
    closeTargets,
    decideClaim,
    decideUncuratedClaim,
    earlierClaim,
    effectiveClaimTimestamp,
    evaluateClaimState,
    evaluatePullRequestQualification,
    holders,
    isClaim,
    isExplicitSlashClaim,
    isTeamPermission,
    isWithdrawal,
    latestReopenEpochMs,
    overlapMarker,
    parseFiniteExtension,
    pickAlternatives,
    releaseMarker,
    renderReply,
    replyMarker,
    staleAssignees,
    withdrawalMarker
} from '../../../../../buildScripts/util/claimResponse.mjs';
import {
    changedCloseTargets,
    coordinationMarker,
    decideCompetingPrCoordination,
    decidePullRequestRelease,
    decidePullRequestTarget,
    decideScheduledExpiry,
    decideTargetRemoval,
    decideWithdrawal,
    expiryMarker,
    renderCoordinationNotice,
    renderExpiryNotice,
    renderOverlapNotice,
    renderScheduledExpirySummary,
    renderWithdrawalReply,
    selectCompetingPrCandidate
} from '../../../../../buildScripts/util/claimExpiry.mjs';
import {decideClaimHint} from '../../../../../buildScripts/util/claimGuidance.mjs';
import {standing}        from '../../../../../buildScripts/util/contributorStanding.mjs';

const REPO_URL = 'https://github.com/neomjs/neo';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * An ISO timestamp `days` after `base`, so a holding or lapsing case tracks {@link CLAIM_WINDOW_DAYS} instead of
 * repeating its number. A case that hard-codes the offset silently tests the old window after the constant moves.
 */
const daysAfter = (base, days) => new Date(Date.parse(base) + days * DAY_MS).toISOString();

let nextId = 1;

/**
 * A REST-shaped issue comment. `association` defaults to an outside contributor.
 */
const comment = (login, createdAt, body, {association = 'NONE', id, type = 'User'} = {}) => ({
    author_association: association,
    body,
    created_at        : createdAt,
    id                : nextId++,
    user              : {login, type, ...(Number.isSafeInteger(id) ? {id} : {})}
});

const gfiIssue = (overrides = {}) => ({
    assignees: [],
    labels   : [{name: 'good first issue'}, {name: 'hacktoberfest'}],
    number   : 19143,
    ...overrides
});

// Fixtures are real claim threads: a first claim, its assignment, a second claim on the assigned issue, the
// assignee's thank-you, and a claim withdrawn sixteen minutes later.
const firstClaim     = comment('first-claimant', '2026-09-23T15:40:38Z', "Hi! I'd like to work on this issue as my first contribution to Neo.mjs. I'd like to claim it and work on the fix and regression test.");
const assignment     = comment('team-member', '2026-09-24T19:09:24Z', "@first-claimant, it's yours. Welcome, and sorry for the wait: your comment reached nobody for a day.", {association: 'MEMBER'});
const secondClaim    = comment('second-claimant', '2026-09-25T07:59:44Z', "I'd like to claim this — first-time Neo.mjs contributor. Planning the one-line `getHiddenState()` fix plus a Playwright unit spec.");
const assigneeThanks = comment('first-claimant', '2026-09-25T08:11:20Z', "> [@first-claimant](https://github.com/first-claimant), it's yours. Welcome\n> \n> Open the PR against `dev`.\n\nThanks! I appreciate the assignment and the detailed setup instructions. I'll follow the steps, write the regression test, and work on the fix. I'll ask here if I run into any issues.");
const withdrawnClaim = comment('withdrawn-claimant', '2026-09-24T18:20:27Z', "Hi, I'd like to work on this. I'll submit a focused test-only PR shortly.");
const withdrawal     = comment('withdrawn-claimant', '2026-09-24T18:36:29Z', "I'm stepping back from this one because the repository requires formal assignment before work starts, and I can't self-assign it. Please consider it available for another contributor.");

const CANDIDATES = [19129, 19132, 19133, 19134, 19137, 19140];

const NO_BLOCKERS = {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0};

const decideReply = options => decideClaim(options)?.body ?? null;

test.describe('buildScripts/util/claimResponse', () => {
    test.describe('isClaim reads intent, not keywords', () => {
        test('the three real claims are claims', () => {
            expect(isClaim(firstClaim.body)).toBe(true);
            expect(isClaim(secondClaim.body)).toBe(true);
            expect(isClaim(withdrawnClaim.body)).toBe(true)
        });

        test('the common shapes are claims', () => {
            for (const body of ['Can I work on this?', 'Please assign this to me.', '/assign', "I'll take this one.", "I'm interested in working on it", 'May I be assigned?']) {
                expect(isClaim(body), body).toBe(true)
            }
        });

        test('participle-lead, progressive and #N / row-target contributor claims are claims', () => {
            for (const body of [
                "I'll take the `examples/layout/form` row: the leftover `child` in `src/layout/Form.mjs`'s `applyChildAttributes`, with a unit test.",
                "I'll also take the `examples/component/wrapper/openStreetMaps` row, as a separate PR: ...",
                'Dude i am taking the examples/calendar/weekview row for now.',
                'Claiming #19930. Working on the calendar/weekview fix.',
                "I'm starting work on #19931: reproduce the selector-container failure, keep day-view initialization safe while its bound formatter is unavailable, and verify the regression in the unit tier and the rendered example.",
                'Claiming #19933. Working on the popover fix in `afterSetIsVnodeInitializing`.',
                'Claiming this one, so nobody duplicates the work.'
            ]) {
                expect(isClaim(body), body).toBe(true)
            }
        });

        test("the assignee's thank-you is not a claim, although it says \"work on the fix\" and quotes \"it's yours\"", () => {
            expect(isClaim(assigneeThanks.body)).toBe(false);
            expect(claimText(assigneeThanks.body)).not.toContain("it's yours")
        });

        test('questions, refusals and code are not claims', () => {
            for (const body of [
                'How do I run only my spec?',
                'Is this still available?',
                'Is anyone claiming this?',
                'Are you taking #19930?',
                "I don't want to work on this, just a note.",
                "I'm starting the dev server with `npm run server-start` and the weekview throws a TypeError.",
                "I'm starting the example in Firefox and the popover never opens.",
                'I am taking the same steps as in the description and it still fails on dev.',
                "I'll take the feedback into account.",
                'Let me take the screenshot again, the first one was blurry.',
                'Taking the example from the docs, I get this error:',
                'Picking up the thread from yesterday: the bug still reproduces on dev.',
                "I'm handling the same error in my own app; here is the stack trace.",
                "I'm working on the docs side of this in another repo, not the fix.",
                '```\n// I\'d like to work on this\n```'
            ]) {
                expect(isClaim(body), body).toBe(false)
            }
        });

        test('a claim typed with an apostrophe look-alike (’ ‘ ʼ ´) reads as its ASCII spelling (#21057)', () => {
            expect(claimText('I’d like to take this.')).toBe("I'd like to take this.");

            for (const body of [
                'I’d like to take this.',
                'I’m working on this',
                'I’ll take this',
                'I‘d like to take this.',
                'Iʼd like to take this.',
                'I´d like to take this.'
            ]) {
                expect(isClaim(body), body).toBe(true)
            }

            // The fold makes no claim that the ASCII spelling would not make
            for (const body of ['I don’t want to work on this, just a note.', '```\n// I’d like to work on this\n```']) {
                expect(isClaim(body), body).toBe(false)
            }
        });
    });

    test.describe('decideClaimHint guidance without ownership (#21194)', () => {
        const
            now     = '2026-12-28T21:30:00Z',
            issue   = gfiIssue({number: 42, state: 'open'}),
            unknown = comment('outside-dev', '2026-12-28T21:18:45Z',
                'I can help after we agree on scope and payment. Work will not begin until we agree.', {id: 123}),
            marker  = '<!-- claim-guidance:v1 {"repo":"neomjs/neo","issue":42,"to":123} -->',
            hint    = (overrides = {}) => decideClaimHint({
                comment: unknown, comments: [unknown], events: [], issue, now, openPullRequests: [], repoUrl: REPO_URL, ...overrides
            });

        test('returns guidance, with a separate account-scoped receipt, for unknown comments on either curated label', () => {
            for (const body of [unknown.body, 'How do I run only my spec?']) {
                const note = {...unknown, body};
                expect(isClaim(body)).toBe(false);
                const result = hint({comment: note, comments: [note]});
                expect(typeof result).toBe('string');
                expect(result).toContain('`/claim`');
                expect(result).toContain(`${REPO_URL}/blob/dev/CONTRIBUTING.md`);
                expect(result.split('\n')).toContain(marker);
                expect(result).not.toContain(replyMarker('outside-dev'));
                expect(result).not.toContain(withdrawalMarker('outside-dev'));
                expect(result).not.toContain('<!-- neo-claim:');
            }
            expect(hint({issue: {...issue, labels: [{name: 'help wanted'}]}})).toEqual(expect.any(String));
        });

        test('does not guide recognized claims, releases, team comments, bots, or ineligible targets', () => {
            for (const body of ['/claim', "I'd like to work on this.", '/unclaim', 'Please unassign me.']) {
                expect(hint({comment: {...unknown, body}}), body).toBeNull();
            }
            for (const association of ['MEMBER', 'COLLABORATOR', 'OWNER']) {
                expect(hint({comment: {...unknown, author_association: association}}), association).toBeNull();
            }
            expect(hint({comment: {...unknown, user: {...unknown.user, type: 'Bot'}}})).toBeNull();
            for (const target of [
                {...issue, state: 'closed'}, {...issue, labels: [{name: 'bug'}]}, {...issue, pull_request: {}},
                {...issue, assignees: undefined}
            ]) {
                expect(hint({issue: target})).toBeNull();
            }
        });

        test('requires numeric account identity and a valid current observation with complete holder inputs', () => {
            for (const id of [undefined, 0, -1, 1.5, '123', Number.MAX_SAFE_INTEGER + 1]) {
                expect(hint({comment: {...unknown, user: {...unknown.user, id}}}), String(id)).toBeNull();
            }
            for (const at of [undefined, null, 'not-a-date', '2026-12-28T21:18:44Z']) {
                expect(hint({now: at}), String(at)).toBeNull();
            }
            for (const key of ['comments', 'events', 'openPullRequests']) {
                expect(hint({[key]: undefined}), key).toBeNull();
            }
            expect(hint()).toEqual(expect.any(String));
        });

        test('every current assignee blocks guidance, even a stale outside assignee or the commenter', () => {
            const oldClaim = comment('silent-dev', daysAfter(now, -CLAIM_WINDOW_DAYS - 1), '/claim', {id: 456});
            expect(staleAssignees({
                comment: {...unknown, created_at: now}, comments: [oldClaim, unknown], events: [],
                issue  : {...issue, assignees: [oldClaim.user]}, repository: 'neomjs/neo'
            })).toEqual(['silent-dev']);
            for (const assignee of [oldClaim.user, unknown.user, {login: 'maintainer', id: 999}]) {
                expect(hint({issue: {...issue, assignees: [assignee]}, comments: [oldClaim, unknown]})).toBeNull();
            }
        });

        test('uses current holder state, including own claims and upstream PRs newer than the triggering comment', () => {
            const
                ownClaim   = comment('outside-dev', '2026-12-28T21:20:00Z', '/claim', {id: 123}),
                otherClaim = comment('other-dev', '2026-12-28T21:20:00Z', '/claim', {id: 456}),
                release    = comment('other-dev', '2026-12-28T21:25:00Z', '/unclaim', {id: 456}),
                expired    = comment('silent-dev', daysAfter(now, -CLAIM_WINDOW_DAYS - 1), '/claim', {id: 789});
            for (const claim of [ownClaim, otherClaim]) {
                expect(hint({comments: [unknown, claim]})).toBeNull();
            }
            expect(hint({comments: [unknown, otherClaim, release]})).toEqual(expect.any(String));
            expect(hint({comments: [expired, unknown]})).toEqual(expect.any(String));
            expect(hint({comments: [unknown, otherClaim], events: [{
                assignee: otherClaim.user, created_at: release.created_at, event: 'unassigned'
            }]})).toEqual(expect.any(String));
            for (const author of ['outside-dev', 'other-dev']) {
                expect(hint({openPullRequests: [{author, number: 43, repository: 'neomjs/neo'}]})).toBeNull();
            }
            expect(hint({openPullRequests: [{author: 'other-dev', number: 43, repository: 'outside/neo'}]})).toEqual(expect.any(String));
        });

        test('deduplicates replay and account renames, while keeping repository, issue and other accounts independent', () => {
            const
                reply   = comment('github-actions[bot]', '2026-12-28T21:19:00Z', hint(), {type: 'Bot'}),
                renamed = comment('renamed-dev', '2026-12-28T21:21:00Z', 'Is this available?', {id: 123});
            expect(unknown.id).not.toBe(unknown.user.id);
            expect(hint({comments: [unknown, reply]})).toBeNull();
            expect(hint({comment: renamed, comments: [unknown, reply, renamed]})).toBeNull();
            expect(hint({
                comment: {...renamed, user: {...renamed.user, login: 'outside-dev', id: 456}}, comments: [unknown, reply]
            })).toEqual(expect.any(String));
            expect(hint({issue: {...issue, number: 43}, comments: [unknown, reply]})).toEqual(expect.any(String));
            expect(hint({repoUrl: 'https://github.com/neomjs/neo-agent-brain', comments: [unknown, reply]})).toEqual(expect.any(String));
            expect(hint({repoUrl: 'https://github.com/NEOMJS/NEO', comments: [unknown, reply]})).toBeNull();
        });

        test('ignores copied, other-bot, inline, malformed and unknown-version guidance receipts', () => {
            const genuine = comment('github-actions[bot]', '2026-12-28T21:19:00Z', marker, {type: 'Bot'});
            expect(hint({comments: [unknown, genuine]})).toBeNull();
            for (const forged of [
                {...genuine, user: {login: 'outside-dev', type: 'User', id: 123}},
                {...genuine, user: {login: 'other-app[bot]', type: 'Bot'}},
                {...genuine, user: {login: 'github-actions[bot]', type: 'User'}},
                {...genuine, body: `An example: ${marker}`},
                {...genuine, body: marker.replace(':v1 ', ':v2 ')},
                {...genuine, body: marker.replace('"to":123', '"to":"123"')},
                {...genuine, body: marker.replace('"to":123', '"to":456')},
                {...genuine, body: marker.replace('{"repo"', '{broken "repo"')}
            ]) {
                expect(hint({comments: [unknown, forged]}), forged.body).toEqual(expect.any(String));
            }
        });

        test('a hint reserves nothing and cannot suppress the same contributor or another contributor later claiming', () => {
            const reply = comment('github-actions[bot]', '2026-12-28T21:19:00Z', hint(), {type: 'Bot'});
            expect(claimRecords([reply])).toEqual([]);
            for (const [login, id] of [['outside-dev', 123], ['other-dev', 456]]) {
                const
                    laterClaim = comment(login, '2026-12-28T21:22:00Z', '/claim', {id}),
                    comments   = [unknown, reply, laterClaim],
                    options    = {comment: laterClaim, comments, events: [], issue, repoUrl: REPO_URL};
                expect(earlierClaim({...options, claimant: login})).toBeNull();
                expect(holders({...options, claimant: login, repository: 'neomjs/neo'})).toEqual([]);
                const decision = decideClaim(options);
                expect(decision.assign).toBe(true);
                expect(decision.assignedBody).toContain('Assigned to you');
            }
        });
    });

    test('isTeamPermission names the team by who can write, and throws on a value that is no permission', () => {
        expect(['admin', 'maintain', 'write'].map(isTeamPermission)).toEqual([true, true, true]);
        expect(['triage', 'read', 'none'].map(isTeamPermission)).toEqual([false, false, false]);

        // An account that cannot be told apart is not an outside one
        for (const unnamed of [undefined, null, '', 'owner', 'WRITE']) {
            expect(() => isTeamPermission(unnamed)).toThrow('names no repository permission')
        }
    });

    test('isWithdrawal recognises a claim given back', () => {
        expect(isWithdrawal(withdrawal.body)).toBe(true);
        expect(isWithdrawal('Please unassign me, I ran out of time.')).toBe(true);
        expect(isWithdrawal(withdrawnClaim.body)).toBe(false);
        expect(isWithdrawal(secondClaim.body)).toBe(false)
    });

    test('isWithdrawal recognises a claim given back with an apostrophe look-alike (#21057)', () => {
        expect(isWithdrawal('Sorry, I can’t work on this anymore')).toBe(true);
        expect(isWithdrawal('I won’t continue with this')).toBe(true)
    });

    test.describe('decideReply', () => {
        test('the first claimant is first in line and may start now, with no promised maintainer ETA', () => {
            const
                postClaim = comment('first-claimant', '2026-12-27T15:40:38Z', "I'd like to work on this."),
                reply     = decideReply({comment: postClaim, comments: [postClaim], issue: gfiIssue(), candidates: CANDIDATES, repoUrl: REPO_URL});

            expect(reply).toContain("@first-claimant, and welcome! You're first in line, so you can start now.");
            expect(reply).toContain('24 hours');
            expect(reply).toContain('can take a while');
            expect(reply).toContain("your priority follows your claim comment, so you don't need to wait for assignment");
            expect(reply).toContain(replyMarker('first-claimant'))
        });

        test('a claim on an assigned issue names the holder once and offers rotated alternatives', () => {
            const reply = decideReply({
                comment         : secondClaim,
                comments        : [firstClaim, assignment, secondClaim],
                issue           : gfiIssue({assignees: [{login: 'first-claimant'}]}),
                openPullRequests: [{number: 19200, author: 'first-claimant', repository: 'neomjs/neo'}],
                candidates      : [...CANDIDATES, 19143],
                repoUrl         : REPO_URL
            });

            // The assignee also wrote the open PR, and claimed first: each holder is named once, and the PR still counts.
            // Holders are linked, never @-mentioned; only the claimant is.
            expect(reply).toContain("This one is taken: it's assigned to [first-claimant](https://github.com/first-claimant) and #19200 is open for it.");
            expect(reply.match(/first-claimant\]/g).length).toBe(1);
            expect(reply).not.toContain('@first-claimant');
            expect(reply).toContain('@second-claimant');
            expect(reply).not.toContain('#19143');
            expect(reply.match(/^- #\d+$/gm).length).toBe(3);
            expect(reply).toContain(encodeURIComponent('no:assignee -linked:pr -is:blocked'))
        });

        test("no reply to the assignee, the team, a bot, a pull request, or an uncurated issue", () => {
            const assigned = gfiIssue({assignees: [{login: 'first-claimant'}]});

            expect(decideReply({comment: assigneeThanks, comments: [firstClaim, assigneeThanks], issue: assigned, repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: comment('first-claimant', '2026-09-25T09:00:00Z', 'Can I work on this?'), issue: assigned, repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: comment('team-member', '2026-09-25T09:00:00Z', "I'll take this.", {association: 'MEMBER'}), issue: gfiIssue(), repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: comment('renovate[bot]', '2026-09-25T09:00:00Z', "I'll take this.", {type: 'Bot'}), issue: gfiIssue(), repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: secondClaim, issue: gfiIssue({pull_request: {url: 'x'}}), repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: secondClaim, issue: gfiIssue({labels: [{name: 'bug'}]}), repoUrl: REPO_URL})).toBeNull()
        });

        test('one reply per claimant: a bot-authored marker suppresses a second one, a pasted marker does not', () => {
            const
                issue  = gfiIssue(),
                again  = comment('second-claimant', '2026-09-25T10:00:00Z', 'Can I work on this?'),
                ours   = comment('github-actions[bot]', '2026-09-25T08:00:10Z', `reply\n${replyMarker('second-claimant')}`, {type: 'Bot'}),
                pasted = comment('someone', '2026-09-25T08:00:10Z', `hi ${replyMarker('second-claimant')}`);

            expect(decideReply({comment: again, comments: [secondClaim, ours, again], issue, repoUrl: REPO_URL})).toBeNull();
            expect(decideReply({comment: again, comments: [secondClaim, pasted, again], issue, repoUrl: REPO_URL})).toContain(replyMarker('second-claimant'))
        });

        test('a withdrawn claim frees the issue: the next claimant is first in line', () => {
            const next = comment('newcomer', '2026-09-24T19:00:00Z', "I'd like to work on this.");

            expect(decideReply({comment: next, comments: [withdrawnClaim, withdrawal, next], issue: gfiIssue({number: 19140}), repoUrl: REPO_URL})).toContain("You're first in line");
            expect(earlierClaim({claimant: 'newcomer', comment: next, comments: [withdrawnClaim, next]}).user.login).toBe('withdrawn-claimant')
        });

        test(`an unassigned earlier claim holds for ${CLAIM_WINDOW_HOURS} hours post-activation, then lapses`, () => {
            const
                claimAt         = '2026-12-27T15:40:38Z',
                activeFirst     = comment('first-claimant', claimAt, "I'd like to work on this."),
                participleClaim = comment('participle-claimant', daysAfter(claimAt, 0), 'Claiming #19143. Working on the fix.'),
                recent          = comment('newcomer', new Date(Date.parse(claimAt) + 23 * 60 * 60 * 1000).toISOString(), 'Can I take this?'),
                late            = comment('newcomer', new Date(Date.parse(claimAt) + 24 * 60 * 60 * 1000 + 1).toISOString(), 'Can I take this?');

            expect(decideReply({comment: recent, comments: [activeFirst, recent], issue: gfiIssue(), candidates: CANDIDATES, repoUrl: REPO_URL})).toContain('This one is taken: [first-claimant](https://github.com/first-claimant) asked first.');
            expect(decideReply({comment: recent, comments: [participleClaim, recent], issue: gfiIssue(), candidates: CANDIDATES, repoUrl: REPO_URL})).toContain('This one is taken: [participle-claimant](https://github.com/participle-claimant) asked first.');
            expect(decideReply({comment: late, comments: [activeFirst, late], issue: gfiIssue(), repoUrl: REPO_URL})).toContain("You're first in line")
        });

        test(`grandfathered pre-activation claims keep their ${LEGACY_CLAIM_WINDOW_DAYS}-day comment-renewal promise, while post-activation chatter never renews`, () => {
            const
                legacyAt   = '2026-10-31T10:00:00Z',
                claim      = comment('slow-claimant', legacyAt, "I'd like to work on this."),
                progressAt = daysAfter(legacyAt, LEGACY_CLAIM_WINDOW_DAYS - 1),
                progress   = comment('slow-claimant', progressAt, 'Implementation is complete; tests are in progress.'),
                second     = comment('newcomer', daysAfter(progressAt, 1), "I'd like to work on this."),
                silent     = comment('newcomer', daysAfter(progressAt, LEGACY_CLAIM_WINDOW_DAYS + 1), "I'd like to work on this.");

            expect(isClaim(progress.body)).toBe(false);
            expect(decideReply({comment: second, comments: [claim, progress, second], issue: gfiIssue(), candidates: CANDIDATES, repoUrl: REPO_URL})).toContain('This one is taken: [slow-claimant](https://github.com/slow-claimant) asked first.');
            expect(decideReply({comment: silent, comments: [claim, progress, silent], issue: gfiIssue(), repoUrl: REPO_URL})).toContain("You're first in line");

            // Post-activation: plain chatter never renews the 24h clock
            const
                postAt      = '2026-12-27T10:00:00Z',
                postClaim   = comment('chatty-claimant', postAt, '/claim'),
                postChatter = comment('chatty-claimant', new Date(Date.parse(postAt) + 20 * 60 * 60 * 1000).toISOString(), 'Thanks, still working on it!'),
                postNext    = comment('newcomer', new Date(Date.parse(postAt) + 24 * 60 * 60 * 1000 + 60_000).toISOString(), '/claim');

            expect(decideReply({comment: postNext, comments: [postClaim, postChatter, postNext], issue: gfiIssue(), repoUrl: REPO_URL})).toContain("You're first in line")
        });

        test("the claimant's own open pull request holds nothing against them", () => {
            const reply = decideReply({comment: firstClaim, comments: [firstClaim], issue: gfiIssue(), openPullRequests: [{number: 19200, author: 'first-claimant', repository: 'neomjs/neo'}], repoUrl: REPO_URL});

            expect(reply).toContain("You're first in line")
        });

        test('a pull request inside a fork holds nothing: only one into this repository does (#19413)', () => {
            // A draft inside the contributor's fork references the issue: its base is the fork, so it holds nothing here
            const
                claim = comment('Saadanjum01', '2026-10-05T14:17:57Z', "I'd like to take this one — PR coming shortly with the `:where()` fix and a Playwright test covering both creation orders."),
                reply = decideReply({comment: claim, comments: [claim], issue: gfiIssue(), openPullRequests: [{number: 1, author: 'Saadanjum0', repository: 'Saadanjum0/neo'}], repoUrl: REPO_URL});

            expect(reply).toContain("You're first in line");
            expect(reply).not.toContain('#1 ')
        });
    });

    test.describe('pickAlternatives', () => {
        test('excludes the claimed issue, caps the count and is deterministic per claimant', () => {
            const picks = pickAlternatives({candidates: [...CANDIDATES, 19143], exclude: 19143, seed: 'second-claimant'});

            expect(picks.length).toBe(3);
            expect(picks).not.toContain(19143);
            expect(pickAlternatives({candidates: CANDIDATES, exclude: 19143, seed: 'second-claimant'})).toEqual(picks);
            expect(pickAlternatives({candidates: [], exclude: 1, seed: 'x'})).toEqual([])
        });

        test('different claimants are not all sent to the same first ticket', () => {
            const firsts = new Set(['second-claimant', 'first-claimant', 'withdrawn-claimant', 'another-newcomer', 'newcomer'].map(seed =>
                pickAlternatives({candidates: CANDIDATES, exclude: 19143, seed})[0]
            ));

            expect(firsts.size).toBeGreaterThan(1)
        });
    });

    test('renderReply links to the list when it has no verified alternatives', () => {
        const reply = renderReply({claimant: 'second-claimant', holders: [{kind: 'assignee', login: 'first-claimant'}], alternatives: [], label: 'good first issue', repoUrl: REPO_URL});

        expect(reply).toContain('list of open `good first issue` issues');
        expect(reply).toContain(`${REPO_URL}/blob/dev/CONTRIBUTING.md`)
    });

    test.describe(`decideClaim, single-issue cap, ${CLAIM_WINDOW_HOURS}-hour expiry, unassign release and workflow script`, () => {
        test('the canonical window is 24 hours post-activation while pre-activation promises keep 3 days', () => {
            const
                claimAt    = '2026-12-27T10:00:00Z',
                oldClaim   = comment('StaleClaimant', claimAt, "I'd like to claim this issue."),
                lateClaim  = comment('day2-newcomer', new Date(Date.parse(claimAt) + 24 * 60 * 60 * 1000 + 60_000).toISOString(), "I'd like to work on this."),
                staleIssue = gfiIssue({assignees: [{login: 'StaleClaimant'}]});

            expect(CLAIM_WINDOW_HOURS).toBe(24);
            expect(CLAIM_WINDOW_DAYS).toBe(1);
            expect(LEGACY_CLAIM_WINDOW_DAYS).toBe(3);
            expect(staleAssignees({
                comment   : lateClaim,
                comments  : [oldClaim, lateClaim],
                issue     : staleIssue,
                repository: 'neomjs/neo'
            })).toEqual(['StaleClaimant']);
            const accepted = decideClaim({
                comment : lateClaim,
                comments: [oldClaim, lateClaim],
                issue   : staleIssue,
                repoUrl : REPO_URL
            });
            expect(accepted.assignedBody).toContain('reserves this issue for 24 hours');
            expect(accepted.assignedBody).not.toContain('first approve-worthy PR');
            expect(accepted.assignedBody).toContain(claimReceiptMarker({
                commentId  : lateClaim.id,
                effectiveAt: lateClaim.created_at,
                issue      : 19143,
                login      : 'day2-newcomer',
                repo       : 'neomjs/neo',
                windowHours: 24
            }))
        });

        test('first in line with no other curated assignment gets assign: true and assignedBody while decideReply stays String|null', () => {
            const
                postClaim = comment('first-claimant', '2026-12-27T15:40:38Z', "I'd like to work on this."),
                decision  = decideClaim({
                    candidates: CANDIDATES,
                    comment   : postClaim,
                    comments  : [postClaim],
                    issue     : gfiIssue(),
                    repoUrl   : REPO_URL
                });

            expect(decision.assign).toBe(true);
            expect(decision.unassign).toEqual([]);
            expect(decision.assignedBody).toContain('Assigned to you — you can start now.');
            expect(decision.assignedBody).toContain(`reserves this issue for ${CLAIM_WINDOW_HOURS} hours`);
            expect(decision.assignedBody).toContain('substantive, ready-for-review pull request');
            expect(decision.assignedBody).not.toContain('first approve-worthy PR');
            expect(decision.assignedBody).toContain(replyMarker('first-claimant'));
            expect(decision.body).toContain("You're first in line, so you can start now.");
            expect(typeof decideReply({comment: postClaim, comments: [postClaim], issue: gfiIssue(), repoUrl: REPO_URL})).toBe('string')
        });

        test('an outside-contributor assignee holds for 24h from claim event and lapses past 24h unless holding a qualifying PR or team status', () => {
            const
                claimAt       = '2026-12-27T10:00:00Z',
                initialClaim  = comment('StaleClaimant', claimAt, "I'd like to claim this issue."),
                withinClaim   = comment('holding-newcomer', new Date(Date.parse(claimAt) + 23 * 60 * 60 * 1000).toISOString(), "I'd like to work on this."),
                expiredClaim  = comment('lapsed-newcomer', new Date(Date.parse(claimAt) + 24 * 60 * 60 * 1000 + 60_000).toISOString(), "I'd like to work on this."),
                assignedIssue = gfiIssue({assignees: [{login: 'StaleClaimant'}]});

            // Within 24h: still holds
            const withinDecision = decideClaim({
                candidates: CANDIDATES,
                comment   : withinClaim,
                comments  : [initialClaim, withinClaim],
                issue     : assignedIssue,
                repoUrl   : REPO_URL
            });

            expect(withinDecision.assign).toBe(false);
            expect(withinDecision.body).toContain("This one is taken: it's assigned to [StaleClaimant](https://github.com/StaleClaimant).");

            // Past 24h with no qualifying PR: lapses and hands over with unassign: ['StaleClaimant']
            expect(staleAssignees({
                comment   : expiredClaim,
                comments  : [initialClaim, expiredClaim],
                issue     : assignedIssue,
                repository: 'neomjs/neo'
            })).toEqual(['StaleClaimant']);
            expect(holders({
                claimant  : 'lapsed-newcomer',
                comment   : expiredClaim,
                comments  : [initialClaim, expiredClaim],
                issue     : assignedIssue,
                repository: 'neomjs/neo'
            })).toEqual([]);

            const lapsedDecision = decideClaim({
                candidates: CANDIDATES,
                comment   : expiredClaim,
                comments  : [initialClaim, expiredClaim],
                issue     : assignedIssue,
                repoUrl   : REPO_URL
            });

            expect(lapsedDecision.assign).toBe(true);
            expect(lapsedDecision.unassign).toEqual(['StaleClaimant']);
            expect(lapsedDecision.assignedBody).toContain('Thanks for claiming this, @lapsed-newcomer, and welcome! Assigned to you');

            // Past 24h, but has a timely substantive ready-for-review linked PR into neomjs/neo: still holds
            const withPrDecision = decideClaim({
                candidates      : CANDIDATES,
                comment         : expiredClaim,
                comments        : [initialClaim, expiredClaim],
                issue           : assignedIssue,
                openPullRequests: [{
                    additions   : 40,
                    author      : 'StaleClaimant',
                    body        : 'Resolves #19143',
                    changedFiles: 2,
                    createdAt   : '2026-12-27T12:00:00Z',
                    deletions   : 5,
                    isDraft     : false,
                    number      : 20799,
                    repository  : 'neomjs/neo'
                }],
                repoUrl         : REPO_URL
            });

            expect(withPrDecision.assign).toBe(false);
            expect(withPrDecision.body).toContain("it's assigned to [StaleClaimant](https://github.com/StaleClaimant) and #20799 is open for it.");

            // Delayed bot assignment inside the 24h window does NOT extend the 24h claim clock beyond claimAt + 24h
            const delayedAssignDecision = decideClaim({
                candidates: CANDIDATES,
                comment   : expiredClaim,
                comments  : [initialClaim, expiredClaim],
                events    : [{event: 'assigned', assignee: {login: 'StaleClaimant'}, created_at: '2026-12-27T12:17:00Z'}],
                issue     : assignedIssue,
                repoUrl   : REPO_URL
            });

            expect(delayedAssignDecision.assign).toBe(true);
            expect(delayedAssignDecision.unassign).toEqual(['StaleClaimant']);

            // Team assignees (both self-assigned with zero comments and MEMBER commenters) never lapse
            const
                teamComment = comment('neo-opus-grace', '2026-12-27T10:00:00Z', 'Taking this lane.', {association: 'MEMBER'}),
                silentTeam  = gfiIssue({assignees: [{login: 'neo-opus-grace'}]}),
                lateClaim   = comment('day20-newcomer', '2026-12-30T10:00:01Z', "I'd like to work on this.");

            expect(decideClaim({comment: lateClaim, comments: [lateClaim], issue: silentTeam, repoUrl: REPO_URL}).assign).toBe(false);
            expect(decideClaim({comment: lateClaim, comments: [teamComment, lateClaim], issue: silentTeam, repoUrl: REPO_URL}).assign).toBe(false)
        });

        test('a claimant who already holds another open curated issue gets assign: false and a cap reply', () => {
            const decision = decideClaim({
                comment       : secondClaim,
                comments      : [secondClaim],
                heldByClaimant: [20717, 19143],
                issue         : gfiIssue({number: 19143}),
                repoUrl       : REPO_URL
            });

            expect(decision.assign).toBe(false);
            expect(decision.assignedBody).toBeUndefined();
            expect(decision.body).toContain("Thanks, @second-claimant! You're already assigned to #20717");
            expect(decision.body).not.toContain('#19143');
            expect(decision.body).toContain(replyMarker('second-claimant'))
        });

        test('a fresh claim retries a prior capacity refusal against current slots and holders', () => {
            const
                issue = gfiIssue(),
                ask   = comment('AdaCat', '2026-11-14T12:00:00Z', '/claim'),
                again = comment('AdaCat', '2026-11-14T13:01:00Z', '/claim'),
                make  = (request, replies, extra = {}) => decideClaim({
                    comment: request, comments: [ask, ...replies, again], issue, repoUrl: REPO_URL, claimLimit: 1, ...extra
                }),
                denied = make(ask, [], {heldByClaimant: [20957]});

            expect(denied.assign).toBe(false);
            expect(denied.body).toContain('You already hold #20957. From five merged pull requests you can hold two at once.');

            const firstReply = comment('github-actions[bot]', '2026-11-14T12:00:02Z', denied.body, {type: 'Bot'});
            expect(make(ask, [firstReply])).toBeNull(); // a replay after the blocking issue closed
            const stillBlocked = make(again, [firstReply], {heldByClaimant: [20957]});
            expect(stillBlocked).toMatchObject({assign: false, updateCommentId: firstReply.id});
            expect(make(again, [{...firstReply, body: stillBlocked.body}])).toBeNull(); // edited refusal covers this event
            expect(make(again, [firstReply], {issue: gfiIssue({assignees: [{login: 'Other'}]})}).assign).toBe(false);
            expect(make(again, [firstReply], {openPullRequests: [{number: 23, author: 'Other', repository: 'neomjs/neo'}]}).assign).toBe(false);
            expect(make(again, [firstReply]).assign).toBe(true);
            expect(make({...again, body: 'Thanks for the update!'}, [firstReply])).toBeNull();
            for (const foreign of [
                {...firstReply, user: {type: 'Bot', login: 'another-app[bot]'}},
                {...firstReply, user: {type: 'User', login: 'other'}},
                {...firstReply, body: firstReply.body.replace(replyMarker(ask.user.login), replyMarker('other'))}
            ]) {
                expect(make(again, [foreign], {heldByClaimant: [20957]}).updateCommentId).toBeUndefined()
            }

            const accepted = comment('github-actions[bot]', '2026-11-14T13:01:03Z', make(again, [firstReply]).assignedBody, {type: 'Bot'});
            expect(make(again, [firstReply, accepted])).toBeNull();
        });

        test('old-style refusals allow a fresh retry without reserving the issue against another contributor', () => {
            const
                first  = comment('MyLogin', '2026-11-14T11:00:00Z', '/claim'),
                next   = comment('another', '2026-11-14T12:00:00Z', '/claim'),
                retry  = comment('mylogin', '2026-11-14T13:00:00Z', '/claim'),
                decide = (claim, comments) => decideClaim({comment: claim, comments, issue: gfiIssue(), repoUrl: REPO_URL, claimLimit: 1});

            for (const reason of ["You're already assigned to #12", "This one is taken: it's assigned to someone else"]) {
                const bot = comment('github-actions[bot]', '2026-11-14T11:01:00Z',
                    `Thanks, @MyLogin! ${reason}.\n\n${replyMarker('MyLogin')}`, {type: 'Bot'});
                expect(decide(retry, [first, bot, retry]).assign).toBe(true);
                expect(decide(next, [first, bot, next]).assign).toBe(true);
                expect(decide(retry, [first, bot, next, retry]).assign).toBe(false);
            }
        });

        test('a queued claimant can proceed when the first claim was refused while the workflow was running', () => {
            const
                at     = '2026-11-14T12:00:00Z',
                first  = comment('first', at, '/claim'),
                next   = comment('next', at, '/claim'),
                issue  = gfiIssue(),
                decide = (claim, comments, heldByClaimant = []) => decideClaim({
                    comment: claim, comments, heldByClaimant, claimLimit: 1, issue, repoUrl: REPO_URL
                }),
                refused = comment('github-actions[bot]', at, decide(first, [first, next], [12]).body, {type: 'Bot'});

            expect(decide(next, [first, next, refused]).assign).toBe(true);
            expect(decide(first, [first, next, refused])).toBeNull();

            const queuedRetry = {...next, user: first.user};
            expect(decide(queuedRetry, [first, queuedRetry, refused]).assign).toBe(true);

            const withdraw = comment('first', at, 'Please unassign me.');
            const claimant = comment('third', at, '/claim');
            expect(decide(claimant, [first, withdraw, claimant]).assign).toBe(true);
        });

        test('a maintainer unassignment event releases an earlier claim just like a withdrawal', () => {
            const
                sprayed    = comment('spray-account', '2026-11-11T02:34:01Z', "I'd love to work on it. Could you please assign it to me?"),
                unassigned = {event: 'unassigned', assignee: {login: 'spray-account'}, created_at: '2026-11-11T03:00:00Z'},
                next       = comment('newcomer', '2026-11-11T03:15:00Z', "I'd like to take this one.");

            expect(earlierClaim({claimant: 'newcomer', comment: next, comments: [sprayed, next], events: []})?.user.login).toBe('spray-account');
            expect(earlierClaim({claimant: 'newcomer', comment: next, comments: [sprayed, next], events: [unassigned]})).toBeNull();

            const decision = decideClaim({
                comment : next,
                comments: [sprayed, next],
                events  : [unassigned],
                issue   : gfiIssue({number: 20717}),
                repoUrl : REPO_URL
            });

            expect(decision.assign).toBe(true);
            expect(decision.assignedBody).toContain('Thanks for claiming this, @newcomer, and welcome! Assigned to you')
        });

        test('a claimant with a merged pull request is welcomed back in both greetings', () => {
            const claim = comment('returning-claimant', '2026-11-17T20:00:00Z', "I'd like to take this one.");

            // The workflow derives `welcomeBack` from the merged count it already fetched; an unread count stays false.
            for (const [count, greeting] of [[0, 'welcome!'], [1, 'welcome back!'], [undefined, 'welcome!']]) {
                const decision = decideClaim({
                    comment    : claim,
                    comments   : [claim],
                    issue      : gfiIssue({number: 21284}),
                    repoUrl    : REPO_URL,
                    welcomeBack: count === undefined ? undefined : standing(count).rung !== null
                });

                expect(decision.assign).toBe(true);
                expect(decision.assignedBody).toContain(`Thanks for claiming this, @returning-claimant, and ${greeting} Assigned to you — you can start now.`);
                expect(decision.body).toContain(`Thanks for claiming this, @returning-claimant, and ${greeting} You're first in line, so you can start now.`)
            }

            // Only the two greetings change: a refusal reads the same either way.
            const held = {claimant: 'returning-claimant', holders: [{kind: 'assignee', login: 'someone'}], label: 'good first issue', repoUrl: REPO_URL};
            expect(renderReply({...held, welcomeBack: true})).toBe(renderReply(held))
        });

        test('workflow github-script assigns claims under their standing limit and falls back safely', async () => {
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace = process.env.GITHUB_WORKSPACE;

            expect(raw).not.toMatch(/^concurrency:/m);
            expect(raw).toMatch(/\n    if: >-[\s\S]*?\n    concurrency:\n      group: claim-responder\n      cancel-in-progress: false\n      queue: max\n/);
            expect(raw).toContain('for module in claimResponse.mjs contributorStanding.mjs claimGuidance.mjs claimExpiry.mjs contributorPolicy.mjs contributorThroughput.mjs heldPullRequest.mjs; do');

            const mockPolicyContent = async ({path: file}) => {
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
                throw Object.assign(new Error(`Unexpected path: ${file}`), {status: 404})
            };

            process.env.GITHUB_WORKSPACE = process.cwd();

            const runScenario = async ({assignedItems = [], addAssigneesImpl, claim = firstClaim, comments = [firstClaim], events = [], heldHasOldPr = true, issue = gfiIssue({state: 'open'}), count = {total_count: 0, incomplete_results: false}, alternativesError, workspace = process.cwd()}) => {
                const posted = [], assignedCalls = [], unassignedCalls = [], warnings = [], listForRepoCalls = [], countQueries = [];

                const github = {
                    graphql : async query => {
                        if (typeof query === 'string' && query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                const num = Number(m[2]);
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: assignedItems.some(it => it.number === num) ? [{login: claim.user.login}] : [], pageInfo: {hasNextPage: false}},
                                    closedByPullRequestsReferences: {
                                        nodes   : heldHasOldPr && assignedItems.some(it => it.number === num)
                                            ? [{author: {login: claim.user.login}, createdAt: '2026-11-01T00:00:00Z', merged: false, number: 20000 + num, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]
                                            : [],
                                        pageInfo: {hasNextPage: false}
                                    },
                                    comments     : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels       : {nodes: [{name: 'good first issue'}], pageInfo: {hasNextPage: false}},
                                    number       : num,
                                    state        : 'OPEN',
                                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                    },
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listComments) return comments;
                        if (fn === github.rest.issues.listEvents)   return events;
                        if (fn === github.rest.issues.listForRepo)  {
                            if (args.creator) return [];
                            listForRepoCalls.push(args);
                            return assignedItems
                        }
                        throw new Error('unexpected paginate target')
                    },
                    rest    : {
                        issues: {
                            addAssignees   : async args => { assignedCalls.push(args); return addAssigneesImpl(args) },
                            createComment  : async args => { posted.push(args); return {data: {}} },
                            get            : async ()   => ({data: issue}),
                            listComments   : Symbol('listComments'),
                            listEvents     : Symbol('listEvents'),
                            listForRepo    : Symbol('listForRepo'),
                            removeAssignees: async args => { unassignedCalls.push(args); return {data: {}} }
                        },
                        repos : {getContent: mockPolicyContent},
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.startsWith('org:')) {
                                    if (q.includes('is:merged')) {
                                        countQueries.push(q);
                                        if (count instanceof Error) throw count;
                                        return {data: count}
                                    }
                                    return {data: {incomplete_results: false, items: [], total_count: 0}}
                                }
                                expect(q).not.toContain('assignee:');
                                if (alternativesError) throw alternativesError;
                                return {data: {incomplete_results: false, items: [{number: 20691}, {number: 20692}], total_count: 2}}
                            }
                        }
                    }
                };

                const previous = process.env.GITHUB_WORKSPACE;
                process.env.GITHUB_WORKSPACE = workspace;
                try {
                    await runStep(
                        github,
                        {payload: {comment: claim, issue: {number: issue.number}}, repo: {owner: 'neomjs', repo: 'neo'}},
                        {info: () => {}, warning: msg => warnings.push(msg)}
                    )
                } finally { process.env.GITHUB_WORKSPACE = previous }

                return {assignedCalls, countQueries, listForRepoCalls, posted, unassignedCalls, warnings}
            };

            try {
                // 1. Verified auto-assignment -> posts assignedBody
                const ok = await runScenario({
                    addAssigneesImpl: async ({assignees}) => ({data: {assignees: assignees.map(login => ({login}))}})
                });

                expect(ok.assignedCalls).toEqual([{assignees: ['first-claimant'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(ok.listForRepoCalls).toEqual([{assignee: 'first-claimant', owner: 'neomjs', per_page: 100, repo: 'neo', state: 'open'}]);
                expect(ok.unassignedCalls).toEqual([]);
                expect(ok.posted).toHaveLength(1);
                expect(ok.posted[0].body).toContain('and welcome! Assigned to you — you can start now.');
                expect(ok.warnings).toEqual([]);
                expect(ok.countQueries).toEqual(['org:neomjs is:public is:pr is:merged author:first-claimant']);

                // 1b. One merged pull request across the organisation -> the same search welcomes the claimant back
                const back = await runScenario({
                    addAssigneesImpl: async ({assignees}) => ({data: {assignees: assignees.map(login => ({login}))}}),
                    count           : {total_count: 1, incomplete_results: false}
                });

                expect(back.posted[0].body).toContain('Thanks for claiming this, @first-claimant, and welcome back! Assigned to you');
                expect(back.countQueries).toHaveLength(1);

                // 1c. An unread count keeps the first-time greeting
                const unread = await runScenario({
                    addAssigneesImpl: async ({assignees}) => ({data: {assignees: assignees.map(login => ({login}))}}),
                    count           : new Error('search refused')
                });

                expect(unread.posted[0].body).toContain('Thanks for claiming this, @first-claimant, and welcome! Assigned to you');
                expect(unread.warnings).toHaveLength(1);

                // 2. GitHub returns HTTP 201 with empty assignees -> posts fallback body without removing stale assignees
                const
                    staleAt    = '2026-12-27T10:00:00Z',
                    staleClaim = comment('StaleClaimant', staleAt, "I'd like to claim this issue."),
                    freshClaim = comment('lapsed-newcomer', daysAfter(staleAt, CLAIM_WINDOW_DAYS + 1), "I'd like to work on this."),
                    staleIssue = gfiIssue({assignees: [{login: 'StaleClaimant'}], state: 'open'});

                const dropped = await runScenario({
                    addAssigneesImpl: async () => ({data: {assignees: []}}),
                    claim           : freshClaim,
                    comments        : [staleClaim, freshClaim],
                    issue           : staleIssue
                });

                expect(dropped.assignedCalls).toHaveLength(1);
                expect(dropped.unassignedCalls).toEqual([]);
                expect(dropped.posted).toHaveLength(1);
                expect(dropped.posted[0].body).toContain("You're first in line, so you can start now.");
                expect(dropped.warnings).toHaveLength(1);

                // 3. Claimant already holds another open curated issue -> skips addAssignees and posts cap reply
                const capped = await runScenario({
                    addAssigneesImpl: async () => { throw new Error('must not assign') },
                    assignedItems   : [{number: 20717, labels: [{name: 'good first issue'}]}]
                });

                expect(capped.assignedCalls).toEqual([]);
                expect(capped.unassignedCalls).toEqual([]);
                expect(capped.posted).toHaveLength(1);
                expect(capped.posted[0].body).toContain('You already hold #20717');

                // A returning contributor may take a second, but not a third, curated issue.
                const oneHeld   = [{number: 20717, labels: [{name: 'good first issue'}]}],
                      twoHeld   = [...oneHeld, {number: 20718, labels: [{name: 'help wanted'}]}],
                      returning = {total_count: 5, incomplete_results: false},
                      second    = await runScenario({assignedItems: oneHeld, count: returning,
                          addAssigneesImpl: async ({assignees}) => ({data: {assignees: assignees.map(login => ({login}))}})}),
                      third = await runScenario({assignedItems: twoHeld, count: returning,
                          addAssigneesImpl: async () => { throw new Error('must not assign') }});
                expect(second.assignedCalls).toHaveLength(1);
                expect(second.posted[0].body).toContain('Assigned to you');
                expect(third.assignedCalls).toEqual([]);
                expect(third.posted[0].body).toContain('You already hold #20717 and #20718');
                expect(second.countQueries).toHaveLength(1);
                expect(third.countQueries).toHaveLength(1);

                // Failed, incomplete and malformed count responses leave the existing one-claim cap.
                for (const count of [new Error('search refused'), {total_count: 5, incomplete_results: true},
                    {total_count: '5', incomplete_results: false}, {total_count: 5}, {total_count: -1, incomplete_results: false}]) {
                    const fallback = await runScenario({assignedItems: oneHeld, count, addAssigneesImpl: async () => { throw new Error('must not assign') }});
                    expect(fallback.assignedCalls).toEqual([]);
                    expect(fallback.posted[0].body).toContain('You already hold #20717');
                    expect(fallback.warnings).toHaveLength(1)
                }

                // The claim module has no imports, so even a missing or broken standing module can answer safely.
                const limited = new Error('search rate limited');
                const outage  = await runScenario({count: limited, alternativesError: limited, assignedItems: oneHeld});
                expect(outage.warnings).toHaveLength(2);
                expect(outage.assignedCalls).toEqual([]);
                expect(outage.posted[0].body).toContain('You already hold #20717');

                for (const broken of [false, true]) {
                    const workspace = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'neo-claim-standing-')),
                          util      = path.join(workspace, 'buildScripts/util');
                    try {
                        fs.mkdirSync(util, {recursive: true});
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimResponse.mjs'), path.join(util, 'claimResponse.mjs'));
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimGuidance.mjs'), path.join(util, 'claimGuidance.mjs'));
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimExpiry.mjs'), path.join(util, 'claimExpiry.mjs'));
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorPolicy.mjs'), path.join(util, 'contributorPolicy.mjs'));
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/contributorThroughput.mjs'), path.join(util, 'contributorThroughput.mjs'));
                        fs.copyFileSync(path.resolve(process.cwd(), 'buildScripts/util/heldPullRequest.mjs'), path.join(util, 'heldPullRequest.mjs'));
                        if (broken) fs.writeFileSync(path.join(util, 'contributorStanding.mjs'), 'export const = broken');
                        const fallback = await runScenario({workspace, assignedItems: oneHeld, addAssigneesImpl: async () => { throw new Error('must not assign') }});
                        expect(fallback.assignedCalls).toEqual([]);
                        expect(fallback.posted[0].body).toContain('You already hold #20717');
                        expect(fallback.warnings).toHaveLength(1);
                        expect(fallback.countQueries).toHaveLength(0)
                    } finally { fs.rmSync(workspace, {recursive: true, force: true}) }
                }

                // 4. Lapsed silent outside assignee (past the claim window) -> assigns newcomer and removes StaleClaimant
                const handedOver = await runScenario({
                    addAssigneesImpl: async ({assignees}) => ({data: {assignees: assignees.map(login => ({login}))}}),
                    claim           : freshClaim,
                    comments        : [staleClaim, freshClaim],
                    issue           : staleIssue
                });

                expect(handedOver.assignedCalls).toEqual([{assignees: ['lapsed-newcomer'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(handedOver.unassignedCalls).toEqual([{assignees: ['StaleClaimant'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(handedOver.posted).toHaveLength(1);
                expect(handedOver.posted[0].body).toContain('Thanks for claiming this, @lapsed-newcomer, and welcome! Assigned to you');
                expect(handedOver.warnings).toEqual([]);

                // 5. One account claims two free curated issues in sequence -> only the first is assigned (even when search lags)
                let mergedCount = 0;
                const
                    burstFirst  = comment('burst-claimant', '2026-11-11T02:34:01Z', "I'd love to work on this."),
                    burstSecond = comment('burst-claimant', '2026-11-11T02:34:03Z', "I'd love to work on this too."),
                    burstThird  = comment('burst-claimant', '2026-11-11T02:34:05Z', "I'd like to work on this too."),
                    store       = new Map([
                        [19143, gfiIssue({number: 19143, state: 'open'})],
                        [20691, gfiIssue({number: 20691, state: 'open'})],
                        [20692, gfiIssue({number: 20692, state: 'open'})]
                    ]),
                    commentsByIssue = new Map([[19143, [burstFirst]], [20691, [burstSecond]], [20692, [burstThird]]]),
                    burstAssigned   = [],
                    burstPosted     = [];

                const sharedGithub = {
                    graphql : async query => {
                        if (typeof query === 'string' && query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                const num  = Number(m[2]);
                                const item = store.get(num);
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: (item?.assignees || []).map(a => ({login: a.login})), pageInfo: {hasNextPage: false}},
                                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                    comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels                        : {nodes: [{name: 'good first issue'}], pageInfo: {hasNextPage: false}},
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
                        if (fn === sharedGithub.rest.issues.listComments) return commentsByIssue.get(args.issue_number) || [];
                        if (fn === sharedGithub.rest.issues.listEvents)   return [];
                        if (fn === sharedGithub.rest.issues.listForRepo) {
                            if (args.creator) return [];
                            return [...store.values()].filter(item =>
                                item.state === args.state &&
                                (item.assignees || []).some(a => a.login.toLowerCase() === args.assignee.toLowerCase())
                            )
                        }
                        throw new Error('unexpected paginate target')
                    },
                    rest: {
                        issues: {
                            addAssignees   : async args => {
                                burstAssigned.push(args);
                                const target = store.get(args.issue_number);
                                target.assignees = [...(target.assignees || []), ...args.assignees.map(login => ({login}))];
                                return {data: target}
                            },
                            createComment  : async args => { burstPosted.push(args); return {data: {}} },
                            get            : async ({issue_number}) => ({data: store.get(issue_number)}),
                            listComments   : Symbol('listComments'),
                            listEvents     : Symbol('listEvents'),
                            listForRepo    : Symbol('listForRepo'),
                            removeAssignees: async () => ({data: {}})
                        },
                        repos : {getContent: mockPolicyContent},
                        search: {
                            // Lagging search index still shows both issues unassigned during the second run
                            issuesAndPullRequests: async ({q}) => q.startsWith('org:')
                                ? {data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? mergedCount : 0}}
                                : {data: {incomplete_results: false, items: [{number: 19143}, {number: 20691}, {number: 20692}], total_count: 3}}
                        }
                    }
                };

                await runStep(
                    sharedGithub,
                    {payload: {comment: burstFirst, issue: {number: 19143}}, repo: {owner: 'neomjs', repo: 'neo'}},
                    {info: () => {}, warning: () => {}}
                );
                await runStep(
                    sharedGithub,
                    {payload: {comment: burstSecond, issue: {number: 20691}}, repo: {owner: 'neomjs', repo: 'neo'}},
                    {info: () => {}, warning: () => {}}
                );

                expect(burstAssigned).toEqual([{assignees: ['burst-claimant'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(burstPosted).toHaveLength(2);
                expect(burstPosted[0]).toMatchObject({issue_number: 19143});
                expect(burstPosted[0].body).toContain('Assigned to you — you can start now.');
                expect(burstPosted[1]).toMatchObject({issue_number: 20691});
                expect(burstPosted[1].body).toContain('You already hold #19143');

                // The same lagging-search sequence at the returning rung assigns twice, then refuses.
                store.get(19143).assignees = [];
                burstAssigned.length = 0;
                burstPosted.length = 0;
                mergedCount = 5;
                for (const [claim, number] of [[burstFirst, 19143], [burstSecond, 20691], [burstThird, 20692]]) {
                    await runStep(sharedGithub, {payload: {comment: claim, issue: {number}}, repo: {owner: 'neomjs', repo: 'neo'}},
                        {info: () => {}, warning: () => {}})
                }
                expect(burstAssigned.map(call => call.issue_number)).toEqual([19143, 20691]);
                expect(burstPosted[2].body).toContain('You already hold #19143 and #20691');
            } finally {
                if (prevWorkspace === undefined) {
                    delete process.env.GITHUB_WORKSPACE
                } else {
                    process.env.GITHUB_WORKSPACE = prevWorkspace
                }
            }
        });

        test('workflow edits the matching refusal on retry, keeps it non-reserving, and assigns after capacity clears', async () => {
            const raw      = fs.readFileSync(path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'), 'utf8'),
                  script   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                  run      = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
                  first    = comment('alice', '2026-11-15T10:00:00Z', '/claim'),
                  retry    = comment('alice', '2026-11-15T10:01:00Z', '/claim'),
                  other    = comment('bob', '2026-11-15T10:02:00Z', '/claim'),
                  later    = comment('alice', '2026-11-15T10:03:00Z', '/claim'),
                  issue    = gfiIssue({number: 19143, state: 'open'}),
                  comments = [], events = [], created = [], updated = [], assigned = [], warnings = [];
            let   current = first, aliceAtCapacity = true, failUpdate = false;
            const github  = {
                graphql : async query => {
                    if (typeof query === 'string' && query.includes('ContributorThroughputIssues')) {
                        const repoObj = {};
                        for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                            const num = Number(m[2]);
                            repoObj[m[1]] = {
                                assignees                     : {nodes: aliceAtCapacity && num === 20717 ? [{login: 'alice'}] : [], pageInfo: {hasNextPage: false}},
                                closedByPullRequestsReferences: {
                                    nodes   : aliceAtCapacity && num === 20717
                                        ? [{author: {login: 'alice'}, createdAt: '2026-11-10T00:00:00Z', merged: false, number: 20700, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]
                                        : [],
                                    pageInfo: {hasNextPage: false}
                                },
                                comments     : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                labels       : {nodes: [{name: 'good first issue'}], pageInfo: {hasNextPage: false}},
                                number       : num,
                                state        : 'OPEN',
                                timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                            }
                        }
                        return {repository: repoObj}
                    }
                    return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                },
                paginate: async (fn, args) => {
                    if (fn === github.rest.issues.listComments) return comments;
                    if (fn === github.rest.issues.listEvents) return events;
                    if (fn === github.rest.issues.listForRepo) return args.assignee === 'alice' && aliceAtCapacity
                        ? [{number: 20717, labels: [{name: 'good first issue'}]}] : [];
                    throw new Error('unexpected pagination')
                },
                rest: {
                    issues: {
                        get            : async () => ({data: issue}),
                        listComments   : Symbol('comments'), listEvents: Symbol('events'), listForRepo: Symbol('assigned'),
                        addAssignees   : async args => { assigned.push(args); issue.assignees = args.assignees.map(login => ({login})); return {data: issue} },
                        removeAssignees: async () => ({data:{}}),
                        createComment  : async args => {
                            created.push(args);
                            comments.push(comment('github-actions[bot]', current.created_at, args.body, {type:'Bot'}));
                            return {data: {}}
                        },
                        updateComment: async args => {
                            updated.push(args);
                            if (failUpdate) throw new Error('update refused');
                            const target = comments.find(row => row.id === args.comment_id);
                            if (!target) throw new Error('missing target');
                            target.body = args.body;
                            return {data: target}
                        }
                    },
                    repos: {
                        getContent: async ({path: file}) => {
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
                            throw Object.assign(new Error(`Unexpected path: ${file}`), {status: 404})
                        }
                    },
                    search: {issuesAndPullRequests: async ({q}) => q.startsWith('org:')
                        ? {data:{incomplete_results:false,items:[],total_count:0}} : {data:{incomplete_results:false,items:[],total_count:0}}}
                }
            },
            core = {info: () => {}, warning: message => warnings.push(message)},
            previous = process.env.GITHUB_WORKSPACE,
            invoke = async claim => {
                current = claim;
                if (!comments.some(row => row.id === claim.id)) comments.push(claim);
                await run(github, {payload:{comment:claim,issue:{number:issue.number}},repo:{owner:'neomjs',repo:'neo'}}, core)
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                await invoke(first);
                expect(created).toHaveLength(1);
                expect(assigned).toHaveLength(0);
                const refusal = comments.find(row => row.user.login === 'github-actions[bot]');
                expect(refusal.body).toContain('You already hold #20717');

                failUpdate = true;
                const prior = refusal.body;
                await expect(invoke(retry)).rejects.toThrow('update refused');
                expect(created).toHaveLength(1);
                expect(updated).toHaveLength(1);
                expect(refusal.body).toBe(prior);
                expect(warnings).toEqual([]);
                failUpdate = false;
                warnings.length = 0;
                await invoke(retry);
                expect(created).toHaveLength(1);
                expect(updated).toHaveLength(2);
                expect(updated[1].comment_id).toBe(refusal.id);
                const edited = refusal.body;

                await invoke(retry);
                expect([created.length, updated.length, assigned.length]).toEqual([1, 2, 0]);
                expect(refusal.body).toBe(edited);

                await invoke(other);
                expect(assigned.map(call => call.assignees)).toEqual([['bob']]);
                expect(created).toHaveLength(2);
                issue.assignees = [];
                events.push({event:'unassigned',assignee:{login:'bob'},created_at:'2026-11-15T10:02:30Z'});
                aliceAtCapacity = false;
                await invoke(later);
                expect(assigned.map(call => call.assignees)).toEqual([['bob'], ['alice']]);
                expect(created).toHaveLength(3);
                expect(warnings).toEqual([]);

                // GitHub IDs break timestamp ties: create the second claim only after the bot reply,
                // as a real same-second retry does, rather than preallocating its synthetic ID.
                comments.length = 0; events.length = 0; created.length = 0; updated.length = 0; assigned.length = 0;
                issue.assignees = [];
                aliceAtCapacity = true;
                const sameFirst = comment('alice', '2026-11-15T11:00:00Z', '/claim');
                await invoke(sameFirst);
                const sameRefusal = comments.find(row => row.user.login === 'github-actions[bot]'),
                      sameRetry   = comment('alice', '2026-11-15T11:00:00Z', '/claim');
                expect(sameFirst.id).toBeLessThan(sameRefusal.id);
                expect(sameRefusal.id).toBeLessThan(sameRetry.id);
                await invoke(sameRetry);
                await invoke(sameRetry);
                expect([created.length, updated.length, assigned.length]).toEqual([1, 1, 0]);
                expect(updated[0].comment_id).toBe(sameRefusal.id)
            } finally {
                if (previous === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = previous
            }
        });

    });

    test.describe('pull_request_target claim, overlap, reconciliation and release rules (#21022)', () => {
        const pullRequestFixture = ({
            number      = 21500,
            login       = 'pr-contributor',
            id          = 7001,
            type        = 'User',
            association = 'NONE',
            body        = 'Resolves #19143',
            createdAt   = '2026-11-15T17:10:00Z',
            closedAt    = null,
            merged      = false
        } = {}) => ({
            author_association: association,
            body,
            closed_at         : closedAt,
            created_at        : createdAt,
            merged,
            number,
            user              : {id, login, type}
        });

        test('closeTargets and changedCloseTargets parse closing keywords safely and ignore non-target changes', () => {
            const body = [
                'Summary line',
                'Resolves #101',
                'Fixes: neomjs/neo#102',
                'Closes https://github.com/NeoMJS/Neo/issues/103',
                'Resolves #101',
                'Closes otherorg/other#104',
                'Fixes https://github.com/other/repo/issues/105',
                '<!-- Resolves #106 -->',
                '`Resolves #107`',
                '> Fixes #108',
                '```md\nCloses #109\n```',
                '~~~text\nResolves #110\n~~~',
                '<!<!-- Resolves #111 -->-->',
                'Inline ```Resolves #112``` code'
            ].join('\n');

            expect(closeTargets(body, 'neomjs/neo')).toEqual([101, 102, 103]);

            const startedAt = Date.now();
            expect(closeTargets(`Resolves${' :'.repeat(60)} no-target`, 'neomjs/neo')).toEqual([]);
            expect(Date.now() - startedAt).toBeLessThan(50);

            const basePr = pullRequestFixture({body: 'Resolves #101\n- [ ] task'});
            expect(changedCloseTargets({action: 'opened', pullRequest: basePr, repository: 'neomjs/neo'})).toEqual({
                added  : [101],
                removed: []
            });
            expect(changedCloseTargets({
                action     : 'edited',
                changes    : {body: {from: 'Resolves #101\n- [ ] task'}},
                pullRequest: {...basePr, body: 'Resolves #101\n- [x] task\nUpdated prose'},
                repository : 'neomjs/neo'
            })).toEqual({added: [], removed: []});
            expect(changedCloseTargets({
                action     : 'edited',
                changes    : {title: {from: 'old title'}},
                pullRequest: basePr,
                repository : 'neomjs/neo'
            })).toEqual({added: [], removed: []});
            expect(changedCloseTargets({
                action     : 'edited',
                changes    : {body: {from: 'Resolves #101'}},
                pullRequest: {...basePr, body: 'Fixes #202'},
                repository : 'neomjs/neo'
            })).toEqual({added: [202], removed: [101]});
            expect(changedCloseTargets({
                action     : 'edited',
                changes    : {body: {from: null}},
                pullRequest: {...basePr, body: 'Resolves #101'},
                repository : 'neomjs/neo'
            })).toEqual({added: [101], removed: []});
        });

        test('overlapMarker, releaseMarker and claimRecords enforce exact wire spelling and bot provenance', () => {
            expect(overlapMarker({heldBy: 'pr:21500', issue: 19143, pr: 21501})).toBe(
                '<!-- neo-claim:v1 {"kind":"overlap","issue":19143,"pr":21501,"heldBy":"pr:21500"} -->'
            );
            expect(overlapMarker({heldBy: 'user:4242', issue: 19143, pr: 21501})).toBe(
                '<!-- neo-claim:v1 {"kind":"overlap","issue":19143,"pr":21501,"heldBy":"user:4242"} -->'
            );
            expect(releaseMarker({issue: 19143, login: 'alice', pr: 21500, repo: 'neomjs/neo', to: 9001})).toBe(
                '<!-- neo-claim:v1 {"kind":"release","repo":"neomjs/neo","issue":19143,"pr":21500,"to":9001,"login":"alice"} -->'
            );

            const
                validOverlap = overlapMarker({heldBy: 'pr:21500', issue: 19143, pr: 21501}),
                validRelease = releaseMarker({issue: 19143, login: 'alice', pr: 21500, repo: 'neomjs/neo', to: 9001}),
                botComment   = comment('github-actions[bot]', '2026-11-15T17:15:00Z',
                    `${validOverlap}\n${validRelease}\n<!-- neo-claim:v2 {"kind":"release"} -->\n<!-- neo-claim:v1 {broken -->`,
                    {type: 'Bot'}),
                copied       = comment('contributor', '2026-11-15T17:16:00Z', validRelease),
                otherBot     = comment('other-app[bot]', '2026-11-15T17:17:00Z', validRelease, {type: 'Bot'});

            expect(claimRecords([botComment, copied, otherBot])).toEqual([
                {commentId: botComment.id, heldBy: 'pr:21500', issue: 19143, kind: 'overlap', pr: 21501},
                {commentId: botComment.id, issue: 19143, kind: 'release', login: 'alice', pr: 21500, repo: 'neomjs/neo', to: 9001}
            ]);

            expect(() => overlapMarker({heldBy: 'bad', issue: 1, pr: 2})).toThrow();
            expect(() => releaseMarker({issue: 1, login: 'a', pr: 2, repo: 'noslash', to: 3})).toThrow();
        });

        test('decidePullRequestTarget assigns unclaimed issues, emits neutral overlap/residual notices, and is idempotent', () => {
            const pr = pullRequestFixture();

            // Unclaimed open curated issue -> assigns cleanly and creates no issue comment
            const assigned = decidePullRequestTarget({
                candidates : CANDIDATES,
                issue      : gfiIssue({state: 'open'}),
                pullRequest: pr,
                repoUrl    : REPO_URL
            });
            expect(assigned).toEqual({assign: true, unassign: []});

            // Stale outside assignee (>3d silent) is evicted on PR claim
            const
                staleClaim = comment('stale-user', '2026-11-01T10:00:00Z', "I'd like to work on this.", {id: 101}),
                staleIssue = gfiIssue({assignees: [{id: 101, login: 'stale-user'}], state: 'open'});
            expect(decidePullRequestTarget({
                comments   : [staleClaim],
                issue      : staleIssue,
                pullRequest: pr,
                repoUrl    : REPO_URL
            })).toEqual({assign: true, unassign: ['stale-user']});

            // Capacity cap blocks assignment silently without creating an overlap notice
            expect(decidePullRequestTarget({
                claimLimit  : 1,
                heldByAuthor: [20717],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : pr,
                repoUrl     : REPO_URL
            })).toEqual({assign: false});
            expect(decidePullRequestTarget({
                claimLimit  : 2,
                heldByAuthor: [20717],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : pr,
                repoUrl     : REPO_URL
            })).toEqual({assign: true, unassign: []});

            // Held by another open PR -> neutral overlap notice without "taken", ending in overlapMarker(pr:<n>)
            const heldByPr = decidePullRequestTarget({
                candidates      : CANDIDATES,
                issue           : gfiIssue({state: 'open'}),
                openPullRequests: [{author: 'earlier-author', number: 21499, repository: 'neomjs/neo'}],
                pullRequest     : pr,
                repoUrl         : REPO_URL
            });
            expect(heldByPr.assign).toBe(false);
            expect(heldByPr.prNotice.toLowerCase()).not.toContain('taken');
            expect(heldByPr.prNotice).toContain('#21499 is already open for it');
            expect(heldByPr.prNotice).toContain(overlapMarker({heldBy: 'pr:21499', issue: 19143, pr: 21500}));

            // Held by assignee -> overlapMarker(user:<id>)
            const heldByAssignee = decidePullRequestTarget({
                candidates : CANDIDATES,
                comments   : [comment('holder-login', '2026-11-15T10:00:00Z', "I'll take this.", {id: 5001})],
                issue      : gfiIssue({assignees: [{id: 5001, login: 'holder-login'}], state: 'open'}),
                pullRequest: pr,
                repoUrl    : REPO_URL
            });
            expect(heldByAssignee.assign).toBe(false);
            expect(heldByAssignee.prNotice.toLowerCase()).not.toContain('taken');
            expect(heldByAssignee.prNotice).toContain(overlapMarker({heldBy: 'user:5001', issue: 19143, pr: 21500}));

            // Existing bot overlap marker suppresses duplicate comment on reopen/redelivery
            const botOverlap = comment('github-actions[bot]', '2026-11-15T17:11:00Z', heldByPr.prNotice, {type: 'Bot'});
            expect(decidePullRequestTarget({
                candidates      : CANDIDATES,
                issue           : gfiIssue({state: 'open'}),
                openPullRequests: [{author: 'earlier-author', number: 21499, repository: 'neomjs/neo'}],
                prComments      : [botOverlap],
                pullRequest     : pr,
                repoUrl         : REPO_URL
            })).toBeNull();

            // Already assigned to the PR author -> idempotent null on reopen/redelivery
            expect(decidePullRequestTarget({
                issue      : gfiIssue({assignees: [{id: 7001, login: 'pr-contributor'}], state: 'open'}),
                pullRequest: pr,
                repoUrl    : REPO_URL
            })).toBeNull();

            // Closed curated issue already completed by a merged PR -> residual-scope review notice
            const completed = decidePullRequestTarget({
                candidates        : CANDIDATES,
                issue             : gfiIssue({state: 'closed'}),
                mergedPullRequests: [{author: 'earlier-author', number: 21400, repository: 'neomjs/neo'}],
                pullRequest       : pr,
                repoUrl           : REPO_URL
            });
            expect(completed.assign).toBe(false);
            expect(completed.prNotice).toContain('residual-scope review');
            expect(completed.prNotice).toContain('#21400');
            expect(completed.prNotice).toContain(overlapMarker({heldBy: 'pr:21400', issue: 19143, pr: 21500}));

            // Prior opening overlap notice never suppresses completed-issue notice when holder merges; second merge delivery does
            const afterOverlapMerge = decidePullRequestTarget({
                candidates        : CANDIDATES,
                issue             : gfiIssue({state: 'closed'}),
                mergedPullRequests: [{author: 'earlier-author', number: 21499, repository: 'neomjs/neo'}],
                prComments        : [botOverlap],
                pullRequest       : pr,
                repoUrl           : REPO_URL
            });
            expect(afterOverlapMerge.assign).toBe(false);
            expect(afterOverlapMerge.prNotice).toContain('residual-scope review');
            expect(afterOverlapMerge.prNotice).toContain(overlapMarker({heldBy: 'pr:21499', issue: 19143, pr: 21500}));
            expect(decidePullRequestTarget({
                candidates        : CANDIDATES,
                issue             : gfiIssue({state: 'closed'}),
                mergedPullRequests: [{author: 'earlier-author', number: 21499, repository: 'neomjs/neo'}],
                prComments        : [
                    botOverlap,
                    comment('github-actions[bot]', '2026-11-15T17:20:00Z', afterOverlapMerge.prNotice, {type: 'Bot'})
                ],
                pullRequest: pr,
                repoUrl    : REPO_URL
            })).toBeNull();

            // Unknown identity fails visibly
            expect(() => decidePullRequestTarget({
                issue      : gfiIssue({state: 'open'}),
                pullRequest: {...pr, user: {login: 'pr-contributor', type: 'User'}},
                repoUrl    : REPO_URL
            })).toThrow();
            expect(() => renderOverlapNotice({
                author     : 'pr-contributor',
                holders    : [{kind: 'assignee', login: 'no-id-holder'}],
                issueNumber: 19143,
                label      : 'good first issue',
                prNumber   : 21500,
                repoUrl    : REPO_URL
            })).toThrow();
        });

        test('decideTargetRemoval releases only verifiable PR-created bot assignments and throws on uncertain provenance', () => {
            const
                pr       = pullRequestFixture({createdAt: '2026-11-15T17:10:00Z'}),
                assignee = {id: 7001, login: 'pr-contributor', type: 'User'},
                issue    = gfiIssue({assignees: [assignee], state: 'open'});

            // Real GitHub REST shape: `actor` is the assignee (`User`), `assigner` is `github-actions[bot]` (`Bot`) -> unassign
            expect(decideTargetRemoval({
                events     : [{actor: assignee, assigner: {login: 'github-actions[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T17:10:04Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toEqual({assignee: 'pr-contributor', unassign: true});

            // Prior refused comment claim does NOT count as an independent live claim
            const
                refusedOld = comment('pr-contributor', '2026-11-14T10:00:00Z', '/claim', {id: 7001}),
                botRefused = comment('github-actions[bot]', '2026-11-14T10:00:05Z',
                    `Thanks, @pr-contributor! This one is taken: someone else.\n\n${replyMarker('pr-contributor')}\n<!-- claim-refused:${refusedOld.id} -->`,
                    {type: 'Bot'});
            expect(decideTargetRemoval({
                comments   : [refusedOld, botRefused],
                events     : [{actor: assignee, assigner: {login: 'github-actions[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T17:10:04Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toEqual({assignee: 'pr-contributor', unassign: true});

            // Manual maintainer assignment stays (`actor` = assignee `User`, `assigner` = maintainer `User`)
            expect(decideTargetRemoval({
                events     : [{actor: assignee, assigner: {login: 'tobiu', type: 'User'}, assignee, created_at: '2026-11-15T17:12:00Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toEqual({unassign: false});

            // Independent live claim comment stays
            expect(decideTargetRemoval({
                comments   : [comment('pr-contributor', '2026-11-15T16:50:00Z', "I'd like to work on this.", {id: 7001})],
                events     : [{actor: assignee, assigner: {login: 'github-actions[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T16:50:05Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toEqual({unassign: false});

            // Another open PR targeting the issue keeps ownership
            expect(decideTargetRemoval({
                events          : [{actor: assignee, assigner: {login: 'github-actions[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T17:10:04Z', event: 'assigned'}],
                issue,
                openPullRequests: [{author: 'pr-contributor', number: 21509, repository: 'neomjs/neo'}],
                pullRequest     : pr,
                repository      : 'neomjs/neo'
            })).toEqual({unassign: false});

            // Uncertain provenance cases fail visibly (including missing `assigner` even when `actor` is present)
            expect(() => decideTargetRemoval({events: [], issue, pullRequest: pr, repository: 'neomjs/neo'})).toThrow('no assigned event');
            expect(() => decideTargetRemoval({
                events     : [{actor: assignee, assignee, created_at: '2026-11-15T17:10:04Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toThrow('assigned assigner missing');
            expect(() => decideTargetRemoval({
                events     : [{actor: assignee, assigner: {login: 'other-bot[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T17:10:04Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toThrow('unexpected assigner');
            expect(() => decideTargetRemoval({
                events     : [{actor: assignee, assigner: {login: 'github-actions[bot]', type: 'Bot'}, assignee, created_at: '2026-11-15T16:00:00Z', event: 'assigned'}],
                issue,
                pullRequest: pr,
                repository : 'neomjs/neo'
            })).toThrow('predates PR');
        });

        test('decidePullRequestRelease respects activation boundary, notifies once in order, handles renames, and ignores fake markers', () => {
            const
                activationCut = '2026-11-15T17:25:00Z',
                prClosedAfter = pullRequestFixture({closedAt: '2026-11-15T17:30:00Z', createdAt: '2026-11-15T17:10:00Z', merged: false}),
                prClosedPrior = pullRequestFixture({closedAt: '2026-11-15T16:59:59Z', createdAt: '2026-11-15T16:00:00Z', merged: false}),
                cAlice        = comment('alice-old', '2026-11-15T17:12:00Z', "I'd like to work on this.", {id: 101}),
                cBob          = comment('bob', '2026-11-15T17:13:00Z', '/claim', {id: 102}),
                cBobWithdraw  = comment('bob', '2026-11-15T17:14:00Z', "I'm stepping back from this one.", {id: 102}),
                cCap          = comment('carol', '2026-11-15T17:15:00Z', '/claim', {id: 103}),
                botCapRefusal = comment('github-actions[bot]', '2026-11-15T17:15:02Z',
                    `Thanks, @carol! You already hold #20717.\n\n${replyMarker('carol')}\n<!-- claim-refused:${cCap.id} -->`,
                    {type: 'Bot'}),
                cDan          = comment('dan', '2026-11-15T17:16:00Z', 'Can I work on this?', {id: 104}),
                botTakenReply = comment('github-actions[bot]', '2026-11-15T17:16:02Z',
                    `Thanks, @dan! This one is taken: #21500 is open for it.\n\n${replyMarker('dan')}\n<!-- claim-refused:${cDan.id} -->`,
                    {type: 'Bot'}),
                botAliceTaken = comment('github-actions[bot]', '2026-11-15T17:12:02Z',
                    `Thanks, @alice-old! This one is taken: #21500 is open for it.\n\n${replyMarker('alice-old')}\n<!-- claim-refused:${cAlice.id} -->`,
                    {type: 'Bot'}),
                aliceRenamed  = comment('alice-new', '2026-11-15T17:20:00Z', 'Still watching from my renamed handle.', {id: 101}),
                fakeCopy      = comment('spoof', '2026-11-15T17:25:00Z',
                    releaseMarker({issue: 19143, login: 'alice-new', pr: 21500, repo: 'neomjs/neo', to: 101}) + '\n' +
                    releaseMarker({issue: 19143, login: 'dan', pr: 21500, repo: 'neomjs/neo', to: 104}));

            // Default module export keeps release notices disabled until repository activation supplies an explicit cut
            expect(CLAIM_RELEASE_SINCE).toBeNull();
            expect(decidePullRequestRelease({
                comments   : [cAlice, botAliceTaken],
                issue      : gfiIssue({state: 'open'}),
                pullRequest: prClosedAfter,
                repoUrl    : REPO_URL
            })).toBeNull();

            // Pre-activation closes and null activation gates never fire
            expect(decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : prClosedPrior,
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            })).toBeNull();
            expect(decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : prClosedAfter,
                releaseSince: null,
                repoUrl     : REPO_URL
            })).toBeNull();
            expect(() => decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : prClosedAfter,
                releaseSince: 'not-a-date',
                repoUrl     : REPO_URL
            })).toThrow('Invalid release activation boundary');

            // Merged closes never emit release notice
            expect(decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : {...prClosedAfter, merged: true},
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            })).toBeNull();

            // Live holder (excluding closing PR) suppresses release notice
            expect(decidePullRequestRelease({
                comments        : [cAlice, botAliceTaken],
                issue           : gfiIssue({state: 'open'}),
                openPullRequests: [{author: 'other', number: 21505, repository: 'neomjs/neo'}],
                pullRequest     : prClosedAfter,
                releaseSince    : activationCut,
                repoUrl         : REPO_URL
            })).toBeNull();

            // Valid unmerged close: notifies alice-new (renamed, id 101) and dan (104) in first-claim order,
            // excludes bob (withdrawn) and carol (capacity-only refusal), ignores contributor-copied marker.
            const first = decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken, cBob, cBobWithdraw, cCap, botCapRefusal, cDan, botTakenReply, aliceRenamed, fakeCopy],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : prClosedAfter,
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            });
            expect(first.notified).toEqual([
                {id: 101, login: 'alice-new'},
                {id: 104, login: 'dan'}
            ]);
            expect(first.body).toContain('@alice-new @dan');
            expect(first.body.indexOf('@alice-new')).toBeLessThan(first.body.indexOf('@dan'));
            expect(first.body).toContain('#21500 closed without merging');
            expect(first.body).toContain('grants no priority and does not guarantee');
            expect(first.body).toContain(releaseMarker({issue: 19143, login: 'alice-new', pr: 21500, repo: 'neomjs/neo', to: 101}));
            expect(first.body).toContain(releaseMarker({issue: 19143, login: 'dan', pr: 21500, repo: 'neomjs/neo', to: 104}));

            // Close -> reopen -> close with same PR + renamed login under same numeric user id emits zero duplicate notice
            const botRelease = comment('github-actions[bot]', '2026-11-15T17:30:05Z', first.body, {type: 'Bot'});
            expect(decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken, aliceRenamed, cDan, botTakenReply, botRelease],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : {...prClosedAfter, user: {...prClosedAfter.user}, closed_at: '2026-11-15T17:40:00Z'},
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            })).toBeNull();

            // Reusing old login with a NEW numeric account id (1999) is NOT blocked by old release marker for id 101
            const newAccountSameLogin = comment('alice-old', '2026-11-15T17:35:00Z', '/claim', {id: 1999});
            const botNewTaken         = comment('github-actions[bot]', '2026-11-15T17:35:02Z',
                `Thanks, @alice-old! This one is taken: #21500 is open for it.\n\n${replyMarker('alice-old')}\n<!-- claim-refused:${newAccountSameLogin.id} -->`,
                {type: 'Bot'});
            expect(decidePullRequestRelease({
                comments    : [cAlice, botAliceTaken, cDan, botTakenReply, botRelease, newAccountSameLogin, botNewTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : {...prClosedAfter, closed_at: '2026-11-15T17:45:00Z'},
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            }).notified).toEqual([{id: 1999, login: 'alice-old'}]);

            // Incomplete claimant identity (no numeric user id) fails visibly
            const cNoId        = comment('no-id-claimant', '2026-11-15T17:12:00Z', '/claim');
            const botNoIdTaken = comment('github-actions[bot]', '2026-11-15T17:12:02Z',
                `Thanks, @no-id-claimant! This one is taken: #21500 is open for it.\n\n${replyMarker('no-id-claimant')}\n<!-- claim-refused:${cNoId.id} -->`,
                {type: 'Bot'});
            expect(() => decidePullRequestRelease({
                comments    : [cNoId, botNoIdTaken],
                issue       : gfiIssue({state: 'open'}),
                pullRequest : prClosedAfter,
                releaseSince: activationCut,
                repoUrl     : REPO_URL
            })).toThrow('missing numeric user id');
        });

        test('workflow github-script handles pull_request_target lifecycle, security boundary, provenance, and release race checks', async () => {
            const
                workflowPath     = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw              = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock      = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction    = Object.getPrototypeOf(async function () {}).constructor,
                runStep          = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace    = process.env.GITHUB_WORKSPACE,
                prevReleaseSince = process.env.NEO_CLAIM_RELEASE_SINCE;

            expect(raw).toContain('pull_request_target:');
            expect(raw).toContain('types: [opened, reopened, edited, closed]');
            expect(raw).toContain('pull-requests: write');
            expect(raw).toContain('NEO_CLAIM_RELEASE_SINCE: ${{ vars.NEO_CLAIM_RELEASE_SINCE }}');
            expect(raw).toContain('"repos/neomjs/neo/contents/buildScripts/util/${module}?ref=${WORKFLOW_SHA}"');
            expect(raw).toContain('WORKFLOW_SHA: ${{ job.workflow_sha }}');
            expect(raw).not.toContain('github.event.pull_request.head');

            const createHarness = ({permission = 'read', mergedCount = 0, nextIssueReadHook, graphqlHasNextPage = false} = {}) => {
                const
                    issues      = new Map([
                        [19143, gfiIssue({assignees: [], number: 19143, state: 'open'})],
                        [20691, gfiIssue({assignees: [], number: 20691, state: 'open'})],
                        [20692, gfiIssue({assignees: [], number: 20692, state: 'closed'})]
                    ]),
                    comments    = new Map([[19143, []], [20691, []], [20692, []], [21500, []], [21501, []]]),
                    events      = new Map([[19143, []], [20691, []], [20692, []]]),
                    pullLinks   = new Map([
                        [19143, []],
                        [20691, []],
                        [20692, [{author: {login: 'merged-author'}, merged: true, number: 21400, repository: {nameWithOwner: 'neomjs/neo'}, state: 'MERGED'}]]
                    ]),
                    pullDetails = new Map(),
                    created     = [],
                    assigned    = [],
                    unassigned  = [],
                    warnings    = [];
                let reads = 0;

                const github = {
                    graphql : async (query, vars) => {
                        if (typeof query === 'string' && query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                const num  = Number(m[2]);
                                const item = issues.get(num);
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: (item?.assignees || []).map(a => ({login: a.login})), pageInfo: {hasNextPage: false}},
                                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                                    comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels                        : {nodes: (item?.labels || []).map(l => ({name: l.name || l})), pageInfo: {hasNextPage: false}},
                                    number                        : num,
                                    state                         : String(item?.state || 'open').toUpperCase(),
                                    timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        return {
                            repository: {
                                issue: {
                                    blockedBy                     : NO_BLOCKERS,
                                    closedByPullRequestsReferences: {
                                        nodes   : pullLinks.get(vars.number) || [],
                                        pageInfo: {hasNextPage: graphqlHasNextPage}
                                    }
                                }
                            }
                        }
                    },
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listComments) return [...(comments.get(args.issue_number) || [])];
                        if (fn === github.rest.issues.listEvents)   return [...(events.get(args.issue_number) || [])];
                        if (fn === github.rest.issues.listForRepo) {
                            if (args.creator) return [];
                            return [...issues.values()].filter(item =>
                                item.state === args.state &&
                                (item.assignees || []).some(a => a.login.toLowerCase() === args.assignee.toLowerCase())
                            )
                        }
                        throw new Error('unexpected paginate')
                    },
                    rest: {
                        issues: {
                            addAssignees: async args => {
                                assigned.push(args);
                                const
                                    target        = issues.get(args.issue_number),
                                    issueComments = comments.get(args.issue_number) || [],
                                    canAttach     = login => {
                                        const lower = String(login).toLowerCase();
                                        return String(target.user?.login || '').toLowerCase() === lower ||
                                            issueComments.some(c => String(c.user?.login || '').toLowerCase() === lower)
                                    },
                                    attachable    = args.assignees.filter(canAttach);

                                target.assignees = [
                                    ...(target.assignees || []),
                                    ...attachable
                                        .filter(login => !(target.assignees || []).some(a => a.login.toLowerCase() === login.toLowerCase()))
                                        .map(login => ({id: 7001, login}))
                                ];
                                return {data: target}
                            },
                            createComment: async args => {
                                created.push(args);
                                const list  = comments.get(args.issue_number) || [];
                                const entry = comment('github-actions[bot]', '2026-11-15T17:30:05Z', args.body, {type: 'Bot'});
                                list.push(entry);
                                comments.set(args.issue_number, list);
                                return {data: entry}
                            },
                            get: async ({issue_number}) => {
                                reads += 1;
                                if (nextIssueReadHook) nextIssueReadHook({comments, events, issue_number, issues, pullLinks, reads});
                                return {data: issues.get(issue_number)}
                            },
                            listComments   : Symbol('listComments'),
                            listEvents     : Symbol('listEvents'),
                            listForRepo    : Symbol('listForRepo'),
                            removeAssignees: async args => {
                                unassigned.push(args);
                                const target = issues.get(args.issue_number);
                                target.assignees = (target.assignees || []).filter(a =>
                                    !args.assignees.some(login => login.toLowerCase() === a.login.toLowerCase())
                                );
                                return {data: target}
                            }
                        },
                        pulls: {
                            get: async ({pull_number}) => ({data: pullDetails.get(pull_number)})
                        },
                        repos: {
                            getCollaboratorPermissionLevel: async ({username}) => ({
                                data: {permission: typeof permission === 'function' ? permission(username) : permission}
                            }),
                            getContent: async ({path: file}) => {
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
                                throw Object.assign(new Error(`Unexpected path: ${file}`), {status: 404})
                            }
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => q.startsWith('org:')
                                ? {data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? mergedCount : 0}}
                                : {data: {incomplete_results: false, items: [{number: 20691}, {number: 20695}], total_count: 2}}
                        }
                    }
                };

                const runPrEvent = (action, pullRequest, changes) => runStep(
                    github,
                    {eventName: 'pull_request_target', payload: {action, changes, pull_request: pullRequest}, repo: {owner: 'neomjs', repo: 'neo'}},
                    {info: () => {}, warning: msg => warnings.push(msg)}
                );

                return {assigned, comments, created, events, issues, pullDetails, pullLinks, runPrEvent, unassigned, warnings}
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                // 1. Opening on unclaimed curated issue assigns attachable author + target swap unassigns old issue and claims new issue + edits without target delta do nothing
                const hUnattachable  = createHarness();
                const prUnattachable = {
                    author_association: 'NONE',
                    body              : 'Resolves #19143',
                    created_at        : '2026-11-15T17:10:00Z',
                    number            : 21498,
                    user              : {id: 7002, login: 'silent-author', type: 'User'}
                };
                hUnattachable.pullLinks.set(19143, [{author: {login: 'silent-author'}, merged: false, number: 21498, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]);
                await hUnattachable.runPrEvent('opened', prUnattachable);
                expect(hUnattachable.issues.get(19143).assignees).toEqual([]);
                expect(hUnattachable.created).toEqual([]);
                expect(hUnattachable.warnings).toEqual(['GitHub did not attach silent-author as assignee on #19143.']);

                const h1  = createHarness();
                const pr1 = {
                    author_association: 'NONE',
                    body              : 'Resolves #19143',
                    created_at        : '2026-11-15T17:10:00Z',
                    number            : 21500,
                    user              : {id: 7001, login: 'outside-dev', type: 'User'}
                };
                h1.comments.set(19143, [comment('outside-dev', '2026-11-15T17:00:00Z', 'Investigating the reproduction steps.', {id: 7001})]);
                h1.issues.get(20691).user = {id: 7001, login: 'outside-dev'};
                h1.pullLinks.set(19143, [{author: {login: 'outside-dev'}, merged: false, number: 21500, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]);
                await h1.runPrEvent('opened', pr1);
                expect(h1.assigned).toEqual([{assignees: ['outside-dev'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(h1.issues.get(19143).assignees.map(a => a.login)).toEqual(['outside-dev']);
                expect(h1.created).toEqual([]);

                // Redelivery / reopen / checklist edit make zero extra assignments or comments
                await h1.runPrEvent('reopened', pr1);
                await h1.runPrEvent('edited', {...pr1, body: 'Resolves #19143\n- [x] done'}, {body: {from: 'Resolves #19143'}});
                expect(h1.assigned).toHaveLength(1);
                expect(h1.created).toEqual([]);

                // Bot assigned event (real REST shape: `actor` = assignee `User`, `assigner` = `github-actions[bot]`) enables clean swap
                h1.events.get(19143).push({
                    actor     : {login: 'outside-dev', type: 'User'},
                    assigner  : {login: 'github-actions[bot]', type: 'Bot'},
                    assignee  : {login: 'outside-dev', type: 'User'},
                    created_at: '2026-11-15T17:10:02Z',
                    event     : 'assigned'
                });
                h1.pullLinks.set(19143, []);
                await h1.runPrEvent('edited', {...pr1, body: 'Resolves #20691'}, {body: {from: 'Resolves #19143'}});
                expect(h1.unassigned).toEqual([{assignees: ['outside-dev'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(h1.assigned.map(c => c.issue_number)).toEqual([19143, 20691]);
                expect(h1.issues.get(20691).assignees.map(a => a.login)).toEqual(['outside-dev']);

                // 2. Hidden team membership is skipped without assignment
                const hTeam = createHarness({permission: 'write'});
                await hTeam.runPrEvent('opened', {...pr1, author_association: 'CONTRIBUTOR'});
                expect(hTeam.assigned).toEqual([]);
                expect(hTeam.created).toEqual([]);

                // 3. Unknown permission or truncated GraphQL fails visibly with zero writes
                const hBadPerm = createHarness({permission: 'mystery'});
                await expect(hBadPerm.runPrEvent('opened', pr1)).rejects.toThrow('names no repository permission');
                expect(hBadPerm.assigned).toEqual([]);

                const hTrunc = createHarness({graphqlHasNextPage: true});
                await expect(hTrunc.runPrEvent('opened', pr1)).rejects.toThrow('Incomplete state read');
                expect(hTrunc.assigned).toEqual([]);

                // 4. Removing target with uncertain provenance throws BEFORE mutating anything (even if a new target was added in same edit)
                const hUncertain = createHarness();
                hUncertain.issues.get(19143).assignees = [{id: 7001, login: 'outside-dev'}];
                await expect(hUncertain.runPrEvent(
                    'edited',
                    {...pr1, body: 'Resolves #20691'},
                    {body: {from: 'Resolves #19143'}}
                )).rejects.toThrow('no assigned event');
                expect(hUncertain.unassigned).toEqual([]);
                expect(hUncertain.assigned).toEqual([]);

                // 5. Merged team PR closing the issue notifies an open outside PR carrying an opening overlap notice once, and warns cleanly if closed-event reads throw
                const hMerged       = createHarness({permission: username => username === 'team-dev' ? 'maintain' : 'read'});
                const outsideOpenPr = {
                    author_association: 'NONE',
                    body              : 'Resolves #19143',
                    created_at        : '2026-11-15T17:10:00Z',
                    number            : 21501,
                    user              : {id: 8001, login: 'second-dev', type: 'User'}
                };
                const mergedTeamPr = {
                    author_association: 'MEMBER',
                    body              : 'Resolves #19143',
                    closed_at         : '2026-11-15T17:25:00Z',
                    created_at        : '2026-11-15T17:05:00Z',
                    merged            : true,
                    number            : 21500,
                    user              : {id: 9001, login: 'team-dev', type: 'User'}
                };
                hMerged.pullDetails.set(21501, outsideOpenPr);
                hMerged.pullLinks.set(19143, [
                    {author: {login: 'team-dev'}, merged: false, number: 21500, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'},
                    {author: {login: 'second-dev'}, merged: false, number: 21501, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}
                ]);
                await hMerged.runPrEvent('opened', outsideOpenPr);
                expect(hMerged.created).toHaveLength(1);
                expect(hMerged.created[0].body).toContain(overlapMarker({heldBy: 'pr:21500', issue: 19143, pr: 21501}));

                hMerged.pullLinks.set(19143, [{author: {login: 'second-dev'}, merged: false, number: 21501, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]);
                await hMerged.runPrEvent('closed', mergedTeamPr);
                await hMerged.runPrEvent('closed', mergedTeamPr);
                expect(hMerged.created).toHaveLength(2);
                expect(hMerged.created[1].issue_number).toBe(21501);
                expect(hMerged.created[1].body).toContain('residual-scope review');
                expect(hMerged.created[1].body).toContain(overlapMarker({heldBy: 'pr:21500', issue: 19143, pr: 21501}));

                const hMergedThrow = createHarness({
                    permission       : username => username === 'team-dev' ? 'maintain' : 'read',
                    nextIssueReadHook: () => {
                        throw new Error('boom on merged close')
                    }
                });
                await hMergedThrow.runPrEvent('closed', mergedTeamPr);
                expect(hMergedThrow.created).toEqual([]);
                expect(hMergedThrow.warnings).toHaveLength(1);
                expect(hMergedThrow.warnings[0]).toMatch(/boom on merged close/);

                // 6. Unmerged close hold & race re-check: default (unset env + null export) emits nothing; when activated,
                // a concurrent claimant arriving between read 1 and read 2 suppresses any release comment
                const displaced      = comment('displaced-dev', '2026-11-15T17:12:00Z', "I'd like to claim this.", {id: 8002});
                const displacedReply = comment('github-actions[bot]', '2026-11-15T17:12:03Z',
                    `Thanks, @displaced-dev! This one is taken: #21500 is open for it.\n\n${replyMarker('displaced-dev')}\n<!-- claim-refused:${displaced.id} -->`,
                    {type: 'Bot'});
                const closedPr = {
                    author_association: 'NONE',
                    body              : 'Resolves #19143',
                    closed_at         : '2026-11-15T17:35:00Z',
                    created_at        : '2026-11-15T17:10:00Z',
                    merged            : false,
                    number            : 21500,
                    user              : {id: 7001, login: 'outside-dev', type: 'User'}
                };

                delete process.env.NEO_CLAIM_RELEASE_SINCE;
                const hDefaultHold = createHarness();
                hDefaultHold.comments.set(19143, [displaced, displacedReply]);
                await hDefaultHold.runPrEvent('closed', closedPr);
                expect(hDefaultHold.created).toEqual([]);

                process.env.NEO_CLAIM_RELEASE_SINCE = '2026-11-15T17:25:00Z';

                const hRace = createHarness({
                    nextIssueReadHook: ({issues: liveIssues, reads: r}) => {
                        if (r === 2) liveIssues.get(19143).assignees = [{id: 8003, login: 'racer'}]
                    }
                });
                hRace.comments.set(19143, [displaced, displacedReply]);
                await hRace.runPrEvent('closed', closedPr);
                expect(hRace.created).toEqual([]);

                // Without race, unmerged close notifies displaced-dev once and close -> reopen -> close stays silent
                const hRel = createHarness();
                hRel.comments.set(19143, [displaced, displacedReply]);
                await hRel.runPrEvent('closed', closedPr);
                await hRel.runPrEvent('closed', {...closedPr, closed_at: '2026-11-15T17:45:00Z'});
                expect(hRel.created).toHaveLength(1);
                expect(hRel.created[0].issue_number).toBe(19143);
                expect(hRel.created[0].body).toContain('@displaced-dev');
                expect(hRel.created[0].body).toContain(releaseMarker({issue: 19143, login: 'displaced-dev', pr: 21500, repo: 'neomjs/neo', to: 8002}));

                // Throwing read on unmerged close warns cleanly without failing the closed head
                const hRelThrow = createHarness({
                    nextIssueReadHook: () => {
                        throw new Error('boom on unmerged close')
                    }
                });
                await hRelThrow.runPrEvent('closed', closedPr);
                expect(hRelThrow.created).toEqual([]);
                expect(hRelThrow.warnings).toHaveLength(1);
                expect(hRelThrow.warnings[0]).toMatch(/boom on unmerged close/);
            } finally {
                if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prevWorkspace;
                if (prevReleaseSince === undefined) delete process.env.NEO_CLAIM_RELEASE_SINCE;
                else process.env.NEO_CLAIM_RELEASE_SINCE = prevReleaseSince
            }
        });

        test('workflow exposes zero-input workflow_call pinned by job.workflow_sha, keeps single claim-responder queue owner, and executes against sibling repositories', async () => {
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                workflow      = yaml.load(raw),
                respondJob    = workflow?.jobs?.respond,
                steps         = respondJob?.steps ?? [],
                verifyStep    = steps.find(step => step.name === 'Verify defining workflow commit'),
                checkoutSteps = steps.filter(step => String(step.uses || '').startsWith('actions/checkout@')),
                fetchStep     = steps.find(step => step.name === 'Fetch the reply modules'),
                scriptStep    = steps.find(step => step.name === 'Answer the claim'),
                prevWorkspace = process.env.GITHUB_WORKSPACE;

            expect(Object.keys(workflow.on).sort()).toEqual(['issue_comment', 'issues', 'pull_request_target', 'schedule', 'workflow_call']);
            expect(workflow.on.issues).toEqual({types: ['opened']});
            expect(workflow.on.schedule).toEqual([{cron: '17 */6 * * *'}]);
            expect(workflow.on.workflow_call).toBeNull();
            expect(respondJob.if.replace(/\s+/g, ' ')).toContain(
                `github.event_name == 'schedule' && contains(fromJSON('["neomjs/neo","neomjs/neo-agent-brain","neomjs/neo-agent-institution","neomjs/devindex","neomjs/create-app"]'), github.repository)`
            );

            expect(respondJob.if.replace(/\s+/g, ' ')).toContain(
                `github.event.action == 'closed' || !contains(fromJSON('${JSON.stringify(TEAM_ASSOCIATIONS)}'), github.event.pull_request.author_association)`
            );

            expect(workflow.concurrency).toBeUndefined();
            expect(Object.keys(workflow.jobs)).toEqual(['release', 'respond']);
            expect(workflow.jobs.release?.concurrency).toBeUndefined();
            expect(respondJob?.concurrency).toEqual({
                group               : 'claim-responder',
                'cancel-in-progress': false,
                queue               : 'max'
            });

            expect(verifyStep).toBeTruthy();
            expect(verifyStep.if).toBeUndefined();
            expect(verifyStep.env).toEqual({WORKFLOW_SHA: '${{ job.workflow_sha }}'});
            expect(String(verifyStep.run)).not.toContain('${{');

            // No checkout: on a merged close the workflow commit is the pull request's merge commit, which
            // actions/checkout refuses for a fork. The modules come through the contents API at that commit.
            expect(checkoutSteps).toHaveLength(0);
            expect(fetchStep.env).toEqual({GH_TOKEN: '${{ github.token }}', WORKFLOW_SHA: '${{ job.workflow_sha }}'});
            expect(String(fetchStep.run)).not.toContain('${{');
            expect(String(fetchStep.run)).toContain('"repos/neomjs/neo/contents/buildScripts/util/${module}?ref=${WORKFLOW_SHA}"');

            expect(scriptStep?.uses).toMatch(/^actions\/github-script@/);
            expect(String(scriptStep?.with?.script || '')).not.toContain('${{');

            // Execute the actual shell revision guard across valid 40-hex defining commits and invalid refs
            const
                definingSha    = '8dfdf6da6ec994300e951c6a56e582d6ab95c4a1',
                alternateSha   = '79f1de332a10193722b7934f21277001616b8501',
                runVerifyGuard = workflowSha => execFileSync('bash', ['-eo', 'pipefail', '-c', String(verifyStep.run)], {
                    env  : {...process.env, WORKFLOW_SHA: workflowSha},
                    stdio: 'pipe'
                });

            expect(() => runVerifyGuard(definingSha)).not.toThrow();
            expect(() => runVerifyGuard(alternateSha)).not.toThrow();
            for (const badRef of ['dev', '', '8dfdf6da6ec994300e951c6a56e582d6ab95c4a']) {
                expect(() => runVerifyGuard(badRef), `expected guard rejection for ${JSON.stringify(badRef)}`).toThrow();
            }

            // Contract validator modeling GitHub Actions reusable-workflow dispatch and queue ownership
            const validateThinCallerContract = (callerYaml, calledWorkflow, runtime) => {
                const
                    caller     = yaml.load(callerYaml),
                    jobEntries = Object.entries(caller?.jobs ?? {}),
                    calledJobs = Object.values(calledWorkflow?.jobs ?? {});

                if (jobEntries.length !== 1) {
                    throw new Error('Caller must declare exactly one workflow_call job');
                }

                const [callerJobName, callerJob] = jobEntries[0];

                if (caller?.concurrency || callerJob?.concurrency) {
                    throw new Error(`Nested concurrency group deadlock: caller '${callerJobName}' must omit concurrency`);
                }

                if (Array.isArray(callerJob?.steps) && callerJob.steps.length > 0) {
                    throw new Error('Thin caller must not declare steps or check out files');
                }

                const usesMatch = String(callerJob?.uses || '').match(/^neomjs\/neo\/\.github\/workflows\/claim-responder\.yml@([0-9a-f]{40})$/);

                if (!usesMatch) {
                    throw new Error(`Caller uses ref must pin a full 40-hex SHA on neomjs/neo: ${callerJob?.uses ?? '<missing>'}`);
                }

                const declaredInputs = calledWorkflow?.on?.workflow_call?.inputs ?? {};

                if (callerJob?.with && Object.keys(callerJob.with).length > 0) {
                    const unknownKeys = Object.keys(callerJob.with).filter(key => !Object.hasOwn(declaredInputs, key));

                    if (unknownKeys.length > 0) {
                        throw new Error(`Zero-input workflow_call rejects caller inputs: ${unknownKeys.join(', ')}`);
                    }
                }

                const owners = [
                    ...(caller?.concurrency?.group === 'claim-responder' ? ['caller:workflow'] : []),
                    ...(callerJob?.concurrency?.group === 'claim-responder' ? [`caller:${callerJobName}`] : []),
                    ...Object.entries(calledWorkflow?.jobs ?? {})
                        .filter(([, job]) => job?.concurrency?.group === 'claim-responder')
                        .map(([name]) => `called:${name}`)
                ];

                if (owners.length !== 1 || calledJobs.filter(job => Boolean(job?.concurrency)).length !== 1) {
                    throw new Error(`Expected exactly one claim-responder concurrency owner, found ${owners.join(', ') || 'none'}`);
                }

                const workflowSha = runtime.repository === 'neomjs/neo' ? runtime.directWorkflowSha : usesMatch[1];

                runVerifyGuard(workflowSha);

                return {
                    moduleRef        : workflowSha,
                    concurrencyOwners: owners,
                    callerShaIgnored : runtime.callerRepoSha
                };
            };

            const validCallerYaml = [
                'name: Claim responder',
                'on:',
                '  issue_comment:',
                '    types: [created]',
                '  pull_request_target:',
                '    types: [opened, reopened, edited, closed]',
                'jobs:',
                '  call-responder:',
                `    uses: neomjs/neo/.github/workflows/claim-responder.yml@${definingSha}`,
                '    secrets: inherit'
            ].join('\n');

            // Valid single-pin sibling caller: single concurrency owner, reads the modules at the defining SHA even when caller repo SHA differs
            expect(validateThinCallerContract(validCallerYaml, workflow, {
                repository   : 'neomjs/neo-agent-brain',
                callerRepoSha: alternateSha
            })).toEqual({
                moduleRef        : definingSha,
                concurrencyOwners: ['called:respond'],
                callerShaIgnored : alternateSha
            });

            // Direct Engine run: reads the modules at job.workflow_sha directly with single concurrency owner
            expect(validateThinCallerContract(validCallerYaml, workflow, {
                repository       : 'neomjs/neo',
                directWorkflowSha: alternateSha,
                callerRepoSha    : alternateSha
            })).toEqual({
                moduleRef        : alternateSha,
                concurrencyOwners: ['called:respond'],
                callerShaIgnored : alternateSha
            });

            // Two different well-formed SHAs AND redundant matching engine_commit are both rejected under zero-input contract
            expect(() => validateThinCallerContract(
                `${validCallerYaml}\n    with:\n      engine_commit: ${alternateSha}`,
                workflow,
                {repository: 'neomjs/neo-agent-brain', callerRepoSha: alternateSha}
            )).toThrow(/Zero-input workflow_call rejects caller inputs: engine_commit/);

            expect(() => validateThinCallerContract(
                `${validCallerYaml}\n    with:\n      engine_commit: ${definingSha}`,
                workflow,
                {repository: 'neomjs/neo-agent-brain', callerRepoSha: alternateSha}
            )).toThrow(/Zero-input workflow_call rejects caller inputs: engine_commit/);

            // Unpinned caller ref and caller-declared claim-responder concurrency (nested lock deadlock) are rejected
            expect(() => validateThinCallerContract(
                validCallerYaml.replace(definingSha, 'dev'),
                workflow,
                {repository: 'neomjs/neo-agent-brain', callerRepoSha: alternateSha}
            )).toThrow(/40-hex SHA/);

            expect(() => validateThinCallerContract(
                `${validCallerYaml}\n    concurrency:\n      group: claim-responder\n      cancel-in-progress: false\n      queue: max`,
                workflow,
                {repository: 'neomjs/neo-agent-brain', callerRepoSha: alternateSha}
            )).toThrow(/Nested concurrency group deadlock/);

            expect(() => validateThinCallerContract(
                `concurrency:\n  group: claim-responder\n${validCallerYaml}`,
                workflow,
                {repository: 'neomjs/neo-agent-brain', callerRepoSha: alternateSha}
            )).toThrow(/Nested concurrency group deadlock/);

            const
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', String(scriptStep.with.script)),
                issue         = gfiIssue({number: 1764, state: 'open'}),
                assigned      = [],
                created       = [],
                siblingClaim  = comment('outside-sibling-dev', '2026-11-16T02:00:00Z', "I'd like to work on this.", {id: 8801});

            const github = {
                graphql : async () => ({repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}),
                paginate: async fn => {
                    if (fn === github.rest.issues.listComments) return [siblingClaim];
                    if (fn === github.rest.issues.listEvents)   return [];
                    if (fn === github.rest.issues.listForRepo)  return [];
                    throw new Error('unexpected paginate')
                },
                rest: {
                    issues: {
                        addAssignees: async args => {
                            assigned.push(args);
                            return {data: {...issue, assignees: [{id: 8801, login: 'outside-sibling-dev'}]}}
                        },
                        createComment: async args => { created.push(args); return {data: {}} },
                        get          : async () => ({data: issue}),
                        listComments : Symbol('listComments'),
                        listEvents   : Symbol('listEvents'),
                        listForRepo  : Symbol('listForRepo')
                    },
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
                            throw Object.assign(new Error(`Unexpected path: ${file}`), {status: 404})
                        }
                    },
                    search: {
                        issuesAndPullRequests: async ({q}) => q.startsWith('org:')
                            ? {data: {incomplete_results: false, items: [], total_count: 0}}
                            : {data: {incomplete_results: false, items: [], total_count: 0}}
                    }
                }
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                await runStep(
                    github,
                    {
                        eventName: 'issue_comment',
                        payload  : {action: 'created', comment: siblingClaim, issue: {number: 1764, state: 'open'}},
                        repo     : {owner: 'neomjs', repo: 'neo-agent-brain'}
                    },
                    {info: () => {}, warning: () => {}}
                );

                expect(assigned).toEqual([{
                    assignees   : ['outside-sibling-dev'],
                    issue_number: 1764,
                    owner       : 'neomjs',
                    repo        : 'neo-agent-brain'
                }]);
                expect(created).toHaveLength(1);
                expect(created[0].owner).toBe('neomjs');
                expect(created[0].repo).toBe('neo-agent-brain');
                expect(created[0].issue_number).toBe(1764);
                expect(created[0].body).toContain('Assigned to you')
            } finally {
                if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prevWorkspace
            }
        });
    });

    test.describe('assigned claimant withdrawal recognition, unassignment, and workflow guards', () => {
        test('isWithdrawal separates actual releases and combined claim words from negations and scheduled deferrals', () => {
            const expectedReleases = [
                'Unclaiming this: I closed #21058 (see the note there). The issue is free for anyone; the branch on that PR has a verified fix plus tests if useful.',
                "I'm withdrawing my claim.",
                'Please unassign me.',
                "I'm stepping back from this one.",
                'Consider it available.',
                "Sorry, I can't work on this anymore.",
                'Giving up the claim.',
                "I'm no longer able to work on this.",
                "I wasn't stepping back earlier, please unassign me now.",
                "Sorry I couldn't finish this, stepping back.",
                "I couldn't reproduce this and I'm stepping back.",
                "I ran out of bandwidth so I'm withdrawing my claim.",
                "Because I can't get my build working, I'm stepping back."
            ];
            for (const text of expectedReleases) {
                expect(isWithdrawal(text), text).toBe(true)
            }

            const nonReleases = [
                "I can't finish this before Friday, the PR comes Monday.",
                'Still working on this.',
                "Please unassign me — wait, I'll take this one after all.",
                'Consider it available\n/claim',
                'I am not withdrawing my claim. The fix is still underway.',
                'I do not plan to withdraw my claim. The fix is still underway.',
                "I'm not considering withdrawing my claim. I am still working on it.",
                'I am not withdrawing my claim.',
                'I do not plan to withdraw my claim.',
                "I'm not considering withdrawing my claim.",
                'I do not think I should withdraw my claim.',
                "I don't think I'm withdrawing my claim.",
                'I have no plans at all to withdraw my claim.',
                "I'm not dropping my claim.",
                'not giving up the claim',
                'I am no longer stepping back from this.',
                'Never unclaiming this.',
                "Please don't unassign me.",
                "I'm not going to work on this tonight, I'll push tomorrow.",
                'What happens if I withdraw my claim?',
                'Am I stepping back from this? No.',
                "If something comes up, I'll withdraw my claim.",
                'Commenting `/unclaim` or "please unassign me" returns the claim.',
                'I will withdraw my claim if someone else would like it.',
                '/unclaim if someone else can finish it',
                'I have not, and never will, withdraw my claim.',
                'Do not write: I withdraw my claim.',
                'It would be wrong to say, I withdraw my claim.',
                'I know I should not say, I cannot work on this anymore.',
                'Do not give up and unclaim this.',
                'Do not write — I withdraw my claim.'
            ];
            for (const text of nonReleases) {
                expect(isWithdrawal(text), text).toBe(false)
            }

            // Linear-time bound under repetitive input (ReDoS guard)
            const t0 = performance.now();
            expect(isWithdrawal(`sorry ${'not '.repeat(200)}withdrawing my claim`)).toBe(false);
            expect(isWithdrawal(`sorry, ${'a, '.repeat(200)}withdrawing my claim`)).toBe(true);
            expect(performance.now() - t0).toBeLessThan(50);

            // Exact assigned-fixture check for ordinary continuing negations, two-subject denials, trailing conditionals, and comma-split denials
            const
                claim1    = comment('outside-dev', '2026-11-16T04:00:00Z', '/claim', {id: 7101}),
                assigned1 = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'outside-dev'}, created_at: '2026-11-16T04:00:02Z', event: 'assigned'},
                openIssue = gfiIssue({assignees: [{id: 7101, login: 'outside-dev'}], state: 'open'});

            for (const phrase of [
                'I do not plan to withdraw my claim. The fix is still underway.',
                "I'm not considering withdrawing my claim. I am still working on it.",
                'I do not think I should withdraw my claim.',
                'I have no plans at all to withdraw my claim.',
                'I will withdraw my claim if someone else would like it.',
                '/unclaim if someone else can finish it',
                'I have not, and never will, withdraw my claim.',
                'Do not write: I withdraw my claim.',
                'It would be wrong to say, I withdraw my claim.',
                'I know I should not say, I cannot work on this anymore.',
                'Do not give up and unclaim this.',
                'Do not write — I withdraw my claim.'
            ]) {
                const note = comment('outside-dev', '2026-11-16T10:00:00Z', phrase, {id: 7101});
                expect(decideWithdrawal({comment: note, comments: [claim1, note], events: [assigned1], issue: openIssue, repoUrl: REPO_URL})).toBeNull();
            }
        });

        test('replays an assigned withdrawal so the next claimant is first in line, prevents clock reset, and allows re-claiming', () => {
            const
                claimedAt = '2026-11-16T04:00:00Z',
                wrenClaim = comment('wren', claimedAt, '/claim', {id: 7101}),
                botAccept = comment('github-actions[bot]', '2026-11-16T04:00:02Z',
                    decideClaim({comment: wrenClaim, comments: [wrenClaim], issue: gfiIssue(), repoUrl: REPO_URL}).assignedBody,
                    {type: 'Bot'}),
                assignEv    = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'wren'}, created_at: '2026-11-16T04:00:02Z', event: 'assigned'},
                realRelease = comment('wren', '2026-11-16T04:27:50Z',
                    'Unclaiming this: I closed #21058 (see the note there). The issue is free for anyone; the branch on that PR has a verified fix plus tests if useful. — Wren (AI agent)',
                    {id: 7101}),
                pleaseFree  = comment('wren', '2026-11-16T04:27:50Z', 'Please unassign me.', {id: 7101}),
                newcomer    = comment('next-dev', '2026-11-16T04:28:30Z', "I'd like to work on this.", {id: 7201}),
                stillAssigned = gfiIssue({assignees: [{id: 7101, login: 'wren'}]});

            // Control without withdrawal refuses the newcomer
            const control = decideClaim({
                candidates: CANDIDATES,
                comment   : newcomer,
                comments  : [wrenClaim, botAccept, newcomer],
                events    : [assignEv],
                issue     : stillAssigned,
                repoUrl   : REPO_URL
            });
            expect(control.assign).toBe(false);
            expect(control.body).toContain('This one is taken');

            // Both real withdrawal prose and explicit unassign free the issue immediately, even while still listed on assignees
            for (const releaseComment of [realRelease, pleaseFree]) {
                expect(holders({
                    claimant  : 'next-dev',
                    comment   : newcomer,
                    comments  : [wrenClaim, botAccept, releaseComment, newcomer],
                    events    : [assignEv],
                    issue     : stillAssigned,
                    repository: 'neomjs/neo'
                })).toEqual([]);

                const decision = decideClaim({
                    candidates: CANDIDATES,
                    comment   : newcomer,
                    comments  : [wrenClaim, botAccept, releaseComment, newcomer],
                    events    : [assignEv],
                    issue     : stillAssigned,
                    repoUrl   : REPO_URL
                });
                expect(decision.assign).toBe(true);
                expect(decision.unassign).toEqual(['wren']);
            }

            // Failed removeAssignees fallback also does NOT restart the 3-day window from a day-2 withdrawal comment
            const
                day2Release  = comment('wren', daysAfter(claimedAt, 2), pleaseFree.body, {id: 7101}),
                day4Newcomer = comment('day4-dev', daysAfter(claimedAt, CLAIM_WINDOW_DAYS + 1), '/claim', {id: 7202});
            expect(staleAssignees({
                comment   : day4Newcomer,
                comments  : [wrenClaim, botAccept, day2Release, day4Newcomer],
                events    : [assignEv],
                issue     : stillAssigned,
                repository: 'neomjs/neo'
            })).toEqual(['wren']);
            expect(holders({
                claimant  : 'day4-dev',
                comment   : day4Newcomer,
                comments  : [wrenClaim, botAccept, day2Release, day4Newcomer],
                events    : [assignEv],
                issue     : stillAssigned,
                repository: 'neomjs/neo'
            })).toEqual([]);

            // After unassignment, the withdrawing contributor can re-claim via `/claim` and receive a fresh assignment
            const
                unassignEv = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'wren'}, created_at: '2026-11-16T04:27:52Z', event: 'unassigned'},
                reclaim    = comment('wren', '2026-11-16T05:00:00Z', '/claim', {id: 7101}),
                reDecision = decideClaim({
                    candidates: CANDIDATES,
                    comment   : reclaim,
                    comments  : [wrenClaim, botAccept, realRelease, reclaim],
                    events    : [assignEv, unassignEv],
                    issue     : gfiIssue(),
                    repoUrl   : REPO_URL
                });
            expect(reDecision.assign).toBe(true);
            expect(reDecision.assignedBody).toContain('Assigned to you');
        });

        test('decideWithdrawal keeps author open PR holdings while unassigning and deduplicates replies across cycles', () => {
            const
                wrenClaim = comment('wren', '2026-11-16T04:00:00Z', '/claim', {id: 7101}),
                assignEv  = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'wren'}, created_at: '2026-11-16T04:00:02Z', event: 'assigned'},
                withdraw1 = comment('wren', '2026-11-16T04:27:50Z', 'Please unassign me.', {id: 7101}),
                assigned  = gfiIssue({assignees: [{id: 7101, login: 'wren'}], state: 'open'}),
                openPrs   = [{author: 'wren', number: 21500, repository: 'neomjs/neo'}];

            const withPr = decideWithdrawal({
                comment         : withdraw1,
                comments        : [wrenClaim, withdraw1],
                events          : [assignEv],
                issue           : assigned,
                openPullRequests: openPrs,
                repoUrl         : REPO_URL
            });
            expect(withPr.unassign).toBe('wren');
            expect(withPr.body).toContain('Unassigned you, though #21500 is still open and keeps holding this issue');
            expect(withPr.body).toContain(withdrawalMarker('wren'));

            // A subsequent claim sees only the open PR holding the issue even if removeAssignees did not drop the assignee
            const newcomer = comment('other-dev', '2026-11-16T04:28:30Z', '/claim', {id: 7201});
            expect(holders({
                claimant        : 'other-dev',
                comment         : newcomer,
                comments        : [wrenClaim, withdraw1, newcomer],
                events          : [assignEv],
                issue           : assigned,
                openPullRequests: openPrs,
                repository      : 'neomjs/neo'
            })).toEqual([{kind: 'pull-request', login: 'wren', number: 21500}]);
            const nextClaim = decideClaim({
                candidates      : CANDIDATES,
                comment         : newcomer,
                comments        : [wrenClaim, withdraw1, newcomer],
                events          : [assignEv],
                issue           : assigned,
                openPullRequests: openPrs,
                repoUrl         : REPO_URL
            });
            expect(nextClaim.assign).toBe(false);
            expect(nextClaim.body).toContain('#21500 is open for it');
            expect(nextClaim.body).not.toContain('assigned to');

            // Duplicate withdrawal comment adds no reply until a fresh claim or assignment starts a new cycle
            const
                botReply  = comment('github-actions[bot]', '2026-11-16T04:27:52Z', withPr.body, {type: 'Bot'}),
                withdraw2 = comment('wren', '2026-11-16T04:29:00Z', 'Consider it available.', {id: 7101});
            expect(decideWithdrawal({
                comment : withdraw2,
                comments: [wrenClaim, withdraw1, botReply, withdraw2],
                events  : [assignEv],
                issue   : assigned,
                repoUrl : REPO_URL
            })).toBeNull();

            const
                reclaim   = comment('wren', '2026-11-16T05:00:00Z', '/claim', {id: 7101}),
                assign2   = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'wren'}, created_at: '2026-11-16T05:00:02Z', event: 'assigned'},
                withdraw3 = comment('wren', '2026-11-16T05:10:00Z', "I'm stepping back from this one.", {id: 7101});
            expect(decideWithdrawal({
                comment : withdraw3,
                comments: [wrenClaim, withdraw1, botReply, reclaim, withdraw3],
                events  : [assignEv, assign2],
                issue   : assigned,
                repoUrl : REPO_URL
            }).unassign).toBe('wren')
        });

        test('workflow github-script unassigns only verified outside assignees, deduplicates replies, and ignores team/non-assignee/closed targets', async () => {
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace = process.env.GITHUB_WORKSPACE;

            const runWithdrawalHarness = async ({
                assignees     = [{id: 7101, login: 'outside-dev'}],
                association   = 'NONE',
                commentEntry  = null,
                commentsSeed  = [],
                eventsSeed    = [],
                labels        = [{name: 'good first issue'}],
                laterComments = [],
                login         = 'outside-dev',
                openPrs       = [],
                permission    = 'read',
                removeImpl    = null,
                state         = 'open',
                text          = 'Please unassign me.'
            } = {}) => {
                const
                    targetComment = commentEntry || comment(login, '2026-11-16T04:27:50Z', text, {association, id: 7101}),
                    issue         = {assignees: assignees.map(a => ({...a})), labels, number: 19143, state},
                    comments      = [...commentsSeed, targetComment, ...laterComments],
                    events        = [...eventsSeed],
                    created       = [],
                    unassigned    = [],
                    warnings      = [];

                const github = {
                    graphql : async () => ({
                        repository: {
                            issue: {
                                blockedBy                     : NO_BLOCKERS,
                                closedByPullRequestsReferences: {
                                    nodes   : openPrs,
                                    pageInfo: {hasNextPage: false}
                                }
                            }
                        }
                    }),
                    paginate: async fn => {
                        if (fn === github.rest.issues.listComments) return [...comments];
                        if (fn === github.rest.issues.listEvents)   return [...events];
                        if (fn === github.rest.issues.listForRepo)  return [];
                        throw new Error('unexpected paginate')
                    },
                    rest: {
                        issues: {
                            addAssignees : async () => ({data: issue}),
                            createComment: async args => {
                                created.push(args);
                                const entry = comment('github-actions[bot]', '2026-11-16T04:27:52Z', args.body, {type: 'Bot'});
                                comments.push(entry);
                                return {data: entry}
                            },
                            get            : async () => ({data: issue}),
                            listComments   : Symbol('listComments'),
                            listEvents     : Symbol('listEvents'),
                            listForRepo    : Symbol('listForRepo'),
                            removeAssignees: async args => {
                                unassigned.push(args);
                                if (removeImpl) return removeImpl(args, issue);
                                issue.assignees = issue.assignees.filter(a => !args.assignees.includes(a.login));
                                return {data: issue}
                            }
                        },
                        repos : {getCollaboratorPermissionLevel: async () => ({data: {permission}})},
                        search: {issuesAndPullRequests: async () => ({data: {incomplete_results: false, items: [], total_count: 0}})}
                    }
                };

                process.env.GITHUB_WORKSPACE = process.cwd();
                try {
                    await runStep(
                        github,
                        {payload: {comment: targetComment, issue: {number: 19143}}, repo: {owner: 'neomjs', repo: 'neo'}},
                        {info: () => {}, warning: msg => warnings.push(msg)}
                    )
                } finally {
                    if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                    else process.env.GITHUB_WORKSPACE = prevWorkspace
                }

                return {comments, created, issue, unassigned, warnings}
            };

            // 1. Removes only withdrawing assignee, leaves co-assignee, replies once, suppresses second withdrawal comment
            const claim1    = comment('outside-dev', '2026-11-16T04:00:00Z', '/claim', {id: 7101});
            const assigned1 = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'outside-dev'}, created_at: '2026-11-16T04:00:02Z', event: 'assigned'};
            const ok        = await runWithdrawalHarness({
                assignees   : [{id: 7101, login: 'outside-dev'}, {id: 9001, login: 'co-assignee'}],
                commentsSeed: [claim1],
                eventsSeed  : [assigned1],
                text        : 'Unclaiming this: I closed #21058 (see the note there). The issue is free for anyone; the branch on that PR has a verified fix plus tests if useful.'
            });
            expect(ok.unassigned).toEqual([{assignees: ['outside-dev'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
            expect(ok.issue.assignees.map(a => a.login)).toEqual(['co-assignee']);
            expect(ok.created).toHaveLength(1);
            expect(ok.created[0].body).toContain('this issue is free again');
            expect(ok.created[0].body).toContain('/claim');
            expect(ok.created[0].body).toContain(withdrawalMarker('outside-dev'));
            expect(ok.warnings).toEqual([]);

            // Replay / second withdrawal comment emits zero replies even if assignee lingered
            const second = await runWithdrawalHarness({
                commentsSeed: ok.comments,
                eventsSeed  : [assigned1],
                text        : 'Please unassign me.'
            });
            expect(second.unassigned).toEqual([]);
            expect(second.created).toEqual([]);

            // 2. Unverified removeAssignees (still assigned in response or throws) warns and posts nothing
            const unverified = await runWithdrawalHarness({
                removeImpl: (_args, issue) => ({data: issue})
            });
            expect(unverified.unassigned).toHaveLength(1);
            expect(unverified.created).toEqual([]);
            expect(unverified.warnings).toHaveLength(1);

            const rejected = await runWithdrawalHarness({
                removeImpl: () => { throw new Error('forbidden') }
            });
            expect(rejected.unassigned).toHaveLength(1);
            expect(rejected.created).toEqual([]);
            expect(rejected.warnings[0]).toMatch(/forbidden/);

            // 3. Team assignee (association or collaborator write permission), non-assignee, closed issue, and uncurated issue are untouched
            const teamMember  = await runWithdrawalHarness({assignees: [{id: 8001, login: 'team-dev'}], association: 'MEMBER', login: 'team-dev'});
            const hiddenTeam  = await runWithdrawalHarness({assignees: [{id: 8001, login: 'team-dev'}], login: 'team-dev', permission: 'write'});
            const nonAssignee = await runWithdrawalHarness({assignees: [{id: 9999, login: 'someone-else'}]});
            const closedIssue = await runWithdrawalHarness({state: 'closed'});
            const uncurated   = await runWithdrawalHarness({labels: [{name: 'bug'}]});

            for (const untouched of [teamMember, hiddenTeam, nonAssignee, closedIssue, uncurated]) {
                expect(untouched.unassigned).toEqual([]);
                expect(untouched.created).toEqual([])
            }

            // 4. Negated continuation statements never unassign or trigger withdrawal replies
            const negatedStatement = comment('outside-dev', '2026-11-16T10:00:00Z', 'I am not withdrawing my claim. The fix is still underway.', {id: 7101});
            expect(decideWithdrawal({
                comment : negatedStatement,
                comments: [claim1, negatedStatement],
                events  : [assigned1],
                issue   : gfiIssue({assignees: [{id: 7101, login: 'outside-dev'}], state: 'open'}),
                repoUrl : REPO_URL
            })).toBeNull();

            const negatedRun = await runWithdrawalHarness({
                commentEntry: negatedStatement,
                commentsSeed: [claim1],
                eventsSeed  : [assigned1]
            });
            expect(negatedRun.unassigned).toEqual([]);
            expect(negatedRun.created).toEqual([]);
            expect(holders({
                claimant  : 'next-dev',
                comment   : comment('next-dev', '2026-11-16T10:01:00Z', '/claim', {id: 7201}),
                comments  : [claim1, negatedStatement],
                events    : [assigned1],
                issue     : gfiIssue({assignees: [{id: 7101, login: 'outside-dev'}]}),
                repository: 'neomjs/neo'
            })).toEqual([{id: 7101, kind: 'assignee', login: 'outside-dev'}]);

            // 5. Delayed /unclaim superseded by a later claim, assignment, or negated continuation does nothing
            const
                delayedUnclaim = comment('outside-dev', '2026-11-16T10:00:00Z', '/unclaim', {id: 7101}),
                laterClaim     = comment('outside-dev', '2026-11-16T10:01:00Z', '/claim', {id: 7101}),
                laterAssigned  = {actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login: 'outside-dev'}, created_at: '2026-11-16T10:02:00Z', event: 'assigned'},
                assignedOpen   = gfiIssue({assignees: [{id: 7101, login: 'outside-dev'}], state: 'open'});

            expect(decideWithdrawal({
                comment : delayedUnclaim,
                comments: [claim1, delayedUnclaim, laterClaim],
                events  : [assigned1, laterAssigned],
                issue   : assignedOpen,
                repoUrl : REPO_URL
            })).toBeNull();
            expect(decideWithdrawal({
                comment : delayedUnclaim,
                comments: [claim1, delayedUnclaim, laterClaim],
                events  : [assigned1],
                issue   : assignedOpen,
                repoUrl : REPO_URL
            })).toBeNull();
            expect(decideWithdrawal({
                comment : delayedUnclaim,
                comments: [claim1, delayedUnclaim],
                events  : [assigned1, laterAssigned],
                issue   : assignedOpen,
                repoUrl : REPO_URL
            })).toBeNull();
            expect(decideWithdrawal({
                comment : delayedUnclaim,
                comments: [claim1, delayedUnclaim, comment('outside-dev', '2026-11-16T10:01:00Z', 'Actually I am not withdrawing my claim. The fix is still underway.', {id: 7101})],
                events  : [assigned1],
                issue   : assignedOpen,
                repoUrl : REPO_URL
            })).toBeNull();

            const supersededRun = await runWithdrawalHarness({
                commentEntry : delayedUnclaim,
                commentsSeed : [claim1],
                eventsSeed   : [assigned1, laterAssigned],
                laterComments: [laterClaim]
            });
            expect(supersededRun.unassigned).toEqual([]);
            expect(supersededRun.created).toEqual([]);

            // Positive control: unclaim with no newer activity releases cleanly
            expect(decideWithdrawal({
                comment : delayedUnclaim,
                comments: [claim1, delayedUnclaim],
                events  : [assigned1],
                issue   : assignedOpen,
                repoUrl : REPO_URL
            })?.unassign).toBe('outside-dev');

            const plainControlRun = await runWithdrawalHarness({
                commentEntry: delayedUnclaim,
                commentsSeed: [claim1],
                eventsSeed  : [assigned1]
            });
            expect(plainControlRun.unassigned).toEqual([{assignees: ['outside-dev'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
            expect(plainControlRun.created).toHaveLength(1)
        });
    });

    test.describe('maintainer triage before assigning an outside report (#23453)', () => {
        const uncuratedIssue = (overrides = {}) => ({
            assignees         : [],
            author_association: 'CONTRIBUTOR',
            body              : "Bug report details.\n\nI'd like to fix this myself.",
            created_at        : '2026-11-28T15:54:22Z',
            labels            : [],
            number            : 22623,
            state             : 'open',
            user              : {id: 238554143, login: 'TruTruMaster', type: 'User'},
            ...overrides
        });

        test('an offer in the issue body gets one triage acknowledgment without an assignment', () => {
            const
                issue    = uncuratedIssue(),
                decision = claimResponseModule.decideIssueClaim({issue, repoUrl: REPO_URL, welcomeBack: true});

            expect(decision).toBeTruthy();
            expect(decision.assign).toBe(false);
            expect(decision.assignedBody).toBeUndefined();
            expect(decision.body).toContain('welcome back');
            expect(decision.body).toContain('Please wait for a maintainer to review the report, confirm the scope, and assign it to you before starting work or opening a pull request.');
            expect(decision.body).not.toContain(replyMarker('TruTruMaster'));

            // Body without a claim gets nothing (filing is not volunteering)
            expect(claimResponseModule.decideIssueClaim({
                issue  : uncuratedIssue({body: 'Steps to reproduce: open MonthView in America/New_York and page down.'}),
                repoUrl: REPO_URL
            })).toBeNull();

            const botReply = comment('github-actions[bot]', '2026-11-28T15:54:25Z', decision.body, {type: 'Bot'});
            expect(claimResponseModule.decideIssueClaim({
                comments: [botReply],
                issue,
                repoUrl : REPO_URL
            })).toBeNull();
        });

        test('only the reporter gets the triage acknowledgment and can claim again after curation', () => {
            const
                issue         = uncuratedIssue({body: 'Steps to reproduce the bug without a claim in the body.'}),
                strangerClaim = comment('other-contributor', '2026-11-28T15:55:00Z', "I'd like to work on this.", {id: 9901}),
                authorClaim   = comment('TruTruMaster', '2026-11-28T15:56:00Z', "I'd like to take this myself.", {association: 'CONTRIBUTOR', id: 238554143});

            // Anyone else commenting a claim on an uncurated issue gets no reply
            expect(decideClaim({
                comment : strangerClaim,
                comments: [strangerClaim],
                issue,
                repoUrl : REPO_URL
            })).toBeNull();

            const decision = decideClaim({
                comment    : authorClaim,
                comments   : [strangerClaim, authorClaim],
                issue,
                repoUrl    : REPO_URL,
                welcomeBack: true
            });

            expect(decision.assign).toBe(false);
            expect(decision.body).toContain('Please wait for a maintainer');

            const
                botReply = comment('github-actions[bot]', '2026-11-28T15:56:01Z', decision.body, {type: 'Bot'}),
                newClaim = comment('TruTruMaster', '2026-11-28T15:57:00Z', '/claim', {association: 'CONTRIBUTOR'}),
                retry    = {comment: newClaim, comments: [authorClaim, botReply, newClaim], repoUrl: REPO_URL};

            expect(decideClaim({...retry, issue})).toBeNull();
            expect(decideClaim({...retry, issue: {...issue, labels: [{name: 'help wanted'}]}})?.assign).toBe(true);
        });

        test('a linked PR cannot assign anyone before triage, including the reporter', () => {
            const
                issue      = uncuratedIssue({body: 'Bug report without claim prose.'}),
                strangerPr = {
                    author_association: 'NONE',
                    body              : 'Resolves #22623',
                    created_at        : '2026-11-28T15:55:00Z',
                    number            : 22620,
                    user              : {id: 9902, login: 'other-contributor', type: 'User'}
                },
                authorPr   = {
                    author_association: 'CONTRIBUTOR',
                    body              : 'Resolves #22623',
                    created_at        : '2026-11-28T15:57:15Z',
                    number            : 22624,
                    user              : {id: 238554143, login: 'TruTruMaster', type: 'User'}
                };

            // Someone else's outside PR on an uncurated issue assigns nobody and posts no notice
            expect(decidePullRequestTarget({
                issue,
                pullRequest: strangerPr,
                repoUrl    : REPO_URL
            })).toBeNull();

            expect(decidePullRequestTarget({
                issue,
                pullRequest: authorPr,
                repoUrl    : REPO_URL
            })).toBeNull();
        });

        test('team and bot authors, already-assigned issues, and pull requests are ineligible for a triage acknowledgment', () => {
            const
                authorClaim = comment('TruTruMaster', '2026-11-28T15:56:00Z', '/claim', {association: 'CONTRIBUTOR', id: 238554143}),
                authorPr    = {
                    author_association: 'CONTRIBUTOR',
                    body              : 'Resolves #22623',
                    created_at        : '2026-11-28T15:57:15Z',
                    number            : 22624,
                    user              : {id: 238554143, login: 'TruTruMaster', type: 'User'}
                };

            // Team authors (MEMBER / COLLABORATOR / OWNER) and Bot accounts get nothing
            for (const association of TEAM_ASSOCIATIONS) {
                const teamIssue   = uncuratedIssue({author_association: association, user: {id: 5001, login: 'team-member', type: 'User'}});
                const teamComment = comment('team-member', '2026-11-28T15:56:00Z', '/claim', {association, id: 5001});
                expect(claimResponseModule.decideIssueClaim({issue: teamIssue, repoUrl: REPO_URL})).toBeNull();
                expect(decideClaim({comment: teamComment, comments: [teamComment], issue: teamIssue, repoUrl: REPO_URL})).toBeNull();
            }

            const botIssue   = uncuratedIssue({user: {id: 5002, login: 'dependabot[bot]', type: 'Bot'}});
            const botComment = comment('dependabot[bot]', '2026-11-28T15:56:00Z', '/claim', {id: 5002, type: 'Bot'});
            expect(claimResponseModule.decideIssueClaim({issue: botIssue, repoUrl: REPO_URL})).toBeNull();
            expect(decideClaim({comment: botComment, comments: [botComment], issue: botIssue, repoUrl: REPO_URL})).toBeNull();

            // Already-assigned uncurated issues (assigned to someone else OR to the author) emit nothing and change nothing
            for (const assignees of [[{id: 8001, login: 'someone-else'}], [{id: 238554143, login: 'TruTruMaster'}]]) {
                const assignedIssue = uncuratedIssue({assignees});
                expect(claimResponseModule.decideIssueClaim({issue: assignedIssue, repoUrl: REPO_URL})).toBeNull();
                expect(decideClaim({comment: authorClaim, comments: [authorClaim], issue: assignedIssue, repoUrl: REPO_URL})).toBeNull();
                expect(decidePullRequestTarget({issue: assignedIssue, pullRequest: authorPr, repoUrl: REPO_URL})).toBeNull();
            }

            // Pull requests (issue.pull_request) and closed uncurated issues remain untouched
            const prAsIssue = uncuratedIssue({pull_request: {url: 'https://api.github.com/repos/neomjs/neo/pulls/22624'}});
            expect(claimResponseModule.decideIssueClaim({issue: prAsIssue, repoUrl: REPO_URL})).toBeNull();
            expect(decideClaim({comment: authorClaim, comments: [authorClaim], issue: prAsIssue, repoUrl: REPO_URL})).toBeNull();
            expect(decidePullRequestTarget({issue: prAsIssue, pullRequest: authorPr, repoUrl: REPO_URL})).toBeNull();
            expect(decidePullRequestTarget({
                issue             : uncuratedIssue({state: 'closed'}),
                mergedPullRequests: [{author: 'team-member', number: 22600, repository: 'neomjs/neo'}],
                pullRequest       : authorPr,
                repoUrl           : REPO_URL
            })).toBeNull();
        });

        test('a report, follow-up claim and linked PR do not trigger auto-assignment in the workflow', async () => {
            const
                issue22623 = {
                    assignees         : [],
                    author_association: 'CONTRIBUTOR',
                    body              : [
                        '## Context',
                        '`Calendar` month and week views parse `YYYY-MM-DD` strings with `new Date(str)` (UTC midnight), shifting dates backward in negative UTC offsets.',
                        '',
                        "I'd like to fix this myself: read the flags as local dates through a `DateUtil.convertFromyyyymmdd` (the inverse of `convertToyyyymmdd`), add `MonthView.spec.mjs` and `WeekView.spec.mjs` to the unit-tz tier, and check the month view's new rows after paging down."
                    ].join('\n'),
                    created_at: '2026-11-28T15:54:22Z',
                    labels    : [],
                    number    : 22623,
                    state     : 'open',
                    user      : {id: 238554143, login: 'TruTruMaster', type: 'User'}
                },
                pr22624    = {
                    author_association: 'CONTRIBUTOR',
                    body              : 'Resolves #22623\n\nReads calendar date flags as local dates so negative UTC offsets keep the intended day.',
                    created_at        : '2026-11-28T15:57:15Z',
                    number            : 22624,
                    state             : 'open',
                    user              : {id: 238554143, login: 'TruTruMaster', type: 'User'}
                };

            // End-to-end replay through `.github/workflows/claim-responder.yml` github-script across issues/issue_comment/pull_request_target
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace = process.env.GITHUB_WORKSPACE;

            const runWorkflowScenario = async ({commentsSeed = [], eventName, issueSeed, openPrNodes = [], payload, permission = 'read'}) => {
                const
                    liveIssue = {...issueSeed, assignees: [...(issueSeed.assignees || [])]},
                    comments  = [...commentsSeed],
                    assigned  = [],
                    created   = [];

                const github = {
                    graphql : async () => ({
                        repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: openPrNodes, pageInfo: {hasNextPage: false}}}}
                    }),
                    paginate: async fn => {
                        if (fn === github.rest.issues.listComments) return [...comments];
                        if (fn === github.rest.issues.listEvents)   return [];
                        if (fn === github.rest.issues.listForRepo)  return [gfiIssue({assignees: [{id: 238554143, login: 'TruTruMaster'}], number: 19143, state: 'open'})];
                        throw new Error('unexpected paginate')
                    },
                    rest: {
                        issues: {
                            addAssignees: async args => {
                                assigned.push(args);
                                liveIssue.assignees = args.assignees.map(login => ({id: 238554143, login}));
                                return {data: liveIssue}
                            },
                            createComment: async args => {
                                created.push(args);
                                const entry = comment('github-actions[bot]', '2026-11-28T15:54:25Z', args.body, {type: 'Bot'});
                                comments.push(entry);
                                return {data: entry}
                            },
                            get         : async () => ({data: liveIssue}),
                            listComments: Symbol('listComments'),
                            listEvents  : Symbol('listEvents'),
                            listForRepo : Symbol('listForRepo')
                        },
                        repos : {getCollaboratorPermissionLevel: async () => ({data: {permission}})},
                        search: {
                            issuesAndPullRequests: async ({q}) => q.startsWith('org:')
                                ? {data: {incomplete_results: false, total_count: 1}}
                                : {data: {items: []}}
                        }
                    }
                };

                await runStep(
                    github,
                    {eventName, payload, repo: {owner: 'neomjs', repo: 'neo'}},
                    {info: () => {}, warning: () => {}}
                );

                return {assigned, comments, created, liveIssue}
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                // The initial offer starts the triage conversation.
                const openedRes = await runWorkflowScenario({
                    eventName: 'issues',
                    issueSeed: issue22623,
                    payload  : {action: 'opened', issue: issue22623}
                });
                expect(openedRes.assigned).toEqual([]);
                expect(openedRes.liveIssue.assignees).toEqual([]);
                expect(openedRes.created).toHaveLength(1);
                expect(openedRes.created[0].body).toContain('Please wait for a maintainer');

                // Hidden-collaborator write permission on `issues` (`opened`) is skipped without assignment
                const hiddenTeamOpened = await runWorkflowScenario({
                    eventName : 'issues',
                    issueSeed : issue22623,
                    payload   : {action: 'opened', issue: issue22623},
                    permission: 'write'
                });
                expect(hiddenTeamOpened.assigned).toEqual([]);
                expect(hiddenTeamOpened.created).toEqual([]);

                const prRes = await runWorkflowScenario({
                    eventName  : 'pull_request_target',
                    issueSeed  : issue22623,
                    openPrNodes: [{author: {login: 'TruTruMaster'}, merged: false, number: 22624, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}],
                    payload    : {action: 'opened', pull_request: pr22624}
                });
                expect(prRes.assigned).toEqual([]);
                expect(prRes.created).toEqual([]);

                const nonClaimComment = comment('TruTruMaster', '2026-11-28T15:55:00Z', 'Adding reproduction screenshot.', {association: 'CONTRIBUTOR', id: 238554143});
                const nonClaimRes     = await runWorkflowScenario({
                    commentsSeed: [nonClaimComment],
                    eventName   : 'issue_comment',
                    issueSeed   : {...issue22623, body: 'Plain bug.'},
                    payload     : {action: 'created', comment: nonClaimComment, issue: {number: 22623, state: 'open'}}
                });
                expect(nonClaimRes.assigned).toEqual([]);
                expect(nonClaimRes.created).toEqual([]);

                const ownClaimComment = comment('TruTruMaster', '2026-11-28T15:56:00Z', "I'd like to fix this myself.", {association: 'CONTRIBUTOR', id: 238554143});
                const commentRes      = await runWorkflowScenario({
                    commentsSeed: [ownClaimComment],
                    eventName   : 'issue_comment',
                    issueSeed   : {...issue22623, body: 'Plain bug.'},
                    payload     : {action: 'created', comment: ownClaimComment, issue: {number: 22623, state: 'open'}}
                });
                expect(commentRes.assigned).toEqual([]);
                expect(commentRes.created).toHaveLength(1);
                expect(commentRes.created[0].body).toContain('Please wait for a maintainer');

                const repeatedRes = await runWorkflowScenario({
                    commentsSeed: [...openedRes.comments, ownClaimComment],
                    eventName   : 'issue_comment',
                    issueSeed   : issue22623,
                    payload     : {action: 'created', comment: ownClaimComment, issue: {number: 22623, state: 'open'}}
                });
                expect(repeatedRes.assigned).toEqual([]);
                expect(repeatedRes.created).toEqual([]);
            } finally {
                if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prevWorkspace
            }
        });

        test('workflow 422 fallback resolves standing across issue_comment, issues.opened, and pull_request_target with zero-API floor on double failure', async () => {
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace = process.env.GITHUB_WORKSPACE,
                error422      = Object.assign(new Error('Validation Failed: The listed users cannot be searched.'), {status: 422}),
                error500      = Object.assign(new Error('Internal Server Error'), {status: 500});

            const mergedItems = count => Array.from({length: count}, (_, i) => ({
                number      : 22000 + i,
                pull_request: {merged_at: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00Z`}
            }));

            const runHarness = async ({
                commentsSeed = [],
                eventName,
                heldIssues = [],
                issueSeed,
                listForOrgImpl = async () => [{name: 'neo', private: false}],
                listForRepoStandingImpl = async () => [],
                payload,
                searchAuthorImpl
            }) => {
                const
                    liveIssue         = {...issueSeed, assignees: [...(issueSeed.assignees || [])]},
                    assigned          = [],
                    created           = [],
                    warnings          = [],
                    orgSearchQueries  = [],
                    listForOrgCalls   = [],
                    standingRepoCalls = [];

                const github = {
                    graphql : async query => {
                        if (typeof query === 'string' && query.includes('ContributorThroughputIssues')) {
                            const repoObj = {};
                            for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                                const num    = Number(m[2]);
                                const isHeld = heldIssues.some(h => h.number === num);
                                repoObj[m[1]] = {
                                    assignees                     : {nodes: isHeld ? [{login: 'Beehtrix'}] : [], pageInfo: {hasNextPage: false}},
                                    closedByPullRequestsReferences: {
                                        nodes   : isHeld
                                            ? [{author: {login: 'Beehtrix'}, createdAt: '2026-11-20T00:00:00Z', merged: false, number: 20700, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]
                                            : [],
                                        pageInfo: {hasNextPage: false}
                                    },
                                    comments     : {nodes: [], pageInfo: {hasPreviousPage: false}},
                                    labels       : {nodes: [{name: 'good first issue'}], pageInfo: {hasNextPage: false}},
                                    number       : num,
                                    state        : 'OPEN',
                                    timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}}
                                }
                            }
                            return {repository: repoObj}
                        }
                        return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                    },
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listComments) return [...commentsSeed];
                        if (fn === github.rest.issues.listEvents)   return [];
                        if (fn === github.rest.repos.listForOrg) {
                            listForOrgCalls.push(args);
                            return listForOrgImpl(args)
                        }
                        if (fn === github.rest.issues.listForRepo) {
                            if (args.assignee) return heldIssues;
                            if (args.mentioned) return [];
                            if (args.state === 'all' || args.state === 'open') return [];
                            standingRepoCalls.push(args);
                            return listForRepoStandingImpl(args)
                        }
                        throw new Error('unexpected paginate call')
                    },
                    rest: {
                        issues: {
                            addAssignees: async args => {
                                assigned.push(args);
                                liveIssue.assignees = args.assignees.map(login => ({id: 9001, login}));
                                return {data: liveIssue}
                            },
                            createComment: async args => { created.push(args); return {data: {}} },
                            get          : async () => ({data: liveIssue}),
                            listComments : Symbol('listComments'),
                            listEvents   : Symbol('listEvents'),
                            listForRepo  : Symbol('listForRepo')
                        },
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
                                throw Object.assign(new Error(`Unexpected path: ${file}`), {status: 404})
                            },
                            listForOrg                    : Symbol('listForOrg')
                        },
                        search: {
                            issuesAndPullRequests: async ({q}) => {
                                if (q.startsWith('org:')) {
                                    orgSearchQueries.push(q);
                                    return searchAuthorImpl(q)
                                }
                                return {data: {incomplete_results: false, items: [], total_count: 0}}
                            }
                        }
                    }
                };

                await runStep(
                    github,
                    {eventName, payload, repo: {owner: 'neomjs', repo: 'neo'}},
                    {info: () => {}, warning: msg => warnings.push(msg)}
                );

                return {assigned, created, listForOrgCalls, orgSearchQueries, standingRepoCalls, warnings}
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                // 1a. issue_comment.created: Search 422 -> repo-scan returns 1 merged PR -> welcome back
                const claimOne   = comment('Beehtrix', '2026-11-29T10:00:00Z', '/claim', {association: 'NONE', id: 9001});
                const commentOne = await runHarness({
                    commentsSeed           : [claimOne],
                    eventName              : 'issue_comment',
                    issueSeed              : gfiIssue({number: 19143, state: 'open'}),
                    listForRepoStandingImpl: async () => mergedItems(1),
                    payload                : {action: 'created', comment: claimOne, issue: {number: 19143, state: 'open'}},
                    searchAuthorImpl       : async () => { throw error422 }
                });
                expect(commentOne.assigned).toHaveLength(1);
                expect(commentOne.created[0].body).toContain('welcome back');
                expect(commentOne.warnings).toEqual([]);

                // 1b. issue_comment.created: Search 422 -> repo-scan returns 5 merged PRs -> claimLimit = 2 admits 2nd claim
                const heldOne     = [{labels: [{name: 'good first issue'}], number: 20717}];
                const commentFive = await runHarness({
                    commentsSeed           : [claimOne],
                    eventName              : 'issue_comment',
                    heldIssues             : heldOne,
                    issueSeed              : gfiIssue({number: 19143, state: 'open'}),
                    listForRepoStandingImpl: async () => mergedItems(5),
                    payload                : {action: 'created', comment: claimOne, issue: {number: 19143, state: 'open'}},
                    searchAuthorImpl       : async () => { throw error422 }
                });
                expect(commentFive.assigned).toEqual([{assignees: ['Beehtrix'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(commentFive.created[0].body).toContain('Assigned to you');
                expect(commentFive.created[0].body).toContain('welcome back');
                expect(commentFive.warnings).toEqual([]);

                // 2. issues.opened: Search 422 -> repo-scan returns 1 merged PR -> welcome back (even when association is NONE)
                const openedIssue = {
                    assignees         : [],
                    author_association: 'NONE',
                    body              : "Bug details.\n\nI'd like to fix this myself.",
                    created_at        : '2026-11-29T10:00:00Z',
                    labels            : [],
                    number            : 22995,
                    state             : 'open',
                    user              : {id: 9001, login: 'Beehtrix', type: 'User'}
                };
                const openedOne = await runHarness({
                    eventName              : 'issues',
                    issueSeed              : openedIssue,
                    listForRepoStandingImpl: async () => mergedItems(1),
                    payload                : {action: 'opened', issue: openedIssue},
                    searchAuthorImpl       : async () => { throw error422 }
                });
                expect(openedOne.assigned).toEqual([]);
                expect(openedOne.created[0].body).toContain('welcome back');
                expect(openedOne.warnings).toEqual([]);

                // 3. pull_request_target (readClaimLimit): Search 422 -> repo-scan returns 5 merged PRs -> assigns 2nd curated target
                const prPayload = {
                    action      : 'opened',
                    pull_request: {
                        author_association: 'CONTRIBUTOR',
                        body              : 'Resolves #19143',
                        created_at        : '2026-11-29T10:05:00Z',
                        number            : 22996,
                        state             : 'open',
                        user              : {id: 9001, login: 'Beehtrix', type: 'User'}
                    }
                };
                const prFive = await runHarness({
                    eventName              : 'pull_request_target',
                    heldIssues             : heldOne,
                    issueSeed              : gfiIssue({number: 19143, state: 'open'}),
                    listForRepoStandingImpl: async () => mergedItems(5),
                    payload                : prPayload,
                    searchAuthorImpl       : async () => { throw error422 }
                });
                expect(prFive.assigned).toEqual([{assignees: ['Beehtrix'], issue_number: 19143, owner: 'neomjs', repo: 'neo'}]);
                expect(prFive.warnings).toEqual([]);

                // 4. Double failure (Search 422 + repo-scan failure, and non-422 Search 500):
                //    author_association === 'CONTRIBUTOR' keeps welcomeBack = true and claimLimit = 1; NONE keeps welcome!
                for (const failureArm of [
                    {listForOrgImpl: async () => { throw new Error('org scan failed') }, searchAuthorImpl: async () => { throw error422 }},
                    {searchAuthorImpl: async () => { throw error500 }}
                ]) {
                    for (const [association, expectedGreeting, unexpectedGreeting] of [
                        ['CONTRIBUTOR', 'welcome back', 'welcome!'],
                        ['NONE', 'welcome!', 'welcome back']
                    ]) {
                        const failOpened = await runHarness({
                            eventName: 'issues',
                            issueSeed: {...openedIssue, author_association: association},
                            payload  : {action: 'opened', issue: {...openedIssue, author_association: association}},
                            ...failureArm
                        });
                        expect(failOpened.created[0].body).toContain(expectedGreeting);
                        expect(failOpened.created[0].body).not.toContain(unexpectedGreeting);
                        expect(failOpened.warnings).toHaveLength(1);

                        const assocClaim        = comment('Beehtrix', '2026-11-29T10:00:00Z', '/claim', {association, id: 9001});
                        const failCommentUnheld = await runHarness({
                            commentsSeed: [assocClaim],
                            eventName   : 'issue_comment',
                            issueSeed   : gfiIssue({number: 19143, state: 'open'}),
                            payload     : {action: 'created', comment: assocClaim, issue: {number: 19143, state: 'open'}},
                            ...failureArm
                        });
                        expect(failCommentUnheld.created[0].body).toContain(expectedGreeting);
                        expect(failCommentUnheld.created[0].body).not.toContain(unexpectedGreeting);
                        expect(failCommentUnheld.warnings).toHaveLength(1);

                        const failCommentCapped = await runHarness({
                            commentsSeed: [assocClaim],
                            eventName   : 'issue_comment',
                            heldIssues  : heldOne,
                            issueSeed   : gfiIssue({number: 19143, state: 'open'}),
                            payload     : {action: 'created', comment: assocClaim, issue: {number: 19143, state: 'open'}},
                            ...failureArm
                        });
                        expect(failCommentCapped.assigned).toEqual([]);
                        expect(failCommentCapped.created[0].body).toContain('You already hold #20717');
                        expect(failCommentCapped.warnings).toHaveLength(1)
                    }
                }

                // 5. Ordinary searchable user performs 0 listForOrg / standing listForRepo calls (no 422 repo-scan fallback)
                for (const [eventName, payload, issueSeed] of [
                    ['issue_comment', {action: 'created', comment: claimOne, issue: {number: 19143, state: 'open'}}, gfiIssue({number: 19143, state: 'open'})],
                    ['issues', {action: 'opened', issue: openedIssue}, openedIssue],
                    ['pull_request_target', prPayload, gfiIssue({number: 19143, state: 'open'})]
                ]) {
                    const happy = await runHarness({
                        commentsSeed    : eventName === 'issue_comment' ? [claimOne] : [],
                        eventName,
                        issueSeed,
                        payload,
                        searchAuthorImpl: async q => ({
                            data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? 2 : 0}
                        })
                    });
                    expect(happy.orgSearchQueries[0]).toBe('org:neomjs is:public is:pr is:merged author:Beehtrix');
                    expect(happy.listForOrgCalls).toEqual([]);
                    expect(happy.standingRepoCalls).toEqual([]);
                    expect(happy.warnings).toEqual([])
                }
            } finally {
                if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prevWorkspace
            }
        });
    });

    test.describe('scheduled expired-claim release (#23626 / #24978)', () => {
        const
            CLAIM_AT          = '2026-12-27T19:16:37Z',
            ASSIGN_AT         = '2026-12-27T19:16:49Z',
            EXPIRED_AT        = daysAfter(CLAIM_AT, CLAIM_WINDOW_DAYS + 1),
            EXACT_BOUNDARY_AT = new Date(Date.parse(CLAIM_AT) + CLAIM_WINDOW_HOURS * 60 * 60 * 1000).toISOString(),
            PAST_BOUNDARY_AT  = new Date(Date.parse(CLAIM_AT) + CLAIM_WINDOW_HOURS * 60 * 60 * 1000 + 1).toISOString(),
            assignedEv        = (login, createdAt = ASSIGN_AT) => ({assignee: {login}, created_at: createdAt, event: 'assigned'}),
            unassignedEv      = (login, createdAt) => ({assignee: {login}, created_at: createdAt, event: 'unassigned'}),
            openGfiIssue      = (overrides = {}) => gfiIssue({state: 'open', ...overrides});

        test('expiryMarker and claimRecords validate exact wire shape and bot provenance', () => {
            const valid = expiryMarker({assignedAt: ASSIGN_AT, issue: 22251, login: 'dharamdan01', repo: 'neomjs/neo'});
            expect(valid).toBe(
                '<!-- neo-claim:v1 {"kind":"expiry","repo":"neomjs/neo","issue":22251,"login":"dharamdan01","assignedAt":"2026-12-27T19:16:49Z"} -->'
            );

            const
                botComment = comment('github-actions[bot]', EXPIRED_AT,
                    `Released.\n\n${valid}\n<!-- neo-claim:v2 {"kind":"expiry"} -->\n<!-- neo-claim:v1 {"kind":"expiry","repo":"neomjs/neo","issue":22251,"login":"dharamdan01","assignedAt":"not-a-date"} -->`,
                    {type: 'Bot'}),
                copied     = comment('dharamdan01', EXPIRED_AT, valid),
                otherBot   = comment('other-app[bot]', EXPIRED_AT, valid, {type: 'Bot'});

            expect(claimRecords([botComment, copied, otherBot])).toEqual([{
                assignedAt: ASSIGN_AT,
                commentId : botComment.id,
                issue     : 22251,
                kind      : 'expiry',
                login     : 'dharamdan01',
                repo      : 'neomjs/neo'
            }]);

            expect(() => expiryMarker({assignedAt: ASSIGN_AT, issue: 22251, login: 'a', repo: 'noslash'})).toThrow();
            expect(() => expiryMarker({assignedAt: ASSIGN_AT, issue: 0, login: 'a', repo: 'neomjs/neo'})).toThrow();
            expect(() => expiryMarker({assignedAt: ASSIGN_AT, issue: 1, login: '', repo: 'neomjs/neo'})).toThrow();
            expect(() => expiryMarker({assignedAt: 'bad-ts', issue: 1, login: 'a', repo: 'neomjs/neo'})).toThrow()
        });

        test('AC-1: releases confirmed >24h outside claims on open curated issues, preserves grandfathered 3d promises, and enforces exact boundary and controls', () => {
            const
                claim      = comment('dharamdan01', CLAIM_AT, 'I would like to contribute to this project. Could you assign this issue to me?'),
                baseIssue  = openGfiIssue({assignees: [{login: 'dharamdan01', type: 'User'}], number: 22251}),
                baseParams = {
                    comments        : [claim],
                    events          : [assignedEv('dharamdan01', ASSIGN_AT)],
                    issue           : baseIssue,
                    openPullRequests: [],
                    permissions     : {dharamdan01: 'none'},
                    repoUrl         : REPO_URL
                };

            // Exact 24h boundary from claim comment stays active; 24h + 1ms expires (late assignment adds zero extra time)
            expect(decideScheduledExpiry({...baseParams, now: EXACT_BOUNDARY_AT})).toEqual({
                releases: [],
                skipped : [{assignee: 'dharamdan01', reason: 'active-claim'}]
            });

            const expired = decideScheduledExpiry({...baseParams, now: PAST_BOUNDARY_AT});
            expect(expired.skipped).toEqual([]);
            expect(expired.releases).toHaveLength(1);
            expect(expired.releases[0]).toMatchObject({
                assignedAt    : ASSIGN_AT,
                assignee      : 'dharamdan01',
                lastActivityAt: new Date(Date.parse(CLAIM_AT)).toISOString(),
                marker        : expiryMarker({assignedAt: ASSIGN_AT, issue: 22251, login: 'dharamdan01', repo: 'neomjs/neo'})
            });
            expect(expired.releases[0].body).toContain("Released @dharamdan01's claim after 24 hours");
            expect(expired.releases[0].body).toContain('anyone (including @dharamdan01) can comment `/claim` to take it');
            expect(expired.releases[0].body).toContain(expired.releases[0].marker);

            // Plain comment chatter does NOT renew a post-activation 24h claim
            const chatter = comment('dharamdan01', new Date(Date.parse(CLAIM_AT) + 20 * 60 * 60 * 1000).toISOString(), 'Still working through the CLI tests.');
            expect(decideScheduledExpiry({
                ...baseParams,
                comments: [claim, chatter],
                now     : PAST_BOUNDARY_AT
            }).releases).toHaveLength(1);

            // Grandfathered pre-activation claim keeps its 3-day window and comment renewal
            const
                legacyClaimAt  = '2026-11-26T19:16:37Z',
                legacyAssignAt = '2026-11-26T19:16:49Z',
                legacyClaim    = comment('dharamdan01', legacyClaimAt, '/claim'),
                legacyRenewal  = comment('dharamdan01', daysAfter(legacyAssignAt, 2), 'Still working through the CLI tests.');
            expect(decideScheduledExpiry({
                ...baseParams,
                comments: [legacyClaim, legacyRenewal],
                events  : [assignedEv('dharamdan01', legacyAssignAt)],
                now     : daysAfter(legacyAssignAt, 4)
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'dharamdan01', reason: 'active-claim'}]
            });
            expect(decideScheduledExpiry({
                ...baseParams,
                comments: [legacyClaim],
                events  : [assignedEv('dharamdan01', legacyAssignAt)],
                now     : daysAfter(legacyAssignAt, 4)
            }).releases[0].body).toContain("Released @dharamdan01's claim after 3 days");

            // Reassignment after unassignment starts a new cycle (even without a newer comment)
            const reassignedAt = daysAfter(CLAIM_AT, 2);
            expect(decideScheduledExpiry({
                ...baseParams,
                events: [assignedEv('dharamdan01', ASSIGN_AT), unassignedEv('dharamdan01', daysAfter(CLAIM_AT, 1)), assignedEv('dharamdan01', reassignedAt)],
                now   : new Date(Date.parse(reassignedAt) + 12 * 60 * 60 * 1000).toISOString()
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'dharamdan01', reason: 'active-claim'}]
            });

            // Timely substantive ready-for-review PR into neomjs/neo preserves the hold; fork-targeted PR does not
            expect(decideScheduledExpiry({
                ...baseParams,
                now             : EXPIRED_AT,
                openPullRequests: [{
                    additions   : 30,
                    author      : 'dharamdan01',
                    body        : 'Resolves #22251',
                    changedFiles: 2,
                    createdAt   : new Date(Date.parse(CLAIM_AT) + 2 * 60 * 60 * 1000).toISOString(),
                    deletions   : 5,
                    isDraft     : false,
                    number      : 22500,
                    repository  : 'neomjs/neo'
                }]
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'dharamdan01', reason: 'open-pr-hold'}]
            });

            const forkOnly = decideScheduledExpiry({
                ...baseParams,
                now             : EXPIRED_AT,
                openPullRequests: [{author: 'dharamdan01', number: 9, repository: 'dharamdan01/neo'}]
            });
            expect(forkOnly.releases).toHaveLength(1);
            expect(forkOnly.releases[0].body).toContain('This issue is free again');

            // Withdrawn-but-still-assigned claimant (e.g. failed unassign) is released immediately with truthful notice
            for (const withdrawText of ['/unclaim', 'Please unassign me.']) {
                const
                    day8Withdraw = comment('dharamdan01', daysAfter(ASSIGN_AT, 8), withdrawText),
                    tenDaysLater = daysAfter(ASSIGN_AT, 10),
                    releasedOld  = decideScheduledExpiry({
                        ...baseParams,
                        comments: [claim, day8Withdraw],
                        now     : tenDaysLater
                    });
                expect(releasedOld.skipped, withdrawText).toEqual([]);
                expect(releasedOld.releases, withdrawText).toHaveLength(1);
                expect(releasedOld.releases[0].withdrawn, withdrawText).toBe(true);
                expect(releasedOld.releases[0].lastActivityAt, withdrawText).toBe(new Date(Date.parse(ASSIGN_AT)).toISOString());
                expect(releasedOld.releases[0].body, withdrawText).toContain("Released @dharamdan01's claim after their withdrawal.");

                // Immediate release on withdrawal (<24h) also uses the truthful withdrawal notice
                const
                    earlyWithdraw = comment('dharamdan01', new Date(Date.parse(ASSIGN_AT) + 2 * 60 * 60 * 1000).toISOString(), withdrawText),
                    releasedEarly = decideScheduledExpiry({
                        ...baseParams,
                        comments: [claim, earlyWithdraw],
                        now     : new Date(Date.parse(ASSIGN_AT) + 4 * 60 * 60 * 1000).toISOString()
                    });
                expect(releasedEarly.releases, withdrawText).toHaveLength(1);
                expect(releasedEarly.releases[0].withdrawn, withdrawText).toBe(true);
                expect(releasedEarly.releases[0].body, withdrawText).toContain("Released @dharamdan01's claim after their withdrawal.");
                expect(releasedEarly.releases[0].body, withdrawText).not.toContain('after 24 hours');

                // Reassignment after withdrawal restores an active claim until the new 24h window elapses
                const reassignedAfterWithdraw = new Date(Date.parse(ASSIGN_AT) + 6 * 60 * 60 * 1000).toISOString();
                expect(decideScheduledExpiry({
                    ...baseParams,
                    comments: [claim, earlyWithdraw],
                    events  : [assignedEv('dharamdan01', ASSIGN_AT), assignedEv('dharamdan01', reassignedAfterWithdraw)],
                    now     : new Date(Date.parse(reassignedAfterWithdraw) + 12 * 60 * 60 * 1000).toISOString()
                }), withdrawText).toEqual({
                    releases: [],
                    skipped : [{assignee: 'dharamdan01', reason: 'active-claim'}]
                });
            }

            // Team assignments (by collaborator permission or comment association), bots, and non-curated / closed issues are preserved
            for (const perm of ['write', 'maintain', 'admin']) {
                expect(decideScheduledExpiry({
                    ...baseParams,
                    now        : EXPIRED_AT,
                    permissions: {dharamdan01: perm}
                })).toEqual({
                    releases: [],
                    skipped : [{assignee: 'dharamdan01', reason: 'team-permission'}]
                })
            }

            expect(decideScheduledExpiry({
                ...baseParams,
                comments: [comment('dharamdan01', CLAIM_AT, '/claim', {association: 'MEMBER'})],
                now     : EXPIRED_AT
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'dharamdan01', reason: 'not-outside-claim'}]
            });

            expect(decideScheduledExpiry({
                ...baseParams,
                issue: openGfiIssue({assignees: [{login: 'dependabot[bot]', type: 'Bot'}], number: 22251}),
                now  : EXPIRED_AT
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'dependabot[bot]', reason: 'bot-assignee'}]
            });

            expect(decideScheduledExpiry({
                ...baseParams,
                issue: {...baseIssue, labels: [{name: 'enhancement'}]},
                now  : EXPIRED_AT
            })).toEqual({
                releases: [],
                skipped : [{assignee: null, reason: 'not-curated'}]
            });

            expect(decideScheduledExpiry({
                ...baseParams,
                issue: {...baseIssue, state: 'closed'},
                now  : EXPIRED_AT
            })).toEqual({
                releases: [],
                skipped : [{assignee: null, reason: 'not-open-issue'}]
            })
        });

        test('AC-1/AC-2: mixed-assignee and other-open-PR issues release only the expired assignee without disturbing other holders', () => {
            const
                staleClaim  = comment('stale-dev', CLAIM_AT, '/claim'),
                activeClaim = comment('active-dev', daysAfter(ASSIGN_AT, 2), '/claim'),
                mixedIssue  = openGfiIssue({
                    assignees: [
                        {login: 'stale-dev',  type: 'User'},
                        {login: 'active-dev', type: 'User'},
                        {login: 'team-dev',   type: 'User'}
                    ],
                    number: 22252
                }),
                result = decideScheduledExpiry({
                    comments        : [staleClaim, activeClaim],
                    events          : [assignedEv('stale-dev', ASSIGN_AT), assignedEv('active-dev', daysAfter(ASSIGN_AT, 2)), assignedEv('team-dev', ASSIGN_AT)],
                    issue           : mixedIssue,
                    now             : EXPIRED_AT,
                    openPullRequests: [{author: 'pr-dev', number: 22600, repository: 'neomjs/neo'}],
                    permissions     : new Map([['stale-dev', 'read'], ['active-dev', 'triage'], ['team-dev', 'write']]),
                    repoUrl         : REPO_URL
                });

            expect(result.releases.map(r => r.assignee)).toEqual(['stale-dev']);
            expect(result.skipped).toEqual([
                {assignee: 'active-dev', reason: 'active-claim'},
                {assignee: 'team-dev',   reason: 'team-permission'}
            ]);
            expect(result.releases[0].body).toContain('Other active work still holds this issue');
            expect(result.releases[0].body).toContain('[active-dev](https://github.com/active-dev)');
            expect(result.releases[0].body).toContain('[team-dev](https://github.com/team-dev)');
            expect(result.releases[0].body).toContain('#22600 is open for it');
            expect(result.releases[0].body).not.toContain('@active-dev');
            expect(result.releases[0].body).not.toContain('@team-dev')
        });

        test('AC-2: incomplete comments, assignment history, permissions, or linked PRs fail closed with zero removals, and notices deduplicate per assignment', () => {
            const
                claim     = comment('dharamdan01', CLAIM_AT, '/claim'),
                issue     = openGfiIssue({assignees: [{login: 'dharamdan01', type: 'User'}], number: 22251}),
                validBase = {
                    comments        : [claim],
                    events          : [assignedEv('dharamdan01', ASSIGN_AT)],
                    issue,
                    now             : EXPIRED_AT,
                    openPullRequests: [],
                    permissions     : {dharamdan01: 'none'},
                    repoUrl         : REPO_URL
                };

            expect(decideScheduledExpiry({...validBase, comments: null}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, comments: [{...claim, created_at: 'invalid'}]}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, events: []}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, events: [assignedEv('dharamdan01', ASSIGN_AT), unassignedEv('dharamdan01', daysAfter(ASSIGN_AT, 1))]}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, permissions: {}}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, permissions: {dharamdan01: 'unknown'}}).releases).toEqual([]);
            expect(decideScheduledExpiry({...validBase, openPullRequests: [{author: 'x', number: 1, repository: 'bad'}]}).releases).toEqual([]);

            // Existing bot expiry notice for the same assignedAt suppresses a duplicate notice; a later re-claim + re-expiry gets a fresh notice
            const
                firstExpiry   = decideScheduledExpiry(validBase),
                expiryComment = comment('github-actions[bot]', EXPIRED_AT, firstExpiry.releases[0].body, {type: 'Bot'}),
                recheckSame   = decideScheduledExpiry({...validBase, comments: [claim, expiryComment]});

            expect(recheckSame.releases).toHaveLength(1);
            expect(recheckSame.releases[0].body).toBeNull();

            // Re-claiming after scheduled expiry + unassigned event works cleanly for both the original and another claimant
            const
                unassignedAt    = EXPIRED_AT,
                reclaimAt       = daysAfter(unassignedAt, 1),
                origBotReply    = comment('github-actions[bot]', ASSIGN_AT, `Assigned to you\n${replyMarker('dharamdan01')}`, {type: 'Bot'}),
                reclaimComment  = comment('dharamdan01', reclaimAt, '/claim'),
                reclaimDecision = decideClaim({
                    comment : reclaimComment,
                    comments: [claim, origBotReply, expiryComment, reclaimComment],
                    events  : [assignedEv('dharamdan01', ASSIGN_AT), unassignedEv('dharamdan01', unassignedAt)],
                    issue   : gfiIssue({assignees: [], number: 22251}),
                    repoUrl : REPO_URL
                });

            expect(reclaimDecision?.assign).toBe(true);
            expect(reclaimDecision?.assignedBody).toContain('Assigned to you');

            const secondAssignAt = new Date(Date.parse(reclaimAt) + 5000).toISOString();
            const secondExpiry   = decideScheduledExpiry({
                comments        : [claim, origBotReply, expiryComment, reclaimComment],
                events          : [assignedEv('dharamdan01', ASSIGN_AT), unassignedEv('dharamdan01', unassignedAt), assignedEv('dharamdan01', secondAssignAt)],
                issue,
                now             : daysAfter(secondAssignAt, CLAIM_WINDOW_DAYS + 1),
                openPullRequests: [],
                permissions     : {dharamdan01: 'none'},
                repoUrl         : REPO_URL
            });
            expect(secondExpiry.releases).toHaveLength(1);
            expect(secondExpiry.releases[0].body).toContain(expiryMarker({assignedAt: secondAssignAt, issue: 22251, login: 'dharamdan01', repo: 'neomjs/neo'}))
        });

        test('AC-1/AC-2/AC-3: scheduled workflow script re-reads before write, verifies removal, converges on repeat runs, and writes step summary', async () => {
            const
                workflowPath  = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
                raw           = fs.readFileSync(workflowPath, 'utf8'),
                scriptBlock   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
                runStep       = new AsyncFunction('github', 'context', 'core', scriptBlock),
                prevWorkspace = process.env.GITHUB_WORKSPACE,
                staleAt       = daysAfter(CLAIM_24H_SINCE, -1),
                staleAssignAt = new Date(Date.parse(staleAt) + 10_000).toISOString(),
                freshAt       = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

            const runScheduledHarness = async ({
                commentsMap      = new Map(),
                createCommentFn  = null,
                eventsMap        = new Map(),
                graphqlHandler   = async () => ({repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}),
                issuesMap        = new Map(),
                permissionFn     = async () => 'none',
                removeFn         = null,
                repo             = {owner: 'neomjs', repo: 'neo'}
            } = {}) => {
                const
                    created    = [],
                    errors     = [],
                    failed     = [],
                    unassigned = [],
                    warnings   = [],
                    summaries  = [];

                const github = {
                    graphql : async (_query, vars) => graphqlHandler(vars),
                    paginate: async (fn, args) => {
                        if (fn === github.rest.issues.listForRepo) {
                            return [...issuesMap.values()].filter(item =>
                                item.state === 'open' && (item.labels || []).some(l => (l.name || l) === args.labels)
                            )
                        }
                        if (fn === github.rest.issues.listComments) return [...(commentsMap.get(args.issue_number) || [])];
                        if (fn === github.rest.issues.listEvents)   return [...(eventsMap.get(args.issue_number) || [])];
                        throw new Error('unexpected paginate call')
                    },
                    rest: {
                        issues: {
                            createComment  : async args => {
                                if (createCommentFn) {
                                    const res = await createCommentFn(args);
                                    created.push(args);
                                    return res
                                }
                                created.push(args);
                                const entry = comment('github-actions[bot]', new Date().toISOString(), args.body, {type: 'Bot'});
                                commentsMap.set(args.issue_number, [...(commentsMap.get(args.issue_number) || []), entry]);
                                return {data: entry}
                            },
                            get            : async ({issue_number}) => ({data: {...issuesMap.get(issue_number), assignees: [...(issuesMap.get(issue_number)?.assignees || [])]}}),
                            listComments   : Symbol('listComments'),
                            listEvents     : Symbol('listEvents'),
                            listForRepo    : Symbol('listForRepo'),
                            removeAssignees: async args => {
                                unassigned.push(args);
                                if (removeFn) return removeFn(args);
                                const target = issuesMap.get(args.issue_number);
                                target.assignees = (target.assignees || []).filter(a => !args.assignees.map(x => x.toLowerCase()).includes(a.login.toLowerCase()));
                                eventsMap.set(args.issue_number, [...(eventsMap.get(args.issue_number) || []), unassignedEv(args.assignees[0], new Date().toISOString())]);
                                return {data: {...target, assignees: [...target.assignees]}}
                            }
                        },
                        repos: {
                            getCollaboratorPermissionLevel: async ({username}) => ({data: {permission: await permissionFn(username)}})
                        }
                    }
                };

                const summaryBuilder = {
                    rawText: '',
                    addRaw(text) { this.rawText += text; return this },
                    async write() { summaries.push(this.rawText) }
                };

                await runStep(
                    github,
                    {eventName: 'schedule', payload: {}, repo},
                    {
                        error    : msg => errors.push(msg),
                        info     : () => {},
                        setFailed: msg => failed.push(msg),
                        summary  : summaryBuilder,
                        warning  : msg => warnings.push(msg)
                    }
                );

                return {created, errors, failed, summaries, unassigned, warnings}
            };

            process.env.GITHUB_WORKSPACE = process.cwd();
            try {
                // 1. Sibling repo guard performs zero reads/writes
                const siblingRun = await runScheduledHarness({
                    issuesMap: new Map([[22251, openGfiIssue({assignees: [{login: 'stale-dev', type: 'User'}], number: 22251})]]),
                    repo     : {owner: 'neomjs', repo: 'neo-agent-brain'}
                });
                expect(siblingRun.unassigned).toEqual([]);
                expect(siblingRun.created).toEqual([]);
                expect(siblingRun.summaries).toEqual([]);

                // 2. End-to-end scheduled run: releases expired issue, preserves active + team + open-PR + incomplete-read issues, writes summary, converges on repeat run
                const
                    issuesMap = new Map([
                        [22251, openGfiIssue({assignees: [{login: 'stale-dev', type: 'User'}], number: 22251})],
                        [22252, openGfiIssue({assignees: [{login: 'active-dev', type: 'User'}], number: 22252})],
                        [22253, openGfiIssue({assignees: [{login: 'pr-dev', type: 'User'}], number: 22253})],
                        [22254, openGfiIssue({assignees: [{login: 'stale-mixed', type: 'User'}, {login: 'team-dev', type: 'User'}], number: 22254})],
                        [22255, openGfiIssue({assignees: [{login: 'broken-read', type: 'User'}], number: 22255})]
                    ]),
                    commentsMap = new Map([
                        [22251, [comment('stale-dev', staleAt, '/claim')]],
                        [22252, [comment('active-dev', freshAt, '/claim')]],
                        [22253, [comment('pr-dev', staleAt, '/claim')]],
                        [22254, [comment('stale-mixed', staleAt, '/claim')]],
                        [22255, [comment('broken-read', staleAt, '/claim')]]
                    ]),
                    eventsMap = new Map([
                        [22251, [assignedEv('stale-dev', staleAssignAt)]],
                        [22252, [assignedEv('active-dev', freshAt)]],
                        [22253, [assignedEv('pr-dev', staleAssignAt)]],
                        [22254, [assignedEv('stale-mixed', staleAssignAt), assignedEv('team-dev', staleAssignAt)]],
                        [22255, [assignedEv('broken-read', staleAssignAt)]]
                    ]),
                    sweepConfig = {
                        commentsMap,
                        eventsMap,
                        issuesMap,
                        permissionFn  : async login => login === 'team-dev' ? 'write' : 'read',
                        graphqlHandler: async ({number}) => {
                            if (number === 22255) throw new Error('GraphQL outage for #22255');
                            if (number === 22253) {
                                return {
                                    repository: {
                                        issue: {
                                            blockedBy                     : NO_BLOCKERS,
                                            closedByPullRequestsReferences: {
                                                nodes   : [{author: {login: 'pr-dev'}, number: 22999, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}],
                                                pageInfo: {hasNextPage: false}
                                            }
                                        }
                                    }
                                }
                            }
                            return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                        }
                    };

                const run1 = await runScheduledHarness(sweepConfig);
                expect(run1.unassigned).toEqual([
                    {assignees: ['stale-dev'],   issue_number: 22251, owner: 'neomjs', repo: 'neo'},
                    {assignees: ['stale-mixed'], issue_number: 22254, owner: 'neomjs', repo: 'neo'}
                ]);
                expect(run1.created.map(c => c.issue_number)).toEqual([22251, 22254]);
                expect(run1.created[0].body).toContain('This issue is free again');
                expect(run1.created[1].body).toContain('it is still assigned to [team-dev](https://github.com/team-dev)');
                expect(issuesMap.get(22254).assignees.map(a => a.login)).toEqual(['team-dev']);
                expect(run1.warnings).toHaveLength(1);
                expect(run1.warnings[0]).toMatch(/#22255/);
                expect(run1.summaries).toHaveLength(1);
                expect(run1.summaries[0]).toContain('## Scheduled Claim Expiry Sweep');
                expect(run1.summaries[0]).toContain('| #22251 | `stale-dev` |');
                expect(run1.summaries[0]).toContain('| #22254 | `stale-mixed` |');
                expect(run1.summaries[0]).toContain('| #22252 | `active-dev` | `active-claim` |');
                expect(run1.summaries[0]).toContain('| #22253 | `pr-dev` | `open-pr-hold` |');
                expect(run1.summaries[0]).toContain('| #22255 | — | `incomplete-read` |');

                // Repeat run converges with ZERO writes
                const run2 = await runScheduledHarness(sweepConfig);
                expect(run2.unassigned).toEqual([]);
                expect(run2.created).toEqual([]);

                // 3. Only the earlier promise lets a progress comment renew an expired claim on the second read.
                for (const raceKind of ['legacy-comment', 'current-comment', 'reassigned', 'open-pr', 'team-perm', 'closed', 'incomplete-read']) {
                    const
                        claimAt      = raceKind === 'current-comment' ? CLAIM_24H_SINCE : staleAt,
                        assignedAt   = new Date(Date.parse(claimAt) + 10_000).toISOString(),
                        raceIssues   = new Map([[22260, openGfiIssue({assignees: [{login: 'racer', type: 'User'}], number: 22260})]]),
                        raceComments = new Map([[22260, [comment('racer', claimAt, '/claim')]]]),
                        raceEvents   = new Map([[22260, [assignedEv('racer', assignedAt)]]]);
                    let
                        reads     = 0,
                        permReads = 0;

                    const raceRun = await runScheduledHarness({
                        commentsMap   : raceComments,
                        eventsMap     : raceEvents,
                        issuesMap     : raceIssues,
                        permissionFn  : async () => (raceKind === 'team-perm' && ++permReads > 1) ? 'write' : 'none',
                        graphqlHandler: async () => {
                            reads++;
                            if (reads === 1) {
                                if (raceKind.endsWith('-comment')) {
                                    raceComments.set(22260, [...raceComments.get(22260), comment('racer', new Date().toISOString(), 'Pushing tests now')])
                                }
                                if (raceKind === 'reassigned') raceEvents.set(22260, [...raceEvents.get(22260), assignedEv('racer', new Date().toISOString())]);
                                if (raceKind === 'closed')     raceIssues.set(22260, openGfiIssue({assignees: [{login: 'racer', type: 'User'}], number: 22260, state: 'closed'}));
                                return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}}}}}
                            }
                            if (raceKind === 'incomplete-read') throw new Error('second read timeout');
                            const nodes = raceKind === 'open-pr'
                                ? [{author: {login: 'racer'}, number: 23000, repository: {nameWithOwner: 'neomjs/neo'}, state: 'OPEN'}]
                                : [];
                            return {repository: {issue: {blockedBy: NO_BLOCKERS, closedByPullRequestsReferences: {nodes, pageInfo: {hasNextPage: false}}}}}
                        }
                    });

                    expect(reads, raceKind).toBe(2);
                    if (raceKind === 'current-comment') {
                        expect(raceRun.unassigned).toEqual([{assignees: ['racer'], issue_number: 22260, owner: 'neomjs', repo: 'neo'}]);
                        expect(raceRun.created).toHaveLength(1);
                        expect(raceRun.created[0].body).toContain(`after ${CLAIM_WINDOW_HOURS} hours`);
                        continue
                    }
                    expect(raceRun.unassigned, raceKind).toEqual([]);
                    expect(raceRun.created, raceKind).toEqual([])
                }

                // 4. Unverified removal posts ZERO notice and logs warning
                const unverifiedRun = await runScheduledHarness({
                    commentsMap: new Map([[22261, [comment('sticky-dev', staleAt, '/claim')]]]),
                    eventsMap  : new Map([[22261, [assignedEv('sticky-dev', staleAssignAt)]]]),
                    issuesMap  : new Map([[22261, openGfiIssue({assignees: [{login: 'sticky-dev', type: 'User'}], number: 22261})]]),
                    removeFn   : async () => ({data: {assignees: [{login: 'sticky-dev', type: 'User'}]}})
                });
                expect(unverifiedRun.unassigned).toHaveLength(1);
                expect(unverifiedRun.created).toEqual([]);
                expect(unverifiedRun.warnings[0]).toMatch(/did not remove sticky-dev/);
                expect(unverifiedRun.summaries[0]).toContain('`removal-unverified`');

                // 5. Partial multi-release failure truthfully reflects remaining assignee in the verified release's notice
                const partialIssues = new Map([[22262, openGfiIssue({
                    assignees: [{login: 'stale-a', type: 'User'}, {login: 'stale-b', type: 'User'}],
                    number   : 22262
                })]]);
                const partialRun = await runScheduledHarness({
                    commentsMap: new Map([[22262, [comment('stale-a', staleAt, '/claim'), comment('stale-b', staleAt, '/claim')]]]),
                    eventsMap  : new Map([[22262, [assignedEv('stale-a', staleAssignAt), assignedEv('stale-b', staleAssignAt)]]]),
                    issuesMap  : partialIssues,
                    removeFn   : async ({assignees}) => {
                        if (assignees[0] === 'stale-b') throw new Error('GitHub 502 on stale-b');
                        return {data: {assignees: [{login: 'stale-b', type: 'User'}]}}
                    }
                });
                expect(partialRun.created).toHaveLength(1);
                expect(partialRun.created[0].body).toContain("Released @stale-a's claim");
                expect(partialRun.created[0].body).toContain('it is still assigned to [stale-b](https://github.com/stale-b)');
                expect(partialRun.summaries[0]).toContain('`remove-failed`');
                expect(partialRun.failed).toEqual([]);

                // 6. Notice failure after a verified removal lists the release as failed in the summary (never incomplete-read),
                // continues releasing later candidates, and marks the run red so a maintainer can notify the contributor
                const
                    noticeFailIssues = new Map([
                        [22263, openGfiIssue({assignees: [{login: 'alice', type: 'User'}], number: 22263})],
                        [22264, openGfiIssue({assignees: [{login: 'bob',   type: 'User'}], number: 22264})]
                    ]),
                    noticeFailRun = await runScheduledHarness({
                        commentsMap: new Map([
                            [22263, [comment('alice', staleAt, '/claim')]],
                            [22264, [comment('bob',   staleAt, '/claim')]]
                        ]),
                        createCommentFn: async args => {
                            if (args.issue_number === 22263) throw new Error('secondary rate limit');
                            return {data: comment('github-actions[bot]', new Date().toISOString(), args.body, {type: 'Bot'})}
                        },
                        eventsMap: new Map([
                            [22263, [assignedEv('alice', staleAssignAt)]],
                            [22264, [assignedEv('bob',   staleAssignAt)]]
                        ]),
                        issuesMap: noticeFailIssues
                    });
                expect(noticeFailRun.unassigned).toEqual([
                    {assignees: ['alice'], issue_number: 22263, owner: 'neomjs', repo: 'neo'},
                    {assignees: ['bob'],   issue_number: 22264, owner: 'neomjs', repo: 'neo'}
                ]);
                expect(noticeFailRun.created.map(c => c.issue_number)).toEqual([22264]);
                expect(noticeFailRun.errors).toHaveLength(1);
                expect(noticeFailRun.errors[0]).toMatch(/#22263.*secondary rate limit/);
                expect(noticeFailRun.failed).toHaveLength(1);
                expect(noticeFailRun.failed[0]).toMatch(/#22263 \(@alice\): secondary rate limit/);
                expect(noticeFailRun.summaries).toHaveLength(1);
                expect(noticeFailRun.summaries[0]).toContain('- **Released:** 2');
                expect(noticeFailRun.summaries[0]).toContain('- **Failed notices:** 1');
                expect(noticeFailRun.summaries[0]).toContain('- **Skipped:** 0');
                expect(noticeFailRun.summaries[0]).toMatch(/\| #22263 \| `alice` \| `[^`]+` \| failed \|/);
                expect(noticeFailRun.summaries[0]).toMatch(/\| #22264 \| `bob` \| `[^`]+` \| posted \|/);
                expect(noticeFailRun.summaries[0]).not.toContain('incomplete-read');
                expect(noticeFailRun.summaries[0]).not.toContain('### Skipped');

                // 7. renderScheduledExpirySummary standalone smoke check
                expect(renderScheduledExpirySummary({now: EXPIRED_AT, released: [], skipped: []})).toContain('- **Released:** 0');
                expect(renderScheduledExpirySummary({
                    now     : EXPIRED_AT,
                    released: [{assignee: 'alice', issue: 22263, lastActivityAt: ASSIGN_AT, noticePosted: false, noticeStatus: 'failed'}],
                    skipped : []
                })).toContain('- **Failed notices:** 1')
            } finally {
                if (prevWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
                else process.env.GITHUB_WORKSPACE = prevWorkspace
            }
        })
    })
});
