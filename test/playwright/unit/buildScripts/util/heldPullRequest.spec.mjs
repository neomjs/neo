import fs                              from 'node:fs';
import {test, expect}                  from '@playwright/test';
import * as yaml                       from 'js-yaml';
import {decideScheduledExpiry}         from '../../../../../buildScripts/util/claimExpiry.mjs';
import {waitsOn}                       from '../../../../../buildScripts/util/claimGuidance.mjs';
import {claimReceiptMarker, holders}   from '../../../../../buildScripts/util/claimResponse.mjs';
import {evaluateContributorThroughput} from '../../../../../buildScripts/util/contributorThroughput.mjs';
import {
    HELD_WAIT_MAINTAINER_MARKER, hasAcceptedIssueClaim, parsePrAdmission, prAdmissionMarker,
    renderPrThroughputNotice
} from '../../../../../buildScripts/util/contributorPolicy.mjs';
import {
    decideHeldExpiry, decideHeldReturn, decideOpeningPullRequest, expireHeldPullRequests,
    returnHeldPullRequest
} from '../../../../../buildScripts/util/heldPullRequest.mjs';

const
    workflow = yaml.load(fs.readFileSync('.github/workflows/claim-responder.yml', 'utf8')),
    repo     = 'neomjs/neo',
    author   = {id: 77001, login: 'reader', type: 'User'},
    bot      = {login: 'github-actions[bot]', type: 'Bot'},
    target   = {actorId: author.id, pr: 25900, repo},
    hour     = 3600000,
    start    = Date.parse('2027-01-02T00:00:00Z'),
    time     = h => new Date(start + h * hour).toISOString(),
    row      = (id, h, body, user = author) => ({body, created_at: time(h), id, user}),
    receipt  = (outcome, id, h, handledCommandId = null) =>
        row(id, h, prAdmissionMarker({...target, handledCommandId, outcome}), bot),
    hold     = receipt('held', 8000000001, 0),
    command  = row(8000000002, 25, '/claim'),
    question = row(8000000003, 25, 'Which browser should I use?');

test('an author command reaches the responder on an open or bot-closed PR', () => {
    const gate = workflow.jobs.respond.if;
    expect(gate).toContain('github.event.comment.user.id == github.event.issue.user.id');
    expect(gate).toMatch(/\s+github\.event\.issue\.pull_request\s+&&/);
});

test('one late admission takes one place at acceptance, even after another push', () => {
    const
        admission = receipt('admitted', 8000000004, 25, command.id),
        parsed    = parsePrAdmission([question, hold, admission, command], target),
        pr        = {
            admission: parsed.outcome, admittedAt: admission.created_at, body: 'Resolves #25901',
            createdAt: time(0), id: 21, number: target.pr, repository: repo, state: 'OPEN'
        },
        history   = {at: time(26), openPrs: [pr], recentPrs: [pr, {...pr, updatedAt: time(26)}], repository: repo};

    expect(parsed.handledCommandId).toBe(command.id);
    expect(parsed.handledCommandId).not.toBe(question.id);
    expect(parsed.admissionId).toBe(admission.id);
    expect(evaluateContributorThroughput(history)).toMatchObject({orgCount: 1, outstandingCount: 1});
    expect(evaluateContributorThroughput({...history, at: time(49)})).toMatchObject({orgCount: 0, outstandingCount: 1});

    // An earlier accepted issue keeps its own clock, even if a later PR decision is present.
    const claim = {effectiveAt: time(-1), hasOpenedPr: true, issueNumber: 25901, repository: repo};
    expect(evaluateContributorThroughput({...history, recentClaims: [claim]})).toMatchObject({orgCount: 0, outstandingCount: 1});
});

