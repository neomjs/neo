import fs                                         from 'node:fs';
import path                                       from 'node:path';
import {test, expect}                             from '@playwright/test';
import * as yaml                                  from 'js-yaml';
import {claimReceiptMarker}                       from '../../../../../buildScripts/util/claimResponse.mjs';
import {hasAcceptedIssueClaim, prAdmissionMarker} from '../../../../../buildScripts/util/contributorPolicy.mjs';
import {
    DEFAULT_PROTECTED_FILES, classifyPrRun, countReleasedPushesIn24h, decideReleaseHeldRuns,
    findProtectedFiles, matchesProtectedPattern, releaseHeldRuns
} from '../../../../../buildScripts/util/releaseHeldRuns.mjs';

const
    ROOT          = process.cwd(),
    WORKFLOW_PATH = path.resolve(ROOT, '.github/workflows/release-held-runs.yml'),
    CLAIM_PATH    = path.resolve(ROOT, '.github/workflows/claim-responder.yml'),
    SHA_1         = 'a'.repeat(40),
    SHA_2         = 'b'.repeat(40),
    SHA_3         = 'c'.repeat(40),
    SHA_4         = 'd'.repeat(40),
    POLICY_SINCE  = '2026-12-28T18:00:00Z',
    NOW_ISO       = '2026-12-28T19:00:00Z',
    AUTHOR        = {id: 4201, login: 'outside-dev', type: 'User'},
    BOT           = {id: 41898282, login: 'github-actions[bot]', type: 'Bot'};

/** @summary Builds a valid public policy payload matching `neomjs/pages` schema. */
function makePolicy(overrides = {}) {
    return {
        schemaVersion          : 1,
        since                  : POLICY_SINCE,
        maxTicketsPerDay       : 3,
        maxOpenTickets         : 3,
        maxReleasedPushesPerDay: 3,
        heldPrAutoCloseDays    : 7,
        maxRefusalsPerDay      : 2,
        goodFirstIssueMaxMerges: 5,
        offeredLabels          : ['good first issue', 'help wanted', 'help appreciated'],
        protectedFiles         : [...DEFAULT_PROTECTED_FILES],
        ...overrides
    }
}

