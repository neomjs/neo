/**
 * @module buildScripts/util/contributorThroughput
 * @summary Enforces the reconciled outside-contributor pace rules from `neomjs/pages` (`contributors/policy.json`,
 * `regulars.json`, `paused.json`): `3` curated tickets per rolling 24 hours and `3` open curated tickets across all
 * public `neomjs` repositories (no per-repository daily cap), `< 5` merged PRs on `good first issue` at claim
 * acceptance, marker-only claim counting, quiet refusals (`1`/ticket, `2`/24h, reaction-only thereafter), and the
 * `neo-claim:v1` `kind: "pr-admission"` transition wire.
 *
 * Neither `claimResponse.mjs` nor `contributorStanding.mjs` imports this module.
 */

import {
    CURATED_LABELS,
    REPO_PATTERN,
    TEAM_ASSOCIATIONS,
    claimRecords,
    closeTargets,
    curatedLabel,
    isClaimReply,
    isPositiveInt,
    isWithdrawal,
    isWithdrawalReply,
    lower,
    parseStrictIsoMs,
    refusedClaim,
    sortByCreation
} from './claimResponse.mjs';

import {
    DEFAULT_POLICY_SINCE,
    hasPrAdmissionOutcome,
    hasThroughputNotice,
    isActiveRegular,
    isPausedAccount,
    isPolicyEffective,
    isRefusalBotComment,
    loadContributorPolicyState,
    parsePrAdmission,
    prAdmissionMarker,
    renderClaimThroughputRefusal,
    renderGoodFirstIssueRefusal,
    renderMergeThroughputNote,
    renderPrThroughputNotice,
    resolveActorPolicyStanding
} from './contributorPolicy.mjs';

/** @member {Number} MAX_TICKETS_PER_DAY */
export const MAX_TICKETS_PER_DAY = 3;

/** @member {Number} MAX_OPEN_TICKETS */
export const MAX_OPEN_TICKETS = 3;

/** @member {Number} MAX_REFUSALS_PER_DAY */
export const MAX_REFUSALS_PER_DAY = 2;

/** @member {Number} GOOD_FIRST_ISSUE_MAX_MERGES */
export const GOOD_FIRST_ISSUE_MAX_MERGES = 5;

/** @member {Number} THROUGHPUT_WINDOW_HOURS */
export const THROUGHPUT_WINDOW_HOURS = 24;

/** @member {Number} THROUGHPUT_WINDOW_MS */
export const THROUGHPUT_WINDOW_MS = THROUGHPUT_WINDOW_HOURS * 60 * 60 * 1000;

const
    MAX_SEARCH_PAGES = 10,
    GRAPHQL_BATCH    = 20,
    REPO_URL_SEGMENT = /\/repos\/([^/\s]+\/[^/\s]+)$/i;

/** @summary Reports whether an error is GitHub Search rejecting an unsearchable author with HTTP 422. */
function isUnsearchableUserError(error) {
    if (Number(error?.status ?? error?.response?.status) !== 422) return false;
    if (String(error?.message || '').toLowerCase().includes('cannot be searched')) return true;
    const errors = error?.response?.data?.errors;
    return Array.isArray(errors) && errors.some(entry =>
        entry?.resource === 'Search' && entry?.field === 'q' && entry?.code === 'invalid' &&
        String(entry?.message || '').toLowerCase().includes('cannot be searched')
    )
}

const searchStamp = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const issueKey    = (repo, issueNumber) => `issue:${lower(repo)}#${issueNumber}`;
const prKey       = (repo, prNumber) => `pr:${lower(repo)}#${prNumber}`;
const toIsoOrNull = ms => (typeof ms === 'number' && Number.isFinite(ms)) ? new Date(ms).toISOString() : null;

/** @summary Normalizes an `owner/repo` slug from a string, `{nameWithOwner}`, or GitHub REST `repository_url`. */
function normalizeRepo(value) {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (REPO_PATTERN.test(trimmed)) return trimmed;
        const match = REPO_URL_SEGMENT.exec(trimmed);
        return match && REPO_PATTERN.test(match[1]) ? match[1] : null
    }
    return (value && typeof value === 'object') ? normalizeRepo(value.nameWithOwner || value.full_name || value.repository_url) : null
}

/** @summary Earliest epoch ms when `entries.length` drops below `limit`, `-Infinity` if already below, or `null` if untimed fills `limit`. */
function computeNextEligibleMs(entries, limit, windowMs) {
    const
        untimedCount = entries.filter(entry => entry.untimed).length,
        timed        = entries.filter(entry => !entry.untimed).sort((a, b) => a.timestampMs - b.timestampMs),
        keep         = (limit - 1) - untimedCount;
    if (keep < 0) return null;
    if (timed.length <= keep) return -Infinity;
    return timed[(timed.length - keep) - 1].timestampMs + windowMs
}

/** @summary Maps daily/open cap hits to `{reason, scope}` labels. */
function classifyCapHit({day, stock}) {
    if (day && stock) return {reason: 'flow-and-stock-cap', scope: 'flow-and-stock'};
    if (stock) return {reason: 'stock-cap', scope: 'stock'};
    if (day) return {reason: 'org-cap', scope: 'org'};
    return {reason: 'within-cap', scope: null}
}

/**
 * @summary Evaluates an external contributor's reconciled throughput limits (`maxTicketsPerDay`, `maxOpenTickets`),
 * public policy standing (`policy.since`, `regulars`, `paused`), `good first issue` `< 5` merge eligibility,
 * withdrawn-claim refund rules, self-found bug exemption, and quiet refusal state.
 * @param {Object} options
 * @returns {Object}
 */