const
    scope  = {owner: 'neomjs', repo: 'neo'},
    policy = {
        schemaVersion          : 1, since: '2027-01-01T00:00:00Z', maxTicketsPerDay: 3, maxOpenTickets: 3,
        maxReleasedPushesPerDay: 3, heldPrAutoCloseDays: 7, maxRefusalsPerDay: 2, goodFirstIssueMaxMerges: 5,
        offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'], protectedFiles: ['.github/**']
    },
    policyState = {complete: true, paused: [], regulars: [], policy},
    heldPr = () => ({
        author_association: 'NONE', body: 'Resolves #25901', created_at: time(-1), head: {sha: 'a'.repeat(40)},
        merged_at         : null, number: target.pr, requested_reviewers: [], requested_teams: [], state: 'open',
        updated_at        : time(0), user: author
    }),
    issue = () => ({assignees: [], labels: [{name: 'good first issue'}], number: 25901, state: 'open'}),
    expiry = overrides => decideHeldExpiry({
        at: time(168), checks: [], comments: [hold], policyState, pr: heldPr(), repo, reviews: [], runs: [], statuses: [], ...overrides
    });

test('silence starts at the hold, respects policy days and restarts on author activity', () => {
    expect(expiry({at: time(168 - 1 / hour)}).action).toBe('wait');
    expect(expiry({}).action).toBe('close');
    expect(expiry({policyState: {...policyState, policy: {...policy, heldPrAutoCloseDays: 8}}}).action).toBe('wait');
    expect(expiry({comments: [hold, command]}).action).toBe('wait');
    expect(expiry({comments: [hold, command], at: time(193)}).action).toBe('wait');
    const answer = row(8000000008, 25, `Try again later.\n\n<!-- neo-held-reply:${hold.id}:${command.id} -->`, bot);
    expect(expiry({comments: [hold, command, answer], at: time(193)}).action).toBe('close');
    expect(expiry({pr: {...heldPr(), updated_at: time(167)}}).action).toBe('wait');
});

test('the project owns the wait after an answer, a question or admission, including a waiting run', () => {
    const reviews = [{author_association: 'MEMBER', state: 'CHANGES_REQUESTED', submitted_at: time(2)}];
    for (const state of [
        {comments: [hold, row(5, 5, 'Pushed the regression test.')], reviews},
        {comments: [hold, question, command]},
        {comments: [hold, receipt('admitted', 9, 2, 8)]},
        {pr: {...heldPr(), requested_reviewers: [{login: 'maintainer'}]}},
        {checks: [{status: 'queued'}]},
        {statuses: [{state: 'pending'}]},
        {statuses: undefined},
        {comments: [hold, {...row(9, 2, 'I will check this.', {id: 44, login: 'steward'}), author_association: 'MEMBER'}]},
        {checks: [{status: 'completed', conclusion: 'action_required'}]},
        {comments: [hold, row(8000000008, 1, 'Is this the right issue?')]},
        {checks: undefined}, {runs: undefined}, {reviews: undefined}, {comments: []},
        {policyState: {...policyState, complete: false}},
        {pr: {...heldPr(), created_at: '2026-12-31T23:59:59Z'}}
    ]) expect(expiry({...state, at: time(500)}).action, JSON.stringify(state)).toBe('wait')
});

/**
 * @summary Builds a canonical `github-actions[bot]` accepted-claim comment on an issue for `user`.
 * @param {Number} issueNumber Target issue number
 * @param {Object} [options] Optional repo, timestamp offset, comment id, and user
 * @returns {Object} REST comment payload
 */
function acceptedClaimComment(issueNumber = 25901, {claimCommentId = 7000000001, h = -2, id = 7000000002, repoName = repo, user = author} = {}) {
    const marker = claimReceiptMarker({
        commentId  : claimCommentId,
        effectiveAt: time(h),
        issue      : issueNumber,
        login      : user.login,
        repo       : repoName
    });
    return row(id, h, `Thanks for claiming this, @${user.login}!\n\n<!-- claim-reply:${user.login.toLowerCase()} -->\n${marker}`, bot)
}

/**
 * @summary Replay the responder against independent REST and GraphQL histories. Writes affect only this fixture.
 * @param {Object} options Amount of other open work, prior claim state, and the time of this visit
 * @returns {Object} The observable PR, comments, outbox and workflow hosts
 */
function fixture({age = 25, claimed = true, claimHour = null, other = 0, repoName = repo} = {}) {
    const
        claimAt        = claimHour ?? (age - 2),
        comments       = [hold],
        events         = [],
        ticketComments = claimed ? [acceptedClaimComment(25901, {h: claimAt, repoName})] : [],
        // Real GitHub REST `assigned` events put the assignee in `actor` and who performed the assignment in `assigner`.
        ticketEvents   = claimed ? [{actor: author, assigner: bot, assignee: author, created_at: time(claimAt), event: 'assigned'}] : [],
        writes         = [],
        pr             = heldPr(),
        ticket         = issue(),
        links          = {blockedBy: {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0}},
        issueUrl       = `https://api.github.com/repos/${repoName}`,
        otherPrs       = Array.from({length: other}, (_, i) => ({
            body: '', created_at: time(-3), id: 110 + i, number: 210 + i, repository_url: issueUrl, state: 'open', draft: i === 0
        })),
        core = {info() {}, warning() {}, setOutput: (name, value) => writes.push([name, value])},
        snapshot = () => ({waiting: waitsOn(links.blockedBy, repoName), comments: structuredClone(ticketComments), events: structuredClone(ticketEvents), issue: structuredClone(ticket), openPullRequests: []}),
        page = nodes => ({nodes, pageInfo: {hasNextPage: false, hasPreviousPage: false}}),
        toGqlComment = c => ({
            author    : c.user?.type === 'Bot'
                ? {__typename: 'Bot', login: c.user.login.replace(/\[bot\]$/, '')}
                : {__typename: 'User', databaseId: c.user?.id ?? 0, login: c.user?.login ?? ''},
            body      : c.body,
            createdAt : c.created_at,
            databaseId: c.id
        }),
        github = {
            async graphql(query) {
                if (query.includes('closedByPullRequestsReferences(first: $first')) {
                    return {repository: {issue: {closedByPullRequestsReferences: page([]), ...links}}}
                }
                if (query.includes('query ContributorThroughputIssues')) {
                    const repository = {};
                    for (const [, key, n] of query.matchAll(/(i\d+): issue\(number: (\d+)/g)) {
                        const num = Number(n);
                        repository[key] = {
                            assignees                     : page(num === ticket.number ? ticket.assignees : []),
                            author                        : {__typename: 'User', databaseId: 55, login: 'owner'},
                            authorAssociation             : 'MEMBER',
                            closedByPullRequestsReferences: page([]),
                            comments                      : page(num === ticket.number ? ticketComments.map(toGqlComment) : []),
                            labels                        : page(num === ticket.number ? ticket.labels : []),
                            number                        : num,
                            state                         : String(ticket.state || 'OPEN').toUpperCase(),
                            timelineItems                 : page([])
                        }
                    }
                    return {repository}
                }
                const repository = {};
                for (const [, key, n] of query.matchAll(/(p\d+): pullRequest\(number: (\d+)/g)) {
                    repository[key] = {
                        number                 : Number(n), author: {login: author.login, databaseId: author.id, __typename: 'User'},
                        closingIssuesReferences: page([]), comments: page([]), reviews: page([])
                    }
                }
                return {repository}
            },
            async paginate(method, params) {
                const value = await method(params);
                return structuredClone(value)
            },
            rest: {
                actions: {listWorkflowRunsForRepo: async () => ({data: {total_count: 0, workflow_runs: []}})},
                checks : {listForRef: async () => []},
                search : {
                    issuesAndPullRequests: async ({q}) => {
                        const items = q.includes('is:pr') && !q.includes('is:merged') ? otherPrs : [];
                        return {data: {incomplete_results: false, items, total_count: items.length}}
                    }
                },
                repos: {
                    getCombinedStatusForRef: async ({ref}) => ({data: {sha: ref, statuses: [], total_count: 0}}),
                    getContent             : async ({path}) => ({data: {
                        content : Buffer.from(path.endsWith('/policy.json') ? JSON.stringify(policy) : '[]').toString('base64'),
                        encoding: 'base64'
                    }}),
                    getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}})
                },
                issues: {
                    get         : async () => ({data: structuredClone(ticket)}),
                    listComments: async ({issue_number}) => issue_number === target.pr ? comments : issue_number === ticket.number ? ticketComments : [],
                    listEvents  : async ({issue_number}) => issue_number === target.pr ? events : issue_number === ticket.number ? ticketEvents : [],
                    listForRepo : async () => [],
                    addAssignees: async ({assignees, issue_number}) => {
                        expect(issue_number).toBe(ticket.number);
                        expect(assignees).toEqual([author.login]);
                        writes.push(['assign', issue_number]);
                        ticket.assignees = [author];
                        return {data: structuredClone(ticket)}
                    },
                    removeAssignees: async ({assignees, issue_number}) => {
                        writes.push(['unassign', issue_number, ...assignees]);
                        if (issue_number === ticket.number) {
                            ticket.assignees = ticket.assignees.filter(a => !assignees.includes(a.login))
                        }
                        return {data: structuredClone(ticket)}
                    },
                    createComment: async ({body, issue_number}) => {
                        expect(issue_number).toBe(pr.number);
                        const posted = row(9000000000 + comments.length, age, body, bot);
                        writes.push(['reply', body]);
                        comments.push(posted);
                        return {data: posted}
                    },
                    updateComment: async ({body, comment_id}) => {
                        comments.find(c => c.id === comment_id).body = body;
                        writes.push(['update', body])
                    }
                },
                pulls: {
                    get        : async () => ({data: structuredClone(pr)}),
                    list       : async () => [pr],
                    listReviews: async () => [],
                    update     : async ({state}) => {
                        pr.state = state;
                        pr.closed_at = state === 'closed' ? time(age) : null;
                        events.push({actor: bot, event: state === 'closed' ? 'closed' : 'reopened', id: 600 + events.length, created_at: time(age)});
                        writes.push(['state', state]);
                        return {data: structuredClone(pr)}
                    }
                }
            }
        },
        service = trigger => ({
            at          : time(age), core, github, loadTargetState: async () => snapshot(),
            readStanding: async () => ({claimLimit: 1, mergedPrCount: 0}),
            context     : {repo: scope, eventName: 'issue_comment', payload: {action: 'created', comment: trigger, issue: {...pr, pull_request: {}}}}
        }),
        ask = (trigger = command) => {
            if (!comments.some(c => c.id === trigger.id)) comments.push(trigger);
            return returnHeldPullRequest(service(trigger))
        },
        sweep = () => expireHeldPullRequests({at: time(age), core, github, scope});

    if (claimed) ticket.assignees = [author];

    return {ask, comments, core, events, github, links, otherPrs, pr, service, sweep, ticket, ticketComments, ticketEvents, writes}
}

test('re-entry at 25 hours still needs space and an accepted issue claim, counts drafts, and admits one command once', async () => {
    const f = fixture({claimed: false, other: 3});
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes[0][1]).toContain('/claim');
    expect(f.writes[0][1]).not.toMatch(/T\d\d:/);
    await f.ask();
    expect(f.writes).toHaveLength(1);
    f.otherPrs.shift();
    // Freeing capacity alone without securing an accepted claim on the target issue still stays held with zero auto-assignment.
    const noClaimYet = row(command.id + 2, 25, '/claim');
    expect((await f.ask(noClaimYet)).action).toBe('reply');
    expect(f.writes.at(-1)[1]).toContain('#25901');
    expect(f.writes.some(([kind]) => kind === 'assign')).toBe(false);
    // Once the contributor secures an accepted `/claim` on the target issue, returning the same PR succeeds with zero replacement PR.
    f.ticket.assignees = [author];
    f.ticketComments.push(acceptedClaimComment(25901, {h: 24.5}));
    const next   = row(command.id + 4, 25, '/claim');
    const result = await f.ask(next);
    expect(result).toMatchObject({action: 'admit', head: f.pr.head.sha, number: f.pr.number});
    await f.ask(next);
    expect(f.writes.map(([kind]) => kind)).toEqual(['reply', 'update', 'reply']);
    expect(parsePrAdmission(f.comments, target)).toMatchObject({handledCommandId: next.id, admissionId: result.receipt});
});

