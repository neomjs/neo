import {test, expect} from '@playwright/test';

import {decideClaimHint, waitsOn}                          from '../../../../../buildScripts/util/claimGuidance.mjs';
import {decideClaim, replyMarker}                          from '../../../../../buildScripts/util/claimResponse.mjs';
import {isRefusalBotComment, renderClaimThroughputRefusal} from '../../../../../buildScripts/util/contributorPolicy.mjs';
import {decideOpeningPullRequest}                          from '../../../../../buildScripts/util/heldPullRequest.mjs';

const
    REPO     = 'neomjs/neo',
    REPO_URL = `https://github.com/${REPO}`,
    WAITING  = '#19150',
    newcomer = {id: 77001, login: 'newcomer', type: 'User'},
    time     = minutes => new Date(Date.parse('2027-01-02T12:00:00Z') + minutes * 60 * 1000).toISOString(),
    said     = (minutes, body, user = newcomer) => ({author_association: 'NONE', body, created_at: time(minutes), id: 9000 + minutes, user}),
    answered = (minutes, body) => said(minutes, body, {id: 1, login: 'github-actions[bot]', type: 'Bot'}),
    ticket   = (label = 'help wanted', assignees = []) => ({assignees, labels: [{name: label}], number: 19143, state: 'open'}),
    claim    = ({comments, ...options}) => decideClaim({
        candidates: [19200], comment: comments.at(-1), comments, issue: ticket(), repoUrl: REPO_URL, throughput: {allowed: true, quietRefusals: true}, ...options
    });