export function evaluateContributorThroughput({
    actorId = null, alreadyAssignedToTarget = false, at, complete = true, excludeOpenPr = null,
    goodFirstIssueMaxMerges, isPaused, isRegular, manualAssignedIssues = [], maxOpenTickets, maxRefusalsPerDay,
    maxTicketsPerDay, mergedPrCount = undefined, mode = 'claim', offeredLabels, openPrs = [], pausedEntry = null,
    policySince = DEFAULT_POLICY_SINCE, policyState = null, recentClaims = [], recentPrs = [], refusalsIn24h = 0,
    regularEntry = null, repository = '', targetIssueLabel = null, targetIssueNumber = null, triggeringPr = null,
    unfulfilledReservations = [], unknownReason = null, windowHours = THROUGHPUT_WINDOW_HOURS
} = {}) {
    const
        standing                   = policyState ? resolveActorPolicyStanding({actorId, at, policyState}) : null,
        activePolicy               = standing?.policy || null,
        effMaxTicketsPerDay        = maxTicketsPerDay ?? activePolicy?.maxTicketsPerDay ?? MAX_TICKETS_PER_DAY,
        effMaxOpenTickets          = maxOpenTickets ?? activePolicy?.maxOpenTickets ?? MAX_OPEN_TICKETS,
        effMaxRefusalsPerDay       = maxRefusalsPerDay ?? activePolicy?.maxRefusalsPerDay ?? MAX_REFUSALS_PER_DAY,
        effGoodFirstIssueMaxMerges = goodFirstIssueMaxMerges ?? activePolicy?.goodFirstIssueMaxMerges ?? GOOD_FIRST_ISSUE_MAX_MERGES,
        effOfferedLabels           = offeredLabels ?? activePolicy?.offeredLabels ?? CURATED_LABELS,
        effPolicySince             = activePolicy?.since ?? policySince,
        effPolicySinceMs           = parseStrictIsoMs(effPolicySince),
        atMs                       = parseStrictIsoMs(at),
        repoSlug                   = normalizeRepo(repository),
        repoLower                  = lower(repoSlug),
        windowMs                   = windowHours * 60 * 60 * 1000,
        policyEffective            = standing ? standing.effective : (Number.isFinite(atMs) && Number.isFinite(effPolicySinceMs) && atMs >= effPolicySinceMs),
        effPaused                  = standing ? standing.isPaused : Boolean(isPaused),
        effPausedEntry             = standing ? standing.pausedEntry : pausedEntry,
        effRegular                 = effPaused ? false : (standing ? standing.isRegular : Boolean(isRegular)),
        effRegularEntry            = effPaused ? null : (standing ? standing.regularEntry : regularEntry),
        validRefusals              = Number.isSafeInteger(refusalsIn24h) && refusalsIn24h >= 0,
        safeRefusals               = validRefusals ? refusalsIn24h : 0,
        refusalsSilenced           = safeRefusals >= effMaxRefusalsPerDay,
        quietRefusals              = Boolean(policyEffective || effPaused);

    const gfi = (!policyEffective || targetIssueLabel !== 'good first issue' || alreadyAssignedToTarget)
        ? {goodFirstIssueBlocked: false, goodFirstIssueUnknown: false}
        : (!Number.isSafeInteger(mergedPrCount) || mergedPrCount < 0)
            ? {goodFirstIssueBlocked: true, goodFirstIssueUnknown: true}
            : {goodFirstIssueBlocked: mergedPrCount >= effGoodFirstIssueMaxMerges, goodFirstIssueUnknown: false};

    const makeResult = overrides => ({
        allowed                    : false, atCeiling: false, claimAllowed: false, exempt: false,
        goodFirstIssueBlocked      : gfi.goodFirstIssueBlocked, goodFirstIssueMaxMerges: effGoodFirstIssueMaxMerges,
        goodFirstIssueUnknown      : gfi.goodFirstIssueUnknown, isRegular: false, maxOpenTickets: effMaxOpenTickets,
        maxRefusalsPerDay          : effMaxRefusalsPerDay, maxTicketsPerDay: effMaxTicketsPerDay, nextEligibleAt: null,
        offeredLabels              : effOfferedLabels, orgAtCap: false, orgCount: null, orgNextEligibleAt: null,
        outstandingCount           : null, overLimit: false, paused: false, pausedEntry: null, policyEffective,
        policySince                : effPolicySince, quietRefusals, reason: null, refusalsIn24h: safeRefusals, refusalsSilenced,
        regularEntry               : null, regularsFallback: Boolean(standing?.regularsFallback),
        requiresMaintainerAdmission: false, reviewEligibleAt: null, scope: null, status: 'ok',
        stockAtCap                 : false, stockOver: false, unknown: false, ...overrides
    });

    const failUnknown = reason => makeResult({reason, status: 'unknown', unknown: true});

    if (standing && !standing.complete) return failUnknown(standing.reason || 'policy-unreadable');

    if (!Number.isFinite(atMs) || !repoSlug || !isPositiveInt(effMaxTicketsPerDay) || !isPositiveInt(effMaxOpenTickets) ||
        !isPositiveInt(effMaxRefusalsPerDay) || !isPositiveInt(effGoodFirstIssueMaxMerges) ||
        !Number.isFinite(windowMs) || windowMs <= 0 || !validRefusals) {
        return failUnknown(unknownReason || 'invalid-throughput-inputs')
    }

    if (effPaused) {
        return makeResult({
            atCeiling    : true, overLimit: mode === 'pr', paused: true, pausedEntry: effPausedEntry,
            quietRefusals: true, reason: 'paused', scope: 'paused', status: 'paused'
        })
    }

    if (!policyEffective) {
        return makeResult({
            allowed  : true, claimAllowed: true, exempt: true, goodFirstIssueBlocked: false, goodFirstIssueUnknown: false,
            isRegular: effRegular, orgCount: 0, outstandingCount: 0, policyEffective: false, quietRefusals: false,
            reason   : 'before-policy-since', refusalsSilenced: false, regularEntry: effRegularEntry
        })
    }

    if (complete !== true || !Array.isArray(recentPrs) || !Array.isArray(openPrs) || !Array.isArray(recentClaims) ||
        !Array.isArray(unfulfilledReservations) || !Array.isArray(manualAssignedIssues)) {
        return failUnknown(unknownReason || 'incomplete-throughput-history')
    }

    const
        windowStartMs = atMs - windowMs,
        manualSet     = new Set(),
        excludedKey   = excludeOpenPr && normalizeRepo(excludeOpenPr.repository) && isPositiveInt(excludeOpenPr.number)
            ? prKey(normalizeRepo(excludeOpenPr.repository), excludeOpenPr.number) : null;

    for (const entry of manualAssignedIssues) {
        const entryRepo = normalizeRepo(entry?.repository);
        if (!entryRepo || !isPositiveInt(entry?.issueNumber)) return failUnknown('malformed-manual-assignment');
        manualSet.add(issueKey(entryRepo, entry.issueNumber))
    }

    const tickets = new Map(), allAcceptedClaims = new Map(), outstandingMap = new Map(), preCutClaimSet = new Set();

    const addTicket = ({key, repo, source, timestampMs, untimed}) => {
        const existing = tickets.get(key);
        if (!existing) { tickets.set(key, {key, repoLower: lower(repo), source, timestampMs, untimed}); return }
        if (existing.untimed && !untimed) { tickets.set(key, {key, repoLower: lower(repo), source: existing.source, timestampMs, untimed: false}); return }
        if (!existing.untimed && !untimed && timestampMs < existing.timestampMs) existing.timestampMs = timestampMs
    };

    for (const claim of recentClaims) {
        const claimRepo = normalizeRepo(claim?.repository), claimMs = parseStrictIsoMs(claim?.effectiveAt);
        if (!claimRepo || !isPositiveInt(claim?.issueNumber) || !Number.isFinite(claimMs)) return failUnknown('malformed-claim-record');
        const key = issueKey(claimRepo, claim.issueNumber);
        if (Number.isFinite(effPolicySinceMs) && claimMs < effPolicySinceMs) preCutClaimSet.add(key);
        // Withdrawn claim frees its 24h slot ONLY if no PR was opened for it.
        if (claim.withdrawn === true && claim.hasOpenedPr !== true) continue;
        if (manualSet.has(key)) continue;
        if (claimMs <= atMs) {
            const existingClaim = allAcceptedClaims.get(key);
            if (!existingClaim || claimMs < existingClaim.claimMs) {
                allAcceptedClaims.set(key, {claimMs, convertedByPr: existingClaim?.convertedByPr ?? null, key})
            }
        }
        if (claimMs > windowStartMs && claimMs <= atMs) addTicket({key, repo: claimRepo, source: 'claim', timestampMs: claimMs, untimed: false})
    }

    for (const reservation of unfulfilledReservations) {
        const resRepo = normalizeRepo(reservation?.repository);
        if (!resRepo || !isPositiveInt(reservation?.issueNumber)) return failUnknown('malformed-reservation-record');
        if (mode === 'claim' && isPositiveInt(targetIssueNumber) && lower(resRepo) === repoLower && reservation.issueNumber === targetIssueNumber) continue;
        const key = issueKey(resRepo, reservation.issueNumber);
        if (manualSet.has(key)) continue;
        const resMs = reservation.effectiveAt != null ? parseStrictIsoMs(reservation.effectiveAt) : NaN;
        if (Number.isFinite(resMs) && Number.isFinite(effPolicySinceMs) && resMs < effPolicySinceMs) preCutClaimSet.add(key);
        if (!outstandingMap.has(key)) outstandingMap.set(key, {key, repoLower: lower(resRepo), source: 'reservation'})
    }

    const
        prByKey     = new Map(),
        openPrByKey = new Map(),
        prKeyById   = new Map(),
        triggerKey  = triggeringPr && (normalizeRepo(triggeringPr.repository) || repoSlug) && isPositiveInt(triggeringPr.number)
            ? prKey(normalizeRepo(triggeringPr.repository) || repoSlug, triggeringPr.number) : null;

    const recordPr = (rawPr, {isOpenList = false, isTrigger = false} = {}) => {
        const
            prRepo     = normalizeRepo(rawPr?.repository) || (isTrigger ? repoSlug : null),
            prNum      = rawPr?.number,
            rawTs      = rawPr?.createdAt ?? rawPr?.created_at,
            createdMs  = rawTs === undefined ? NaN : parseStrictIsoMs(rawTs),
            admittedMs = rawPr?.admittedAt != null ? parseStrictIsoMs(rawPr.admittedAt) : NaN;
        if (!prRepo || !isPositiveInt(prNum) || (!isOpenList && !Number.isFinite(createdMs)) || (rawTs !== undefined && !Number.isFinite(createdMs))) return false;
        const
            canonicalKey = prKey(prRepo, prNum),
            key          = (isPositiveInt(rawPr?.id) ? prKeyById.get(rawPr.id) : null) || canonicalKey,
            stateUpper   = String(rawPr?.state ?? '').toUpperCase(),
            linked       = Array.isArray(rawPr.linkedIssueNumbers) ? rawPr.linkedIssueNumbers.filter(isPositiveInt)
                : typeof rawPr.body === 'string' ? closeTargets(rawPr.body, prRepo) : [];

        if (isPositiveInt(rawPr?.id)) prKeyById.set(rawPr.id, key);
        const mergeInto = map => {
            const existing = map.get(key);
            if (!existing) {
                map.set(key, {
                    admission     : rawPr.admission ?? null, admittedByMaintainer: rawPr.admittedByMaintainer === true,
                    admittedMs    : Number.isFinite(admittedMs) ? admittedMs : NaN,
                    createdMs     : Number.isFinite(createdMs) ? createdMs : -Infinity,
                    isSelfFoundBug: rawPr.isSelfFoundBug === true, linkedIssueNumbers: [...new Set(linked)],
                    number        : prNum, repo: prRepo
                })
            } else {
                if (Number.isFinite(createdMs)) existing.createdMs = (Number.isFinite(existing.createdMs) && existing.createdMs > -Infinity) ? Math.min(existing.createdMs, createdMs) : createdMs;
                if (Number.isFinite(admittedMs)) existing.admittedMs = admittedMs;
                if (rawPr.admission) existing.admission = rawPr.admission;
                if (rawPr.admittedByMaintainer === true) existing.admittedByMaintainer = true;
                if (rawPr.isSelfFoundBug === true) existing.isSelfFoundBug = true;
                existing.linkedIssueNumbers = [...new Set([...existing.linkedIssueNumbers, ...linked])]
            }
        };

        if (!isOpenList || Number.isFinite(createdMs)) mergeInto(prByKey);
        const countsAsOpen = (isOpenList && (stateUpper === '' || stateUpper === 'OPEN')) ||
            (!isOpenList && stateUpper === 'OPEN') || (isTrigger && (stateUpper === '' || stateUpper === 'OPEN'));
        if (countsAsOpen && key !== excludedKey) mergeInto(openPrByKey);
        return true
    };

    for (const rawPr of recentPrs) if (!recordPr(rawPr)) return failUnknown('malformed-pr-record');
    for (const rawPr of openPrs) if (!recordPr(rawPr, {isOpenList: true})) return failUnknown('malformed-pr-record');
    if (triggeringPr && !recordPr(triggeringPr, {isTrigger: true})) return failUnknown('malformed-pr-record');

    let triggeringTicketKey = null, triggeringExemptReason = null, requiresMaintainerAdmission = false;

    if (mode === 'pr') {
        if (!triggeringPr || !triggerKey) return failUnknown('missing-triggering-pr');
        const trigRec = prByKey.get(triggerKey);
        if (!trigRec || !Number.isFinite(trigRec.createdMs) || trigRec.createdMs === -Infinity) return failUnknown('malformed-pr-record');
        if (Number.isFinite(effPolicySinceMs) && trigRec.createdMs < effPolicySinceMs) triggeringExemptReason = 'before-policy-since';
        else if (trigRec.admission === 'admitted') triggeringExemptReason = 'already-admitted';
        else if (trigRec.createdMs <= windowStartMs) triggeringExemptReason = 'outside-rolling-window';
        else if (trigRec.linkedIssueNumbers.length > 0 && trigRec.linkedIssueNumbers.every(num => manualSet.has(issueKey(trigRec.repo, num)))) triggeringExemptReason = 'manual-maintainer-assignment';
        else if (trigRec.linkedIssueNumbers.length > 0 && trigRec.linkedIssueNumbers.some(num => preCutClaimSet.has(issueKey(trigRec.repo, num)))) triggeringExemptReason = 'pre-cut-claim-preserved';
        else if (trigRec.isSelfFoundBug && !trigRec.admittedByMaintainer) {
            triggeringExemptReason      = 'self-found-bug-needs-maintainer-admission';
            requiresMaintainerAdmission = true
        }
    }

    const shouldSkipOtherPr = (pr, key) => (mode !== 'pr' || key !== triggerKey) &&
        (pr.admission === 'held' || (pr.isSelfFoundBug && !pr.admittedByMaintainer));

    // Rolling 24h org-wide flow entries: pair each PR with any accepted claim BEFORE applying the 24h cutoff
    // so a PR opened within 24h for a claim accepted >24h ago never moves the claim's daily clock forward.
    for (const pr of [...prByKey.values()].sort((a, b) => a.createdMs - b.createdMs || a.number - b.number)) {
        const prIdentity = prKey(pr.repo, pr.number);
        if (shouldSkipOtherPr(pr, prIdentity)) continue;
        if (pr.linkedIssueNumbers.length > 0 && pr.linkedIssueNumbers.every(num => manualSet.has(issueKey(pr.repo, num)))) continue;

        const pairedClaimIssueNum = pr.linkedIssueNumbers.find(num => {
            const claimEntry = allAcceptedClaims.get(issueKey(pr.repo, num));
            return claimEntry && (!claimEntry.convertedByPr || claimEntry.convertedByPr === prIdentity)
        });
        if (pairedClaimIssueNum !== undefined) {
            const key = issueKey(pr.repo, pairedClaimIssueNum);
            allAcceptedClaims.get(key).convertedByPr = prIdentity;
            if (tickets.has(key)) tickets.get(key).convertedByPr = prIdentity;
            if (mode === 'pr' && prIdentity === triggerKey) triggeringTicketKey = key;
            continue
        }

        // A held PR can enter days after it opened. A paired claim above keeps its original clock.
        const effectiveMs = (pr.admission === 'admitted' || (pr.isSelfFoundBug && pr.admittedByMaintainer)) &&
                            Number.isFinite(pr.admittedMs) ? pr.admittedMs : pr.createdMs;
        if (effectiveMs <= windowStartMs || effectiveMs > atMs) continue;

        const matchedIssueNum = pr.linkedIssueNumbers.find(num => {
            const existing = tickets.get(issueKey(pr.repo, num));
            return existing && (!existing.convertedByPr || existing.convertedByPr === prIdentity)
        });
        const key = matchedIssueNum !== undefined ? issueKey(pr.repo, matchedIssueNum) : prIdentity;
        if (mode === 'pr' && prIdentity === triggerKey) triggeringTicketKey = key;
        if (matchedIssueNum !== undefined) tickets.get(key).convertedByPr = prIdentity;
        else if (!tickets.has(key)) addTicket({key, repo: pr.repo, source: pr.isSelfFoundBug ? 'self-bug' : 'pr', timestampMs: effectiveMs, untimed: false})
    }

    // Org-wide open-ticket stock entries (1-to-1 conversion)
    for (const pr of [...openPrByKey.values()].sort((a, b) => a.createdMs - b.createdMs || a.number - b.number)) {
        const prIdentity = prKey(pr.repo, pr.number);
        if (shouldSkipOtherPr(pr, prIdentity) || pr.createdMs > atMs) continue;
        if (pr.linkedIssueNumbers.length > 0 && pr.linkedIssueNumbers.every(num => manualSet.has(issueKey(pr.repo, num)))) continue;

        const matchedIssueNum = pr.linkedIssueNumbers.find(num => {
            const existing = outstandingMap.get(issueKey(pr.repo, num));
            return existing && (!existing.convertedByPr || existing.convertedByPr === prIdentity)
        });
        if (matchedIssueNum !== undefined) outstandingMap.get(issueKey(pr.repo, matchedIssueNum)).convertedByPr = prIdentity;
        else if (!outstandingMap.has(prIdentity)) outstandingMap.set(prIdentity, {key: prIdentity, repoLower: lower(pr.repo), source: pr.isSelfFoundBug ? 'self-bug' : 'open-pr'})
    }

    const
        orgEntries       = [...tickets.values()],
        outstandingCount = outstandingMap.size,
        orgAtCap         = !effRegular && orgEntries.length >= effMaxTicketsPerDay,
        orgExceedsCap    = !effRegular && orgEntries.length > effMaxTicketsPerDay,
        stockAtCap       = !effRegular && outstandingCount >= effMaxOpenTickets,
        atCeiling        = orgAtCap || stockAtCap,
        orgNextMs        = orgAtCap ? computeNextEligibleMs(orgEntries, effMaxTicketsPerDay, windowMs) : -Infinity,
        combinedNextMs   = stockAtCap ? null : orgAtCap ? orgNextMs : -Infinity,
        // A held PR returning against its own live claim converts that reservation. A bare assignment
        // or a claim already paired to another PR cannot lend a second place, and an excess daily count never passes.
        original         = alreadyAssignedToTarget && isPositiveInt(targetIssueNumber)
            ? allAcceptedClaims.get(issueKey(repoSlug, targetIssueNumber)) : null,
        claimAllowed     = !atCeiling || Boolean(original && !original.convertedByPr && !stockAtCap && !orgExceedsCap),
        base             = {
            atCeiling, claimAllowed, isRegular: effRegular, nextEligibleAt: toIsoOrNull(combinedNextMs),
            orgAtCap, orgCount: orgEntries.length, orgNextEligibleAt: toIsoOrNull(orgNextMs), outstandingCount,
            policyEffective: true, quietRefusals: true, regularEntry: effRegularEntry,
            requiresMaintainerAdmission, stockAtCap
        };

    if (mode === 'claim') {
        const {reason, scope} = effRegular ? {reason: 'regular-exempt', scope: null} : classifyCapHit({day: orgAtCap, stock: stockAtCap});
        return makeResult({...base, allowed: claimAllowed, exempt: effRegular, reason, scope})
    }

    if (triggeringExemptReason || effRegular) {
        return makeResult({...base, allowed: true, exempt: true, reason: triggeringExemptReason || 'regular-exempt'})
    }

    const
        orgOver          = orgEntries.length > effMaxTicketsPerDay,
        stockOver        = outstandingCount > effMaxOpenTickets,
        overLimit        = orgOver || stockOver,
        reviewEligibleMs = (overLimit && !stockOver)
            ? computeNextEligibleMs(orgEntries.filter(entry => entry.key !== triggeringTicketKey), effMaxTicketsPerDay, windowMs)
            : null,
        {reason, scope}  = classifyCapHit({day: orgOver, stock: stockOver});

    return makeResult({
        ...base, allowed: !overLimit, overLimit, reason,
        reviewEligibleAt: (overLimit && !stockOver) ? toIsoOrNull(reviewEligibleMs) : null,
        scope, stockOver
    })
}