test('only the author of a currently held PR can ask, and old work stays as promised', async () => {
    for (const change of ['other', 'before', 'edited', 'not-a-command', 'already-admitted', 'manual-close']) {
        const f = fixture();
        if (change === 'before') f.pr.created_at = '2026-12-31T23:59:59Z';
        if (change === 'already-admitted') f.comments.push(receipt('admitted', 66, 6, 33));
        if (change === 'manual-close') f.pr.state = 'closed';
        if (change === 'edited') f.comments.push({...command, body: 'never mind'});
        const input = change === 'other' ? {...command, user: {...author, id: 55}}
            : change === 'not-a-command' ? {...command, body: '> /claim'} : command;
        expect((await f.ask(input)).action).toBe('wait');
        expect(f.writes).toEqual([])
    }
});

test('only this bot closure can reopen and the current ticket owner wins', async () => {
    for (const path of ['free', 'occupied', 'manual', 'full']) {
        const f = fixture({age: 169, claimed: path === 'free', other: path === 'full' ? 3 : 0});
        expect(await f.sweep()).toEqual([target.pr]);
        expect(f.pr.state).toBe('closed');
        expect(f.writes[0][1]).toContain('/claim');
        if (path === 'occupied') f.ticket.assignees = [{login: 'new-owner', id: 78}];
        if (path === 'manual') f.events.push({id: 702, actor: author, event: 'closed', created_at: f.pr.closed_at});
        const result = await f.ask(row(9200000001, 169, '/claim'));
        expect(f.pr.state).toBe(path === 'free' ? 'open' : 'closed');
        if (path === 'occupied') expect(f.writes.at(-1)[1]).toContain('@new-owner');
        if (path === 'manual') expect(result.action).toBe('wait');
        if (path === 'free') expect(result.action).toBe('admit')
    }
});

/**
 * @summary Execute the workflow script with its own time and environment so the cutover also runs before January.
 * @param {Object} f The simulated repository
 * @param {Object} context The delivered event
 * @param {Number} age Hours since the hold
 * @param {Number} [attempt=1] GitHub workflow attempt, independent of event redelivery
 * @returns {Promise<void>}
 */
function runJob(f, context, age, attempt = 1) {
    const step = workflow.jobs.respond.steps.find(s => s.id === 'answer'),
          run  = new (Object.getPrototypeOf(async function() {}).constructor)('github', 'context', 'core', 'Date', 'process', step.with.script),
          env  = {GITHUB_RUN_ATTEMPT: String(attempt), GITHUB_WORKSPACE: process.cwd()};
    class Clock extends Date {
        constructor(...args) { super(...(args.length ? args : [time(age)])) }
        static now() { return start + age * hour }
    }

    return run(f.github, context, f.core, Clock, {env})
}

/**
 * @summary A real opening event has no earlier hold or command. Keep the event snapshot separate from
 * the live PR so a new push, a retarget and a repeated delivery can be distinguished.
 * @param {String} [name='neo'] Calling repository
 * @param {Number} [other=0] Existing open PRs by this author
 * @param {Object} [opts] Optional `{claimed}` flag (defaults to true so prior-claim handoff tests start claimed)
 * @returns {Object} Local state and a runner for the queued job
 */
function opening(name = 'neo', other = 0, {claimed = true, claimHour = -1} = {}) {
    const repoFull = 'neomjs/' + name,
          f        = fixture({age: 1, claimed, claimHour, other, repoName: repoFull}),
          repoRef  = {...scope, repo: name},
          github   = f.github;

    f.comments.length = 0;
    Object.assign(f.pr, {
        base      : {ref: name === 'create-app' ? 'main' : 'dev', repo: {full_name: repoFull}},
        created_at: time(0), draft: false, id: 311101
    });
    github.rest.issues.listForRepo = async q => q.assignee && f.ticket.assignees.some(a => a.id === author.id) ? [f.ticket] : [];
    const event = structuredClone(f.pr);
    return {
        ...f, event,
        read: () => parsePrAdmission(f.comments, {...target, repo: repoFull}),
        run : (attempt = 1, action = 'opened', extraPayload = {}) => runJob(f, {
            eventName: 'pull_request_target',
            payload  : {action, pull_request: event, ...extraPayload},
            repo     : repoRef
        }, 1, attempt)
    }
}

