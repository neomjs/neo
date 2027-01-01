/**
 * @module buildScripts/util/claimGuidance
 * @summary Decides non-reserving claiming hints using the claim responder's canonical 24-hour identity and holder rules, and
 * says what a ticket waits on.
 */
import {
    CLAIM_24H_SINCE,
    REPO_PATTERN,
    curatedLabel,
    effectiveClaimTimestamp,
    formatList,
    holders,
    isClaim,
    isOutsideHuman,
    isPositiveInt,
    isWithdrawal,
    isWorkflowBotComment,
    lower
} from './claimResponse.mjs';

/**
 * @summary What a ticket still waits on, read from GitHub's own `blocked by` edges.
 *
 * Only a blocker that is known to be closed is out of the way. One that can't be read keeps the ticket waiting, because
 * nobody should start on something that may not be ready. A blocker in a private repository is never named.
 * @param {Object} blockedBy GraphQL `Issue.blockedBy`
 * @param {String} repository `owner/name` of the ticket
 * @returns {String|null} Every open blocker, one of another repository with its `owner/name`, or `null` when nothing is open
 */
export function waitsOn({nodes, pageInfo, totalCount}, repository) {
    const
        open  = nodes.filter(node => lower(node?.state) !== 'closed'),
        here  = node => lower(node.repository?.nameWithOwner) === lower(repository),
        named = open.filter(node => lower(node?.state) === 'open' && isPositiveInt(node.number) && (here(node) ||
            (node.repository?.isPrivate === false && REPO_PATTERN.test(node.repository.nameWithOwner)))),
        names = named.map(node => `${here(node) ? '' : node.repository.nameWithOwner}#${node.number}`);

    if (open.length > named.length || pageInfo.hasNextPage || totalCount > nodes.length) names.push('an upstream prerequisite');

    return names.length > 0 ? formatList(names) : null
}

/**
 * @summary Offers claiming instructions once per account on an open, genuinely unclaimed curated issue.
 * Guidance has its own bot receipt: it neither reserves an issue nor deduplicates a later claim, and fails closed
 * (`null`) when comment edit history or linked PR history is incomplete (`unknown`). While the issue waits on a blocker, the
 * account hears that once instead, and the instructions follow when it is free.
 * @param {Object} options
 * @param {Object} options.comment Triggering REST comment
 * @param {Object} options.issue Current REST issue
 * @param {Object[]} options.comments Complete current issue comments
 * @param {Object[]} options.events Complete current issue events
 * @param {Object[]} options.openPullRequests Resolving open pull requests
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} options.repoUrl Repository URL
 * @param {String} options.now Current observation time, rather than the queued event's timestamp
 * @param {Object|null} [options.throughput=null] Optional rolling 24h throughput evaluation
 * @param {String|null} [options.waiting=null] From {@link waitsOn}
 * @returns {String|null} Guidance text, or no reply
 */
export function decideClaimHint({comment, issue, comments, events, openPullRequests, policySince = CLAIM_24H_SINCE, repoUrl, now, throughput = null, waiting = null}) {
    if (throughput && (throughput.unknown || throughput.atCeiling || throughput.allowed === false || throughput.refusalsSilenced)) {
        return null
    }
    if (!comment?.user?.login || comment.user.type !== 'User' || !isPositiveInt(comment.user.id) ||
        !isPositiveInt(comment.id) || !isOutsideHuman(comment) || isClaim(comment.body) || isWithdrawal(comment.body) ||
        issue?.state !== 'open' || issue.pull_request || !isPositiveInt(issue.number) || !curatedLabel(issue) ||
        !Array.isArray(issue.assignees) || issue.assignees.length > 0 ||
        !Array.isArray(comments) || !Array.isArray(events) || !Array.isArray(openPullRequests) ||
        typeof now !== 'string' || !Number.isFinite(Date.parse(now)) ||
        !Number.isFinite(Date.parse(comment.created_at)) || Date.parse(now) < Date.parse(comment.created_at)) {
        return null
    }

    const repository = new URL(repoUrl).pathname.slice(1).toLowerCase();
    if (!REPO_PATTERN.test(repository)) return null;

    if (comments.some(other => isOutsideHuman(other) && isClaim(other.body) && effectiveClaimTimestamp(other).status === 'unknown') ||
        openPullRequests.some(pr => pr?.historyIncomplete === true)) {
        return null
    }

    const marker = `<!-- claim-guidance:v1 ${JSON.stringify({repo: repository, issue: issue.number, to: comment.user.id, ...(waiting ? {waiting: true} : {})})} -->`;
    if (comments.some(reply => isWorkflowBotComment(reply) &&
        reply.body?.split('\n').some(line => line.trim() === marker))) return null;

    // A neutral observer includes the author's own claims/PRs, including claims newer than the event.
    const boundary = {id: Number.MAX_SAFE_INTEGER, created_at: now};
    if (holders({claimant: '', comment: boundary, comments, events, issue, openPullRequests, policySince, repository}).length) return null;

    return [
        waiting
            ? `@${comment.user.login}, this issue waits on ${waiting}, so nobody can take it yet.`
            : `@${comment.user.login}, if you'd like to work on this issue, comment \`/claim\`. The bot will check availability and confirm the result.`,
        '',
        `[How claims work](${repoUrl}/blob/dev/CONTRIBUTING.md)`,
        marker
    ].join('\n')
}
