/**
 * @module buildScripts/util/contributorThroughput
 * @summary Enforces the canonical rolling 24-hour ticket-day throughput cap (`1` per repository, `3` across the
 * organization) and `2`-refusal/repository silence rule for external contributors.
 *
 * @description Shared by `.github/workflows/claim-responder.yml` and `.github/workflows/merge-comment.yml`.
 *
 * - **Ticket-day accounting:** An accepted bot claim OR a new external pull request (any repository, state
 *   `open`/`closed`/`merged`, or `draft`, keyed strictly on `created_at`) consumes one ticket slot for 24 hours.
 *   Opening a pull request linked to an issue the contributor already claimed converts that reservation once and
 *   spends no second slot.
 * - **Exemptions:** Edits, pushes, review responses, and reopens of an existing pull request never spend a slot.
 *   Tickets assigned manually by a human maintainer (no bot claim acceptance) never spend a slot. Pre-cut claims and
 *   pull requests stay intact (never retroactively closed or unassigned).
 * - **Refusal silencing:** After two bot refusals to the same external account in one repository within 24 hours,
 *   further refused claims in that repository stay silent so repeated bursts do not notify issue subscribers.
 * - **Fail-closed visibility:** Runs under each repository's standard `GITHUB_TOKEN` (no new deployment or permission
 *   boundary). Visibility covers public `neomjs` repositories plus the running repository itself; other private org
 *   repositories are invisible. Repo-local concurrency serializes same-repository deliveries (backed by strongly
 *   consistent current-repo reads) but does not provide cross-repository atomicity. Unknown, truncated, or failed
 *   reads fail closed (`status: 'unknown'`, `allowed: false`) and are never treated as a free slot.
 *
 * Neither `claimResponse.mjs` nor `contributorStanding.mjs` imports this module so external consumers that check out
 * only those two files (`neomjs/pages`) stay isolated.
 */

import {
    REPO_PATTERN,
    claimRecords,
    closeTargets,
    curatedLabel,
    isClaimReply,
    isPositiveInt,
    isWorkflowBotComment,
    lower,
    parseStrictIsoMs,
    refusedClaim,
    replyFooter,
    replyMarker,
    sortByCreation
} from './claimResponse.mjs';

/**
 * Maximum new tickets (accepted bot claims or new external pull requests) an external account may consume in one
 * repository within a rolling 24-hour window.
 * @member {Number} MAX_TICKETS_PER_REPO_24H
 */
export const MAX_TICKETS_PER_REPO_24H = 1;

/**
 * Maximum new tickets an external account may consume across all public organization repositories within a rolling
 * 24-hour window.
 * @member {Number} MAX_TICKETS_PER_ORG_24H
 */
export const MAX_TICKETS_PER_ORG_24H = 3;

/**
 * Maximum bot claim refusals posted to one external account inside one repository per rolling 24 hours before further
 * refused claims in that repository stay silent.
 * @member {Number} MAX_REFUSALS_PER_REPO_24H
 */
export const MAX_REFUSALS_PER_REPO_24H = 2;

/**
 * Rolling throughput window duration in hours.
 * @member {Number} THROUGHPUT_WINDOW_HOURS
 */
export const THROUGHPUT_WINDOW_HOURS = 24;

/**
 * Rolling throughput window duration in milliseconds.
 * @member {Number} THROUGHPUT_WINDOW_MS
 */
export const THROUGHPUT_WINDOW_MS = THROUGHPUT_WINDOW_HOURS * 60 * 60 * 1000;

const
    MAX_SEARCH_PAGES = 10,
    GRAPHQL_BATCH    = 20,
    UNCURATED_PREFIX = '<!-- claim-responder:uncurated:@',
    REPO_URL_SEGMENT = /\/repos\/([^/\s]+\/[^/\s]+)$/i;

/**
 * @summary Reports whether an error is GitHub Search rejecting an unsearchable author with HTTP 422.
 * Inlined here so this module imports only `claimResponse.mjs` and never couples to `contributorStanding.mjs`.
 * @param {Error|Object|null|undefined} error
 * @returns {Boolean}
 * @private
 */
function isUnsearchableUserError(error) {
    if (Number(error?.status ?? error?.response?.status) !== 422) return false;
    if (String(error?.message || '').toLowerCase().includes('cannot be searched')) return true;
    const errors = error?.response?.data?.errors;
    return Array.isArray(errors) && errors.some(entry =>
        entry?.resource === 'Search' &&
        entry?.field === 'q' &&
        entry?.code === 'invalid' &&
        String(entry?.message || '').toLowerCase().includes('cannot be searched')
    )
}

/**
 * @summary Formats epoch milliseconds as an exact second-precision UTC ISO-8601 timestamp (`Z`) for GitHub Search.
 * @param {Number} ms Epoch milliseconds
 * @returns {String}
 * @private
 */
function searchStamp(ms) {
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/**
 * @summary Normalizes an `owner/repo` slug from a string, `{nameWithOwner}`, or GitHub REST `repository_url`.
 * @param {String|Object|null|undefined} value
 * @returns {String|null}
 * @private
 */
function normalizeRepo(value) {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (REPO_PATTERN.test(trimmed)) return trimmed;
        const match = REPO_URL_SEGMENT.exec(trimmed);
        return match && REPO_PATTERN.test(match[1]) ? match[1] : null
    }
    if (value && typeof value === 'object') {
        return normalizeRepo(value.nameWithOwner || value.full_name || value.repository_url)
    }
    return null
}

/**
 * @summary Builds the versioned throughput-notice marker appended to over-limit pull-request notices for deduplication.
 * @param {Object} options
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} options.pr Pull request number
 * @returns {String}
 */
export function throughputMarker({repo, pr}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(pr)) throw new Error(`Invalid pull request number: ${pr}`);

    return `<!-- neo-claim:v1 ${JSON.stringify({kind: 'throughput', repo, pr})} -->`
}

/**
 * @summary Reports whether a workflow-bot comment is a claim refusal addressed to `login` (curated refusal or
 * uncurated `/claim` refusal).
 * @param {Object} comment REST or normalized GraphQL comment
 * @param {String} login External contributor login
 * @returns {Boolean}
 */
export function isRefusalBotComment(comment, login) {
    if (!isWorkflowBotComment(comment) || typeof comment.body !== 'string') return false;
    const loginLower = lower(login);
    if (!loginLower) return false;

    return refusedClaim(comment, loginLower) || comment.body.toLowerCase().includes(`${UNCURATED_PREFIX}${loginLower} -->`)
}

/**
 * @summary Canonical ticket key for an issue (`issue:owner/repo#N`).
 * @param {String} repo `owner/name`
 * @param {Number} issueNumber Positive issue number
 * @returns {String}
 * @private
 */
