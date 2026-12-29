/**
 * @module buildScripts/util/claimExpiry
 * @summary Decides scheduled claim release, withdrawal and pull-request lifecycle transitions, and post-expiry
 * competing-PR fallback coordination on open curated issues using the canonical rules in `claimResponse.mjs`.
 */
import {
    CLAIM_24H_SINCE,
    CLAIM_RELEASE_SINCE,
    CLAIM_WINDOW_HOURS,
    CONTINUATION_PATTERN,
    LEGACY_CLAIM_WINDOW_DAYS,
    REPO_PATTERN,
    REVIEW_RESPONSE_WINDOW_HOURS,
    alternativeOptions,
    assertPullRequestIdentity,
    claimRecords,
    claimText,
    closeTargets,
    curatedLabel,
    evaluateClaimState,
    evaluatePullRequestQualification,
    follows,
    formatList,
    hasUnassignedAfter,
    hasWithdrawalAfter,
    hasWithdrawalDenial,
    holders,
    isCapacityRefusal,
    isClaim,
    isClaimReply,
    isOutsideAssignee,
    isOutsideHuman,
    isPositiveInt,
    isRefusalCovering,
    isTeamPermission,
    isWithdrawal,
    isWithdrawalReply,
    isWorkflowBotComment,
    lower,
    openPrsBy,
    overlapMarker,
    pickAlternatives,
    refusedClaim,
    releaseMarker,
    replyFooter,
    sortByCreation,
    staleAssignees,
    withdrawalMarker
} from './claimResponse.mjs';

/** @summary Case-insensitive lookup supporting either a `Map` or plain object. */
function lookupMap(table, keyLower) {
    if (table instanceof Map) {
        for (const [key, value] of table.entries()) {
            if (lower(key) === keyLower) return value
        }
        return undefined
    }
    if (table && typeof table === 'object') {
        for (const [key, value] of Object.entries(table)) {
            if (lower(key) === keyLower) return value
        }
    }
    return undefined
}

/**
 * @summary Builds the versioned expiry marker appended to a scheduled claim-expiry notice so repeat runs converge
 * without posting duplicate notices for the same assignment.
 * @param {Object} options
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} options.issue Curated issue number
 * @param {String} options.login Released assignee's login
 * @param {String} options.assignedAt ISO timestamp of the expired `assigned` event
 * @returns {String}
 */
export function expiryMarker({repo, issue, login, assignedAt}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(issue)) throw new Error(`Invalid issue number: ${issue}`);
    if (typeof login !== 'string' || !login) throw new Error(`Invalid assignee login: ${login}`);
    if (typeof assignedAt !== 'string' || !Number.isFinite(Date.parse(assignedAt))) {
        throw new Error(`Invalid assignedAt timestamp: ${assignedAt}`)
    }

    return `<!-- neo-claim:v1 ${JSON.stringify({kind: 'expiry', repo, issue, login, assignedAt})} -->`
}

/**
 * @summary Builds the versioned coordination marker appended to competing-PR fallback notices.
 * @param {Object} options
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} options.issue Curated issue number
 * @param {Number} options.pr Selected competing pull request number
 * @param {String} options.to Target channel (`issue`, `pr:<n>`, etc.)
 * @returns {String}
 */
export function coordinationMarker({repo, issue, pr, to}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(issue)) throw new Error(`Invalid issue number: ${issue}`);
    if (!isPositiveInt(pr)) throw new Error(`Invalid pull request number: ${pr}`);
    if (typeof to !== 'string' || !to) throw new Error(`Invalid coordination target: ${to}`);

    return `<!-- neo-claim:v1 ${JSON.stringify({kind: 'coordination', repo, issue, pr, to})} -->`
}

/**
 * @summary Renders the short automatic notice posted after verified removal of an expired or withdrawn outside
 * contributor claim, preserving truthful wording for 24h, review-response, grandfathered 3d, and withdrawal releases.
 * @param {Object} options
 * @param {String} options.claimant Released assignee's login
 * @param {String} options.marker Versioned {@link expiryMarker} string
 * @param {String} [options.policy='24h'] `'24h'` or `'3d-grandfathered'`
 * @param {String} [options.reason='expired-24h'] Expiry reason
 * @param {String[]} [options.remainingAssignees=[]] Other assignees still assigned after this release
 * @param {Object[]} [options.remainingOpenPrs=[]] Open pull requests in this repository still holding the issue
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.withdrawn=false] True when the claimant explicitly withdrew before the sweep ran
 * @returns {String}
 */
export function renderExpiryNotice({claimant, marker, policy = '24h', reason = 'expired-24h', remainingAssignees = [], remainingOpenPrs = [], repoUrl, withdrawn = false}) {
    const
        footer = replyFooter(repoUrl, marker, {kind: 'notice'}),
        lead   = withdrawn
            ? `Released @${claimant}'s claim after their withdrawal.`
            : reason === 'review-response-expired'
                ? `Released @${claimant}'s claim after ${REVIEW_RESPONSE_WINDOW_HOURS} hours without a substantive file-changing response to requested changes.`
                : policy === '3d-grandfathered'
                    ? `Released @${claimant}'s claim after ${LEGACY_CLAIM_WINDOW_DAYS} days without an update or open pull request.`
                    : `Released @${claimant}'s claim after ${CLAIM_WINDOW_HOURS} hours without a timely, substantive, ready-for-review pull request.`;

    if (remainingAssignees.length > 0 || remainingOpenPrs.length > 0) {
        const
            person  = login => `[${login}](https://github.com/${login})`,
            reasons = [
                ...remainingAssignees.map(login => `it is still assigned to ${person(login)}`),
                ...remainingOpenPrs.map(pr => `#${pr.number} is open for it`)
            ];

        return [
            lead,
            '',
            `Other active work still holds this issue (${formatList(reasons)}). Once it is free, anyone (including @${claimant}) can comment \`/claim\` to take it.`,
            '',
            footer
        ].join('\n')
    }

    return [
        lead,
        '',
        `This issue is free again — anyone (including @${claimant}) can comment \`/claim\` to take it.`,
        '',
        footer
    ].join('\n')
}

