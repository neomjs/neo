/**
 * @module buildScripts/util/contributorStanding
 * @summary Decides the one comment a pull request from outside the team gets when it merges: its author's standing,
 * up to two open curated issues to take next, and badge wording based on the folder the workflow finds on Pages.
 * `.github/workflows/merge-comment.yml` runs it at the merge.
 *
 * @description Standing is one count, derived when asked and never stored: the author's merged pull requests across
 * the public repositories of the `neomjs` organisation. The workflow counts the merges before the event (`merged:<`
 * its `merged_at`) and {@link decideMergeComment} adds the event itself, so the count never waits for search to index
 * the merge. "Outside" is `isOutsideHuman` of `claimResponse.mjs`; this module writes no second definition.
 *
 * The badge generator of `neomjs/pages` reads {@link RUNGS}, {@link standing}, {@link BADGES_SINCE},
 * {@link MERGE_PAGES_SINCE}, {@link badgeFolder}, {@link badgeLine}, {@link mergePageFolder}, {@link mergePageUrl},
 * {@link hasMergePage} and the outside test from here, so they are a contract across repositories:
 * a rung's slug is never renamed, removed or repurposed, and its badge art has a colour for each slug. A renamed rung
 * changes its `name`; a new rung adds an entry and its art. Each reader checks out exactly this file and
 * `claimResponse.mjs`, so this module imports nothing else.
 *
 * Canonical cold-ready contributor runway contract (consumed by `.github/workflows/claim-responder.yml`,
 * `.github/workflows/merge-comment.yml`, and Brain Fleet open-work reads):
 * {@link COLD_READY_CONTRACT_VERSION}, {@link COLD_READY_EVIDENCE_SHELF}, {@link COLD_READY_EXCLUDED_CONTEXT_LABELS},
 * {@link COLD_READY_MEANINGFUL_CANDIDATE_CHECKS}, {@link COLD_READY_RUNWAY_POLICY}, {@link detectProseBlockers},
 * {@link deduplicateCuratedIssues}, {@link normalizeGraphqlColdReadyIssue}, {@link evaluateColdReadyIssue},
 * {@link evaluateColdReadyRunway}, {@link evaluateRunwayObservation}, {@link buildColdReadyCandidatesQuery},
 * {@link buildColdReadyReferenceStatesQuery}, and {@link resolveColdReadyCandidates}. Claim-state authority remains
 * solely in `claimResponse.mjs`.
 *
 * Everything here is pure (except the explicit Octokit read helpers {@link resolveOrgMergedPrCount} and
 * {@link resolveColdReadyCandidates}), so the rules are unit-tested without GitHub.
 */

import {
    CLAIM_24H_SINCE, CURATED_LABELS, REPO_PATTERN, curatedLabel, earlierClaim, effectiveClaimTimestamp,
    evaluateClaimState, isClaim, isOutsideHuman, isPositiveInt, lower, parseStrictIsoMs, pickAlternatives
} from './claimResponse.mjs';

/**
 * The rungs of standing, lowest first. A contributor holds the highest rung whose `merges` their count reaches.
 * @member {Object[]} RUNGS
 */
export const RUNGS = Object.freeze([
    Object.freeze({slug: 'contributor', merges: 1,   name: 'Contributor'}),
    Object.freeze({slug: 'returning',   merges: 5,   name: 'Returning Contributor'}),
    Object.freeze({slug: 'bronze',      merges: 10,  name: 'Bronze Contributor'}),
    Object.freeze({slug: 'silver',      merges: 25,  name: 'Silver Contributor'}),
    Object.freeze({slug: 'gold',        merges: 50,  name: 'Gold Contributor'}),
    Object.freeze({slug: 'diamond',     merges: 100, name: 'Diamond Contributor'}),
    Object.freeze({slug: 'core',        merges: 250, name: 'Core Contributor'})
]);

/**
 * The time from which a merged pull request earns a badge, as an ISO timestamp. It is set before the organisation's
 * first pull request, opened on 2019-11-11, so every merge from outside the team earns one. null switches the badges
 * off: the generator writes no folder and no comment names a badge.
 * @member {String|null} BADGES_SINCE
 */
export const BADGES_SINCE = '2019-11-01T00:00:00Z';

/**
 * The time from which a merged pull request gets its own merge page under the account's badge folder, as an ISO
 * timestamp. Set to a future cutover strictly after this change merges so earlier merges are not backfilled. null
 * switches merge pages off: the generator writes no merge page and no merge comment hands one over.
 * @member {String|null} MERGE_PAGES_SINCE
 */
export const MERGE_PAGES_SINCE = '2026-12-14T00:00:00Z';

/**
 * The invitation a comment at a rung closes with, chosen by {@link invitation}.
 * @member {Object} INVITATIONS
 */
export const INVITATIONS = Object.freeze({
    engine: 'You can explore the [live examples](https://neomjs.com/examples) or build an app of your own. Run `npx neo-app@latest` in a separate folder. Your new workspace includes [coding-agent skills and Neural Link setup](https://github.com/neomjs/create-app#coding-agents) for inspecting the running app.',
    skills: "**Take it with you:** the working rules this repository's agents load are public and install into any repository: https://github.com/neomjs/neo-agent-skills"
});

/**
 * The portfolio offer every full-form comment makes after standing and the badge, whatever the repository or the paths:
 * a site of the contributor's own to show their work. It never names the badge, so a comment without one stays free of
 * badge words.
 * @member {String} PORTFOLIO_INVITATION
 */
export const PORTFOLIO_INVITATION = '**Show your work, if you like:** `npx neo-app@latest --template portfolio` starts a portfolio site of your own that publishes on GitHub Pages. [The tutorial](https://neomjs.com/learn/tutorials/Portfolio) walks through it.';

/**
 * Stable contract version for the canonical cold-ready contributor runway projection consumed by Engine workflows
 * (`claim-responder.yml`, `merge-comment.yml`) and Brain Fleet open-work reads.
 * @member {Number} COLD_READY_CONTRACT_VERSION
 */
export const COLD_READY_CONTRACT_VERSION = 1;

/**
 * Single public non-claimable evidence capture shelf for verified Engine defects observed while intake is red.
 * @member {Object} COLD_READY_EVIDENCE_SHELF
 */
export const COLD_READY_EVIDENCE_SHELF = Object.freeze({number: 24968, repository: 'neomjs/neo', url: 'https://github.com/neomjs/neo/issues/24968'});

/**
 * Labels indicating private, security-sensitive, or release-critical context that exclude an issue from the cold-ready
 * contributor runway.
 * @member {String[]} COLD_READY_EXCLUDED_CONTEXT_LABELS
 */
export const COLD_READY_EXCLUDED_CONTEXT_LABELS = Object.freeze(['private', 'confidential', 'security', 'release', 'release-blocker', 'release-critical']);

/**
 * Verification checks required when promoting a finding from the evidence shelf into the non-red contributor runway.
 * @member {String[]} COLD_READY_MEANINGFUL_CANDIDATE_CHECKS
 */
export const COLD_READY_MEANINGFUL_CANDIDATE_CHECKS = Object.freeze([
    'verified-repro-or-source-witness', 'no-open-blocker-or-wire-native-blocked-by',
    'both-curated-labels-on-promotion', 'explicit-domain-reviewer-contact', 'no-placeholder-or-mechanical-split'
]);

/**
 * Canonical thresholds governing the coupled contributor runway, repository stock backpressure, runner pressure hold,
 * and post-deployment invalid-start escalation falsifier.
 * @member {Object} COLD_READY_RUNWAY_POLICY
 */
export const COLD_READY_RUNWAY_POLICY = Object.freeze({
    evidenceShelf: COLD_READY_EVIDENCE_SHELF, invalidStartEscalationRatio: 0.2, lowWaterThreshold: 3,
    maxOpenIssues: 50, maxOpenPullRequests: 25, maxRunnerMedianMinutes: 30, targetMax: 5, targetMin: 3
});

/**
 * @typedef {Object} ColdReadyEvidenceShelf
 * @property {Number} number     Public evidence-capture issue number.
 * @property {String} repository Containing repository `owner/name`.
 * @property {String} url        Public GitHub issue URL.
 */

/**
 * @typedef {Object} ColdReadyProseBlocker
 * @property {Number}      number     Referenced issue or pull request number.
 * @property {String}      phrase     Matched textual dependency phrase from the issue body.
 * @property {String}      ref        Normalized reference (`#N` for same repository or `owner/repo#N` cross-repo).
 * @property {String|null} repository Normalized `owner/name` repository slug, or `null` when unavailable.
 */

/**
 * @typedef {Object} ColdReadyActiveClaim
 * @property {String}                                                      claimant    GitHub login of the active claimant.
 * @property {Number|String}                                               commentId   Claim comment identifier.
 * @property {String}                                                      effectiveAt Effective ISO-8601 claim timestamp (honoring edit history).
 * @property {'24h'|'3d-grandfathered'|'team'}                             policy      Claim policy governing the hold.
 * @property {String}                                                      reason      Claim state reason code from `claimResponse.mjs`.
 * @property {'active'|'extended'|'protected-pr'|'review-response-active'} status      Active claim status holding the issue.
 */

/**
 * @typedef {Object} ColdReadyIssueVerdict
 * @property {ColdReadyActiveClaim|null}   activeClaim              Active valid claim holding the issue, or `null`.
 * @property {Number}                      contractVersion          Contract schema version (`COLD_READY_CONTRACT_VERSION`).
 * @property {String[]}                    curatedLabels            Curated labels present on the issue.
 * @property {Boolean}                     hasBothCuratedLabels     True when the issue carries every curated label.
 * @property {Number|String|null}          id                       GitHub issue database or node identifier, or `null`.
 * @property {String[]}                    labels                   Normalized label names present on the issue.
 * @property {Boolean}                     needsNativeBlockerRepair True when unwired prose blocker(s) remain open or unverified.
 * @property {Number|null}                 number                   Issue number, or `null` for malformed input.
 * @property {Number[]}                    openBlockerNumbers       Open native `blockedBy` issue numbers.
 * @property {Number[]}                    openLinkedPrNumbers      Open upstream implementing PR numbers linked to the issue.
 * @property {ColdReadyProseBlocker[]}     proseBlockers            Textual blocker references detected in the issue body.
 * @property {Boolean}                     ready                    True iff `status === 'ready'` (all 6 clauses verified).
 * @property {String[]}                    reasons                  Exclusion reasons (`'excluded'`), unknown reasons (`'unknown'`), or `[]` (`'ready'`).
 * @property {String|null}                 repository               Normalized `owner/name` repository slug, or `null`.
 * @property {'ready'|'excluded'|'unknown'} status                  Three-valued Kleene verdict for the issue.
 * @property {String[]}                    unknownReasons           Missing, truncated, or malformed evidence reason codes for this issue.
 */

/**
 * @typedef {Object} ColdReadyProseBlockerRepair
 * @property {Number|null}             number        Candidate issue number needing native `blockedBy` wiring.
 * @property {ColdReadyProseBlocker[]} proseBlockers Detected textual blocker references on the issue.
 */

/**
 * @typedef {Object} ColdReadyDeduplicationSummary
 * @property {Number} distinctCount  Distinct issues after deduplicating overlapping label queries.
 * @property {Number} duplicateCount Duplicate entries collapsed across overlapping label queries.
 * @property {Number} rawCount       Total raw issue entries seen before deduplication.
 */

/**
 * @typedef {Object} ColdReadyStockGuard
 * @property {Number}                       headroomIssues            Remaining open-issue headroom below `maxOpenIssues` (`0` when `'red'` or `'unknown'`).
 * @property {Number}                       maxOpenIssues             Configured open-issue ceiling.
 * @property {Number}                       maxOpenPullRequests       Configured open-PR ceiling.
 * @property {Number|null}                  openIssues                Observed open issues count, or `null` when unknown.
 * @property {Number|null}                  openPullRequests          Observed open pull requests count, or `null` when unknown.
 * @property {Number|null}                  projectedOpenIssues       Projected open issues after planned additions, or `null` when unknown.
 * @property {Number|null}                  projectedOpenPullRequests Projected open PRs after planned additions, or `null` when unknown.
 * @property {String[]}                     redReasons                Ceiling or telemetry reason codes.
 * @property {'non-red'|'red'|'unknown'}    state                     Repository stock backpressure state.
 */