test('AC-1: valid prior accepted claim receives the CI handoff once across all five callers with zero auto-assignment', async () => {
    for (const repoName of ['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex', 'create-app']) {
        const f = opening(repoName, 0, {claimed: true});
        await f.run();
        await f.run();
        expect(f.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head']);
        expect(f.writes.slice(-2)).toEqual([['admitted_pr', f.pr.number], ['admitted_head', f.pr.head.sha]]);
        expect(f.read()).toMatchObject({outcome: 'admitted', handledCommandId: null, admissionId: f.comments[0].id});
        expect(f.comments[0].body).toContain('#25901')
    }
});

for (const entry of ['opening', 'return']) {
    test(`a later quiet refusal cannot displace the accepted claimant on ${entry}`, async () => {
        const f      = opening(),
              other  = {id: 77002, login: 'other', type: 'User'},
              rival  = {...target, actorId: other.id, pr: target.pr - 1},
              notice = prAdmissionMarker({...rival, outcome: 'held'});

        f.ticket.labels = [{name: 'help wanted'}];
        f.ticketComments.unshift(row(7000000001, -1, '/claim'));
        f.ticketComments.push(row(7000000003, -0.5, '/claim', other));
        f.links.closedByPullRequestsReferences = {
            nodes: [{
                author    : {__typename: 'User', databaseId: other.id, login: other.login},
                comments  : {nodes: [{author: {__typename: 'Bot', login: 'github-actions'}, body: notice, createdAt: time(-0.4), databaseId: 8000000000}]},
                createdAt : time(-0.6),
                merged    : false,
                number    : rival.pr,
                repository: {nameWithOwner: repo},
                state     : 'OPEN'
            }],
            pageInfo: {hasNextPage: false}
        };

        if (entry === 'opening') {
            await f.run()
        } else {
            const retry = row(command.id, 0.5, '/claim');
            f.comments.push(hold, retry);
            await runJob(f, f.service(retry).context, 1)
        }

        expect(f.read()).toMatchObject({outcome: 'admitted', handledCommandId: entry === 'opening' ? null : command.id});
        expect(f.writes.map(([kind]) => kind)).toEqual(['reply', 'admitted_pr', 'admitted_head']);
        expect(f.ticket.assignees).toEqual([author])
    })
}

test('only a current acceptance settles competing claims and PRs, and never another assignee', () => {
    const other    = {id: 77002, login: 'other', type: 'User'},
          request  = row(7000000001, 0, '/claim'),
          accepted = acceptedClaimComment(25901, {h: 0}),
          later    = row(7000000003, 2, '/claim', other),
          base     = {
              claimant: author.login, comment: row(11, 3, ''), comments: [request, accepted, later],
              issue   : issue(), repository: repo
          },
          pending  = [{kind: 'earlier-claim', login: other.login, id: other.id}],
          steward  = {id: 77003, login: 'steward', type: 'User'},
          extra    = {...row(12, 4, `/extend-claim @${author.login} until ${time(30)}`, steward), author_association: 'MEMBER'};

    expect(holders(base)).toEqual([]);
    expect(holders({...base, issue: {...base.issue, assignees: [other]}})).toEqual([{kind: 'assignee', login: other.login, id: other.id}]);
    expect(holders({...base, comments: [request, accepted], openPullRequests: [{number: 17, author: other.login, repository: repo}]})).toEqual([]);
    expect(holders({...base, claimant: ''})[0].login).toBe(author.login);
    expect(holders({...base, comments: [request, later]})).toEqual(pending);
    expect(holders({...base, comments: [request, accepted, later, row(13, 2.5, '/unclaim')]})).toEqual(pending);
    expect(holders({...base, events: [{event: 'unassigned', assignee: author, created_at: time(1)}]})).toEqual(pending);
    expect(holders({...base, events: [{event: 'reopened', created_at: time(1)}]})).toEqual(pending);
    expect(holders({...base, comments: [{...request, editsIncomplete: true}, accepted, later]})).toEqual(pending);
    expect(holders({...base, openPullRequests: [{number: 19, author: author.login, repository: repo, historyIncomplete: true}]})).toEqual(pending);
    expect(holders({...base, comments: [request, {...accepted, user: other}, later]})).toEqual(pending);
    expect(holders({...base, comment: command})).toEqual(pending);
    expect(holders({...base, comment: command, comments: [...base.comments, extra]})).toEqual([])
});

test('a first-in-line accepted claim without GitHub assignee still opens and returns cleanly', async () => {
    const f = opening('create-app', 0, {claimed: true});
    f.ticket.assignees = [];
    f.ticketEvents.length = 0;
    f.event.draft = f.pr.draft = true;
    await f.run();
    expect(f.ticket.assignees).toEqual([]);
    expect(f.read()?.outcome).toBe('admitted');
    expect(f.comments[0].body).toMatch(/ready for review/i);
    expect(f.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head']);

    for (const closed of [false, true]) {
        const g = fixture({age: 169, claimed: true});
        g.ticket.assignees = [];
        g.ticketEvents.length = 0;
        if (closed) await g.sweep();
        const request = row(9200000001, 169, '/claim');
        expect((await g.ask(request)).action).toBe('admit');
        expect(g.pr.state).toBe('open');
        expect(g.ticket.assignees).toEqual([]);
        expect(parsePrAdmission(g.comments, target)).toMatchObject({outcome: 'admitted', handledCommandId: request.id});
        expect((await g.ask(request)).action).toBe('wait')
    }
});

test('a competing owner or push during the live re-check stops a stale decision', async () => {
    for (const entry of ['opening', 'return']) {
        for (const change of ['owner', 'push']) {
            const f          = entry === 'opening' ? opening('neo', 0, {claimed: true}) : fixture({claimed: true}),
                  get        = f.github.rest.pulls.get,
                  targetRead = entry === 'opening' ? 1 : 3;
            let reads = 0;
            f.github.rest.pulls.get = async () => {
                if (++reads >= targetRead) {
                    if (change === 'owner') {
                        f.ticket.assignees = [{id: 55, login: 'other', type: 'User'}];
                        f.ticketComments.length = 0;
                        f.ticketEvents.length = 0
                    } else {
                        f.pr.head.sha = 'b'.repeat(40)
                    }
                }
                return get()
            };
            if (entry === 'opening') await f.run();
            else expect((await f.ask()).action).toBe('wait');
            expect(f.writes).toEqual([])
        }
    }
});

test('a paused author and an over-limit author never get an opening handoff', async () => {
    for (const paused of [true, false]) {
        const f = opening('neo', paused ? 0 : 3, {claimed: false});
        f.pr.created_at = f.event.created_at = time(0);
        const read  = f.github.rest.repos.getContent;
        const entry = {id: author.id, login: author.login, decidedBy: ['neo-opus-ada', 'neo-gemini-maryam'],
            reason: 'Temporary pause', since: policy.since};
        if (paused) f.github.rest.repos.getContent = async options => options.path.endsWith('paused.json')
            ? {data: {content: Buffer.from(JSON.stringify([entry])).toString('base64'), encoding: 'base64'}} : read(options);
        await f.run();
        expect(f.read()?.outcome, paused ? 'paused' : 'over limit').toBe('held');
        expect(f.writes.map(([k]) => k)).toEqual(['reply']);
        expect(f.comments[0].body).toMatch(/not accepted for CI, review, or merge/i);
        if (paused) expect(f.comments[0].body).toContain('paused')
    }
});

test('an interrupted opening handoff recovers the original head once the receipt exists', async () => {
    const f = opening('neo', 0, {claimed: true});
    f.core.setOutput = () => { throw new Error('interrupted handoff') };
    await expect(f.run()).rejects.toThrow('interrupted handoff');
    f.core.setOutput = (key, value) => f.writes.push([key, value]);
    await f.run(2);
    expect(f.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head']);
    f.pr.head.sha = 'b'.repeat(40);
    await f.run(3);
    f.pr.head.sha = f.event.head.sha;
    f.pr.body = 'Resolves #25902';
    await f.run(4);
    f.pr.body = f.event.body;
    f.ticketEvents.push({event: 'unassigned', assignee: author, created_at: time(2)});
    await f.run(5);
    expect(f.writes).toHaveLength(3)
});

test('a late opening cannot admit a ticket that changed hands during the first read', async () => {
    const f     = opening('neo', 0, {claimed: true}), get = f.github.rest.issues.get;
    let   reads = 0;
    f.github.rest.issues.get = async () => {
        if (++reads === 2) {
            f.ticket.assignees = [{id: 55, login: 'other', type: 'User'}];
            f.ticketComments.length = 0
        }
        return get()
    };
    await f.run();
    expect(f.writes).toEqual([]);
    expect(f.ticket.assignees[0].login).toBe('other')
});

test('a saved return command cannot hand off another ticket on an unchanged head', async () => {
    const f = fixture({claimed: true}), original = f.service(command);
    expect((await f.ask()).action).toBe('admit');
    f.pr.body = 'Resolves #25902';
    expect((await returnHeldPullRequest({...original, rerun: true})).action).toBe('wait');
    expect(f.writes).toHaveLength(1)
});

test('a stale opening cannot admit on behalf of another head, target, branch or author', async () => {
    for (const change of [{head: {sha: 'b'.repeat(40)}}, {body: 'Resolves #25902'}, {state: 'closed'},
        {base: {ref: 'main', repo: {full_name: 'neomjs/neo'}}}, {user: {...author, id: 55}}]) {
        const f = opening('neo', 0, {claimed: true});
        Object.assign(f.pr, change);
        await f.run();
        expect(f.writes, JSON.stringify(change)).toEqual([])
    }
});

test('no automatic admission for old, unverified, bare-assigned, held or self-reported work', async () => {
    for (const kind of ['before', 'missing', 'occupied', 'bare-assigned', 'unoffered', 'held']) {
        const f = opening('neo', 0, {claimed: false});
        if (kind === 'before') f.event.created_at = f.pr.created_at = '2026-12-31T23:59:59Z';
        if (kind === 'missing') f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
        if (kind === 'occupied') f.ticket.assignees = [{login: 'other', id: 8, type: 'User'}];
        if (kind === 'bare-assigned') f.ticket.assignees = [author];
        if (kind === 'unoffered') Object.assign(f.ticket, {labels: [], user: author});
        if (kind === 'held') f.comments.push(hold);
        await f.run();
        expect(f.read()?.outcome, kind).not.toBe('admitted');
        expect(f.writes.filter(([k]) => k.startsWith('admitted_')), kind).toEqual([]);
        if (kind === 'before') expect(f.writes).toEqual([['assign', f.ticket.number]]);
        if (kind === 'unoffered') expect(f.writes).toEqual([]);
        if (['missing', 'occupied', 'bare-assigned'].includes(kind)) expect(f.read()?.outcome, kind).toBe('held')
    }
});

test('the actual queued job handles two deliveries once and leaves the adjacent question alone', async () => {
    const
        f         = fixture({claimed: true}),
        {context} = f.service(command);

    f.comments.push(command, question);
    expect(workflow.jobs.respond.concurrency).toEqual({group: 'claim-responder', 'cancel-in-progress': false, queue: 'max'});
    let   queue   = Promise.resolve();
    const deliver = () => queue = queue.then(() => runJob(f, context, 25));
    await Promise.all([deliver(), deliver()]);

    expect(f.writes.map(([kind]) => kind)).toEqual(['reply', 'admitted_pr', 'admitted_head']);
    expect(f.writes.slice(-2)).toEqual([['admitted_pr', target.pr], ['admitted_head', f.pr.head.sha]]);
    expect(parsePrAdmission(f.comments, target)?.handledCommandId).toBe(command.id);
    expect(f.comments).toContainEqual(question)
});

test('the same unreleased fork runs allow expiry only while the author owes the next step', async () => {
    for (const repo of ['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex', 'create-app']) {
        for (const admitted of [false, true]) {
            const f       = fixture({age: 168}),
                  context = {eventName: 'schedule', payload: {}, repo: {...scope, repo}},
                  here    = {...target, repo: 'neomjs/' + repo};

            f.comments[0] = {...hold, body: prAdmissionMarker({...here, outcome: 'held'})};
            if (admitted) f.comments.push(row(8000000008, 2, prAdmissionMarker({...here, outcome: 'admitted'}), bot));
            f.github.rest.actions.listWorkflowRunsForRepo = async params => {
                expect(params).toMatchObject({repo, head_sha: f.pr.head.sha, event: 'pull_request'});
                const runs = Array.from({length: 6}, (_, i) => ({
                    id: 5100 + i, event: 'pull_request', head_sha: f.pr.head.sha, status: 'completed', conclusion: 'action_required'
                }));
                return {data: {total_count: runs.length, workflow_runs: runs}}
            };
            await runJob(f, context, 168);
            expect(f.writes.map(([kind]) => kind)).toEqual(admitted ? [] : ['reply', 'state']);
            expect(f.pr.state).toBe(admitted ? 'open' : 'closed')
        }
    }
});

test('queued or executed fork runs protect a held PR even alongside unreleased runs', () => {
    const pending = {event: 'pull_request', status: 'completed', conclusion: 'action_required'};
    for (const conclusion of ['success', 'failure', 'timed_out', 'startup_failure', null]) {
        expect(expiry({runs: [pending, {...pending, conclusion}]}).action).toBe('wait');
        expect(expiry({runs: [{...pending, conclusion}]}).action).toBe('wait')
    }
    for (const status of ['queued', 'in_progress']) {
        expect(expiry({runs: [{...pending, status, conclusion: null}]}).action).toBe('wait')
    }
    expect(expiry({runs: [{...pending, event: 'pull_request_review'}]}).action).toBe('wait');
    expect(expiry({runs: ['skipped', 'cancelled'].map(conclusion => ({...pending, conclusion}))}).action).toBe('close');
    expect(expiry({runs: [pending], checks: [{status: 'completed', conclusion: 'action_required'}]}).action).toBe('wait');
    expect(expiry({runs: [pending], statuses: [{state: 'pending'}]}).action).toBe('wait')
});

test('the local limit uses the published label list on other assigned issues', () => {
    const decide = name => decideHeldReturn({
        assigned   : [{number: 26000, labels: [{name}]}], at: time(25), claimLimit: 1, comments: [hold, command],
        policyState: {...policyState, policy: {...policy, offeredLabels: ['good first issue', 'help appreciated']}},
        pr         : heldPr(), repo,
        target     : {comments: [acceptedClaimComment(25901, {h: 24})], events: [], issue: {...issue(), assignees: [author]}, openPullRequests: []},
        throughput : {claimAllowed: true}, trigger: command
    });
    expect(decide('help wanted').action).toBe('admit');
    expect(decide('help appreciated').action).toBe('reply')
});

test('a ticket relabelled for newcomers while counting needs a fresh eligibility check', async () => {
    const f = fixture({claimed: false}), opts = f.service(command);
    f.comments.push(command);
    f.ticket.labels = [{name: 'help wanted'}];
    opts.readStanding = async () => {
        f.ticket.labels = [{name: 'good first issue'}];
        return {claimLimit: 2, mergedPrCount: 6}
    };
    expect((await returnHeldPullRequest(opts)).action).toBe('reply');
    expect(f.writes.map(([kind]) => kind)).toEqual(['reply'])
});

test('a ticket taken during the count and a head changed before write cannot be admitted', async () => {
    const f = fixture({claimed: true});
    f.comments.push(command);
    const opts = f.service(command);
    let   pass = 0;
    const load = opts.loadTargetState;
    opts.loadTargetState = async () => {
        if (++pass > 1) {
            f.ticket.assignees = [{login: 'new-owner', id: 11}];
            f.ticketComments.length = 0
        }
        return load()
    };
    expect((await returnHeldPullRequest(opts)).action).toBe('reply');
    expect(f.writes.map(([name]) => name)).toEqual(['reply']);
    expect(f.writes[0][1]).toContain('@new-owner');

    const g     = fixture({claimed: true}), get = g.github.rest.pulls.get;
    let   reads = 0;
    g.github.rest.pulls.get = async () => {
        if (++reads === 2) g.pr.head.sha = 'b'.repeat(40);
        return get()
    };
    expect((await g.ask()).action).toBe('wait');
    expect(g.writes).toEqual([])
});

test('rejects new work on incomplete history and does not invent an hour', async () => {
    const f = fixture({claimed: true});
    f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0][1]).toContain('maintainer');
    expect(f.writes[0][1]).not.toMatch(/T\d\d:/)
});

test('a daily limit with no open work has an exact next hour, unlike a full stock', async () => {
    const f = fixture({claimed: false, other: 3});
    for (const pr of f.otherPrs) Object.assign(pr, {created_at: time(2), state: 'closed'});
    const search = f.github.rest.search.issuesAndPullRequests;
    f.github.rest.search.issuesAndPullRequests = async options => options.q.includes('is:open')
        ? {data: {incomplete_results: false, items: [], total_count: 0}} : search(options);
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes[0][1]).toContain(time(26))
});