/**
 * @summary Selects the oldest eligible, substantive, ready-for-review, linked competing pull request after an
 * unprotected claim expires or is withdrawn. Never selects unlinked, blocked (conflicting or failing checks), draft,
 * zero-diff, bot, team, or over-cap pull requests, and returns explicit `unknown` whenever event/PR history or
 * required eligibility inputs are incomplete.
 * @param {Object} options
 * @param {String|Number} options.at Evaluation timestamp (ISO string or epoch ms)
 * @param {Map|Object} [options.claimLimits] Optional map of login -> allowed curated claim limit (`1` or `2`)
 * @param {String[]} [options.excludeLogins=[]] Logins excluded from winning fallback (e.g. expired/withdrawing author)
 * @param {Map|Object} [options.heldByAuthorMap] Optional map of login -> open curated issue numbers already held
 * @param {Object} options.issue Target curated issue
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests targeting `issue`
 * @param {Map|Object} [options.permissions] Optional map of login -> collaborator permission
 * @param {String} options.repository `owner/name`
 * @param {Map|Object} [options.throughputs] Optional map of login -> throughput evaluation (fail closed on unknown/overLimit)
 * @returns {{candidate: Object|null, eligible: Object[], reason: String, rejected: Object[], status: String}}
 */
export function selectCompetingPrCandidate({
    at, claimLimits, excludeLogins = [], heldByAuthorMap, issue, openPullRequests = [], permissions, repository, throughputs
}) {
    const atMs = typeof at === 'number' ? at : Date.parse(at);
    if (!Number.isFinite(atMs)) throw new Error(`Invalid evaluation timestamp: ${at}`);

    const
        repoLower = lower(repository),
        excluded  = new Set(excludeLogins.map(lower)),
        eligible  = [],
        rejected  = [];

    if (!Array.isArray(openPullRequests)) {
        return {candidate: null, eligible: [], reason: 'incomplete-linked-prs', rejected: [], status: 'unknown'}
    }

    for (const pr of openPullRequests) {
        if (!pr || lower(pr.repository) !== repoLower || (pr.state && pr.state !== 'OPEN')) continue;
        const author = pr.author;
        if (!author || pr.authorType === 'Bot') {
            rejected.push({number: pr.number, reason: 'bot-or-missing-author'});
            continue
        }
        const authorLower = lower(author);
        if (excluded.has(authorLower)) {
            rejected.push({number: pr.number, reason: 'prior-claimant'});
            continue
        }
        if (pr.historyIncomplete === true) {
            return {candidate: null, eligible: [], reason: 'incomplete-pr-history', rejected, status: 'unknown'}
        }
        if (pr.admissionUnknown === true) {
            return {candidate: null, eligible: [], reason: 'incomplete-pr-admission', rejected, status: 'unknown'}
        }

        const prAdmissionRec = Array.isArray(pr.comments)
            ? claimRecords(sortByCreation(pr.comments)).findLast(rec =>
                rec.kind === 'pr-admission' && lower(rec.repo) === repoLower &&
                rec.pr === pr.number && (!isPositiveInt(pr.authorId) || rec.actorId === pr.authorId)
            )
            : null;
        const prAdmission = pr.admission ?? prAdmissionRec?.outcome ?? null;
        if (prAdmission === 'held') {
            rejected.push({number: pr.number, reason: 'pr-held'});
            continue
        }

        const createdMs = Date.parse(pr.createdAt);
        if (!Number.isFinite(createdMs)) {
            return {candidate: null, eligible: [], reason: 'incomplete-pr-timestamps', rejected, status: 'unknown'}
        }

        if (permissions !== undefined) {
            const perm = lookupMap(permissions, authorLower);
            if (perm === undefined) {
                return {candidate: null, eligible: [], reason: 'incomplete-permissions', rejected, status: 'unknown'}
            }
            let team;
            try {
                team = isTeamPermission(perm)
            } catch {
                return {candidate: null, eligible: [], reason: 'incomplete-permissions', rejected, status: 'unknown'}
            }
            if (team) {
                rejected.push({number: pr.number, reason: 'team-permission'});
                continue
            }
        }

        const evalPr = evaluatePullRequestQualification(pr, {
            atMs, claimantLogin: author, deadlineMs: Infinity, issueNumber: issue?.number, rejectBlocked: true, repository
        });
        if (evalPr.unknown) {
            return {candidate: null, eligible: [], reason: evalPr.reason || 'incomplete-pr-history', rejected, status: 'unknown'}
        }
        if (!evalPr.qualified) {
            rejected.push({number: pr.number, reason: evalPr.reason});
            continue
        }

        if (heldByAuthorMap !== undefined) {
            const held = lookupMap(heldByAuthorMap, authorLower);
            if (!Array.isArray(held)) {
                return {candidate: null, eligible: [], reason: 'incomplete-standing', rejected, status: 'unknown'}
            }
            const limit = lookupMap(claimLimits, authorLower) === 2 ? 2 : 1;
            const other = [...new Set(held)].filter(num => num !== issue?.number);
            if (other.length >= limit) {
                rejected.push({number: pr.number, reason: 'claim-cap-exceeded'});
                continue
            }
        }

        if (throughputs !== undefined) {
            const tp = lookupMap(throughputs, pr.number) ?? lookupMap(throughputs, String(pr.number)) ?? lookupMap(throughputs, authorLower);
            if (!tp || tp.unknown || tp.status === 'unknown') {
                return {candidate: null, eligible: [], reason: 'incomplete-throughput', rejected, status: 'unknown'}
            }
            if (tp.overLimit || tp.allowed === false || tp.paused ||
                (curatedLabel(issue, tp.offeredLabels) === 'good first issue' && tp.goodFirstIssueBlocked)) {
                rejected.push({number: pr.number, reason: tp.paused ? 'account-paused' : tp.goodFirstIssueBlocked ? 'good-first-issue-ineligible' : 'throughput-cap-exceeded'});
                continue
            }
        }

        const sortId = pr.databaseId ?? pr.number;
        eligible.push({...pr, author, createdMs, sortId})
    }

    eligible.sort((a, b) => a.createdMs - b.createdMs || (a.sortId || 0) - (b.sortId || 0));

    return eligible.length > 0
        ? {candidate: eligible[0], eligible, reason: 'oldest-eligible-pr', rejected, status: 'selected'}
        : {candidate: null, eligible: [], reason: 'no-eligible-competing-pr', rejected, status: 'none'}
}

/**
 * @summary Renders truthful, non-coercive coordination copy for competing-PR custody fallback after unprotected expiry
 * or withdrawal. Always assigns review custody only — never automatic merge or automatic closure.
 * @param {Object} options
 * @param {Number} options.issueNumber Curated issue number
 * @param {String} options.marker Versioned {@link coordinationMarker}
 * @param {Number[]} [options.otherCompetingPrs=[]] Other open competing PR numbers, if any
 * @param {String} options.priorAuthor Prior claimant login
 * @param {Number|null} [options.priorPrNumber=null] Prior claimant's open PR number, if any
 * @param {String} options.priorReason `'withdrawn'|'review-response-expired'|'expired-24h'|'expired-3d'`
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {String} options.target `'issue'|'winner-pr'|'prior-pr'`
 * @param {String} options.winnerAuthor Selected competing PR author login
 * @param {Number} options.winnerPrNumber Selected competing PR number
 * @returns {String}
 */
