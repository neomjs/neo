import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';
import * as yaml      from 'js-yaml';

import {
    CLAIM_24H_SINCE,
    CLAIM_WINDOW_DAYS,
    CLAIM_WINDOW_HOURS,
    LEGACY_CLAIM_WINDOW_DAYS,
    REVIEW_RESPONSE_WINDOW_HOURS,
    claimReceiptMarker,
    claimRecords,
    decideClaim,
    decideUncuratedClaim,
    earlierClaim,
    effectiveClaimTimestamp,
    evaluateClaimState,
    evaluatePullRequestQualification,
    holders,
    isExplicitSlashClaim,
    isPullRequestBlocked,
    latestReopenEpochMs,
    parseFiniteExtension,
    replyMarker,
    staleAssignees
} from '../../../../../buildScripts/util/claimResponse.mjs';
import {
    coordinationMarker,
    decideCompetingPrCoordination,
    decidePullRequestTarget,
    decideScheduledExpiry,
    decideWithdrawal,
    selectCompetingPrCandidate
} from '../../../../../buildScripts/util/claimExpiry.mjs';
import {decideClaimHint}                          from '../../../../../buildScripts/util/claimGuidance.mjs';
import {hasAcceptedIssueClaim, prAdmissionMarker} from '../../../../../buildScripts/util/contributorPolicy.mjs';
import {resolveContributorThroughput}             from '../../../../../buildScripts/util/contributorThroughput.mjs';
import {decideHeldReturn}                         from '../../../../../buildScripts/util/heldPullRequest.mjs';