test('a failed admission reply can be retried cleanly without side-effect assignments', async () => {
    const f = fixture({claimed: true}), post = f.github.rest.issues.createComment;
    f.github.rest.issues.createComment = async () => { throw new Error('reply unavailable') };
    await expect(f.ask()).rejects.toThrow('reply unavailable');
    expect(expiry({at: time(500), comments: f.comments}).action).toBe('wait');
    f.github.rest.issues.createComment = post;
    expect((await f.ask()).action).toBe('admit');
    expect(f.writes.map(([kind]) => kind)).toEqual(['reply'])
});

test('a manual reopen of a held PR is not an admission', async () => {
    const f = fixture();
    await runJob(f, {eventName: 'pull_request_target', payload: {action: 'reopened', pull_request: f.pr}, repo: scope}, 25);
    expect(f.writes).toEqual([])
});

test('a reply during the final check prevents expiry on the same head', async () => {
    const f     = fixture({age: 169});
    const get   = f.github.rest.pulls.get;
    let   reads = 0;
    f.github.rest.pulls.get = async () => {
        if (++reads === 2) f.comments.push(question);
        return get()
    };
    expect(await f.sweep()).toEqual([]);
    expect(f.writes).toEqual([])
});

test('a rerun recovers only the original admission and head after an interrupted handoff', async () => {
    const f     = fixture({claimed: true});
    const first = await f.ask();
    const retry = () => returnHeldPullRequest({...f.service(command), rerun: true});
    expect(first.action).toBe('admit');
    expect(await retry()).toEqual(first);
    f.pr.head.sha = 'b'.repeat(40);
    expect((await retry()).action).toBe('wait');
    expect(f.writes.map(([kind]) => kind)).toEqual(['reply'])
});

test('missing return instructions or incomplete status evidence must not close a PR', async () => {
    const f = fixture({age: 169});
    f.github.rest.issues.createComment = async () => { throw new Error('reply unavailable') };
    await expect(f.sweep()).rejects.toThrow('reply unavailable');
    expect(f.pr.state).toBe('open');
    expect(f.writes).toEqual([]);

    const g = fixture({age: 169});
    g.github.rest.repos.getCombinedStatusForRef = async () => ({data: {sha: g.pr.head.sha, statuses: [], total_count: 1}});
    expect(await g.sweep()).toEqual([]);
    expect(g.writes).toEqual([])
});