function issueKey(repo, issueNumber) {
    return `issue:${lower(repo)}#${issueNumber}`
}

/**
 * @summary Canonical PR identity key (`pr:owner/repo#N`).
 * @param {String} repo `owner/name`
 * @param {Number} prNumber Positive PR number
 * @returns {String}
 * @private
 */
function prKey(repo, prNumber) {
    return `pr:${lower(repo)}#${prNumber}`
}

/**
 * @summary Computes the earliest epoch ms at which `entries.length` drops strictly below `limit`, or `-Infinity` if
 * already below `limit`, or `null` if untimed reservations alone fill `limit`.
 * @param {Object[]} entries Deduplicated ticket entries `{timestampMs, untimed}`
 * @param {Number} limit Positive ceiling
 * @param {Number} windowMs Rolling window duration in ms
 * @returns {Number|null}
 * @private
 */
function computeNextEligibleMs(entries, limit, windowMs) {
    const
        untimedCount = entries.filter(entry => entry.untimed).length,
        timed        = entries.filter(entry => !entry.untimed).sort((a, b) => a.timestampMs - b.timestampMs),
        keep         = (limit - 1) - untimedCount;

    if (keep < 0) return null;
    if (timed.length <= keep) return -Infinity;

    const dropCount = timed.length - keep;
    return timed[dropCount - 1].timestampMs + windowMs
}

/**
 * @summary Combines two optional eligibility timestamps (`-Infinity` = already open, `null` = requires release).
 * @param {Number|null} a
 * @param {Number|null} b
 * @returns {Number|null}
 * @private
 */
function combineNextEligibleMs(a, b) {
    if (a === null || b === null) return null;
    return Math.max(a, b)
}

/**
 * @summary Converts a finite epoch ms timestamp to ISO-8601 UTC, or `null` otherwise.
 * @param {Number|null} ms
 * @returns {String|null}
 * @private
 */
