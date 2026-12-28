import {
    claimRecords, closeTargets, curatedLabel, hasUnassignedAfter, hasWithdrawalAfter,
    isOutsideHuman, isPositiveInt, isTeamPermission, isWorkflowBotComment, latestReopenEpochMs,
    lower, parseStrictIsoMs, sortByCreation
} from './claimResponse.mjs';
import {
    loadContributorPolicyState, parsePrAdmission, resolveActorPolicyStanding
} from './contributorPolicy.mjs';
import {resolveOrgMergedPrCount}      from './contributorStanding.mjs';
import {resolveContributorThroughput} from './contributorThroughput.mjs';

const
    SHA_RE = /^[0-9a-f]{40}$/i,
    MODES  = new Set(['evaluate', 'maintainer-release']);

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

/** @summary Reports whether an `event === 'pull_request'` workflow run belongs to the target pull request. */
function belongsToPr(run, {prNumber, headBranch, headRepoFullName, currentHeadSha}) {
    if (!run || run.event !== 'pull_request') return false;
    if (currentHeadSha && run.head_sha === currentHeadSha) return true;
    if (Array.isArray(run.pull_requests) && run.pull_requests.some(item => item?.number === prNumber)) return true;
    if (headBranch && headRepoFullName &&
        run.head_branch === headBranch &&
        lower(run.head_repository?.full_name) === lower(headRepoFullName)) {
        return true
    }
    return false
}

/**
 * @summary Counts distinct released `head_sha` pushes for this pull request inside the rolling 24-hour window.
 * Non-`pull_request` events and still-held (`action_required`) runs are ignored; same-SHA re-triggers (such as
 * PR body edits) share one SHA and count as zero additional pushes.
 * @param {Object[]} runs    Workflow runs from `listWorkflowRunsForRepo`
 * @param {Object}   options Matching PR coordinates and window bounds
 * @returns {{alreadyReleasedHead: Boolean, releasedCount: Number, releasedShas: String[]}}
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

    for (const run of runs) {
        if (!belongsToPr(run, {prNumber, headBranch, headRepoFullName, currentHeadSha})) continue;
        if (isHeldRun(run) || !SHA_RE.test(run.head_sha ?? '')) continue;

        const ts = parseStrictIsoMs(run.run_started_at ?? run.created_at);
        if (!Number.isFinite(ts) || ts <= cutoff || ts > atMs) continue;

        releasedShas.add(run.head_sha)
    }

    return {
        alreadyReleasedHead: Boolean(currentHeadSha && releasedShas.has(currentHeadSha)),
        releasedCount      : releasedShas.size,
        releasedShas       : [...releasedShas]
    }
}

/**
 * @summary Checks whether a linked offered issue carries a live `github-actions[bot]` accepted claim marker for
 * `login` (never trusting raw GitHub `assigned` events) that was neither withdrawn nor unassigned afterward.
 * @param {Object} options Issue state, comments, events, login, offered labels, repository, and timestamp
 * @returns {Boolean}
 */
export function hasAcceptedIssueClaim({
    atMs = Date.now(),
    comments = [],
    events = [],
    issue,
    login,
    offeredLabels,
    repo
} = {}) {
    if (!issue || issue.state !== 'open' || issue.pull_request || !curatedLabel(issue, offeredLabels)) return false;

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
                  comments     : entry.comments,
                  events       : entry.events,
                  issue        : entry.issue,
                  login        : pr.user.login,
                  offeredLabels: policyState.policy.offeredLabels,
                  repo
              })
          );
    if (!acceptedByPr && !acceptedByIssue) {
        return {action: 'hold', reason: 'no-accepted-claim'}
    }

    const pushState = countReleasedPushesIn24h(runs, {
        atMs,
        currentHeadSha  : pr.head.sha,
        headBranch      : pr.head.ref,
        headRepoFullName: pr.head.repo?.full_name ?? null,
        prNumber        : pr.number
    });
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
                comments     : entry.comments,
                events       : entry.events,
                issue        : entry.issue,
                login        : pr.user.login,
                offeredLabels: policyState.policy.offeredLabels,
                repo         : repoFull
            }))) {
                return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'no-accepted-claim'})
            }
        }

        const atMs       = parseStrictIsoMs(at),
              sinceIso   = new Date(atMs - PUSH_WINDOW_MS).toISOString().replace(/\.\d{3}Z$/, 'Z'),
              recentRuns = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, {
                  ...scope, created: `>=${sinceIso}`, event: 'pull_request', per_page: 100
              }),
              pushCheck   = countReleasedPushesIn24h(recentRuns, {
                  atMs,
                  currentHeadSha  : pr.head.sha,
                  headBranch      : pr.head.ref,
                  headRepoFullName: pr.head.repo?.full_name ?? null,
                  prNumber        : num
              });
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
            targetIssues,
            throughput
        });
        if (decision.action !== 'release') {
            return logOutcome(core, num, pr.head.sha, decision)
        }
    }

    const totalAttempts = Math.max(1, Number(pollAttempts) || DEFAULT_POLL_ATTEMPTS);
    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        const {data: livePr} = await github.rest.pulls.get({...scope, pull_number: num});
        if (!livePr || livePr.state !== 'open' || livePr.head?.sha !== pr.head.sha) {
            return logOutcome(core, num, pr.head.sha, {action: 'hold', reason: 'head-changed'})
        }

        const headRuns = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, {
                  ...scope, event: 'pull_request', head_sha: pr.head.sha, per_page: 100
              }),
              heldRuns = headRuns.filter(run =>
                  run?.event === 'pull_request' &&
                  run.head_sha === pr.head.sha &&
                  isHeldRun(run) &&
                  isPositiveInt(run.id)
              );

        if (heldRuns.length > 0) {
            const approvedRunIds = [];
            for (const run of heldRuns) {
                await github.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve', {
                    ...scope,
                    run_id: run.id
                });
                approvedRunIds.push(run.id)
            }
            return logOutcome(core, num, pr.head.sha, {
                action  : 'released',
                approvedRunIds,
                attempts: attempt,
                head    : pr.head.sha,
                mode,
                number  : num
            })
        }

        if (attempt < totalAttempts) {
            await sleep(pollDelayMs)
        }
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
