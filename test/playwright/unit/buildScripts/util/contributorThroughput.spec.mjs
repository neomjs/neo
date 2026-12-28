import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';

import {
    MAX_REFUSALS_PER_REPO_24H,
    MAX_TICKETS_PER_ORG_24H,
    MAX_TICKETS_PER_REPO_24H,
    THROUGHPUT_WINDOW_HOURS,
    evaluateContributorThroughput,
    hasThroughputNotice,
    isRefusalBotComment,
    renderClaimThroughputRefusal,
    renderMergeThroughputNote,
    renderPrThroughputNotice,
    resolveContributorThroughput,
    throughputMarker
} from '../../../../../buildScripts/util/contributorThroughput.mjs';
import {
    claimRecords,
    decideClaim,
    decideUncuratedClaim,
    replyMarker
} from '../../../../../buildScripts/util/claimResponse.mjs';
import {
    decidePullRequestTarget,
    selectCompetingPrCandidate
} from '../../../../../buildScripts/util/claimExpiry.mjs';
import {decideClaimHint}    from '../../../../../buildScripts/util/claimGuidance.mjs';
import {decideMergeComment} from '../../../../../buildScripts/util/contributorStanding.mjs';

const
    CLAIM_WORKFLOW = path.resolve(process.cwd(), '.github/workflows/claim-responder.yml'),
    MERGE_WORKFLOW = path.resolve(process.cwd(), '.github/workflows/merge-comment.yml'),
    CONTRIBUTING   = path.resolve(process.cwd(), 'CONTRIBUTING.md'),
    REPO_URL       = 'https://github.com/neomjs/neo',
    REPO_FULL      = 'neomjs/neo',
    HOUR_MS        = 60 * 60 * 1000,
    DAY_MS         = 24 * HOUR_MS,
    addMs          = (iso, delta) => new Date(Date.parse(iso) + delta).toISOString();

const makeComment = (login, createdAt, body, {association = 'NONE', id, type = 'User', userId} = {}) => ({
    author_association: association,
    body,
    created_at        : createdAt,
    id                : id ?? Date.parse(createdAt),
    user              : {id: userId ?? (type === 'Bot' ? 1 : 9001), login, type}
});

const makeCuratedIssue = (number, overrides = {}) => ({
    assignees: [],
    labels   : [{name: 'good first issue'}, {name: 'help wanted'}],
    number,
    state    : 'open',
    user     : {id: 100, login: 'neo-gemini-maryam', type: 'User'},
    ...overrides
});

const makePr = (number, {
    author     = 'outside-dev',
    body       = '',
    created_at = '2026-12-28T10:00:00Z',
    draft      = false,
    id,
    state      = 'open',
    userId     = 7001
} = {}) => ({
    author_association: 'NONE',
    body,
    created_at,
    draft,
    id                : id ?? 500000 + number,
    number,
    state,
    user              : {id: userId, login: author, type: 'User'}
});

/**
 * @summary Multi-repository in-memory GitHub fixture running the live `claim-responder.yml` script across repositories.
 * @param {Object} [options]
 * @returns {Object}
 */