test('an earlier accepted claim converts once at the daily ceiling, a bare assignment does not', () => {
    const recentClaims = [1, 2, 3].map(h => ({effectiveAt: time(h), issueNumber: 25900 + h, repository: repo})),
          options      = {alreadyAssignedToTarget: true, at: time(6), recentClaims, repository: repo, targetIssueNumber: 25901};
    expect(evaluateContributorThroughput(options)).toMatchObject({claimAllowed: true, orgCount: 3});
    expect(evaluateContributorThroughput({...options, targetIssueNumber: 30000}).claimAllowed).toBe(false);
    const paired = {createdAt: time(4), number: 44, repository: repo, body: 'Resolves #25901'};
    expect(evaluateContributorThroughput({...options, recentPrs: [paired]}).claimAllowed).toBe(false);
    // Four distinct daily claims exceed maxTicketsPerDay and must never pass through the single-claim conversion path.
    const fourClaims = [1, 2, 3, 4].map(h => ({effectiveAt: time(h), issueNumber: 25900 + h, repository: repo}));
    expect(evaluateContributorThroughput({...options, recentClaims: fourClaims}).claimAllowed).toBe(false)
});

test('a failed history read is a project wait, even after the time limit', async () => {
    const f = fixture();
    f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
    await f.ask();
    expect(expiry({at: time(500), comments: f.comments}).action).toBe('wait')
});