/** @summary Paginates a GitHub Search query completely with strict `incomplete_results === false` verification. */
async function paginateSearchStrict({github, maxPages = MAX_SEARCH_PAGES, perPage = 100, q}) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
        const {data} = await github.rest.search.issuesAndPullRequests(page === 1 ? {per_page: perPage, q} : {page, per_page: perPage, q});
        if (!data || typeof data !== 'object' || data.incomplete_results !== false ||
            !Array.isArray(data.items) || !Number.isSafeInteger(data.total_count) || data.total_count < 0) {
            return {complete: false, items: [], reason: 'incomplete-search-results'}
        }
        items.push(...data.items);
        if (items.length >= data.total_count) return {complete: true, items};
        if (data.items.length === 0 || page >= maxPages) return {complete: false, items, reason: 'search-pagination-truncated'}
    }
    return {complete: false, items, reason: 'search-pagination-truncated'}
}

/** @summary Reads PRs authored by `login` in one repo via REST, falling back to `pulls.list` on HTTP 410. */
async function listRepoPrs({github, login, owner, repo, sinceIso = null, state = 'all', windowStartMs = -Infinity}) {
    const
        repoFull   = `${owner}/${repo}`,
        loginLower = lower(login),
        found      = [],
        pushEntry  = item => {
            const createdMs = parseStrictIsoMs(item.created_at),
                  updatedMs = parseStrictIsoMs(item.updated_at);
            if (!Number.isFinite(createdMs)) return;
            if (Number.isFinite(windowStartMs) && createdMs <= windowStartMs && (!Number.isFinite(updatedMs) || updatedMs <= windowStartMs)) return;
            found.push({
                body: typeof item.body === 'string' ? item.body : '', createdAt: item.created_at,
                id  : item.id, isDraft: Boolean(item.draft), number: item.number, repository: repoFull, state: item.state
            })
        };
    try {
        const items = await github.paginate(github.rest.issues.listForRepo, {
            creator: login, owner, per_page: 100, repo, state, ...(sinceIso ? {since: sinceIso} : {})
        });
        if (!Array.isArray(items)) throw new Error(`malformed issues.listForRepo response for ${repoFull}`);
        for (const item of items) if (item?.pull_request) pushEntry(item);
        return found
    } catch (error) {
        if (Number(error?.status ?? error?.response?.status) === 410 && github.rest.pulls?.list) {
            const prs = await github.paginate(github.rest.pulls.list, {direction: 'desc', owner, per_page: 100, repo, sort: 'created', state});
            for (const pr of Array.isArray(prs) ? prs : []) if (lower(pr?.user?.login) === loginLower) pushEntry(pr);
            return found
        }
        throw error
    }
}