export function renderCoordinationNotice({
    issueNumber, marker, otherCompetingPrs = [], priorAuthor, priorPrNumber = null, priorReason = 'expired-24h',
    repoUrl, target = 'issue', winnerAuthor, winnerPrNumber
}) {
    const
        footer   = replyFooter(repoUrl, marker, {kind: 'notice'}),
        endedWhy = priorReason === 'withdrawn'
            ? `@${priorAuthor} explicitly withdrew their claim on #${issueNumber}`
            : priorReason === 'review-response-expired'
                ? `@${priorAuthor}'s 24-hour review-response window on #${issueNumber} expired without a substantive file-changing update`
                : `@${priorAuthor}'s claim window on #${issueNumber} expired without a timely, substantive, ready-for-review pull request`;

    if (target === 'winner-pr') {
        return [
            `Coordination update for @${winnerAuthor}: ${endedWhy}.`,
            '',
            `Because #${winnerPrNumber} is the oldest eligible same-scope pull request targeting #${issueNumber}, review custody and issue assignment are moving to @${winnerAuthor}. Custody grants review priority only — it is not an automatic merge, and normal standing, independent cross-family review, and green CI checks still apply.${priorPrNumber ? ` #${priorPrNumber} is not automatically closed.` : ''}`,
            '',
            footer
        ].join('\n')
    }

    if (target === 'prior-pr') {
        return [
            `Coordination update for @${priorAuthor}: ${endedWhy}.`,
            '',
            `Review custody on #${issueNumber} is moving to #${winnerPrNumber} by [${winnerAuthor}](https://github.com/${winnerAuthor}) as the oldest eligible same-scope pull request. Your pull request #${priorPrNumber} is not automatically closed — maintainers will coordinate truthfully if distinct residual scope remains or if #${winnerPrNumber} does not land.`,
            '',
            footer
        ].join('\n')
    }

    const othersNote = otherCompetingPrs.length > 0
        ? ` Other open pull requests (${formatList(otherCompetingPrs.map(n => `#${n}`))}) remain open without automatic closure.`
        : '';

    return [
        `Claim coordination update on #${issueNumber}: ${endedWhy}.`,
        '',
        `Because #${winnerPrNumber} by @${winnerAuthor} is the oldest eligible, substantive, same-scope pull request, review custody is moving to @${winnerAuthor}. Assignment records custody only — never automatic merge or automatic closure, and normal standing, independent review, and CI checks still apply.${priorPrNumber ? ` @${priorAuthor}'s pull request #${priorPrNumber} stays open without automatic closure.` : ''}${othersNote}`,
        '',
        footer
    ].join('\n')
}

/**
 * @summary Decides post-expiry / post-withdrawal competing-PR custody transfer and deduplicated non-coercive
 * coordination notices for both authors. Never auto-merges or auto-closes any PR.
 * @param {Object} options
 * @returns {{assign: String|null, candidate: Object|null, notices: Object[], reason: String, status: String}}
 */
export function decideCompetingPrCoordination({
    at, claimLimits, comments = [], heldByAuthorMap, issue, openPullRequests = [], permissions,
    priorAuthor, priorPrComments = [], priorPrNumber = null, priorReason = 'expired-24h', repoUrl, throughputs, winnerPrComments = []
}) {
    const repository = new URL(repoUrl).pathname.slice(1),
          repoLower  = lower(repository),
          selection  = selectCompetingPrCandidate({
              at, claimLimits, excludeLogins: priorAuthor ? [priorAuthor] : [],
              heldByAuthorMap, issue, openPullRequests, permissions, repository, throughputs
          });

    if (selection.status !== 'selected') {
        return {assign: null, candidate: null, notices: [], reason: selection.reason, status: selection.status}
    }

    const
        winner            = selection.candidate,
        otherCompetingPrs = selection.eligible.slice(1).map(pr => pr.number),
        hasMarker         = (list, to) => claimRecords(list).some(rec =>
            rec.kind === 'coordination' && lower(rec.repo) === repoLower &&
            rec.issue === issue.number && rec.pr === winner.number && rec.to === to
        ),
        notices           = [],
        base              = {
            issueNumber: issue.number, otherCompetingPrs, priorAuthor, priorPrNumber, priorReason,
            repoUrl, winnerAuthor: winner.author, winnerPrNumber: winner.number
        };

    if (!hasMarker(comments, 'issue')) {
        const marker = coordinationMarker({issue: issue.number, pr: winner.number, repo: repository, to: 'issue'});
        notices.push({body: renderCoordinationNotice({...base, marker, target: 'issue'}), issueNumber: issue.number, marker, target: 'issue'})
    }
    if (!hasMarker(winnerPrComments, `pr:${winner.number}`)) {
        const marker = coordinationMarker({issue: issue.number, pr: winner.number, repo: repository, to: `pr:${winner.number}`});
        notices.push({body: renderCoordinationNotice({...base, marker, target: 'winner-pr'}), issueNumber: winner.number, marker, target: 'winner-pr'})
    }
    if (isPositiveInt(priorPrNumber) && !hasMarker(priorPrComments, `pr:${priorPrNumber}`)) {
        const marker = coordinationMarker({issue: issue.number, pr: winner.number, repo: repository, to: `pr:${priorPrNumber}`});
        notices.push({body: renderCoordinationNotice({...base, marker, target: 'prior-pr'}), issueNumber: priorPrNumber, marker, target: 'prior-pr'})
    }

    return {assign: winner.author, candidate: winner, notices, reason: selection.reason, status: 'coordinate'}
}

/**
 * @summary Evaluates an open curated issue at an explicit timestamp `now` for scheduled release of verified inactive
 * or withdrawn outside contributor claims via canonical {@link evaluateClaimState}. Fails closed with zero releases on
 * incomplete comments, events, edit history, linked PRs, or missing collaborator permissions, preserves team, active,
 * grandfathered, extended, and protected-PR claims, and computes post-expiry competing-PR custody fallback when eligible.
 * @param {Object} options
 * @param {Map|Object} [options.claimLimits] Optional standing limits for competing-PR fallback candidates
 * @param {Object[]} [options.comments] Issue comments in REST shape
 * @param {Object[]} [options.events] Issue events (`assigned`, `unassigned`, `reopened`, `assignee.login`, `created_at`)
 * @param {Map|Object} [options.heldByAuthorMap] Optional open curated assignments per competing-PR author
 * @param {Object} options.issue Target REST issue payload
 * @param {String|Number} options.now Explicit evaluation timestamp (ISO string or epoch ms)
 * @param {Object[]} [options.openPullRequests] Open pull requests targeting `issue`
 * @param {Map|Object} [options.permissions] Collaborator permission per assignee/author login
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @returns {{fallback: Object|null, releases: Object[], skipped: Object[]}}
 */