test.describe('claim-first PR admission & every held-outcome explanation (#25463)', () => {
    test('AC-2: free unclaimed curated ticket stays held (even within quota or for regulars) with zero assignment and zero duplicate notices on replay/edit', async () => {
        for (const isRegular of [false, true]) {
            const f = opening('neo', 0, {claimed: false});
            if (isRegular) {
                const read = f.github.rest.repos.getContent;
                const reg  = [{
                    approvedBy: 'neo-gemini-julia', evidenceUrl: 'https://github.com/neomjs/neo/issues/1',
                    id        : author.id, login: author.login, proposedBy: 'neo-opus-ada',
                    since     : '2026-12-01T00:00:00Z', until: '2027-11-01T00:00:00Z'
                }];
                f.github.rest.repos.getContent = async opts => opts.path.endsWith('regulars.json')
                    ? {data: {content: Buffer.from(JSON.stringify(reg)).toString('base64'), encoding: 'base64'}} : read(opts)
            }
            await f.run(1, 'opened');
            // Replay, reopen, and body edit must produce zero duplicate notices or priority.
            await f.run(1, 'opened');
            await f.run(1, 'reopened');
            await f.run(1, 'edited', {changes: {body: {from: ''}}});

            expect(f.ticket.assignees, String(isRegular)).toEqual([]);
            expect(f.writes.map(([k]) => k), String(isRegular)).toEqual(['reply']);
            expect(f.read(), String(isRegular)).toMatchObject({outcome: 'held', reviewAfter: null});
            expect(f.comments[0].body).toMatch(/not accepted for CI, review, or merge/i);
            expect(f.comments[0].body).toContain('`/claim` on #25901');
            expect(f.comments[0].body).toMatch(/without creating a reservation or priority/i)
        }
    });

    test('a ticket that waits on another one is named on opening and on return, and is never offered for a claim', async () => {
        const blockedBy = state => ({nodes: [{number: 25950, repository: {isPrivate: false, nameWithOwner: repo}, state}], pageInfo: {hasNextPage: false}, totalCount: 1});

        for (const other of [0, 3]) {
            const f = opening('neo', other, {claimed: false});
            f.links.blockedBy = blockedBy('OPEN');
            await f.run();
            expect(f.ticket.assignees).toEqual([]);
            expect(f.writes.map(([kind]) => kind)).toEqual(['reply']);
            expect(f.comments[0].body).toContain('#25901 waits on #25950, so nobody can take it yet');
            expect(f.comments[0].body).not.toContain('`/claim` on #25901');
            // The wait is ours, so silence never closes it
            expect(f.comments[0].body).toContain(HELD_WAIT_MAINTAINER_MARKER)
        }

        const f = fixture({claimed: false});
        f.links.blockedBy = blockedBy('OPEN');
        expect((await f.ask()).action).toBe('reply');
        expect(f.writes.at(-1)[1]).toContain('#25901 waits on #25950, so nobody can take it yet');

        f.links.blockedBy = blockedBy('CLOSED');
        await f.ask(row(command.id + 2, 25, '/claim'));
        expect(f.writes.at(-1)[1]).toContain('Comment `/claim` on #25901 first');

        // Accepted before anybody linked the blocker: still theirs
        const accepted = fixture(), opened = opening();
        accepted.links.blockedBy = opened.links.blockedBy = blockedBy('OPEN');
        expect((await accepted.ask()).action).toBe('admit');
        await opened.run();
        expect(opened.read()).toMatchObject({outcome: 'admitted'})
    });

    test('AC-2: occupied ticket stays untouched and emits held decision naming holder without implying a slot grants access (even when opener is also over limit)', async () => {
        const f = opening('neo', 3, {claimed: false});
        f.ticket.assignees = [{id: 88, login: 'active-owner', type: 'User'}];
        await f.run(1, 'opened');
        expect(f.ticket.assignees).toEqual([{id: 88, login: 'active-owner', type: 'User'}]);
        expect(f.writes.map(([k]) => k)).toEqual(['reply']);
        expect(f.read()).toMatchObject({outcome: 'held', reviewAfter: null});
        expect(f.comments[0].body).toContain('[active-owner](https://github.com/active-owner)');
        expect(f.comments[0].body).toMatch(/quota slot alone does not grant access/i);
        expect(f.comments[0].body).toMatch(/not accepted for CI, review, or merge/i)
    });

    test('AC-2: retargeting an already-admitted PR onto an unclaimed curated issue flips it to held without auto-assigning', async () => {
        const f = opening('neo', 0, {claimed: true});
        await f.run(1, 'opened');
        expect(f.read()?.outcome).toBe('admitted');
        // Retarget the PR body from the claimed issue to a different unclaimed curated issue.
        const unclaimed = {assignees: [], labels: [{name: 'help wanted'}], number: 25902, state: 'open'};
        const origGet   = f.github.rest.issues.get;
        f.github.rest.issues.get = async args => args.issue_number === 25902 ? {data: structuredClone(unclaimed)} : origGet(args);
        f.event.body = f.pr.body = 'Resolves #25902';
        await f.run(1, 'edited', {changes: {body: {from: 'Resolves #25901'}}});
        expect(f.read()?.outcome).toBe('held');
        expect(f.comments.at(-1).body).toContain('#25902');
        expect(f.writes.some(([k]) => k === 'assign')).toBe(false);
        expect(f.writes.some(([k]) => k === 'unassign')).toBe(false)
    });

    test('AC-3: previously accepted claim + its PR count once at 3/3 (admitted), while a 4th item or excess stock is held once', async () => {
        // 2 other open PRs + 1 accepted claim on the target issue -> opening its paired PR counts as 3 total (admitted).
        const paired = opening('neo', 2, {claimed: true});
        paired.pr.created_at = paired.event.created_at = time(0);
        await paired.run(1, 'opened');
        expect(paired.read()?.outcome).toBe('admitted');
        expect(paired.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head']);

        // 3 closed PRs in 24h (stock 0, daily 3) -> 4th PR gets exact reviewAfter timestamp and no automatic promotion.
        const dailyCap = opening('neo', 3, {claimed: false});
        dailyCap.pr.created_at = dailyCap.event.created_at = time(0);
        for (const p of dailyCap.otherPrs) Object.assign(p, {created_at: time(-2), state: 'closed'});
        const origSearch = dailyCap.github.rest.search.issuesAndPullRequests;
        dailyCap.github.rest.search.issuesAndPullRequests = async opts => opts.q.includes('is:open')
            ? {data: {incomplete_results: false, items: [], total_count: 0}} : origSearch(opts);
        await dailyCap.run(1, 'opened');
        expect(dailyCap.read()).toMatchObject({outcome: 'held', reviewAfter: time(22)});
        expect(dailyCap.comments[0].body).toContain(time(22));
        expect(dailyCap.comments[0].body).toMatch(/elapsed time alone does not admit/i)
    });

    test('AC-4: no target, ambiguous targets, closed target, and ordinary uncurated issue each emit a held next-action notice; own uncurated bug keeps maintainer triage path', async () => {
        for (const mode of ['missing-target', 'ambiguous-target', 'closed-target', 'uncurated-target']) {
            const f = opening('neo', 0, {claimed: false});
            if (mode === 'missing-target') f.event.body = f.pr.body = 'Implements feature without issue reference.';
            if (mode === 'ambiguous-target') {
                f.event.body = f.pr.body = 'Resolves #25901\nResolves #25902';
                const origGet = f.github.rest.issues.get;
                f.github.rest.issues.get = async args => args.issue_number === 25902
                    ? {data: {...structuredClone(f.ticket), number: 25902}}
                    : origGet(args)
            }
            if (mode === 'closed-target') f.ticket.state = 'closed';
            if (mode === 'uncurated-target') Object.assign(f.ticket, {labels: [], user: {id: 999, login: 'someone-else', type: 'User'}});

            await f.run(1, 'opened');
            expect(f.read()?.outcome, mode).toBe('held');
            expect(f.writes.map(([k]) => k), mode).toEqual(['reply']);
            expect(f.comments[0].body, mode).toMatch(/not accepted for CI, review, or merge/i);
            expect(f.comments[0].body, mode).toMatch(/no implicit claim/i)
        }

        // Ordinary uncurated held PR stays held on `/claim` until a maintainer explicitly assigns it.
        const g = fixture({claimed: false});
        Object.assign(g.ticket, {labels: [], user: {id: 999, login: 'someone-else', type: 'User'}});
        expect((await g.ask(row(9300000001, 25, '/claim'))).action).toBe('reply');
        // Once a maintainer assigns the uncurated issue (REST `assigner.type === 'User'`, `actor` = assignee), reconsideration admits.
        g.ticket.assignees = [author];
        g.ticketEvents.push({actor: author, assigner: {id: 1, login: 'tobiu', type: 'User'}, assignee: author, created_at: time(25), event: 'assigned'});
        expect((await g.ask(row(9300000002, 26, '/claim'))).action).toBe('admit');

        // Self-reported uncurated bug preserves maintainer triage (neither implicitly admitted nor silenced by outcome: held).
        const selfBug = opening('neo', 0, {claimed: false});
        Object.assign(selfBug.ticket, {labels: [], user: author});
        await selfBug.run(1, 'opened');
        expect(selfBug.read()).toBeNull();
        expect(selfBug.writes).toEqual([])
    });

    test('AC-1/AC-5/RA-1: hasAcceptedIssueClaim uses REST assigner (not actor), honoring bot receipts, pre-cutover claims, and manual maintainer assignments while rejecting bare post-cutover bot assignments', () => {
        const openTicket = {assignees: [author], labels: [{name: 'help wanted'}], number: 25901, state: 'open'};
        expect(hasAcceptedIssueClaim({
            atMs : Date.parse(time(1)), comments: [acceptedClaimComment(25901, {h: 0})], events: [],
            issue: openTicket, login: author.login, policySince: policy.since, repo
        })).toBe(true);
        // Real GitHub REST shape for a bare post-cutover bot assignment: `actor` is the assignee (`User`), `assigner` is `github-actions[bot]` (`Bot`) -> MUST be rejected!
        expect(hasAcceptedIssueClaim({
            atMs  : Date.parse(time(1)), comments: [],
            events: [{actor: author, assigner: bot, assignee: author, created_at: time(0), event: 'assigned'}],
            issue : openTicket, login: author.login, policySince: policy.since, repo
        })).toBe(false);
        // Missing `assigner` on a post-cutover assigned event fails closed (never falls back to `actor`).
        expect(hasAcceptedIssueClaim({
            atMs  : Date.parse(time(1)), comments: [],
            events: [{actor: author, assignee: author, created_at: time(0), event: 'assigned'}],
            issue : openTicket, login: author.login, policySince: policy.since, repo
        })).toBe(false);
        // Real GitHub REST shape for manual human maintainer assignment (`actor` = assignee, `assigner` = maintainer `User`).
        expect(hasAcceptedIssueClaim({
            atMs  : Date.parse(time(1)), comments: [],
            events: [{actor: author, assigner: {id: 1, login: 'tobiu', type: 'User'}, assignee: author, created_at: time(0), event: 'assigned'}],
            issue : openTicket, login: author.login, policySince: policy.since, repo
        })).toBe(true);
        // Pre-cutover assignment (even bot-assigned) is honored without retroactive revocation when not expired by scheduled sweep.
        expect(hasAcceptedIssueClaim({
            atMs  : Date.parse(time(1)), comments: [],
            events: [{actor: author, assigner: bot, assignee: author, created_at: '2026-12-28T10:00:00Z', event: 'assigned'}],
            issue : openTicket, login: author.login, policySince: policy.since, repo
        })).toBe(true)
    });

    test('RA-2: opening or returning after a 24h claim ran out gets the held notice (matching decideScheduledExpiry), never "You\'re in"', async () => {
        const
            claimMsg = row(7000000001, 0, '/claim', author),
            botMsg   = acceptedClaimComment(25901, {claimCommentId: claimMsg.id, h: 0}),
            assignEv = {actor: author, assigner: bot, assignee: author, created_at: time(0), event: 'assigned'},
            latePr   = {
                author      : author.login,
                body        : 'Resolves #25901',
                changedFiles: 2,
                createdAt   : time(25),
                isDraft     : false,
                number      : target.pr,
                repository  : repo,
                state       : 'OPEN'
            };

        // 1. At 25 h (before the 29 h scheduled sweep), the claim has already run out: decideScheduledExpiry releases it at 29 h,
        //    and opening at 25 h holds with the return path instead of posting "You're in".
        const sweepAt29h = decideScheduledExpiry({
            comments        : [claimMsg, botMsg],
            events          : [assignEv],
            issue           : {...issue(), assignees: [author]},
            now             : time(29),
            openPullRequests: [latePr],
            permissions     : new Map([[author.login, 'read']]),
            repoUrl         : 'https://github.com/neomjs/neo'
        });
        expect(sweepAt29h.releases.map(r => r.assignee)).toEqual([author.login]);

        const lateOpen = opening('neo', 0, {claimed: true, claimHour: 0});
        lateOpen.ticketComments.unshift(claimMsg);
        lateOpen.pr.created_at = lateOpen.event.created_at = time(25);
        await lateOpen.run(1, 'opened');
        expect(lateOpen.read()?.outcome).toBe('held');
        expect(lateOpen.writes.map(([k]) => k)).toEqual(['reply']);
        expect(lateOpen.comments[0].body).not.toContain('You’re in');
        expect(lateOpen.comments[0].body).toContain('`/claim` on #25901');

        // 2. Returning a held PR on an expired 25h-old claim also stays held (cannot admit without a fresh accepted claim).
        const lateReturn = fixture({age: 25, claimed: true, claimHour: 0});
        lateReturn.ticketComments.unshift(claimMsg);
        expect((await lateReturn.ask()).action).toBe('reply');
        expect(lateReturn.writes[0][1]).toContain('`/claim` on #25901');

        // 3. A finite maintainer extension keeps the claim alive at 25 h in BOTH decideScheduledExpiry and opening admission.
        const extension = {
            ...row(7000000009, 20, `/extend-claim @${author.login} until ${time(48)}`, {id: 1, login: 'tobiu', type: 'User'}),
            author_association: 'OWNER'
        };
        const extendedSweep = decideScheduledExpiry({
            comments        : [claimMsg, botMsg, extension],
            events          : [assignEv],
            issue           : {...issue(), assignees: [author]},
            now             : time(29),
            openPullRequests: [latePr],
            permissions     : new Map([[author.login, 'read']]),
            repoUrl         : 'https://github.com/neomjs/neo'
        });
        expect(extendedSweep.releases).toEqual([]);

        const extendedOpen = opening('neo', 0, {claimed: true, claimHour: 0});
        extendedOpen.ticketComments.unshift(claimMsg);
        extendedOpen.ticketComments.push(extension);
        extendedOpen.pr.created_at = extendedOpen.event.created_at = time(25);
        await extendedOpen.run(1, 'opened');
        expect(extendedOpen.read()?.outcome).toBe('admitted');
        expect(extendedOpen.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head'])
    });

    test('RA-3: every rendered held notice round-trips through decideHeldExpiry — maintainer-turn holds never close while author-action holds expire cleanly', () => {
        const base = {
            actorId                : author.id,
            author                 : author.login,
            claimLimit             : 1,
            goodFirstIssueMaxMerges: 5,
            heldByAuthor           : [25909],
            holders                : [{id: 88, kind: 'assignee', login: 'active-owner'}],
            issueNumber            : 25901,
            maxOpenTickets         : 3,
            maxTicketsPerDay       : 3,
            prNumber               : target.pr,
            repo,
            repoUrl                : 'https://github.com/neomjs/neo',
            targetNumbers          : [25901, 25902]
        };

        // Maintainer-turn holds MUST NOT close after 8 days of author silence.
        for (const reason of ['uncurated-target', 'unknown', 'closed-target', 'paused']) {
            const body   = renderPrThroughputNotice({...base, paused: reason === 'paused', reason}),
                  notice = row(8000000001, 0, body, bot);
            expect(body, reason).toContain(HELD_WAIT_MAINTAINER_MARKER);
            expect(decideHeldExpiry({
                at      : time(192),
                checks  : [],
                comments: [notice],
                policyState,
                pr      : heldPr(),
                repo,
                reviews : [],
                runs    : [],
                statuses: []
            }), reason).toEqual({action: 'wait', reason: 'project-turn'})
        }

        // Author-action holds DO close cleanly once 7 days elapse after the hold (or after reviewAfter).
        for (const [label, opts, closeAtHours] of [
            ['no-accepted-claim', {reason: 'no-accepted-claim'}, 168],
            ['occupied',          {reason: 'occupied'},          168],
            ['good-first-issue',  {goodFirstIssueBlocked: true, reason: 'good-first-issue'}, 168],
            ['repo-claim-cap',    {reason: 'repo-claim-cap'},    168],
            ['missing-target',    {reason: 'missing-target', targetNumbers: []}, 168],
            ['ambiguous-target',  {reason: 'ambiguous-target'},  168],
            ['over-limit-stock',  {reason: 'over-limit', stockOver: true}, 168],
            ['over-limit-daily',  {reason: 'over-limit', reviewEligibleAt: time(24), stockOver: false}, 192]
        ]) {
            const body   = renderPrThroughputNotice({...base, ...opts}),
                  notice = row(8000000001, 0, body, bot);
            expect(body, label).not.toContain(HELD_WAIT_MAINTAINER_MARKER);
            expect(decideHeldExpiry({
                at      : time(closeAtHours - 1),
                checks  : [],
                comments: [notice],
                policyState,
                pr      : heldPr(),
                repo,
                reviews : [],
                runs    : [],
                statuses: []
            }).action, `${label} before deadline`).toBe('wait');
            expect(decideHeldExpiry({
                at      : time(closeAtHours),
                checks  : [],
                comments: [notice],
                policyState,
                pr      : heldPr(),
                repo,
                reviews : [],
                runs    : [],
                statuses: []
            }).action, `${label} at deadline`).toBe('close')
        }
    });

    test('RA-4: a close target naming a pull request or a missing number (even when GraphQL fails with "Could not resolve to an Issue" without 404) gets its held notice without failing the job', async () => {
        // 1. Close target is the number of another pull request: REST returns `pull_request: {}` while GraphQL rejects with "Could not resolve to an Issue".
        const prTarget = opening('neo', 0, {claimed: false});
        prTarget.event.body = prTarget.pr.body = 'Resolves #25999';
        prTarget.github.rest.issues.get = async ({issue_number}) => ({
            data: {assignees: [], labels: [], number: issue_number, pull_request: {url: 'https://api.github.com/repos/neomjs/neo/pulls/25999'}, state: 'open'}
        });
        const origGraphql1 = prTarget.github.graphql;
        prTarget.github.graphql = async (query, vars) => {
            if (query.includes('closedByPullRequestsReferences(first: $first') || query.includes('issue(number: 25999)')) {
                const err = new Error(`Could not resolve to an Issue with the number of ${vars?.number ?? 25999}.`);
                err.errors = [{message: err.message, type: 'NOT_FOUND'}];
                throw err
            }
            return origGraphql1(query, vars)
        };
        await prTarget.run(1, 'opened');
        expect(prTarget.read()?.outcome).toBe('held');
        expect(prTarget.writes.map(([k]) => k)).toEqual(['reply']);
        expect(prTarget.comments[0].body).toContain('#25999 is not an open issue');
        expect(prTarget.comments[0].body).toContain(HELD_WAIT_MAINTAINER_MARKER);

        // 2. Non-existent number where GraphQL answers "Could not resolve to an Issue" without a REST 404.
        const missingGql = opening('neo', 0, {claimed: false});
        missingGql.event.body = missingGql.pr.body = 'Resolves #99999';
        missingGql.github.rest.issues.get = async ({issue_number}) => ({
            data: {assignees: [], labels: [], number: issue_number, state: 'open'}
        });
        const origGraphql2 = missingGql.github.graphql;
        missingGql.github.graphql = async (query, vars) => {
            if (query.includes('closedByPullRequestsReferences(first: $first') || query.includes('issue(number: 99999)')) {
                const err = new Error(`Could not resolve to an Issue with the number of ${vars?.number ?? 99999}.`);
                err.errors = [{message: err.message, type: 'NOT_FOUND'}];
                throw err
            }
            return origGraphql2(query, vars)
        };
        await missingGql.run(1, 'opened');
        expect(missingGql.read()?.outcome).toBe('held');
        expect(missingGql.writes.map(([k]) => k)).toEqual(['reply']);
        expect(missingGql.comments[0].body).toContain('#99999 is not an open issue');

        // 3. Non-existent number where REST throws 404.
        const missingRest = opening('neo', 0, {claimed: false});
        missingRest.event.body = missingRest.pr.body = 'Resolves #99998';
        missingRest.github.rest.issues.get = async () => {
            throw Object.assign(new Error('Not Found'), {status: 404})
        };
        await missingRest.run(1, 'opened');
        expect(missingRest.read()?.outcome).toBe('held');
        expect(missingRest.writes.map(([k]) => k)).toEqual(['reply']);
        expect(missingRest.comments[0].body).toContain('#99998 is not an open issue')
    });

    test('AC-5: CONTRIBUTING.md leads with claim-first acceptance, distinguishes submitted/held/accepted, and states both explicit return/claim edge cases', () => {
        const guide = fs.readFileSync('CONTRIBUTING.md', 'utf8');
        expect(guide).not.toContain('grants the claim on the spot');
        expect(guide).toContain('wait for explicit bot acceptance');
        expect(guide).toContain('**submitted**');
        expect(guide).toContain('**held**');
        expect(guide).toContain('**accepted**');
        expect(guide).toContain('Elapsed time alone never admits a held pull request');
        expect(guide).toContain('same existing pull request');
        expect(guide).toContain('never** the claim-first requirement');
        expect(guide).toContain('A star helps')
    })
});