/**
 * @typedef {Object} ColdReadyRunnerGuard
 * @property {Number}                                      [jobMinutes]     Optional aggregate CI job minutes when supplied.
 * @property {Number}                                      maxMedianMinutes Configured CI median ceiling in minutes.
 * @property {Number|null}                                 medianMinutes    Observed CI median minutes, or `null` when not evaluated or unknown.
 * @property {String[]}                                    reasons          Runner pressure or telemetry reason codes.
 * @property {Number}                                      [sampleSize]     Optional CI run sample size when supplied.
 * @property {'not-evaluated'|'non-red'|'red'|'unknown'}   state            CI runner pressure guard state.
 * @property {Number}                                      [supersededRuns] Optional superseded CI run count when supplied.
 * @property {String}                                      [window]         Optional telemetry window descriptor when supplied.
 */

/**
 * @typedef {Object} ColdReadyRunwayAdvice
 * @property {'none'|'refill-from-evidence-shelf'|'drain'|'hold'}                        action                           Recommended runway action.
 * @property {Boolean|null}                                                              belowLowWater                    True when `readyCount < lowWaterThreshold`, `false` at/above, or `null` when unknown.
 * @property {Boolean}                                                                   capacityAllowsRefill             True only when runway is complete and stock/runner guards are non-red.
 * @property {ColdReadyEvidenceShelf|null}                                               captureShelfOnRed                Evidence shelf destination when stock is red, otherwise `null`.
 * @property {ColdReadyEvidenceShelf|null}                                               evidenceShelf                    Configured evidence shelf coordinate.
 * @property {Boolean}                                                                   evidenceShelfFirst               True when non-red low-water refill should promote from the evidence shelf first.
 * @property {Boolean}                                                                   isQuota                          Always `false` (healthy runway band, never a quota).
 * @property {Boolean|null}                                                              lowWater                         True on actionable non-red low-water, `false` otherwise, or `null` when unknown.
 * @property {Number}                                                                    lowWaterThreshold                Configured low-water threshold.
 * @property {String[]}                                                                  meaningfulCandidateChecks        Required verification checks before promoting a candidate.
 * @property {Boolean}                                                                   needsRefill                      True when non-red low-water calls for shelf-first refill.
 * @property {Boolean}                                                                   promoteOnlyThroughExplicitTriage Always `true`.
 * @property {String[]}                                                                  reasons                          Machine-readable explanation codes for `signal`.
 * @property {{max: Number, min: Number}}                                                recommendedRefillRange           Capped refill range respecting stock headroom.
 * @property {'healthy'|'low-water'|'drain-red'|'hold-runner-pressure'|'hold-unknown'}   signal                           Top-level runway posture signal.
 * @property {Number}                                                                    targetMax                        Upper end of the healthy runway band.
 * @property {Number}                                                                    targetMin                        Lower end of the healthy runway band.
 */

/**
 * @typedef {Object} ColdReadyRunwayResult
 * @property {Boolean}                       complete            True iff pagination, enrichment, and every candidate's clause evidence were complete.
 * @property {Number}                        contractVersion     Contract schema version (`COLD_READY_CONTRACT_VERSION`).
 * @property {ColdReadyDeduplicationSummary} deduplication       Raw vs deduplicated candidate counts across label queries.
 * @property {ColdReadyIssueVerdict[]}       excludedIssues      Candidates provably failing at least one of the 6 clauses, sorted by ascending issue number.
 * @property {Number}                        mutationsPerformed  Always `0` (strictly read-only).
 * @property {String}                        observedAt          ISO-8601 UTC evaluation timestamp.
 * @property {ColdReadyProseBlockerRepair[]} proseBlockerRepairs Candidates with open or unverified prose-only blockers needing native `blockedBy` wiring.
 * @property {Number|null}                   readyCount          Exact cold-ready count when `complete === true`, or `null` when `complete === false`.
 * @property {ColdReadyIssueVerdict[]}       readyIssues         Individually verified cold-ready issue verdicts, sorted by ascending issue number.
 * @property {Number[]}                      readyNumbers        Individually verified cold-ready issue numbers matching `readyIssues`.
 * @property {String|null}                   repository          Normalized `owner/name` repository slug, or `null`.
 * @property {ColdReadyRunnerGuard}          runner              CI runner pressure guard evaluation.
 * @property {ColdReadyRunwayAdvice}         runway              Actionable runway posture signal and shelf-first refill advice.
 * @property {'complete'|'unknown'}          state               Top-level read state (`'complete'` iff `complete === true`).
 * @property {ColdReadyStockGuard}           stock               Repository open-issue and open-PR backpressure evaluation.
 * @property {ColdReadyIssueVerdict[]}       unknownIssues       Candidates with missing, truncated, or malformed evidence (excluded from `readyIssues`), sorted by ascending issue number.
 * @property {String[]}                      unknownReasons      Deduplicated top-level and per-issue unknown/incompleteness reason codes.
 * @property {Number}                        verifiedReadyCount  Count of individually verified ready issues (`readyIssues.length`), available even when `complete === false`.
 */