export function decideScheduledExpiry({
    claimLimits, comments, events, heldByAuthorMap, issue, now, openPullRequests, permissions,
    policySince = CLAIM_24H_SINCE, repoUrl, throughputs
}) {
    const nowMs = typeof now === 'number' ? now : Date.parse(now);
    if (!Number.isFinite(nowMs)) throw new Error(`Invalid scheduled sweep timestamp: ${now}`);

    const repository = new URL(repoUrl).pathname.slice(1);
    if (!REPO_PATTERN.test(repository)) throw new Error(`Invalid repository URL: ${repoUrl}`);
    const repoLower = lower(repository);

    if (!issue || issue.pull_request || issue.state !== 'open' || !isPositiveInt(issue.number)) {
        return {releases: [], skipped: [{assignee: null, reason: 'not-open-issue'}]}
    }
    if (!curatedLabel(issue)) {
        return {releases: [], skipped: [{assignee: null, reason: 'not-curated'}]}
    }
    if (!Array.isArray(issue.assignees) || issue.assignees.length < 1) {
        return {releases: [], skipped: [{assignee: null, reason: 'no-assignees'}]}
    }
    if (!Array.isArray(comments) || comments.some(item => !item || typeof item !== 'object' || !Number.isFinite(Date.parse(item.created_at)))) {
        return {releases: [], skipped: [{assignee: null, reason: 'incomplete-comments'}]}
    }
    if (!Array.isArray(events) || events.some(ev =>
        !ev || typeof ev !== 'object' ||
        ((ev.event === 'assigned' || ev.event === 'unassigned') &&
            (!Number.isFinite(Date.parse(ev.created_at)) || typeof ev.assignee?.login !== 'string' || !ev.assignee.login))
    )) {
        return {releases: [], skipped: [{assignee: null, reason: 'incomplete-assignment-history'}]}
    }
    if (!Array.isArray(openPullRequests) || openPullRequests.some(pr =>
        !pr || typeof pr !== 'object' || !isPositiveInt(pr.number) ||
        typeof pr.repository !== 'string' || !REPO_PATTERN.test(pr.repository) ||
        (pr.author != null && (typeof pr.author !== 'string' || !pr.author.trim()))
    )) {
        return {releases: [], skipped: [{assignee: null, reason: 'incomplete-linked-prs'}]}
    }

    const
        sortedComments        = sortByCreation(comments),
        sortedEvents          = sortByCreation(events),
        existingExpiryRecords = claimRecords(sortedComments).filter(record =>
            record.kind === 'expiry' && lower(record.repo) === repoLower && record.issue === issue.number
        ),
        expired               = [],
        skipped               = [];

    for (const assignee of issue.assignees) {
        if (!assignee || typeof assignee.login !== 'string' || !assignee.login) {
            skipped.push({assignee: null, reason: 'incomplete-assignee'});
            continue
        }

        const
            login      = assignee.login,
            loginLower = lower(login);

        if (assignee.type === 'Bot') {
            skipped.push({assignee: login, reason: 'bot-assignee'});
            continue
        }

        const permission = lookupMap(permissions, loginLower);
        if (permission === undefined) {
            skipped.push({assignee: login, reason: 'incomplete-permissions'});
            continue
        }

        let team;
        try {
            team = isTeamPermission(permission)
        } catch {
            skipped.push({assignee: login, reason: 'incomplete-permissions'});
            continue
        }

        if (team) {
            skipped.push({assignee: login, reason: 'team-permission'});
            continue
        }

        if (!isOutsideAssignee(loginLower, {comments: sortedComments, issue})) {
            skipped.push({assignee: login, reason: 'not-outside-claim'});
            continue
        }

        const
            assignedEvents   = sortedEvents.filter(ev => ev.event === 'assigned'   && lower(ev.assignee?.login) === loginLower),
            unassignedEvents = sortedEvents.filter(ev => ev.event === 'unassigned' && lower(ev.assignee?.login) === loginLower);

        if (assignedEvents.length < 1) {
            skipped.push({assignee: login, reason: 'incomplete-assignment-history'});
            continue
        }

        const
            latestAssigned = assignedEvents.at(-1),
            assignedAtMs   = Date.parse(latestAssigned.created_at);

        if (assignedAtMs > nowMs) {
            skipped.push({assignee: login, reason: 'active-claim'});
            continue
        }
        if (unassignedEvents.some(ev => Date.parse(ev.created_at) > assignedAtMs)) {
            skipped.push({assignee: login, reason: 'inconsistent-assignment-history'});
            continue
        }

        const state = evaluateClaimState({
            at: nowMs, claimant: login, comments: sortedComments, events: sortedEvents,
            issue, openPullRequests, policySince, repository
        });

        if (state.status === 'unknown') {
            skipped.push({assignee: login, reason: state.reason || 'incomplete-history'});
            continue
        }
        if (state.status === 'protected-pr' || state.status === 'review-response-active') {
            skipped.push({assignee: login, reason: state.status === 'review-response-active' ? 'review-response-active' : 'open-pr-hold'});
            continue
        }
        if (state.status === 'active' || state.status === 'extended' || state.status === 'team') {
            skipped.push({assignee: login, reason: state.status === 'extended' ? 'extended-claim' : 'active-claim'});
            continue
        }

        const withdrawn = state.status === 'withdrawn';
        if (withdrawn && openPrsBy(openPullRequests, repoLower, loginLower).length > 0 && state.policy === '3d-grandfathered') {
            skipped.push({assignee: login, reason: 'open-pr-hold'});
            continue
        }

        if (!['expired', 'review-response-expired', 'withdrawn'].includes(state.status)) {
            skipped.push({assignee: login, reason: 'active-claim'});
            continue
        }

        const lastActivityMs = state.lastActivityMs ?? state.effectiveMs ?? assignedAtMs;
        expired.push({
            assignedAt    : latestAssigned.created_at,
            assignee      : login,
            expiredPr     : state.expiredPr || openPrsBy(openPullRequests, repoLower, loginLower)[0] || null,
            lastActivityAt: new Date(lastActivityMs).toISOString(),
            policy        : state.policy || '24h',
            reason        : state.reason || (withdrawn ? 'withdrawn' : 'expired-24h'),
            withdrawn
        })
    }

    if (expired.length < 1) {
        return {releases: [], skipped}
    }

    const
        expiredSet         = new Set(expired.map(entry => lower(entry.assignee))),
        remainingAssignees = issue.assignees.filter(a => a?.login && !expiredSet.has(lower(a.login))).map(a => a.login),
        remainingOpenPrs   = openPullRequests.filter(pr => lower(pr.repository) === repoLower && !expiredSet.has(lower(pr.author))),
        releases           = expired.map(entry => {
            const
                marker          = expiryMarker({assignedAt: entry.assignedAt, issue: issue.number, login: entry.assignee, repo: repository}),
                alreadyNotified = existingExpiryRecords.some(record =>
                    lower(record.login) === lower(entry.assignee) && record.assignedAt === entry.assignedAt
                );

            return {
                ...entry,
                body  : alreadyNotified ? null : renderExpiryNotice({
                    claimant : entry.assignee,
                    marker,
                    policy   : entry.policy,
                    reason   : entry.reason,
                    remainingAssignees,
                    remainingOpenPrs,
                    repoUrl,
                    withdrawn: entry.withdrawn
                }),
                marker
            }
        });

    let fallback = null;
    if (remainingAssignees.length < 1 && remainingOpenPrs.length > 0) {
        const primary = expired[0];
        const coord   = decideCompetingPrCoordination({
            at           : nowMs,
            claimLimits,
            comments     : sortedComments,
            heldByAuthorMap,
            issue,
            openPullRequests,
            permissions,
            priorAuthor  : primary.assignee,
            priorPrNumber: primary.expiredPr?.number ?? null,
            priorReason  : primary.reason,
            repoUrl,
            throughputs
        });
        if (coord.status === 'coordinate' || coord.status === 'unknown') {
            fallback = coord
        }
    }

    return {...(fallback ? {fallback} : {}), releases, skipped}
}