/** @summary Creates a mock Octokit harness recording every search, list, and approve call. */
function createHarness({
    repo                 = 'neo',
    prOverrides          = {},
    policy               = makePolicy(),
    regulars             = [],
    paused               = [],
    policyFailPath       = null,
    prComments           = null,
    prFiles              = [{filename: 'src/util/Example.mjs'}],
    issueState           = null,
    mergedCount          = 2,
    recentRuns           = [],
    recentRunsTotalCount = null,
    headRunsByPoll       = null,
    headShaByPoll        = null,
    openPrsForCap        = [],
    actorPermission      = 'write',
    authorPermission     = 'none',
    approveImpl          = null
} = {}) {
    const repoFull = `neomjs/${repo}`,
          pr       = {
              author_association: 'FIRST_TIME_CONTRIBUTOR',
              body              : 'Resolves #25901',
              changed_files     : prFiles.length,
              created_at        : '2026-12-28T18:30:00Z',
              draft             : false,
              head              : {ref: 'fix-25901', repo: {full_name: 'outside-dev/' + repo}, sha: SHA_1},
              id                : 901234,
              merged_at         : null,
              number            : 25999,
              state             : 'open',
              user              : AUTHOR,
              ...prOverrides
          },
          comments = prComments ?? [{
              body      : `You’re in for #25901.\n\n${prAdmissionMarker({actorId: AUTHOR.id, handledCommandId: null, outcome: 'admitted', pr: pr.number, repo: repoFull})}\n<!-- neo-admitted-head:${pr.head.sha} -->`,
              created_at: '2026-12-28T18:31:00Z',
              id        : 8001,
              user      : BOT
          }],
          polls    = headRunsByPoll ?? [[{
              conclusion     : 'action_required',
              created_at     : '2026-12-28T18:31:05Z',
              event          : 'pull_request',
              head_branch    : pr.head.ref,
              head_repository: pr.head.repo,
              head_sha       : pr.head.sha,
              id             : 70001,
              pull_requests  : [],
              status         : 'action_required'
          }]],
          calls    = {approved: [], infos: [], listFiles: 0, listRunArgs: [], listRuns: 0, searches: [], sleeps: []};
    let pollIdx    = 0,
        prGetCount = 0;

    const toGqlComment = c => ({
        author    : c.user?.type === 'Bot'
            ? {__typename: 'Bot', login: c.user.login.replace(/\[bot\]$/, '')}
            : {__typename: 'User', databaseId: c.user?.id ?? 0, login: c.user?.login ?? ''},
        body      : c.body,
        createdAt : c.created_at,
        databaseId: c.id
    });

    const github = {
        graphql: async query => {
            const repository = {};
            for (const [, alias, numStr] of query.matchAll(/(p\d+):\s*pullRequest\(number:\s*(\d+)\)/g)) {
                const n          = Number(numStr),
                      prComments = n === pr.number ? comments.map(toGqlComment) : [];
                repository[alias] = {
                    author                 : {__typename: 'User', databaseId: AUTHOR.id, login: AUTHOR.login},
                    closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                    comments               : {nodes: prComments, pageInfo: {hasPreviousPage: false}},
                    number                 : n,
                    reviews                : {nodes: [], pageInfo: {hasPreviousPage: false}}
                }
            }
            for (const [, alias, numStr] of query.matchAll(/(i\d+):\s*issue\(number:\s*(\d+)\)/g)) {
                const n           = Number(numStr),
                      matchIssue  = issueState?.issue?.number === n ? issueState : null,
                      issLabels   = (matchIssue?.issue?.labels ?? [{name: 'help appreciated'}]).map(l => ({name: l.name})),
                      issComments = (matchIssue?.comments ?? []).map(toGqlComment);
                repository[alias] = {
                    assignees                     : {nodes: [], pageInfo: {hasNextPage: false}},
                    author                        : {__typename: 'User', databaseId: 1, login: 'tobiu'},
                    authorAssociation             : 'OWNER',
                    closedByPullRequestsReferences: {nodes: [], pageInfo: {hasNextPage: false}},
                    comments                      : {nodes: issComments, pageInfo: {hasPreviousPage: false}},
                    labels                        : {nodes: issLabels, pageInfo: {hasNextPage: false}},
                    number                        : n,
                    state                         : String(matchIssue?.issue?.state || 'OPEN').toUpperCase(),
                    timelineItems                 : {nodes: [], pageInfo: {hasPreviousPage: false}}
                }
            }
            return {repository}
        },
        paginate: async (fn, args) => {
            const res = await fn(args);
            return Array.isArray(res) ? res : (res?.data?.workflow_runs ?? res?.data ?? [])
        },
        request: async (route, params) => {
            if (route === 'POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve') {
                calls.approved.push(params.run_id);
                if (approveImpl) return approveImpl(params);
                return {status: 201}
            }
            throw new Error(`Unexpected request: ${route}`)
        },
        rest: {
            actions: {
                listWorkflowRunsForRepo: async args => {
                    calls.listRuns++;
                    calls.listRunArgs.push(args);
                    if (args.head_sha) {
                        const slice = polls[Math.min(pollIdx, polls.length - 1)] ?? [];
                        pollIdx++;
                        return {data: {total_count: slice.length, workflow_runs: slice}}
                    }
                    const page     = args.page ?? 1,
                          perPage  = args.per_page ?? 100,
                          start    = (page - 1) * perPage,
                          pageRuns = recentRuns.slice(start, start + perPage);
                    return {
                        data: {
                            total_count  : recentRunsTotalCount ?? recentRuns.length,
                            workflow_runs: pageRuns
                        }
                    }
                }
            },
            issues: {
                get: async ({issue_number}) => {
                    if (issueState && issueState.issue?.number === issue_number) return {data: issueState.issue};
                    throw Object.assign(new Error('Not found'), {status: 404})
                },
                listComments: async ({issue_number}) => {
                    if (issue_number === pr.number) return {data: comments};
                    if (issueState && issueState.issue?.number === issue_number) return {data: issueState.comments ?? []};
                    return {data: []}
                },
                listEvents: async ({issue_number}) => {
                    if (issueState && issueState.issue?.number === issue_number) return {data: issueState.events ?? []};
                    return {data: []}
                },
                listForRepo: async () => ({
                    data: [{
                        body          : pr.body,
                        created_at    : pr.created_at,
                        draft         : pr.draft,
                        id            : pr.id,
                        number        : pr.number,
                        pull_request  : {},
                        repository_url: `https://api.github.com/repos/${repoFull}`,
                        state         : pr.state,
                        user          : pr.user
                    }]
                })
            },
            pulls: {
                get: async () => {
                    const callIndex = prGetCount++;
                    if (headShaByPoll && callIndex > 0) {
                        const sha = headShaByPoll[Math.min(callIndex - 1, headShaByPoll.length - 1)];
                        return {data: {...pr, head: {...pr.head, sha}}}
                    }
                    return {data: pr}
                },
                listFiles: async () => {
                    calls.listFiles++;
                    return {data: prFiles}
                }
            },
            repos: {
                getCollaboratorPermissionLevel: async ({username}) => ({
                    data: {permission: username === AUTHOR.login ? authorPermission : actorPermission}
                }),
                getContent: async ({path: file}) => {
                    if (policyFailPath && file === policyFailPath) {
                        throw Object.assign(new Error('GitHub 500'), {status: 500})
                    }
                    const map = {
                        'contributors/paused.json'  : JSON.stringify(paused),
                        'contributors/policy.json'  : JSON.stringify(policy),
                        'contributors/regulars.json': JSON.stringify(regulars)
                    };
                    if (Object.hasOwn(map, file)) {
                        return {data: {content: Buffer.from(map[file]).toString('base64'), encoding: 'base64'}}
                    }
                    throw Object.assign(new Error(`Missing file ${file}`), {status: 404})
                }
            },
            search: {
                issuesAndPullRequests: async ({q}) => {
                    calls.searches.push(q);
                    if (q.includes('is:merged')) {
                        return {data: {incomplete_results: false, items: [], total_count: mergedCount}}
                    }
                    if (q.includes('is:pr')) {
                        return {data: {incomplete_results: false, items: openPrsForCap, total_count: openPrsForCap.length}}
                    }
                    return {data: {incomplete_results: false, items: [], total_count: 0}}
                }
            }
        }
    };

    const core = {
        info   : msg => calls.infos.push(msg),
        warning: msg => calls.infos.push(`WARN:${msg}`)
    };

    return {
        calls,
        core,
        github,
        pr,
        scope: {owner: 'neomjs', repo},
        sleep: async ms => { calls.sleeps.push(ms) }
    }
}