const
    BADGE_ROOT              = 'https://neomjs.com/badges',
    ENGINE_PATHS            = Object.freeze(['src/', 'apps/', 'examples/', 'resources/css/']),
    ENGINE_REPO             = 'https://github.com/neomjs/neo',
    GENERIC_LABELS          = new Set([...CURATED_LABELS, 'ai', 'bug', 'documentation', 'enhancement']),
    HEADS_UP_PREFIX         = '<!-- contributor-heads-up:',
    MARKER_PREFIX           = '<!-- merge-comment:',
    RELEASE_CONTEXT_LABELS  = new Set(['release', 'release-blocker', 'release-critical']),
    RETURNING_AT            = RUNGS.find(entry => entry.slug === 'returning').merges,
    PROSE_REF_FRAGMENT      = String.raw`(?:[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})?#[1-9]\d*|https?:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/(?:issues|pull)\/[1-9]\d*`,
    PROSE_DIRECT_BLOCKER_RE = new RegExp(String.raw`(?<![A-Za-z0-9_])(?:\*{1,2}|_{1,2})?(?:(?:blocked\s+(?:by|on)|depends?\s+on|depending\s+on|waiting\s+(?:on|for)|waits?\s+(?:on|for))(?:(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?\s*|(?:\*{1,2}|_{1,2})?\s+)|pre-?requisites?(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?\s*)(?:\*{1,2}|_{1,2})?(?:(?:issues?|prs?|pull\s+requests?)\s+)?((?:${PROSE_REF_FRAGMENT})(?:\s*(?:,|and|&)\s*(?:\*{1,2}|_{1,2})?(?:${PROSE_REF_FRAGMENT}))*)`, 'gi'),
    PROSE_WAIT_BLOCKER_RE   = new RegExp(String.raw`(?<![A-Za-z0-9_])(?:\*{1,2}|_{1,2})?(?:once|after|when|until|requires?|needs?)(?:\*{1,2}|_{1,2})?\s+(?:(?:issues?|prs?|pull\s+requests?)\s+)?(?:\*{1,2}|_{1,2})?(${PROSE_REF_FRAGMENT})(?:\*{1,2}|_{1,2})?\s+(?:is\s+(?:merged|closed|landed|completed|done|resolved)|has\s+(?:merged|landed|closed)|merges|lands|closes|to\s+(?:merge|land|close|be\s+(?:merged|closed|completed))|(?:merged|closed|landed)\s+first)\b`, 'gi'),
    PROSE_REF_EXTRACT_RE    = /(?:([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#([1-9]\d*)|#([1-9]\d*)|https?:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/(?:issues|pull)\/([1-9]\d*))/gi,
    PROSE_NEGATED_PREFIX_RE = /(?<![A-Za-z0-9])(?:not(?:\s+been)?|no\s+longer|never|without|(?:is|are|was|were|do|does|did|has|have|had|wo|ca|should|would|could)n['’]t(?:\s+be(?:en)?)?)(?:\s+(?:currently|actually|really|directly))?\s+$/i;

/**
 * @summary An issue's label names, whether REST strings, `{name}` objects, or GraphQL `{nodes}` connections.
 * @param {Object} issue
 * @returns {String[]}
 * @private
 */
function labelNames(issue) {
    const raw = Array.isArray(issue?.labels) ? issue.labels : Array.isArray(issue?.labels?.nodes) ? issue.labels.nodes : [];
    return raw.map(l => typeof l === 'string' ? l : l?.name).filter(n => typeof n === 'string' && n.length > 0)
}

/** @summary Strips fenced code, blockquotes, HTML comments, and inline code spans before scanning prose. */
function stripProseIgnoredMarkdown(body = '') {
    return String(body).replace(/```[\s\S]*?```/g, '\n').replace(/~~~[\s\S]*?~~~/g, '\n')
        .replace(/<!--[\s\S]*?-->/g, ' ').replace(/`[^`\n]*`/g, ' ')
        .split('\n').filter(line => !line.trimStart().startsWith('>')).join('\n')
}

/** @summary Normalizes an `owner/name` repository string or `{nameWithOwner}` object, or `null`. */
function normalizeRepoSlug(repo) {
    const value = typeof repo === 'string' ? repo.trim() : typeof repo?.nameWithOwner === 'string' ? repo.nameWithOwner.trim() : '';
    return REPO_PATTERN.test(value) ? value : null
}

/** @summary Builds a case-insensitive issue reference key (`repo#N` or `#N`). */
function issueRefKey(repository, number) {
    return repository ? `${lower(repository)}#${number}` : `#${number}`
}

/** @summary Looks up an optional external state (`open`, `closed`, `merged`) for a referenced issue/PR. */
function lookupReferenceState(referenceStates, repository, number) {
    if (!referenceStates || typeof referenceStates !== 'object') return null;
    const entries = referenceStates instanceof Map ? [...referenceStates.entries()] : Object.entries(referenceStates);
    for (const key of [...(repository ? [issueRefKey(repository, number)] : []), `#${number}`, String(number)]) {
        const hit = entries.find(([k]) => lower(String(k)) === key);
        if (typeof hit?.[1] === 'string' && hit[1].trim()) return lower(hit[1].trim())
    }
    return null
}

/**
 * @summary Detects explicit prose-only blocking dependency references in an issue body (such as
 * `Ready for a contributor once <ref> is merged`, `blocked by <ref>`, `depends on <ref>`), ignoring quoted lines,
 * fenced/inline code, HTML comments, negated phrases, self-references, and plain past-tense precedent mentions.
 * @param {String} [body=''] Issue markdown body
 * @param {Object} [options]
 * @param {Number|null} [options.excludeNumber=null] Issue's own number to ignore self-references
 * @param {String|null} [options.repository=null] Default `owner/name` for bare `#N` references
 * @returns {ColdReadyProseBlocker[]}
 */
export function detectProseBlockers(body = '', {excludeNumber = null, repository = null} = {}) {
    if (typeof body !== 'string' || !body.trim()) return [];
    const defaultRepo = normalizeRepoSlug(repository), stripped = stripProseIgnoredMarkdown(body), found = [], seen = new Set();

    for (const pattern of [PROSE_DIRECT_BLOCKER_RE, PROSE_WAIT_BLOCKER_RE]) {
        pattern.lastIndex = 0;
        for (const match of stripped.matchAll(pattern)) {
            if (!/^(?:\*{1,2}|_{1,2})?until\b/i.test(match[0]) && PROSE_NEGATED_PREFIX_RE.test(stripped.slice(Math.max(0, match.index - 36), match.index))) continue;
            PROSE_REF_EXTRACT_RE.lastIndex = 0;
            for (const refMatch of match[1].matchAll(PROSE_REF_EXTRACT_RE)) {
                const refRepo = normalizeRepoSlug(refMatch[1] || refMatch[4]) || defaultRepo, refNumber = Number(refMatch[2] || refMatch[3] || refMatch[5]);
                if (!isPositiveInt(refNumber)) continue;
                if (excludeNumber && refNumber === excludeNumber && (!defaultRepo || !refRepo || lower(refRepo) === lower(defaultRepo))) continue;
                const key = issueRefKey(refRepo, refNumber);
                if (!seen.has(key)) {
                    seen.add(key);
                    found.push({
                        number    : refNumber,
                        phrase    : match[0].trim(),
                        ref       : refRepo && defaultRepo && lower(refRepo) !== lower(defaultRepo) ? `${refRepo}#${refNumber}` : `#${refNumber}`,
                        repository: refRepo
                    })
                }
            }
        }
    }
    return found
}

/** @summary Unwraps a REST array or GraphQL `{nodes, pageInfo, totalCount}` connection while tracking truncation. */
function unwrapConnection(raw, {checkPrevious = false, checkTotal = false} = {}) {
    if (raw === undefined) return {incomplete: false, items: null, present: false};
    if (Array.isArray(raw)) return {incomplete: false, items: raw, present: true};
    if (raw && typeof raw === 'object' && Array.isArray(raw.nodes)) {
        const incomplete = raw.pageInfo?.hasNextPage === true || (checkPrevious && raw.pageInfo?.hasPreviousPage === true) ||
            (checkTotal && Number.isSafeInteger(raw.totalCount) && raw.totalCount > raw.nodes.length);
        return {incomplete, items: raw.nodes, present: true}
    }
    return {incomplete: true, items: null, present: true}
}

/** @summary Merges duplicate issue records across overlapping label queries while preserving labels and incomplete flags. */
function mergeCuratedIssueRecords(existing, incoming) {
    const merged = {...existing};
    for (const [k, v] of Object.entries(incoming)) {
        if (k !== 'labels' && v !== undefined && (merged[k] === undefined || merged[k] === null)) merged[k] = v
    }
    merged.labels = [...new Set([...labelNames(existing), ...labelNames(incoming)])].map(name => ({name}));
    for (const f of ['labelsIncomplete', 'assigneesIncomplete', 'blockedByIncomplete', 'blockingIncomplete', 'linkedPrsIncomplete', 'commentsIncomplete', 'eventsIncomplete']) {
        if (existing[f] === true || incoming[f] === true) merged[f] = true
    }
    return merged
}

/**
 * @summary Deduplicates issue records across overlapping label queries (`good first issue` OR `help wanted`) while
 * validating pagination and read completeness so truncated or failed pages preserve `unknown`.
 * @param {Array<Object>|Object} input Array of issues, array of paginated query/page envelopes, or a single envelope
 * @param {Object} [options]
 * @param {Boolean} [options.complete] Explicit completeness flag (`false` preserves `unknown`)
 * @param {Boolean} [options.incomplete=false] Explicit incompleteness flag
 * @param {*} [options.readError=null] Optional read failure error/message
 * @param {String|null} [options.repository=null] Default `owner/name` for deduplication keys
 * @param {Boolean} [options.truncated=false] Explicit truncation flag
 * @returns {{complete: Boolean, distinctCount: Number, duplicateCount: Number, issues: Object[], rawCount: Number, unknownReasons: String[]}}
 */
export function deduplicateCuratedIssues(input, {complete, incomplete = false, readError = null, repository = null, truncated = false} = {}) {
    const defaultRepo = normalizeRepoSlug(repository), unknownReasons = new Set(), byKey = new Map();
    let   rawCount    = 0, duplicateCount = 0;

    if (readError != null) unknownReasons.add('read-failure');
    if (complete === false || incomplete === true) unknownReasons.add('incomplete-results');
    if (truncated === true) unknownReasons.add('pagination-truncated');

    const ingestItem = item => {
        if (!item || typeof item !== 'object') { unknownReasons.add('malformed-issue'); return }
        rawCount++;
        const key = isPositiveInt(item.number) ? issueRefKey(normalizeRepoSlug(item.repository) || defaultRepo, item.number) : `invalid-${rawCount}`;
        if (byKey.has(key)) { duplicateCount++; byKey.set(key, mergeCuratedIssueRecords(byKey.get(key), item)) }
        else byKey.set(key, item)
    };

    const ingestEnvelope = env => {
        if (!env || typeof env !== 'object') { unknownReasons.add('incomplete-results'); return }
        if (env.error != null) unknownReasons.add('read-failure');
        if (env.incomplete_results === true || env.incomplete === true || env.complete === false) unknownReasons.add('incomplete-results');
        if (env.truncated === true || env.pageInfo?.hasNextPage === true) unknownReasons.add('pagination-truncated');
        const items = Array.isArray(env.items) ? env.items : Array.isArray(env.nodes) ? env.nodes : null;
        if (!items) { if (env.error == null) unknownReasons.add('incomplete-results'); return }
        const expected = Number.isSafeInteger(env.total_count) ? env.total_count : Number.isSafeInteger(env.totalCount) ? env.totalCount : null;
        if (expected !== null && expected > items.length) unknownReasons.add('pagination-truncated');
        for (const item of items) ingestItem(item)
    };

    const isEnvelope = e => Boolean(e && typeof e === 'object' && !isPositiveInt(e.number) && (
        Array.isArray(e.items) || Array.isArray(e.nodes) || e.pageInfo !== undefined || e.incomplete_results !== undefined ||
        e.error !== undefined || e.truncated !== undefined || e.complete !== undefined || e.total_count !== undefined || e.totalCount !== undefined
    ));

    if (Array.isArray(input)) {
        for (const entry of input) isEnvelope(entry) ? ingestEnvelope(entry) : ingestItem(entry)
    } else if (input && typeof input === 'object') {
        if (Array.isArray(input.pages)) { for (const page of input.pages) ingestEnvelope(page) }
        else ingestEnvelope(input)
    } else if (input !== undefined && input !== null) {
        unknownReasons.add('incomplete-results')
    }

    const issues = [...byKey.values()];
    return {complete: unknownReasons.size === 0, distinctCount: issues.length, duplicateCount, issues, rawCount, unknownReasons: [...unknownReasons]}
}

/**
 * @summary Normalizes a GitHub GraphQL issue node (including `Bot` login normalization such as `github-actions` ->
 * `github-actions[bot]`) into the canonical issue shape consumed by {@link evaluateColdReadyIssue} and
 * `claimResponse.mjs`.
 * @param {Object} node GraphQL `Issue` node
 * @param {Object} [options]
 * @param {Boolean} [options.repoIsPrivate=false] Whether the containing repository is private
 * @param {String|null} [options.repository=null] `owner/name`
 * @returns {Object|null}
 */
export function normalizeGraphqlColdReadyIssue(node, {repoIsPrivate = false, repository = null} = {}) {
    if (!node || typeof node !== 'object') return null;

    const
        repoSlug      = normalizeRepoSlug(node.repository) || normalizeRepoSlug(repository),
        labelsConn    = unwrapConnection(node.labels),
        assigneesConn = unwrapConnection(node.assignees),
        blockedConn   = unwrapConnection(node.blockedBy, {checkTotal: true}),
        blockingConn  = node.blocking === undefined ? {incomplete: false, items: [], present: false} : unwrapConnection(node.blocking, {checkTotal: true}),
        linkedPrConn  = unwrapConnection(node.closedByPullRequestsReferences),
        commentsConn  = unwrapConnection(node.comments, {checkPrevious: true}),
        timelineConn  = unwrapConnection(node.timelineItems, {checkPrevious: true}),
        toActor       = actor => {
            if (!actor || typeof actor !== 'object') return null;
            const isBot = actor.__typename === 'Bot';
            const login = isBot && typeof actor.login === 'string' && actor.login && !actor.login.endsWith('[bot]') ? `${actor.login}[bot]` : actor.login;
            return {...(isPositiveInt(actor.databaseId) ? {id: actor.databaseId} : {}), login, type: isBot ? 'Bot' : (actor.__typename || 'User')}
        };

    return {
        assignees          : assigneesConn.items ? assigneesConn.items.filter(Boolean).map(a => toActor(a) || a) : undefined,
        assigneesIncomplete: assigneesConn.incomplete,
        author_association : node.authorAssociation,
        blockedBy          : blockedConn.items,
        blockedByIncomplete: blockedConn.incomplete,
        ...(blockingConn.present ? {blocking: blockingConn.items, blockingIncomplete: blockingConn.incomplete} : {}),
        body               : typeof node.body === 'string' ? node.body : '',
        comments           : commentsConn.items ? commentsConn.items.filter(Boolean).map(c => ({
            author_association: c.authorAssociation, body: c.body, created_at: c.createdAt,
            ...(c.userContentEdits?.pageInfo?.hasPreviousPage === true ? {editsIncomplete: true} : {}),
            id: c.databaseId ?? c.id, updated_at: c.updatedAt, user: toActor(c.author),
            ...(Array.isArray(c.userContentEdits?.nodes) ? {userContentEdits: c.userContentEdits.nodes} : {})
        })) : undefined,
        commentsIncomplete : commentsConn.incomplete,
        created_at         : node.createdAt,
        events             : timelineConn.items ? timelineConn.items.filter(Boolean).flatMap(ev =>
            ev.__typename === 'ReopenedEvent' ? [{created_at: ev.createdAt, event: 'reopened'}]
                : ev.__typename === 'AssignedEvent' ? [{assignee: ev.assignee, created_at: ev.createdAt, event: 'assigned'}]
                : ev.__typename === 'UnassignedEvent' ? [{assignee: ev.assignee, created_at: ev.createdAt, event: 'unassigned'}] : []
        ) : undefined,
        eventsIncomplete   : timelineConn.incomplete,
        id                 : node.databaseId ?? node.id ?? null,
        isPrivate          : Boolean(node.isPrivate || node.repository?.isPrivate || repoIsPrivate),
        labels             : labelsConn.items ? labelsConn.items.map(l => typeof l === 'string' ? {name: l} : {name: l?.name}) : undefined,
        labelsIncomplete   : labelsConn.incomplete,
        linkedPrsIncomplete: linkedPrConn.incomplete,
        number             : node.number,
        // Explicit `null` entries in `closedByPullRequestsReferences` are redacted private cross-repo PRs.
        openPullRequests   : linkedPrConn.items ? linkedPrConn.items.filter(pr => pr !== null).map(pr => ({
            author: pr.author?.login, ...(typeof pr.author?.__typename === 'string' ? {authorType: pr.author.__typename} : {}),
            number: pr.number, repository: normalizeRepoSlug(pr.repository) ?? pr.repository?.nameWithOwner ?? pr.repository, state: pr.state
        })) : undefined,
        repository         : repoSlug,
        state              : typeof node.state === 'string' ? lower(node.state) : undefined,
        user               : toActor(node.author)
    }
}

/** @summary Delegates active-claim evaluation to the canonical `claimResponse.mjs` functions. */
function inspectLiveClaim({atIso, atMs, comments, events, issue, labels, openPullRequests, policySince, repository}) {
    for (const c of comments) {
        if (!c || typeof c !== 'object' || !Number.isFinite(Date.parse(c.created_at))) return {active: null, reason: 'incomplete-claim-history', unknown: true};
        if (isOutsideHuman(c) && isClaim(c.body) && effectiveClaimTimestamp(c).status === 'unknown') return {active: null, reason: 'incomplete-edit-history', unknown: true}
    }
    const normalizedIssue = {...issue, assignees: [], labels: labels.map(name => ({name}))},
          liveComment     = earlierClaim({claimant: '', comment: {created_at: atIso, id: Number.MAX_SAFE_INTEGER}, comments, events, issue: normalizedIssue, openPullRequests, policySince, repository});
    if (!liveComment) return {active: null, reason: null, unknown: false};

    const state = evaluateClaimState({at: atMs, claimant: liveComment.user.login, comments, events, issue: normalizedIssue, openPullRequests, policySince, repository});
    if (state.status === 'unknown') return {active: null, reason: state.reason || 'incomplete-claim-history', unknown: true};
    if (['active', 'extended', 'protected-pr', 'review-response-active'].includes(state.status)) {
        return {
            active : {claimant: liveComment.user.login, commentId: state.commentId ?? liveComment.id, effectiveAt: state.effectiveAt ?? liveComment.created_at, policy: state.policy, reason: state.reason, status: state.status},
            reason : null,
            unknown: false
        }
    }
    return {active: null, reason: null, unknown: false}
}

/**
 * @summary Canonical 6-clause cold-ready predicate for a single curated issue. Reuses the canonical
 * `claimResponse.mjs` claim state machine directly without duplicating claim lifecycle logic.
 *
 * Uses three-valued Kleene conjunction: any provably false clause yields `status: 'excluded'`; when no clause is
 * false but required evidence is missing, truncated, or malformed (`requireCompleteEvidence: true`), yields
 * `status: 'unknown'` and `ready: false` (never counting unknown as ready).
 *
 * @param {Object} issue REST or normalized GraphQL issue payload
 * @param {Object} [options]
 * @param {String|Number} [options.at] Evaluation timestamp (ISO string or epoch ms; defaults to current UTC time)
 * @param {Object|null} [options.evidenceShelf=COLD_READY_EVIDENCE_SHELF] Evidence-only shelf coordinate
 * @param {String[]} [options.excludedContextLabels=COLD_READY_EXCLUDED_CONTEXT_LABELS] Excluded context labels
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour claim activation timestamp forwarded to `claimResponse.mjs`
 * @param {Set<String>|String[]} [options.privateRepositories] Optional set/list of private `owner/name` repositories
 * @param {Map|Object} [options.referenceStates] Optional map of referenced issue/PR state (`open`, `closed`, `merged`)
 * @param {String} [options.repository=''] Base repository `owner/name`
 * @param {Boolean} [options.requireCompleteEvidence=true] Fail closed to `unknown` when clause evidence is omitted
 * @returns {ColdReadyIssueVerdict}
 */
export function evaluateColdReadyIssue(issue, {
    at, evidenceShelf = COLD_READY_EVIDENCE_SHELF, excludedContextLabels = COLD_READY_EXCLUDED_CONTEXT_LABELS,
    policySince = CLAIM_24H_SINCE, privateRepositories, referenceStates, repository = '', requireCompleteEvidence = true
} = {}) {
    const atMs = at === undefined ? Date.now() : (typeof at === 'number' ? at : Date.parse(at));
    if (!Number.isFinite(atMs)) throw new TypeError(`Invalid cold-ready evaluation timestamp: ${at}`);

    const atIso      = new Date(atMs).toISOString(),
          baseRepo   = normalizeRepoSlug(issue?.repository) || normalizeRepoSlug(repository),
          privateSet = new Set(Array.isArray(privateRepositories) || privateRepositories instanceof Set ? [...privateRepositories].map(lower) : []);

    if (!issue || typeof issue !== 'object' || !isPositiveInt(issue.number)) {
        return {
            activeClaim: null, contractVersion: COLD_READY_CONTRACT_VERSION, curatedLabels: [], hasBothCuratedLabels: false,
            id: null, labels: [], needsNativeBlockerRepair: false, number: null, openBlockerNumbers: [], openLinkedPrNumbers: [],
            proseBlockers: [], ready: false, reasons: ['malformed-issue'], repository: baseRepo, status: 'unknown', unknownReasons: ['malformed-issue']
        }
    }

    const excludedReasons = new Set(), unknownReasons = new Set(), openLinkedPrNumbers = [], openBlockerNumbers = [];
    let   activeClaim     = null;

    // Clause 1: open non-PR issue
    if (issue.pull_request || issue.__typename === 'PullRequest') excludedReasons.add('pull-request');
    else if (issue.state === undefined) { if (requireCompleteEvidence) unknownReasons.add('incomplete-issue-state') }
    else {
        const st = typeof issue.state === 'string' ? lower(issue.state) : '';
        if (st === 'closed') excludedReasons.add('closed');
        else if (st !== 'open') unknownReasons.add('incomplete-issue-state')
    }

    // Clause 2: curated label (`good first issue` OR `help wanted`)
    const labelsConn = unwrapConnection(issue.labels),
          labels     = labelsConn.items ? labelsConn.items.map(l => typeof l === 'string' ? l : l?.name).filter(n => typeof n === 'string' && n.length > 0) : [],
          curatedHit = CURATED_LABELS.filter(name => labels.includes(name));
    if (issue.labelsIncomplete === true || labelsConn.incomplete || (!labelsConn.present && requireCompleteEvidence)) unknownReasons.add('incomplete-labels');
    else if (!curatedLabel({labels})) excludedReasons.add('not-curated');

    // Clause 3: unassigned (`assignees == []`)
    const assigneesConn = unwrapConnection(issue.assignees);
    if (issue.assigneesIncomplete === true || assigneesConn.incomplete) unknownReasons.add('incomplete-assignees');
    else if (!assigneesConn.present) { if (issue.assignee != null) excludedReasons.add('assigned'); else if (requireCompleteEvidence) unknownReasons.add('incomplete-assignees') }
    else if (assigneesConn.items.length > 0 || issue.assignee != null) excludedReasons.add('assigned');

    // Clause 4: zero OPEN linked implementing PRs targeting the base repository
    const rawLinkedPrs = issue.openPullRequests !== undefined ? issue.openPullRequests : issue.linkedPullRequests !== undefined ? issue.linkedPullRequests : issue.closedByPullRequestsReferences,
          linkedPrConn = unwrapConnection(rawLinkedPrs),
          upstreamOpen = [];
    if (issue.linkedPrsIncomplete === true || linkedPrConn.incomplete) unknownReasons.add('incomplete-linked-prs');
    else if (!linkedPrConn.present) { if (requireCompleteEvidence) unknownReasons.add('incomplete-linked-prs') }
    else {
        for (const pr of linkedPrConn.items) {
            if (pr === null) continue;
            if (!pr || typeof pr !== 'object' || !isPositiveInt(pr.number)) { unknownReasons.add('malformed-linked-pr'); continue }
            const prState = pr.state === undefined && issue.openPullRequests !== undefined ? 'OPEN' : String(pr.state || '').toUpperCase(),
                  prRepo  = normalizeRepoSlug(pr.repository);
            if (!['OPEN', 'CLOSED', 'MERGED'].includes(prState)) { unknownReasons.add('malformed-linked-pr'); continue }
            if (prState !== 'OPEN') continue;
            if (baseRepo && !prRepo) { unknownReasons.add('incomplete-linked-prs'); continue }
            if (!baseRepo || !prRepo || lower(prRepo) === lower(baseRepo)) {
                upstreamOpen.push({...pr, repository: prRepo || baseRepo, state: 'OPEN'});
                if (!openLinkedPrNumbers.includes(pr.number)) openLinkedPrNumbers.push(pr.number);
                excludedReasons.add('open-linked-pr')
            }
        }
    }

    // Clause 5: zero OPEN native blockedBy + prose-only blocker detection
    const blockedConn = unwrapConnection(issue.blockedBy !== undefined ? issue.blockedBy : issue.blocked_by, {checkTotal: true}),
          nativeMap   = new Map();
    if (issue.blockedByIncomplete === true || blockedConn.incomplete) unknownReasons.add('incomplete-blockers');
    else if (!blockedConn.present) { if (requireCompleteEvidence) unknownReasons.add('incomplete-blockers') }
    else {
        for (const b of blockedConn.items) {
            if (b === null || b?.isPrivate === true || b?.repository?.isPrivate === true) { excludedReasons.add('private-context'); continue }
            if (!b || typeof b !== 'object') { unknownReasons.add('incomplete-blockers'); continue }
            const bRepo = normalizeRepoSlug(b.repository) || baseRepo, bState = typeof b.state === 'string' ? lower(b.state) : '';
            if (bRepo && privateSet.has(lower(bRepo))) excludedReasons.add('private-context');
            if (isPositiveInt(b.number)) nativeMap.set(issueRefKey(bRepo, b.number), bState);
            if (bState === 'open') { excludedReasons.add('native-open-blocker'); if (isPositiveInt(b.number) && !openBlockerNumbers.includes(b.number)) openBlockerNumbers.push(b.number) }
            else if (bState !== 'closed') unknownReasons.add('incomplete-blockers')
        }
    }

    const proseBlockers = detectProseBlockers(issue.body, {excludeNumber: issue.number, repository: baseRepo}), proseUnwired = [];
    for (const ref of proseBlockers) {
        if (ref.repository && privateSet.has(lower(ref.repository))) excludedReasons.add('private-context');
        const nativeState = nativeMap.get(issueRefKey(ref.repository || baseRepo, ref.number));
        if (nativeState === 'closed' || nativeState === 'open') continue;
        const refState = lookupReferenceState(referenceStates, ref.repository || baseRepo, ref.number);
        if (refState === 'closed' || refState === 'merged') continue;
        proseUnwired.push(ref);
        excludedReasons.add(refState === 'open' ? 'prose-open-blocker' : 'prose-unverified-blocker')
    }

    // Clause 6b: no private or release-critical context (and never the evidence-only shelf)
    if (evidenceShelf && issue.number === evidenceShelf.number && (!baseRepo || lower(baseRepo) === lower(evidenceShelf.repository))) excludedReasons.add('evidence-shelf');
    if (issue.isPrivate === true || issue.privateContext === true || issue.repository?.isPrivate === true || (baseRepo && privateSet.has(lower(baseRepo)))) excludedReasons.add('private-context');
    if (issue.releaseCritical === true || issue.releaseBlocker === true) excludedReasons.add('release-critical-context');

    const excludedSet = new Set((excludedContextLabels || []).map(lower));
    const checkContextLabels = names => {
        for (const name of names) {
            const nl = lower(name);
            if (excludedSet.has(nl)) excludedReasons.add(RELEASE_CONTEXT_LABELS.has(nl) ? 'release-critical-context' : 'private-context')
        }
    };
    checkContextLabels(labels);

    const blockingConn = unwrapConnection(issue.blocking, {checkTotal: true});
    if (issue.blockingIncomplete === true || blockingConn.incomplete) unknownReasons.add('incomplete-context');
    else if (blockingConn.present) {
        for (const t of blockingConn.items) {
            if (t === null || t?.isPrivate === true || t?.repository?.isPrivate === true) { excludedReasons.add('private-context'); continue }
            const tRepo = normalizeRepoSlug(t?.repository);
            if (tRepo && privateSet.has(lower(tRepo))) excludedReasons.add('private-context');
            checkContextLabels(labelNames(t))
        }
    }

    // Clause 6a: no live valid claim (reuses the canonical `claimResponse.mjs` state machine directly)
    const commentsConn = unwrapConnection(issue.comments, {checkPrevious: true}), eventsConn = unwrapConnection(issue.events, {checkPrevious: true});
    if (issue.commentsIncomplete === true || issue.eventsIncomplete === true || commentsConn.incomplete || eventsConn.incomplete) {
        unknownReasons.add('incomplete-claim-history')
    } else if ((!commentsConn.present || !eventsConn.present) && requireCompleteEvidence) {
        unknownReasons.add('incomplete-claim-history')
    } else if (commentsConn.present) {
        const claimCheck = inspectLiveClaim({atIso, atMs, comments: commentsConn.items, events: eventsConn.items || [], issue, labels, openPullRequests: upstreamOpen, policySince, repository: baseRepo || ''});
        if (claimCheck.unknown) unknownReasons.add(claimCheck.reason);
        else if (claimCheck.active) { activeClaim = claimCheck.active; excludedReasons.add('active-claim') }
    }

    const excluded = [...excludedReasons], unknown = [...unknownReasons], status = excluded.length > 0 ? 'excluded' : unknown.length > 0 ? 'unknown' : 'ready';
    return {
        activeClaim, contractVersion: COLD_READY_CONTRACT_VERSION, curatedLabels: curatedHit,
        hasBothCuratedLabels: CURATED_LABELS.every(name => labels.includes(name)),
        id: issue.id ?? issue.databaseId ?? null, labels, needsNativeBlockerRepair: proseUnwired.length > 0,
        number: issue.number, openBlockerNumbers, openLinkedPrNumbers, proseBlockers,
        ready: status === 'ready', reasons: status === 'excluded' ? excluded : status === 'unknown' ? unknown : [],
        repository: baseRepo, status, unknownReasons: unknown
    }
}

/** @summary Evaluates repository stock ceilings (`>50` projected open issues or `>25` open PRs), failing closed on unknown/stale data. */
function evaluateRunwayStockGuard(stock, {maxOpenIssues, maxOpenPullRequests}) {
    const unknown = {headroomIssues: 0, maxOpenIssues, maxOpenPullRequests, openIssues: null, openPullRequests: null, projectedOpenIssues: null, projectedOpenPullRequests: null, redReasons: ['stock-telemetry-unavailable'], state: 'unknown'};
    if (!stock || typeof stock !== 'object' || Array.isArray(stock) || stock.error != null || stock.stale === true || stock.incomplete === true) return unknown;

    const openIssues = stock.openIssues, openPullRequests = stock.openPullRequests,
          planIssues = stock.plannedNewIssues === undefined ? 1 : stock.plannedNewIssues,
          planPrs    = stock.plannedNewPullRequests === undefined ? 0 : stock.plannedNewPullRequests,
          okInt      = n => Number.isInteger(n) && n >= 0;
    if (!okInt(openIssues) || !okInt(openPullRequests) || !okInt(planIssues) || !okInt(planPrs)) return unknown;

    const projectedOpenIssues = openIssues + planIssues, projectedOpenPullRequests = openPullRequests + planPrs, redReasons = [];
    if (openIssues > maxOpenIssues) redReasons.push('issues-ceiling-exceeded');
    else if (projectedOpenIssues > maxOpenIssues) redReasons.push('projected-issues-ceiling-exceeded');
    if (openPullRequests > maxOpenPullRequests) redReasons.push('prs-ceiling-exceeded');
    else if (projectedOpenPullRequests > maxOpenPullRequests) redReasons.push('projected-prs-ceiling-exceeded');

    const isRed = redReasons.length > 0;
    return {headroomIssues: isRed ? 0 : Math.max(0, maxOpenIssues - openIssues), maxOpenIssues, maxOpenPullRequests, openIssues, openPullRequests, projectedOpenIssues, projectedOpenPullRequests, redReasons, state: isRed ? 'red' : 'non-red'}
}

/** @summary Evaluates recent full-Engine CI median time-to-green pressure (`>30 min`), failing closed on explicit unknown/stale telemetry. */
function evaluateRunwayRunnerGuard(runner, {maxRunnerMedianMinutes: maxMedianMinutes}) {
    if (runner === undefined) return {maxMedianMinutes, medianMinutes: null, reasons: [], state: 'not-evaluated'};
    if (!runner || typeof runner !== 'object' || Array.isArray(runner) || runner.error != null || runner.stale === true || runner.incomplete === true ||
        typeof runner.medianMinutes !== 'number' || !Number.isFinite(runner.medianMinutes) || runner.medianMinutes < 0) {
        return {maxMedianMinutes, medianMinutes: null, reasons: ['runner-telemetry-unavailable'], state: 'unknown'}
    }
    const isRed = runner.medianMinutes > maxMedianMinutes;
    return {
        ...(Number.isInteger(runner.sampleSize) && runner.sampleSize >= 0 ? {sampleSize: runner.sampleSize} : {}),
        ...(typeof runner.window === 'string' && runner.window ? {window: runner.window} : {}),
        ...(Number.isInteger(runner.supersededRuns) && runner.supersededRuns >= 0 ? {supersededRuns: runner.supersededRuns} : {}),
        ...(typeof runner.jobMinutes === 'number' && Number.isFinite(runner.jobMinutes) ? {jobMinutes: runner.jobMinutes} : {}),
        maxMedianMinutes, medianMinutes: runner.medianMinutes, reasons: isRed ? ['runner-median-exceeded'] : [], state: isRed ? 'red' : 'non-red'
    }
}

/**
 * @summary Computes the canonical, pure, read-only cold-ready contributor runway projection for Engine workflows and
 * Brain Fleet open-work reads.
 * @param {Object} [options]
 * @param {String|Number} [options.at] Evaluation timestamp (ISO string or epoch ms)
 * @param {Boolean} [options.complete] Explicit top-level read completeness flag
 * @param {Boolean} [options.incomplete=false] Explicit top-level read incompleteness flag
 * @param {Object[]} [options.issues] Flat issue array (alternative to `pages`)
 * @param {Object[]} [options.pages] Paginated query/page envelopes across label queries
 * @param {Object} [options.policy=COLD_READY_RUNWAY_POLICY] Runway & backpressure thresholds
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour claim activation timestamp
 * @param {Set<String>|String[]} [options.privateRepositories] Optional private repository slugs
 * @param {*} [options.readError=null] Top-level read error
 * @param {Map|Object} [options.referenceStates] Verified open/closed/merged states for prose blocker targets
 * @param {String} [options.repository='neomjs/neo'] Target `owner/name`
 * @param {Boolean} [options.requireCompleteEvidence=true] Fail closed to `unknown` on omitted clause evidence
 * @param {Object} [options.runner] Optional CI runner median time-to-green telemetry
 * @param {Object} [options.stock] Separate open-issue and open-PR counts (`{openIssues, openPullRequests}`)
 * @param {Boolean} [options.truncated=false] Explicit top-level pagination truncation flag
 * @param {String[]} [options.unknownReasons] Additional upstream unknown reasons to preserve
 * @returns {ColdReadyRunwayResult} Stable contract version 1 cold-ready runway projection
 */
export function evaluateColdReadyRunway({
    at, complete, incomplete = false, issues, pages, policy = COLD_READY_RUNWAY_POLICY, policySince = CLAIM_24H_SINCE,
    privateRepositories, readError = null, referenceStates, repository = 'neomjs/neo', requireCompleteEvidence = true,
    runner, stock, truncated = false, unknownReasons = []
} = {}) {
    const atMs = at === undefined ? Date.now() : (typeof at === 'number' ? at : Date.parse(at));
    if (!Number.isFinite(atMs)) throw new TypeError(`Invalid cold-ready evaluation timestamp: ${at}`);

    const observedAt = new Date(atMs).toISOString(),
          cfg        = {...COLD_READY_RUNWAY_POLICY, ...(policy || {})},
          repoSlug   = normalizeRepoSlug(repository),
          dedup      = deduplicateCuratedIssues(pages !== undefined ? pages : (issues ?? []), {complete, incomplete, readError, repository: repoSlug, truncated}),
          allUnknown = new Set([...dedup.unknownReasons, ...(Array.isArray(unknownReasons) ? unknownReasons : [])]),
          ready      = [], excluded = [], unknown = [], repairs = [];

    for (const item of dedup.issues) {
        const ev = evaluateColdReadyIssue(item, {at: observedAt, evidenceShelf: cfg.evidenceShelf, policySince, privateRepositories, referenceStates, repository: repoSlug || '', requireCompleteEvidence});
        if (ev.needsNativeBlockerRepair) repairs.push({number: ev.number, proseBlockers: ev.proseBlockers});
        if (ev.status === 'ready') ready.push(ev);
        else if (ev.status === 'excluded') excluded.push(ev);
        else { unknown.push(ev); ev.unknownReasons.forEach(r => allUnknown.add(r)) }
    }

    ready.sort((a, b) => a.number - b.number);
    excluded.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    unknown.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

    const isComplete    = dedup.complete && unknown.length === 0 && allUnknown.size === 0,
          readyCount    = isComplete ? ready.length : null,
          stockGuard    = evaluateRunwayStockGuard(stock, cfg),
          runnerGuard   = evaluateRunwayRunnerGuard(runner, cfg),
          belowLowWater = isComplete ? readyCount < cfg.lowWaterThreshold : null,
          baseRunway    = {
              action: 'hold', belowLowWater, capacityAllowsRefill: false, captureShelfOnRed: null, evidenceShelf: cfg.evidenceShelf,
              evidenceShelfFirst: false, isQuota: false, lowWater: false, lowWaterThreshold: cfg.lowWaterThreshold,
              meaningfulCandidateChecks: COLD_READY_MEANINGFUL_CANDIDATE_CHECKS, needsRefill: false,
              promoteOnlyThroughExplicitTriage: true, reasons: [], recommendedRefillRange: {max: 0, min: 0},
              signal: 'hold-unknown', targetMax: cfg.targetMax, targetMin: cfg.targetMin
          };

    let runway;
    if (!isComplete || stockGuard.state === 'unknown' || runnerGuard.state === 'unknown') {
        runway = {
            ...baseRunway,
            action           : stockGuard.state === 'red' ? 'drain' : 'hold',
            captureShelfOnRed: stockGuard.state === 'red' ? cfg.evidenceShelf : null,
            lowWater         : null,
            reasons          : [...new Set([...allUnknown, ...(stockGuard.state !== 'non-red' ? stockGuard.redReasons : []), ...(runnerGuard.state === 'unknown' ? runnerGuard.reasons : [])])],
            signal           : 'hold-unknown'
        }
    } else if (stockGuard.state === 'red') {
        runway = {...baseRunway, action: 'drain', captureShelfOnRed: cfg.evidenceShelf, reasons: [...stockGuard.redReasons], signal: 'drain-red'}
    } else if (runnerGuard.state === 'red') {
        runway = {...baseRunway, action: 'hold', reasons: [...runnerGuard.reasons], signal: 'hold-runner-pressure'}
    } else if (belowLowWater) {
        runway = {
            ...baseRunway,
            action                : 'refill-from-evidence-shelf',
            capacityAllowsRefill  : true,
            evidenceShelfFirst    : true,
            lowWater              : true,
            needsRefill           : true,
            reasons               : ['below-low-water-non-red'],
            recommendedRefillRange: {max: Math.min(stockGuard.headroomIssues, Math.max(0, cfg.targetMax - readyCount)), min: Math.min(stockGuard.headroomIssues, Math.max(0, cfg.targetMin - readyCount))},
            signal                : 'low-water'
        }
    } else {
        runway = {...baseRunway, action: 'none', capacityAllowsRefill: true, reasons: ['runway-sufficient'], signal: 'healthy'}
    }

    return {
        complete: isComplete, contractVersion: COLD_READY_CONTRACT_VERSION,
        deduplication: {distinctCount: dedup.distinctCount, duplicateCount: dedup.duplicateCount, rawCount: dedup.rawCount},
        excludedIssues: excluded, mutationsPerformed: 0, observedAt, proseBlockerRepairs: repairs,
        readyCount, readyIssues: ready, readyNumbers: ready.map(e => e.number), repository: repoSlug,
        runner: runnerGuard, runway, state: isComplete ? 'complete' : 'unknown', stock: stockGuard,
        unknownIssues: unknown, unknownReasons: [...allUnknown], verifiedReadyCount: ready.length
    }
}

/**
 * @summary Evaluates post-deployment runway health against the observation falsifiers (`>20%` invalid starts or
 * increased contributor response wait trigger adjustment; incomplete or invalid telemetry returns `unknown` and never
 * fabricates success).
 * @param {Object} [options]
 * @param {Number|null} [options.baselineResponseWaitMinutes=null] Comparable baseline response wait in minutes
 * @param {Number|null} [options.currentResponseWaitMinutes=null] Post-deployment response wait in minutes
 * @param {Boolean} [options.incomplete=false] True when observation data is incomplete or unverified
 * @param {Number} options.invalidStartCount Blocked, duplicate, or unclear-repro cold starts
 * @param {Number} [options.maxInvalidStartRatio=COLD_READY_RUNWAY_POLICY.invalidStartEscalationRatio] Escalation ceiling
 * @param {Number} options.promotedCount Total promoted cold-ready issues in the observation window
 * @returns {Object}
 */
export function evaluateRunwayObservation({
    baselineResponseWaitMinutes = null, currentResponseWaitMinutes = null, incomplete = false,
    invalidStartCount, maxInvalidStartRatio = COLD_READY_RUNWAY_POLICY.invalidStartEscalationRatio, promotedCount
} = {}) {
    const validInt  = n => Number.isInteger(n) && n >= 0,
          validWait = n => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= 0),
          bothWaits = baselineResponseWaitMinutes !== null && currentResponseWaitMinutes !== null;

    if (incomplete === true || !validInt(promotedCount) || !validInt(invalidStartCount) || invalidStartCount > promotedCount ||
        !validWait(baselineResponseWaitMinutes) || !validWait(currentResponseWaitMinutes) ||
        (baselineResponseWaitMinutes === null) !== (currentResponseWaitMinutes === null) ||
        typeof maxInvalidStartRatio !== 'number' || !Number.isFinite(maxInvalidStartRatio) || maxInvalidStartRatio < 0) {
        return {
            adjust: null, baselineResponseWaitMinutes: validWait(baselineResponseWaitMinutes) ? baselineResponseWaitMinutes : null,
            contractVersion: COLD_READY_CONTRACT_VERSION, currentResponseWaitMinutes: validWait(currentResponseWaitMinutes) ? currentResponseWaitMinutes : null,
            invalidStartCount: validInt(invalidStartCount) ? invalidStartCount : null, invalidStartRateExceeded: null,
            invalidStartRatio: null, maxInvalidStartRatio, promotedCount: validInt(promotedCount) ? promotedCount : null,
            reasons: ['incomplete-observation'], responseWaitIncreased: null, status: 'unknown'
        }
    }

    const invalidStartRatio        = promotedCount > 0 ? invalidStartCount / promotedCount : null,
          invalidStartRateExceeded = invalidStartRatio !== null ? invalidStartRatio > maxInvalidStartRatio : false,
          responseWaitIncreased    = bothWaits ? currentResponseWaitMinutes > baselineResponseWaitMinutes : null,
          reasons                  = [...(invalidStartRateExceeded ? ['invalid-start-rate-exceeded'] : []), ...(responseWaitIncreased === true ? ['response-wait-increased'] : [])],
          adjust                   = reasons.length > 0;

    return {
        adjust, baselineResponseWaitMinutes, contractVersion: COLD_READY_CONTRACT_VERSION, currentResponseWaitMinutes,
        invalidStartCount, invalidStartRateExceeded, invalidStartRatio, maxInvalidStartRatio, promotedCount,
        reasons, responseWaitIncreased, status: adjust ? 'adjust' : promotedCount === 0 ? 'insufficient-sample' : 'ok'
    }
}

/**
 * @summary Builds a batched GraphQL query fetching all fields required to verify the 6-clause cold-ready predicate
 * for up to `numbers.length` candidate issues in one request.
 * @param {Number[]} numbers Positive issue numbers
 * @returns {String}
 */
export function buildColdReadyCandidatesQuery(numbers) {
    const selections = numbers.map((num, idx) => {
        if (!isPositiveInt(num)) throw new TypeError(`Invalid candidate issue number: ${num}`);
        return `i${idx}: issue(number: ${num}) { databaseId number state body createdAt authorAssociation author { __typename login } ` +
            'labels(first: 50) { pageInfo { hasNextPage } nodes { name } } ' +
            'assignees(first: 20) { pageInfo { hasNextPage } nodes { __typename login ... on User { databaseId } } } ' +
            'blockedBy(first: 20) { totalCount pageInfo { hasNextPage } nodes { number state repository { nameWithOwner isPrivate } } } ' +
            'blocking(first: 10) { totalCount pageInfo { hasNextPage } nodes { number state repository { nameWithOwner isPrivate } labels(first: 20) { nodes { name } } } } ' +
            'closedByPullRequestsReferences(first: 50, includeClosedPrs: false) { pageInfo { hasNextPage } nodes { number state repository { nameWithOwner } author { __typename login } } } ' +
            'comments(last: 50) { pageInfo { hasPreviousPage } nodes { databaseId body createdAt updatedAt authorAssociation author { __typename login ... on User { databaseId } } userContentEdits(last: 20) { pageInfo { hasPreviousPage } nodes { editedAt diff } } } } ' +
            'timelineItems(last: 50, itemTypes: [REOPENED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT]) { pageInfo { hasPreviousPage } nodes { __typename ... on ReopenedEvent { createdAt } ... on AssignedEvent { createdAt assignee { ... on User { login } } } ... on UnassignedEvent { createdAt assignee { ... on User { login } } } } } }'
    });
    return `query ColdReadyCandidates($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { isPrivate ${selections.join(' ')} } }`
}

/**
 * @summary Builds a batched GraphQL query resolving the live `OPEN`, `CLOSED`, or `MERGED` state of referenced issue
 * or pull request numbers extracted from textual blocker phrases.
 * @param {Number[]} numbers Positive issue or pull request numbers
 * @returns {String}
 */
export function buildColdReadyReferenceStatesQuery(numbers) {
    const selections = numbers.map((num, idx) => {
        if (!isPositiveInt(num)) throw new TypeError(`Invalid blocker reference number: ${num}`);
        return `ref_${idx}: issueOrPullRequest(number: ${num}) { __typename ... on Issue { state } ... on PullRequest { state } }`
    });
    return `query ColdReadyReferenceStates($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { isPrivate ${selections.join(' ')} } }`
}

/**
 * @summary Read-only GitHub collector shared by Engine workflows (`claim-responder.yml` `findCandidates`,
 * `merge-comment.yml`) and Brain consumers: paginates curated label queries completely, deduplicates issue IDs,
 * batch-enriches every candidate via GraphQL, resolves referenced textual blocker states in batched `issueOrPullRequest`
 * queries, and evaluates all 6 clauses through {@link evaluateColdReadyRunway}.
 * Performs zero mutations and preserves `unknown` on truncation or read failure.
 * @param {Object} options
 * @param {String|Number} [options.at] Evaluation timestamp
 * @param {Number} [options.batchSize=20] GraphQL batch size per query
 * @param {Object} options.github Octokit REST + GraphQL client
 * @param {String[]} [options.labels=CURATED_LABELS] Curated labels to query sequentially
 * @param {Object|null} [options.logger=null] Optional logger supporting `.warning(msg)`
 * @param {Number} [options.maxSearchPages=10] Maximum search pages per label
 * @param {String} options.owner Repository owner
 * @param {Number} [options.perPage=50] Search items per page
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour claim activation timestamp
 * @param {Set<String>|String[]} [options.privateRepositories] Optional private repository slugs
 * @param {Map|Object} [options.referenceStates] Optional verified states for prose blocker targets
 * @param {String} options.repo Repository name
 * @param {Object} [options.runner] Optional runner pressure telemetry
 * @param {Function|null} [options.search=null] Optional custom search runner `(q, perPage, page) => Promise<searchData>`
 * @param {Object} [options.stock] Optional repository stock counts
 * @param {Boolean} [options.throwOnIncompleteSearch=false] Rethrow search errors/incompleteness (for `merge-comment.yml`)
 * @returns {Promise<ColdReadyRunwayResult>} Result of {@link evaluateColdReadyRunway}
 */
export async function resolveColdReadyCandidates({
    at, batchSize = 20, github, labels = CURATED_LABELS, logger = null, maxSearchPages = 10, owner, perPage = 50,
    policySince = CLAIM_24H_SINCE, privateRepositories, referenceStates, repo, runner, search = null, stock,
    throwOnIncompleteSearch = false
} = {}) {
    const repository = `${owner}/${repo}`, searchPages = [], labelList = Array.isArray(labels) && labels.length > 0 ? labels : CURATED_LABELS,
          failRunway = extra => evaluateColdReadyRunway({at, complete: false, issues: [], policySince, privateRepositories, referenceStates, repository, runner, stock, ...extra});

    for (const label of labelList) {
        const q = `repo:${owner}/${repo} is:issue is:open label:"${label}" no:assignee`, labelItems = [];
        let   expectedTotal = null, truncated = false;

        for (let page = 1; page <= maxSearchPages; page++) {
            let data;
            try {
                data = typeof search === 'function'
                    ? (page === 1 ? await search(q, perPage) : await search(q, perPage, page))
                    : (await github.rest.search.issuesAndPullRequests(page === 1 ? {per_page: perPage, q} : {page, per_page: perPage, q}))?.data
            } catch (error) {
                if (throwOnIncompleteSearch) throw error;
                logger?.warning?.(`Could not list alternative issues: ${error.message}`);
                return failRunway({readError: error})
            }

            if (!data || typeof data !== 'object' || !Array.isArray(data.items) || data.incomplete_results === true) {
                if (throwOnIncompleteSearch) throw new Error(`the search answered incompletely: ${q}`);
                logger?.warning?.(`Could not list alternative issues: incomplete search results for "${label}"`);
                return failRunway({unknownReasons: ['incomplete-results']})
            }

            labelItems.push(...data.items);
            if (Number.isSafeInteger(data.total_count)) {
                expectedTotal = data.total_count;
                if (labelItems.length >= data.total_count) break;
                if (data.items.length === 0 || page >= maxSearchPages) { truncated = true; break }
            } else {
                if (data.items.length < perPage) break;
                if (page >= maxSearchPages) { truncated = true; break }
            }
        }
        searchPages.push({items: labelItems, label, ...(expectedTotal !== null ? {total_count: expectedTotal} : {}), truncated})
    }

    const dedup = deduplicateCuratedIssues(searchPages, {repository});
    if (!dedup.complete) {
        logger?.warning?.(`Cold-ready candidate search incomplete (${dedup.unknownReasons.join(', ')}).`);
        return failRunway({unknownReasons: dedup.unknownReasons})
    }
    if (dedup.issues.length === 0) {
        return evaluateColdReadyRunway({at, complete: true, issues: [], policySince, privateRepositories, referenceStates, repository, runner, stock})
    }
    if (typeof github?.graphql !== 'function') {
        logger?.warning?.('Could not verify cold-ready candidate readiness: GraphQL client unavailable.');
        return failRunway({unknownReasons: ['read-failure']})
    }

    const enriched = [], enrichUnknowns = new Set(), chunkSize = Math.max(1, Number(batchSize) || 20);
    for (let offset = 0; offset < dedup.issues.length; offset += chunkSize) {
        const numbers = dedup.issues.slice(offset, offset + chunkSize).map(item => item.number);
        let   res;
        try {
            res = await github.graphql(buildColdReadyCandidatesQuery(numbers), {owner, repo})
        } catch (error) {
            logger?.warning?.(`Could not verify cold-ready candidates via GraphQL: ${error.message}`);
            return failRunway({readError: error})
        }
        const repoData = res?.repository;
        if (!repoData || typeof repoData !== 'object') { enrichUnknowns.add('incomplete-results'); break }
        for (let idx = 0; idx < numbers.length; idx++) {
            const node = repoData[`i${idx}`];
            if (!node || typeof node !== 'object' || node.number !== numbers[idx]) { enrichUnknowns.add('incomplete-results'); continue }
            enriched.push(normalizeGraphqlColdReadyIssue(node, {repoIsPrivate: repoData.isPrivate === true, repository}))
        }
    }

    const mergedRefStates      = referenceStates instanceof Map
              ? new Map(referenceStates)
              : referenceStates && typeof referenceStates === 'object' ? new Map(Object.entries(referenceStates)) : new Map(),
          resolvedPrivateRepos = new Set(Array.isArray(privateRepositories) || privateRepositories instanceof Set ? [...privateRepositories].map(lower) : []),
          pendingRefsByRepo    = new Map();

    for (const item of enriched) {
        if (!item || typeof item.body !== 'string') continue;
        const itemRepo  = normalizeRepoSlug(item.repository) || repository,
              nativeSet = new Set(
                  (Array.isArray(item.blockedBy) ? item.blockedBy : [])
                      .filter(b => b && isPositiveInt(b.number) && ['open', 'closed'].includes(lower(b.state)))
                      .map(b => issueRefKey(normalizeRepoSlug(b.repository) || itemRepo, b.number))
              );
        for (const ref of detectProseBlockers(item.body, {excludeNumber: item.number, repository: itemRepo})) {
            const targetRepo = ref.repository || itemRepo;
            if (!targetRepo) continue;
            const key = issueRefKey(targetRepo, ref.number);
            if (nativeSet.has(key) || lookupReferenceState(mergedRefStates, targetRepo, ref.number) !== null) continue;
            const repoKey = lower(targetRepo);
            if (!pendingRefsByRepo.has(repoKey)) pendingRefsByRepo.set(repoKey, {numbers: new Set(), repository: targetRepo});
            pendingRefsByRepo.get(repoKey).numbers.add(ref.number)
        }
    }

    const refChunkSize = Math.max(chunkSize, 50);
    for (const {numbers: refSet, repository: targetRepo} of pendingRefsByRepo.values()) {
        const [refOwner, refRepo] = targetRepo.split('/'),
              refNumbers          = [...refSet].sort((a, b) => a - b);
        for (let offset = 0; offset < refNumbers.length; offset += refChunkSize) {
            const batch = refNumbers.slice(offset, offset + refChunkSize);
            let   refRes;
            try {
                refRes = await github.graphql(buildColdReadyReferenceStatesQuery(batch), {owner: refOwner, repo: refRepo})
            } catch (error) {
                logger?.warning?.(`Could not resolve prose blocker references for ${targetRepo} via GraphQL: ${error.message}`);
                break
            }
            const refRepoData = refRes?.repository;
            if (!refRepoData || typeof refRepoData !== 'object') continue;
            if (refRepoData.isPrivate === true) { resolvedPrivateRepos.add(lower(targetRepo)); continue }
            for (let idx = 0; idx < batch.length; idx++) {
                const node = refRepoData[`ref_${idx}`],
                      st   = typeof node?.state === 'string' ? node.state.toUpperCase() : '';
                if (['OPEN', 'CLOSED', 'MERGED'].includes(st)) mergedRefStates.set(issueRefKey(targetRepo, batch[idx]), st)
            }
        }
    }

    const projection = evaluateColdReadyRunway({
        at, complete: enrichUnknowns.size === 0, issues: enriched, policySince,
        privateRepositories: resolvedPrivateRepos, referenceStates: mergedRefStates,
        repository, requireCompleteEvidence: true, runner, stock, unknownReasons: [...enrichUnknowns]
    });
    return {...projection, deduplication: {distinctCount: dedup.distinctCount, duplicateCount: dedup.duplicateCount, rawCount: dedup.rawCount}}
}

/**
 * @summary A contributor's standing at `count` merged pull requests.
 * @param {Number} count
 * @returns {{rung: Object|null, next: Object|null, remaining: Number|null}} `rung` is null below one merge; `next` and
 * `remaining` are null at the top rung.
 */
export function standing(count) {
    const merged = Math.max(0, Math.floor(Number(count) || 0));
    let   rung   = null;

    for (const entry of RUNGS) {
        if (merged < entry.merges) {
            return {rung, next: entry, remaining: entry.merges - merged}
        }

        rung = entry
    }

    return {rung, next: null, remaining: null}
}

/**
 * @summary The number of curated claims a contributor can hold in this repository at their standing.
 * @param {Number} count Merged pull requests across the organisation.
 * @returns {Number} Two from the returning rung; otherwise one.
 */
export function claimLimit(count) {
    return Number.isSafeInteger(count) && count >= RETURNING_AT ? 2 : 1
}

/**
 * @summary Reports whether an error is GitHub Search rejecting an unsearchable author with HTTP 422.
 * @param {Error|Object|null|undefined} error
 * @returns {Boolean}
 */
export function isUnsearchableUserError(error) {
    if (Number(error?.status ?? error?.response?.status) !== 422) {
        return false
    }

    if (String(error?.message || '').toLowerCase().includes('cannot be searched')) {
        return true
    }

    const errors = error?.response?.data?.errors;

    return Array.isArray(errors) && errors.some(entry =>
        entry?.resource === 'Search' &&
        entry?.field === 'q' &&
        entry?.code === 'invalid' &&
        String(entry?.message || '').toLowerCase().includes('cannot be searched')
    )
}

/**
 * @summary Counts merged pull requests in a list of issue/PR items, optionally strictly before `mergedBeforeMs`.
 * @param {Object[]} items
 * @param {Object} [options]
 * @param {Number|null} [options.mergedBeforeMs=null]
 * @returns {Number}
 * @throws {TypeError} When `mergedBeforeMs` is neither null nor a finite timestamp
 */
export function countMergedPrItems(items, {mergedBeforeMs = null} = {}) {
    if (mergedBeforeMs !== null && !Number.isFinite(mergedBeforeMs)) {
        throw new TypeError(`mergedBeforeMs must be null or a finite timestamp, got ${mergedBeforeMs}`)
    }

    let count = 0;

    for (const item of Array.isArray(items) ? items : []) {
        const mergedAt = Date.parse(item?.pull_request?.merged_at);

        if (Number.isFinite(mergedAt) && (mergedBeforeMs === null || mergedAt < mergedBeforeMs)) {
            count++
        }
    }

    return count
}

/**
 * @summary Counts an author's merged pull requests across public repositories in an organisation, falling back to a
 * bounded public repository scan when GitHub Search rejects the account with HTTP 422.
 * @param {Object} options
 * @param {Object} options.github Octokit REST client with `rest` and `paginate`
 * @param {String} [options.owner='neomjs'] Organisation login
 * @param {String} options.login Contributor login
 * @param {Number|null} [options.mergedBeforeMs=null] Optional exclusive upper bound in epoch ms
 * @param {Object|null} [options.logger=null] Optional logger supporting `.info(message)`
 * @param {Boolean} [options.requireExplicitComplete=false] Require `incomplete_results === false` on Search responses
 * @param {Number} [options.concurrency=5] Maximum concurrent repository scans on fallback
 * @returns {Promise<{count: Number, via: String}>}
 * @throws {TypeError} When `login` or `mergedBeforeMs` is invalid
 */
export async function resolveOrgMergedPrCount({
    github,
    owner = 'neomjs',
    login,
    mergedBeforeMs = null,
    logger = null,
    requireExplicitComplete = false,
    concurrency = 5
} = {}) {
    if (typeof login !== 'string' || !login.trim()) {
        throw new TypeError(`login must be a non-empty string, got ${login}`)
    }
    if (mergedBeforeMs !== null && !Number.isFinite(mergedBeforeMs)) {
        throw new TypeError(`mergedBeforeMs must be null or a finite timestamp, got ${mergedBeforeMs}`)
    }

    // The UTC stamp ends in Z: a `+00:00` offset reaches Search as a space, and the count reads zero
    const
        stamp = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        q     = `org:${owner} is:public is:pr is:merged author:${login}`
            + (mergedBeforeMs === null ? '' : ` merged:<${stamp(mergedBeforeMs)}`);

    try {
        const {data} = await github.rest.search.issuesAndPullRequests({q, per_page: 1});

        if (!data || typeof data !== 'object') {
            throw new Error('merged pull request count is incomplete or invalid')
        }
        if (data.incomplete_results === true) {
            throw new Error(`the search answered incompletely: ${q}`)
        }
        if (requireExplicitComplete && data.incomplete_results !== false) {
            throw new Error('merged pull request count is incomplete or invalid')
        }
        if (!Number.isSafeInteger(data.total_count) || data.total_count < 0) {
            throw new Error('merged pull request count is incomplete or invalid')
        }

        return {count: data.total_count, via: 'search'}
    } catch (error) {
        if (!isUnsearchableUserError(error)) {
            throw error
        }

        logger?.info?.(`Search rejected author:${login} with 422; falling back to public repository scan across ${owner}.`);

        const repos = await github.paginate(github.rest.repos.listForOrg, {org: owner, type: 'public', per_page: 100});

        if (!Array.isArray(repos)) {
            throw new Error(`could not list public repositories for ${owner}`)
        }

        const publicRepos = repos.filter(entry => entry && entry.private !== true && typeof entry.name === 'string' && entry.name);

        if (publicRepos.length === 0) {
            return {count: 0, via: 'repo-scan'}
        }

        const
            workers     = Math.max(1, Math.min(Number(concurrency) || 5, publicRepos.length)),
            targetLogin = login.toLowerCase();
        let
            count = 0,
            index = 0;

        const scanWorker = async () => {
            while (index < publicRepos.length) {
                const repoEntry = publicRepos[index++];

                try {
                    const closedItems = await github.paginate(github.rest.issues.listForRepo, {
                        owner,
                        repo    : repoEntry.name,
                        creator : login,
                        state   : 'closed',
                        per_page: 100
                    });
                    count += countMergedPrItems(closedItems, {mergedBeforeMs})
                } catch (err) {
                    if (Number(err?.status ?? err?.response?.status) === 410 && github.rest.pulls?.list) {
                        const closedPrs = await github.paginate(github.rest.pulls.list, {
                            owner,
                            repo    : repoEntry.name,
                            state   : 'closed',
                            per_page: 100
                        });

                        for (const pr of Array.isArray(closedPrs) ? closedPrs : []) {
                            if (String(pr?.user?.login || '').toLowerCase() === targetLogin) {
                                const mergedAt = Date.parse(pr?.merged_at);

                                if (Number.isFinite(mergedAt) && (mergedBeforeMs === null || mergedAt < mergedBeforeMs)) {
                                    count++
                                }
                            }
                        }
                        continue
                    }

                    throw err
                }
            }
        };

        await Promise.all(Array.from({length: workers}, scanWorker));

        return {count, via: 'repo-scan'}
    }
}

/**
 * @summary The folder of an account's badge: the login in lowercase, then GitHub's numeric account id, which decides,
 * because a changed login is free for anyone to claim.
 * @param {String} login
 * @param {Number|String} id
 * @returns {String}
 * @throws {TypeError} For a login GitHub would not issue or an id that is not a number, so no line ever points at a
 * folder the badge generator refuses to write
 */
export function badgeFolder(login, id) {
    if (!/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(String(login)) || !/^\d+$/.test(String(id))) {
        throw new TypeError(`no badge folder for login ${login} and id ${id}`)
    }

    return `${String(login).toLowerCase()}-${id}`
}

/**
 * @summary The line a contributor pastes to show their badge. It never changes while the rung does: the image shows the
 * current rung, the link leads to the account's record, and the alt text names no rung.
 * @param {String} login
 * @param {Number|String} id
 * @param {String} [form='card'] `card`, `plate` or `medal`
 * @returns {String}
 */
export function badgeLine(login, id, form = 'card') {
    const url = `${BADGE_ROOT}/${badgeFolder(login, id)}/`;

    return `<a href="${url}"><img src="${url}${form}.svg" alt="Neo.mjs contributor"></a>`
}

/**
 * @summary The folder under `badges/` for a merged pull request's page: the account's {@link badgeFolder}, then the
 * repository name in lowercase and pull request number (`<login>-<id>/<repository>-<number>`).
 * @param {String} login
 * @param {Number|String} id
 * @param {String} repository Alphanumeric-bounded repository name within the organisation without `..` (e.g. `neo`,
 * `neo-agent-skills`, `neo.mjs`; leading-dot names like `.github` are refused so no hidden folder is written)
 * @param {Number|String} number Positive pull request number
 * @returns {String}
 * @throws {TypeError} When the account fails {@link badgeFolder}, `repository` is not an alphanumeric-bounded plain
 * path segment without `..`, or `number` is not a positive integer
 */
export function mergePageFolder(login, id, repository, number) {
    const
        account   = badgeFolder(login, id),
        validRepo = typeof repository === 'string' && /^[a-z\d](?:[a-z\d._-]*[a-z\d])?$/i.test(repository) && !repository.includes('..'),
        validNum  = (typeof number === 'number' && Number.isSafeInteger(number) && number > 0) ||
            (typeof number === 'string' && /^[1-9]\d*$/.test(number));

    if (!validRepo || !validNum) {
        throw new TypeError(`no merge page folder for repository ${repository} and number ${number}`)
    }

    return `${account}/${repository.toLowerCase()}-${number}`
}

/**
 * @summary The public URL of a merged pull request's page under {@link BADGE_ROOT}, with the trailing slash.
 * @param {String} login
 * @param {Number|String} id
 * @param {String} repository Alphanumeric-bounded repository name within the organisation without `..`
 * @param {Number|String} number Positive pull request number
 * @returns {String}
 * @throws {TypeError} When any argument fails {@link mergePageFolder} validation
 */
export function mergePageUrl(login, id, repository, number) {
    return `${BADGE_ROOT}/${mergePageFolder(login, id, repository, number)}/`
}

/**
 * @summary Reports whether a merge timestamp qualifies for a merge page under `since`. Accepts only explicit ISO-8601
 * timestamps with timezone (`Z` or `±HH:MM`) or finite epoch milliseconds (rejecting calendar rollovers and ambiguous
 * non-ISO dates). Returns `false` while `since` is `null` or `mergedAt` is absent/invalid; throws on an invalid
 * non-null `since` so a cutover typo cannot silently switch merge pages off.
 * @param {String|Number|null|undefined} mergedAt Explicit ISO-8601 timestamp with timezone or finite epoch milliseconds
 * @param {String|Number|null} [since=MERGE_PAGES_SINCE] Cutover timestamp (explicit ISO-8601 with timezone or finite
 * epoch milliseconds), or `null` when off
 * @returns {Boolean}
 * @throws {TypeError} When `since` is non-null and not a valid ISO-8601 timestamp with timezone or finite epoch ms
 */
export function hasMergePage(mergedAt, since = MERGE_PAGES_SINCE) {
    if (since === null) return false;
    const sinceMs = parseStrictIsoMs(since);
    if (!Number.isFinite(sinceMs)) throw new TypeError(`since must be null, a valid ISO-8601 timestamp with timezone, or finite epoch ms, got ${since}`);
    const mergedMs = parseStrictIsoMs(mergedAt);
    return Number.isFinite(mergedMs) && mergedMs >= sinceMs
}

/**
 * @summary The accounts that asked for no badge, from the text of `badges/optout.json` in `neomjs/pages`: a JSON array
 * of numeric account ids, for which the badge generator writes no folder.
 * @param {String} text
 * @returns {Number[]|null} null for anything else, which {@link decideMergeComment} reads as unknown
 */
export function parseOptOut(text) {
    try {
        const ids = JSON.parse(text);

        return Array.isArray(ids) && ids.every(Number.isInteger) ? ids : null
    } catch {
        return null
    }
}

/**
 * @summary Up to two cold-ready open curated issues to suggest after a merge, filtered and deduplicated through the
 * canonical {@link evaluateColdReadyRunway} predicate. An issue that shares a domain label with the merged work comes
 * first, and that label is its reason; curated, type, and `ai` labels never count. The order is rotated by `seed`, so
 * two contributors merged in the same hour are not sent to one issue.
 * @param {Object} options
 * @param {String|Number} [options.at] Evaluation timestamp for claim freshness
 * @param {Object[]} [options.candidates=[]] Curated candidate issues: `number`, `labels`, plus optional full cold-ready fields
 * @param {String[]} [options.closedLabels=[]] The labels of the issues the pull request closed
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour claim activation timestamp
 * @param {Map|Object} [options.referenceStates] Verified open/closed/merged states for prose blocker targets
 * @param {String} [options.repository=''] Target `owner/name`
 * @param {Boolean} [options.requireCompleteEvidence=false] Fail closed on omitted deep fields (true for full checks)
 * @param {String} [options.seed=''] The author's login
 * @returns {{number: Number, reason: String|null}[]}
 */
export function nextIssues({
    at, candidates = [], closedLabels = [], policySince = CLAIM_24H_SINCE, referenceStates, repository = '',
    requireCompleteEvidence = false, seed = ''
}) {
    const projection = evaluateColdReadyRunway({at, issues: candidates, policySince, referenceStates, repository, requireCompleteEvidence}),
          shared     = new Set(closedLabels.filter(label => !GENERIC_LABELS.has(label))),
          reasons    = new Map(projection.readyIssues.map(issue => [issue.number, issue.labels.find(label => shared.has(label)) || null])),
          rotated    = pickAlternatives({candidates: [...reasons.keys()], count: reasons.size, seed});

    return [...rotated.filter(number => reasons.get(number)), ...rotated.filter(number => !reasons.get(number))]
        .slice(0, 2)
        .map(number => ({number, reason: reasons.get(number)}))
}

/**
 * @summary The invitation for a pull request that changed `paths` in the repository at `repoUrl`: the Engine's own
 * paths invite its author to explore the examples or build an app; anything else, a sibling repository's app included, to take the
 * agents' working rules along.
 * @param {String[]} [paths=[]]
 * @param {String}   [repoUrl=ENGINE_REPO] e.g. `https://github.com/neomjs/neo-agent-institution`
 * @returns {String}
 */
export function invitation(paths = [], repoUrl = ENGINE_REPO) {
    return repoUrl === ENGINE_REPO && paths.some(file => ENGINE_PATHS.some(prefix => String(file).startsWith(prefix)))
        ? INVITATIONS.engine
        : INVITATIONS.skills
}

/**
 * @summary The hidden marker a merge comment carries, so a re-run never comments on the same pull request twice.
 * @param {Number} number
 * @returns {String}
 */
export function mergeMarker(number) {
    return `${MARKER_PREFIX}#${number} -->`
}

/**
 * @summary The hidden marker of the one-time note that told earlier contributors of their standing and their badge
 * when the badges went live. Those notes stay on their pull requests, and {@link decideMergeComment} posts nothing
 * underneath one.
 * @param {Number} number
 * @returns {String}
 */
export function headsUpMarker(number) {
    return `${HEADS_UP_PREFIX}#${number} -->`
}

/**
 * @summary The comments a bot posted with `marker`. Only a bot-authored marker counts: anyone can paste the text, and
 * a pasted one must not silence a comment.
 * @param {Object[]} comments
 * @param {String} marker
 * @returns {Object[]}
 * @private
 */
function botMarked(comments, marker) {
    return comments.filter(comment => comment.user?.type === 'Bot' && String(comment.body || '').includes(marker))
}

/**
 * @summary The badge URL a merge comment may offer. The launch date, opt-out list and valid account identity govern
 * eligibility; the workflow separately observes whether Pages has written the folder.
 * @param {Object} pullRequest
 * @param {String|null} badgesSince
 * @param {Number[]|null} optOut
 * @returns {String|null}
 * @private
 */
function eligibleBadgeUrl(pullRequest, badgesSince, optOut) {
    const eligible = Boolean(badgesSince) && Date.parse(pullRequest.merged_at) >= Date.parse(badgesSince) &&
        Array.isArray(optOut) && !optOut.includes(Number(pullRequest.user.id));

    if (!eligible) return null;

    try {
        return `${BADGE_ROOT}/${badgeFolder(pullRequest.user.login, pullRequest.user.id)}/`
    } catch {
        return null
    }
}

/**
 * @summary Extracts `owner/repo` from a GitHub repository URL, or empty string when malformed.
 * @param {String} repoUrl
 * @returns {String}
 * @private
 */
function repositorySlug(repoUrl) {
    if (typeof repoUrl !== 'string' || !repoUrl.trim()) return '';

    try {
        const parsed = new URL(repoUrl);
        if (parsed.search || parsed.hash) return '';
        const segments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
        return segments.length === 2 ? `${segments[0]}/${segments[1]}` : ''
    } catch {
        return ''
    }
}

/**
 * @summary Extracts the plain repository name segment from a GitHub repository URL (`https://github.com/<owner>/<repo>`),
 * returning null for malformed URLs, extra path segments, queries or fragments.
 * @param {String} repoUrl
 * @returns {String|null}
 * @private
 */
function repositoryName(repoUrl) {
    const slug = repositorySlug(repoUrl);

    return slug ? slug.split('/')[1] : null
}

/**
 * @summary The merge-page URL a merge comment may hand over, matching `neomjs/pages/badges/generate.mjs`: requires
 * badge eligibility (`BADGES_SINCE`, readable opt-out list excluding the author, valid account folder), a merge at or
 * after `mergePagesSince`, and a repository name accepted by {@link mergePageFolder}.
 * @param {Object} pullRequest
 * @param {String|null} badgeUrl Result of {@link eligibleBadgeUrl}
 * @param {String|null} mergePagesSince
 * @param {String} repoUrl
 * @returns {String|null}
 * @private
 */
function eligibleMergePageUrl(pullRequest, badgeUrl, mergePagesSince, repoUrl) {
    const eligible = hasMergePage(pullRequest.merged_at, mergePagesSince);

    if (!eligible || !badgeUrl) {
        return null
    }

    const repository = repositoryName(repoUrl);

    if (!repository) {
        return null
    }

    try {
        return mergePageUrl(pullRequest.user.login, pullRequest.user.id, repository, pullRequest.number)
    } catch {
        return null
    }
}

/**
 * @summary The standing line: the rung, the count and what the next rung needs.
 * @param {Number} count At least one
 * @returns {String}
 * @private
 */
function renderStanding(count) {
    const {rung, next, remaining} = standing(count);

    return `**Standing:** ${rung.name} (${count} merged).${next ? ` ${remaining} more reach ${next.name}.` : ''}`
}

/**
 * @summary The first-merge paragraph with the card's line and when its address can be used.
 * @param {Object} user `login`, `id`
 * @param {String} url The eligible account's badge URL
 * @param {Boolean} folderWritten Whether Pages has written the folder on main
 * @returns {String}
 * @private
 */
function renderBadge({login, id}, url, folderWritten) {
    const description = folderWritten
        ? `is at ${url} with three forms to choose from. The card's line:`
        : `is written by a scheduled run that has not counted this merge yet. From then on it is at ${url} in three forms to choose from, and the card's line shows it:`;

    return `**Your badge**, if you would like to show it, ${description}\n\`${badgeLine(login, id)}\``
}

/**
 * @summary The merge-page line naming where this merge's own page will live after the next scheduled badge run.
 * Never presents the page as existing yet and never promises a duration.
 * @param {String} url The eligible merge page URL
 * @returns {String}
 * @private
 */
function renderMergePage(url) {
    return `**This merge's page** is written by the next scheduled badge run; from then on it is at ${url}.`
}

/**
 * @summary The "Next" paragraph: one or two issues, each with its reason, and the full curated list.
 * @param {{number: Number, reason: String|null}[]} issues From {@link nextIssues}
 * @param {String} repoUrl
 * @returns {String}
 * @private
 */
function renderNext(issues, repoUrl) {
    const
        query = `is:issue is:open no:assignee -linked:pr label:${CURATED_LABELS.map(label => `"${label}"`).join(',')}`,
        list  = `[The full list](${repoUrl}/issues?q=${encodeURIComponent(query)})`,
        refs  = issues.map(({number, reason}) => `#${number}${reason ? ` (also \`${reason}\`)` : ''}`);

    return refs.length > 1
        ? `**Next, if you want one:** ${refs[0]} and ${refs[1]} are open and unclaimed; a comment on either claims it. ${list} has more if both are taken by then.`
        : `**Next, if you want one:** ${refs[0]} is open and unclaimed; a comment on it claims it. ${list} has more if it is taken by then.`
}

/**
 * @summary A copyable prompt for an empty Engine queue. Exposure to the prompt
 * does not claim an issue or create a ticket.
 * @returns {String}
 * @private
 */
function renderEngineNextWithoutIssues() {
    return [
        '**Next, if you want one:** No unclaimed curated Engine issues were found. Pass this to your coding agent:',
        '',
        '```text',
        'Help me find my next Neo Engine contribution. Use the Neo agent skills:',
        '- For a verified bug or a bounded enhancement, use ticket-create. Check for duplicates and show me the proposed ticket before filing.',
        '- For an epic-scale idea, use ideation-sandbox. Start in Ideas, and fold feedback into the Discussion body as the proposal changes.',
        '- If I have no idea yet, ask which part of Neo I want to explore. Use tech-debt-radar to look for one small, evidenced improvement. If nothing holds up, stop.',
        'Let me choose what to pursue. If we file a ticket, wait for a Neo maintainer to triage it and assign it to me. Do not start implementation before then.',
        '```'
    ].join('\n')
}

/**
 * @summary The comment for a merged pull request, or null when it gets none: not merged, a bot or team author, or a
 * bot-authored merge or heads-up marker already on it.
 *
 * The first merge and each new rung get the full form: thanks, standing, the portfolio offer, next issues, an
 * invitation and a star. A
 * merge between rungs gets standing and next issues. The first eligible merge introduces the badge. Later merges
 * link the record once Pages has written its folder. Eligible merges at or after {@link MERGE_PAGES_SINCE} also hand
 * over the address where this merge's page will appear after the next scheduled badge run. An unread opt-out list
 * suppresses all badge and merge-page words.
 * @param {Object} options
 * @param {Object} options.pullRequest REST shape: `number`, `merged`, `merged_at`, `author_association`, `user.login`,
 * `user.id`, `user.type`
 * @param {Number} options.mergedBefore The author's merged pull requests before this one
 * @param {Object[]} [options.comments=[]] The pull request's comments
 * @param {String|Number} [options.at] Evaluation timestamp for candidate cold-ready claim freshness
 * @param {Object[]} [options.candidates=[]] See {@link nextIssues}
 * @param {Boolean} [options.candidatesComplete=true] False when candidate discovery was incomplete/unknown (omits next line rather than falsely reporting 0 issues)
 * @param {String[]} [options.closedLabels=[]] See {@link nextIssues}
 * @param {String[]} [options.paths=[]] The files the pull request changed
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour claim activation timestamp
 * @param {Map|Object} [options.referenceStates] Verified open/closed/merged states for prose blocker targets
 * @param {String} options.repoUrl e.g. `https://github.com/neomjs/neo`, which also picks the {@link invitation}
 * @param {Boolean} [options.requireCompleteEvidence=false] Fail closed on omitted candidate evidence
 * @param {String|null} [options.badgesSince=BADGES_SINCE]
 * @param {String|null} [options.mergePagesSince=MERGE_PAGES_SINCE]
 * @param {Boolean} [options.folderWritten=false] Whether the workflow found the account's badge folder on Pages main
 * @param {Number[]|null} [options.optOut=null] The ids on the Pages opt-out list (see {@link parseOptOut}), or null
 * while it is unread
 * @returns {{body: String}|null}
 * @throws {TypeError} When `mergedBefore` is not a count, so the workflow warns instead of posting a wrong standing
 */
export function decideMergeComment({
    at, badgesSince = BADGES_SINCE, candidates = [], candidatesComplete = true, closedLabels = [], comments = [],
    folderWritten = false, mergedBefore, mergePagesSince = MERGE_PAGES_SINCE, optOut = null, paths = [],
    policySince = CLAIM_24H_SINCE, pullRequest, referenceStates, repoUrl, requireCompleteEvidence = false
}) {
    if (!pullRequest?.merged || !isOutsideHuman(pullRequest)) return null;

    const marker = mergeMarker(pullRequest.number);

    // Under a heads-up, a later dispatch would thank for a merge its author was already told of
    if ([marker, headsUpMarker(pullRequest.number)].some(either => botMarked(comments, either).length > 0)) return null;
    if (!Number.isInteger(mergedBefore) || mergedBefore < 0) throw new TypeError(`mergedBefore must be a count, got ${mergedBefore}`);

    const count        = mergedBefore + 1,
          atRung       = RUNGS.some(entry => entry.merges === count),
          evalAt       = at ?? (Number.isFinite(parseStrictIsoMs(pullRequest.merged_at)) ? pullRequest.merged_at : new Date().toISOString()),
          suggested    = candidatesComplete === false ? [] : nextIssues({at: evalAt, candidates, closedLabels, policySince, referenceStates, repository: repositorySlug(repoUrl), requireCompleteEvidence, seed: pullRequest.user.login}),
          standingLine = renderStanding(count) + (count === RETURNING_AT ? ' You can now hold two curated claims at once in this repository.' : ''),
          nextLine     = candidatesComplete === false ? null : suggested.length > 0 ? renderNext(suggested, repoUrl) : repoUrl === ENGINE_REPO ? renderEngineNextWithoutIssues() : null,
        badgeUrl       = eligibleBadgeUrl(pullRequest, badgesSince, optOut),
        writtenUrl     = folderWritten === true ? badgeUrl : null,
        mergePageHref  = eligibleMergePageUrl(pullRequest, badgeUrl, mergePagesSince, repoUrl),
        mergePageLine  = mergePageHref ? renderMergePage(mergePageHref) : null;

    const paragraphs = atRung ? [
        count === 1
            ? 'Merged. Thank you: this is your first merged pull request in Neo.mjs.'
            : `Merged. Thank you: that makes ${count} merged pull requests of yours in Neo.mjs.`,
        standingLine,
        count === 1 && badgeUrl ? renderBadge(pullRequest.user, badgeUrl, Boolean(writtenUrl))
            : writtenUrl && `**Your badge** at ${writtenUrl} shows the new rung once a scheduled run has counted this merge.`,
        mergePageLine,
        PORTFOLIO_INVITATION,
        nextLine,
        invitation(paths, repoUrl),
        'Your contribution is now part of Neo’s public record; a GitHub star is an optional way to help more developers, agents and potential clients discover the project and the people building it, including you.'
    ] : [
        `Merged. ${standingLine}` + (writtenUrl ? ` Your record and badge: ${writtenUrl}` : ''),
        mergePageLine,
        nextLine
    ];

    return {body: [...paragraphs.filter(Boolean), marker].join('\n\n')}
}