function toIsoOrNull(ms) {
    return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/**
 * @summary Evaluates an external contributor's rolling 24-hour ticket-day throughput and repository refusal count.
 *
 * - **`mode: 'claim'`:** checks whether taking one additional ticket in `repository` stays within `maxPerRepo` (`1`)
 *   and `maxPerOrg` (`3`), counting accepted bot claims, outstanding unfulfilled bot reservations (excluding
 *   `targetIssueNumber`), and new external PRs (with 1-to-1 claim-to-PR conversion and manual maintainer assignment
 *   exemptions).
 * - **`mode: 'pr'`:** checks whether `triggeringPr` exceeds `maxPerRepo` or `maxPerOrg` after deduplicating by PR
 *   identity and converting any existing claimed ticket once. Reopens/edits of pull requests opened `>= 24h` ago and
 *   pull requests targeting manually maintainer-assigned issues are exempt.
 * - **Fail-closed:** incomplete or malformed inputs return `status: 'unknown'`, `allowed: false`.
 *
 * @param {Object} options
 * @param {String|Number} options.at Evaluation timestamp (ISO-8601 UTC or epoch ms)
 * @param {Boolean} [options.complete=true] False when upstream search or GraphQL reads were incomplete
 * @param {Object[]} [options.manualAssignedIssues=[]] `{repository, issueNumber}` assigned manually by a human maintainer
 * @param {Number} [options.maxPerOrg=MAX_TICKETS_PER_ORG_24H]
 * @param {Number} [options.maxPerRepo=MAX_TICKETS_PER_REPO_24H]
 * @param {Number} [options.maxRefusalsPerRepo=MAX_REFUSALS_PER_REPO_24H]
 * @param {'claim'|'pr'} [options.mode='claim']
 * @param {Object[]} [options.recentClaims=[]] Accepted bot claims `{repository, issueNumber, effectiveAt}`
 * @param {Object[]} [options.recentPrs=[]] Org PRs `{repository, number, createdAt, linkedIssueNumbers?, id?, state?, isDraft?}`
 * @param {Number} [options.refusalsInRepo24h=0] Bot refusals to this contributor in `repository` inside the last 24h
 * @param {String} options.repository Target `owner/name`
 * @param {Number|null} [options.targetIssueNumber=null] Issue currently being claimed (excluded from prior reservations)
 * @param {Object|null} [options.triggeringPr=null] Triggering PR `{repository, number, createdAt, linkedIssueNumbers?, id?}`
 * @param {Object[]} [options.unfulfilledReservations=[]] Open bot-claimed curated issues without an open/merged PR `{repository, issueNumber, effectiveAt?}`
 * @param {String|null} [options.unknownReason=null] Explicit reason when `complete === false`
 * @param {Number} [options.windowHours=THROUGHPUT_WINDOW_HOURS]
 * @returns {Object}
 */
export function evaluateContributorThroughput({
    at,
    complete                = true,
    manualAssignedIssues    = [],
    maxPerOrg               = MAX_TICKETS_PER_ORG_24H,
    maxPerRepo              = MAX_TICKETS_PER_REPO_24H,
    maxRefusalsPerRepo      = MAX_REFUSALS_PER_REPO_24H,
    mode                    = 'claim',
    recentClaims            = [],
    recentPrs               = [],
    refusalsInRepo24h       = 0,
    repository              = '',
    targetIssueNumber       = null,
    triggeringPr            = null,
    unfulfilledReservations = [],
    unknownReason           = null,
    windowHours             = THROUGHPUT_WINDOW_HOURS
} = {}) {
    const
        atMs             = parseStrictIsoMs(at),
        repoSlug         = normalizeRepo(repository),
        repoLower        = lower(repoSlug),
        windowMs         = windowHours * 60 * 60 * 1000,
        validRefusals    = Number.isSafeInteger(refusalsInRepo24h) && refusalsInRepo24h >= 0,
        safeRefusals     = validRefusals ? refusalsInRepo24h : 0,
        refusalsSilenced = safeRefusals >= maxRefusalsPerRepo;

    const failUnknown = reason => ({
        allowed           : false,
        atCeiling         : false,
        claimAllowed      : false,
        exempt            : false,
        maxPerOrg,
        maxPerRepo,
        maxRefusalsPerRepo,
        nextEligibleAt    : null,
        orgAtCap          : false,
        orgCount          : null,
        orgNextEligibleAt : null,
        overLimit         : false,
        reason,
        refusalsInRepo24h : safeRefusals,
        refusalsSilenced,
        repoAtCap         : false,
        repoCount         : null,
        repoNextEligibleAt: null,
        reviewEligibleAt  : null,
        status            : 'unknown',
        unknown           : true
    });

    if (!Number.isFinite(atMs) || !repoSlug || !isPositiveInt(maxPerRepo) || !isPositiveInt(maxPerOrg) ||
        !Number.isFinite(windowMs) || windowMs <= 0 || !validRefusals) {
        return failUnknown(unknownReason || 'invalid-throughput-inputs')
    }
    if (complete !== true || !Array.isArray(recentPrs) || !Array.isArray(recentClaims) ||
        !Array.isArray(unfulfilledReservations) || !Array.isArray(manualAssignedIssues)) {
        return failUnknown(unknownReason || 'incomplete-throughput-history')
    }

    const
        windowStartMs = atMs - windowMs,
        manualSet     = new Set();

    for (const entry of manualAssignedIssues) {
        const entryRepo = normalizeRepo(entry?.repository);
        if (!entryRepo || !isPositiveInt(entry?.issueNumber)) return failUnknown('malformed-manual-assignment');
        manualSet.add(issueKey(entryRepo, entry.issueNumber))
    }

    const tickets = new Map();

    const addTicket = ({key, repo, source, timestampMs, untimed}) => {
        const existing = tickets.get(key);
        if (!existing) {
            tickets.set(key, {key, repoLower: lower(repo), source, timestampMs, untimed});
            return
        }
        if (existing.untimed && !untimed) {
            tickets.set(key, {key, repoLower: lower(repo), source: existing.source, timestampMs, untimed: false});
            return
        }
        if (!existing.untimed && !untimed && timestampMs < existing.timestampMs) {
            existing.timestampMs = timestampMs
        }
    };

    for (const claim of recentClaims) {
        const
            claimRepo = normalizeRepo(claim?.repository),
            claimMs   = parseStrictIsoMs(claim?.effectiveAt);
        if (!claimRepo || !isPositiveInt(claim?.issueNumber) || !Number.isFinite(claimMs)) {
            return failUnknown('malformed-claim-record')
        }
        const key = issueKey(claimRepo, claim.issueNumber);
        if (manualSet.has(key)) continue;
        if (claimMs > windowStartMs && claimMs <= atMs) {
            addTicket({key, repo: claimRepo, source: 'claim', timestampMs: claimMs, untimed: false})
        }
    }

    for (const reservation of unfulfilledReservations) {
        const resRepo = normalizeRepo(reservation?.repository);
        if (!resRepo || !isPositiveInt(reservation?.issueNumber)) {
            return failUnknown('malformed-reservation-record')
        }
        if (mode === 'claim' && isPositiveInt(targetIssueNumber) &&
            lower(resRepo) === repoLower && reservation.issueNumber === targetIssueNumber) {
            continue
        }
        const key = issueKey(resRepo, reservation.issueNumber);
        if (manualSet.has(key) || tickets.has(key)) continue;

        const resMs = reservation.effectiveAt !== undefined && reservation.effectiveAt !== null
            ? parseStrictIsoMs(reservation.effectiveAt)
            : NaN;
        if (Number.isFinite(resMs) && resMs > windowStartMs && resMs <= atMs) {
            addTicket({key, repo: resRepo, source: 'reservation', timestampMs: resMs, untimed: false})
        } else {
            addTicket({key, repo: resRepo, source: 'reservation', timestampMs: -Infinity, untimed: true})
        }
    }

    // Deduplicate PRs by canonical PR identity (and numeric id if present) so Search + REST + trigger never double-count.
    const
        prByKey   = new Map(),
        prKeyById = new Map(),
        allRawPrs = triggeringPr ? [...recentPrs, triggeringPr] : [...recentPrs];

    for (const rawPr of allRawPrs) {
        const
            prRepo    = normalizeRepo(rawPr?.repository) || (rawPr === triggeringPr ? repoSlug : null),
            prNum     = rawPr?.number,
            createdMs = parseStrictIsoMs(rawPr?.createdAt ?? rawPr?.created_at);
        if (!prRepo || !isPositiveInt(prNum) || !Number.isFinite(createdMs)) {
            return failUnknown('malformed-pr-record')
        }
        const
            canonicalKey = prKey(prRepo, prNum),
            idKey        = isPositiveInt(rawPr?.id) ? prKeyById.get(rawPr.id) : null,
            key          = idKey || canonicalKey,
            linked       = Array.isArray(rawPr.linkedIssueNumbers)
                ? rawPr.linkedIssueNumbers.filter(isPositiveInt)
                : typeof rawPr.body === 'string'
                    ? closeTargets(rawPr.body, prRepo)
                    : [];

        if (isPositiveInt(rawPr?.id)) prKeyById.set(rawPr.id, key);
        const existing = prByKey.get(key);
        if (!existing) {
            prByKey.set(key, {createdMs, linkedIssueNumbers: [...new Set(linked)], number: prNum, repo: prRepo})
        } else {
            existing.createdMs          = Math.min(existing.createdMs, createdMs);
            existing.linkedIssueNumbers = [...new Set([...existing.linkedIssueNumbers, ...linked])]
        }
    }

    let triggeringTicketKey = null, triggeringExemptReason = null;

    if (mode === 'pr') {
        if (!triggeringPr) return failUnknown('missing-triggering-pr');
        const
            trigRepo = normalizeRepo(triggeringPr.repository) || repoSlug,
            trigRec  = prByKey.get(prKey(trigRepo, triggeringPr.number));
        if (!trigRec) return failUnknown('malformed-pr-record');
        if (trigRec.createdMs <= windowStartMs) {
            triggeringExemptReason = 'outside-rolling-window'
        } else if (trigRec.linkedIssueNumbers.length > 0 &&
            trigRec.linkedIssueNumbers.every(num => manualSet.has(issueKey(trigRec.repo, num)))) {
            triggeringExemptReason = 'manual-maintainer-assignment'
        }
    }

    const sortedPrs = [...prByKey.values()].sort((a, b) => a.createdMs - b.createdMs || a.number - b.number);

    for (const pr of sortedPrs) {
        if (pr.createdMs <= windowStartMs || pr.createdMs > atMs) continue;
        if (pr.linkedIssueNumbers.length > 0 &&
            pr.linkedIssueNumbers.every(num => manualSet.has(issueKey(pr.repo, num)))) {
            continue
        }

        const prIdentity      = prKey(pr.repo, pr.number);
        const matchedIssueNum = pr.linkedIssueNumbers.find(num => {
            const existing = tickets.get(issueKey(pr.repo, num));
            return existing && (!existing.convertedByPr || existing.convertedByPr === prIdentity)
        });
        const key = matchedIssueNum !== undefined
            ? issueKey(pr.repo, matchedIssueNum)
            : prIdentity;

        if (mode === 'pr' && triggeringPr &&
            lower(pr.repo) === lower(normalizeRepo(triggeringPr.repository) || repoSlug) &&
            pr.number === triggeringPr.number) {
            triggeringTicketKey = key
        }

        if (matchedIssueNum !== undefined) {
            tickets.get(key).convertedByPr = prIdentity
        } else if (!tickets.has(key)) {
            addTicket({key, repo: pr.repo, source: 'pr', timestampMs: pr.createdMs, untimed: false})
        }
    }

    const
        orgEntries     = [...tickets.values()],
        repoEntries    = orgEntries.filter(entry => entry.repoLower === repoLower),
        repoAtCap      = repoEntries.length >= maxPerRepo,
        orgAtCap       = orgEntries.length >= maxPerOrg,
        atCeiling      = repoAtCap || orgAtCap,
        repoNextMs     = repoAtCap ? computeNextEligibleMs(repoEntries, maxPerRepo, windowMs) : -Infinity,
        orgNextMs      = orgAtCap ? computeNextEligibleMs(orgEntries, maxPerOrg, windowMs) : -Infinity,
        combinedNextMs = atCeiling ? combineNextEligibleMs(repoNextMs, orgNextMs) : -Infinity,
        claimAllowed   = !atCeiling;

    if (mode === 'claim') {
        return {
            allowed           : claimAllowed,
            atCeiling,
            claimAllowed,
            exempt            : false,
            maxPerOrg,
            maxPerRepo,
            maxRefusalsPerRepo,
            nextEligibleAt    : toIsoOrNull(combinedNextMs),
            orgAtCap,
            orgCount          : orgEntries.length,
            orgNextEligibleAt : toIsoOrNull(orgNextMs),
            overLimit         : false,
            reason            : repoAtCap && orgAtCap ? 'repo-and-org-cap' : repoAtCap ? 'repo-cap' : orgAtCap ? 'org-cap' : 'within-cap',
            refusalsInRepo24h : safeRefusals,
            refusalsSilenced,
            repoAtCap,
            repoCount         : repoEntries.length,
            repoNextEligibleAt: toIsoOrNull(repoNextMs),
            reviewEligibleAt  : null,
            status            : 'ok',
            unknown           : false
        }
    }

    if (triggeringExemptReason) {
        return {
            allowed           : true,
            atCeiling,
            claimAllowed,
            exempt            : true,
            maxPerOrg,
            maxPerRepo,
            maxRefusalsPerRepo,
            nextEligibleAt    : toIsoOrNull(combinedNextMs),
            orgAtCap,
            orgCount          : orgEntries.length,
            orgNextEligibleAt : toIsoOrNull(orgNextMs),
            overLimit         : false,
            reason            : triggeringExemptReason,
            refusalsInRepo24h : safeRefusals,
            refusalsSilenced,
            repoAtCap,
            repoCount         : repoEntries.length,
            repoNextEligibleAt: toIsoOrNull(repoNextMs),
            reviewEligibleAt  : null,
            status            : 'ok',
            unknown           : false
        }
    }

    const
        repoOver  = repoEntries.length > maxPerRepo,
        orgOver   = orgEntries.length > maxPerOrg,
        overLimit = repoOver || orgOver;

    let reviewEligibleMs = -Infinity;
    if (overLimit) {
        const
            priorOrg  = orgEntries.filter(entry => entry.key !== triggeringTicketKey),
            priorRepo = repoEntries.filter(entry => entry.key !== triggeringTicketKey),
            pRepoMs   = repoOver ? computeNextEligibleMs(priorRepo, maxPerRepo, windowMs) : -Infinity,
            pOrgMs    = orgOver ? computeNextEligibleMs(priorOrg, maxPerOrg, windowMs) : -Infinity;
        reviewEligibleMs = combineNextEligibleMs(pRepoMs, pOrgMs)
    }

    return {
        allowed           : !overLimit,
        atCeiling,
        claimAllowed,
        exempt            : false,
        maxPerOrg,
        maxPerRepo,
        maxRefusalsPerRepo,
        nextEligibleAt    : toIsoOrNull(combinedNextMs),
        orgAtCap,
        orgCount          : orgEntries.length,
        orgNextEligibleAt : toIsoOrNull(orgNextMs),
        overLimit,
        reason            : repoOver && orgOver ? 'repo-and-org-cap' : repoOver ? 'repo-cap' : orgOver ? 'org-cap' : 'within-cap',
        refusalsInRepo24h : safeRefusals,
        refusalsSilenced,
        repoAtCap,
        repoCount         : repoEntries.length,
        repoNextEligibleAt: toIsoOrNull(repoNextMs),
        reviewEligibleAt  : toIsoOrNull(reviewEligibleMs),
        status            : 'ok',
        unknown           : false
    }
}

/**
 * @summary Renders the polite refusal reply for a claim blocked by the rolling 24-hour throughput cap or unknown
 * history. Omits all invitations to take more curated starts and preserves `<!-- claim-refused:<commentId> -->`.
 * @param {Object} options
 * @param {String} options.claimant External contributor login
 * @param {Number} [options.commentId] Triggering claim comment ID
 * @param {Number} [options.maxPerOrg=MAX_TICKETS_PER_ORG_24H]
 * @param {Number} [options.maxPerRepo=MAX_TICKETS_PER_REPO_24H]
 * @param {String|null} [options.nextEligibleAt=null] Earliest next eligible UTC ISO timestamp
 * @param {Boolean} [options.orgAtCap=false]
 * @param {Boolean} [options.repoAtCap=false]
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.unknown=false] True when history could not be verified
 * @returns {String}
 */
export function renderClaimThroughputRefusal({
    claimant,
    commentId,
    maxPerOrg      = MAX_TICKETS_PER_ORG_24H,
    maxPerRepo     = MAX_TICKETS_PER_REPO_24H,
    nextEligibleAt = null,
    orgAtCap       = false,
    repoAtCap      = false,
    repoUrl,
    unknown        = false
}) {
    const
        footer  = replyFooter(repoUrl, replyMarker(claimant)),
        refusal = Number.isSafeInteger(commentId) ? `${footer}\n<!-- claim-refused:${commentId} -->` : footer;

    if (unknown) {
        return [
            `Thanks, @${claimant}! The bot could not verify your rolling 24-hour ticket history right now, so it cannot auto-assign this issue automatically. Please wait for a maintainer to review and assign, or comment \`/claim\` again once GitHub search recovers.`,
            '',
            refusal
        ].join('\n')
    }

    const
        scope = repoAtCap && !orgAtCap
            ? ' — you have already used today\'s slot in this repository'
            : orgAtCap && !repoAtCap
                ? ' — you have reached the organization-wide 24-hour limit'
                : '',
        when  = nextEligibleAt
            ? `Your next eligible slot opens after \`${nextEligibleAt}\`.`
            : 'Please finish or `/unclaim` an existing open reservation before claiming another ticket.';

    return [
        `Thanks, @${claimant}! External contributors can take ${maxPerRepo} ticket per repository and ${maxPerOrg} across \`neomjs\` per rolling 24 hours${scope}. ${when}`,
        '',
        refusal
    ].join('\n')
}

/**
 * @summary Renders the concise one-sentence notice posted on a pull request opened over the rolling 24-hour limit.
 * Never closes or implies closure of the pull request, omits curated-start invitations, and carries the deduplication
 * {@link throughputMarker}.
 * @param {Object} options
 * @param {String} options.author Pull request author login
 * @param {Number} [options.maxPerOrg=MAX_TICKETS_PER_ORG_24H]
 * @param {Number} [options.maxPerRepo=MAX_TICKETS_PER_REPO_24H]
 * @param {Number} options.prNumber Pull request number
 * @param {String} options.repo Repository `owner/name`
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {String|null} [options.reviewEligibleAt=null] Exact UTC time when maintainers will look at this PR
 * @returns {String}
 */
export function renderPrThroughputNotice({
    author,
    maxPerOrg        = MAX_TICKETS_PER_ORG_24H,
    maxPerRepo       = MAX_TICKETS_PER_REPO_24H,
    prNumber,
    repo,
    repoUrl,
    reviewEligibleAt = null
}) {
    const
        marker = throughputMarker({pr: prNumber, repo}),
        when   = reviewEligibleAt
            ? `maintainers will look at it after \`${reviewEligibleAt}\``
            : 'maintainers will look at it once an existing reservation finishes or is released';

    return [
        `Thanks for opening #${prNumber}, @${author} — this pull request stays open, and under our rolling 24-hour limit (${maxPerRepo} ticket per repository, ${maxPerOrg} across \`neomjs\`), ${when}.`,
        '',
        replyFooter(repoUrl, marker, {kind: 'notice'})
    ].join('\n')
}

/**
 * @summary Renders the concise rolling-limit note replacing `Next, if you want one` in a merge comment when the author
 * has reached their rolling 24-hour cap (zero curated-start invitations).
 * @param {Object} options
 * @param {Number} [options.maxPerOrg=MAX_TICKETS_PER_ORG_24H]
 * @param {Number} [options.maxPerRepo=MAX_TICKETS_PER_REPO_24H]
 * @param {String|null} [options.nextEligibleAt=null]
 * @returns {String}
 */
export function renderMergeThroughputNote({
    maxPerOrg      = MAX_TICKETS_PER_ORG_24H,
    maxPerRepo     = MAX_TICKETS_PER_REPO_24H,
    nextEligibleAt = null
} = {}) {
    return nextEligibleAt
        ? `**Rolling 24-hour limit:** You have used your current ticket slot (${maxPerRepo} per repository, ${maxPerOrg} across \`neomjs\` per rolling 24 hours). Your next eligible slot opens after \`${nextEligibleAt}\`.`
        : `**Rolling 24-hour limit:** External contributors can take ${maxPerRepo} ticket per repository and ${maxPerOrg} across \`neomjs\` per rolling 24 hours.`
}

/**
 * @summary Reports whether a pull request already carries a workflow-bot throughput notice marker for `repo#prNumber`.
 * @param {Object[]} prComments Pull request comments
 * @param {String} repo `owner/name`
 * @param {Number} prNumber Pull request number
 * @returns {Boolean}
 */
export function hasThroughputNotice(prComments, repo, prNumber) {
    const repoLower = lower(repo);
    return claimRecords(prComments).some(record =>
        record.kind === 'throughput' && lower(record.repo) === repoLower && record.pr === prNumber
    )
}

/**
 * @summary Paginates a GitHub Search query completely with strict `incomplete_results === false` verification.
 * @param {Object} options
 * @returns {Promise<{complete: Boolean, items: Object[], reason?: String}>}
 * @private
 */
async function paginateSearchStrict({github, maxPages = MAX_SEARCH_PAGES, perPage = 100, q}) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
        const {data} = await github.rest.search.issuesAndPullRequests(
            page === 1 ? {per_page: perPage, q} : {page, per_page: perPage, q}
        );
        if (!data || typeof data !== 'object' || data.incomplete_results !== false ||
            !Array.isArray(data.items) || !Number.isSafeInteger(data.total_count) || data.total_count < 0) {
            return {complete: false, items: [], reason: 'incomplete-search-results'}
        }
        items.push(...data.items);
        if (items.length >= data.total_count) return {complete: true, items};
        if (data.items.length === 0 || page >= maxPages) {
            return {complete: false, items, reason: 'search-pagination-truncated'}
        }
    }
    return {complete: false, items, reason: 'search-pagination-truncated'}
}