const
    REPO_URL      = 'https://github.com/neomjs/neo',
    REPO_FULL     = 'neomjs/neo',
    HOUR_MS       = 60 * 60 * 1000,
    MINUTE_MS     = 60 * 1000,
    NO_BLOCKERS   = {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
    WORKFLOW_PATH = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml');

const addMs = (iso, deltaMs) => new Date(Date.parse(iso) + deltaMs).toISOString();

const comment = (login, createdAt, body, {association = 'NONE', editsIncomplete, id, nodeId, type = 'User', updatedAt, userContentEdits, userId} = {}) => ({
    author_association: association,
    body,
    created_at        : createdAt,
    id                : id ?? Date.parse(createdAt),
    ...(nodeId ? {node_id: nodeId} : {}),
    ...(updatedAt ? {updated_at: updatedAt} : {}),
    ...(Array.isArray(userContentEdits) ? {userContentEdits} : {}),
    ...(editsIncomplete ? {editsIncomplete: true} : {}),
    user              : {id: userId ?? 9001, login, type}
});

const curatedIssue = (overrides = {}) => ({
    assignees: [],
    labels   : [{name: 'good first issue'}, {name: 'help wanted'}],
    number   : 24949,
    state    : 'open',
    user     : {id: 100, login: 'neo-gemini-maryam', type: 'User'},
    ...overrides
});

const substantivePr = ({
    additions         = 87,
    author            = 'tadatrolai',
    authorType        = 'User',
    body              = 'Resolves #24949',
    changedFiles      = 2,
    commits           = [],
    createdAt         = '2026-12-27T20:17:16Z',
    databaseId        = 6053259667,
    deletions         = 22,
    isDraft           = false,
    mergeStateStatus  = 'CLEAN',
    mergeable         = 'MERGEABLE',
    number            = 24952,
    repository        = REPO_FULL,
    reviews           = [],
    statusCheckRollup = {state: 'SUCCESS'},
    timelineItems     = [],
    updatedAt,
    userContentEdits  = [],
    ...extra
} = {}) => ({
    additions,
    author,
    authorType,
    body,
    changedFiles,
    commits,
    createdAt,
    databaseId,
    deletions,
    isDraft,
    mergeStateStatus,
    mergeable,
    number,
    repository,
    reviews,
    state            : 'OPEN',
    statusCheckRollup,
    timelineItems,
    ...(updatedAt ? {updatedAt} : {}),
    userContentEdits,
    ...extra
});

/**
 * @summary Loads the live `claim-responder.yml` script step with configurable GitHub REST/GraphQL mocks.
 * @param {Object} [options]
 * @returns {Object}
 */
function createResponderHarness({
    assignedRepoItems = () => [],
    commentsMap       = new Map(),
    editNodesMap      = new Map(),
    eventsMap         = new Map(),
    issuesMap         = new Map(),
    linkedPrNodesMap  = new Map(),
    listReactions     = () => [],
    mergedCountByUser = () => 0,
    permissionByUser  = () => 'read',
    searchCandidates  = () => [25014, 25015, 25016]
} = {}) {
    const
        raw          = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
        script       = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
        run          = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
        assigned     = [],
        created      = [],
        graphqlCalls = [],
        mergeCalls   = [],
        prUpdates    = [],
        unassigned   = [],
        updated      = [],
        warnings     = [];

    const github = {
        graphql: async (query, vars) => {
            graphqlCalls.push({query, vars});
            if (query.includes('ColdReadyCandidates')) {
                const repoObj = {isPrivate: false};
                for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                    const num = Number(m[2]);
                    repoObj[m[1]] = {
                        assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                        author                        : {__typename: 'User', login: 'neo-gemini-maryam'},
                        authorAssociation             : 'MEMBER',
                        blockedBy                     : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                        blocking                      : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                        body                          : 'Verified cold-ready issue.',
                        closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                        comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                        createdAt                     : '2026-12-26T12:00:00Z',
                        databaseId                    : 7200000000 + num,
                        labels                        : {nodes: [{name: 'good first issue'}, {name: 'help wanted'}], pageInfo: {hasNextPage: false}},
                        number                        : num,
                        state                         : 'OPEN',
                        timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                    }
                }
                return {repository: repoObj}
            }
            if (query.includes('ContributorThroughputIssues')) {
                const repoObj = {};
                for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                    const num = Number(m[2]);
                    repoObj[m[1]] = {
                        assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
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
            if (query.includes('nodes(ids: $ids)')) {
                return {nodes: (vars.ids || []).map(id => editNodesMap.get(id) || null)}
            }
            return {
                repository: {
                    issue: {
                        blockedBy                     : NO_BLOCKERS,
                        closedByPullRequestsReferences: {
                            nodes   : linkedPrNodesMap.get(vars.number) || [],
                            pageInfo: {endCursor: null, hasNextPage: false}
                        }
                    }
                }
            }
        },
        paginate: async (fn, args) => {
            if (fn === github.rest.reactions.listForIssueComment) return listReactions(args);
            if (fn === github.rest.pulls.list)          return [];
            if (fn === github.rest.issues.listComments) return [...(commentsMap.get(args.issue_number) || [])];
            if (fn === github.rest.issues.listEvents)   return [...(eventsMap.get(args.issue_number) || [])];
            if (fn === github.rest.issues.listForRepo) {
                if (args.labels) {
                    return [...issuesMap.values()].filter(item =>
                        item.state === 'open' && (item.labels || []).some(l => (l.name || l) === args.labels)
                    )
                }
                return assignedRepoItems(args)
            }
            throw new Error('unexpected paginate call')
        },
        rest: {
            issues: {
                addAssignees   : async args => {
                    assigned.push(args);
                    const target = issuesMap.get(args.issue_number);
                    target.assignees = [
                        ...(target.assignees || []),
                        ...args.assignees.map(login => ({id: 5000, login, type: 'User'}))
                    ];
                    return {data: target}
                },
                createComment  : async args => {
                    created.push(args);
                    const entry = comment('github-actions[bot]', new Date().toISOString(), args.body, {id: 900000 + created.length, type: 'Bot'});
                    commentsMap.set(args.issue_number, [...(commentsMap.get(args.issue_number) || []), entry]);
                    return {data: entry}
                },
                get            : async ({issue_number}) => ({data: {...issuesMap.get(issue_number), assignees: [...(issuesMap.get(issue_number)?.assignees || [])]}}),
                listComments   : Symbol('listComments'),
                listEvents     : Symbol('listEvents'),
                listForRepo    : Symbol('listForRepo'),
                removeAssignees: async args => {
                    unassigned.push(args);
                    const target = issuesMap.get(args.issue_number);
                    target.assignees = (target.assignees || []).filter(a => !args.assignees.some(x => x.toLowerCase() === a.login.toLowerCase()));
                    return {data: target}
                },
                updateComment  : async args => { updated.push(args); return {data: {}} }
            },
            pulls: {
                list  : Symbol('listPullRequests'),
                merge : async args => { mergeCalls.push(args); return {data: {}} },
                update: async args => { prUpdates.push(args); return {data: {}} }
            },
            reactions: {listForIssueComment: Symbol('listForIssueComment')},
            repos    : {
                getCollaboratorPermissionLevel: async ({username}) => ({data: {permission: permissionByUser(username)}}),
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
                issuesAndPullRequests: async ({q}) => {
                    if (q.startsWith('org:')) {
                        const match = q.match(/author:(\S+)/);
                        return {data: {incomplete_results: false, items: [], total_count: q.includes('is:merged') ? mergedCountByUser(match?.[1] || '') : 0}}
                    }
                    const items = searchCandidates().map(number => ({number}));
                    return {data: {incomplete_results: false, items, total_count: items.length}}
                }
            }
        }
    };

    const summaryBuilder = {addRaw() { return this }, async write() {}};
    const execute        = async (eventName, payload, repo = {owner: 'neomjs', repo: 'neo'}) => {
        const prev = process.env.GITHUB_WORKSPACE;
        process.env.GITHUB_WORKSPACE = process.cwd();
        try {
            await run(github, {eventName, payload, repo}, {
                error    : msg => warnings.push(msg),
                info     : () => {},
                setFailed: msg => warnings.push(msg),
                summary  : summaryBuilder,
                warning  : msg => warnings.push(msg)
            })
        } finally {
            if (prev === undefined) delete process.env.GITHUB_WORKSPACE;
            else process.env.GITHUB_WORKSPACE = prev
        }
    };

    return {assigned, created, execute, graphqlCalls, mergeCalls, prUpdates, unassigned, updated, warnings}
}

test.describe('quiet refusals on free issues', () => {
    const
        issue   = curatedIssue({labels: [{name: 'help wanted'}]}),
        at      = '2027-01-01T10:00:00Z',
        ask     = (id, login = 'alice') => comment(login, addMs(at, id * 1000), '/claim', {id, userId: login === 'alice' ? 71 : 72}),
        denied  = ask(1),
        later   = ask(8, 'bob'),
        bot     = {login: 'github-actions[bot]', type: 'Bot'},
        refusal = {content: 'eyes', created_at: addMs(at, 2000), user: bot},
        state   = (comments, extra = {}) => evaluateClaimState({at: later.created_at, claimant: 'alice', comments, issue, repository: REPO_FULL, ...extra});

    test('only the exact refused request drops out of the queue, even when the requester tries again', () => {
        const
            quiet  = {...denied, claimReactions: [refusal]},
            hold   = prAdmissionMarker({actorId: 71, outcome: 'held', pr: 333, repo: REPO_FULL}),
            heldPr = {author: 'alice', authorId: 71, comments: [{body: hold, user: bot}], number: 333, repository: REPO_FULL},
            decide = comments => decideClaim({comment: later, comments: [...comments, later], issue, openPullRequests: [heldPr], repoUrl: REPO_URL});

        expect(decide([quiet]).assign).toBe(true);
        expect(decide([quiet, ask(4)]).assign).toBe(false);
        expect(state([quiet, ask(4)]).commentId).toBe(4);
        expect(decideClaim({comment: quiet, comments: [quiet], issue, repoUrl: REPO_URL})).toBeNull();

        const first = decideClaim({comment: denied, comments: [denied], heldByClaimant: [77], issue, repoUrl: REPO_URL}),
              reply = {...comment(bot.login, addMs(at, 2000), first.body, {id: 2}), user: bot},
              retry = {...ask(3), claimReactions: [{...refusal, created_at: addMs(at, 4000)}]};
        expect(decide([denied, reply, retry]).assign).toBe(true);
        expect(decide([denied, reply, retry, ask(5)]).assign).toBe(false)
    });

    test('a reaction cannot drop a pending, edited, uncertain or accepted request', () => {
        for (const reaction of [
            {...refusal, user: later.user}, {...refusal, user: {...bot, login: 'other[bot]'}},
            {...refusal, content: '+1'}, {...refusal, created_at: 'unknown'}, {...refusal, created_at: addMs(at, 9000)}
        ]) {
            expect(state([{...denied, claimReactions: [reaction]}]).status).toBe('active')
        }

        const quiet = {...denied, claimReactions: [refusal]},
              edits = [{diff: '/claim', editedAt: addMs(at, 4000)}, {diff: 'Withdrawn', editedAt: addMs(at, 3000)}, {diff: '/claim', editedAt: denied.created_at}];
        expect(state([{...quiet, editsIncomplete: true}]).status).toBe('unknown');
        expect(state([{...quiet, updated_at: edits[0].editedAt, userContentEdits: edits}]).status).toBe('active');

        const grant = decideClaim({comment: denied, comments: [denied], issue, repoUrl: REPO_URL}),
              reply = {...comment(bot.login, addMs(at, 3000), grant.assignedBody, {id: 3}), user: bot};
        expect(state([quiet, reply], {issue: {...issue, assignees: [denied.user]}})).toMatchObject({receiptId: 3, status: 'active'})
    });

    test('an uncurated notice cannot reserve a newly offered issue or silence the next request', () => {
        const notice = decideUncuratedClaim({comment: denied, issue: {...issue, labels: []}, repoUrl: REPO_URL}),
              reply  = {...comment(bot.login, addMs(at, 2000), notice.body, {id: 2}), user: bot};

        expect(state([denied, reply]).status).toBe('none');
        expect(decideClaim({comment: denied, comments: [denied, reply], issue, repoUrl: REPO_URL})).toBeNull();
        expect(decideClaim({comment: later, comments: [denied, reply, later], issue, repoUrl: REPO_URL}).assign).toBe(true);
        expect(state([denied, reply, ask(3)]).commentId).toBe(3);
        expect(state([denied, ask(2), {...reply, id: 3, created_at: addMs(at, 3000)}]).status).toBe('active');
        expect(state([denied, {...reply, user: later.user}]).status).toBe('active');
        expect(state([{...denied, updated_at: addMs(at, 3000)}, reply]).status).toBe('active')
    });

    test('the live issue and both guidance reads fetch the reaction author only for candidate comments', async () => {
        const now = new Date(Date.now() - MINUTE_MS).toISOString();
        for (const body of ['/claim', 'How do I start?']) {
            const
                first   = {...denied, created_at: now, reactions: {eyes: 2}},
                current = {...later, body, created_at: addMs(now, 3000)},
                ignored = {...comment('other', now, 'Hello'), reactions: {eyes: 1}},
                reads   = [],
                harness = createResponderHarness({
                    commentsMap  : new Map([[issue.number, [first, ignored, current]]]),
                    issuesMap    : new Map([[issue.number, {...issue}]]),
                    listReactions: args => {
                        reads.push(args);
                        return [{...refusal, user: later.user}, {...refusal, created_at: addMs(now, 2000)}]
                    }
                });
            await harness.execute('issue_comment', {action: 'created', comment: current, issue});
            expect(harness.warnings).toEqual([]);
            expect(reads).toEqual(Array(body === '/claim' ? 1 : 2).fill({comment_id: first.id, content: 'eyes', owner: 'neomjs', per_page: 100, repo: 'neo'}));
            expect(harness.created).toHaveLength(1);
            if (body === '/claim') expect(harness.assigned[0].assignees).toEqual(['bob']);
            else expect(harness.created[0].body).toContain('comment `/claim`')
        }
    });

    test('a failed reaction lookup keeps the earlier request in place', async () => {
        const harness = createResponderHarness({
            commentsMap  : new Map([[issue.number, [{...denied, reactions: {eyes: 1}}, later]]]),
            issuesMap    : new Map([[issue.number, {...issue}]]),
            listReactions: () => { throw new Error('unavailable') }
        });
        await harness.execute('issue_comment', {action: 'created', comment: later, issue});
        expect(harness.assigned).toEqual([]);
        expect(harness.warnings).toHaveLength(1);
        expect(harness.created[0].body).toContain('This one is taken')
    });

    test('guidance rechecks the reaction before inviting a contributor', async () => {
        const now     = new Date(Date.now() - MINUTE_MS).toISOString(),
              first   = {...denied, created_at: now, reactions: {eyes: 1}},
              current = {...later, body: 'Where do I start?', created_at: addMs(now, 3000)},
              replies = [[{...refusal, created_at: addMs(now, 2000)}], [{...refusal, user: later.user}]],
              harness = createResponderHarness({
                  commentsMap  : new Map([[issue.number, [first, current]]]),
                  issuesMap    : new Map([[issue.number, {...issue}]]),
                  listReactions: () => replies.shift()
              });

        await harness.execute('issue_comment', {action: 'created', comment: current, issue});
        expect(replies).toEqual([]);
        expect(harness.created).toEqual([]);
        expect(first).not.toHaveProperty('claimReactions')
    })
});

test.describe('accepted claim clock and return before the sweep', () => {
    const
        ask    = (id, at, login = 'alice') => comment(login, at, '/claim', {id, userId: login === 'alice' ? 71 : 72}),
        denied = ask(11, '2026-12-29T03:45:40Z'),
        retry  = ask(12, '2026-12-29T04:26:46Z'),
        time   = hours => addMs(retry.created_at, hours * HOUR_MS),
        post   = (id, at, body) => comment('github-actions[bot]', at, body, {id, type: 'Bot', userId: 99}),
        issue  = curatedIssue({assignees: [retry.user]}),
        accept = () => decideClaim({comment: retry, comments: [denied, retry], issue: curatedIssue(), repoUrl: REPO_URL}),
        reply  = post(13, addMs(time(0), 20000), accept().assignedBody),
        events = [{actor: retry.user, assignee: retry.user, assigner: reply.user, created_at: addMs(time(0), 19000), event: 'assigned'}],
        base   = {
            claimant   : 'alice', comments: [denied, retry, reply], events, issue, openPullRequests: [],
            permissions: {alice: 'read'}, repo: REPO_FULL, repoUrl: REPO_URL, repository: REPO_FULL
        },
        request = (trigger, options = {}) => decideClaim({...base, comment: trigger, comments: [...base.comments, trigger], ...options}),
        admits  = (data, at) => hasAcceptedIssueClaim({...data, atMs: Date.parse(at), login: 'alice'});

    test('a quiet refusal cannot shorten the promise or determine the order of the next eligible claims', () => {
        expect(decideClaim({
            comment   : denied, comments: [denied], issue: curatedIssue(), repoUrl: REPO_URL,
            throughput: {allowed: false, quietRefusals: true, refusalsSilenced: true}
        })).toMatchObject({assign: false, reactOnly: true});
        expect(claimRecords([reply])[0]).toMatchObject({commentId: reply.id, triggerCommentId: retry.id});

        for (const comments of [base.comments, [reply, retry, denied], [reply, denied], [reply]]) {
            const data = {...base, comments};
            expect(evaluateClaimState({...data, at: time(24)})).toMatchObject({commentId: retry.id, effectiveAt: time(0), status: 'active'});
            expect(admits(data, time(24))).toBe(true);
            expect(admits(data, addMs(time(24), 1000))).toBe(false);
            expect(decideScheduledExpiry({...data, now: time(24)}).releases).toEqual([]);
            expect(decideScheduledExpiry({...data, now: addMs(time(24), 1000)}).releases).toHaveLength(1)
        }

        const at = '2026-12-30T04:00:00Z', rival = ask(19, at, 'bob');
        expect(request(rival)).toMatchObject({assign: false});
        expect(earlierClaim({...base, claimant: 'bob', comment: rival})?.id).toBe(retry.id);
        expect(earlierClaim({
            ...base, claimant: 'chris', comment: ask(24, time(2), 'chris'),
            comments: [...base.comments, ask(15, '2026-12-29T04:00:00Z', 'bob')]
        })?.user.login).toBe('bob');

        for (const [createdAt, timely] of [[at, true], [time(24), true], [addMs(time(24), 1000), false]]) {
            const data = {...base, openPullRequests: [substantivePr({author: 'alice', createdAt})]};
            expect(decideScheduledExpiry({...data, now: time(29)}).releases).toHaveLength(timely ? 0 : 1);
            expect(admits(data, time(29))).toBe(timely)
        }
    });

    test('a late author can claim the issue again and then return the same held PR', () => {
        const
            late   = substantivePr({author: 'alice', authorId: retry.user.id, createdAt: time(25)}),
            hold   = post(31, time(25.1), prAdmissionMarker({actorId: retry.user.id, outcome: 'held', pr: late.number, repo: REPO_FULL})),
            renew  = ask(20, time(25.5)),
            before = {...base, openPullRequests: [{...late, comments: [hold]}]},
            result = request(renew, {openPullRequests: before.openPullRequests});

        expect(admits(before, time(25))).toBe(false);
        expect(result).toMatchObject({assign: true, commentId: renew.id, effectiveAt: time(25.5), unassign: []});

        const
            next  = post(21, time(25.6), result.assignedBody),
            after = {...before, comments: [reply, renew, next, denied, retry]},
            pr    = {body: late.body, created_at: late.createdAt, head: {sha: 'a'.repeat(40)}, number: late.number, state: 'open', user: retry.user},
            cmd   = ask(32, time(29)),
            back  = target => decideHeldReturn({
                assigned   : [issue], at: time(29), claimLimit: 1, comments: [hold, cmd], pr, repo: REPO_FULL, target,
                policyState: {complete: true, paused: [], regulars: [], policy: {since: '2026-12-29T00:00:00Z', offeredLabels: ['good first issue']}},
                throughput : {claimAllowed: true}, trigger: cmd
            });

        expect(evaluateClaimState({...after, at: time(29)})).toMatchObject({commentId: renew.id, effectiveAt: time(25.5)});
        expect(decideScheduledExpiry({...after, now: time(29)}).releases).toEqual([]);
        expect(evaluateClaimState({...after, at: time(50)}).status).toBe('expired');
        expect(back(before).action).toBe('reply');
        expect(back(after)).toMatchObject({action: 'admit', assign: false, issueNumber: issue.number});
        expect(request(ask(34, time(30)), {comments: after.comments})).toBeNull()
    });

    test('renewal requires an expired clock, a free issue and a free place', () => {
        const renew = ask(20, time(25.5)), bob = ask(19, time(25), 'bob');
        expect(request(ask(16, time(24)))).toBeNull();
        expect(request(renew, {openPullRequests: [substantivePr({author: 'alice', createdAt: time(23)})]})).toBeNull();
        expect(request(renew, {comments: [...base.comments, bob, renew], issue: curatedIssue({assignees: [retry.user, bob.user]})}).body).toContain('[bob](https://github.com/bob)');
        expect(request(renew, {heldByClaimant: [25027]})).toMatchObject({assign: false});
        expect(request(renew, {throughput: {allowed: false, refusalBody: 'No free place'}})).toMatchObject({assign: false, body: 'No free place'});
        expect(request(renew, {comments: [denied, {...retry, editsIncomplete: true}, reply, renew]})).toBeNull()
    });

    test('the workflow keeps the renewing author assigned and applies the current newcomer rule', async () => {
        const start = '2027-01-03T03:00:00Z',
              first = ask(41, start),
              grant = decideClaim({comment: first, comments: [first], issue: curatedIssue(), repoUrl: REPO_URL}),
              prior = post(42, addMs(start, 1000), grant.assignedBody),
              renew = ask(43, addMs(start, 25 * HOUR_MS));

        for (const merges of [1, 5]) {
            const harness = createResponderHarness({
                assignedRepoItems: () => [issue],
                commentsMap      : new Map([[issue.number, [first, prior, renew]]]),
                eventsMap        : new Map([[issue.number, [{...events[0], created_at: prior.created_at}]]]),
                issuesMap        : new Map([[issue.number, curatedIssue({assignees: [first.user]})]]),
                mergedCountByUser: () => merges
            });
            await harness.execute('issue_comment', {action: 'created', comment: renew, issue});

            expect(harness.warnings).toEqual([]);
            expect(harness.unassigned).toEqual([]);
            expect(harness.created).toHaveLength(1);
            if (merges === 1) {
                expect(harness.assigned[0].assignees).toEqual(['alice']);
                expect(harness.created[0].body).toContain(`from ${renew.created_at}`)
            } else {
                expect(harness.assigned).toEqual([]);
                expect(harness.created[0].body).toContain('good first issue')
            }
        }
    });

    test('a renewed issue counts once for 24 hours from the new request', async () => {
        const renew   = ask(20, time(25.5)),
              renewed = post(21, time(25.6), request(renew).assignedBody),
              github  = {
                  rest   : {search: {issuesAndPullRequests: async () => ({data: {incomplete_results: false, items: [], total_count: 0}})}},
                  graphql: async () => ({repository: {i0: {
                      assignees: {nodes: [retry.user]}, labels: {nodes: issue.labels}, number: issue.number, state: 'OPEN',
                      comments : {nodes: [reply, renewed].map(c => ({
                          author: {__typename: 'Bot', login: 'github-actions'}, body: c.body, createdAt: c.created_at, databaseId: c.id
                      }))}
                  }}})
              },
              count = at => resolveContributorThroughput({
                  actorId: retry.user.id, at, currentRepoAssigned: [issue], github, loadPolicy: false, login: 'alice', owner: 'neomjs', repo: 'neo'
              });

        expect(await count(time(29))).toMatchObject({orgCount: 1, unknown: false});
        expect(await count(time(49.5))).toMatchObject({orgCount: 0, unknown: false})
    });

    test('releases, reopens and unrelated receipts do not carry acceptance forward', () => {
        const change  = (event, at) => ({...events[0], event, created_at: time(at)}),
              refusal = decideClaim({comment: retry, comments: [retry], heldByClaimant: [25027], issue: curatedIssue(), repoUrl: REPO_URL});
        for (const extra of [
            {comments: [...base.comments, comment('alice', time(2), '/unclaim', {id: 20, userId: 71})]},
            {events: [...events, change('unassigned', 2)]},
            {events: [...events, {event: 'reopened', created_at: time(2)}]},
            {comments: [retry, {...reply, user: denied.user}]},
            {comments: [retry, post(24, time(1), refusal.body)]},
            {comments: [retry, reply, post(24, time(1), refusal.body)]},
            {comments: [retry, {...reply, body: reply.body.replace(REPO_FULL + '"', 'neomjs/other"')}]},
            {comments: [retry, {...reply, body: reply.body.replace('"issue":24949', '"issue":12345')}]}
        ]) expect(admits({...base, ...extra}, time(3))).toBe(false)
    })
});

test.describe('fair 24-hour contributor claim policy (#24978 / ADR 0043 slice E)', () => {
    test.describe('AC-1: first valid eligible claim event, replay specimens, boundaries, ties, edits, epochs, and delivery order', () => {
        test('replay specimen #24949/#24952: claim precedes linked PR and delayed assignment without losing priority', () => {
            // Replayed post-activation with the specimen's relative timings (20:14:36 claim, 20:17:16 PR, 22:42:11 assign)
            const
                claimAt     = '2026-12-27T20:14:36Z',
                prAt        = '2026-12-27T20:17:16Z',
                lateAssign  = '2026-12-27T22:42:11Z',
                claimantCmt = comment('tadatrolai', claimAt, 'Claiming this — fixing DOMRect geometry in moveBy/moveTo.', {
                    association: 'CONTRIBUTOR', id: 8075460293, userId: 49409904
                }),
                rivalCmt    = comment('rival-dev', '2026-12-27T20:16:00Z', '/claim', {id: 8075469999, userId: 88001}),
                specPr      = substantivePr({author: 'rival-dev', createdAt: '2026-12-27T20:16:30Z', databaseId: 6053259000, number: 24951}),
                linkedPr    = substantivePr({author: 'tadatrolai', createdAt: prAt, databaseId: 6053259667, number: 24952}),
                issue       = curatedIssue({assignees: [], number: 24949});

            // Before assignment even arrives: rival claim at 20:16 is refused, naming tadatrolai
            const rivalDecision = decideClaim({
                candidates      : [25014, 25015],
                comment         : rivalCmt,
                comments        : [claimantCmt, rivalCmt],
                issue,
                openPullRequests: [],
                repoUrl         : REPO_URL
            });
            expect(rivalDecision.assign).toBe(false);
            expect(rivalDecision.body).toContain('[tadatrolai](https://github.com/tadatrolai) asked first');
            expect(rivalDecision.body).toContain('Please avoid opening a competing pull request');

            // Even if a rival opened a speculative PR BEFORE tadatrolai's delayed webhook ran: tadatrolai STILL wins priority
            const delayedClaimDecision = decideClaim({
                comment         : claimantCmt,
                comments        : [claimantCmt, rivalCmt],
                issue,
                openPullRequests: [specPr, linkedPr],
                repoUrl         : REPO_URL
            });
            expect(delayedClaimDecision.assign).toBe(true);
            expect(delayedClaimDecision.effectiveAt).toBe(new Date(Date.parse(claimAt)).toISOString());
            expect(delayedClaimDecision.assignedBody).toContain(`from ${new Date(Date.parse(claimAt)).toISOString()}`);

            // Speculative PR receives overlap notice (never wins while tadatrolai's timely linked PR holds)
            const prOverlap = decidePullRequestTarget({
                candidates      : [25014],
                comments        : [claimantCmt],
                events          : [{assignee: {login: 'tadatrolai'}, created_at: lateAssign, event: 'assigned'}],
                issue           : curatedIssue({assignees: [{id: 49409904, login: 'tadatrolai'}], number: 24949}),
                openPullRequests: [linkedPr, specPr],
                pullRequest     : {
                    author_association: 'NONE',
                    body              : 'Resolves #24949',
                    created_at        : specPr.createdAt,
                    number            : 24951,
                    user              : {id: 88001, login: 'rival-dev', type: 'User'}
                },
                repoUrl         : REPO_URL
            });
            expect(prOverlap.assign).toBe(false);
            expect(prOverlap.prNotice).toContain('speculative pull requests do not win by review speed');
            expect(prOverlap.prNotice).toContain('neither closes nor auto-merges');

            // At +72h (long CI/review/merge wait): tadatrolai's timely linked PR remains protected regardless of delayed assignment
            const longWaitState = evaluateClaimState({
                at              : addMs(claimAt, 72 * HOUR_MS),
                claimant        : 'tadatrolai',
                comments        : [claimantCmt],
                events          : [{assignee: {login: 'tadatrolai'}, created_at: lateAssign, event: 'assigned'}],
                issue           : curatedIssue({assignees: [{id: 49409904, login: 'tadatrolai'}], number: 24949}),
                openPullRequests: [linkedPr],
                repository      : REPO_FULL
            });
            expect(longWaitState.status).toBe('protected-pr');
        });

        test('replay specimen #24930: 2h17m bot delay neither adds extra clock time nor lets second claimant race a speculative PR', () => {
            const
                firstAt  = '2026-12-27T19:34:18Z',
                secondAt = '2026-12-27T19:38:41Z',
                prAt     = '2026-12-27T20:20:48Z',
                assignAt = '2026-12-27T21:51:25Z',
                first    = comment('musaaak', firstAt, "I'd like to take this one — syncing header regions in Resizable.mjs.", {id: 8074704840, userId: 35663834}),
                second   = comment('Bashamega', secondAt, 'I would like to claim this', {id: 8074787922, userId: 110662505}),
                assignEv = {assignee: {login: 'musaaak'}, created_at: assignAt, event: 'assigned'},
                issue    = curatedIssue({assignees: [{id: 35663834, login: 'musaaak'}], number: 24930});

            // Second claimant arriving 4m23s later is immediately held by musaaak's earlier claim even when unassigned
            const secondDecision = decideClaim({
                candidates: [25014],
                comment   : second,
                comments  : [second, first], // out-of-order input!
                issue     : curatedIssue({assignees: [], number: 24930}),
                repoUrl   : REPO_URL
            });
            expect(secondDecision.assign).toBe(false);
            expect(secondDecision.body).toContain('[musaaak](https://github.com/musaaak) asked first');

            // Without a PR, the 24h clock runs from 19:34:18Z — NOT from 21:51:25Z assignment (+2h17m delay adds ZERO extra time)
            const exactDeadline = addMs(firstAt, 24 * HOUR_MS);
            expect(evaluateClaimState({
                at        : exactDeadline,
                claimant  : 'musaaak',
                comments  : [first, second],
                events    : [assignEv],
                issue,
                repository: REPO_FULL
            }).status).toBe('active');

            // At 19:34:18Z + 24h + 1ms (still < assignAt + 24h!): EXPIRED!
            const pastClaimDeadline = addMs(exactDeadline, 1);
            expect(Date.parse(pastClaimDeadline)).toBeLessThan(Date.parse(assignAt) + 24 * HOUR_MS);
            expect(evaluateClaimState({
                at        : pastClaimDeadline,
                claimant  : 'musaaak',
                comments  : [first, second],
                events    : [assignEv],
                issue,
                repository: REPO_FULL
            }).status).toBe('expired');

            // With a timely PR opened at 20:20:48Z (before bot assignment): protected past 24h!
            const pr24953 = substantivePr({author: 'musaaak', body: 'Resolves #24930', createdAt: prAt, number: 24953});
            expect(evaluateClaimState({
                at              : addMs(firstAt, 48 * HOUR_MS),
                claimant        : 'musaaak',
                comments        : [first, second],
                events          : [assignEv],
                issue,
                openPullRequests: [pr24953],
                repository      : REPO_FULL
            }).status).toBe('protected-pr');
        });

        test('replay specimen #25020: denied claim starts no reservation, freeing slot never retroactively activates it, and retry starts its own clock', () => {
            const
                attempt1At    = '2026-12-27T05:25:05Z',
                refusalAt     = '2026-12-27T05:25:20Z',
                interveningAt = '2026-12-27T05:35:00Z',
                attempt2At    = '2026-12-27T05:53:05Z',
                attempt1      = comment('ThePeruCoder', attempt1At, "I'd like to work on this issue.", {id: 8085491012, userId: 66988321}),
                issue         = curatedIssue({number: 25020});

            // 1. First attempt denied because contributor already holds another issue
            const denied = decideClaim({
                claimLimit    : 1,
                comment       : attempt1,
                comments      : [attempt1],
                heldByClaimant: [25027],
                issue,
                repoUrl       : REPO_URL
            });
            expect(denied.assign).toBe(false);
            expect(denied.body).toContain('You already hold #25027');

            const botRefusal = comment('github-actions[bot]', refusalAt, denied.body, {id: 8085495018, type: 'Bot'});

            // 2. Intervening eligible claimant arrives after refusal (even if the prior held slot just freed up) -> intervening claimant wins priority!
            const intervening         = comment('InterveningDev', interveningAt, '/claim', {id: 8085700000, userId: 77701});
            const interveningDecision = decideClaim({
                claimLimit: 1,
                comment   : intervening,
                comments  : [attempt1, botRefusal, intervening],
                issue,
                repoUrl   : REPO_URL
            });
            expect(interveningDecision.assign).toBe(true);
            expect(interveningDecision.effectiveAt).toBe(new Date(Date.parse(interveningAt)).toISOString());

            // 3. ThePeruCoder retries at 05:53:05 after slot opens, while InterveningDev holds priority -> denied!
            const attempt2     = comment('ThePeruCoder', attempt2At, "I'd like to work on this issue.", {id: 8085965864, userId: 66988321});
            const blockedRetry = decideClaim({
                claimLimit: 1,
                comment   : attempt2,
                comments  : [attempt1, botRefusal, intervening, attempt2],
                issue,
                repoUrl   : REPO_URL
            });
            expect(blockedRetry.assign).toBe(false);
            expect(blockedRetry.body).toContain('[InterveningDev](https://github.com/InterveningDev) asked first');

            // 4. Without an intervening claimant: retry at 05:53:05 succeeds AND its 24h clock starts at 05:53:05 (NOT 05:25:05!)
            const acceptedRetry = decideClaim({
                claimLimit: 1,
                comment   : attempt2,
                comments  : [attempt1, botRefusal, attempt2],
                issue,
                repoUrl   : REPO_URL
            });
            expect(acceptedRetry.assign).toBe(true);
            expect(acceptedRetry.effectiveAt).toBe(new Date(Date.parse(attempt2At)).toISOString());
            expect(acceptedRetry.commentId).toBe(8085965864);

            // At attempt1 + 24h + 10m (which is STILL attempt2 + 23h42m): claim MUST remain active!
            const betweenDeadlines = addMs(attempt1At, 24 * HOUR_MS + 10 * MINUTE_MS);
            expect(evaluateClaimState({
                at        : betweenDeadlines,
                claimant  : 'ThePeruCoder',
                comments  : [attempt1, botRefusal, attempt2],
                events    : [{assignee: {login: 'ThePeruCoder'}, created_at: '2026-12-27T05:53:21Z', event: 'assigned'}],
                issue     : curatedIssue({assignees: [{id: 66988321, login: 'ThePeruCoder'}], number: 25020}),
                repository: REPO_FULL
            }).status).toBe('active');

            // At attempt2 + 24h + 1ms: expires!
            expect(evaluateClaimState({
                at        : addMs(attempt2At, 24 * HOUR_MS + 1),
                claimant  : 'ThePeruCoder',
                comments  : [attempt1, botRefusal, attempt2],
                events    : [{assignee: {login: 'ThePeruCoder'}, created_at: '2026-12-27T05:53:21Z', event: 'assigned'}],
                issue     : curatedIssue({assignees: [{id: 66988321, login: 'ThePeruCoder'}], number: 25020}),
                repository: REPO_FULL
            }).status).toBe('expired');
        });

        test('exact boundary equality, same-timestamp event-ID tie-breaking, and out-of-order delivery are deterministic', () => {
            const
                sameAt = '2026-12-27T12:00:00Z',
                lower  = comment('alpha-dev', sameAt, '/claim', {id: 1001, userId: 11}),
                higher = comment('beta-dev', sameAt, '/claim', {id: 1002, userId: 12}),
                issue  = curatedIssue();

            // Regardless of comment array order, lower immutable GitHub ID wins exact timestamp tie
            for (const ordering of [[lower, higher], [higher, lower]]) {
                expect(earlierClaim({claimant: 'beta-dev', comment: higher, comments: ordering, issue, repository: REPO_FULL})?.id).toBe(1001);
                expect(earlierClaim({claimant: 'alpha-dev', comment: lower, comments: ordering, issue, repository: REPO_FULL})).toBeNull();
                expect(decideClaim({comment: lower, comments: ordering, issue, repoUrl: REPO_URL}).assign).toBe(true);
                expect(decideClaim({comment: higher, comments: ordering, issue, repoUrl: REPO_URL}).assign).toBe(false)
            }

            // Exact +24h boundary equality is active; +24h + 1ms expires
            const
                exactAt = comment('gamma-dev', addMs(sameAt, 24 * HOUR_MS), '/claim', {id: 2001, userId: 13}),
                pastAt  = comment('delta-dev', addMs(sameAt, 24 * HOUR_MS + 1), '/claim', {id: 2002, userId: 14});
            expect(decideClaim({comment: exactAt, comments: [lower, exactAt], issue, repoUrl: REPO_URL}).assign).toBe(false);
            expect(decideClaim({comment: pastAt, comments: [lower, pastAt], issue, repoUrl: REPO_URL}).assign).toBe(true)
        });

        test('immutable comment edit history prevents backdating non-claim comments while preserving typo fixes and failing closed on incomplete edits', () => {
            // 1. "Nice idea" at 10:00 edited to "/claim" at 15:00 -> effective time is 15:00 (loses to honest 12:00 claim!)
            const
                gamed = comment('gamer', '2026-12-27T10:00:00Z', '/claim', {
                    id              : 5001,
                    updatedAt       : '2026-12-27T15:00:00Z',
                    userContentEdits: [
                        {diff: '/claim', editedAt: '2026-12-27T15:00:00Z'},
                        {diff: 'Nice idea!', editedAt: '2026-12-27T10:00:00Z'}
                    ],
                    userId          : 51
                }),
                honest = comment('honest-dev', '2026-12-27T12:00:00Z', '/claim', {id: 5002, userId: 52}),
                issue  = curatedIssue();

            expect(effectiveClaimTimestamp(gamed)).toMatchObject({at: '2026-12-27T15:00:00.000Z', status: 'exact'});
            expect(earlierClaim({claimant: 'gamer', comment: gamed, comments: [gamed, honest], issue, repository: REPO_FULL})?.user.login).toBe('honest-dev');
            expect(decideClaim({comment: honest, comments: [gamed, honest], issue, repoUrl: REPO_URL}).assign).toBe(true);
            expect(decideClaim({comment: gamed, comments: [gamed, honest], issue, repoUrl: REPO_URL}).assign).toBe(false);

            // 2. Typo fix on an already-valid claim preserves the original creation timestamp
            const typoFix = comment('asadalpha', '2026-12-27T17:32:24Z', 'Hey i want to claim this one\n/claim', {
                id              : 8002293969,
                updatedAt       : '2026-12-27T17:32:33Z',
                userContentEdits: [
                    {diff: 'Hey i want to claim this one\n/claim', editedAt: '2026-12-27T17:32:33Z'},
                    {diff: 'Hey i want to claim thi one\n/claim', editedAt: '2026-12-27T17:32:24Z'}
                ],
                userId          : 53
            });
            expect(effectiveClaimTimestamp(typoFix)).toMatchObject({at: '2026-12-27T17:32:24.000Z', status: 'exact'});

            // 3. Edited away from claim and back into claim uses the re-entry edit timestamp
            const toggled = comment('toggler', '2026-12-27T10:00:00Z', '/claim', {
                id              : 5004,
                updatedAt       : '2026-12-27T16:00:00Z',
                userContentEdits: [
                    {diff: '/claim', editedAt: '2026-12-27T16:00:00Z'},
                    {diff: 'Just a question', editedAt: '2026-12-27T11:00:00Z'},
                    {diff: '/claim', editedAt: '2026-12-27T10:00:00Z'}
                ],
                userId          : 54
            });
            expect(effectiveClaimTimestamp(toggled)).toMatchObject({at: '2026-12-27T16:00:00.000Z', status: 'exact'});

            // 4. Incomplete edit history returns explicit 'unknown' and fails closed on expiry & guidance
            const incomplete = comment('unknown-dev', '2026-12-27T10:00:00Z', '/claim', {editsIncomplete: true, id: 5005, userId: 55});
            expect(effectiveClaimTimestamp(incomplete).status).toBe('unknown');
            expect(evaluateClaimState({
                at        : '2026-12-29T10:00:00Z',
                claimant  : 'unknown-dev',
                comments  : [incomplete],
                events    : [{assignee: {login: 'unknown-dev'}, created_at: '2026-12-27T10:00:05Z', event: 'assigned'}],
                issue     : curatedIssue({assignees: [{id: 55, login: 'unknown-dev'}]}),
                repository: REPO_FULL
            })).toMatchObject({reason: 'incomplete-edit-history', status: 'unknown'});
            expect(decideScheduledExpiry({
                comments        : [incomplete],
                events          : [{assignee: {login: 'unknown-dev'}, created_at: '2026-12-27T10:00:05Z', event: 'assigned'}],
                issue           : curatedIssue({assignees: [{id: 55, login: 'unknown-dev'}]}),
                now             : '2026-12-29T10:00:00Z',
                openPullRequests: [],
                permissions     : {'unknown-dev': 'read'},
                repoUrl         : REPO_URL
            })).toEqual({
                releases: [],
                skipped : [{assignee: 'unknown-dev', reason: 'incomplete-edit-history'}]
            });
            expect(decideClaimHint({
                comment         : comment('curious', '2026-12-28T10:00:00Z', 'What is the repro?', {id: 5006, userId: 56}),
                comments        : [incomplete, comment('curious', '2026-12-28T10:00:00Z', 'What is the repro?', {id: 5006, userId: 56})],
                events          : [],
                issue,
                now             : '2026-12-28T10:05:00Z',
                openPullRequests: [],
                repoUrl         : REPO_URL
            })).toBeNull()
        });

        test('a delayed claim uses the latest reopen, while a historical read keeps its own cutoff', () => {
            const
                first   = comment('alice', '2026-12-27T10:00:00Z', '/claim', {id: 6011}),
                last    = {created_at: '2026-12-27T12:00:00Z', event: 'reopened'},
                prior   = {created_at: '2026-12-27T09:00:00Z', event: 'reopened'},
                fresh   = comment('alice', last.created_at, '/claim', {id: 6012}),
                options = {comments: [first, fresh], issue: curatedIssue(), repoUrl: REPO_URL};

            for (const events of [[prior, last], [last, prior]]) {
                expect(decideClaim({...options, comment: first, events})).toBeNull();
                expect(decideClaim({...options, comment: fresh, events})).toMatchObject({assign: true, commentId: fresh.id});
                expect(evaluateClaimState({...options, at: first.created_at, claimant: 'alice', events})).toMatchObject({commentId: first.id})
            }
        });

        test('release invalidates the effective claim, including when a later edit starts a new one', () => {
            const
                first   = comment('alice', '2026-12-27T10:00:00Z', '/claim', {id: 6021}),
                release = comment('alice', '2026-12-27T11:00:00Z', '/unclaim', {id: 6022}),
                event   = {created_at: release.created_at, event: 'unassigned', assignee: first.user},
                later   = '2026-12-27T12:00:00Z',
                edited  = {...first, updated_at: later, userContentEdits: [
                    {editedAt: first.created_at, diff: 'A question'},
                    {editedAt: later, diff: '/claim'}
                ]},
                decide  = (trigger, comments, events) => decideClaim({
                    comment: trigger, comments: [trigger, ...comments], events, issue: curatedIssue(), repoUrl: REPO_URL
                });

            expect(decide(first, [], [event])).toBeNull();
            expect(decide(first, [release], [])).toBeNull();
            expect(decide(first, [], [{...event, assignee: {login: 'bob'}}])).toMatchObject({assign: true});
            expect(decide(edited, [release], [event])).toMatchObject({assign: true, effectiveAt: new Date(later).toISOString()})
        });

        test('latest reopened lifecycle epoch ignores pre-reopen claims and allows fresh claims cleanly', () => {
            const
                oldClaim = comment('prior-dev', '2026-12-27T08:00:00Z', '/claim', {id: 6001, userId: 61}),
                reopened = {created_at: '2026-12-27T12:00:00Z', event: 'reopened'},
                newClaim = comment('fresh-dev', '2026-12-27T12:05:00Z', '/claim', {id: 6002, userId: 62}),
                issue    = curatedIssue();

            expect(latestReopenEpochMs([reopened], Date.parse('2026-12-27T12:05:00Z'))).toBe(Date.parse('2026-12-27T12:00:00Z'));
            expect(earlierClaim({claimant: 'fresh-dev', comment: newClaim, comments: [oldClaim, newClaim], events: [reopened], issue, repository: REPO_FULL})).toBeNull();
            expect(decideClaim({comment: newClaim, comments: [oldClaim, newClaim], events: [reopened], issue, repoUrl: REPO_URL}).assign).toBe(true);

            // Even the same user who had an accepted reply before reopen can cleanly claim again after reopen
            const oldReply = comment('github-actions[bot]', '2026-12-27T08:00:05Z', `Assigned.\n${replyMarker('prior-dev')}`, {id: 6003, type: 'Bot'});
            const reClaim  = comment('prior-dev', '2026-12-27T12:10:00Z', '/claim', {id: 6004, userId: 61});
            expect(decideClaim({comment: reClaim, comments: [oldClaim, oldReply, reClaim], events: [reopened], issue, repoUrl: REPO_URL}).assign).toBe(true)
        });
    });

    test.describe('AC-2: draft readiness, link timestamps, post-review 24h renewal vs chatter/no-op, runner queue, grandfathering, and extensions', () => {
        const
            claimAt  = '2026-12-27T10:00:00Z',
            claimCmt = comment('alice', claimAt, '/claim', {id: 7001, userId: 71}),
            assignEv = {assignee: {login: 'alice'}, created_at: '2026-12-27T10:00:10Z', event: 'assigned'},
            issue    = curatedIssue({assignees: [{id: 71, login: 'alice'}], number: 24949});

        test('draft opened at +23h marked ready and linked at +23h59m qualifies, while +24h01m or placeholder fails', () => {
            const
                draftAt     = addMs(claimAt, 23 * HOUR_MS),
                beforeLimit = addMs(claimAt, 23 * HOUR_MS + 59 * MINUTE_MS),
                afterLimit  = addMs(claimAt, 24 * HOUR_MS + 1 * MINUTE_MS),
                evalAt      = addMs(claimAt, 25 * HOUR_MS);

            // 1. Draft at +23h -> marked ready + linked at +23h59m (substantive) -> PROTECTED!
            const timelyReadyPr = substantivePr({
                author          : 'alice',
                body            : 'Resolves #24949',
                createdAt       : draftAt,
                isDraft         : false,
                timelineItems   : [{__typename: 'ReadyForReviewEvent', createdAt: beforeLimit}],
                userContentEdits: [
                    {diff: 'Resolves #24949', editedAt: beforeLimit},
                    {diff: 'WIP draft', editedAt: draftAt}
                ]
            });
            expect(evaluateClaimState({
                at: evalAt, claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [timelyReadyPr], repository: REPO_FULL
            }).status).toBe('protected-pr');

            // 2. Draft at +23h -> marked ready at +24h01m -> EXPIRED (cannot backdate)!
            const lateReadyPr = substantivePr({
                author       : 'alice',
                body         : 'Resolves #24949',
                createdAt    : draftAt,
                isDraft      : false,
                timelineItems: [{__typename: 'ReadyForReviewEvent', createdAt: afterLimit}]
            });
            expect(evaluateClaimState({
                at: evalAt, claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [lateReadyPr], repository: REPO_FULL
            }).status).toBe('expired');

            // 3. Ready PR opened at +10h WITHOUT a closing link -> edited to add one at +24h01m -> EXPIRED!
            const lateLinkPr = substantivePr({
                author          : 'alice',
                body            : 'Resolves #24949',
                createdAt       : addMs(claimAt, 10 * HOUR_MS),
                isDraft         : false,
                updatedAt       : afterLimit,
                userContentEdits: [
                    {diff: 'Resolves #24949', editedAt: afterLimit},
                    {diff: 'Unlinked branch', editedAt: addMs(claimAt, 10 * HOUR_MS)}
                ]
            });
            expect(evaluateClaimState({
                at: evalAt, claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [lateLinkPr], repository: REPO_FULL
            }).status).toBe('expired');

            // 4. Draft still in draft at +24h01m -> EXPIRED!
            const stillDraftPr = substantivePr({author: 'alice', createdAt: draftAt, isDraft: true});
            expect(evaluateClaimState({
                at: evalAt, claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [stillDraftPr], repository: REPO_FULL
            }).status).toBe('expired');

            // 5. Ready + linked at +23h59m, BUT placeholder (0 changed files / 0 diff) -> EXPIRED!
            const placeholderPr = substantivePr({
                additions    : 0,
                author       : 'alice',
                changedFiles : 0,
                createdAt    : draftAt,
                deletions    : 0,
                isDraft      : false,
                timelineItems: [{__typename: 'ReadyForReviewEvent', createdAt: beforeLimit}]
            });
            expect(evaluateClaimState({
                at: evalAt, claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [placeholderPr], repository: REPO_FULL
            }).status).toBe('expired')
        });

        test('CHANGES_REQUESTED opens a 24h response clock renewed by substantive file-changing commits, never by chatter or no-op commits', () => {
            const
                prOpenedAt = addMs(claimAt, 2 * HOUR_MS),
                rcAt       = addMs(claimAt, 10 * HOUR_MS),
                basePr     = {author: 'alice', body: 'Resolves #24949', createdAt: prOpenedAt, isDraft: false};

            // 1. Plain comment chatter + empty/no-op commit + maintainer merge sync do NOT renew -> expires at rcAt + 24h01m
            const chatterCmt = comment('alice', addMs(rcAt, 12 * HOUR_MS), 'Thanks for the review, will fix soon!', {id: 7002, userId: 71});
            const noOpPr     = substantivePr({
                ...basePr,
                commits: [
                    {commit: {additions: 0, author: {user: {login: 'alice'}}, changedFilesIfAvailable: 0, committedDate: addMs(rcAt, 14 * HOUR_MS), deletions: 0, oid: 'empty1', parents: {totalCount: 1}, pushedDate: null}},
                    {commit: {additions: 500, author: {user: {login: 'neo-fable-mnemosyne'}}, changedFilesIfAvailable: 20, committedDate: addMs(rcAt, 16 * HOUR_MS), deletions: 100, oid: 'merge1', parents: {totalCount: 2}, pushedDate: null}}
                ],
                reviews: [{author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: rcAt}]
            });

            // Within exact 24h of CHANGES_REQUESTED: still active
            expect(evaluateClaimState({
                at: addMs(rcAt, 24 * HOUR_MS), claimant: 'alice', comments: [claimCmt, chatterCmt], events: [assignEv], issue, openPullRequests: [noOpPr], repository: REPO_FULL
            }).status).toBe('review-response-active');

            // At rcAt + 24h + 1ms: review-response-expired!
            expect(evaluateClaimState({
                at: addMs(rcAt, 24 * HOUR_MS + 1), claimant: 'alice', comments: [claimCmt, chatterCmt], events: [assignEv], issue, openPullRequests: [noOpPr], repository: REPO_FULL
            })).toMatchObject({reason: 'review-response-expired', status: 'review-response-expired'});

            // 2. Substantive changed-file commit within 24h renews AND protects through slow maintainer re-review / CI / merge wait
            const fixPushAt = addMs(rcAt, 18 * HOUR_MS);
            const fixedPr   = substantivePr({
                ...basePr,
                commits: [
                    {commit: {additions: 24, author: {user: {login: 'alice'}}, changedFilesIfAvailable: 2, committedDate: fixPushAt, deletions: 6, oid: 'fix1', parents: {totalCount: 1}, pushedDate: null}}
                ],
                reviews: [{author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: rcAt}]
            });
            expect(evaluateClaimState({
                at: addMs(rcAt, 60 * HOUR_MS), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [fixedPr], repository: REPO_FULL
            })).toMatchObject({reason: 'review-response-submitted', status: 'protected-pr'});

            // 3. A subsequent CHANGES_REQUESTED review after the fix opens a fresh 24h window
            const rc2At = addMs(fixPushAt, 12 * HOUR_MS);
            const rc2Pr = substantivePr({
                ...basePr,
                commits: fixedPr.commits,
                reviews: [
                    {author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 11, state: 'CHANGES_REQUESTED', submittedAt: rc2At},
                    {author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: rcAt}
                ] // intentionally out of order!
            });
            expect(evaluateClaimState({
                at: addMs(rc2At, 24 * HOUR_MS), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [rc2Pr], repository: REPO_FULL
            }).status).toBe('review-response-active');
            expect(evaluateClaimState({
                at: addMs(rc2At, 24 * HOUR_MS + 1), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [rc2Pr], repository: REPO_FULL
            }).status).toBe('review-response-expired');

            // 4. Incremental draft rework under CHANGES_REQUESTED renews 24h on each file-changing commit, then expires if silent
            const draftReworkPr = substantivePr({
                ...basePr,
                commits      : [
                    {commit: {additions: 10, author: {user: {login: 'alice'}}, changedFilesIfAvailable: 1, committedDate: addMs(rcAt, 20 * HOUR_MS), deletions: 2, oid: 'wip1', parents: {totalCount: 1}}}
                ],
                isDraft      : true,
                reviews      : [{author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: rcAt}],
                timelineItems: [{__typename: 'ConvertToDraftEvent', createdAt: addMs(rcAt, 2 * HOUR_MS)}]
            });
            expect(evaluateClaimState({
                at: addMs(rcAt, 44 * HOUR_MS), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [draftReworkPr], repository: REPO_FULL
            }).status).toBe('review-response-active');
            expect(evaluateClaimState({
                at: addMs(rcAt, 44 * HOUR_MS + 1), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [draftReworkPr], repository: REPO_FULL
            }).status).toBe('review-response-expired')
        });

        test('grandfathering preserves pre-activation 3d promises and legacy bot replies; finite explicit maintainer extensions are honored', () => {
            // 1. Pre-activation claim (before CLAIM_24H_SINCE) keeps 3 days
            const
                preAt    = '2026-12-26T05:53:05Z',
                preClaim = comment('ThePeruCoder', preAt, '/claim', {id: 8085965864, userId: 66988321}),
                preIssue = curatedIssue({assignees: [{id: 66988321, login: 'ThePeruCoder'}], number: 25020});
            expect(Date.parse(preAt)).toBeLessThan(Date.parse(CLAIM_24H_SINCE));
            expect(evaluateClaimState({
                at: addMs(preAt, 50 * HOUR_MS), claimant: 'ThePeruCoder', comments: [preClaim], issue: preIssue, repository: REPO_FULL
            })).toMatchObject({policy: '3d-grandfathered', status: 'active'});

            // 2. Post-CLAIM_24H_SINCE claim that received an old workflow's explicit 3-day promise reply stays grandfathered (zero retroactive shortening)
            const
                legacyBotReply = comment('github-actions[bot]', addMs(claimAt, 15_000),
                    `Thanks for claiming this, @alice, and welcome! Assigned to you — you can start now.\n\nYour claim reserves this issue for 3 days (any comment here resets the clock).\n\n${replyMarker('alice')}`,
                    {id: 7010, type: 'Bot'});
            expect(evaluateClaimState({
                at: addMs(claimAt, 48 * HOUR_MS), claimant: 'alice', comments: [claimCmt, legacyBotReply], events: [assignEv], issue, repository: REPO_FULL
            })).toMatchObject({policy: '3d-grandfathered', status: 'active'});

            // 3. Finite explicit maintainer extension extends deadline to exact ISO timestamp; outside/invalid attempts ignored
            const
                extUntil       = addMs(claimAt, 60 * HOUR_MS),
                outsideAttempt = comment('alice', addMs(claimAt, 12 * HOUR_MS), `/extend-claim @alice until ${extUntil}`, {id: 7011, userId: 71}),
                invalidMaint   = comment('neo-opus-ada', addMs(claimAt, 13 * HOUR_MS), '/extend-claim @alice until indefinitely', {association: 'MEMBER', id: 7012, userId: 2}),
                validMaint     = comment('neo-opus-ada', addMs(claimAt, 14 * HOUR_MS), `/extend-claim @alice until ${extUntil} — waiting on fixture replay`, {association: 'MEMBER', id: 7013, userId: 2});

            expect(parseFiniteExtension([claimCmt, outsideAttempt, invalidMaint], {afterMs: Date.parse(claimAt), atMs: Date.parse(extUntil), login: 'alice'})).toBeNull();
            expect(parseFiniteExtension([claimCmt, validMaint], {afterMs: Date.parse(claimAt), atMs: Date.parse(extUntil), login: 'alice'})).toMatchObject({until: extUntil});

            expect(evaluateClaimState({
                at: extUntil, claimant: 'alice', comments: [claimCmt, validMaint], events: [assignEv], issue, repository: REPO_FULL
            })).toMatchObject({reason: 'finite-extension', status: 'extended'});
            expect(evaluateClaimState({
                at: addMs(extUntil, 1), claimant: 'alice', comments: [claimCmt, validMaint], events: [assignEv], issue, repository: REPO_FULL
            }).status).toBe('expired')
        });

        test("only a maintainer's review starts the response clock, never a rival's or a stranger's", () => {
            const createdAt = '2026-12-27T20:17:16Z', still = authorAssociation => evaluatePullRequestQualification(substantivePr({
                createdAt,
                reviews: [{author: {login: 'someone'}, authorAssociation, databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: addMs(createdAt, HOUR_MS)}]
            }), {atMs: Date.parse(createdAt) + 48 * HOUR_MS, issueNumber: 24949, repository: REPO_FULL}).qualified;

            expect(['MEMBER', 'OWNER', 'COLLABORATOR'].map(still)).toEqual([false, false, false]);
            expect(['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR'].map(still)).toEqual([true, true, true]);

            // End-to-end row-4 guard: rival submits CHANGES_REQUESTED on Alice's timely PR -> Alice stays protected & rival never steals custody
            const
                alicePr = substantivePr({
                    author   : 'alice',
                    createdAt: addMs(claimAt, 2 * HOUR_MS),
                    number   : 25090,
                    reviews  : [{author: {login: 'rival'}, authorAssociation: 'NONE', databaseId: 99, state: 'CHANGES_REQUESTED', submittedAt: addMs(claimAt, 3 * HOUR_MS)}]
                }),
                rivalPr = substantivePr({author: 'rival', createdAt: addMs(claimAt, 4 * HOUR_MS), number: 25091}),
                sweep   = decideScheduledExpiry({
                    claimLimits     : {rival: 1},
                    comments        : [claimCmt],
                    events          : [assignEv],
                    heldByAuthorMap : {rival: []},
                    issue,
                    now             : addMs(claimAt, 48 * HOUR_MS),
                    openPullRequests: [alicePr, rivalPr],
                    permissions     : {alice: 'read', rival: 'read'},
                    repoUrl         : REPO_URL
                });

            expect(sweep.releases).toEqual([]);
            expect(sweep.fallback).toBeUndefined();

            // Active claimant's own timely PR stays protected through CI failures or base conflicts while waiting for review
            const conflictedOwnPr = substantivePr({
                author           : 'alice',
                createdAt        : addMs(claimAt, 2 * HOUR_MS),
                mergeStateStatus : 'DIRTY',
                mergeable        : 'CONFLICTING',
                statusCheckRollup: {state: 'FAILURE'}
            });
            expect(evaluateClaimState({
                at: addMs(claimAt, 48 * HOUR_MS), claimant: 'alice', comments: [claimCmt], events: [assignEv], issue, openPullRequests: [conflictedOwnPr], repository: REPO_FULL
            }).status).toBe('protected-pr')
        })
    });

    test.describe('AC-3: post-expiry / withdrawal competing-PR fallback coordination (custody only, oldest first, no auto-merge/close)', () => {
        const
            claimAt   = '2026-12-27T10:00:00Z',
            assignAt  = '2026-12-27T10:00:10Z',
            expiredAt = addMs(claimAt, 25 * HOUR_MS),
            claimCmt  = comment('alice', claimAt, '/claim', {id: 8001, userId: 81}),
            assignEv  = {assignee: {login: 'alice'}, created_at: assignAt, event: 'assigned'},
            issue     = curatedIssue({assignees: [{id: 81, login: 'alice'}], number: 24949});

        test('selects oldest eligible high-value linked PR only after unprotected expiry; rejects unlinked, conflicting, failing-CI, draft, empty, bot, team, and over-cap PRs', () => {
            const
                unlinkedOld = substantivePr({author: 'u1', body: 'Resolves #99999', createdAt: '2026-12-27T11:00:00Z', databaseId: 100, number: 25101}),
                conflictOld = substantivePr({author: 'u2', createdAt: '2026-12-27T11:05:00Z', databaseId: 101, mergeStateStatus: 'DIRTY', mergeable: 'CONFLICTING', number: 25102}),
                failedCiOld = substantivePr({author: 'u2b', createdAt: '2026-12-27T11:06:00Z', databaseId: 1011, mergeStateStatus: 'BLOCKED', mergeable: 'MERGEABLE', number: 25112, statusCheckRollup: {state: 'FAILURE'}}),
                errorCiOld  = substantivePr({author: 'u2c', createdAt: '2026-12-27T11:07:00Z', databaseId: 1012, number: 25113, statusCheckRollup: {state: 'ERROR'}}),
                botOld      = substantivePr({author: 'dependabot[bot]', authorType: 'Bot', createdAt: '2026-12-27T11:08:00Z', databaseId: 1013, number: 25114}),
                draftOld    = substantivePr({author: 'u3', createdAt: '2026-12-27T11:10:00Z', databaseId: 102, isDraft: true, number: 25103}),
                emptyOld    = substantivePr({additions: 0, author: 'u4', changedFiles: 0, createdAt: '2026-12-27T11:15:00Z', databaseId: 103, deletions: 0, number: 25104}),
                cappedOld   = substantivePr({author: 'u5', createdAt: '2026-12-27T11:20:00Z', databaseId: 104, number: 25105}),
                teamOld     = substantivePr({author: 'maint', createdAt: '2026-12-27T11:25:00Z', databaseId: 105, number: 25106}),
                // Branch-protection review wait (`mergeStateStatus: BLOCKED` with passing checks) and `PENDING` CI are NOT blocked
                tieWinner   = substantivePr({author: 'bob', createdAt: '2026-12-27T12:00:00Z', databaseId: 200, mergeStateStatus: 'BLOCKED', mergeable: 'MERGEABLE', number: 25107, statusCheckRollup: {state: 'SUCCESS'}}),
                tieLoser    = substantivePr({author: 'carol', createdAt: '2026-12-27T12:00:00Z', databaseId: 201, mergeStateStatus: 'BLOCKED', mergeable: 'MERGEABLE', number: 25108, statusCheckRollup: {state: 'PENDING'}}),
                newerPr     = substantivePr({author: 'dan', createdAt: '2026-12-27T13:00:00Z', databaseId: 202, number: 25109});

            expect(isPullRequestBlocked(conflictOld)).toBe(true);
            expect(isPullRequestBlocked(failedCiOld)).toBe(true);
            expect(isPullRequestBlocked(errorCiOld)).toBe(true);
            expect(isPullRequestBlocked(tieWinner)).toBe(false);
            expect(isPullRequestBlocked(tieLoser)).toBe(false);

            const selection = selectCompetingPrCandidate({
                at              : expiredAt,
                claimLimits     : {bob: 1, carol: 1, dan: 1, u5: 1},
                excludeLogins   : ['alice'],
                heldByAuthorMap : {bob: [], carol: [], dan: [], u5: [24001]},
                issue,
                openPullRequests: [newerPr, tieLoser, teamOld, cappedOld, emptyOld, draftOld, botOld, errorCiOld, failedCiOld, conflictOld, unlinkedOld, tieWinner], // shuffled!
                permissions     : {bob: 'read', carol: 'none', dan: 'triage', maint: 'write', u1: 'read', u2: 'read', u2b: 'read', u2c: 'read', u3: 'read', u4: 'read', u5: 'read'},
                repository      : REPO_FULL
            });

            expect(selection.status).toBe('selected');
            expect(selection.candidate.number).toBe(25107);
            expect(selection.candidate.author).toBe('bob');
            expect(selection.eligible.map(pr => pr.number)).toEqual([25107, 25108, 25109]);
            expect(selection.rejected).toEqual(expect.arrayContaining([
                {number: 25101, reason: 'unlinked-pr'},
                {number: 25102, reason: 'blocked-pr'},
                {number: 25112, reason: 'blocked-pr'},
                {number: 25113, reason: 'blocked-pr'},
                {number: 25114, reason: 'bot-or-missing-author'},
                {number: 25103, reason: 'draft-pr'},
                {number: 25104, reason: 'not-substantive'},
                {number: 25105, reason: 'claim-cap-exceeded'},
                {number: 25106, reason: 'team-permission'}
            ]));

            // Incomplete PR history yields explicit 'unknown' with zero candidate
            const unknownSel = selectCompetingPrCandidate({
                at              : expiredAt,
                excludeLogins   : ['alice'],
                issue,
                openPullRequests: [{...tieWinner, historyIncomplete: true}],
                repository      : REPO_FULL
            });
            expect(unknownSel).toMatchObject({candidate: null, status: 'unknown'});

            // Scheduled expiry BEFORE 24h never triggers competing-PR fallback
            const whileActive = decideScheduledExpiry({
                claimLimits     : {bob: 1},
                comments        : [claimCmt],
                events          : [assignEv],
                heldByAuthorMap : {bob: []},
                issue,
                now             : addMs(claimAt, 20 * HOUR_MS),
                openPullRequests: [tieWinner],
                permissions     : {alice: 'read', bob: 'read'},
                repoUrl         : REPO_URL
            });
            expect(whileActive.releases).toEqual([]);
            expect(whileActive.fallback).toBeUndefined();

            // Scheduled expiry with incomplete standing map for a competing PR author fails closed with 'unknown' fallback
            const aliceDraftPr    = substantivePr({author: 'alice', createdAt: addMs(claimAt, 23 * HOUR_MS), isDraft: true, number: 25100});
            const unknownFallback = decideScheduledExpiry({
                claimLimits     : {bob: 1},
                comments        : [claimCmt],
                events          : [assignEv],
                heldByAuthorMap : {bob: []},
                issue,
                now             : expiredAt,
                openPullRequests: [aliceDraftPr, tieWinner, tieLoser],
                permissions     : {alice: 'read', bob: 'read', carol: 'read'},
                repoUrl         : REPO_URL
            });
            expect(unknownFallback.fallback).toMatchObject({assign: null, reason: 'incomplete-standing', status: 'unknown'});

            // Scheduled expiry AFTER unprotected 24h expiry coordinates BOTH authors truthfully with dedup markers
            const afterExpiry = decideScheduledExpiry({
                claimLimits     : {bob: 1, carol: 1},
                comments        : [claimCmt],
                events          : [assignEv],
                heldByAuthorMap : {bob: [], carol: []},
                issue,
                now             : expiredAt,
                openPullRequests: [aliceDraftPr, tieWinner, tieLoser],
                permissions     : {alice: 'read', bob: 'read', carol: 'read'},
                repoUrl         : REPO_URL
            });
            expect(afterExpiry.releases).toHaveLength(1);
            expect(afterExpiry.fallback.status).toBe('coordinate');
            expect(afterExpiry.fallback.assign).toBe('bob');
            expect(afterExpiry.fallback.notices.map(n => n.target)).toEqual(['issue', 'winner-pr', 'prior-pr']);
            for (const notice of afterExpiry.fallback.notices) {
                expect(notice.body).toMatch(/not automatically closed|without automatic closure/i)
            }
            expect(afterExpiry.fallback.notices[0].body).toContain('@alice');
            expect(afterExpiry.fallback.notices[0].body).toContain('@bob');
            expect(afterExpiry.fallback.notices[0].body).toContain(coordinationMarker({issue: 24949, pr: 25107, repo: REPO_FULL, to: 'issue'}));

            // Dedup: re-running with posted coordination notices produces zero duplicate notices
            const botIssueNotice  = comment('github-actions[bot]', expiredAt, afterExpiry.fallback.notices[0].body, {id: 8100, type: 'Bot'});
            const botWinnerNotice = comment('github-actions[bot]', expiredAt, afterExpiry.fallback.notices[1].body, {id: 8101, type: 'Bot'});
            const botPriorNotice  = comment('github-actions[bot]', expiredAt, afterExpiry.fallback.notices[2].body, {id: 8102, type: 'Bot'});
            expect(claimRecords([botIssueNotice])).toContainEqual({
                commentId: 8100, issue: 24949, kind: 'coordination', pr: 25107, repo: REPO_FULL, to: 'issue'
            });
            const rerunCoord = decideCompetingPrCoordination({
                at              : expiredAt,
                claimLimits     : {bob: 1},
                comments        : [claimCmt, botIssueNotice],
                heldByAuthorMap : {bob: []},
                issue,
                openPullRequests: [tieWinner],
                permissions     : {bob: 'read'},
                priorAuthor     : 'alice',
                priorPrComments : [botPriorNotice],
                priorPrNumber   : 25100,
                priorReason     : 'expired-24h',
                repoUrl         : REPO_URL,
                winnerPrComments: [botWinnerNotice]
            });
            expect(rerunCoord.notices).toEqual([])
        });

        test('workflow replay executes post-withdrawal competing-PR custody transfer with zero auto-merge or auto-close', async () => {
            const
                withdrawCmt    = comment('alice', '2026-12-27T14:00:00Z', '/unclaim', {id: 8202, userId: 81}),
                conflictPrNode = {
                    additions       : 42, author: {__typename: 'User', databaseId: 80, login: 'conflicted-older'}, body: 'Resolves #24949', changedFiles: 2,
                    commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: '2026-12-27T11:00:00Z',
                    databaseId      : 7000, deletions: 4, isDraft: false, mergeStateStatus: 'DIRTY', mergeable: 'CONFLICTING', merged: false, number: 25106,
                    repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    state           : 'OPEN', statusCheckRollup: {state: 'SUCCESS'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                },
                bobPrNode      = {
                    additions       : 42, author: {__typename: 'User', databaseId: 82, login: 'bob'}, body: 'Resolves #24949', changedFiles: 2,
                    commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: '2026-12-27T12:00:00Z',
                    databaseId      : 7001, deletions: 4, isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', merged: false, number: 25107,
                    repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    state           : 'OPEN', statusCheckRollup: {state: 'SUCCESS'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                },
                harness        = createResponderHarness({
                    commentsMap     : new Map([[24949, [claimCmt, withdrawCmt]], [25106, []], [25107, []]]),
                    eventsMap       : new Map([[24949, [assignEv]]]),
                    issuesMap       : new Map([[24949, curatedIssue({assignees: [{id: 81, login: 'alice'}], number: 24949})]]),
                    linkedPrNodesMap: new Map([[24949, [conflictPrNode, bobPrNode]]]),
                    permissionByUser: () => 'read'
                });

            await harness.execute('issue_comment', {action: 'created', comment: withdrawCmt, issue: {number: 24949, state: 'open'}});

            expect(harness.unassigned).toEqual([{assignees: ['alice'], issue_number: 24949, owner: 'neomjs', repo: 'neo'}]);
            expect(harness.assigned).toEqual([{assignees: ['bob'], issue_number: 24949, owner: 'neomjs', repo: 'neo'}]);
            expect(harness.mergeCalls).toEqual([]);
            expect(harness.prUpdates).toEqual([]);
            expect(harness.created.some(c => c.issue_number === 24949 && c.body.includes('Claim coordination update'))).toBe(true);
            expect(harness.created.some(c => c.issue_number === 25107 && c.body.includes('Custody grants review priority only'))).toBe(true)
        });

        test('workflow replay executes scheduled post-expiry competing-PR custody transfer cleanly and respects standing cap and failed checks', async () => {
            const
                oldClaimAt    = new Date(Date.now() - (LEGACY_CLAIM_WINDOW_DAYS + 2) * 24 * HOUR_MS).toISOString(),
                oldAssignAt   = addMs(oldClaimAt, 10_000),
                oldClaim      = comment('alice', oldClaimAt, '/claim', {id: 8301, userId: 81}),
                oldAssign     = {assignee: {login: 'alice'}, created_at: oldAssignAt, event: 'assigned'},
                failingCiNode = {
                    additions       : 30, author: {__typename: 'User', databaseId: 81, login: 'failing-ci-oldest'}, body: 'Resolves #24949', changedFiles: 2,
                    commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: addMs(oldClaimAt, HOUR_MS),
                    databaseId      : 7100, deletions: 2, isDraft: false, mergeStateStatus: 'BLOCKED', mergeable: 'MERGEABLE', merged: false, number: 25200,
                    repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    state           : 'OPEN', statusCheckRollup: {state: 'FAILURE'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                },
                cappedPrNode  = {
                    additions       : 40, author: {__typename: 'User', databaseId: 82, login: 'capped-older'}, body: 'Resolves #24949', changedFiles: 2,
                    commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: addMs(oldClaimAt, 2 * HOUR_MS),
                    databaseId      : 7101, deletions: 4, isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', merged: false, number: 25201,
                    repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    state           : 'OPEN', statusCheckRollup: {state: 'SUCCESS'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                },
                winnerPrNode  = {
                    additions       : 55, author: {__typename: 'User', databaseId: 83, login: 'eligible-next'}, body: 'Resolves #24949', changedFiles: 3,
                    commits         : {nodes: [], pageInfo: {hasPreviousPage: false}}, createdAt: addMs(oldClaimAt, 3 * HOUR_MS),
                    databaseId      : 7102, deletions: 5, isDraft: false, mergeStateStatus: 'BLOCKED', mergeable: 'MERGEABLE', merged: false, number: 25202,
                    repository      : {nameWithOwner: REPO_FULL}, reviews: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    state           : 'OPEN', statusCheckRollup: {state: 'SUCCESS'}, timelineItems: {nodes: [], pageInfo: {hasPreviousPage: false}},
                    userContentEdits: {nodes: [], pageInfo: {hasPreviousPage: false}}
                },
                harness       = createResponderHarness({
                    assignedRepoItems: ({assignee}) => assignee === 'capped-older'
                        ? [curatedIssue({number: 24001})]
                        : [],
                    commentsMap      : new Map([[24949, [oldClaim]], [25200, []], [25201, []], [25202, []]]),
                    eventsMap        : new Map([[24949, [oldAssign]]]),
                    issuesMap        : new Map([[24949, curatedIssue({assignees: [{id: 81, login: 'alice'}], number: 24949})]]),
                    linkedPrNodesMap : new Map([[24949, [failingCiNode, cappedPrNode, winnerPrNode]]]),
                    mergedCountByUser: () => 1,
                    permissionByUser : () => 'read'
                });

            await harness.execute('schedule', {});

            expect(harness.unassigned).toEqual([{assignees: ['alice'], issue_number: 24949, owner: 'neomjs', repo: 'neo'}]);
            expect(harness.assigned).toEqual([{assignees: ['eligible-next'], issue_number: 24949, owner: 'neomjs', repo: 'neo'}]);
            expect(harness.mergeCalls).toEqual([]);
            expect(harness.prUpdates).toEqual([]);
            expect(harness.created.some(c => c.issue_number === 24949 && c.body.includes('#25202'))).toBe(true);
            expect(harness.created.some(c => c.issue_number === 25202 && c.body.includes('Custody grants review priority only'))).toBe(true)
        });

        test('schema parity: every PR field read by claimResponse and claimExpiry has a live GraphQL + mapLinkedPrNode producer in claim-responder.yml', () => {
            const
                raw          = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
                workflow     = yaml.load(raw),
                script       = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
                mapMatch     = script.match(/const mapLinkedPrNode = pr => \{[\s\S]*?\n\};/),
                graphqlMatch = script.match(/closedByPullRequestsReferences\([\s\S]*?`/),
                responseSrc  = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimResponse.mjs'), 'utf8'),
                expirySrc    = fs.readFileSync(path.resolve(process.cwd(), 'buildScripts/util/claimExpiry.mjs'), 'utf8');

            expect(workflow.jobs.respond.permissions).toMatchObject({
                actions        : 'read',
                checks         : 'read',
                contents       : 'read',
                issues         : 'write',
                'pull-requests': 'write',
                statuses       : 'read'
            });
            expect(workflow.jobs.release.permissions).toMatchObject({
                actions        : 'write',
                contents       : 'read',
                issues         : 'read',
                'pull-requests': 'read'
            });
            expect(mapMatch).toBeTruthy();
            expect(graphqlMatch).toBeTruthy();

            // Run the live workflow normalizer against a complete GraphQL node to obtain the exact produced schema keys
            const mapLinkedPrNode = new Function(`${mapMatch[0]}\nreturn mapLinkedPrNode`)();
            const produced        = mapLinkedPrNode({
                additions       : 10,
                author          : {__typename: 'User', databaseId: 42, login: 'alice'},
                body            : 'Resolves #24949',
                changedFiles    : 2,
                commits         : {nodes: [{commit: {additions: 10, author: {user: {login: 'alice'}}, changedFilesIfAvailable: 2, committedDate: '2026-12-27T12:00:00Z', deletions: 1, oid: 'abc', parents: {totalCount: 1}, pushedDate: '2026-12-27T12:00:00Z'}}], pageInfo: {hasPreviousPage: true}},
                createdAt       : '2026-12-27T11:00:00Z',
                databaseId      : 7001,
                deletions       : 1,
                isDraft         : false,
                mergeStateStatus: 'CLEAN',
                mergeable       : 'MERGEABLE',
                merged          : false,
                number          : 25107,
                repository      : {nameWithOwner: REPO_FULL},
                reviews         : {nodes: [{author: {login: 'neo-opus-ada'}, authorAssociation: 'MEMBER', databaseId: 10, state: 'CHANGES_REQUESTED', submittedAt: '2026-12-27T11:30:00Z'}], pageInfo: {hasPreviousPage: false}},
                state           : 'OPEN',
                statusCheckRollup: {state: 'SUCCESS'},
                timelineItems   : {nodes: [{__typename: 'ReadyForReviewEvent', createdAt: '2026-12-27T11:10:00Z'}], pageInfo: {hasPreviousPage: false}},
                updatedAt       : '2026-12-27T12:00:00Z',
                userContentEdits: {nodes: [{diff: 'Resolves #24949', editedAt: '2026-12-27T11:00:00Z'}], pageInfo: {hasPreviousPage: false}}
            });
            const producedKeys = new Set(Object.keys(produced));

            // Extract every `pr.<field>` read across the PR qualification and competing-PR selection functions
            const extractFn = (src, name) => {
                const start = src.indexOf(`function ${name}(`);
                expect(start, `missing function ${name}`).toBeGreaterThan(-1);
                let depth = 0, opened = false;
                for (let i = start; i < src.length; i++) {
                    if (src[i] === '{') { depth++; opened = true }
                    else if (src[i] === '}') { depth--; if (opened && depth === 0) return src.slice(start, i + 1) }
                }
                throw new Error(`unterminated function ${name}`)
            };

            const prBodies = [
                extractFn(responseSrc, 'isMinimalPrStub'),
                extractFn(responseSrc, 'isPullRequestBlocked'),
                extractFn(responseSrc, 'effectivePrLinkMs'),
                extractFn(responseSrc, 'evaluatePullRequestQualification'),
                extractFn(expirySrc,   'selectCompetingPrCandidate')
            ].join('\n');

            const readPrFields = new Set([...prBodies.matchAll(/\bpr\??\.([A-Za-z_]\w*)/g)].map(m => m[1]));
            const orphanFields = [...readPrFields].filter(field => !producedKeys.has(field));
            expect(orphanFields).toEqual([]);

            // Ensure every GraphQL field required for PR, review, commit, timeline, edit, and blocked checks is selected in the query
            const gql = graphqlMatch[0];
            for (const required of [
                'databaseId', 'number', 'state', 'merged', 'isDraft',
                'mergeable', 'mergeStateStatus', 'statusCheckRollup { state }',
                'createdAt', 'updatedAt', 'body', 'changedFiles', 'additions', 'deletions',
                'author { __typename login ... on User { databaseId } }',
                'repository { nameWithOwner }',
                'nodes { editedAt diff }',
                'nodes { databaseId state submittedAt authorAssociation author { login } }',
                'committedDate', 'pushedDate', 'changedFilesIfAvailable', 'parents(first: 2) { totalCount }'
            ]) {
                expect(gql).toContain(required)
            }

            // Ensure all retired unproduced fixture flags are completely absent from PR and commit evaluation
            const commitBody = extractFn(responseSrc, 'isSubstantiveAuthorCommit');
            const retiredPr  = ['blocked', 'unrelated', 'scopeMatch', 'placeholder', 'substantive', 'sameScope', 'readyAt', 'ready_at', 'linkedAt', 'linked_at', 'ciFailedAt', 'ci_failed_at', 'ineligible'];
            for (const flag of retiredPr) {
                expect(prBodies).not.toMatch(new RegExp(`\\bpr\\??\\.${flag}\\b`))
            }
            for (const flag of ['noOp', 'empty', 'substantive', 'authorLogin', 'parentCount', 'filesChanged']) {
                expect(commitBody).not.toMatch(new RegExp(`\\bc\\??\\.${flag}\\b`))
            }
        });
    });

    test.describe('Vega uncurated /claim arm (#24978#issuecomment-8083856166 / #24463) and E-T1 workflow replay', () => {
        const uncuratedIssue = (overrides = {}) => ({
            assignees         : [],
            author_association: 'MEMBER',
            body              : 'Internal post-14.3 sitemap check.',
            created_at        : '2026-12-22T02:06:00Z',
            labels            : [{name: 'ai'}, {name: 'enhancement'}],
            number            : 24463,
            state             : 'open',
            user              : {id: 278228561, login: 'neo-opus-ada', type: 'User'},
            ...overrides
        });

        test('outside /claim on an open, unassigned ticket without a curated label gets exactly one reply and zero assignment', () => {
            const
                issue      = uncuratedIssue(),
                slashClaim = comment('asadalpha', '2026-12-27T17:32:24Z', 'Hey i want to claim this one\n/claim', {id: 8002293969, userId: 4401}),
                proseOnly  = comment('asadalpha', '2026-12-27T17:32:24Z', 'Just asking about the timeline.', {id: 8002293970, userId: 4401});

            expect(isExplicitSlashClaim(slashClaim.body)).toBe(true);
            expect(isExplicitSlashClaim(proseOnly.body)).toBe(false);

            const decision = decideClaim({
                candidates: [25014, 25015, 25016],
                comment   : slashClaim,
                comments  : [slashClaim],
                issue,
                repoUrl   : REPO_URL
            });
            expect(decision).toBeTruthy();
            expect(decision.assign).toBe(false);
            expect(decision.assignedBody).toBeUndefined();
            expect(decision.body).toContain('@asadalpha');
            expect(decision.body).toContain('a maintainer decides its scope and assignment first');
            expect(decision.body).toContain('#25014');
            expect(decision.body).toContain('<!-- claim-responder:uncurated:@asadalpha -->');

            // Exactly one reply: repeat /claim emits null
            const botReply = comment('github-actions[bot]', '2026-12-27T17:32:30Z', decision.body, {id: 8002293999, type: 'Bot'});
            const repeat   = comment('asadalpha', '2026-12-27T17:40:00Z', '/claim', {id: 8002294000, userId: 4401});
            expect(decideClaim({candidates: [25014], comment: repeat, comments: [slashClaim, botReply, repeat], issue, repoUrl: REPO_URL})).toBeNull();

            // Once a maintainer later adds a curated label, the same contributor can claim it normally
            const afterCuration = decideClaim({
                comment : repeat,
                comments: [slashClaim, botReply, repeat],
                issue   : {...issue, labels: [{name: 'help wanted'}]},
                repoUrl : REPO_URL
            });
            expect(afterCuration?.assign).toBe(true);

            // Assigned, closed, team, and bot cases get nothing
            expect(decideUncuratedClaim({comment: slashClaim, issue: uncuratedIssue({assignees: [{login: 'neo-opus-vega'}]}), repoUrl: REPO_URL})).toBeNull();
            expect(decideUncuratedClaim({comment: slashClaim, issue: uncuratedIssue({state: 'closed'}), repoUrl: REPO_URL})).toBeNull();
            expect(decideUncuratedClaim({comment: comment('neo-opus-vega', '2026-12-27T17:32:24Z', '/claim', {association: 'MEMBER'}), issue, repoUrl: REPO_URL})).toBeNull();
            expect(decideUncuratedClaim({comment: comment('bot[bot]', '2026-12-27T17:32:24Z', '/claim', {type: 'Bot'}), issue, repoUrl: REPO_URL})).toBeNull()
        });

        test('workflow if: gate admits uncurated /claim, replies once with zero assignment, and resolves edited comments via E-T1 GraphQL', async () => {
            const
                raw      = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
                workflow = yaml.load(raw),
                jobIf    = workflow.jobs.respond.if.replace(/\s+/g, ' ');

            expect(jobIf).toContain("contains(github.event.comment.body, '/claim')");
            expect(workflow.on.issue_comment).toEqual({types: ['created']});
            expect(workflow.on.pull_request_target).toEqual({types: ['opened', 'reopened', 'edited', 'closed']});

            // 1. Uncurated /claim workflow replay (replies once, zero assignment; hidden team member skipped)
            const
                issue      = uncuratedIssue(),
                slashClaim = comment('asadalpha', '2026-12-27T17:32:24Z', 'Hey i want to claim this one\n/claim', {id: 8002293969, userId: 4401}),
                harness    = createResponderHarness({
                    commentsMap     : new Map([[24463, [slashClaim]]]),
                    issuesMap       : new Map([[24463, issue]]),
                    permissionByUser: () => 'none'
                });

            await harness.execute('issue_comment', {action: 'created', comment: slashClaim, issue: {number: 24463, state: 'open'}});
            await harness.execute('issue_comment', {action: 'created', comment: slashClaim, issue: {number: 24463, state: 'open'}});
            expect(harness.assigned).toEqual([]);
            expect(harness.created).toHaveLength(1);
            expect(harness.created[0].body).toContain('a maintainer decides its scope and assignment first');
            expect(harness.created[0].body).toContain('#25014');

            const hiddenTeam = createResponderHarness({
                commentsMap     : new Map([[24463, [slashClaim]]]),
                issuesMap       : new Map([[24463, issue]]),
                permissionByUser: () => 'write'
            });
            await hiddenTeam.execute('issue_comment', {action: 'created', comment: slashClaim, issue: {number: 24463, state: 'open'}});
            expect(hiddenTeam.assigned).toEqual([]);
            expect(hiddenTeam.created).toEqual([]);

            // 2. Contract E-T1 read-time GraphQL comment edit history on untouched thin-caller sibling repo
            const
                editedOld = comment('gamer', '2026-12-27T10:00:00Z', '/claim', {
                    id       : 9501,
                    nodeId   : 'IC_kwDO_gamer',
                    updatedAt: '2026-12-27T15:00:00Z',
                    userId   : 91
                }),
                honestNew = comment('honest', '2026-12-27T12:00:00Z', '/claim', {id: 9502, userId: 92}),
                eT1       = createResponderHarness({
                    commentsMap : new Map([[1764, [editedOld, honestNew]]]),
                    editNodesMap: new Map([['IC_kwDO_gamer', {
                        databaseId      : 9501,
                        userContentEdits: {
                            nodes   : [{diff: '/claim', editedAt: '2026-12-27T15:00:00Z'}, {diff: 'Nice!', editedAt: '2026-12-27T10:00:00Z'}],
                            pageInfo: {hasPreviousPage: false}
                        }
                    }]]),
                    issuesMap   : new Map([[1764, curatedIssue({number: 1764})]])
                });

            await eT1.execute(
                'issue_comment',
                {action: 'created', comment: honestNew, issue: {number: 1764, state: 'open'}},
                {owner: 'neomjs', repo: 'neo-agent-brain'}
            );
            expect(eT1.assigned).toEqual([{assignees: ['honest'], issue_number: 1764, owner: 'neomjs', repo: 'neo-agent-brain'}]);
            expect(eT1.created).toHaveLength(1);
            expect(eT1.created[0].body).toContain('24 hours from 2026-12-27T12:00:00.000Z')
        })
    })
});