test.describe('Release held runs (#25430)', () => {
    test('protected file matcher catches every binding-inventory pattern and renames', () => {
        expect(matchesProtectedPattern('.github/workflows/test.yml', '.github/**')).toBe(true);
        expect(matchesProtectedPattern('package.json', 'package.json')).toBe(true);
        expect(matchesProtectedPattern('package-lock.json', 'package-lock.json')).toBe(true);
        expect(matchesProtectedPattern('buildScripts/util/releaseHeldRuns.mjs', 'buildScripts/**')).toBe(true);
        expect(matchesProtectedPattern('.husky/pre-push', '.husky/**')).toBe(true);
        expect(matchesProtectedPattern('test/playwright/playwright.config.unit.mjs', 'test/playwright/playwright.config.*')).toBe(true);
        expect(matchesProtectedPattern('src/data/Store.mjs', '.github/**')).toBe(false);

        expect(findProtectedFiles([
            {filename: 'src/util/Safe.mjs'},
            {filename: 'docs/moved.md', previous_filename: '.github/workflows/ci.yml'}
        ])).toEqual(['.github/workflows/ci.yml'])
    });

    test('AC-1: workflow_dispatch maintainer-release approves a first-timer held run and fails red on API refusal', async () => {
        // 1. Maintainer-reviewed first-timer release succeeds and ignores non-pull_request runs (e.g. pull_request_review).
        const h = createHarness({
            mergedCount   : 0,
            prComments    : [],
            headRunsByPoll: [[
                {
                    conclusion     : 'action_required', event: 'pull_request_review', head_branch: 'fix-25901',
                    head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_1, id: 70099, pull_requests: [], status: 'action_required'
                },
                {
                    conclusion     : 'action_required', event: 'pull_request', head_branch: 'fix-25901',
                    head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_1, id: 70001, pull_requests: [], status: 'action_required'
                }
            ]]
        });
        const res = await releaseHeldRuns({
            at      : NOW_ISO,
            context : {actor: 'neo-gemini-julia', eventName: 'workflow_dispatch', repo: h.scope},
            core    : h.core,
            github  : h.github,
            headSha : SHA_1,
            mode    : 'maintainer-release',
            prNumber: h.pr.number,
            sleep   : h.sleep
        });
        expect(res).toMatchObject({action: 'released', approvedRunIds: [70001], mode: 'maintainer-release'});
        expect(h.calls.approved).toEqual([70001]);

        // 2. If GitHub refuses POST /approve (403), releaseHeldRuns throws visibly (no silent continue-on-error).
        const refused = createHarness({
            mergedCount: 0,
            prComments : [],
            approveImpl: async () => { throw Object.assign(new Error('Resource not accessible by integration'), {status: 403}) }
        });
        await expect(releaseHeldRuns({
            at      : NOW_ISO,
            context : {actor: 'neo-gemini-julia', eventName: 'workflow_dispatch', repo: refused.scope},
            core    : refused.core,
            github  : refused.github,
            mode    : 'maintainer-release',
            prNumber: refused.pr.number,
            sleep   : refused.sleep
        })).rejects.toThrow(/Resource not accessible by integration/);

        // 3. maintainer-release is refused on pull_request_target and for non-maintainer actors.
        const badEvent = createHarness({mergedCount: 0, prComments: []});
        expect((await releaseHeldRuns({
            at      : NOW_ISO,
            context : {actor: 'neo-gemini-julia', eventName: 'pull_request_target', repo: badEvent.scope},
            core    : badEvent.core,
            github  : badEvent.github,
            mode    : 'maintainer-release',
            prNumber: badEvent.pr.number,
            sleep   : badEvent.sleep
        })).reason).toBe('maintainer-release-dispatch-only');

        const nonMaint = createHarness({actorPermission: 'read', mergedCount: 0, prComments: []});
        expect((await releaseHeldRuns({
            at      : NOW_ISO,
            context : {actor: 'random-user', eventName: 'workflow_dispatch', repo: nonMaint.scope},
            core    : nonMaint.core,
            github  : nonMaint.github,
            mode    : 'maintainer-release',
            prNumber: nonMaint.pr.number,
            sleep   : nonMaint.sleep
        })).reason).toBe('not-maintainer');
        expect(nonMaint.calls.approved).toEqual([])
    });

    test('AC-2: each of the five conditions and unreadable policy lists hold with zero approvals', async () => {
        // Condition 1: no accepted claim (even for an active regular, and even if raw assigned event exists).
        const regularNoClaim = createHarness({
            prComments: [],
            regulars  : [{
                approvedBy : 'neo-gemini-julia',
                evidenceUrl: 'https://github.com/neomjs/neo/issues/1',
                id         : AUTHOR.id,
                login      : AUTHOR.login,
                proposedBy : 'neo-opus-ada',
                since      : '2026-12-28T00:00:00Z',
                until      : '2027-06-28T00:00:00Z'
            }],
            issueState: {
                comments: [],
                events  : [{actor: AUTHOR, assigner: BOT, assignee: AUTHOR, created_at: '2026-12-28T18:20:00Z', event: 'assigned'}],
                issue   : {assignees: [AUTHOR], labels: [{name: 'good first issue'}], number: 25901, state: 'open'}
            }
        });
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: regularNoClaim.scope},
            core: regularNoClaim.core, github: regularNoClaim.github, prNumber: regularNoClaim.pr.number, sleep: regularNoClaim.sleep
        })).reason).toBe('no-accepted-claim');
        expect(regularNoClaim.calls.approved).toEqual([]);

        // Condition 2: first-time contributor (0 merged org PRs).
        const firstTimer = createHarness({mergedCount: 0});
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: firstTimer.scope},
            core: firstTimer.core, github: firstTimer.github, prNumber: firstTimer.pr.number, sleep: firstTimer.sleep
        })).reason).toBe('first-time-contributor');
        expect(firstTimer.calls.approved).toEqual([]);

        // Condition 3: paused account.
        const paused = createHarness({
            paused: [{
                decidedBy: ['neo-opus-ada', 'neo-gemini-maryam'],
                id       : AUTHOR.id,
                login    : AUTHOR.login,
                reason   : 'Temporary pause',
                since    : '2026-12-28T00:00:00Z'
            }]
        });
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: paused.scope},
            core: paused.core, github: paused.github, prNumber: paused.pr.number, sleep: paused.sleep
        })).reason).toBe('paused-account');
        expect(paused.calls.approved).toEqual([]);

        // Condition 4: protected files touched.
        const prot = createHarness({prFiles: [{filename: 'buildScripts/util/foo.mjs'}]});
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: prot.scope},
            core: prot.core, github: prot.github, prNumber: prot.pr.number, sleep: prot.sleep
        })).reason).toBe('protected-files');
        expect(prot.calls.approved).toEqual([]);

        // Condition 5: 4th distinct push in 24h.
        const fourthPush = createHarness({
            prOverrides: {head: {ref: 'fix-25901', repo: {full_name: 'outside-dev/neo'}, sha: SHA_4}},
            recentRuns : [SHA_1, SHA_2, SHA_3].map((sha, i) => ({
                conclusion : 'success', created_at: '2026-12-28T18:10:00Z', event: 'pull_request',
                head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: sha,
                id         : 60000 + i, pull_requests: [{number: 25999}], status: 'completed'
            }))
        });
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: fourthPush.scope},
            core: fourthPush.core, github: fourthPush.github, prNumber: fourthPush.pr.number, sleep: fourthPush.sleep
        })).reason).toBe('push-limit-exceeded');
        expect(fourthPush.calls.approved).toEqual([]);

        // Unreadable policy / regulars / paused list -> fail closed with zero approvals and zero searches.
        for (const badPath of ['contributors/policy.json', 'contributors/regulars.json', 'contributors/paused.json']) {
            const broken = createHarness({policyFailPath: badPath});
            expect((await releaseHeldRuns({
                at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: broken.scope},
                core: broken.core, github: broken.github, prNumber: broken.pr.number, sleep: broken.sleep
            })).reason, badPath).toBe('policy-unreadable');
            expect(broken.calls.approved, badPath).toEqual([]);
            expect(broken.calls.searches, badPath).toEqual([])
        }

        // Option-B org-cap race defense: 4 open PRs across repos holds CI release even if admission marker exists.
        const overCap = createHarness({
            openPrsForCap: [1, 2, 3, 4].map(n => ({
                body          : `Resolves #2580${n}`,
                created_at    : '2026-12-28T18:20:00Z',
                id            : 50000 + n,
                number        : 25800 + n,
                pull_request  : {},
                repository_url: 'https://api.github.com/repos/neomjs/neo',
                state         : 'open'
            }))
        });
        expect((await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: overCap.scope},
            core: overCap.core, github: overCap.github, prNumber: overCap.pr.number, sleep: overCap.sleep
        })).reason).toBe('org-cap-exceeded');
        expect(overCap.calls.approved).toEqual([])
    });

    test('AC-3: second push releases, same-SHA body edit counts as zero pushes, fourth push in 24h is held', async () => {
        const makeRun = (sha, createdAt, id) => ({
            conclusion : 'success', created_at: createdAt, event: 'pull_request',
            head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: sha,
            id, pull_requests: [{number: 25999}], status: 'completed'
        });

        // Push 2 (after 1 released push on SHA_1) -> released via accepted issue claim marker (not just PR marker).
        const secondPush = createHarness({
            prComments : [],
            prOverrides: {head: {ref: 'fix-25901', repo: {full_name: 'outside-dev/neo'}, sha: SHA_2}},
            issueState : {
                issue   : {labels: [{name: 'help appreciated'}], number: 25901, state: 'open'},
                events  : [],
                comments: [{
                    body      : `Thanks!\n${claimReceiptMarker({commentId: 101, effectiveAt: '2026-12-28T18:05:00Z', issue: 25901, login: AUTHOR.login, repo: 'neomjs/neo'})}`,
                    created_at: '2026-12-28T18:05:10Z',
                    id        : 5501,
                    user      : BOT
                }]
            },
            recentRuns: [makeRun(SHA_1, '2026-12-28T18:10:00Z', 61001)]
        });
        const r2 = await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: secondPush.scope},
            core: secondPush.core, github: secondPush.github, prNumber: secondPush.pr.number, sleep: secondPush.sleep
        });
        expect(r2).toMatchObject({action: 'released', approvedRunIds: [70001]});

        // Same-SHA re-trigger (e.g. PR body edit on SHA_3 when SHA_1, SHA_2, SHA_3 were already released) -> still allowed!
        const sameSha = countReleasedPushesIn24h(
            [
                makeRun(SHA_1, '2026-12-28T18:10:00Z', 61001),
                makeRun(SHA_2, '2026-12-28T18:20:00Z', 61002),
                makeRun(SHA_3, '2026-12-28T18:30:00Z', 61003),
                {...makeRun(SHA_3, '2026-12-28T18:35:00Z', 61004), conclusion: 'action_required', status: 'action_required'}
            ],
            {atMs: Date.parse(NOW_ISO), currentHeadSha: SHA_3, headBranch: 'fix-25901', headRepoFullName: 'outside-dev/neo', prNumber: 25999}
        );
        expect(sameSha).toMatchObject({alreadyReleasedHead: true, releasedCount: 3});

        // Push 4 (SHA_4) after 3 released SHAs inside 24h -> held; if SHA_1 is >24h old -> only 2 count so SHA_4 is allowed.
        const agedOut = countReleasedPushesIn24h(
            [
                makeRun(SHA_1, '2026-12-27T18:00:00Z', 61001),
                makeRun(SHA_2, '2026-12-28T18:20:00Z', 61002),
                makeRun(SHA_3, '2026-12-28T18:30:00Z', 61003)
            ],
            {atMs: Date.parse(NOW_ISO), currentHeadSha: SHA_4, headBranch: 'fix-25901', headRepoFullName: 'outside-dev/neo', prNumber: 25999}
        );
        expect(agedOut).toMatchObject({alreadyReleasedHead: false, releasedCount: 2})
    });

    test('AC-4: a held PR or a paused account finishes in one short job with zero searches and zero run scans', async () => {
        const held = createHarness({
            prComments: [{
                body      : `Held.\n\n${prAdmissionMarker({actorId: AUTHOR.id, handledCommandId: null, outcome: 'held', pr: 25999, repo: 'neomjs/neo'})}`,
                created_at: '2026-12-28T18:31:00Z',
                id        : 8002,
                user      : BOT
            }]
        });
        const heldRes = await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: held.scope},
            core: held.core, github: held.github, prNumber: held.pr.number, sleep: held.sleep
        });
        expect(heldRes.reason).toBe('pr-held');
        expect(held.calls.searches).toEqual([]);
        expect(held.calls.listFiles).toBe(0);
        expect(held.calls.listRuns).toBe(0);
        expect(held.calls.approved).toEqual([]);

        const paused = createHarness({
            paused: [{
                decidedBy: ['neo-opus-ada', 'neo-gemini-maryam'],
                id       : AUTHOR.id,
                login    : AUTHOR.login,
                reason   : 'Temporary pause',
                since    : '2026-12-28T00:00:00Z'
            }]
        });
        const pausedRes = await releaseHeldRuns({
            at  : NOW_ISO, context: {eventName: 'pull_request_target', repo: paused.scope},
            core: paused.core, github: paused.github, prNumber: paused.pr.number, sleep: paused.sleep
        });
        expect(pausedRes.reason).toBe('paused-account');
        expect(paused.calls.searches).toEqual([]);
        expect(paused.calls.listFiles).toBe(0);
        expect(paused.calls.listRuns).toBe(0);
        expect(paused.calls.approved).toEqual([])
    });

    test('polls across the bounded window for staggered held runs without double-approving and stops if head moves', async () => {
        const runForPr = (id, sha = SHA_1) => ({
            conclusion     : 'action_required',
            created_at     : '2026-12-28T18:31:05Z',
            event          : 'pull_request',
            head_branch    : 'fix-25901',
            head_repository: {full_name: 'outside-dev/neo'},
            head_sha       : sha,
            id,
            pull_requests  : [],
            status         : 'action_required'
        });

        // Staggered arrival: run 71001 appears on poll 1, run 71002 arrives on poll 2 alongside 71001 -> each approved once.
        const staggered = createHarness({
            headRunsByPoll: [
                [runForPr(71001)],
                [runForPr(71001), runForPr(71002)],
                [runForPr(71002)]
            ]
        });
        const res = await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: staggered.scope},
            core    : staggered.core, github: staggered.github, pollAttempts: 3, pollDelayMs: 20_000,
            prNumber: staggered.pr.number, sleep: staggered.sleep
        });
        expect(res).toMatchObject({action: 'released', approvedRunIds: [71001, 71002], attempts: 2});
        expect(staggered.calls.approved).toEqual([71001, 71002]);
        expect(staggered.calls.sleeps).toEqual([20_000, 20_000]);

        // Head moves between poll 1 and poll 2 -> stops immediately without approving poll 2's run.
        const moved = createHarness({
            headRunsByPoll: [[runForPr(71001)], [runForPr(71002)]],
            headShaByPoll : [SHA_1, SHA_2]
        });
        const movedRes = await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: moved.scope},
            core    : moved.core, github: moved.github, pollAttempts: 3, pollDelayMs: 20_000,
            prNumber: moved.pr.number, sleep: moved.sleep
        });
        expect(movedRes).toMatchObject({action: 'hold', approvedRunIds: [71001], reason: 'head-changed'});
        expect(moved.calls.approved).toEqual([71001]);

        const neverArrived = createHarness({headRunsByPoll: [[], [], []]});
        const noneRes      = await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: neverArrived.scope},
            core    : neverArrived.core, github: neverArrived.github, pollAttempts: 3, pollDelayMs: 20_000,
            prNumber: neverArrived.pr.number, sleep: neverArrived.sleep
        });
        expect(noneRes).toMatchObject({action: 'none', attempts: 3, reason: 'no-held-runs'});
        expect(neverArrived.calls.sleeps).toEqual([20_000, 20_000])
    });

    test('binds push accounting and approval to the same PR, respects empty-array fork shapes, and holds ambiguous runs', async () => {
        const coords = {headBranch: 'fix-25901', headRepoFullName: 'outside-dev/neo', prNumber: 25999};

        // Explicit PR association wins even on the same SHA/branch; empty pull_requests uses fork+branch; missing coords are ambiguous.
        expect(classifyPrRun({event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, pull_requests: [{number: 25888}]}, coords)).toBe('other');
        expect(classifyPrRun({event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, pull_requests: []}, coords)).toBe('match');
        expect(classifyPrRun({event: 'pull_request', head_branch: 'other-branch', head_repository: {full_name: 'outside-dev/neo'}, pull_requests: []}, coords)).toBe('other');
        expect(classifyPrRun({event: 'pull_request', head_branch: 'fix-25901', pull_requests: []}, coords)).toBe('ambiguous');

        // Another PR's completed run on SHA_4 does NOT make the target PR's 4th push look already released.
        const sharedShaCount = countReleasedPushesIn24h([
            {conclusion: 'success', created_at: '2026-12-28T18:10:00Z', event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_1, id: 1, pull_requests: [], status: 'completed'},
            {conclusion: 'success', created_at: '2026-12-28T18:20:00Z', event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_2, id: 2, pull_requests: [], status: 'completed'},
            {conclusion: 'success', created_at: '2026-12-28T18:30:00Z', event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_3, id: 3, pull_requests: [], status: 'completed'},
            {conclusion: 'success', created_at: '2026-12-28T18:40:00Z', event: 'pull_request', head_branch: 'other-pr',  head_repository: {full_name: 'other-dev/neo'},   head_sha: SHA_4, id: 4, pull_requests: [{number: 25888}], status: 'completed'}
        ], {atMs: Date.parse(NOW_ISO), currentHeadSha: SHA_4, ...coords});
        expect(sharedShaCount).toMatchObject({alreadyReleasedHead: false, ambiguous: false, releasedCount: 3});

        // Approval on a shared SHA approves ONLY the run matching the target PR (empty pull_requests + matching fork/branch).
        const sharedApproval = createHarness({
            headRunsByPoll: [[
                {conclusion: 'action_required', event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_1, id: 72001, pull_requests: [{number: 25888}], status: 'action_required'},
                {conclusion: 'action_required', event: 'pull_request', head_branch: 'other-pr',  head_repository: {full_name: 'other-dev/neo'},   head_sha: SHA_1, id: 72002, pull_requests: [], status: 'action_required'},
                {conclusion: 'action_required', event: 'pull_request', head_branch: 'fix-25901', head_repository: {full_name: 'outside-dev/neo'}, head_sha: SHA_1, id: 72003, pull_requests: [], status: 'action_required'}
            ]]
        });
        const sharedRes = await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: sharedApproval.scope},
            core    : sharedApproval.core, github: sharedApproval.github, pollAttempts: 1,
            prNumber: sharedApproval.pr.number, sleep: sharedApproval.sleep
        });
        expect(sharedRes).toMatchObject({action: 'released', approvedRunIds: [72003]});
        expect(sharedApproval.calls.approved).toEqual([72003]);

        // Ambiguous held run (empty pull_requests and missing head_repository) holds for a maintainer.
        const ambiguousApproval = createHarness({
            headRunsByPoll: [[
                {conclusion: 'action_required', event: 'pull_request', head_branch: 'fix-25901', head_sha: SHA_1, id: 72004, pull_requests: [], status: 'action_required'}
            ]]
        });
        expect((await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: ambiguousApproval.scope},
            core    : ambiguousApproval.core, github: ambiguousApproval.github, pollAttempts: 1,
            prNumber: ambiguousApproval.pr.number, sleep: ambiguousApproval.sleep
        })).reason).toBe('ambiguous-run-ownership');
        expect(ambiguousApproval.calls.approved).toEqual([])
    });

    test('uses a consistent created_at 24h window, bounds the query by branch, and holds when run search hits the 1000-result cap', async () => {
        // Run created 2 min before cutoff and started 2 min after cutoff is outside the created_at 24h window (matches API filter).
        const boundaryCount = countReleasedPushesIn24h([{
            conclusion     : 'success',
            created_at     : '2026-12-27T18:58:00Z',
            event          : 'pull_request',
            head_branch    : 'fix-25901',
            head_repository: {full_name: 'outside-dev/neo'},
            head_sha       : SHA_1,
            id             : 63001,
            pull_requests  : [],
            run_started_at : '2026-12-27T19:02:00Z',
            status         : 'completed'
        }], {atMs: Date.parse(NOW_ISO), currentHeadSha: SHA_2, headBranch: 'fix-25901', headRepoFullName: 'outside-dev/neo', prNumber: 25999});
        expect(boundaryCount).toMatchObject({releasedCount: 0, releasedShas: []});

        // Bounded query filters by branch and created >= cutoff; total_count > 1000 fails closed as run-history-incomplete.
        const truncated = createHarness({
            prOverrides         : {head: {ref: 'fix-25901', repo: {full_name: 'outside-dev/neo'}, sha: SHA_4}},
            recentRuns          : [],
            recentRunsTotalCount: 1001
        });
        const truncRes = await releaseHeldRuns({
            at      : NOW_ISO, context: {eventName: 'pull_request_target', repo: truncated.scope},
            core    : truncated.core, github: truncated.github, pollAttempts: 1,
            prNumber: truncated.pr.number, sleep: truncated.sleep
        });
        expect(truncRes.reason).toBe('run-history-incomplete');
        expect(truncated.calls.approved).toEqual([]);
        expect(truncated.calls.listRunArgs[0]).toMatchObject({
            branch : 'fix-25901',
            created: '>=2026-12-27T19:00:00Z',
            event  : 'pull_request'
        })
    });

    test('actual release-held-runs.yml script, workflow_call contract, module list, and claim-responder handoff stay coherent', async () => {
        const raw      = fs.readFileSync(WORKFLOW_PATH, 'utf8'),
              workflow = yaml.load(raw),
              claimRaw = fs.readFileSync(CLAIM_PATH, 'utf8'),
              claimWf  = yaml.load(claimRaw);

        expect(raw).not.toContain('continue-on-error');
        expect(raw).not.toContain('actions/checkout');
        expect(workflow.permissions).toEqual({
            actions        : 'write',
            contents       : 'read',
            issues         : 'read',
            'pull-requests': 'read'
        });
        expect(workflow.on.pull_request_target.types).toEqual(['opened', 'reopened', 'synchronize']);
        expect(Object.keys(workflow.on.workflow_call.inputs)).toEqual(['pr_number', 'head_sha', 'mode']);
        expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(['pr_number', 'head_sha', 'mode']);

        // Every relative module imported by releaseHeldRuns.mjs is fetched by the workflow step.
        const fetchStep = workflow.jobs.release.steps.find(step => step.name === 'Fetch the release modules');
        for (const mod of ['claimResponse.mjs', 'contributorStanding.mjs', 'contributorPolicy.mjs', 'contributorThroughput.mjs', 'releaseHeldRuns.mjs']) {
            expect(fetchStep.run).toContain(mod)
        }

        // claim-responder.yml wires admitted_pr / admitted_head to release-held-runs.yml in evaluate mode.
        expect(claimWf.jobs.release.needs).toBe('respond');
        expect(claimWf.jobs.release.uses).toBe('./.github/workflows/release-held-runs.yml');
        expect(claimWf.jobs.release.with).toEqual({
            head_sha : '${{ needs.respond.outputs.admitted_head }}',
            mode     : 'evaluate',
            pr_number: '${{ needs.respond.outputs.admitted_pr }}'
        });

        // Evaluate both workflow job `if:` conditions on PR /claim comment vs ordinary issue comment vs pull_request_target.
        const evalJobIf = (expr, {github, inputs = {}, needs = {}}) => {
            const fromJSON = str => JSON.parse(str),
                  contains = (haystack, needle) => Array.isArray(haystack)
                      ? haystack.includes(needle)
                      : String(haystack ?? '').includes(String(needle ?? '')),
                  js       = expr
                      .replace(/\$\{\{|\}\}/g, '')
                      .replace(/github\.event\.issue\.labels\.\*\.name/g, '(github.event?.issue?.labels?.map(l => l.name) ?? [])')
                      .replace(/github\.event\.issue\.pull_request/g, 'Boolean(github.event?.issue?.pull_request)')
                      .replace(/github\.event\.pull_request\.user\.type/g, 'github.event?.pull_request?.user?.type')
                      .replace(/github\.event\.pull_request\.author_association/g, 'github.event?.pull_request?.author_association')
                      .replace(/github\.event\.comment\.user\.type/g, 'github.event?.comment?.user?.type')
                      .replace(/github\.event\.comment\.user\.id/g, 'github.event?.comment?.user?.id')
                      .replace(/github\.event\.comment\.user\.login/g, 'github.event?.comment?.user?.login')
                      .replace(/github\.event\.comment\.author_association/g, 'github.event?.comment?.author_association')
                      .replace(/github\.event\.comment\.body/g, 'github.event?.comment?.body')
                      .replace(/github\.event\.issue\.user\.id/g, 'github.event?.issue?.user?.id')
                      .replace(/github\.event\.issue\.user\.login/g, 'github.event?.issue?.user?.login')
                      .replace(/github\.event\.issue\.state/g, 'github.event?.issue?.state')
                      .replace(/github\.event\.issue\.user\.type/g, 'github.event?.issue?.user?.type')
                      .replace(/github\.event\.issue\.author_association/g, 'github.event?.issue?.author_association')
                      .replace(/github\.event\.action/g, 'github.event?.action');
            return Boolean(new Function('github', 'inputs', 'needs', 'fromJSON', 'contains', `return (${js})`)(github, inputs, needs, fromJSON, contains))
        };

        // Returned held PR comment (`/claim` on PR): caller retains `issue_comment` across workflow_call.
        const prCommentCtx = {
            github: {
                event     : {comment: {body: '/claim', user: {id: 4201, login: 'outside-dev', type: 'User'}}, issue: {pull_request: {url: 'https://api.github.com/repos/neomjs/neo/pulls/25999'}, state: 'open', user: {id: 4201, login: 'outside-dev', type: 'User'}}},
                event_name: 'issue_comment',
                repository: 'neomjs/neo'
            },
            inputs: {head_sha: SHA_1, mode: 'evaluate', pr_number: '25999'},
            needs : {respond: {outputs: {admitted_head: SHA_1, admitted_pr: '25999'}}}
        };
        expect(evalJobIf(claimWf.jobs.respond.if, prCommentCtx)).toBe(true);
        expect(evalJobIf(claimWf.jobs.release.if, prCommentCtx)).toBe(true);
        expect(evalJobIf(workflow.jobs.release.if, prCommentCtx)).toBe(true);

        // Ordinary issue comment (not a PR): release-held-runs job condition MUST evaluate false.
        const plainIssueCtx = {
            github: {
                event     : {comment: {body: '/claim', user: {id: 4201, login: 'outside-dev', type: 'User'}}, issue: {labels: [{name: 'good first issue'}], state: 'open', user: {id: 1, login: 'tobiu', type: 'User'}}},
                event_name: 'issue_comment',
                repository: 'neomjs/neo'
            },
            inputs: {head_sha: SHA_1, mode: 'evaluate', pr_number: '25999'},
            needs : {respond: {outputs: {admitted_head: '', admitted_pr: ''}}}
        };
        expect(evalJobIf(claimWf.jobs.release.if, plainIssueCtx)).toBe(false);
        expect(evalJobIf(workflow.jobs.release.if, plainIssueCtx)).toBe(false);

        // Execute the live workflow script step directly with the retained `issue_comment` caller event on a calling repo (`neomjs/devindex`).
        const scriptStep    = workflow.jobs.release.steps.find(step => step.id === 'release'),
              AsyncFunction = Object.getPrototypeOf(async function () {}).constructor,
              runScript     = new AsyncFunction('github', 'context', 'core', 'process', scriptStep.with.script),
              caller        = createHarness({repo: 'devindex'}),
              origTimeout   = globalThis.setTimeout;

        globalThis.setTimeout = fn => origTimeout(fn, 0);
        try {
            await runScript(
                caller.github,
                {actor: 'outside-dev', eventName: 'issue_comment', payload: {issue: {pull_request: {}}}, repo: caller.scope},
                caller.core,
                {env: {GITHUB_WORKSPACE: ROOT, INPUT_HEAD_SHA: SHA_1, INPUT_MODE: 'evaluate', INPUT_PR_NUMBER: String(caller.pr.number)}}
            )
        } finally {
            globalThis.setTimeout = origTimeout
        }
        expect(caller.calls.approved).toEqual([70001])
    });

    test('hasAcceptedIssueClaim keeps accepted claims across relabeling while rejecting withdrawal, unassignment, reopen, and raw assigned events', () => {
        const issue   = {labels: [{name: 'good first issue'}], number: 25901, state: 'open'},
              marker  = claimReceiptMarker({commentId: 101, effectiveAt: '2026-12-28T18:05:00Z', issue: 25901, login: AUTHOR.login, repo: 'neomjs/neo'}),
              botPost = {body: `Accepted\n${marker}`, created_at: '2026-12-28T18:05:10Z', id: 5501, user: BOT};

        expect(hasAcceptedIssueClaim({
            atMs: Date.parse(NOW_ISO), comments: [botPost], events: [], issue, login: AUTHOR.login, repo: 'neomjs/neo'
        })).toBe(true);

        // Relabeling (removing the offered label after the bot accepted the claim) still preserves the accepted claim.
        expect(hasAcceptedIssueClaim({
            atMs    : Date.parse(NOW_ISO),
            comments: [botPost],
            events  : [],
            issue   : {labels: [], number: 25901, state: 'open'},
            login   : AUTHOR.login,
            repo    : 'neomjs/neo'
        })).toBe(true);

        // Reopened after claim -> false.
        expect(hasAcceptedIssueClaim({
            atMs    : Date.parse(NOW_ISO),
            comments: [botPost],
            events  : [{created_at: '2026-12-28T18:10:00Z', event: 'reopened'}],
            issue   : {labels: [], number: 25901, state: 'open'},
            login   : AUTHOR.login,
            repo    : 'neomjs/neo'
        })).toBe(false);

        // Unassigned after claim -> false.
        expect(hasAcceptedIssueClaim({
            atMs    : Date.parse(NOW_ISO),
            comments: [botPost],
            events  : [{assignee: AUTHOR, created_at: '2026-12-28T18:10:00Z', event: 'unassigned'}],
            issue,
            login   : AUTHOR.login,
            repo    : 'neomjs/neo'
        })).toBe(false);

        // Withdrawn after claim -> false.
        expect(hasAcceptedIssueClaim({
            atMs    : Date.parse(NOW_ISO),
            comments: [botPost, {body: '/unclaim', created_at: '2026-12-28T18:10:00Z', id: 5502, user: AUTHOR}],
            events  : [],
            issue,
            login   : AUTHOR.login,
            repo    : 'neomjs/neo'
        })).toBe(false);

        // Expired 24h claim without a timely PR -> false (parity with opening and scheduled sweep).
        expect(hasAcceptedIssueClaim({
            atMs       : Date.parse('2026-12-29T19:00:00Z'),
            comments   : [botPost],
            events     : [],
            issue,
            login      : AUTHOR.login,
            policySince: POLICY_SINCE,
            repo       : 'neomjs/neo'
        })).toBe(false);

        // Real GitHub REST shape: bare post-cutover bot assignment (`actor` = assignee `User`, `assigner` = `Bot`) -> false;
        // manual maintainer assignment (`assigner` = maintainer `User`) -> true.
        expect(hasAcceptedIssueClaim({
            atMs       : Date.parse(NOW_ISO),
            comments   : [],
            events     : [{actor: AUTHOR, assigner: BOT, assignee: AUTHOR, created_at: '2026-12-28T18:20:00Z', event: 'assigned'}],
            issue      : {...issue, assignees: [AUTHOR]},
            login      : AUTHOR.login,
            policySince: POLICY_SINCE,
            repo       : 'neomjs/neo'
        })).toBe(false);
        expect(hasAcceptedIssueClaim({
            atMs       : Date.parse(NOW_ISO),
            comments   : [],
            events     : [{actor: AUTHOR, assigner: {id: 1, login: 'tobiu', type: 'User'}, assignee: AUTHOR, created_at: '2026-12-28T18:20:00Z', event: 'assigned'}],
            issue      : {...issue, assignees: [AUTHOR]},
            login      : AUTHOR.login,
            policySince: POLICY_SINCE,
            repo       : 'neomjs/neo'
        })).toBe(true);

        // Pure decision function stays fail-closed on incomplete file lists.
        expect(decideReleaseHeldRuns({
            at         : NOW_ISO, mergedPrCount: 2,
            policyState: {complete: true, paused: [], policy: makePolicy(), regulars: []},
            pr         : {
                author_association: 'CONTRIBUTOR', body: 'Resolves #25901', changed_files: 5,
                created_at        : '2026-12-28T18:30:00Z', head: {ref: 'x', sha: SHA_1},
                merged_at         : null, number: 25999, state: 'open', user: AUTHOR
            },
            prComments: [{
                body      : prAdmissionMarker({actorId: AUTHOR.id, handledCommandId: null, outcome: 'admitted', pr: 25999, repo: 'neomjs/neo'}),
                created_at: '2026-12-28T18:31:00Z', id: 8001, user: BOT
            }],
            prFiles: [{filename: 'src/a.mjs'}],
            repo   : 'neomjs/neo'
        }).reason).toBe('files-incomplete')
    })
});