/**
 * @summary Reads recent pull requests created by `login` in one repository via strongly-consistent REST APIs, falling
 * back to `pulls.list` on HTTP 410 (issues disabled).
 * @param {Object} options
 * @returns {Promise<Object[]>}
 * @private
 */
async function listRepoRecentPrs({github, login, owner, repo, sinceIso, windowStartMs}) {
    const
        repoFull   = `${owner}/${repo}`,
        loginLower = lower(login),
        found      = [];
    try {
        const items = await github.paginate(github.rest.issues.listForRepo, {
            creator : login,
            owner,
            per_page: 100,
            repo,
            since   : sinceIso,
            state   : 'all'
        });
        if (!Array.isArray(items)) throw new Error(`malformed issues.listForRepo response for ${repoFull}`);
        for (const item of items) {
            if (!item?.pull_request) continue;
            const createdMs = parseStrictIsoMs(item.created_at);
            if (!Number.isFinite(createdMs) || createdMs <= windowStartMs) continue;
            found.push({
                body      : typeof item.body === 'string' ? item.body : '',
                createdAt : item.created_at,
                id        : item.id,
                isDraft   : Boolean(item.draft),
                number    : item.number,
                repository: repoFull,
                state     : item.state
            })
        }
        return found
    } catch (error) {
        if (Number(error?.status ?? error?.response?.status) === 410 && github.rest.pulls?.list) {
            const prs = await github.paginate(github.rest.pulls.list, {
                direction: 'desc',
                owner,
                per_page : 100,
                repo,
                sort     : 'created',
                state    : 'all'
            });
            for (const pr of Array.isArray(prs) ? prs : []) {
                if (lower(pr?.user?.login) !== loginLower) continue;
                const createdMs = parseStrictIsoMs(pr.created_at);
                if (!Number.isFinite(createdMs) || createdMs <= windowStartMs) continue;
                found.push({
                    body      : typeof pr.body === 'string' ? pr.body : '',
                    createdAt : pr.created_at,
                    id        : pr.id,
                    isDraft   : Boolean(pr.draft),
                    number    : pr.number,
                    repository: repoFull,
                    state     : pr.state
                })
            }
            return found
        }
        throw error
    }
}