/**
 * @summary Formats the workflow step summary markdown table for a scheduled expired-claim sweep, preserving failed
 * notice states alongside posted and deduplicated releases.
 * @param {Object} options
 * @param {String} options.now ISO timestamp of the sweep run
 * @param {Object[]} [options.released=[]] Verified releases (`{issue, assignee, lastActivityAt, noticePosted, noticeStatus}`)
 * @param {Object[]} [options.skipped=[]] Skipped candidates (`{issue, assignee, reason}`)
 * @returns {String}
 */
export function renderScheduledExpirySummary({now, released = [], skipped = []}) {
    const
        statusFor     = item => item.noticeStatus || (item.noticePosted ? 'posted' : 'deduplicated'),
        failedNotices = released.filter(item => statusFor(item) === 'failed').length,
        lines         = [
            '## Scheduled Claim Expiry Sweep',
            '',
            `- **Run at:** \`${now}\``,
            `- **Released:** ${released.length}`,
            ...(failedNotices > 0 ? [`- **Failed notices:** ${failedNotices}`] : []),
            `- **Skipped:** ${skipped.length}`,
            ''
        ];

    if (released.length > 0) {
        lines.push('### Released', '', '| Issue | Assignee | Last activity | Notice |', '| --- | --- | --- | --- |');
        for (const item of released) {
            lines.push(`| #${item.issue} | \`${item.assignee}\` | \`${item.lastActivityAt}\` | ${statusFor(item)} |`)
        }
        lines.push('')
    }

    if (skipped.length > 0) {
        lines.push('### Skipped', '', '| Issue | Assignee | Reason |', '| --- | --- | --- |');
        for (const item of skipped) {
            lines.push(`| #${item.issue} | ${item.assignee ? `\`${item.assignee}\`` : '—'} | \`${item.reason}\` |`)
        }
        lines.push('')
    }

    return lines.join('\n')
}

/**
 * @summary Renders the automatic reply confirming unassignment on an outside claimant's withdrawal.
 * @param {Object} options
 * @param {String} options.claimant Withdrawing assignee's login
 * @param {Object[]} [options.openPullRequests=[]] Author's still-open pull requests targeting this issue
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @returns {String}
 */
export function renderWithdrawalReply({claimant, openPullRequests = [], repoUrl}) {
    const footer = replyFooter(repoUrl, withdrawalMarker(claimant));

    if (openPullRequests.length > 0) {
        const
            prList = formatList(openPullRequests.map(pr => `#${pr.number}`)),
            verb   = openPullRequests.length > 1 ? 'are still open and keep holding' : 'is still open and keeps holding';

        return [
            `Thanks for letting us know, @${claimant}! Unassigned you, though ${prList} ${verb} this issue while open. Once closed, anyone (including you) can comment \`/claim\` to take it.`,
            '',
            footer
        ].join('\n')
    }

    return [
        `Thanks for letting us know, @${claimant}! Unassigned you — this issue is free again. Anyone (including you) can comment \`/claim\` to take it.`,
        '',
        footer
    ].join('\n')
}

/**
 * @summary Decides whether an issue comment by an assigned outside contributor should release their assignment and
 * post a one-time confirmation reply on the open curated issue, or `null` when ineligible, already processed, or
 * superseded by a newer claim, continuing-work negation, bot reply, or assignment transition on the thread.
 * @param {Object} options
 * @param {Object} options.comment The triggering comment (REST shape)
 * @param {Object} options.issue The issue (REST shape)
 * @param {Object[]} [options.comments=[]] Issue comments
 * @param {Object[]} [options.events=[]] Issue events
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests targeting `issue`
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @returns {{body: String, ownOpenPrs: Object[], unassign: String}|null}
 */