function createOrgResponderSim({
    issuesByRepo     = new Map(),
    prsByRepo        = new Map(),
    searchLag        = false,
    searchError      = null,
    searchIncomplete = false
} = {}) {
    const
        raw      = fs.readFileSync(CLAIM_WORKFLOW, 'utf8'),
        script   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
        runStep  = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
        assigned = [],
        created  = [],
        warnings = [];

    const ensureRepo = repoFull => {
        if (!issuesByRepo.has(repoFull)) issuesByRepo.set(repoFull, new Map());
        if (!prsByRepo.has(repoFull)) prsByRepo.set(repoFull, new Map());
        return {issues: issuesByRepo.get(repoFull), prs: prsByRepo.get(repoFull)}
    };

    const runEvent = async (repoFull, eventName, payload) => {
        const [owner, repo] = repoFull.split('/');
        const {issues, prs} = ensureRepo(repoFull);

        const github = {
            graphql: async (query, vars) => {
                const targetFull = `${vars.owner}/${vars.repo}`;
                const targetRepo = ensureRepo(targetFull);
                if (query.includes('ColdReadyCandidates')) {
                    const repoObj = {isPrivate: false};
                    for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                        const num = Number(m[2]);
                        const rec = targetRepo.issues.get(num);
                        repoObj[m[1]] = rec ? {
                            assignees                     : {nodes: (rec.issue.assignees || []).map(a => ({__typename: 'User', databaseId: a.id || 1, login: a.login})), pageInfo: {hasNextPage: false}},
                            author                        : {__typename: 'User', login: 'neo-gemini-maryam'},
                            authorAssociation             : 'MEMBER',
                            blockedBy                     : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                            blocking                      : {nodes: [], pageInfo: {hasNextPage: false}, totalCount: 0},
                            body                          : rec.issue.body || 'Curated issue.',
                            closedByPullRequestsReferences: {nodes: rec.linkedPrs || [], pageInfo: {hasNextPage: false}},
                            comments                      : {nodes: [], pageInfo: {hasPreviousPage: false}},
                            createdAt                     : '2026-12-26T10:00:00Z',
                            databaseId                    : 7300000000 + num,
                            labels                        : {nodes: rec.issue.labels, pageInfo: {hasNextPage: false}},
                            number                        : num,
                            state                         : rec.issue.state.toUpperCase(),
                            timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        } : null
                    }
                    return {repository: repoObj}
                }
                if (query.includes('ContributorThroughputIssues')) {
                    const repoObj = {};
                    for (const m of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                        const num = Number(m[2]);
                        const rec = targetRepo.issues.get(num);
                        repoObj[m[1]] = rec ? {
                            assignees                     : {nodes: (rec.issue.assignees || []).map(a => ({login: a.login})), pageInfo: {hasNextPage: false}},
                            closedByPullRequestsReferences: {nodes: rec.linkedPrs || [], pageInfo: {hasNextPage: false}},
                            comments                      : {
                                nodes   : (rec.comments || []).map(c => ({
                                    author    : {__typename: c.user.type === 'Bot' ? 'Bot' : 'User', login: c.user.login.replace(/\[bot\]$/, '')},
                                    body      : c.body,
                                    createdAt : c.created_at,
                                    databaseId: c.id
                                })),
                                pageInfo: {hasPreviousPage: false}
                            },
                            labels       : {nodes: rec.issue.labels, pageInfo: {hasNextPage: false}},
                            number       : num,
                            state        : rec.issue.state.toUpperCase(),
                            timelineItems: {
                                nodes   : (rec.events || []).filter(e => e.event === 'assigned' || e.event === 'unassigned').map(e => ({
                                    __typename: e.event === 'assigned' ? 'AssignedEvent' : 'UnassignedEvent',
                                    actor     : e.actor ? {__typename: e.actor.type === 'Bot' ? 'Bot' : 'User', login: e.actor.login.replace(/\[bot\]$/, '')} : {__typename: 'Bot', login: 'github-actions'},
                                    assignee  : e.assignee,
                                    createdAt : e.created_at
                                })),
                                pageInfo: {hasPreviousPage: false}
                            }
                        } : null
                    }
                    return {repository: repoObj}
                }
                const rec = targetRepo.issues.get(vars.number);
                return {
                    repository: {
                        issue: {
                            closedByPullRequestsReferences: {
                                nodes   : rec?.linkedPrs || [],
                                pageInfo: {endCursor: null, hasNextPage: false}
                            }
                        }
                    }
                }
            },
            paginate: async (fn, args) => {
                if (fn === github.rest.issues.listComments) {
                    const prRec = prs.get(args.issue_number);
                    if (prRec) return [...prRec.comments];
                    return [...(issues.get(args.issue_number)?.comments || [])]
                }
                if (fn === github.rest.issues.listEvents) return [...(issues.get(args.issue_number)?.events || [])];
                if (fn === github.rest.issues.listForRepo) {
                    const targetRepo = ensureRepo(`${args.owner}/${args.repo}`);
                    if (args.creator) {
                        return [...targetRepo.prs.values()]
                            .filter(rec => rec.pr.user.login.toLowerCase() === args.creator.toLowerCase())
                            .map(rec => ({...rec.pr, pull_request: {url: 'https://api.github.com/pr'}}))
                    }
                    if (args.assignee) {
                        return [...targetRepo.issues.values()]
                            .filter(rec => rec.issue.state === 'open' && (rec.issue.assignees || []).some(a => a.login.toLowerCase() === args.assignee.toLowerCase()))
                            .map(rec => rec.issue)
                    }
                    if (args.mentioned) {
                        return [...targetRepo.issues.values()]
                            .filter(rec => (rec.comments || []).some(c => c.user.login.toLowerCase() === args.mentioned.toLowerCase()))
                            .map(rec => rec.issue)
                    }
                    return []
                }
                if (fn === github.rest.repos.listForOrg) {
                    return [...issuesByRepo.keys()].map(slug => ({name: slug.split('/')[1], private: false}))
                }
                throw new Error('unexpected paginate call')
            },
            rest: {
                issues: {
                    addAssignees: async args => {
                        assigned.push({repo: repoFull, ...args});
                        const rec = issues.get(args.issue_number);
                        const at  = payload.comment?.created_at || payload.pull_request?.created_at || new Date().toISOString();
                        for (const login of args.assignees) {
                            if (!(rec.issue.assignees || []).some(a => a.login.toLowerCase() === login.toLowerCase())) {
                                rec.issue.assignees.push({id: 7001, login, type: 'User'});
                                rec.events.push({actor: {login: 'github-actions[bot]', type: 'Bot'}, assignee: {login}, created_at: at, event: 'assigned'})
                            }
                        }
                        return {data: rec.issue}
                    },
                    createComment: async args => {
                        created.push({repo: repoFull, ...args});
                        const at    = payload.comment?.created_at || payload.pull_request?.created_at || new Date().toISOString();
                        const entry = makeComment('github-actions[bot]', at, args.body, {id: 900000 + created.length, type: 'Bot'});
                        const prRec = prs.get(args.issue_number);
                        if (prRec) prRec.comments.push(entry);
                        else issues.get(args.issue_number).comments.push(entry);
                        return {data: entry}
                    },
                    get            : async ({issue_number}) => ({data: issues.get(issue_number).issue}),
                    listComments   : Symbol('listComments'),
                    listEvents     : Symbol('listEvents'),
                    listForRepo    : Symbol('listForRepo'),
                    removeAssignees: async () => ({data: {}}),
                    updateComment  : async args => {
                        for (const rec of issues.values()) {
                            const hit = rec.comments.find(c => c.id === args.comment_id);
                            if (hit) { hit.body = args.body; return {data: hit} }
                        }
                        return {data: {}}
                    }
                },
                repos: {
                    getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                    listForOrg                    : Symbol('listForOrg')
                },
                search: {
                    issuesAndPullRequests: async ({q}) => {
                        if (searchError && q.startsWith('org:')) throw searchError;
                        if (searchIncomplete && q.startsWith('org:')) {
                            return {data: {incomplete_results: true, items: [], total_count: 0}}
                        }
                        if (q.startsWith('org:')) {
                            if (q.includes('is:merged')) return {data: {incomplete_results: false, items: [], total_count: 0}};
                            if (searchLag) return {data: {incomplete_results: false, items: [], total_count: 0}};
                            if (q.includes('is:pr')) {
                                const login = (q.match(/author:(\S+)/)?.[1] || '').toLowerCase();
                                const since = Date.parse(q.match(/created:>=(\S+)/)?.[1] || '1970-01-01T00:00:00Z');
                                const items = [];
                                for (const [slug, map] of prsByRepo.entries()) {
                                    for (const {pr} of map.values()) {
                                        if (pr.user.login.toLowerCase() === login && Date.parse(pr.created_at) >= since) {
                                            items.push({...pr, repository_url: `https://api.github.com/repos/${slug}`})
                                        }
                                    }
                                }
                                return {data: {incomplete_results: false, items, total_count: items.length}}
                            }
                            if (q.includes('assignee:')) {
                                const login = (q.match(/assignee:(\S+)/)?.[1] || '').toLowerCase();
                                const items = [];
                                for (const [slug, map] of issuesByRepo.entries()) {
                                    for (const {issue} of map.values()) {
                                        if (issue.state === 'open' && (issue.assignees || []).some(a => a.login.toLowerCase() === login)) {
                                            items.push({...issue, repository_url: `https://api.github.com/repos/${slug}`})
                                        }
                                    }
                                }
                                return {data: {incomplete_results: false, items, total_count: items.length}}
                            }
                            if (q.includes('commenter:')) {
                                const login = (q.match(/commenter:(\S+)/)?.[1] || '').toLowerCase();
                                const since = Date.parse(q.match(/updated:>=(\S+)/)?.[1] || '1970-01-01T00:00:00Z');
                                const items = [];
                                for (const [slug, map] of issuesByRepo.entries()) {
                                    for (const {comments, issue} of map.values()) {
                                        if (comments.some(c => c.user.login.toLowerCase() === login && Date.parse(c.created_at) >= since)) {
                                            items.push({...issue, repository_url: `https://api.github.com/repos/${slug}`})
                                        }
                                    }
                                }
                                return {data: {incomplete_results: false, items, total_count: items.length}}
                            }
                        }
                        const free = [...issues.values()]
                            .filter(rec => rec.issue.state === 'open' && (rec.issue.assignees || []).length === 0)
                            .map(rec => ({number: rec.issue.number}));
                        return {data: {incomplete_results: false, items: free, total_count: free.length}}
                    }
                }
            }
        };

        const prev = process.env.GITHUB_WORKSPACE;
        process.env.GITHUB_WORKSPACE = process.cwd();
        try {
            await runStep(github, {eventName, payload, repo: {owner, repo}}, {info: () => {}, warning: msg => warnings.push(msg)})
        } finally {
            if (prev === undefined) delete process.env.GITHUB_WORKSPACE;
            else process.env.GITHUB_WORKSPACE = prev
        }
    };

    return {assigned, created, ensureRepo, runEvent, warnings}
}