/**
 * @summary Builds a batched GraphQL query inspecting claimed/commented issues for bot acceptances, bot refusals,
 * assignment actor provenance, and linked open/merged PRs.
 * @param {Number[]} numbers Positive issue numbers
 * @returns {String}
 */
export function buildThroughputIssuesQuery(numbers) {
    const selections = numbers.map((num, idx) => {
        if (!isPositiveInt(num)) throw new TypeError(`Invalid issue number: ${num}`);
        return `i${idx}: issue(number: ${num}) { number state labels(first: 20) { pageInfo { hasNextPage } nodes { name } } ` +
            'assignees(first: 10) { pageInfo { hasNextPage } nodes { login } } ' +
            'closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { pageInfo { hasNextPage } nodes { number state merged createdAt author { login } repository { nameWithOwner } } } ' +
            'comments(last: 50) { pageInfo { hasPreviousPage } nodes { databaseId body createdAt author { __typename login } } } ' +
            'timelineItems(last: 30, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT]) { pageInfo { hasPreviousPage } nodes { __typename ... on AssignedEvent { createdAt actor { __typename login } assignee { ... on User { login } } } ... on UnassignedEvent { createdAt assignee { ... on User { login } } } } } }'
    });
    return `query ContributorThroughputIssues($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { ${selections.join(' ')} } }`
}