export function decideWithdrawal({comment, issue, comments = [], events = [], openPullRequests = [], repoUrl}) {
    const
        author    = comment?.user?.login,
        commentAt = Date.parse(comment?.created_at),
        label     = curatedLabel(issue);

    if (!author || !Number.isFinite(commentAt) || !issue || issue.pull_request || issue.state !== 'open' || !label || !isOutsideHuman(comment) || !isWithdrawal(comment.body)) {
        return null
    }

    const
        self            = lower(author),
        matchedAssignee = (issue.assignees || []).find(assignee => lower(assignee?.login) === self);

    if (!matchedAssignee || !isOutsideAssignee(self, {comments, issue})) return null;

    const
        sortedComments = sortByCreation(comments),
        sortedEvents   = sortByCreation(events),
        superseded     = sortedComments.some(other => {
            if (!follows(other, comment)) return false;
            if (isWithdrawalReply(other, self) || (isClaimReply(other, self) && !refusedClaim(other, self))) return true;
            if (lower(other.user?.login) !== self || !isOutsideHuman(other)) return false;
            const otherText = claimText(other.body);
            return isClaim(other.body) || hasWithdrawalDenial(otherText) || CONTINUATION_PATTERN.test(otherText)
        }) || sortedEvents.some(ev =>
            (ev.event === 'assigned' || ev.event === 'unassigned') &&
            lower(ev.assignee?.login) === self &&
            Date.parse(ev.created_at) > commentAt
        );

    if (superseded) return null;

    const lastBotWithdrawal = sortedComments.findLast(other => follows(comment, other) && isWithdrawalReply(other, self));

    if (lastBotWithdrawal) {
        const
            lastBotAt   = Date.parse(lastBotWithdrawal.created_at),
            hasNewClaim = sortedComments.some(other =>
                lower(other.user?.login) === self && isOutsideHuman(other) &&
                isClaim(other.body) && follows(other, lastBotWithdrawal) && follows(comment, other)
            ),
            hasNewAssign = sortedEvents.some(ev =>
                ev.event === 'assigned' && lower(ev.assignee?.login) === self &&
                Date.parse(ev.created_at) > lastBotAt && Date.parse(ev.created_at) <= commentAt
            );

        if (!hasNewClaim && !hasNewAssign) return null
    }

    const ownOpenPrs = openPrsBy(openPullRequests, lower(new URL(repoUrl).pathname.slice(1)), self);

    return {body: renderWithdrawalReply({claimant: author, openPullRequests: ownOpenPrs, repoUrl}), ownOpenPrs, unassign: matchedAssignee.login}
}

/**
 * @summary Computes close targets added or removed by a pull request lifecycle event. On `edited`, only a body edit
 * produces deltas so title, checklist/prose or base-branch changes never re-claim.
 * @param {Object} options
 * @param {String} options.action Event action (`opened`, `reopened`, `edited`, ...)
 * @param {Object} options.pullRequest REST pull request payload
 * @param {Object} [options.changes] Webhook `changes` object (`changes.body.from`)
 * @param {String} [options.repository=''] `owner/name`
 * @returns {{added: Number[], removed: Number[]}}
 */
export function changedCloseTargets({action, pullRequest, changes, repository = ''}) {
    if (action === 'opened' || action === 'reopened') {
        return {added: closeTargets(pullRequest?.body, repository), removed: []}
    }

    if (action === 'edited' && changes?.body && (typeof changes.body.from === 'string' || changes.body.from === null)) {
        const
            before = closeTargets(changes.body.from ?? '', repository),
            after  = closeTargets(pullRequest?.body, repository);

        return {
            added  : after.filter(number => !before.includes(number)),
            removed: before.filter(number => !after.includes(number))
        }
    }

    return {added: [], removed: []}
}

/**
 * @summary Renders the neutral overlap notice or completed-issue residual-scope review notice posted on a pull request,
 * appending the machine-readable {@link overlapMarker}. Never uses "taken", closes nothing, and never auto-merges.
 * @param {Object} options
 * @param {String} options.author Pull request author login
 * @param {Number} options.issueNumber Target curated issue number
 * @param {Number} options.prNumber Pull request number receiving the notice
 * @param {Object[]} [options.holders=[]] Active holders from {@link holders}
 * @param {Object[]} [options.mergedPullRequests=[]] Merged pull requests referencing `issueNumber`
 * @param {Number[]} [options.alternatives=[]] Rotated claimable issue numbers
 * @param {String} options.label Curated label shared with alternatives
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.suppressAlternatives=false] Omit curated-start invitations when at rolling throughput ceiling or unknown history
 * @returns {String}
 */
export function renderOverlapNotice({author, issueNumber, prNumber, holders: held = [], mergedPullRequests = [], alternatives = [], label, repoUrl, suppressAlternatives = false}) {
    const options = suppressAlternatives ? [] : alternativeOptions({alternatives, label, repoUrl});

    if (mergedPullRequests.length > 0) {
        const
            mergedRefs = formatList(mergedPullRequests.map(pr => `#${pr.number}`)),
            marker     = overlapMarker({issue: issueNumber, pr: prNumber, heldBy: `pr:${mergedPullRequests[0].number}`});

        return [
            `Thanks for opening this pull request, @${author}! Note for maintainers and @${author}: #${issueNumber} was already completed by merged work (${mergedRefs}).`,
            '',
            suppressAlternatives
                ? 'Please run a residual-scope review against current `dev` rather than treating the issue as open: if distinct work remains, propose a focused residual issue or retarget this pull request with your agreement.'
                : 'Please run a residual-scope review against current `dev` rather than treating the issue as open: if distinct work remains, propose a focused residual issue or retarget this pull request with your agreement; otherwise pick another open issue below.',
            ...(options.length > 0 ? ['', ...options] : []),
            '',
            replyFooter(repoUrl, marker, {kind: 'notice'})
        ].join('\n')
    }

    const
        prHolder   = held.find(holder => holder.kind === 'pull-request'),
        userHolder = held.find(holder => holder.kind !== 'pull-request');

    if (!prHolder && !isPositiveInt(userHolder?.id)) {
        throw new Error(`Cannot identify active holder id on #${issueNumber}`)
    }

    const
        heldBy       = prHolder ? `pr:${prHolder.number}` : `user:${userHolder.id}`,
        person       = login => `[${login}](https://github.com/${login})`,
        descriptions = held.map(holder =>
            holder.kind === 'assignee'     ? `${person(holder.login)} is currently assigned` :
            holder.kind === 'pull-request' ? `#${holder.number} is already open for it` :
                                             `${person(holder.login)} asked earlier`
        ),
        marker       = overlapMarker({issue: issueNumber, pr: prNumber, heldBy});

    return [
        `Thanks for opening this pull request, @${author}! Note on #${issueNumber}: ${formatList(descriptions)}.`,
        '',
        suppressAlternatives
            ? 'Priority stays with the active claimant while their 24-hour window or timely linked pull request is protected — speculative pull requests do not win by review speed. This workflow neither closes nor auto-merges pull requests; only if an unprotected claim expires or is withdrawn are eligible same-scope pull requests coordinated oldest first for review custody.'
            : 'Priority stays with the active claimant while their 24-hour window or timely linked pull request is protected — speculative pull requests do not win by review speed. This workflow neither closes nor auto-merges pull requests; only if an unprotected claim expires or is withdrawn are eligible same-scope pull requests coordinated oldest first for review custody. If you would like an unclaimed issue to start on instead:',
        ...(options.length > 0 ? ['', ...options] : []),
        '',
        replyFooter(repoUrl, marker, {kind: 'notice'})
    ].join('\n')
}