test.describe('external contributor rolling 24h ticket-day throughput guard (#25420 / #24965)', () => {
    test('enforces 1 ticket/repo/24h and 3 tickets/org/24h, exact time boundaries, and multi-slot nextEligibleAt math', () => {
        expect(MAX_TICKETS_PER_REPO_24H).toBe(1);
        expect(MAX_TICKETS_PER_ORG_24H).toBe(3);
        expect(MAX_REFUSALS_PER_REPO_24H).toBe(2);
        expect(THROUGHPUT_WINDOW_HOURS).toBe(24);

        const t0 = '2026-12-27T10:00:00.000Z';

        // 1. 1st ticket in neo allowed; 2nd ticket in neo refused, while 1st ticket in brain stays allowed
        const zero = evaluateContributorThroughput({at: t0, mode: 'claim', repository: 'neomjs/neo'});
        expect(zero).toMatchObject({allowed: true, atCeiling: false, orgCount: 0, repoCount: 0, status: 'ok'});

        const oneInNeo = evaluateContributorThroughput({
            at        : addMs(t0, HOUR_MS),
            mode      : 'claim',
            recentPrs : [{createdAt: t0, number: 25401, repository: 'neomjs/neo', state: 'open'}],
            repository: 'neomjs/neo'
        });
        expect(oneInNeo).toMatchObject({
            allowed       : false,
            atCeiling     : true,
            nextEligibleAt: addMs(t0, DAY_MS),
            orgAtCap      : false,
            orgCount      : 1,
            repoAtCap     : true,
            repoCount     : 1
        });

        const spillToBrain = evaluateContributorThroughput({
            at        : addMs(t0, HOUR_MS),
            mode      : 'claim',
            recentPrs : [{createdAt: t0, number: 25401, repository: 'neomjs/neo', state: 'open'}],
            repository: 'neomjs/neo-agent-brain'
        });
        expect(spillToBrain).toMatchObject({allowed: true, atCeiling: false, orgCount: 1, repoCount: 0});

        // 2. 3 tickets across 3 repos blocks 4th repo at org cap; exact nextEligibleAt = max(repoNext, orgNext)
        const threeRepos = [
            {createdAt: '2026-12-27T08:00:00Z', number: 101, repository: 'neomjs/neo-agent-brain', state: 'merged'},
            {createdAt: '2026-12-27T09:00:00Z', number: 102, repository: 'neomjs/neo-agent-institution', state: 'closed'},
            {createdAt: '2026-12-27T12:00:00Z', number: 103, repository: 'neomjs/neo', state: 'open', isDraft: true}
        ];

        const fourthRepo = evaluateContributorThroughput({
            at        : '2026-12-27T13:00:00Z',
            mode      : 'claim',
            recentPrs : threeRepos,
            repository: 'neomjs/devindex'
        });
        expect(fourthRepo).toMatchObject({
            allowed       : false,
            nextEligibleAt: '2026-12-28T08:00:00.000Z',
            orgAtCap      : true,
            orgCount      : 3,
            repoAtCap     : false,
            repoCount     : 0
        });

        const backToNeo = evaluateContributorThroughput({
            at        : '2026-12-27T13:00:00Z',
            mode      : 'claim',
            recentPrs : threeRepos,
            repository: 'neomjs/neo'
        });
        expect(backToNeo).toMatchObject({
            allowed       : false,
            nextEligibleAt: '2026-12-28T12:00:00.000Z',
            orgAtCap      : true,
            repoAtCap     : true
        });

        // 3. Rolling 24h boundary: 23h59m59.999s is still active; exact +24h00m00.000s has rolled off
        const justBefore = evaluateContributorThroughput({
            at        : addMs(t0, DAY_MS - 1),
            mode      : 'claim',
            recentPrs : [{createdAt: t0, number: 25401, repository: 'neomjs/neo'}],
            repository: 'neomjs/neo'
        });
        expect(justBefore.allowed).toBe(false);

        const exactRollOff = evaluateContributorThroughput({
            at        : addMs(t0, DAY_MS),
            mode      : 'claim',
            recentPrs : [{createdAt: t0, number: 25401, repository: 'neomjs/neo'}],
            repository: 'neomjs/neo'
        });
        expect(exactRollOff).toMatchObject({allowed: true, atCeiling: false, orgCount: 0, repoCount: 0});

        // 4. Fourth pull request in devindex -> reviewEligibleAt clears once oldest rolls off, orgNextEligibleAt after second, repo/combined after fourth
        const pr4     = {createdAt: '2026-12-27T14:00:00Z', number: 104, repository: 'neomjs/devindex'};
        const pr4Eval = evaluateContributorThroughput({
            at          : pr4.createdAt,
            mode        : 'pr',
            recentPrs   : threeRepos,
            repository  : 'neomjs/devindex',
            triggeringPr: pr4
        });
        expect(pr4Eval).toMatchObject({
            allowed           : false,
            nextEligibleAt    : '2026-12-28T14:00:00.000Z',
            orgCount          : 4,
            orgNextEligibleAt : '2026-12-28T09:00:00.000Z',
            overLimit         : true,
            repoCount         : 1,
            repoNextEligibleAt: '2026-12-28T14:00:00.000Z',
            reviewEligibleAt  : '2026-12-28T08:00:00.000Z'
        })
    });

    test('converts claimed reservation 1-to-1 without double-charging, catches duplicate PRs on one issue, and exempts edits/reopens/manual assignments', () => {
        const claimAt = '2026-12-28T01:00:00Z';

        // 1. Accepted claim + timely linked pull request count as one ticket (no double-charge, not over limit)
        const linkedPr = {
            createdAt         : '2026-12-28T02:00:00Z',
            linkedIssueNumbers: [25387],
            number            : 25416,
            repository        : 'neomjs/neo'
        };
        const converted = evaluateContributorThroughput({
            at          : linkedPr.createdAt,
            mode        : 'pr',
            recentClaims: [{effectiveAt: claimAt, issueNumber: 25387, repository: 'neomjs/neo'}],
            recentPrs   : [linkedPr],
            repository  : 'neomjs/neo',
            triggeringPr: linkedPr
        });
        expect(converted).toMatchObject({allowed: true, orgCount: 1, overLimit: false, repoCount: 1});

        // 2. A second distinct pull request referencing the same issue cannot reuse an already-converted claim slot -> 2 > 1
        const duplicatePr = {
            createdAt         : '2026-12-28T02:05:00Z',
            linkedIssueNumbers: [25387],
            number            : 25417,
            repository        : 'neomjs/neo'
        };
        const dupEval = evaluateContributorThroughput({
            at          : duplicatePr.createdAt,
            mode        : 'pr',
            recentClaims: [{effectiveAt: claimAt, issueNumber: 25387, repository: 'neomjs/neo'}],
            recentPrs   : [linkedPr, duplicatePr],
            repository  : 'neomjs/neo',
            triggeringPr: duplicatePr
        });
        expect(dupEval).toMatchObject({allowed: false, overLimit: true, repoCount: 2});

        // 3. Reopening / editing an older PR (>24h ago) is exempt from PR over-limit notice
        const oldPr     = {createdAt: '2026-12-25T10:00:00Z', number: 25100, repository: 'neomjs/neo'};
        const reopenOld = evaluateContributorThroughput({
            at          : '2026-12-28T10:00:00Z',
            mode        : 'pr',
            recentPrs   : [oldPr, {createdAt: '2026-12-28T09:00:00Z', number: 25416, repository: 'neomjs/neo'}],
            repository  : 'neomjs/neo',
            triggeringPr: oldPr
        });
        expect(reopenOld).toMatchObject({allowed: true, claimAllowed: false, exempt: true, overLimit: false, reason: 'outside-rolling-window'});

        // 4. Same PR appearing in both Search and REST (same id & number) never double-counts
        const samePrTwice = evaluateContributorThroughput({
            at          : '2026-12-28T03:00:00Z',
            mode        : 'pr',
            recentPrs   : [{...linkedPr, id: 888111}, {...linkedPr, id: 888111}],
            repository  : 'neomjs/neo',
            triggeringPr: {...linkedPr, id: 888111}
        });
        expect(samePrTwice).toMatchObject({allowed: true, orgCount: 1, overLimit: false, repoCount: 1});

        // 5. Manual maintainer assignment never spends a ticket-day slot (neither as claim nor as its linked PR)
        const manualPr = {
            createdAt         : '2026-12-28T03:00:00Z',
            linkedIssueNumbers: [25500],
            number            : 25510,
            repository        : 'neomjs/neo'
        };
        const manualEval = evaluateContributorThroughput({
            at                  : manualPr.createdAt,
            manualAssignedIssues: [{issueNumber: 25500, repository: 'neomjs/neo'}],
            mode                : 'pr',
            recentPrs           : [{createdAt: '2026-12-28T01:00:00Z', number: 25416, repository: 'neomjs/neo'}, manualPr],
            repository          : 'neomjs/neo',
            triggeringPr        : manualPr
        });
        expect(manualEval).toMatchObject({allowed: true, exempt: true, overLimit: false, reason: 'manual-maintainer-assignment', repoCount: 1})
    });

    test('fails closed on unknown/incomplete history and suppresses curated-start invitations across every surface', () => {
        const unknown = evaluateContributorThroughput({
            at           : '2026-12-28T10:00:00Z',
            complete     : false,
            repository   : 'neomjs/neo',
            unknownReason: 'org-pr-search-failed'
        });
        expect(unknown).toMatchObject({allowed: false, status: 'unknown', unknown: true});

        const ceiling = evaluateContributorThroughput({
            at        : '2026-12-28T10:00:00Z',
            mode      : 'claim',
            recentPrs : [{createdAt: '2026-12-28T04:00:00Z', number: 25416, repository: 'neomjs/neo'}],
            repository: 'neomjs/neo'
        });
        expect(ceiling.allowed).toBe(false);

        const claim     = makeComment('grinder', '2026-12-28T10:00:00Z', '/claim', {id: 901});
        const free      = makeCuratedIssue(25354);
        const taken     = makeCuratedIssue(25387, {assignees: [{id: 500, login: 'musatoktas'}]});
        const uncurated = makeCuratedIssue(25999, {labels: [{name: 'bug'}]});

        // 1. Free curated issue refused at ceiling with nextEligibleAt and ZERO curated-start links
        const freeRefusal = decideClaim({
            candidates: [25355, 25356],
            comment   : claim,
            comments  : [claim],
            issue     : free,
            repoUrl   : REPO_URL,
            throughput: {
                ...ceiling,
                refusalBody: renderClaimThroughputRefusal({
                    claimant      : 'grinder',
                    commentId     : claim.id,
                    nextEligibleAt: ceiling.nextEligibleAt,
                    repoAtCap     : true,
                    repoUrl       : REPO_URL
                })
            }
        });
        expect(freeRefusal.assign).toBe(false);
        expect(freeRefusal.body).toContain('2026-12-29T04:00:00.000Z');
        expect(freeRefusal.body).not.toContain('#25355');
        expect(freeRefusal.body).not.toContain('Comment on one to claim it');

        // 2. Already-taken curated issue refused at ceiling with zero curated-start invitations
        const takenRefusal = decideClaim({
            candidates: [25354, 25356, 25357],
            comment   : claim,
            comments  : [claim],
            issue     : taken,
            repoUrl   : REPO_URL,
            throughput: {...ceiling, inlineNote: 'You have reached our rolling 24-hour limit. Next slot after 2026-12-29T04:00:00.000Z.'}
        });
        expect(takenRefusal.assign).toBe(false);
        expect(takenRefusal.body).toContain('musatoktas');
        expect(takenRefusal.body).not.toContain('#25354');
        expect(takenRefusal.body).not.toContain('Comment on one to claim it');

        // 3. Uncurated /claim at ceiling omits curated-start list; silenced after 2 refusals
        const uncuratedAtCap = decideUncuratedClaim({
            candidates: [25354, 25356],
            comment   : claim,
            comments  : [claim],
            issue     : uncurated,
            repoUrl   : REPO_URL,
            throughput: {...ceiling, inlineNote: 'Rolling 24-hour limit reached.'}
        });
        expect(uncuratedAtCap.body).not.toContain('#25354');
        expect(decideUncuratedClaim({
            candidates: [25354],
            comment   : claim,
            comments  : [claim],
            issue     : uncurated,
            repoUrl   : REPO_URL,
            throughput: {...ceiling, refusalsSilenced: true}
        })).toBeNull();

        // 4. Unknown history refuses claim with maintainer escalation path and ZERO curated-start invites
        const unknownRefusal = decideClaim({
            candidates: [25355],
            comment   : claim,
            comments  : [claim],
            issue     : free,
            repoUrl   : REPO_URL,
            throughput: {
                ...unknown,
                refusalBody: renderClaimThroughputRefusal({claimant: 'grinder', commentId: claim.id, repoUrl: REPO_URL, unknown: true})
            }
        });
        expect(unknownRefusal.assign).toBe(false);
        expect(unknownRefusal.body).toContain('wait for a maintainer');
        expect(unknownRefusal.body).not.toContain('#25355');

        // 5. Claim guidance hint is silent at ceiling and unknown
        const nonClaim = makeComment('grinder', '2026-12-28T10:00:00Z', 'hello there', {id: 902});
        expect(decideClaimHint({
            comment: nonClaim, comments: [nonClaim], events: [], issue: free,
            now    : '2026-12-28T10:01:00Z', openPullRequests: [], repoUrl: REPO_URL, throughput: ceiling
        })).toBeNull();
        expect(decideClaimHint({
            comment: nonClaim, comments: [nonClaim], events: [], issue: free,
            now    : '2026-12-28T10:01:00Z', openPullRequests: [], repoUrl: REPO_URL, throughput: unknown
        })).toBeNull();

        // 6. PR target overlap suppresses curated alternatives & blocks auto-assign on overLimit/unknown
        const pr      = makePr(25450, {author: 'grinder', body: 'Resolves #25387'});
        const overlap = decidePullRequestTarget({
            candidates : [25354, 25356],
            issue      : taken,
            pullRequest: pr,
            repoUrl    : REPO_URL,
            throughput : {...ceiling, overLimit: true}
        });
        expect(overlap.assign).toBe(false);
        expect(overlap.prNotice).not.toContain('#25354');
        expect(overlap.prNotice).not.toContain('unclaimed issue to start on');

        expect(decidePullRequestTarget({
            issue      : free,
            pullRequest: makePr(25451, {author: 'grinder', body: 'Resolves #25354'}),
            repoUrl    : REPO_URL,
            throughput : unknown
        })).toEqual({assign: false});

        // 7. Competing-PR fallback fails closed on unknown throughput and skips overLimit authors
        const cand = {
            additions   : 10, author: 'grinder', authorType: 'User', body: 'Resolves #25354',
            changedFiles: 1, createdAt: '2026-12-28T05:00:00Z', databaseId: 1, deletions: 2,
            isDraft     : false, number: 25451, repository: REPO_FULL, state: 'OPEN'
        };
        expect(selectCompetingPrCandidate({
            at         : '2026-12-28T10:00:00Z', issue: free, openPullRequests: [cand], repository: REPO_FULL,
            throughputs: {grinder: unknown}
        }).status).toBe('unknown');
        expect(selectCompetingPrCandidate({
            at         : '2026-12-28T10:00:00Z', issue: free, openPullRequests: [cand], repository: REPO_FULL,
            throughputs: {grinder: {...ceiling, overLimit: true}}
        })).toMatchObject({candidate: null, status: 'none'});

        // 8. Merge comment suppresses Next curated invitation at ceiling (replaces with note) and omits on unknown
        const mergedPr = {
            author_association: 'CONTRIBUTOR',
            merged            : true,
            merged_at         : '2026-12-28T10:00:00Z',
            number            : 25416,
            user              : {id: 7001, login: 'grinder', type: 'User'}
        };
        const atCapMerge = decideMergeComment({
            at          : '2026-12-28T10:00:00Z',
            candidates  : [{assignees: [], blockedBy: [], body: 'ok', comments: [], events: [], labels: [{name: 'good first issue'}], number: 25354, openPullRequests: [], repository: REPO_FULL, state: 'open'}],
            mergedBefore: 2,
            pullRequest : mergedPr,
            repoUrl     : REPO_URL,
            throughput  : {atCeiling: true, note: renderMergeThroughputNote(ceiling)}
        });
        expect(atCapMerge.body).toContain('**Rolling 24-hour limit:**');
        expect(atCapMerge.body).toContain('2026-12-29T04:00:00.000Z');
        expect(atCapMerge.body).not.toContain('**Next, if you want one:**');
        expect(atCapMerge.body).not.toContain('#25354');

        const unknownMerge = decideMergeComment({
            at          : '2026-12-28T10:00:00Z',
            candidates  : [{assignees: [], blockedBy: [], body: 'ok', comments: [], events: [], labels: [{name: 'good first issue'}], number: 25354, openPullRequests: [], repository: REPO_FULL, state: 'open'}],
            mergedBefore: 2,
            pullRequest : mergedPr,
            repoUrl     : REPO_URL,
            throughput  : {unknown: true}
        });
        expect(unknownMerge.body).not.toContain('**Next, if you want one:**');
        expect(unknownMerge.body).not.toContain('#25354');

        // 9. Throughput marker round-trips through claimRecords and hasThroughputNotice
        const prNotice = renderPrThroughputNotice({
            author          : 'grinder',
            prNumber        : 25450,
            repo            : REPO_FULL,
            repoUrl         : REPO_URL,
            reviewEligibleAt: '2026-12-29T04:00:00.000Z'
        });
        expect(prNotice).toContain(throughputMarker({pr: 25450, repo: REPO_FULL}));
        expect(prNotice).toContain('this pull request stays open');
        expect(prNotice).toContain('2026-12-29T04:00:00.000Z');
        expect(prNotice).not.toContain('Comment on one to claim it');
        const botNote = makeComment('github-actions[bot]', '2026-12-28T10:00:05Z', prNotice, {type: 'Bot'});
        expect(claimRecords([botNote])).toEqual([{commentId: botNote.id, kind: 'throughput', pr: 25450, repo: REPO_FULL}]);
        expect(hasThroughputNotice([botNote], REPO_FULL, 25450)).toBe(true);
        expect(isRefusalBotComment(makeComment('github-actions[bot]', '2026-12-28T10:00:05Z', freeRefusal.body, {type: 'Bot'}), 'grinder')).toBe(true)
    });

    test('real-day replay (#24965): 43 claims across 6 repositories end in <=1 accepted/repo, <=3 overall, and <=2 refusals/repo', async () => {
        const
            sim   = createOrgResponderSim(),
            repos = [
                'neomjs/neo',
                'neomjs/neo-agent-brain',
                'neomjs/neo-agent-institution',
                'neomjs/devindex',
                'neomjs/create-app',
                'neomjs/neo-agent-skills'
            ],
            // Distribution mirroring 27 Dec 10:40 UTC -> 28 Dec 10:08 UTC (43 claims across 6 repos, 9 on already-held tickets)
            plan  = [
                ...Array.from({length: 16}, (_, i) => ({held: i < 4, num: 25300 + i, repo: repos[0]})),
                ...Array.from({length: 7},  (_, i) => ({held: i < 2, num: 2800 + i,  repo: repos[1]})),
                ...Array.from({length: 6},  (_, i) => ({held: i < 1, num: 1350 + i,  repo: repos[2]})),
                ...Array.from({length: 5},  (_, i) => ({held: i < 1, num: 270 + i,   repo: repos[3]})),
                ...Array.from({length: 5},  (_, i) => ({held: i < 1, num: 90 + i,    repo: repos[4]})),
                ...Array.from({length: 4},  (_, i) => ({held: false, num: 620 + i,   repo: repos[5]}))
            ];

        expect(plan).toHaveLength(43);
        expect(plan.filter(p => p.held)).toHaveLength(9);

        const startMs = Date.parse('2026-12-27T10:40:00Z');
        const stepMs  = Math.floor((Date.parse('2026-12-28T10:08:00Z') - startMs) / 43);

        for (let i = 0; i < plan.length; i++) {
            const {held, num, repo} = plan[i];
            const bucket            = sim.ensureRepo(repo);
            bucket.issues.set(num, {
                comments : [],
                events   : [],
                issue    : makeCuratedIssue(num, held ? {assignees: [{id: 500 + i, login: `holder-${i}`}]} : {}),
                linkedPrs: []
            });

            const ts    = new Date(startMs + i * stepMs).toISOString();
            const claim = makeComment('grinder-bot', ts, '/claim', {id: 810000 + i, userId: 77777});
            bucket.issues.get(num).comments.push(claim);

            await sim.runEvent(repo, 'issue_comment', {action: 'created', comment: claim, issue: {number: num, state: 'open'}})
        }

        // Verify per-repo and org-wide invariants
        const acceptedByRepo = new Map();
        for (const a of sim.assigned) {
            acceptedByRepo.set(a.repo, (acceptedByRepo.get(a.repo) || 0) + 1)
        }
        const refusalsByRepo = new Map();
        for (const c of sim.created) {
            const isAccept = c.body.includes('Assigned to you');
            if (!isAccept) {
                refusalsByRepo.set(c.repo, (refusalsByRepo.get(c.repo) || 0) + 1);
                // Every refusal once at cap carries zero curated-start invitations
                if (c.body.includes('rolling 24-hour limit') || c.body.includes('rolling 24 hours')) {
                    expect(c.body).not.toContain('Comment on one to claim it')
                }
            }
        }

        expect(sim.assigned.length).toBeLessThanOrEqual(3);
        expect(sim.assigned.length).toBe(3);
        for (const repo of repos) {
            expect(acceptedByRepo.get(repo) || 0, `accepted in ${repo}`).toBeLessThanOrEqual(1);
            expect(refusalsByRepo.get(repo) || 0, `refusals in ${repo}`).toBeLessThanOrEqual(2)
        }
        // Total bot replies = 3 accepted + at most 12 refusals (2/repo * 6 repos), never 43!
        expect(sim.created.length).toBeLessThanOrEqual(15)
    });

    test('live workflow PR over limit stays open with one deduplicated sentence (even without Resolves), preserves existing custody, and handles simultaneous delivery truthfully', async () => {
        // 1. Second pull request in neomjs/neo without any closing keyword still gets one deduplicated polite sentence and stays open
        const sim = createOrgResponderSim();
        const neo = sim.ensureRepo('neomjs/neo');
        neo.issues.set(25400, {comments: [], events: [], issue: makeCuratedIssue(25400), linkedPrs: []});
        neo.issues.set(25401, {comments: [], events: [], issue: makeCuratedIssue(25401), linkedPrs: []});

        const pr1 = makePr(25501, {author: 'alice', body: 'Resolves #25400', created_at: '2026-12-28T01:00:00Z'});
        neo.prs.set(25501, {comments: [], pr: pr1});
        await sim.runEvent('neomjs/neo', 'pull_request_target', {action: 'opened', pull_request: pr1});
        expect(sim.assigned).toHaveLength(1);
        expect(sim.created).toEqual([]);

        // 2nd PR in neo with NO close target -> one sentence with exact reviewEligibleAt, zero auto-assign, deduplicated on redelivery
        const pr2 = makePr(25502, {author: 'alice', body: 'Extra unlinked patch', created_at: '2026-12-28T02:00:00Z'});
        neo.prs.set(25502, {comments: [], pr: pr2});
        await sim.runEvent('neomjs/neo', 'pull_request_target', {action: 'opened', pull_request: pr2});
        await sim.runEvent('neomjs/neo', 'pull_request_target', {action: 'opened', pull_request: pr2});
        expect(sim.created).toHaveLength(1);
        expect(sim.created[0].issue_number).toBe(25502);
        expect(sim.created[0].body).toContain('this pull request stays open');
        expect(sim.created[0].body).toContain('2026-12-29T01:00:00.000Z');
        expect(sim.created[0].body).not.toContain('Comment on one to claim it');

        // Third pull request targeting another free curated issue -> zero auto-assignment, existing custody untouched
        const pr3 = makePr(25503, {author: 'alice', body: 'Resolves #25401', created_at: '2026-12-28T03:00:00Z'});
        neo.prs.set(25503, {comments: [], pr: pr3});
        await sim.runEvent('neomjs/neo', 'pull_request_target', {action: 'opened', pull_request: pr3});
        expect(sim.assigned).toHaveLength(1);
        expect(neo.issues.get(25400).issue.assignees.map(a => a.login)).toEqual(['alice']);
        expect(neo.issues.get(25401).issue.assignees).toEqual([]);

        // 2. Simultaneous same-repo burst with lagging Search index: strongly-consistent current-repo read blocks 2nd claim
        const sameRepoBurst = createOrgResponderSim({searchLag: true});
        const neoBurst      = sameRepoBurst.ensureRepo('neomjs/neo');
        neoBurst.issues.set(25601, {comments: [], events: [], issue: makeCuratedIssue(25601), linkedPrs: []});
        neoBurst.issues.set(25602, {comments: [], events: [], issue: makeCuratedIssue(25602), linkedPrs: []});
        const c1 = makeComment('racer', '2026-12-28T05:00:00Z', '/claim', {id: 8201, userId: 8001});
        const c2 = makeComment('racer', '2026-12-28T05:00:01Z', '/claim', {id: 8202, userId: 8001});
        neoBurst.issues.get(25601).comments.push(c1);
        neoBurst.issues.get(25602).comments.push(c2);
        await sameRepoBurst.runEvent('neomjs/neo', 'issue_comment', {action: 'created', comment: c1, issue: {number: 25601, state: 'open'}});
        await sameRepoBurst.runEvent('neomjs/neo', 'issue_comment', {action: 'created', comment: c2, issue: {number: 25602, state: 'open'}});
        expect(sameRepoBurst.assigned.map(a => a.issue_number)).toEqual([25601]);

        // 3. Cross-repo simultaneous claims during Search lag (truthful non-atomicity): two distinct repos with lagging
        //    Search do not share a lock, so both repo-local 1/repo slots can admit simultaneously, while a subsequent
        //    check once Search indexes catches org count honestly without retroactively unassigning existing custody.
        const crossLag = createOrgResponderSim({searchLag: true});
        for (const [repo, num, id] of [['neomjs/neo', 25701, 8301], ['neomjs/devindex', 290, 8302]]) {
            const b = crossLag.ensureRepo(repo);
            const c = makeComment('multi', '2026-12-28T06:00:00Z', '/claim', {id, userId: 8002});
            b.issues.set(num, {comments: [c], events: [], issue: makeCuratedIssue(num), linkedPrs: []});
            await crossLag.runEvent(repo, 'issue_comment', {action: 'created', comment: c, issue: {number: num, state: 'open'}})
        }
        expect(crossLag.assigned).toHaveLength(2);
    });

    test('resolveContributorThroughput handles HTTP 422 unsearchable-user repo scan fallback and fails closed on GraphQL/search truncation', async () => {
        const error422 = Object.assign(new Error('Validation Failed: The listed users cannot be searched.'), {status: 422});

        // 1. 422 fallback discovers 1 recent PR via public org scan and enforces 1/repo/24h cleanly
        const fallbackGithub = {
            graphql : async () => ({repository: {}}),
            paginate: async (fn, args) => {
                if (fn === fallbackGithub.rest.repos.listForOrg) return [{name: 'neo', private: false}, {name: 'devindex', private: false}];
                if (fn === fallbackGithub.rest.issues.listForRepo) {
                    if (args.repo === 'neo' && args.creator === 'hidden-dev') {
                        return [{body: '', created_at: '2026-12-28T04:00:00Z', draft: false, id: 991, number: 25499, pull_request: {}, state: 'open'}]
                    }
                    return []
                }
                return []
            },
            rest: {
                issues: {listForRepo: Symbol('listForRepo')},
                repos : {listForOrg: Symbol('listForOrg')},
                search: {issuesAndPullRequests: async () => { throw error422 }}
            }
        };

        const resolved422 = await resolveContributorThroughput({
            at    : '2026-12-28T10:00:00Z',
            github: fallbackGithub,
            login : 'hidden-dev',
            mode  : 'claim',
            owner : 'neomjs',
            repo  : 'neo'
        });
        expect(resolved422).toMatchObject({
            allowed       : false,
            nextEligibleAt: '2026-12-29T04:00:00.000Z',
            orgCount      : 1,
            repoAtCap     : true,
            repoCount     : 1,
            status        : 'ok'
        });

        // 2. Truncated Search (total_count > items.length) and GraphQL comment truncation both fail closed to unknown
        const truncSearch = await resolveContributorThroughput({
            at    : '2026-12-28T10:00:00Z',
            github: {
                paginate: async () => [],
                rest    : {
                    issues: {listForRepo: Symbol('listForRepo')},
                    search: {issuesAndPullRequests: async () => ({data: {incomplete_results: false, items: [], total_count: 5}})}
                }
            },
            login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
        });
        expect(truncSearch).toMatchObject({allowed: false, status: 'unknown', unknown: true});

        const truncGraphql = await resolveContributorThroughput({
            at                 : '2026-12-28T10:00:00Z',
            currentRepoAssigned: [{labels: [{name: 'good first issue'}], number: 25354}],
            github             : {
                graphql : async () => ({
                    repository: {
                        i0: {
                            assignees                     : {nodes: [{login: 'dev'}], pageInfo: {hasNextPage: false}},
                            closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                            comments                      : {nodes: [], pageInfo: {hasPreviousPage: true}},
                            labels                        : {nodes: [{name: 'good first issue'}], pageInfo: {hasNextPage: false}},
                            number                        : 25354,
                            state                         : 'OPEN',
                            timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                        }
                    }
                }),
                paginate: async () => [],
                rest    : {
                    issues: {listForRepo: Symbol('listForRepo')},
                    search: {issuesAndPullRequests: async () => ({data: {incomplete_results: false, items: [], total_count: 0}})}
                }
            },
            login: 'dev', mode: 'claim', owner: 'neomjs', repo: 'neo'
        });
        expect(truncGraphql).toMatchObject({allowed: false, reason: 'graphql-issue-history-truncated', status: 'unknown', unknown: true})
    });

    test('merge-comment.yml suppresses Next curated suggestions and skips cold-ready search when author is at rolling 24h ceiling', async () => {
        const
            raw      = fs.readFileSync(MERGE_WORKFLOW, 'utf8'),
            script   = raw.split('script: |\n')[1].split('\n').map(line => line.slice(12)).join('\n'),
            runMerge = new (Object.getPrototypeOf(async function () {}).constructor)('github', 'context', 'core', script),
            posted   = [],
            queries  = [],
            summary  = {addCodeBlock() { return summary }, addHeading() { return summary }, async write() { return summary }},
            mergedPr = {
                author_association: 'CONTRIBUTOR',
                created_at        : '2026-12-28T04:00:00Z',
                merged            : true,
                merged_at         : '2026-12-28T10:00:00Z',
                number            : 25416,
                user              : {id: 4242, login: 'outside-dev', type: 'User'}
            };

        const github = {
            graphql : async () => ({repository: {pullRequest: {closingIssuesReferences: {nodes: [{labels: {nodes: [{name: 'core'}]}}]}}}}),
            paginate: async (fn, args) => {
                if (fn === github.rest.issues.listForRepo && args.creator) {
                    return [{...mergedPr, pull_request: {url: 'https://api.github.com/pr'}}]
                }
                return []
            },
            rest: {
                issues: {createComment: async args => { posted.push(args); return {data: {}} }, listComments: Symbol('lc'), listForRepo: Symbol('lfr')},
                pulls : {listFiles: async () => ({data: [{filename: 'src/list/Base.mjs'}]})},
                repos : {
                    getCollaboratorPermissionLevel: async () => ({data: {permission: 'read'}}),
                    getContent                    : async ({path: file}) => {
                        if (file === 'badges/optout.json') return {data: {content: Buffer.from('[]').toString('base64')}};
                        throw Object.assign(new Error('404'), {status: 404})
                    }
                },
                search: {
                    issuesAndPullRequests: async ({q}) => {
                        queries.push(q);
                        if (q.includes('is:merged')) return {data: {incomplete_results: false, items: [], total_count: 1}};
                        return {
                            data: {
                                incomplete_results: false,
                                items             : [{...mergedPr, repository_url: 'https://api.github.com/repos/neomjs/neo'}],
                                total_count       : 1
                            }
                        }
                    }
                }
            }
        };

        const prevW = process.env.GITHUB_WORKSPACE, prevF = process.env.FETCH_OUTCOME;
        process.env.GITHUB_WORKSPACE = process.cwd();
        process.env.FETCH_OUTCOME    = 'success';
        try {
            await runMerge(github, {eventName: 'pull_request_target', payload: {pull_request: mergedPr}, repo: {owner: 'neomjs', repo: 'neo'}}, {
                info: () => {}, summary, warning: () => {}
            })
        } finally {
            if (prevW === undefined) delete process.env.GITHUB_WORKSPACE; else process.env.GITHUB_WORKSPACE = prevW;
            if (prevF === undefined) delete process.env.FETCH_OUTCOME; else process.env.FETCH_OUTCOME = prevF
        }

        expect(posted).toHaveLength(1);
        expect(posted[0].body).toContain('**Rolling 24-hour limit:**');
        expect(posted[0].body).toContain('2026-12-29T04:00:00.000Z');
        expect(posted[0].body).not.toContain('**Next, if you want one:**');
        // Skipped cold-ready label searches because author is already at ceiling
        expect(queries.some(q => q.includes('label:"good first issue"'))).toBe(false)
    });

    test('CONTRIBUTING.md and claim-responder.yml state the rolling limit, negative-ROI community rationale, visibility, and non-atomicity truthfully', () => {
        const guide    = fs.readFileSync(CONTRIBUTING, 'utf8');
        const workflow = fs.readFileSync(CLAIM_WORKFLOW, 'utf8');

        expect(guide).toContain('at most 1 new');
        expect(guide).toContain('at most 3 new tickets across all public `neomjs` repositories');
        expect(guide).toContain('Ideation Sandbox');
        expect(guide).toContain('negative ROI');
        expect(guide).toContain('CS students');
        expect(guide).toContain('After two refusals');
        expect(guide).toContain('GITHUB_TOKEN');
        expect(guide).toContain('not atomic');
        expect(guide).toContain('strictly optional');

        expect(workflow.replace(/\n#\s+/g, ' ')).toContain('does NOT guarantee cross-repository atomicity');
        expect(workflow).toContain('contributorThroughput.mjs')
    })
});