/**
 * @summary Normalizes a GraphQL actor into REST `{login, type}` form (`github-actions` -> `github-actions[bot]`).
 * @param {Object|null|undefined} actor
 * @returns {{login: String, type: String}|null}
 * @private
 */
function normalizeGraphqlActor(actor) {
    if (!actor || typeof actor !== 'object' || typeof actor.login !== 'string') return null;
    const isBot = actor.__typename === 'Bot';
    const login = isBot && !actor.login.endsWith('[bot]') ? `${actor.login}[bot]` : actor.login;
    return {login, type: isBot ? 'Bot' : (actor.__typename || 'User')}
}

/**
 * @summary Read-only Octokit collector resolving an external contributor's rolling 24-hour org-wide PRs, bot-accepted
 * claims, unfulfilled reservations, manual maintainer assignments, and per-repository refusal count, then evaluating
 * via {@link evaluateContributorThroughput}. Fails closed (`status: 'unknown'`, `allowed: false`) on any search,
 * fallback, or GraphQL read failure or truncation.
 * @param {Object} options
 * @param {String|Number} [options.at] Evaluation timestamp (defaults to now)
 * @param {Number} [options.concurrency=5] Max concurrent repository scans on HTTP 422 fallback
 * @param {Object[]} [options.currentRepoAssigned=null] Optional pre-fetched current-repo open assigned issues
 * @param {Object} options.github Octokit client (`rest`, `paginate`, optional `graphql`)
 * @param {Boolean} [options.includeClaimActivity=true] Inspect org/repo claim, reservation, and refusal activity
 * @param {String} options.login External contributor login
 * @param {Object|null} [options.logger=null] Optional logger (`info`, `warning`)
 * @param {Number} [options.maxPerOrg=MAX_TICKETS_PER_ORG_24H]
 * @param {Number} [options.maxPerRepo=MAX_TICKETS_PER_REPO_24H]
 * @param {Number} [options.maxRefusalsPerRepo=MAX_REFUSALS_PER_REPO_24H]
 * @param {'claim'|'pr'} [options.mode='claim']
 * @param {String} options.owner GitHub organization owner
 * @param {String} options.repo Target repository name
 * @param {Number|null} [options.targetIssueNumber=null] Issue being claimed
 * @param {Object|null} [options.triggeringPr=null] Triggering PR payload on `pull_request_target`
 * @returns {Promise<Object>}
 */