/**
 * @summary Evaluates one newly targeted curated issue for a pull request. Requests assignment under standing and
 * canonical 24-hour holder rules, or returns a neutral overlap or residual-scope notice.
 * @param {Object} options
 * @param {Object} options.pullRequest REST pull request payload (`number`, `user`, `created_at`)
 * @param {Object} options.issue Target REST issue payload
 * @param {Object[]} [options.comments=[]] Target issue comments
 * @param {Object[]} [options.events=[]] Target issue events
 * @param {Object[]} [options.prComments=[]] Pull request comments (used for overlap notice dedup)
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests closing `issue`
 * @param {Object[]} [options.mergedPullRequests=[]] Merged pull requests closing `issue`
 * @param {Number[]} [options.candidates=[]] Claimable curated alternatives
 * @param {Number[]} [options.heldByAuthor=[]] Other open curated issue numbers assigned to `pullRequest.user.login`
 * @param {Number} [options.claimLimit=1] One by default, two from returning standing
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Object|null} [options.throughput=null] Optional rolling 24h throughput evaluation
 * @returns {{assign: Boolean, prNotice: (String|undefined), unassign: (String[]|undefined)}|null}
 */
export function decidePullRequestTarget({
    pullRequest, issue, comments = [], events = [], prComments = [], openPullRequests = [], mergedPullRequests = [],
    candidates = [], heldByAuthor = [], claimLimit, policySince = CLAIM_24H_SINCE, repoUrl, throughput = null
}) {
    assertPullRequestIdentity(pullRequest);

    const label = curatedLabel(issue, throughput?.offeredLabels);
    if (!label || issue.pull_request) return null;

    const
        repository           = new URL(repoUrl).pathname.slice(1),
        repoLower            = lower(repository),
        author               = pullRequest.user.login,
        authorLower          = lower(author),
        mergedOthers         = mergedPullRequests.filter(pr => pr.number !== pullRequest.number && lower(pr.repository) === repoLower),
        suppressAlternatives = Boolean(throughput && (throughput.atCeiling || throughput.overLimit || throughput.unknown || throughput.claimAllowed === false)),
        noticeResult         = extra => ({
            assign  : false,
            prNotice: renderOverlapNotice({
                author, issueNumber: issue.number, prNumber: pullRequest.number,
                alternatives        : suppressAlternatives ? [] : pickAlternatives({candidates, exclude: issue.number, seed: author}),
                label, repoUrl, suppressAlternatives, ...extra
            })
        }),
        hasOverlap         = () => claimRecords(prComments).some(record =>
            record.kind === 'overlap' && record.issue === issue.number && record.pr === pullRequest.number
        ),
        hasCompletedNotice = mergedPrNumber => prComments.some(comment =>
            typeof comment?.body === 'string' && comment.body.includes('residual-scope review') &&
            claimRecords([comment]).some(record =>
                record.kind === 'overlap' && record.issue === issue.number &&
                record.pr === pullRequest.number && record.heldBy === `pr:${mergedPrNumber}`
            )
        );

    if (issue.state !== 'open') {
        return (mergedOthers.length < 1 || hasCompletedNotice(mergedOthers[0].number))
            ? null
            : noticeResult({mergedPullRequests: mergedOthers})
    }

    if ((issue.assignees || []).some(assignee => lower(assignee.login) === authorLower)) return null;

    const
        boundary = {id: Number.MAX_SAFE_INTEGER, created_at: pullRequest.created_at},
        held     = holders({claimant: author, comment: boundary, comments, events, issue, openPullRequests, policySince, repository});

    if (held.length > 0) return hasOverlap() ? null : noticeResult({holders: held});

    if ([...new Set(heldByAuthor)].filter(number => number !== issue.number).length >= (claimLimit === 2 ? 2 : 1)) {
        return {assign: false}
    }

    if (throughput && ((throughput.policyEffective && throughput.reason !== 'before-policy-since') || throughput.unknown || throughput.overLimit || throughput.paused ||
        (label === 'good first issue' && throughput.goodFirstIssueBlocked) ||
        (throughput.reason === 'outside-rolling-window' && throughput.claimAllowed === false))) {
        return {assign: false}
    }

    return {
        assign  : true,
        unassign: staleAssignees({comment: boundary, comments, events, issue, openPullRequests, policySince, repository})
    }
}

/**
 * @summary Reconciles removal of a close target from a pull request body on `edited`. Releases ONLY assignments
 * demonstrably created by this workflow bot at or after the pull request opened when no independent claim comment or
 * sibling open pull request keeps ownership; throws visibly on uncertain provenance before any writes occur.
 * @param {Object} options
 * @param {Object} options.pullRequest REST pull request payload
 * @param {Object} options.issue Target REST issue payload
 * @param {Object[]} [options.comments=[]] Target issue comments
 * @param {Object[]} [options.events=[]] Target issue events (`assigned`, `unassigned`, `assigner`, `assignee`, `created_at`)
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests closing `issue`
 * @param {String} options.repository `owner/name`
 * @returns {{unassign: Boolean, assignee: (String|undefined)}}
 */