test.describe('a ticket that waits on another one (#25618)', () => {
    test('what is open gets named, except in a private repository, and only a closed blocker is out of the way', () => {
        const
            PREREQUISITE = 'an upstream prerequisite',
            blocker      = (number, {isPrivate = false, nameWithOwner = REPO, state = 'OPEN'} = {}) => ({number, repository: {isPrivate, nameWithOwner}, state}),
            closed       = blocker(19150, {state: 'CLOSED'}),
            edges        = (nodes, rest) => ({nodes, pageInfo: {hasNextPage: false}, totalCount: nodes.length, ...rest});

        for (const [blockedBy, expected] of [
            [edges([]), null],
            [edges([closed]), null],
            [edges([blocker(19150)]), '#19150'],
            [edges([blocker(19150), closed, blocker(19152)]), '#19150 and #19152'],
            [edges([blocker(156, {nameWithOwner: 'neomjs/create-app'})]), 'neomjs/create-app#156'],
            [edges([blocker(7, {isPrivate: true, nameWithOwner: 'neomjs/not-public'})]), PREREQUISITE],
            [edges([null]), PREREQUISITE],
            [edges([blocker(19150), null]), `#19150 and ${PREREQUISITE}`],
            [edges([blocker(19150, {state: 'SOMETHING_NEW'})]), PREREQUISITE],
            [edges([closed], {pageInfo: {hasNextPage: true}}), PREREQUISITE],
            [edges([closed], {totalCount: 2}), PREREQUISITE]
        ]) expect(waitsOn(blockedBy, REPO), JSON.stringify(blockedBy)).toBe(expected)
    });

    test('a claim is refused by name, costs nothing, stays quiet when repeated, and succeeds once nothing blocks it', () => {
        const first   = said(0, '/claim'),
              refusal = claim({comments: [first], waiting: WAITING}),
              told    = answered(1, refusal.body),
              again   = said(2, '/claim');

        expect(refusal.assign).toBe(false);
        expect(refusal.body).toContain(`This ticket waits on ${WAITING}, so nobody can take it yet`);
        expect(refusal.body).toContain('- #19200');
        expect(isRefusalBotComment(told, 'newcomer')).toBe(false);

        expect(claim({comment: first, comments: [first, told], waiting: WAITING})).toBeNull();
        expect(claim({comments: [first, told, again], waiting: WAITING})).toMatchObject({assign: false, reactOnly: true});
        expect(claim({comments: [first, told, again]}).assign).toBe(true);

        // Who was told to wait holds no place in a queue
        expect(claim({comments: [first, told, said(2, '/claim', {id: 77002, login: 'somebody-else', type: 'User'})]}).assign).toBe(true)
    });

    test('the same answer is given once, and another reason gets its own', () => {
        const first  = said(0, '/claim'),
              again  = said(2, '/claim'),
              full   = {allowed: false, atCeiling: true, quietRefusals: true, refusalBody: 'Three tickets are open.'},
              told   = answered(1, claim({comments: [first], waiting: WAITING}).body),
              capped = answered(1, renderClaimThroughputRefusal({claimant: 'newcomer', commentId: first.id, repoUrl: REPO_URL, stockAtCap: true}));

        expect(claim({comments: [first, told, again], throughput: full})).toEqual({assign: false, body: full.refusalBody});
        expect(claim({comments: [first, capped, again], throughput: full})).toMatchObject({reactOnly: true});
        expect(claim({comments: [first, capped, again], waiting: WAITING}).body).toContain(`waits on ${WAITING}`);

        // Who has no place left still hears of the blocker, but is offered no other ticket
        for (const noPlace of [{throughput: full}, {heldByClaimant: [19100]}]) {
            const {body} = claim({comments: [first], waiting: WAITING, ...noPlace});
            expect(body).toContain(`waits on ${WAITING}`);
            expect(body).not.toContain('#19200')
        }
    });

    test('who cannot have the ticket anyway hears that, and not that it waits', () => {
        const ask      = options => claim({comments: [said(0, '/claim')], waiting: WAITING, ...options}).body,
              reserved = {allowed: true, goodFirstIssueBlocked: true, goodFirstIssueRefusalBody: 'For newcomers.', quietRefusals: true};

        expect(ask({issue: ticket('help wanted', [{id: 5, login: 'holder'}])})).toContain('This one is taken');
        expect(ask({issue: ticket('good first issue'), throughput: reserved})).toBe('For newcomers.');
        expect(ask({throughput: {allowed: false, paused: true, refusalBody: 'Paused.'}})).toBe('Paused.')
    });

    test('a claim that was accepted before anybody linked the blocker stays accepted', () => {
        const comments = [said(0, '/claim'), answered(1, `Assigned to you.\n\n${replyMarker('newcomer')}`), said(2, '/claim')];

        expect(claim({comments, issue: ticket('help wanted', [newcomer]), waiting: WAITING})).toBeNull()
    });

    test('a comment there is told once that it waits, and invited to claim once it is free', () => {
        const comments = [said(0, 'Which browsers does this need to support?')],
              hint     = waiting => decideClaimHint({
                  comment: comments[0], comments, events: [], issue: ticket(), now: time(3), openPullRequests: [], repoUrl: REPO_URL, waiting
              }),
              told     = hint(WAITING);

        expect(told).toContain(`this issue waits on ${WAITING}, so nobody can take it yet`);
        expect(told).not.toContain('/claim`');

        comments.push(answered(1, told));
        expect(hint(WAITING)).toBeNull();

        const free = hint(null);
        expect(free).toContain('comment `/claim`');
        comments.push(answered(2, free));
        expect(hint(null)).toBeNull()
    });

    test('a pull request opened for it names the blocker, and the newcomers\' rule where that one applies', () => {
        const decide = ({label, waiting = WAITING, ...throughput}) => decideOpeningPullRequest({
            at          : time(0), prThroughput: {policyEffective: true, ...throughput}, repo: REPO, repoUrl: REPO_URL,
            pullRequest : {body: 'Resolves #19143', created_at: time(0), number: 19300, user: newcomer},
            stateByIssue: new Map([[19143, {comments: [], events: [], issue: ticket(label), openPullRequests: [], waiting}]])
        });

        expect(decide({}).reason).toBe('blocked-target');
        expect(decide({}).body).toContain(`#19143 waits on ${WAITING}`);
        expect(decide({overLimit: true}).reason).toBe('blocked-target');
        expect(decide({goodFirstIssueBlocked: true, label: 'good first issue'}).reason).toBe('good-first-issue');
        expect(decide({overLimit: true, waiting: null}).reason).toBe('over-limit');
        expect(decide({waiting: null}).reason).toBe('no-accepted-claim')
    })
});
