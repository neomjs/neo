import fs                                                                                  from 'node:fs';
import {test, expect}                                                                      from '@playwright/test';
import * as yaml                                                                           from 'js-yaml';
import {evaluateContributorThroughput}                                                     from '../../../../../buildScripts/util/contributorThroughput.mjs';
import {parsePrAdmission, prAdmissionMarker}                                               from '../../../../../buildScripts/util/contributorPolicy.mjs';
import {decideHeldExpiry, decideHeldReturn, expireHeldPullRequests, returnHeldPullRequest} from '../../../../../buildScripts/util/heldPullRequest.mjs';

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
 * @summary Replay the responder against independent REST and GraphQL histories. Writes affect only this fixture.
 * @param {Object} options Amount of other open work and the time of this visit
 * @returns {Object} The observable PR, comments, outbox and workflow hosts
 */
function fixture({age = 25, other = 0} = {}) {
    const
        comments = [hold],
        events   = [],
        writes   = [],
        pr       = heldPr(),
        ticket   = issue(),
        issueUrl = 'https://api.github.com/repos/neomjs/neo',
        otherPrs = Array.from({length: other}, (_, i) => ({
            body: '', created_at: time(-3), id: 110 + i, number: 210 + i, repository_url: issueUrl, state: 'open', draft: i === 0
        })),
        core = {info() {}, warning() {}, setOutput: (name, value) => writes.push([name, value])},
        snapshot = () => ({comments: [], events: [], issue: structuredClone(ticket), openPullRequests: []}),
        page = nodes => ({nodes, pageInfo: {hasNextPage: false, hasPreviousPage: false}}),
        github = {
            async graphql(query) {
                if (query.includes('closedByPullRequestsReferences(first: $first')) {
                    return {repository: {issue: {closedByPullRequestsReferences: page([])}}}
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
                    listComments: async ({issue_number}) => issue_number === target.pr ? comments : [],
                    listEvents  : async () => events,
                    listForRepo : async () => [],
                    addAssignees: async ({assignees, issue_number}) => {
                        expect(issue_number).toBe(ticket.number);
                        expect(assignees).toEqual([author.login]);
                        writes.push(['assign', issue_number]);
                        ticket.assignees = [author];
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

    return {ask, comments, core, events, github, otherPrs, pr, service, sweep, ticket, writes}
}

test('re-entry at 25 hours still needs space, counts drafts and admits one command once', async () => {
    const f = fixture({other: 3});
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes[0][1]).toContain('/claim');
    expect(f.writes[0][1]).not.toMatch(/T\d\d:/);
    await f.ask();
    expect(f.writes).toHaveLength(1);
    f.otherPrs.shift();
    const next   = row(command.id + 4, 25, '/claim');
    const result = await f.ask(next);
    expect(result).toMatchObject({action: 'admit', head: f.pr.head.sha, number: f.pr.number});
    await f.ask(next);
    expect(f.writes.map(([kind]) => kind)).toEqual(['reply', 'assign', 'reply']);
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
        const f = fixture({age: 169, other: path === 'full' ? 3 : 0});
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
 * @returns {Object} Local state and a runner for the queued job
 */
function opening(name = 'neo', other = 0) {
    const f       = fixture({age: 1, other}),
          repo    = {...scope, repo: name},
          github  = f.github,
          graphql = github.graphql,
          page    = nodes => ({nodes, pageInfo: {hasNextPage: false, hasPreviousPage: false}});

    f.comments.length = 0;
    Object.assign(f.pr, {
        base      : {ref: name === 'create-app' ? 'main' : 'dev', repo: {full_name: 'neomjs/' + name}},
        created_at: policy.since, draft: false, id: 311101
    });
    github.graphql = async (query, vars) => {
        if (!query.includes('query ContributorThroughputIssues')) return graphql(query, vars);
        const {ticket} = f;
        return {repository: {i0: {
            assignees        : page(ticket.assignees), author: {__typename: 'User', databaseId: 55, login: 'owner'},
            authorAssociation: 'MEMBER', closedByPullRequestsReferences: page([]), comments: page([]),
            labels           : page(ticket.labels), number: ticket.number, state: 'OPEN', timelineItems: page([])
        }}}
    };
    github.rest.issues.listForRepo = async q => q.assignee && f.ticket.assignees.some(a => a.id === author.id) ? [f.ticket] : [];
    const event = structuredClone(f.pr);
    return {
        ...f, event,
        read: () => parsePrAdmission(f.comments, {...target, repo: 'neomjs/' + name}),
        run : (attempt = 1) => runJob(f, {eventName: 'pull_request_target', repo, payload: {action: 'opened', pull_request: event}}, 1, attempt)
    }
}

test('one free opening at the policy boundary records its own admission across callers', async () => {
    for (const repo of ['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex', 'create-app']) {
        const f = opening(repo);
        await f.run();
        await f.run();
        expect(f.writes.map(([k]) => k)).toEqual(['assign', 'reply', 'admitted_pr', 'admitted_head']);
        expect(f.writes.slice(-2)).toEqual([['admitted_pr', f.pr.number], ['admitted_head', f.pr.head.sha]]);
        expect(f.read()).toMatchObject({outcome: 'admitted', handledCommandId: null, admissionId: f.comments[0].id});
        expect(f.comments[0].body).toContain('#25901')
    }
});

/**
 * @summary Model the issue-specific GitHub refusal for a contributor who has only spoken on the PR.
 * @param {Object} f Caller fixture
 * @param {String} repo Repository name
 */
function refuseAttachment(f, repo) {
    f.github.rest.issues.addAssignees = async () => ({data: structuredClone(f.ticket)});
    f.github.request = async (path, params) => {
        expect(path).toBe('GET /repos/{owner}/{repo}/issues/{issue_number}/assignees/{assignee}');
        expect(params).toMatchObject({owner: 'neomjs', repo, issue_number: f.ticket.number, assignee: author.login});
        throw Object.assign(new Error('Cannot attach'), {status: 404, response: {data: {message: 'User cannot be assigned to this issue.'}}})
    }
}

test('the issue-specific refusal preserves a linked PR without pretending GitHub attached its author', async () => {
    const f = opening('create-app');
    f.event.draft = f.pr.draft = true;
    refuseAttachment(f, 'create-app');
    await f.run();
    expect(f.ticket.assignees).toEqual([]);
    expect(f.read()?.outcome).toBe('admitted');
    expect(f.comments[0].body).toMatch(/ready for review/i);
    expect(f.writes.map(([k]) => k)).toEqual(['reply', 'admitted_pr', 'admitted_head'])
});

test('a PR author GitHub cannot attach can still return on an open or bot-closed hold', async () => {
    for (const closed of [false, true]) {
        const f = fixture({age: 169});
        if (closed) await f.sweep();
        refuseAttachment(f, 'neo');
        const request = row(9200000001, 169, '/claim');
        expect((await f.ask(request)).action).toBe('admit');
        expect(f.pr.state).toBe('open');
        expect(f.ticket.assignees).toEqual([]);
        expect(parsePrAdmission(f.comments, target)).toMatchObject({outcome: 'admitted', handledCommandId: request.id});
        expect((await f.ask(request)).action).toBe('wait')
    }
});

test('a competing owner or push during the attachment check stops a stale decision', async () => {
    for (const entry of ['opening', 'return']) {
        for (const change of ['owner', 'push']) {
            const f = entry === 'opening' ? opening() : fixture();
            refuseAttachment(f, 'neo');
            const check = f.github.request;
            f.github.request = async (...args) => {
                if (change === 'owner') f.ticket.assignees = [{id: 55, login: 'other', type: 'User'}];
                else f.pr.head.sha = 'b'.repeat(40);
                return check(...args)
            };
            if (entry === 'opening') await f.run();
            else expect((await f.ask()).action).toBe('wait');
            expect(f.writes).toEqual([])
        }
    }
});

test('a paused author and an over-limit author never get an opening handoff', async () => {
    for (const paused of [true, false]) {
        const f = opening('neo', paused ? 0 : 3);
        f.pr.created_at = f.event.created_at = time(0);
        const read  = f.github.rest.repos.getContent;
        const entry = {id: author.id, login: author.login, decidedBy: ['neo-opus-ada', 'neo-gemini-maryam'],
            reason: 'Temporary pause', since: policy.since};
        if (paused) f.github.rest.repos.getContent = async options => options.path.endsWith('paused.json')
            ? {data: {content: Buffer.from(JSON.stringify([entry])).toString('base64'), encoding: 'base64'}} : read(options);
        await f.run();
        expect(f.read()?.outcome, paused ? 'paused' : 'over limit').toBe('held');
        expect(f.writes.map(([k]) => k)).toEqual(['reply']);
        if (paused) expect(f.comments[0].body).toContain('paused')
    }
});

test('an interrupted opening handoff recovers the original head once the receipt exists', async () => {
    const f = opening();
    f.core.setOutput = () => { throw new Error('interrupted handoff') };
    await expect(f.run()).rejects.toThrow('interrupted handoff');
    f.core.setOutput = (key, value) => f.writes.push([key, value]);
    await f.run(2);
    expect(f.writes.map(([k]) => k)).toEqual(['assign', 'reply', 'admitted_pr', 'admitted_head']);
    f.pr.head.sha = 'b'.repeat(40);
    await f.run(3);
    f.pr.head.sha = f.event.head.sha;
    f.pr.body = 'Resolves #25902';
    await f.run(4);
    f.pr.body = f.event.body;
    f.events.push({event: 'unassigned', assignee: author, created_at: time(2)});
    await f.run(5);
    expect(f.writes).toHaveLength(4)
});

test('a late opening cannot take a ticket that changed hands during the first read', async () => {
    const f     = opening(), get = f.github.rest.issues.get;
    let   reads = 0;
    f.github.rest.issues.get = async () => {
        if (++reads === 2) f.ticket.assignees = [{id: 55, login: 'other', type: 'User'}];
        return get()
    };
    await f.run();
    expect(f.writes).toEqual([]);
    expect(f.ticket.assignees[0].login).toBe('other')
});

test('a saved return command cannot hand off another ticket on an unchanged head', async () => {
    const f = fixture(), original = f.service(command);
    expect((await f.ask()).action).toBe('admit');
    f.pr.body = 'Resolves #25902';
    expect((await returnHeldPullRequest({...original, rerun: true})).action).toBe('wait');
    expect(f.writes).toHaveLength(2)
});

test('a stale opening cannot assign on behalf of another head, target, branch or author', async () => {
    for (const change of [{head: {sha: 'b'.repeat(40)}}, {body: 'Resolves #25902'}, {state: 'closed'},
        {base: {ref: 'main', repo: {full_name: 'neomjs/neo'}}}, {user: {...author, id: 55}}]) {
        const f = opening();
        Object.assign(f.pr, change);
        await f.run();
        expect(f.writes, JSON.stringify(change)).toEqual([])
    }
});

test('no automatic new admission for old, unverified, previously claimed, held or self-reported work', async () => {
    for (const kind of ['before', 'missing', 'occupied', 'already', 'unoffered', 'held', 'unknown', 'write-failed', 'generic-404']) {
        const f = opening();
        if (kind === 'before') f.event.created_at = f.pr.created_at = '2026-12-31T23:59:59Z';
        if (kind === 'missing') f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
        if (kind === 'occupied') f.ticket.assignees = [{login: 'other', id: 8, type: 'User'}];
        if (kind === 'already') f.ticket.assignees = [author];
        if (kind === 'unoffered') Object.assign(f.ticket, {labels: [], user: author});
        if (kind === 'held') f.comments.push(hold);
        if (kind === 'write-failed') f.github.rest.issues.addAssignees = async () => { throw new Error('assignment failed') };
        if (kind === 'unknown' || kind === 'generic-404') {
            f.github.rest.issues.addAssignees = async () => ({data: structuredClone(f.ticket)});
            f.github.request = async () => { throw Object.assign(new Error('No evidence'), {status: kind === 'unknown' ? 403 : 404}) }
        }
        await f.run();
        expect(f.read()?.outcome, kind).not.toBe('admitted');
        expect(f.writes.filter(([k]) => k.startsWith('admitted_')), kind).toEqual([]);
        if (kind === 'before') expect(f.writes).toEqual([['assign', f.ticket.number]])
    }
});

test('the actual queued job handles two deliveries once and leaves the adjacent question alone', async () => {
    const
        f         = fixture(),
        {context} = f.service(command);

    f.comments.push(command, question);
    expect(workflow.jobs.respond.concurrency).toEqual({group: 'claim-responder', 'cancel-in-progress': false, queue: 'max'});
    let   queue   = Promise.resolve();
    const deliver = () => queue = queue.then(() => runJob(f, context, 25));
    await Promise.all([deliver(), deliver()]);

    expect(f.writes.map(([kind]) => kind)).toEqual(['assign', 'reply', 'admitted_pr', 'admitted_head']);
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
        pr         : heldPr(), repo, target: {issue: issue(), comments: [], events: [], openPullRequests: []},
        throughput : {claimAllowed: true}, trigger: command
    });
    expect(decide('help wanted').action).toBe('admit');
    expect(decide('help appreciated').action).toBe('reply')
});

test('a ticket relabelled for newcomers while counting needs a fresh eligibility check', async () => {
    const f = fixture(), opts = f.service(command);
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
    const f = fixture();
    f.comments.push(command);
    const opts = f.service(command);
    let   pass = 0;
    const load = opts.loadTargetState;
    opts.loadTargetState = async () => {
        if (++pass > 1) f.ticket.assignees = [{login: 'new-owner', id: 11}];
        return load()
    };
    expect((await returnHeldPullRequest(opts)).action).toBe('reply');
    expect(f.writes.map(([name]) => name)).toEqual(['reply']);
    expect(f.writes[0][1]).toContain('@new-owner');

    const g     = fixture(), get = g.github.rest.pulls.get;
    let   reads = 0;
    g.github.rest.pulls.get = async () => {
        if (++reads === 2) g.pr.head.sha = 'b'.repeat(40);
        return get()
    };
    expect((await g.ask()).action).toBe('wait');
    expect(g.writes).toEqual([])
});

test('rejects new work on incomplete history and does not invent an hour', async () => {
    const f = fixture();
    f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0][1]).toContain('maintainer');
    expect(f.writes[0][1]).not.toMatch(/T\d\d:/)
});

test('a daily limit with no open work has an exact next hour, unlike a full stock', async () => {
    const f = fixture({other: 3});
    for (const pr of f.otherPrs) Object.assign(pr, {created_at: time(2), state: 'closed'});
    const search = f.github.rest.search.issuesAndPullRequests;
    f.github.rest.search.issuesAndPullRequests = async options => options.q.includes('is:open')
        ? {data: {incomplete_results: false, items: [], total_count: 0}} : search(options);
    expect((await f.ask()).action).toBe('reply');
    expect(f.writes[0][1]).toContain(time(26))
});

test('assignment followed by a failed reply can be recovered without a second assignment', async () => {
    const f = fixture(), post = f.github.rest.issues.createComment;
    f.github.rest.issues.createComment = async () => { throw new Error('reply unavailable') };
    await expect(f.ask()).rejects.toThrow('reply unavailable');
    expect(expiry({at: time(500), comments: f.comments}).action).toBe('wait');
    f.github.rest.issues.createComment = post;
    expect((await f.ask()).action).toBe('admit');
    expect(f.writes.map(([kind]) => kind)).toEqual(['assign', 'reply'])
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
    const f     = fixture();
    const first = await f.ask();
    const retry = () => returnHeldPullRequest({...f.service(command), rerun: true});
    expect(first.action).toBe('admit');
    expect(await retry()).toEqual(first);
    f.pr.head.sha = 'b'.repeat(40);
    expect((await retry()).action).toBe('wait');
    expect(f.writes.map(([kind]) => kind)).toEqual(['assign', 'reply'])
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
    expect(evaluateContributorThroughput({...options, recentPrs: [paired]}).claimAllowed).toBe(false)
});

test('a failed history read is a project wait, even after the time limit', async () => {
    const f = fixture();
    f.github.rest.search.issuesAndPullRequests = async () => ({data: {incomplete_results: true}});
    await f.ask();
    expect(expiry({at: time(500), comments: f.comments}).action).toBe('wait')
});