export function decideTargetRemoval({pullRequest, issue, comments = [], events = [], openPullRequests = [], repository}) {
    assertPullRequestIdentity(pullRequest);
    if (!issue || issue.pull_request || !curatedLabel(issue)) return {unassign: false};

    const
        author      = pullRequest.user.login,
        authorLower = lower(author),
        repoLower   = lower(repository);
    if (!(issue.assignees || []).some(assignee => lower(assignee.login) === authorLower)) return {unassign: false};

    const
        sortedEvents   = sortByCreation(events),
        assignedEvents = sortedEvents.filter(ev => ev.event === 'assigned' && lower(ev.assignee?.login) === authorLower);

    if (assignedEvents.length < 1) throw new Error(`Uncertain assignment provenance for @${author} on #${issue.number}: no assigned event found`);

    const
        latestAssigned = assignedEvents.at(-1),
        assignerType   = latestAssigned.assigner?.type,
        assignerLogin  = latestAssigned.assigner?.login;
    if (!assignerType || !assignerLogin) throw new Error(`Uncertain assignment provenance for @${author} on #${issue.number}: assigned assigner missing`);
    if (assignerType === 'User') return {unassign: false};
    if (assignerType !== 'Bot' || assignerLogin !== 'github-actions[bot]') throw new Error(`Uncertain assignment provenance for @${author} on #${issue.number}: unexpected assigner ${assignerLogin}`);
    if (openPrsBy(openPullRequests, repoLower, authorLower, pullRequest.number).length > 0) return {unassign: false};

    const
        sortedComments      = sortByCreation(comments),
        botComments         = sortedComments.filter(isWorkflowBotComment),
        ownClaims           = sortedComments.filter(comment => lower(comment.user?.login) === authorLower && isOutsideHuman(comment) && isClaim(comment.body)),
        hasLiveCommentClaim = ownClaims.some(claim =>
            !botComments.some(reply => isRefusalCovering(reply, authorLower, claim)) &&
            !hasWithdrawalAfter(sortedComments, authorLower, claim) &&
            !hasUnassignedAfter(sortedEvents, authorLower, Date.parse(claim.created_at))
        ),
        hasAcceptedClaimReply = botComments.some(reply => isClaimReply(reply, authorLower) && !refusedClaim(reply, authorLower)) ||
            claimRecords(botComments).some(record =>
                record.kind === 'claim' && record.issue === issue.number &&
                lower(record.repo) === repoLower && lower(record.login) === authorLower
            );

    if (hasLiveCommentClaim || hasAcceptedClaimReply) return {unassign: false};

    const
        assignedAt  = Date.parse(latestAssigned.created_at),
        prCreatedAt = Date.parse(pullRequest.created_at);
    if (!Number.isFinite(assignedAt) || assignedAt < prCreatedAt) {
        throw new Error(`Uncertain assignment provenance for @${author} on #${issue.number}: bot assignment predates PR #${pullRequest.number}`)
    }

    return {unassign: true, assignee: author}
}

/**
 * @summary Decides whether closing a pull request unmerged should notify prior outside claimants on the open curated
 * issue. Respects {@link CLAIM_RELEASE_SINCE}, checks live holders excluding the closing pull request, validates every
 * notified claimant's numeric account id, preserves first-claim order, and deduplicates by numeric id across close /
 * reopen cycles and login renames.
 * @param {Object} options
 * @param {Object} options.pullRequest REST pull request payload (`number`, `user`, `merged`, `closed_at`, `created_at`)
 * @param {Object} options.issue Target REST issue payload
 * @param {Object[]} [options.comments=[]] Target issue comments
 * @param {Object[]} [options.events=[]] Target issue events
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests closing `issue`
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {String|null} [options.releaseSince=CLAIM_RELEASE_SINCE] ISO activation boundary, or `null` when disabled
 * @returns {{body: String, notified: Object[]}|null}
 */
export function decidePullRequestRelease({
    pullRequest, issue, comments = [], events = [], openPullRequests = [], policySince = CLAIM_24H_SINCE, repoUrl, releaseSince = CLAIM_RELEASE_SINCE
}) {
    assertPullRequestIdentity(pullRequest, {requireClosedAt: true});
    if (releaseSince === null) return null;

    const sinceAt = typeof releaseSince === 'string' ? Date.parse(releaseSince) : NaN;
    if (!Number.isFinite(sinceAt)) throw new Error(`Invalid release activation boundary: ${releaseSince}`);

    const closedAt = Date.parse(pullRequest.closed_at);
    if (pullRequest.merged === true || closedAt < sinceAt) return null;

    const label = curatedLabel(issue);
    if (!issue || issue.pull_request || issue.state !== 'open' || !label) return null;

    const
        repository = new URL(repoUrl).pathname.slice(1),
        repoLower  = lower(repository),
        otherOpen  = openPullRequests.filter(pr => pr.number !== pullRequest.number),
        boundary   = {id: Number.MAX_SAFE_INTEGER, created_at: pullRequest.closed_at},
        held       = holders({claimant: '', comment: boundary, comments, events, issue, openPullRequests: otherOpen, policySince, repository});

    if (held.length > 0) return null;

    const
        sortedComments  = sortByCreation(comments).filter(comment => Date.parse(comment.created_at) <= closedAt),
        sortedEvents    = sortByCreation(events).filter(ev => Date.parse(ev.created_at) <= closedAt),
        botComments     = sortedComments.filter(isWorkflowBotComment),
        claimantsById   = new Map(),
        latestLoginById = new Map();

    for (const comment of sortedComments) {
        if (isPositiveInt(comment.user?.id) && comment.user?.login) {
            latestLoginById.set(comment.user.id, comment.user.login)
        }
    }

    for (const comment of sortedComments) {
        if (!isOutsideHuman(comment) || !isClaim(comment.body)) continue;
        const login = comment.user?.login;
        if (!login) continue;

        const loginLower = lower(login);
        if (loginLower === lower(pullRequest.user.login) || comment.user?.id === pullRequest.user.id) continue;

        if (hasWithdrawalAfter(sortedComments, loginLower, comment) ||
            hasUnassignedAfter(sortedEvents, loginLower, Date.parse(comment.created_at)) ||
            botComments.some(reply => isRefusalCovering(reply, loginLower, comment, {matcher: isCapacityRefusal}))) {
            continue
        }

        if (!isPositiveInt(comment.user?.id)) {
            throw new Error(`Incomplete claimant identity on #${issue.number}: missing numeric user id for @${login}`)
        }

        if (!claimantsById.has(comment.user.id)) {
            claimantsById.set(comment.user.id, {id: comment.user.id, login: latestLoginById.get(comment.user.id) || login})
        }
    }

    const existingNotifiedIds = new Set(
        claimRecords(comments)
            .filter(record => record.kind === 'release' && lower(record.repo) === repoLower && record.issue === issue.number && record.pr === pullRequest.number)
            .map(record => record.to)
    );

    const unnotified = [...claimantsById.values()].filter(claimant => !existingNotifiedIds.has(claimant.id));
    if (unnotified.length < 1) return null;

    const
        mentions = unnotified.map(claimant => `@${claimant.login}`).join(' '),
        markers  = unnotified.map(claimant =>
            releaseMarker({repo: repository, issue: issue.number, pr: pullRequest.number, to: claimant.id, login: claimant.login})
        ).join('\n');

    return {
        notified: unnotified,
        body    : [
            `#${pullRequest.number} closed without merging. Earlier claim check from ${mentions}:`,
            '',
            `If you are still interested in #${issue.number}, please post a new claim comment here so the ordinary claim check can verify current state and standing. This notice grants no priority and does not guarantee the issue is still available.`,
            '',
            replyFooter(repoUrl, markers, {kind: 'notice'})
        ].join('\n')
    }
}
