import {
    claimRecords, closeTargets, hasUnassignedAfter, hasWithdrawalAfter,
    isOutsideHuman, isPositiveInt, isTeamPermission, isWorkflowBotComment, latestReopenEpochMs,
    lower, parseStrictIsoMs, sortByCreation
} from './claimResponse.mjs';
import {
    loadContributorPolicyState, parsePrAdmission, resolveActorPolicyStanding
} from './contributorPolicy.mjs';
import {resolveOrgMergedPrCount}      from './contributorStanding.mjs';
import {resolveContributorThroughput} from './contributorThroughput.mjs';

const
    SHA_RE                 = /^[0-9a-f]{40}$/i,
    MODES                  = new Set(['evaluate', 'maintainer-release']),
    MAX_RUN_SEARCH_RESULTS = 1000,
    MAX_RUN_SEARCH_PAGES   = 10;

export const DEFAULT_PROTECTED_FILES = Object.freeze([
    '.github/**',
    'package.json',
    'package-lock.json',
    'buildScripts/**',
    '.husky/**',
    'test/playwright/playwright.config.*'
]);

export const DEFAULT_POLL_ATTEMPTS = 3;
export const DEFAULT_POLL_DELAY_MS = 20_000;
export const PUSH_WINDOW_MS        = 24 * 60 * 60 * 1000;

/** @summary Normalizes a repository-relative POSIX path for protected-file matching. */
function normalizeRepoPath(filePath) {
    if (typeof filePath !== 'string') return '';
    return filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim()
}

/**
 * @summary Matches a repository-relative path against a protected-file glob pattern (`**` and `*`).
 * @param {String} filePath Repository-relative file path
 * @param {String} pattern  Glob pattern from `contributors/policy.json`
 * @returns {Boolean}
 */