/** @summary Builds a batched GraphQL query inspecting claimed/commented issues for bot markers, refusals, and linked PRs. */
export function buildThroughputIssuesQuery(numbers) {
    const selections = numbers.map((num, idx) => {
        if (!isPositiveInt(num)) throw new TypeError(`Invalid issue number: ${num}`);
        return `i${idx}: issue(number: ${num}) { number state authorAssociation author { __typename login ... on User { databaseId } } ` +
            'labels(first: 20) { pageInfo { hasNextPage } nodes { name } } ' +
            'assignees(first: 10) { pageInfo { hasNextPage } nodes { login } } ' +
            'closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { pageInfo { hasNextPage } nodes { number state merged createdAt author { login } repository { nameWithOwner } } } ' +
            'comments(last: 50) { pageInfo { hasPreviousPage } nodes { databaseId body createdAt author { __typename login } } } ' +
            'timelineItems(last: 30, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT]) { pageInfo { hasPreviousPage } nodes { __typename ... on AssignedEvent { createdAt actor { __typename login } assignee { ... on User { login } } } ... on UnassignedEvent { createdAt assignee { ... on User { login } } } } } }'
    });
    return `query ContributorThroughputIssues($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { ${selections.join(' ')} } }`
}

/** @summary Builds a batched GraphQL query reading closing-issue ownership, `pr-admission` markers, and maintainer review state on recent/open PRs. */
export function buildThroughputPrsQuery(numbers) {
    const selections = numbers.map((num, idx) => {
        if (!isPositiveInt(num)) throw new TypeError(`Invalid PR number: ${num}`);
        return `p${idx}: pullRequest(number: ${num}) { number author { __typename login ... on User { databaseId } } ` +
            'closingIssuesReferences(first: 10) { pageInfo { hasNextPage } nodes { number authorAssociation author { __typename login ... on User { databaseId } } labels(first: 20) { pageInfo { hasNextPage } nodes { name } } } } ' +
            'comments(last: 30) { pageInfo { hasPreviousPage } nodes { databaseId body createdAt author { __typename login } } } ' +
            'reviews(last: 20) { pageInfo { hasPreviousPage } nodes { submittedAt authorAssociation author { __typename login } } } }'
    });
    return `query ContributorThroughputPrs($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { ${selections.join(' ')} } }`
}