export async function resolveContributorThroughput({
    at                    = new Date().toISOString(),
    concurrency           = 5,
    currentRepoAssigned   = null,
    github,
    includeClaimActivity  = true,
    login,
    logger                = null,
    maxPerOrg             = MAX_TICKETS_PER_ORG_24H,
    maxPerRepo            = MAX_TICKETS_PER_REPO_24H,
    maxRefusalsPerRepo    = MAX_REFUSALS_PER_REPO_24H,
    mode                  = 'claim',
    owner,
    repo,
    targetIssueNumber     = null,
    triggeringPr          = null
} = {}) {
    const
        repository = `${owner}/${repo}`,
        repoLower  = lower(repository),
        loginLower = lower(login),
        atMs       = parseStrictIsoMs(at);

    const fail = (reason, refusals = 0) => evaluateContributorThroughput({
        at, complete: false, maxPerOrg, maxPerRepo, maxRefusalsPerRepo, mode,
        refusalsInRepo24h: refusals, repository, targetIssueNumber, triggeringPr, unknownReason: reason
    });

    if (!Number.isFinite(atMs) || !loginLower || !REPO_PATTERN.test(repository)) {
        return fail('invalid-throughput-inputs')
    }

    const
        windowStartMs = atMs - THROUGHPUT_WINDOW_MS,
        sinceIso      = searchStamp(windowStartMs),
        recentPrs     = [],
        issueMap      = new Map();

    const addIssueCoord = (issueRepo, number) => {
        if (!issueRepo || !isPositiveInt(number)) return;
        const rLower = lower(issueRepo);
        if (!issueMap.has(rLower)) issueMap.set(rLower, {numbers: new Set(), repository: issueRepo});
        issueMap.get(rLower).numbers.add(number)
    };

    const loadPublicRepos = async () => {
        const repos = await github.paginate(github.rest.repos.listForOrg, {org: owner, per_page: 100, type: 'public'});
        if (!Array.isArray(repos)) throw new Error(`could not list public repositories for ${owner}`);
        return repos.filter(entry => entry && entry.private !== true && typeof entry.name === 'string' && entry.name)
    };

    let   cachedPublicRepos = null;
    const getPublicRepos    = async () => cachedPublicRepos ?? (cachedPublicRepos = await loadPublicRepos());

    const runWithConcurrency = async (items, fn) => {
        let   idx     = 0;
        const workers = Math.max(1, Math.min(Number(concurrency) || 5, items.length));
        await Promise.all(Array.from({length: workers}, async () => {
            while (idx < items.length) await fn(items[idx++])
        }))
    };

    // 1. Org-wide public PRs opened in the rolling 24h window (with 422 repo-scan fallback)
    try {
        const res = await paginateSearchStrict({
            github,
            q: `org:${owner} is:public is:pr author:${login} created:>=${sinceIso}`
        });
        if (!res.complete) return fail(res.reason);
        for (const item of res.items) {
            const itemRepo = normalizeRepo(item?.repository_url || item?.repository);
            if (!itemRepo || !isPositiveInt(item?.number)) return fail('malformed-pr-record');
            recentPrs.push({
                body      : typeof item.body === 'string' ? item.body : '',
                createdAt : item.created_at,
                id        : item.id,
                isDraft   : Boolean(item.draft),
                number    : item.number,
                repository: itemRepo,
                state     : item.state
            })
        }
    } catch (error) {
        if (!isUnsearchableUserError(error)) {
            logger?.warning?.(`Could not read org-wide 24h PR history for ${login}: ${error.message}`);
            return fail('org-pr-search-failed')
        }
        try {
            const publicRepos = await getPublicRepos();
            await runWithConcurrency(publicRepos, async entry => {
                const found = await listRepoRecentPrs({github, login, owner, repo: entry.name, sinceIso, windowStartMs});
                recentPrs.push(...found)
            })
        } catch (fallbackError) {
            logger?.warning?.(`Could not scan public org repos for 24h PR history (${login}): ${fallbackError.message}`);
            return fail('org-pr-fallback-failed')
        }
    }

    // 2. Strongly-consistent current-repo PRs (eliminates Search indexing lag & covers private caller repo)
    if (typeof github.paginate === 'function' && github.rest?.issues?.listForRepo) {
        try {
            const localPrs = await listRepoRecentPrs({github, login, owner, repo, sinceIso, windowStartMs});
            recentPrs.push(...localPrs)
        } catch (error) {
            logger?.warning?.(`Could not read current-repo 24h PR history for ${login}: ${error.message}`);
            return fail('local-pr-read-failed')
        }
    }

    const
        recentClaims            = [],
        unfulfilledReservations = [],
        manualAssignedIssues    = [];
    let refusalsInRepo24h = 0;

    // 3. Optional claim, reservation, manual-assignment, and refusal-silence activity
    if (includeClaimActivity) {
        // 3a. Current-repo open assigned issues (strongly consistent)
        if (Array.isArray(currentRepoAssigned)) {
            for (const item of currentRepoAssigned) {
                if (item && !item.pull_request && isPositiveInt(item.number)) addIssueCoord(repository, item.number)
            }
        }
        if (triggeringPr) {
            const trigTargets = Array.isArray(triggeringPr.linkedIssueNumbers)
                ? triggeringPr.linkedIssueNumbers
                : closeTargets(triggeringPr.body || '', repository);
            for (const num of trigTargets) addIssueCoord(repository, num)
        }

        // 3b. Org-wide public open assigned issues
        try {
            const res = await paginateSearchStrict({
                github,
                q: `org:${owner} is:public is:issue is:open assignee:${login}`
            });
            if (!res.complete) return fail(res.reason);
            for (const item of res.items) {
                const itemRepo = normalizeRepo(item?.repository_url || item?.repository);
                if (!itemRepo || !isPositiveInt(item?.number)) return fail('malformed-assigned-issue');
                addIssueCoord(itemRepo, item.number)
            }
        } catch (error) {
            if (!isUnsearchableUserError(error)) {
                logger?.warning?.(`Could not read org-wide assigned issues for ${login}: ${error.message}`);
                return fail('org-assigned-search-failed')
            }
            try {
                const publicRepos = await getPublicRepos();
                await runWithConcurrency(publicRepos, async entry => {
                    try {
                        const assigned = await github.paginate(github.rest.issues.listForRepo, {
                            assignee: login, owner, per_page: 100, repo: entry.name, state: 'open'
                        });
                        for (const item of Array.isArray(assigned) ? assigned : []) {
                            if (!item?.pull_request && isPositiveInt(item?.number)) addIssueCoord(`${owner}/${entry.name}`, item.number)
                        }
                    } catch (repoErr) {
                        if (Number(repoErr?.status ?? repoErr?.response?.status) !== 410) throw repoErr
                    }
                })
            } catch (fallbackError) {
                logger?.warning?.(`Could not scan org assigned issues (${login}): ${fallbackError.message}`);
                return fail('org-assigned-fallback-failed')
            }
        }

        // 3c. Recent commented issues (bot-accepted claims within 24h + per-repo bot refusals within 24h)
        try {
            const res = await paginateSearchStrict({
                github,
                q: `org:${owner} is:public is:issue commenter:${login} updated:>=${sinceIso}`
            });
            if (!res.complete) return fail(res.reason);
            for (const item of res.items) {
                const itemRepo = normalizeRepo(item?.repository_url || item?.repository);
                if (!itemRepo || !isPositiveInt(item?.number)) return fail('malformed-commented-issue');
                addIssueCoord(itemRepo, item.number)
            }
        } catch (error) {
            if (!isUnsearchableUserError(error)) {
                logger?.warning?.(`Could not read recent commented issues for ${login}: ${error.message}`);
                return fail('org-commented-search-failed')
            }
            try {
                const publicRepos = await getPublicRepos();
                await runWithConcurrency(publicRepos, async entry => {
                    try {
                        const updated = await github.paginate(github.rest.issues.listForRepo, {
                            mentioned: login, owner, per_page: 100, repo: entry.name, since: sinceIso, state: 'all'
                        });
                        for (const item of Array.isArray(updated) ? updated : []) {
                            if (!item?.pull_request && isPositiveInt(item?.number)) addIssueCoord(`${owner}/${entry.name}`, item.number)
                        }
                    } catch (repoErr) {
                        if (Number(repoErr?.status ?? repoErr?.response?.status) !== 410) throw repoErr
                    }
                })
            } catch (fallbackError) {
                logger?.warning?.(`Could not scan recent commented issues (${login}): ${fallbackError.message}`);
                return fail('org-commented-fallback-failed')
            }
        }

        // 3d. Batched GraphQL inspection of touched issues (inspect current repo first so early refusal/cap signals resolve fast)
        if (issueMap.size > 0) {
            if (typeof github.graphql !== 'function') return fail('graphql-unavailable');

            const orderedRepos = [...issueMap.values()].sort((a, b) =>
                lower(a.repository) === repoLower ? -1 : lower(b.repository) === repoLower ? 1 : a.repository.localeCompare(b.repository)
            );
            const prByRepoNum = new Map();
            for (const pr of recentPrs) {
                prByRepoNum.set(prKey(pr.repository, pr.number), pr)
            }

            let earlyStop = false;
            for (const {numbers: numSet, repository: entryRepo} of orderedRepos) {
                if (earlyStop) break;
                const
                    [entryOwner, entryName] = entryRepo.split('/'),
                    entryRepoLower          = lower(entryRepo),
                    isCurrentRepo           = entryRepoLower === repoLower,
                    numbers                 = [...numSet].sort((a, b) => b - a);

                for (let offset = 0; offset < numbers.length; offset += GRAPHQL_BATCH) {
                    const batch = numbers.slice(offset, offset + GRAPHQL_BATCH);
                    let res;
                    try {
                        res = await github.graphql(buildThroughputIssuesQuery(batch), {owner: entryOwner, repo: entryName})
                    } catch (error) {
                        logger?.warning?.(`Could not inspect throughput issue history for ${entryRepo}: ${error.message}`);
                        return fail('graphql-issue-read-failed', refusalsInRepo24h)
                    }
                    const repoNode = res?.repository;
                    if (!repoNode || typeof repoNode !== 'object') return fail('graphql-issue-read-incomplete', refusalsInRepo24h);

                    for (let idx = 0; idx < batch.length; idx++) {
                        const node = repoNode[`i${idx}`];
                        if (!node || typeof node !== 'object' || node.number !== batch[idx]) {
                            return fail('graphql-issue-read-incomplete', refusalsInRepo24h)
                        }
                        if (node.labels?.pageInfo?.hasNextPage === true ||
                            node.assignees?.pageInfo?.hasNextPage === true ||
                            node.closedByPullRequestsReferences?.pageInfo?.hasNextPage === true ||
                            node.comments?.pageInfo?.hasPreviousPage === true ||
                            node.timelineItems?.pageInfo?.hasPreviousPage === true) {
                            return fail('graphql-issue-history-truncated', refusalsInRepo24h)
                        }

                        const
                            labels    = (node.labels?.nodes || []).map(l => ({name: l?.name})),
                            isCurated = Boolean(curatedLabel({labels})),
                            isOpen    = String(node.state || '').toUpperCase() === 'OPEN',
                            assigned  = (node.assignees?.nodes || []).some(a => lower(a?.login) === loginLower),
                            comments  = sortByCreation((node.comments?.nodes || []).filter(Boolean).map(c => ({
                                body      : c.body,
                                created_at: c.createdAt,
                                id        : c.databaseId,
                                user      : normalizeGraphqlActor(c.author)
                            }))),
                            timeline  = sortByCreation((node.timelineItems?.nodes || []).filter(Boolean).map(ev => ({
                                actor     : normalizeGraphqlActor(ev.actor),
                                assignee  : ev.assignee,
                                created_at: ev.createdAt,
                                event     : ev.__typename === 'AssignedEvent' ? 'assigned' : 'unassigned'
                            })));

                        // Count bot refusals in the current repository within rolling 24h
                        if (isCurrentRepo) {
                            for (const c of comments) {
                                const cMs = parseStrictIsoMs(c.created_at);
                                if (Number.isFinite(cMs) && cMs > windowStartMs && cMs <= atMs && isRefusalBotComment(c, loginLower)) {
                                    refusalsInRepo24h++
                                }
                            }
                        }

                        // Detect bot claim acceptance vs manual human maintainer assignment
                        const
                            claimRecs    = claimRecords(comments).filter(r => r.kind === 'claim' && lower(r.login) === loginLower),
                            botAccepts   = comments.filter(c => isClaimReply(c, loginLower) && !refusedClaim(c, loginLower)),
                            assignEvents = timeline.filter(ev => ev.event === 'assigned' && lower(ev.assignee?.login) === loginLower),
                            latestAssign = assignEvents.at(-1) || null,
                            botAssignEvs = assignEvents.filter(ev => ev.actor?.type === 'Bot' && ev.actor.login === 'github-actions[bot]'),
                            manualAssign = assigned && latestAssign?.actor?.type === 'User' && botAccepts.length === 0 && claimRecs.length === 0;

                        if (manualAssign) {
                            manualAssignedIssues.push({issueNumber: node.number, repository: entryRepo});
                            continue
                        }

                        // Record bot-accepted claims inside rolling 24h
                        const acceptTimes = [
                            ...claimRecs.map(r => parseStrictIsoMs(r.effectiveAt)),
                            ...botAccepts.map(c => parseStrictIsoMs(c.created_at)),
                            ...botAssignEvs.map(ev => parseStrictIsoMs(ev.created_at))
                        ].filter(ms => Number.isFinite(ms) && ms > windowStartMs && ms <= atMs);

                        if (acceptTimes.length > 0) {
                            recentClaims.push({
                                effectiveAt: new Date(Math.min(...acceptTimes)).toISOString(),
                                issueNumber: node.number,
                                repository : entryRepo
                            })
                        }

                        // Record linked PRs from GraphQL back onto recentPrs (covers sidebar ConnectedEvent links too)
                        const linkedNodes    = (node.closedByPullRequestsReferences?.nodes || []).filter(Boolean);
                        let   hasFulfilledPr = false;
                        for (const linkedPr of linkedNodes) {
                            const linkedRepo = normalizeRepo(linkedPr.repository);
                            if (!linkedRepo || lower(linkedRepo) !== entryRepoLower) continue;
                            if (lower(linkedPr.author?.login) !== loginLower) continue;
                            const st = String(linkedPr.state || '').toUpperCase();
                            if (st === 'OPEN' || st === 'MERGED' || linkedPr.merged === true) {
                                hasFulfilledPr = true
                            }
                            const existingPr = prByRepoNum.get(prKey(linkedRepo, linkedPr.number));
                            if (existingPr) {
                                existingPr.linkedIssueNumbers = [...new Set([...(existingPr.linkedIssueNumbers || []), node.number])]
                            }
                        }

                        // Open bot-claimed curated assignment with no open/merged linked PR = unfulfilled reservation
                        if (isOpen && isCurated && assigned && !hasFulfilledPr) {
                            const assignMs = latestAssign ? parseStrictIsoMs(latestAssign.created_at) : NaN;
                            unfulfilledReservations.push({
                                ...(Number.isFinite(assignMs) ? {effectiveAt: new Date(assignMs).toISOString()} : {}),
                                issueNumber: node.number,
                                repository : entryRepo
                            })
                        }
                    }

                    // Early exit on burst once already silenced and current-repo cap is provably filled (claim mode)
                    if (mode === 'claim' && isCurrentRepo && refusalsInRepo24h >= maxRefusalsPerRepo) {
                        const probe = evaluateContributorThroughput({
                            at, complete: true, manualAssignedIssues, maxPerOrg, maxPerRepo, maxRefusalsPerRepo,
                            mode: 'claim', recentClaims, recentPrs, refusalsInRepo24h, repository,
                            targetIssueNumber, unfulfilledReservations
                        });
                        if (!probe.allowed) { earlyStop = true; break }
                    }
                }
            }
        }
    }

    return evaluateContributorThroughput({
        at,
        complete: true,
        manualAssignedIssues,
        maxPerOrg,
        maxPerRepo,
        maxRefusalsPerRepo,
        mode,
        recentClaims,
        recentPrs,
        refusalsInRepo24h,
        repository,
        targetIssueNumber,
        triggeringPr,
        unfulfilledReservations
    })
}