export function matchesProtectedPattern(filePath, pattern) {
    const normalized = normalizeRepoPath(filePath),
          rule       = normalizeRepoPath(pattern);
    if (!normalized || !rule) return false;

    let regex = '^';
    for (let i = 0; i < rule.length; i++) {
        if (rule[i] === '*' && rule[i + 1] === '*') {
            if (rule[i + 2] === '/') {
                regex += '(?:.*/)?';
                i += 2
            } else {
                regex += '.*';
                i += 1
            }
        } else if (rule[i] === '*') {
            regex += '[^/]*'
        } else {
            regex += rule[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        }
    }
    regex += '$';
    return new RegExp(regex).test(normalized)
}

/**
 * @summary Lists every changed file path (including `previous_filename` on renames) matching a protected pattern.
 * @param {Object[]|String[]} files    Pull request file entries or paths
 * @param {String[]}          patterns Protected file patterns
 * @returns {String[]} Matching paths in encounter order
 */
export function findProtectedFiles(files = [], patterns = DEFAULT_PROTECTED_FILES) {
    const hits = [];
    for (const entry of files) {
        const candidates = typeof entry === 'string'
            ? [entry]
            : [entry?.filename, entry?.previous_filename].filter(Boolean);
        for (const candidate of candidates) {
            if (patterns.some(pattern => matchesProtectedPattern(candidate, pattern))) {
                hits.push(normalizeRepoPath(candidate))
            }
        }
    }
    return [...new Set(hits)]
}

/** @summary Reports whether a workflow run is still waiting on fork approval (`action_required`). */
function isHeldRun(run) {
    return run?.status === 'action_required' || run?.conclusion === 'action_required'
}

/**
 * @summary Classifies whether an `event === 'pull_request'` workflow run belongs to the target pull request.
 * Explicit `run.pull_requests` associations take precedence (never matching a run bound to another PR, even on a
 * shared commit SHA). When `pull_requests` is empty (the live fork `action_required` shape), matches strictly on
 * both `head_branch` and `head_repository.full_name`; returns `'ambiguous'` when ownership coordinates are missing.
 * @param {Object} run     Workflow run entry
 * @param {Object} target  Target pull request coordinates
 * @returns {'match'|'other'|'ambiguous'}
 */
export function classifyPrRun(run, {prNumber, headBranch = null, headRepoFullName = null} = {}) {
    if (!run || run.event !== 'pull_request') return 'other';

    if (Array.isArray(run.pull_requests) && run.pull_requests.length > 0) {
        return run.pull_requests.some(item => item?.number === prNumber) ? 'match' : 'other'
    }

    const runBranch = typeof run.head_branch === 'string' && run.head_branch ? run.head_branch : null,
          runRepo   = typeof run.head_repository?.full_name === 'string' && run.head_repository.full_name
              ? run.head_repository.full_name
              : null;

    if (headBranch && headRepoFullName && runBranch && runRepo) {
        return runBranch === headBranch && lower(runRepo) === lower(headRepoFullName) ? 'match' : 'other'
    }

    if (runBranch && headBranch && runBranch !== headBranch) return 'other';
    if (runRepo && headRepoFullName && lower(runRepo) !== lower(headRepoFullName)) return 'other';

    return 'ambiguous'
}

/**
 * @summary Counts distinct released `head_sha` pushes for this pull request inside the rolling 24-hour window,
 * using `created_at` consistently with GitHub's `created` run-list filter. Flags ambiguous non-held runs so
 * callers can fail closed rather than under-counting or conflating shared commits across PRs.
 * @param {Object[]} runs    Workflow runs from `listWorkflowRunsForRepo`
 * @param {Object}   options Matching PR coordinates and window bounds
 * @returns {{alreadyReleasedHead: Boolean, ambiguous: Boolean, releasedCount: Number, releasedShas: String[]}}
 */
export function countReleasedPushesIn24h(runs = [], {
    atMs,
    currentHeadSha,
    prNumber,
    headBranch       = null,
    headRepoFullName = null,
    windowMs         = PUSH_WINDOW_MS
} = {}) {
    const cutoff       = atMs - windowMs,
          releasedShas = new Set();
    let ambiguous = false;

    for (const run of runs) {
        if (!run || run.event !== 'pull_request') continue;
        if (isHeldRun(run) || !SHA_RE.test(run.head_sha ?? '')) continue;

        const ts = parseStrictIsoMs(run.created_at);
        if (!Number.isFinite(ts) || ts < cutoff || ts > atMs) continue;

        const ownership = classifyPrRun(run, {prNumber, headBranch, headRepoFullName});
        if (ownership === 'other') continue;
        if (ownership === 'ambiguous') {
            ambiguous = true;
            continue
        }

        releasedShas.add(run.head_sha)
    }

    return {
        alreadyReleasedHead: Boolean(currentHeadSha && releasedShas.has(currentHeadSha)),
        ambiguous,
        releasedCount      : releasedShas.size,
        releasedShas       : [...releasedShas]
    }
}

/**
 * @summary Paginates `listWorkflowRunsForRepo` with explicit completeness verification against GitHub's 1,000-result
 * filtered-search cap so truncation fails closed instead of silently under-counting pushes or missing held runs.
 * @param {Object} options Octokit client, repository scope, and query filters
 * @returns {Promise<{complete: Boolean, runs: Object[], totalCount: Number|null}>}
 */
async function listBoundedWorkflowRuns({github, params, scope}) {
    const runs       = [];
    let   totalCount = null;

    for (let page = 1; page <= MAX_RUN_SEARCH_PAGES; page++) {
        const {data} = await github.rest.actions.listWorkflowRunsForRepo({
                  ...scope,
                  ...params,
                  page,
                  per_page: 100
              }),
              pageRuns = Array.isArray(data?.workflow_runs) ? data.workflow_runs : null;

        if (!pageRuns || !Number.isInteger(data?.total_count) || data.total_count < 0) {
            return {complete: false, runs, totalCount: null}
        }
        totalCount = data.total_count;
        if (totalCount > MAX_RUN_SEARCH_RESULTS) {
            return {complete: false, runs, totalCount}
        }
        runs.push(...pageRuns);
        if (runs.length >= totalCount || pageRuns.length < 100) {
            return {complete: runs.length >= totalCount, runs, totalCount}
        }
    }

    return {complete: totalCount !== null && runs.length >= totalCount, runs, totalCount}
}

/**
 * @summary Checks whether a linked open issue carries a live `github-actions[bot]` accepted claim marker for
 * `login` (never trusting raw GitHub `assigned` events) that was neither withdrawn nor unassigned afterward.
 * Preserves an already-accepted claim even if a maintainer later removes the offered label.
 * @param {Object} options Issue state, comments, events, login, repository, and timestamp
 * @returns {Boolean}
 */
export function hasAcceptedIssueClaim({
    atMs = Date.now(),
    comments = [],
    events = [],
    issue,
    login,
    repo
} = {}) {
    if (!issue || issue.state !== 'open' || issue.pull_request) return false;

    const ordered    = sortByCreation(Array.isArray(comments) ? comments : []),
          loginLower = lower(login),
          repoLower  = lower(repo),
          epochMs    = latestReopenEpochMs(events, atMs),
          claims     = claimRecords(ordered).filter(record =>
              record.kind === 'claim' &&
              record.issue === issue.number &&
              lower(record.repo) === repoLower &&
              lower(record.login) === loginLower
          );

    if (!claims.length) return false;

    const latest     = claims.at(-1),
          botComment = ordered.find(c => c.id === latest.commentId && isWorkflowBotComment(c));
    if (!botComment) return false;

    const claimMs = parseStrictIsoMs(latest.effectiveAt ?? botComment.created_at);
    if (!Number.isFinite(claimMs) || claimMs < epochMs) return false;
    if (hasUnassignedAfter(events, loginLower, claimMs)) return false;

    const ownComments = ordered.filter(c => lower(c?.user?.login) === loginLower);
    if (hasWithdrawalAfter(ownComments, loginLower, botComment, claimMs)) return false;

    return true
}

/**
 * @summary Pure evaluation of whether held `pull_request` runs on `pr` may be released automatically.
 * @param {Object} state Collected PR, policy, claim, file, merged-PR, push-history, and throughput facts
 * @returns {{action: 'release'|'hold', reason: String, detail?: Object}}
 */
export function decideReleaseHeldRuns({
    at,
    actorPermission = null,
    eventName       = 'pull_request_target',
    expectedHeadSha = null,
    mergedPrCount   = null,
    mode            = 'evaluate',
    policyState,
    pr,
    prComments      = [],
    prFiles         = [],
    repo,
    runs            = [],
    runsComplete    = true,
    targetIssues    = [],
    throughput      = null
}) {
    if (!MODES.has(mode)) return {action: 'hold', reason: 'invalid-mode'};
    if (mode === 'maintainer-release') {
        if (eventName !== 'workflow_dispatch') return {action: 'hold', reason: 'maintainer-release-dispatch-only'};
        if (!isTeamPermission(actorPermission)) return {action: 'hold', reason: 'not-maintainer'}
    }
    if (!pr || pr.state !== 'open' || pr.merged_at || !isPositiveInt(pr.number) ||
        !isPositiveInt(pr.user?.id) || pr.user.type !== 'User' || !isOutsideHuman(pr) ||
        !SHA_RE.test(pr.head?.sha ?? '')) {
        return {action: 'hold', reason: 'ineligible-pr'}
    }
    if (expectedHeadSha && pr.head.sha !== expectedHeadSha) {
        return {action: 'hold', reason: 'head-changed'}
    }
    if (!policyState?.complete || policyState.regularsFallback) {
        return {action: 'hold', reason: 'policy-unreadable'}
    }

    const atMs     = parseStrictIsoMs(at),
          standing = resolveActorPolicyStanding({actorId: pr.user.id, at, policyState});
    if (!standing.complete || !Number.isFinite(atMs)) {
        return {action: 'hold', reason: 'policy-unreadable'}
    }
    if (standing.isPaused) {
        return {action: 'hold', reason: 'paused-account'}
    }
    if (mode === 'maintainer-release') {
        return {action: 'release', reason: 'maintainer-release'}
    }

    const prAdmission = parsePrAdmission(prComments, {actorId: pr.user.id, pr: pr.number, repo});
    if (prAdmission?.outcome === 'held') {
        return {action: 'hold', reason: 'pr-held'}
    }

    if (Number.isInteger(pr.changed_files) && prFiles.length < pr.changed_files) {
        return {action: 'hold', reason: 'files-incomplete'}
    }
    const protectedHits = findProtectedFiles(prFiles, policyState.policy.protectedFiles);
    if (protectedHits.length > 0) {
        return {action: 'hold', reason: 'protected-files', detail: {protectedFiles: protectedHits}}
    }

    const acceptedByPr    = prAdmission?.outcome === 'admitted',
          acceptedByIssue = !acceptedByPr && targetIssues.some(entry =>
              hasAcceptedIssueClaim({
                  atMs,
                  comments: entry.comments,
                  events  : entry.events,
                  issue   : entry.issue,
                  login   : pr.user.login,
                  repo
              })
          );
    if (!acceptedByPr && !acceptedByIssue) {
        return {action: 'hold', reason: 'no-accepted-claim'}
    }

    if (!runsComplete) {
        return {action: 'hold', reason: 'run-history-incomplete'}
    }
    const pushState = countReleasedPushesIn24h(runs, {
        atMs,
        currentHeadSha  : pr.head.sha,
        headBranch      : pr.head.ref,
        headRepoFullName: pr.head.repo?.full_name ?? null,
        prNumber        : pr.number
    });
    if (pushState.ambiguous) {
        return {action: 'hold', reason: 'ambiguous-run-ownership', detail: pushState}
    }
    if (!pushState.alreadyReleasedHead && pushState.releasedCount >= policyState.policy.maxReleasedPushesPerDay) {
        return {action: 'hold', reason: 'push-limit-exceeded', detail: pushState}
    }

    if (!Number.isSafeInteger(mergedPrCount) || mergedPrCount < 1) {
        return {action: 'hold', reason: 'first-time-contributor'}
    }

    const prCreatedMs   = parseStrictIsoMs(pr.created_at),
          policySinceMs = parseStrictIsoMs(policyState.policy.since),
          subjectToCap  = standing.effective && !standing.isRegular &&
              Number.isFinite(prCreatedMs) && Number.isFinite(policySinceMs) && prCreatedMs >= policySinceMs;

    if (subjectToCap) {
        if (!throughput || throughput.unknown) {
            return {action: 'hold', reason: 'throughput-unknown'}
        }
        if (throughput.outstandingCount > policyState.policy.maxOpenTickets ||
            throughput.orgCount > policyState.policy.maxTicketsPerDay) {
            return {
                action: 'hold',
                reason: 'org-cap-exceeded',
                detail: {orgCount: throughput.orgCount, outstandingCount: throughput.outstandingCount}
            }
        }
    }

    return {action: 'release', reason: 'all-conditions-met', detail: pushState}
}

/** @summary Formats the single summary line explaining why release was held or what was approved. */
function logOutcome(core, prNumber, headSha, outcome) {
    if (outcome.action === 'released') {
        core?.info?.(`PR #${prNumber} (${headSha.slice(0, 10)}): released ${outcome.approvedRunIds.length} held pull_request run(s) [${outcome.approvedRunIds.join(', ')}] in ${outcome.mode} mode (attempt ${outcome.attempts}).`);
        return outcome
    }
    const extra = outcome.detail?.protectedFiles?.length
        ? ` (${outcome.detail.protectedFiles.join(', ')})`
        : '';
    core?.info?.(`PR #${prNumber}: no held runs released — ${outcome.reason}${extra}.`);
    return outcome
}

/**
 * @summary Orchestrates held-run release for `.github/workflows/release-held-runs.yml`.
 * Short-circuits unreadable policy, paused accounts, and held PRs with zero searches (AC-4); evaluates all five
 * conditions in `evaluate` mode (plus org-cap race defense); polls up to 3 times within 1 minute for held
 * `event === 'pull_request'` runs on the exact head SHA; fails visibly (never swallows) if approval is refused.
 * @param {Object} services Octokit client, workflow context, core logger, inputs, and optional test clock/sleep
 * @returns {Promise<Object>} Outcome descriptor
 */
export async function releaseHeldRuns({
    at           = new Date().toISOString(),
    context,
    core,
    github,
    headSha      = null,
    mode         = 'evaluate',
    pollAttempts = DEFAULT_POLL_ATTEMPTS,
    pollDelayMs  = DEFAULT_POLL_DELAY_MS,
    prNumber,
    sleep        = ms => new Promise(resolve => setTimeout(resolve, ms))
}) {
    const scope     = context.repo,
          repoFull  = `${scope.owner}/${scope.repo}`,
          eventName = context.eventName,
          num       = Number(prNumber),
          expected  = typeof headSha === 'string' && headSha.trim() ? headSha.trim() : null;

    if (!MODES.has(mode)) return logOutcome(core, num, '', {action: 'hold', reason: 'invalid-mode'});
    if (!isPositiveInt(num)) return logOutcome(core, num, '', {action: 'hold', reason: 'invalid-pr-number'});

    let actorPermission = null;
    if (mode === 'maintainer-release') {
        if (eventName !== 'workflow_dispatch') {
            return logOutcome(core, num, '', {action: 'hold', reason: 'maintainer-release-dispatch-only'})
        }
        const {data: perm} = await github.rest.repos.getCollaboratorPermissionLevel({...scope, username: context.actor});
        actorPermission = perm?.permission ?? null;
        if (!isTeamPermission(actorPermission)) {
            return logOutcome(core, num, '', {action: 'hold', reason: 'not-maintainer'})
        }
    }

    const {data: pr} = await github.rest.pulls.get({...scope, pull_number: num});
    if (!pr || pr.state !== 'open' || pr.merged_at || !isPositiveInt(pr.user?.id) ||
        pr.user.type !== 'User' || !isOutsideHuman(pr) || !SHA_RE.test(pr.head?.sha ?? '')) {
        return logOutcome(core, num, pr?.head?.sha ?? '', {action: 'hold', reason: 'ineligible-pr'})
    }
    if (expected && pr.head.sha !== expected) {
        return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'head-changed'})
    }

    const {data: authorPerm} = await github.rest.repos.getCollaboratorPermissionLevel({...scope, username: pr.user.login});
    if (isTeamPermission(authorPerm?.permission)) {
        return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'team-author'})
    }

    const policyState = await loadContributorPolicyState({github, logger: core});
    if (!policyState.complete || policyState.regularsFallback) {
        return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'policy-unreadable'})
    }

    const standing = resolveActorPolicyStanding({actorId: pr.user.id, at, policyState});
    if (!standing.complete) {
        return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'policy-unreadable'})
    }
    if (standing.isPaused) {
        return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'paused-account'})
    }

    if (mode === 'evaluate') {
        const prComments  = await github.paginate(github.rest.issues.listComments, {...scope, issue_number: num, per_page: 100}),
              prAdmission = parsePrAdmission(prComments, {actorId: pr.user.id, pr: num, repo: repoFull});
        if (prAdmission?.outcome === 'held') {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'pr-held'})
        }

        const prFiles = await github.paginate(github.rest.pulls.listFiles, {...scope, pull_number: num, per_page: 100});
        if (Number.isInteger(pr.changed_files) && prFiles.length < pr.changed_files) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'files-incomplete'})
        }
        const protectedHits = findProtectedFiles(prFiles, policyState.policy.protectedFiles);
        if (protectedHits.length > 0) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'protected-files', detail: {protectedFiles: protectedHits}})
        }

        const targets      = closeTargets(pr.body || '', repoFull),
              targetIssues = [];
        if (prAdmission?.outcome !== 'admitted') {
            for (const issueNumber of targets) {
                try {
                    const [{data: issue}, comments, events] = await Promise.all([
                        github.rest.issues.get({...scope, issue_number: issueNumber}),
                        github.paginate(github.rest.issues.listComments, {...scope, issue_number: issueNumber, per_page: 100}),
                        github.paginate(github.rest.issues.listEvents, {...scope, issue_number: issueNumber, per_page: 100})
                    ]);
                    targetIssues.push({comments, events, issue})
                } catch {
                    // Unreadable linked issue simply fails to provide claim proof.
                }
            }
            const atMs = parseStrictIsoMs(at);
            if (!targetIssues.some(entry => hasAcceptedIssueClaim({
                atMs,
                comments: entry.comments,
                events  : entry.events,
                issue   : entry.issue,
                login   : pr.user.login,
                repo    : repoFull
            }))) {
                return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'no-accepted-claim'})
            }
        }

        const atMs        = parseStrictIsoMs(at),
              sinceIso    = new Date(atMs - PUSH_WINDOW_MS).toISOString().replace(/\.\d{3}Z$/, 'Z'),
              historyArgs = {created: `>=${sinceIso}`, event: 'pull_request'};
        if (pr.head.ref) historyArgs.branch = pr.head.ref;

        const history = await listBoundedWorkflowRuns({github, params: historyArgs, scope});
        if (!history.complete) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'run-history-incomplete'})
        }

        const recentRuns = history.runs,
              pushCheck  = countReleasedPushesIn24h(recentRuns, {
                  atMs,
                  currentHeadSha  : pr.head.sha,
                  headBranch      : pr.head.ref,
                  headRepoFullName: pr.head.repo?.full_name ?? null,
                  prNumber        : num
              });
        if (pushCheck.ambiguous) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'ambiguous-run-ownership', detail: pushCheck})
        }
        if (!pushCheck.alreadyReleasedHead && pushCheck.releasedCount >= policyState.policy.maxReleasedPushesPerDay) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'push-limit-exceeded', detail: pushCheck})
        }

        const {count: mergedPrCount} = await resolveOrgMergedPrCount({
            github,
            logger                 : core,
            login                  : pr.user.login,
            owner                  : scope.owner,
            requireExplicitComplete: true
        });
        if (mergedPrCount < 1) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'first-time-contributor'})
        }

        const prCreatedMs   = parseStrictIsoMs(pr.created_at),
              policySinceMs = parseStrictIsoMs(policyState.policy.since),
              subjectToCap  = standing.effective && !standing.isRegular &&
                  Number.isFinite(prCreatedMs) && Number.isFinite(policySinceMs) && prCreatedMs >= policySinceMs;

        let throughput = null;
        if (subjectToCap) {
            throughput = await resolveContributorThroughput({
                actorId             : pr.user.id,
                at,
                github,
                includeClaimActivity: true,
                loadPolicy          : false,
                logger              : core,
                login               : pr.user.login,
                mergedPrCount,
                mode                : 'pr',
                owner               : scope.owner,
                policyState,
                repo                : scope.repo,
                triggeringPr        : {
                    admission         : prAdmission?.outcome ?? null,
                    body              : pr.body || '',
                    createdAt         : pr.created_at,
                    id                : pr.id,
                    linkedIssueNumbers: targets,
                    number            : num,
                    repository        : repoFull
                }
            });
        }

        const decision = decideReleaseHeldRuns({
            actorPermission,
            at,
            eventName,
            expectedHeadSha: expected,
            mergedPrCount,
            mode,
            policyState,
            pr,
            prComments,
            prFiles,
            repo           : repoFull,
            runs           : recentRuns,
            runsComplete   : history.complete,
            targetIssues,
            throughput
        });
        if (decision.action !== 'release') {
            return logOutcome(core, num, pr.head.sha, decision)
        }
    }

    const totalAttempts = Math.max(1, Number(pollAttempts) || DEFAULT_POLL_ATTEMPTS),
          approvedIds   = new Set(),
          prCoords      = {
              headBranch      : pr.head.ref,
              headRepoFullName: pr.head.repo?.full_name ?? null,
              prNumber        : num
          };
    let   lastApprovalAttempt = 0;

    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        const {data: livePr} = await github.rest.pulls.get({...scope, pull_number: num});
        if (!livePr || livePr.state !== 'open' || livePr.head?.sha !== pr.head.sha) {
            return logOutcome(core, num, pr.head.sha, {
                action        : 'hold',
                approvedRunIds: [...approvedIds],
                reason        : 'head-changed'
            })
        }

        const headHistory = await listBoundedWorkflowRuns({
            github,
            params: {event: 'pull_request', head_sha: pr.head.sha},
            scope
        });
        if (!headHistory.complete) {
            return logOutcome(core, num, pr.head.sha, {
                action        : 'hold',
                approvedRunIds: [...approvedIds],
                reason        : 'run-history-incomplete'
            })
        }

        const toApprove = [];
        for (const run of headHistory.runs) {
            if (!run || run.event !== 'pull_request' || run.head_sha !== pr.head.sha ||
                !isHeldRun(run) || !isPositiveInt(run.id)) continue;

            const ownership = classifyPrRun(run, prCoords);
            if (ownership === 'ambiguous') {
                return logOutcome(core, num, pr.head.sha, {
                    action        : 'hold',
                    approvedRunIds: [...approvedIds],
                    reason        : 'ambiguous-run-ownership'
                })
            }
            if (ownership === 'match' && !approvedIds.has(run.id)) {
                toApprove.push(run)
            }
        }

        for (const run of toApprove) {
            await github.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve', {
                ...scope,
                run_id: run.id
            });
            approvedIds.add(run.id);
            lastApprovalAttempt = attempt
        }

        if (approvedIds.size > 0 && toApprove.length === 0) {
            break
        }

        if (attempt < totalAttempts) {
            await sleep(pollDelayMs)
        }
    }

    if (approvedIds.size > 0) {
        return logOutcome(core, num, pr.head.sha, {
            action        : 'released',
            approvedRunIds: [...approvedIds],
            attempts      : lastApprovalAttempt,
            head          : pr.head.sha,
            mode,
            number        : num
        })
    }

    return logOutcome(core, num, pr.head.sha, {
        action  : 'none',
        attempts: totalAttempts,
        head    : pr.head.sha,
        mode,
        number  : num,
        reason  : 'no-held-runs'
    })
}