/** @summary Normalizes a GraphQL actor into REST `{login, type}` form (`github-actions` -> `github-actions[bot]`). */
function normalizeGraphqlActor(actor) {
    if (!actor || typeof actor !== 'object' || typeof actor.login !== 'string') return null;
    const isBot = actor.__typename === 'Bot';
    const login = isBot && !actor.login.endsWith('[bot]') ? `${actor.login}[bot]` : actor.login;
    return {login, type: isBot ? 'Bot' : (actor.__typename || 'User')}
}

/**
 * @summary Read-only Octokit collector loading `neomjs/pages` contributor policy state and resolving an external
 * contributor's rolling 24h org-wide PRs, open org-wide PRs, bot-marker claims, unfulfilled reservations, manual
 * assignments, and distinct-ticket 24h refusal count, then evaluating via {@link evaluateContributorThroughput}.
 * @param {Object} options
 * @returns {Promise<Object>}
 */
export async function resolveContributorThroughput({
    actorId = null, alreadyAssignedToTarget = false, at = new Date().toISOString(), concurrency = 5,
    currentRepoAssigned = null, excludeOpenPr = null, github, includeClaimActivity = true, loadPolicy = true,
    login, logger = null, mergedPrCount = undefined, mode = 'claim', owner, policyOwner = 'neomjs',
    policyRef = 'main', policyRepo = 'pages', policyState = null, repo, targetIssueLabel = null,
    targetIssueNumber = null, triggeringPr = null
} = {}) {
    const
        repository   = `${owner}/${repo}`,
        repoLower    = lower(repository),
        loginLower   = lower(login),
        atMs         = parseStrictIsoMs(at),
        loadedPolicy = policyState || (loadPolicy
            ? await loadContributorPolicyState({github, logger, owner: policyOwner, ref: policyRef, repo: policyRepo})
            : null);

    const fail = (reason, refusals = 0) => evaluateContributorThroughput({
        actorId, alreadyAssignedToTarget, at, complete: false, excludeOpenPr, mergedPrCount, mode,
        policyState: loadedPolicy, refusalsIn24h: refusals, repository, targetIssueLabel, targetIssueNumber,
        triggeringPr, unknownReason: reason
    });

    if (!Number.isFinite(atMs) || !loginLower || !REPO_PATTERN.test(repository)) return fail('invalid-throughput-inputs');

    if (loadedPolicy) {
        const standing = resolveActorPolicyStanding({actorId, at: atMs, policyState: loadedPolicy});
        if (!standing.complete || standing.isPaused || !standing.effective) {
            return evaluateContributorThroughput({
                actorId, alreadyAssignedToTarget, at, complete: true, excludeOpenPr, mergedPrCount, mode,
                policyState: loadedPolicy, repository, targetIssueLabel, targetIssueNumber, triggeringPr
            })
        }
    }

    const
        policy        = loadedPolicy?.policy || null,
        offeredLabels = policy?.offeredLabels || CURATED_LABELS,
        maxRefusals   = policy?.maxRefusalsPerDay ?? MAX_REFUSALS_PER_DAY,
        windowStartMs = atMs - THROUGHPUT_WINDOW_MS,
        sinceIso      = searchStamp(windowStartMs),
        recentPrs     = [],
        openPrs       = [],
        issueMap      = new Map();

    const addIssueCoord = (issueRepo, number) => {
        if (!issueRepo || !isPositiveInt(number)) return;
        const rLower = lower(issueRepo);
        if (!issueMap.has(rLower)) issueMap.set(rLower, {numbers: new Set(), repository: issueRepo});
        issueMap.get(rLower).numbers.add(number)
    };

    let   cachedPublicRepos = null;
    const getPublicRepos    = async () => {
        if (cachedPublicRepos) return cachedPublicRepos;
        const repos = await github.paginate(github.rest.repos.listForOrg, {org: owner, per_page: 100, type: 'public'});
        if (!Array.isArray(repos)) throw new Error(`could not list public repositories for ${owner}`);
        return (cachedPublicRepos = repos.filter(entry => entry && entry.private !== true && typeof entry.name === 'string' && entry.name))
    };

    const runWithConcurrency = async (items, fn) => {
        let   idx     = 0;
        const workers = Math.max(1, Math.min(Number(concurrency) || 5, items.length));
        await Promise.all(Array.from({length: workers}, async () => { while (idx < items.length) await fn(items[idx++]) }))
    };

    const collectSearchPrs = async ({fallbackReason, q, searchReason, state = 'all', target, useWindow = false}) => {
        try {
            const res = await paginateSearchStrict({github, q});
            if (!res.complete) return res.reason;
            for (const item of res.items) {
                const itemRepo = normalizeRepo(item?.repository_url || item?.repository);
                if (!itemRepo || !isPositiveInt(item?.number)) return 'malformed-pr-record';
                target.push({
                    body: typeof item.body === 'string' ? item.body : '', createdAt: item.created_at,
                    id  : item.id, isDraft: Boolean(item.draft), number: item.number, repository: itemRepo, state: item.state
                })
            }
            return null
        } catch (error) {
            if (!isUnsearchableUserError(error)) {
                logger?.warning?.(`Could not read org PR history (${q}) for ${login}: ${error.message}`);
                return searchReason
            }
            try {
                await runWithConcurrency(await getPublicRepos(), async entry => {
                    target.push(...await listRepoPrs({
                        github, login, owner, repo: entry.name, sinceIso: useWindow ? sinceIso : null,
                        state, windowStartMs: useWindow ? windowStartMs : -Infinity
                    }))
                });
                return null
            } catch (fallbackError) {
                logger?.warning?.(`Could not scan public org repos for PR history (${login}): ${fallbackError.message}`);
                return fallbackReason
            }
        }
    };

    const recentSearchErr = await collectSearchPrs({
        fallbackReason: 'org-pr-fallback-failed', q: `org:${owner} is:public is:pr author:${login} updated:>=${sinceIso}`,
        searchReason  : 'org-pr-search-failed', state: 'all', target: recentPrs, useWindow: true
    });
    if (recentSearchErr) return fail(recentSearchErr);

    const openSearchErr = await collectSearchPrs({
        fallbackReason: 'org-open-pr-fallback-failed', q: `org:${owner} is:public is:pr is:open author:${login}`,
        searchReason  : 'org-open-pr-search-failed', state: 'open', target: openPrs, useWindow: false
    });
    if (openSearchErr) return fail(openSearchErr);

    if (typeof github.paginate === 'function' && github.rest?.issues?.listForRepo) {
        try {
            const [localRecent, localOpen] = await Promise.all([
                listRepoPrs({github, login, owner, repo, sinceIso, state: 'all', windowStartMs}),
                listRepoPrs({github, login, owner, repo, state: 'open'})
            ]);
            recentPrs.push(...localRecent);
            openPrs.push(...localOpen)
        } catch (error) {
            logger?.warning?.(`Could not read current-repo PR history for ${login}: ${error.message}`);
            return fail('local-pr-read-failed')
        }
    }

    const allPrCoords = new Map(), prByRepoNum = new Map();
    for (const pr of [...recentPrs, ...openPrs]) {
        const key = prKey(pr.repository, pr.number);
        if (!prByRepoNum.has(key)) prByRepoNum.set(key, []);
        prByRepoNum.get(key).push(pr);
        const rLower = lower(pr.repository);
        if (!allPrCoords.has(rLower)) allPrCoords.set(rLower, {numbers: new Set(), repository: pr.repository});
        allPrCoords.get(rLower).numbers.add(pr.number)
    }

    const isSameGraphqlAuthor = (issueAuthor, prAuthorId, prAuthorLogin) => {
        if (!issueAuthor || issueAuthor.__typename === 'Bot') return false;
        if (isPositiveInt(prAuthorId) && isPositiveInt(issueAuthor.databaseId)) return issueAuthor.databaseId === prAuthorId;
        return Boolean(prAuthorLogin && lower(issueAuthor.login) === lower(prAuthorLogin))
    };

    if (allPrCoords.size > 0) {
        if (typeof github.graphql !== 'function') return fail('graphql-pr-read-failed');
        for (const {numbers: numSet, repository: entryRepo} of allPrCoords.values()) {
            const [entryOwner, entryName] = entryRepo.split('/'), numbers = [...numSet].sort((a, b) => b - a);
            for (let offset = 0; offset < numbers.length; offset += GRAPHQL_BATCH) {
                const batch = numbers.slice(offset, offset + GRAPHQL_BATCH);
                let   res;
                try { res = await github.graphql(buildThroughputPrsQuery(batch), {owner: entryOwner, repo: entryName}) }
                catch (error) { logger?.warning?.(`Could not inspect PR admission history for ${entryRepo}: ${error.message}`); return fail('graphql-pr-read-failed') }

                const repoNode = res?.repository;
                if (!repoNode || typeof repoNode !== 'object') return fail('graphql-pr-read-incomplete');

                for (let idx = 0; idx < batch.length; idx++) {
                    const node = repoNode[`p${idx}`];
                    if (!node || typeof node !== 'object' || node.number !== batch[idx]) return fail('graphql-pr-read-incomplete');
                    if (node.closingIssuesReferences?.pageInfo?.hasNextPage === true) return fail('graphql-pr-history-truncated');

                    const closingNodes = (node.closingIssuesReferences?.nodes || []).filter(Boolean);
                    if (closingNodes.some(iss => iss.labels?.pageInfo?.hasNextPage === true)) return fail('graphql-pr-history-truncated');

                    const
                        commentsTruncated = node.comments?.pageInfo?.hasPreviousPage !== false,
                        reviewsTruncated  = node.reviews?.pageInfo?.hasPreviousPage !== false,
                        comments          = sortByCreation((node.comments?.nodes || []).filter(Boolean).map(c => ({body: c.body, created_at: c.createdAt, id: c.databaseId, user: normalizeGraphqlActor(c.author)}))),
                        prActorId         = isPositiveInt(node.author?.databaseId) ? node.author.databaseId : actorId,
                        prAuthorLogin     = node.author?.login || login,
                        parsed            = parsePrAdmission(comments, {actorId: prActorId, pr: node.number, repo: entryRepo});

                    if (commentsTruncated && !parsed) return fail('graphql-pr-history-truncated');
                    if (reviewsTruncated && !parsed) return fail('graphql-pr-history-truncated');

                    const
                        teamReviews = (node.reviews?.nodes || [])
                            .filter(r => r && TEAM_ASSOCIATIONS.includes(r.authorAssociation) && r.author?.__typename !== 'Bot' && Number.isFinite(parseStrictIsoMs(r.submittedAt)))
                            .sort((a, b) => parseStrictIsoMs(a.submittedAt) - parseStrictIsoMs(b.submittedAt)),
                        earliestReview = teamReviews[0] || null,
                        selfFoundFromRefs = closingNodes.length > 0 && closingNodes.every(iss =>
                            !curatedLabel({labels: (iss.labels?.nodes || []).map(l => ({name: l?.name}))}, offeredLabels) &&
                            !TEAM_ASSOCIATIONS.includes(iss.authorAssociation) &&
                            isSameGraphqlAuthor(iss.author, prActorId, prAuthorLogin)
                        );

                    for (const iss of closingNodes) if (isPositiveInt(iss.number)) addIssueCoord(entryRepo, iss.number);

                    for (const existingPr of prByRepoNum.get(prKey(entryRepo, node.number)) || []) {
                        if (closingNodes.length > 0) {
                            existingPr.linkedIssueNumbers = [...new Set([...(existingPr.linkedIssueNumbers || []), ...closingNodes.map(i => i.number).filter(isPositiveInt)])];
                            existingPr._checkedClosingRefs = true;
                            if (selfFoundFromRefs) existingPr.isSelfFoundBug = true
                        }
                        if (parsed) {
                            existingPr.admission = parsed.outcome;
                            if (parsed.outcome === 'admitted') {
                                existingPr.admittedByMaintainer = true;
                                const admittedComment = comments.find(c => c.id === parsed.commentId);
                                if (admittedComment?.created_at) existingPr.admittedAt = admittedComment.created_at
                            }
                        } else if (earliestReview) {
                            existingPr.admittedByMaintainer = true;
                            existingPr.admittedAt           = earliestReview.submittedAt
                        }
                    }
                }
            }
        }
    }

    const recentClaims = [], unfulfilledReservations = [], manualAssignedIssues = [], refusedTicketKeys = new Set(), issueOwnershipByKey = new Map();

    const collectSearchIssues = async ({fallbackErr, listParams, malformedErr, q, searchErr}) => {
        try {
            const res = await paginateSearchStrict({github, q});
            if (!res.complete) return res.reason;
            for (const item of res.items) {
                const itemRepo = normalizeRepo(item?.repository_url || item?.repository);
                if (!itemRepo || !isPositiveInt(item?.number)) return malformedErr;
                addIssueCoord(itemRepo, item.number)
            }
            return null
        } catch (error) {
            if (!isUnsearchableUserError(error)) { logger?.warning?.(`Could not read issues (${q}) for ${login}: ${error.message}`); return searchErr }
            try {
                await runWithConcurrency(await getPublicRepos(), async entry => {
                    try {
                        const rows = await github.paginate(github.rest.issues.listForRepo, {...listParams, owner, per_page: 100, repo: entry.name});
                        for (const item of Array.isArray(rows) ? rows : []) if (!item?.pull_request && isPositiveInt(item?.number)) addIssueCoord(`${owner}/${entry.name}`, item.number)
                    } catch (repoErr) { if (Number(repoErr?.status ?? repoErr?.response?.status) !== 410) throw repoErr }
                });
                return null
            } catch (fallbackError) {
                logger?.warning?.(`Could not scan org issues (${login}): ${fallbackError.message}`);
                return fallbackErr
            }
        }
    };

    if (includeClaimActivity) {
        if (Array.isArray(currentRepoAssigned)) {
            for (const item of currentRepoAssigned) if (item && !item.pull_request && isPositiveInt(item.number)) addIssueCoord(repository, item.number)
        }
        if (triggeringPr) {
            const trigTargets = Array.isArray(triggeringPr.linkedIssueNumbers) ? triggeringPr.linkedIssueNumbers : closeTargets(triggeringPr.body || '', repository);
            for (const num of trigTargets) addIssueCoord(repository, num)
        }
        for (const pr of [...recentPrs, ...openPrs]) {
            const prTargets = Array.isArray(pr.linkedIssueNumbers) && pr.linkedIssueNumbers.length > 0
                ? pr.linkedIssueNumbers : closeTargets(pr.body || '', pr.repository);
            for (const num of prTargets) addIssueCoord(pr.repository, num)
        }

        const assignedErr = await collectSearchIssues({
            fallbackErr : 'org-assigned-fallback-failed', listParams: {assignee: login, state: 'open'},
            malformedErr: 'malformed-assigned-issue', q: `org:${owner} is:public is:issue is:open assignee:${login}`,
            searchErr   : 'org-assigned-search-failed'
        });
        if (assignedErr) return fail(assignedErr);

        const commentedErr = await collectSearchIssues({
            fallbackErr : 'org-commented-fallback-failed', listParams: {mentioned: login, since: sinceIso, state: 'all'},
            malformedErr: 'malformed-commented-issue', q: `org:${owner} is:public is:issue commenter:${login} updated:>=${sinceIso}`,
            searchErr   : 'org-commented-search-failed'
        });
        if (commentedErr) return fail(commentedErr);

        if (issueMap.size > 0) {
            if (typeof github.graphql !== 'function') return fail('graphql-unavailable');
            const orderedRepos = [...issueMap.values()].sort((a, b) =>
                lower(a.repository) === repoLower ? -1 : lower(b.repository) === repoLower ? 1 : a.repository.localeCompare(b.repository)
            );

            let earlyStop = false;
            for (const {numbers: numSet, repository: entryRepo} of orderedRepos) {
                if (earlyStop) break;
                const [entryOwner, entryName] = entryRepo.split('/'), entryRepoLower = lower(entryRepo), numbers = [...numSet].sort((a, b) => b - a);

                for (let offset = 0; offset < numbers.length; offset += GRAPHQL_BATCH) {
                    const batch = numbers.slice(offset, offset + GRAPHQL_BATCH);
                    let res;
                    try { res = await github.graphql(buildThroughputIssuesQuery(batch), {owner: entryOwner, repo: entryName}) }
                    catch (error) { logger?.warning?.(`Could not inspect throughput issue history for ${entryRepo}: ${error.message}`); return fail('graphql-issue-read-failed', refusedTicketKeys.size) }

                    const repoNode = res?.repository;
                    if (!repoNode || typeof repoNode !== 'object') return fail('graphql-issue-read-incomplete', refusedTicketKeys.size);

                    for (let idx = 0; idx < batch.length; idx++) {
                        const node = repoNode[`i${idx}`];
                        if (!node || typeof node !== 'object' || node.number !== batch[idx]) return fail('graphql-issue-read-incomplete', refusedTicketKeys.size);
                        if (node.labels?.pageInfo?.hasNextPage === true || node.assignees?.pageInfo?.hasNextPage === true ||
                            node.closedByPullRequestsReferences?.pageInfo?.hasNextPage === true ||
                            node.comments?.pageInfo?.hasPreviousPage === true || node.timelineItems?.pageInfo?.hasPreviousPage === true) {
                            return fail('graphql-issue-history-truncated', refusedTicketKeys.size)
                        }

                        const
                            labels    = (node.labels?.nodes || []).map(l => ({name: l?.name})),
                            isCurated = Boolean(curatedLabel({labels}, offeredLabels)),
                            isOpen    = String(node.state || '').toUpperCase() === 'OPEN',
                            assigned  = (node.assignees?.nodes || []).some(a => lower(a?.login) === loginLower),
                            comments  = sortByCreation((node.comments?.nodes || []).filter(Boolean).map(c => ({body: c.body, created_at: c.createdAt, id: c.databaseId, user: normalizeGraphqlActor(c.author)}))),
                            timeline  = sortByCreation((node.timelineItems?.nodes || []).filter(Boolean).map(ev => ({actor: normalizeGraphqlActor(ev.actor), assignee: ev.assignee, created_at: ev.createdAt, event: ev.__typename === 'AssignedEvent' ? 'assigned' : 'unassigned'})));

                        if (node.author) {
                            issueOwnershipByKey.set(issueKey(entryRepo, node.number), {
                                isCurated,
                                isOwnUncurated: !isCurated && !TEAM_ASSOCIATIONS.includes(node.authorAssociation) && isSameGraphqlAuthor(node.author, actorId, login)
                            })
                        }

                        for (const c of comments) {
                            const cMs = parseStrictIsoMs(c.created_at);
                            if (Number.isFinite(cMs) && cMs > windowStartMs && cMs <= atMs && isRefusalBotComment(c, loginLower)) {
                                refusedTicketKeys.add(issueKey(entryRepo, node.number));
                                break
                            }
                        }

                        const linkedNodes    = (node.closedByPullRequestsReferences?.nodes || []).filter(Boolean);
                        let   hasFulfilledPr = false, hasOpenedPr = false;
                        for (const linkedPr of linkedNodes) {
                            const linkedRepo = normalizeRepo(linkedPr.repository);
                            if (!linkedRepo || lower(linkedRepo) !== entryRepoLower || lower(linkedPr.author?.login) !== loginLower) continue;
                            hasOpenedPr = true;
                            const st = String(linkedPr.state || '').toUpperCase();
                            if (st === 'OPEN' || st === 'MERGED' || linkedPr.merged === true) hasFulfilledPr = true;
                            for (const existingPr of prByRepoNum.get(prKey(linkedRepo, linkedPr.number)) || []) {
                                existingPr.linkedIssueNumbers = [...new Set([...(existingPr.linkedIssueNumbers || []), node.number])]
                            }
                        }
                        if (!hasOpenedPr) {
                            hasOpenedPr = [...recentPrs, ...openPrs].some(pr =>
                                lower(pr.repository) === entryRepoLower &&
                                (pr.linkedIssueNumbers || closeTargets(pr.body || '', entryRepo)).includes(node.number)
                            )
                        }

                        // Marker-only claim detection: NEVER count GitHub `assigned` events as bot claims.
                        const
                            claimRecs    = claimRecords(comments).filter(r => r.kind === 'claim' && lower(r.login) === loginLower),
                            botAccepts   = comments.filter(c => isClaimReply(c, loginLower) && !refusedClaim(c, loginLower)),
                            assignEvents = timeline.filter(ev => ev.event === 'assigned' && lower(ev.assignee?.login) === loginLower),
                            latestAssign = assignEvents.at(-1) || null;

                        if (assigned && claimRecs.length === 0 && botAccepts.length === 0 && latestAssign?.actor?.type === 'User') {
                            manualAssignedIssues.push({issueNumber: node.number, repository: entryRepo});
                            continue
                        }

                        const
                            allMarkerTimes      = [...claimRecs.map(r => parseStrictIsoMs(r.effectiveAt)), ...botAccepts.map(c => parseStrictIsoMs(c.created_at))].filter(Number.isFinite),
                            acceptTimesInWindow = allMarkerTimes.filter(ms => ms > windowStartMs && ms <= atMs),
                            latestAcceptMs      = allMarkerTimes.length > 0 ? Math.max(...allMarkerTimes) : -Infinity,
                            withdrawalTimes     = comments
                                .filter(c => isWithdrawalReply(c, loginLower) || (lower(c.user?.login) === loginLower && isWithdrawal(c.body)))
                                .map(c => parseStrictIsoMs(c.created_at))
                                .filter(ms => Number.isFinite(ms) && ms <= atMs),
                            latestWithdrawMs    = withdrawalTimes.length > 0 ? Math.max(...withdrawalTimes) : -Infinity,
                            withdrawnClaim      = allMarkerTimes.length > 0 && !assigned && latestWithdrawMs >= latestAcceptMs && !assignEvents.some(ev => {
                                const evMs = parseStrictIsoMs(ev.created_at);
                                return Number.isFinite(evMs) && evMs > latestAcceptMs && evMs <= atMs
                            });

                        if (allMarkerTimes.length > 0) {
                            const activeAccepts = !withdrawnClaim && Number.isFinite(latestWithdrawMs)
                                ? allMarkerTimes.filter(ms => ms > latestWithdrawMs)
                                : allMarkerTimes;
                            const effectiveMs = Math.min(...(activeAccepts.length > 0 ? activeAccepts : allMarkerTimes));
                            recentClaims.push({effectiveAt: new Date(effectiveMs).toISOString(), hasOpenedPr, issueNumber: node.number, repository: entryRepo, withdrawn: withdrawnClaim});
                            if (isOpen && isCurated && assigned && !hasFulfilledPr) {
                                unfulfilledReservations.push({effectiveAt: new Date(effectiveMs).toISOString(), issueNumber: node.number, repository: entryRepo})
                            }
                        }
                    }

                    if (mode === 'claim' && refusedTicketKeys.size >= maxRefusals) {
                        const probe = evaluateContributorThroughput({
                            actorId, alreadyAssignedToTarget, at, complete: true, excludeOpenPr, manualAssignedIssues,
                            mergedPrCount, mode: 'claim', openPrs, policyState: loadedPolicy, recentClaims, recentPrs,
                            refusalsIn24h: refusedTicketKeys.size, repository, targetIssueLabel, targetIssueNumber, unfulfilledReservations
                        });
                        if (!probe.allowed) { earlyStop = true; break }
                    }
                }
            }
        }

        // Propagate self-found uncurated issue ownership onto any PR whose closingIssuesReferences was empty but body linked inspected issues.
        for (const prList of prByRepoNum.values()) {
            for (const pr of prList) {
                if (pr._checkedClosingRefs || pr.isSelfFoundBug) continue;
                const targets = Array.isArray(pr.linkedIssueNumbers) && pr.linkedIssueNumbers.length > 0
                    ? pr.linkedIssueNumbers : closeTargets(pr.body || '', pr.repository);
                if (targets.length > 0 && targets.every(num => issueOwnershipByKey.get(issueKey(pr.repository, num))?.isOwnUncurated === true)) {
                    pr.isSelfFoundBug = true
                }
            }
        }
    }

    return evaluateContributorThroughput({
        actorId, alreadyAssignedToTarget, at, complete: true, excludeOpenPr, manualAssignedIssues, mergedPrCount,
        mode, openPrs, policyState: loadedPolicy, recentClaims, recentPrs, refusalsIn24h: refusedTicketKeys.size,
        repository, targetIssueLabel, targetIssueNumber, triggeringPr, unfulfilledReservations
    })
}

export {
    DEFAULT_POLICY_SINCE, hasPrAdmissionOutcome, hasThroughputNotice, isActiveRegular, isPausedAccount,
    isPolicyEffective, isRefusalBotComment, loadContributorPolicyState, parsePrAdmission, prAdmissionMarker,
    renderClaimThroughputRefusal, renderGoodFirstIssueRefusal, renderMergeThroughputNote, renderPrThroughputNotice,
    resolveActorPolicyStanding
};
