/**
 * @module buildScripts/util/claimExpiry
 * @summary Decides scheduled release of inactive outside-contributor claims on open curated issues.
 *
 * Reuses the claim responder's three-day inactivity window, outside-claimant detection, linked-PR hold rules,
 * collaborator-permission guards, and versioned `neo-claim:v1` marker records with an explicit fixed-clock run
 * timestamp so scheduled sweeps stay deterministically testable without GitHub.
 */
import {
    CLAIM_WINDOW_DAYS,
    REPO_PATTERN,
    claimRecords,
    curatedLabel,
    formatList,
    isOutsideAssignee,
    isPositiveInt,
    isTeamPermission,
    isWithdrawal,
    isWithdrawnOutsideAssignee,
    openPrsBy,
    replyFooter,
    sortByCreation,
    staleAssignees
} from './claimResponse.mjs';

/** @summary Lowercases a login or identifier safely. */
function lower(value) {
    return String(value || '').toLowerCase()
}

/** @summary Case-insensitive repository permission lookup supporting either a `Map` or plain object. */
function lookupPermission(permissions, loginLower) {
    if (permissions instanceof Map) {
        for (const [key, value] of permissions.entries()) {
            if (lower(key) === loginLower) return value
        }
        return undefined
    }

    if (permissions && typeof permissions === 'object') {
        for (const [key, value] of Object.entries(permissions)) {
            if (lower(key) === loginLower) return value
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
 * @summary Renders the short automatic notice posted after verified removal of an expired outside contributor claim,
 * explaining how to claim the issue again and preserving truthful wording when another assignee or open PR holds it.
 * @param {Object} options
 * @param {String} options.claimant Released assignee's login
 * @param {String} options.marker Versioned {@link expiryMarker} string
 * @param {String[]} [options.remainingAssignees=[]] Other assignees still assigned after this release
 * @param {Object[]} [options.remainingOpenPrs=[]] Open pull requests in this repository still holding the issue
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.withdrawn=false] True when the claimant explicitly withdrew before the sweep ran
 * @returns {String}
 */
export function renderExpiryNotice({claimant, marker, remainingAssignees = [], remainingOpenPrs = [], repoUrl, withdrawn = false}) {
    const
        footer = replyFooter(repoUrl, marker, {kind: 'notice'}),
        lead   = withdrawn
            ? `Released @${claimant}'s claim after their withdrawal.`
            : `Released @${claimant}'s claim after ${CLAIM_WINDOW_DAYS} days without an update or open pull request.`;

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
 * @summary Evaluates an open curated issue at an explicit timestamp `now` for scheduled release of verified inactive
 * or withdrawn outside contributor claims by delegating expiry to {@link staleAssignees}. Fails closed with zero
 * releases on incomplete comments, events, linked PRs, or missing collaborator permissions, and preserves team,
 * active, bot, open-PR, and other assignees.
 * @param {Object} options
 * @param {Object[]} [options.comments] Issue comments in REST shape
 * @param {Object[]} [options.events] Issue events (`assigned`, `unassigned`, `assignee.login`, `created_at`)
 * @param {Object} options.issue Target REST issue payload
 * @param {String|Number} options.now Explicit evaluation timestamp (ISO string or epoch ms)
 * @param {Object[]} [options.openPullRequests] Open pull requests targeting `issue`
 * @param {Map|Object} [options.permissions] Collaborator permission per assignee login (`admin`|`maintain`|`write`|`triage`|`read`|`none`)
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @returns {{releases: Object[], skipped: Object[]}}
 */
export function decideScheduledExpiry({comments, events, issue, now, openPullRequests, permissions, repoUrl}) {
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
        sortedComments = sortByCreation(comments),
        sortedEvents   = sortByCreation(events),
        nowIso         = new Date(nowMs).toISOString(),
        boundary       = {id: Number.MAX_SAFE_INTEGER, created_at: nowIso},
        commentsBefore = sortedComments.filter(item => Date.parse(item.created_at) <= nowMs),
        eventsBefore   = sortedEvents.filter(ev => Date.parse(ev.created_at) <= nowMs),
        staleSet       = new Set(
            staleAssignees({
                comment : boundary,
                comments: sortedComments,
                events  : sortedEvents,
                issue,
                openPullRequests,
                repository
            }).map(lower)
        ),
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

        const permission = lookupPermission(permissions, loginLower);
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

        if (openPrsBy(openPullRequests, repoLower, loginLower).length > 0) {
            skipped.push({assignee: login, reason: 'open-pr-hold'});
            continue
        }

        if (!staleSet.has(loginLower)) {
            skipped.push({assignee: login, reason: 'active-claim'});
            continue
        }

        const
            withdrawn  = isWithdrawnOutsideAssignee(loginLower, {comments: commentsBefore, events: eventsBefore, issue}),
            timestamps = [
                ...commentsBefore
                    .filter(other => lower(other.user?.login) === loginLower && !isWithdrawal(other.body))
                    .map(other => Date.parse(other.created_at)),
                ...assignedEvents
                    .filter(ev => Date.parse(ev.created_at) <= nowMs)
                    .map(ev => Date.parse(ev.created_at)),
                ...(lower(issue.user?.login) === loginLower && Number.isFinite(Date.parse(issue.created_at)) ? [Date.parse(issue.created_at)] : [])
            ],
            lastActivityMs = Math.max(...timestamps);

        expired.push({
            assignedAt    : latestAssigned.created_at,
            assignee      : login,
            lastActivityAt: new Date(lastActivityMs).toISOString(),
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
                    remainingAssignees,
                    remainingOpenPrs,
                    repoUrl,
                    withdrawn: entry.withdrawn
                }),
                marker
            }
        });

    return {releases, skipped}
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
