/**
 * @module buildScripts/util/contributorPolicy
 * @summary Reads and validates the public `neomjs/pages` contributor policy, regulars, and paused lists, evaluates
 * per-account standing, `policy.since` activation, and unexpired accepted-claim ownership (`hasAcceptedIssueClaim`),
 * and encodes/decodes the canonical `neo-claim:v1` `kind: "pr-admission"` transition wire marker.
 *
 * @description Shared by `buildScripts/util/contributorThroughput.mjs`, `buildScripts/util/heldPullRequest.mjs`,
 * `buildScripts/util/releaseHeldRuns.mjs`, `.github/workflows/claim-responder.yml`,
 * `.github/workflows/release-held-runs.yml`, and `.github/workflows/merge-comment.yml`.
 *
 * - **Public source of truth (`neomjs/pages` `main`):**
 *   - `contributors/policy.json`: single source for `since`, `maxTicketsPerDay`, `maxOpenTickets`,
 *     `maxReleasedPushesPerDay`, `heldPrAutoCloseDays`, `maxRefusalsPerDay`, `goodFirstIssueMaxMerges`,
 *     `offeredLabels`, and `protectedFiles`.
 *   - `contributors/regulars.json`: numeric GitHub account IDs (`since <= now < until`, max 1 year) that skip only
 *     the two shared limits of three (`maxTicketsPerDay`, `maxOpenTickets`).
 *   - `contributors/paused.json`: numeric GitHub account IDs (`since <= now`) that receive no automatic claim or
 *     admission until lifted by a maintainer.
 * - **Fail-closed contract:** unreadable or invalid `policy.json` or `paused.json` fails closed (`complete: false`),
 *   so unknown never means free. Unreadable or invalid `regulars.json` logs a warning and falls back to ordinary
 *   limits (`regulars: []`, `regularsFallback: true`). If an account ID appears in both lists, `paused` always wins.
 * - **Canonical `pr-admission` wire contract (`neo-claim:v1`):**
 *   `<!-- neo-claim:v1 {"kind":"pr-admission","repo":"owner/name","pr":123,"actorId":12345,"outcome":"held","handledCommandId":null,"reviewAfter":"2027-01-02T12:00:00.000Z"} -->`
 *   Readers derive `admissionId` from the admitted transition comment's REST `comment.id` (`null` for `held`); the
 *   latest valid `github-actions[bot]` record matching `repo`, `pr`, and `actorId` in creation order wins.
 *
 * Imports ONLY `./claimResponse.mjs` so `claimResponse.mjs` and `contributorStanding.mjs` retain zero new outgoing
 * imports for standalone `neomjs/pages` checkouts.
 */

import {
    CLAIM_24H_SINCE,
    CLAIM_WINDOW_HOURS,
    LEGACY_CLAIM_WINDOW_DAYS,
    REPO_PATTERN,
    claimRecords,
    curatedLabel,
    evaluateClaimState,
    evaluatePullRequestQualification,
    hasUnassignedAfter,
    hasWithdrawalAfter,
    isClaimReply,
    isPositiveInt,
    isWithdrawal,
    isWithdrawnOutsideAssignee,
    isWorkflowBotComment,
    latestReopenEpochMs,
    lower,
    openPrsBy,
    parseFiniteExtension,
    parseStrictIsoMs,
    refusedClaim,
    replyFooter,
    replyMarker,
    resolvePolicySinceMs,
    sortByCreation
} from './claimResponse.mjs';

/**
 * Default GitHub owner hosting the public contributor policy files.
 * @member {String} CONTRIBUTOR_POLICY_OWNER
 */
export const CONTRIBUTOR_POLICY_OWNER = 'neomjs';

/**
 * Default GitHub repository hosting the public contributor policy files.
 * @member {String} CONTRIBUTOR_POLICY_REPO
 */
export const CONTRIBUTOR_POLICY_REPO = 'pages';

/**
 * Default Git ref hosting the public contributor policy files.
 * @member {String} CONTRIBUTOR_POLICY_REF
 */
export const CONTRIBUTOR_POLICY_REF = 'main';

/**
 * Canonical repository-relative paths under `neomjs/pages` for the three public contributor policy files.
 * @member {Object} CONTRIBUTOR_POLICY_FILES
 */
export const CONTRIBUTOR_POLICY_FILES = Object.freeze({
    paused  : 'contributors/paused.json',
    policy  : 'contributors/policy.json',
    regulars: 'contributors/regulars.json'
});

/**
 * Canonical ISO-8601 UTC activation timestamp for the reconciled outside-contributor rules.
 * @member {String} DEFAULT_POLICY_SINCE
 */
export const DEFAULT_POLICY_SINCE = '2026-12-29T00:00:00Z';

/**
 * HTML marker embedded in workflow-bot held notices whose next step belongs to maintainers (`closed-target`,
 * `uncurated-target`, `unknown`, `paused`) so `decideHeldExpiry` never runs the 7-day silence clock on our wait.
 * @member {String} HELD_WAIT_MAINTAINER_MARKER
 */
export const HELD_WAIT_MAINTAINER_MARKER = '<!-- neo-held-wait:maintainer -->';

const
    HOUR_MS                      = 60 * 60 * 1000,
    DAY_MS                       = 24 * HOUR_MS,
    LEGACY_PROMISE_TEXT          = 'reserves this issue for 3 days',
    MAINTAINER_WAIT_HOLD_REASONS = new Set(['closed-target', 'paused', 'uncurated-target', 'unknown']),
    MAX_REASON_LENGTH            = 240,
    UNCURATED_PREFIX             = '<!-- claim-responder:uncurated:@',
    DEFAULT_MAX_TICKETS_PER_DAY  = 3,
    DEFAULT_MAX_OPEN_TICKETS     = 3,
    DEFAULT_GFI_MAX_MERGES       = 5,
    POLICY_INT_KEYS              = Object.freeze([
        'maxTicketsPerDay',
        'maxOpenTickets',
        'maxReleasedPushesPerDay',
        'heldPrAutoCloseDays',
        'maxRefusalsPerDay',
        'goodFirstIssueMaxMerges'
    ]),
    POLICY_ARRAY_KEYS = Object.freeze([
        'offeredLabels',
        'protectedFiles'
    ]);

/**
 * @summary Checks whether `value` is a non-null plain object (not an array).
 * @param {*} value
 * @returns {Boolean}
 * @private
 */
function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * @summary Checks whether `value` is a non-empty GitHub handle string with no whitespace.
 * @param {*} value
 * @returns {Boolean}
 * @private
 */
function isHandle(value) {
    return typeof value === 'string' && value.length > 0 && !/\s/.test(value)
}

/**
 * @summary Checks whether `value` is a valid `https://` URL string.
 * @param {*} value
 * @returns {Boolean}
 * @private
 */
function isHttpsUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' && parsed.hostname.length > 0
    } catch {
        return false
    }
}

/**
 * @summary Parses JSON text or passes through an already-parsed value.
 * @param {*} input
 * @param {String} label
 * @returns {{error: String|null, value: *}}
 * @private
 */
function decodeJsonInput(input, label) {
    if (typeof input !== 'string') return {error: null, value: input};
    try {
        return {error: null, value: JSON.parse(input)}
    } catch (error) {
        return {error: `${label}: invalid JSON (${error.message})`, value: null}
    }
}

/**
 * @summary Parses and validates `contributors/policy.json` against the `neomjs/pages` schema.
 * @param {String|Object} input Raw JSON text or parsed policy object
 * @returns {{errors: String[], ok: Boolean, policy: Object|null}}
 */
export function parseContributorPolicy(input) {
    const decoded = decodeJsonInput(input, 'policy.json');
    if (decoded.error) return {errors: [decoded.error], ok: false, policy: null};

    const policy = decoded.value;
    const errors = [];

    if (!isPlainObject(policy)) {
        return {errors: ['policy.json must be a JSON object'], ok: false, policy: null}
    }

    if (policy.schemaVersion !== 1) {
        errors.push('policy.json: schemaVersion must be integer 1')
    }

    if (!Object.hasOwn(policy, 'since') || !Number.isFinite(parseStrictIsoMs(policy.since))) {
        errors.push('policy.json: since must be a valid ISO-8601 timestamp with timezone')
    }

    for (const key of POLICY_INT_KEYS) {
        if (!Object.hasOwn(policy, key) || !isPositiveInt(policy[key])) {
            errors.push(`policy.json: "${key}" must be a positive integer`)
        }
    }

    for (const key of POLICY_ARRAY_KEYS) {
        const list = policy[key];
        if (!Object.hasOwn(policy, key) || !Array.isArray(list) || list.length === 0) {
            errors.push(`policy.json: "${key}" must be a non-empty array of strings`);
            continue
        }
        const seen = new Set();
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            if (typeof item !== 'string' || item.trim().length === 0 || item !== item.trim()) {
                errors.push(`policy.json: "${key}[${i}]" must be a non-empty trimmed string`);
                continue
            }
            if (seen.has(item)) errors.push(`policy.json: "${key}" contains duplicate entry "${item}"`);
            seen.add(item)
        }
    }

    if (errors.length > 0) return {errors, ok: false, policy: null};

    return {
        errors: [],
        ok    : true,
        policy: {
            goodFirstIssueMaxMerges: policy.goodFirstIssueMaxMerges,
            heldPrAutoCloseDays    : policy.heldPrAutoCloseDays,
            maxOpenTickets         : policy.maxOpenTickets,
            maxRefusalsPerDay      : policy.maxRefusalsPerDay,
            maxReleasedPushesPerDay: policy.maxReleasedPushesPerDay,
            maxTicketsPerDay       : policy.maxTicketsPerDay,
            offeredLabels          : Object.freeze([...policy.offeredLabels]),
            protectedFiles         : Object.freeze([...policy.protectedFiles]),
            schemaVersion          : 1,
            since                  : policy.since
        }
    }
}

/**
 * @summary Parses and validates `contributors/regulars.json` against the `neomjs/pages` schema.
 * @param {String|Object[]} input Raw JSON text or parsed regulars array
 * @returns {{errors: String[], ids: Set<Number>, ok: Boolean, regulars: Object[]}}
 */
export function parseRegularsList(input) {
    const decoded = decodeJsonInput(input, 'regulars.json');
    if (decoded.error) return {errors: [decoded.error], ids: new Set(), ok: false, regulars: []};

    const raw    = decoded.value;
    const errors = [];
    const ids    = new Set();

    if (!Array.isArray(raw)) {
        return {errors: ['regulars.json must be a JSON array'], ids, ok: false, regulars: []}
    }

    const regulars = [];
    for (let i = 0; i < raw.length; i++) {
        const entry  = raw[i];
        const prefix = `regulars.json[${i}]`;
        if (!isPlainObject(entry)) {
            errors.push(`${prefix}: entry must be a JSON object`);
            continue
        }
        if (!isPositiveInt(entry.id)) {
            errors.push(`${prefix}: id must be a positive integer`)
        } else if (ids.has(entry.id)) {
            errors.push(`${prefix}: duplicate account id ${entry.id}`)
        } else {
            ids.add(entry.id)
        }
        if (!isHandle(entry.login)) errors.push(`${prefix}: login must be a non-empty GitHub handle`);
        if (!isHttpsUrl(entry.evidenceUrl)) errors.push(`${prefix}: evidenceUrl must be a valid https:// URL`);
        if (!isHandle(entry.proposedBy)) errors.push(`${prefix}: proposedBy must be a non-empty maintainer handle`);
        if (!isHandle(entry.approvedBy)) errors.push(`${prefix}: approvedBy must be a non-empty maintainer handle`);
        if (isHandle(entry.proposedBy) && isHandle(entry.approvedBy) && lower(entry.proposedBy) === lower(entry.approvedBy)) {
            errors.push(`${prefix}: proposedBy and approvedBy must be two distinct maintainers`)
        }
        const sinceMs = parseStrictIsoMs(entry.since);
        const untilMs = parseStrictIsoMs(entry.until);
        if (!Number.isFinite(sinceMs)) errors.push(`${prefix}: since must be a valid ISO-8601 timestamp with timezone`);
        if (!Number.isFinite(untilMs)) errors.push(`${prefix}: until must be a valid ISO-8601 timestamp with timezone`);
        if (Number.isFinite(sinceMs) && Number.isFinite(untilMs)) {
            const
                start      = new Date(sinceMs),
                nextYear   = start.getUTCFullYear() + 1,
                month      = start.getUTCMonth(),
                maxDay     = new Date(Date.UTC(nextYear, month + 1, 0)).getUTCDate(),
                maxUntilMs = Date.UTC(
                    nextYear, month, Math.min(start.getUTCDate(), maxDay),
                    start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds()
                );
            if (untilMs <= sinceMs) errors.push(`${prefix}: until must be later than since`);
            else if (untilMs > maxUntilMs) errors.push(`${prefix}: validity window must not exceed one year`)
        }
        regulars.push({
            approvedBy : entry.approvedBy,
            evidenceUrl: entry.evidenceUrl,
            id         : entry.id,
            login      : entry.login,
            proposedBy : entry.proposedBy,
            since      : entry.since,
            until      : entry.until
        })
    }

    return errors.length > 0
        ? {errors, ids: new Set(), ok: false, regulars: []}
        : {errors: [], ids, ok: true, regulars}
}

/**
 * @summary Parses and validates `contributors/paused.json` against the `neomjs/pages` schema.
 * @param {String|Object[]} input Raw JSON text or parsed paused array
 * @returns {{errors: String[], ids: Set<Number>, ok: Boolean, paused: Object[]}}
 */
export function parsePausedList(input) {
    const decoded = decodeJsonInput(input, 'paused.json');
    if (decoded.error) return {errors: [decoded.error], ids: new Set(), ok: false, paused: []};

    const raw    = decoded.value;
    const errors = [];
    const ids    = new Set();

    if (!Array.isArray(raw)) {
        return {errors: ['paused.json must be a JSON array'], ids, ok: false, paused: []}
    }

    const paused = [];
    for (let i = 0; i < raw.length; i++) {
        const entry  = raw[i];
        const prefix = `paused.json[${i}]`;
        if (!isPlainObject(entry)) {
            errors.push(`${prefix}: entry must be a JSON object`);
            continue
        }
        if (!isPositiveInt(entry.id)) {
            errors.push(`${prefix}: id must be a positive integer`)
        } else if (ids.has(entry.id)) {
            errors.push(`${prefix}: duplicate account id ${entry.id}`)
        } else {
            ids.add(entry.id)
        }
        if (!isHandle(entry.login)) errors.push(`${prefix}: login must be a non-empty GitHub handle`);
        if (!Number.isFinite(parseStrictIsoMs(entry.since))) {
            errors.push(`${prefix}: since must be a valid ISO-8601 timestamp with timezone`)
        }
        if (typeof entry.reason !== 'string' || entry.reason.trim().length === 0 || entry.reason.length > MAX_REASON_LENGTH) {
            errors.push(`${prefix}: reason must be a non-empty string up to ${MAX_REASON_LENGTH} characters`)
        }
        if (!Array.isArray(entry.decidedBy) || entry.decidedBy.length !== 2) {
            errors.push(`${prefix}: decidedBy must list exactly two distinct maintainers`)
        } else {
            const [first, second] = entry.decidedBy;
            if (!isHandle(first) || !isHandle(second)) {
                errors.push(`${prefix}: decidedBy entries must be non-empty maintainer handles`)
            } else if (lower(first) === lower(second)) {
                errors.push(`${prefix}: decidedBy must name two distinct maintainers`)
            }
        }
        paused.push({
            decidedBy: Array.isArray(entry.decidedBy) ? [...entry.decidedBy] : [],
            id       : entry.id,
            login    : entry.login,
            reason   : entry.reason,
            since    : entry.since
        })
    }

    return errors.length > 0
        ? {errors, ids: new Set(), ok: false, paused: []}
        : {errors: [], ids, ok: true, paused}
}

/**
 * @summary Decodes text returned from `github.rest.repos.getContent`.
 * @param {*} response Octokit `getContent` response (`{data}`)
 * @returns {String|null}
 * @private
 */
function decodeContentResponse(response) {
    const data = response?.data;
    if (typeof data === 'string') return data;
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.content !== 'string') return null;
    if (data.encoding === 'base64') {
        return Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8')
    }
    return data.content
}

/**
 * @summary Loads `contributors/{policy,regulars,paused}.json` from `neomjs/pages` (`main`) via `GITHUB_TOKEN`.
 * Fails closed (`complete: false`) when `policy.json` or `paused.json` cannot be read or fails validation; falls back
 * to ordinary limits (`regulars: []`, `regularsFallback: true`, `complete: true`) when `regulars.json` fails.
 * @param {Object} options
 * @param {Object} options.github Octokit client (`rest.repos.getContent`)
 * @param {Object|null} [options.logger=null] Optional logger (`warning`)
 * @param {String} [options.owner=CONTRIBUTOR_POLICY_OWNER]
 * @param {String} [options.ref=CONTRIBUTOR_POLICY_REF]
 * @param {String} [options.repo=CONTRIBUTOR_POLICY_REPO]
 * @returns {Promise<{complete: Boolean, errors: String[], paused: Object[], policy: Object|null, reason: String|null, regulars: Object[], regularsFallback: Boolean}>}
 */
export async function loadContributorPolicyState({
    github,
    logger = null,
    owner  = CONTRIBUTOR_POLICY_OWNER,
    ref    = CONTRIBUTOR_POLICY_REF,
    repo   = CONTRIBUTOR_POLICY_REPO
} = {}) {
    const getContent = github?.rest?.repos?.getContent;
    if (typeof getContent !== 'function') {
        return {
            complete        : false,
            errors          : ['github.rest.repos.getContent unavailable'],
            paused          : [],
            policy          : null,
            reason          : 'policy-unreadable',
            regulars        : [],
            regularsFallback: false
        }
    }

    const fetchText = async path => {
        try {
            const response = await getContent({owner, path, ref, repo});
            const text     = decodeContentResponse(response);
            if (text === null) return {error: `malformed content payload for ${path}`, text: null};
            return {error: null, text}
        } catch (error) {
            return {error: error?.message || `could not fetch ${path}`, text: null}
        }
    };

    const [policyRaw, pausedRaw, regularsRaw] = await Promise.all([
        fetchText(CONTRIBUTOR_POLICY_FILES.policy),
        fetchText(CONTRIBUTOR_POLICY_FILES.paused),
        fetchText(CONTRIBUTOR_POLICY_FILES.regulars)
    ]);

    if (policyRaw.error) {
        logger?.warning?.(`Could not read ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.policy}: ${policyRaw.error}`);
        return {complete: false, errors: [policyRaw.error], paused: [], policy: null, reason: 'policy-unreadable', regulars: [], regularsFallback: false}
    }
    const parsedPolicy = parseContributorPolicy(policyRaw.text);
    if (!parsedPolicy.ok) {
        logger?.warning?.(`Invalid ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.policy}: ${parsedPolicy.errors.join('; ')}`);
        return {complete: false, errors: parsedPolicy.errors, paused: [], policy: null, reason: 'policy-invalid', regulars: [], regularsFallback: false}
    }

    if (pausedRaw.error) {
        logger?.warning?.(`Could not read ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.paused}: ${pausedRaw.error}`);
        return {complete: false, errors: [pausedRaw.error], paused: [], policy: parsedPolicy.policy, reason: 'paused-unreadable', regulars: [], regularsFallback: false}
    }
    const parsedPaused = parsePausedList(pausedRaw.text);
    if (!parsedPaused.ok) {
        logger?.warning?.(`Invalid ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.paused}: ${parsedPaused.errors.join('; ')}`);
        return {complete: false, errors: parsedPaused.errors, paused: [], policy: parsedPolicy.policy, reason: 'paused-invalid', regulars: [], regularsFallback: false}
    }

    let   regulars         = [];
    let   regularsFallback = false;
    const warnings         = [];
    if (regularsRaw.error) {
        regularsFallback = true;
        warnings.push(regularsRaw.error);
        logger?.warning?.(`Could not read ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.regulars} (falling back to ordinary limits): ${regularsRaw.error}`)
    } else {
        const parsedRegulars = parseRegularsList(regularsRaw.text);
        if (!parsedRegulars.ok) {
            regularsFallback = true;
            warnings.push(...parsedRegulars.errors);
            logger?.warning?.(`Invalid ${owner}/${repo}/${CONTRIBUTOR_POLICY_FILES.regulars} (falling back to ordinary limits): ${parsedRegulars.errors.join('; ')}`)
        } else {
            regulars = parsedRegulars.regulars
        }
    }

    return {
        complete: true,
        errors  : warnings,
        paused  : parsedPaused.paused,
        policy  : parsedPolicy.policy,
        reason  : null,
        regulars,
        regularsFallback
    }
}

/**
 * @summary Reports whether the reconciled policy (`policy.since`) is active at timestamp `at`.
 * @param {Object|null|undefined} policy Validated policy object (`since`)
 * @param {String|Number} at Evaluation timestamp
 * @returns {Boolean}
 */
export function isPolicyEffective(policy, at) {
    const sinceMs = parseStrictIsoMs(policy?.since);
    const atMs    = parseStrictIsoMs(at);
    return Number.isFinite(sinceMs) && Number.isFinite(atMs) && atMs >= sinceMs
}

/**
 * @summary Returns the active regular entry for numeric account `actorId` at timestamp `at` (`since <= at < until`), or `null`.
 * @param {Object[]} regulars Validated regulars entries
 * @param {Number} actorId Numeric GitHub user ID
 * @param {String|Number} at Evaluation timestamp
 * @returns {Object|null}
 */
export function isActiveRegular(regulars, actorId, at) {
    if (!Array.isArray(regulars) || !isPositiveInt(actorId)) return null;
    const atMs = parseStrictIsoMs(at);
    if (!Number.isFinite(atMs)) return null;

    return regulars.find(entry => {
        if (!entry || entry.id !== actorId) return false;
        const sinceMs = parseStrictIsoMs(entry.since);
        const untilMs = parseStrictIsoMs(entry.until);
        return Number.isFinite(sinceMs) && Number.isFinite(untilMs) && atMs >= sinceMs && atMs < untilMs
    }) || null
}

/**
 * @summary Returns the active pause entry for numeric account `actorId` at timestamp `at` (`since <= at`), or `null`.
 * @param {Object[]} paused Validated paused entries
 * @param {Number} actorId Numeric GitHub user ID
 * @param {String|Number} at Evaluation timestamp
 * @returns {Object|null}
 */
export function isPausedAccount(paused, actorId, at) {
    if (!Array.isArray(paused) || !isPositiveInt(actorId)) return null;
    const atMs = parseStrictIsoMs(at);
    if (!Number.isFinite(atMs)) return null;

    return paused.find(entry => {
        if (!entry || entry.id !== actorId) return false;
        const sinceMs = parseStrictIsoMs(entry.since);
        return Number.isFinite(sinceMs) && atMs >= sinceMs
    }) || null
}

/**
 * @summary Resolves an actor's effective policy standing (`complete`, `effective`, `isPaused`, `isRegular`) from a
 * loaded policy state. Fails closed when `policyState` is incomplete or `actorId` is missing; `paused` always takes
 * precedence over `regulars`.
 * @param {Object} options
 * @param {Number|null|undefined} options.actorId Numeric GitHub account ID
 * @param {String|Number} options.at Evaluation timestamp
 * @param {Object|null|undefined} options.policyState Output of {@link loadContributorPolicyState}
 * @returns {Object}
 */
export function resolveActorPolicyStanding({actorId, at, policyState} = {}) {
    if (!policyState || policyState.complete !== true || !policyState.policy) {
        return {
            complete        : false,
            effective       : true,
            isPaused        : false,
            isRegular       : false,
            pausedEntry     : null,
            policy          : null,
            reason          : policyState?.reason || 'policy-unreadable',
            regularEntry    : null,
            regularsFallback: Boolean(policyState?.regularsFallback)
        }
    }

    const atMs = parseStrictIsoMs(at);
    if (!Number.isFinite(atMs)) {
        return {
            complete        : false,
            effective       : true,
            isPaused        : false,
            isRegular       : false,
            pausedEntry     : null,
            policy          : policyState.policy,
            reason          : 'invalid-policy-timestamp',
            regularEntry    : null,
            regularsFallback: Boolean(policyState.regularsFallback)
        }
    }

    const effective = isPolicyEffective(policyState.policy, atMs);

    if (!isPositiveInt(actorId)) {
        if (!effective && (!Array.isArray(policyState.paused) || policyState.paused.length === 0)) {
            return {
                complete        : true,
                effective       : false,
                isPaused        : false,
                isRegular       : false,
                pausedEntry     : null,
                policy          : policyState.policy,
                reason          : null,
                regularEntry    : null,
                regularsFallback: Boolean(policyState.regularsFallback)
            }
        }
        return {
            complete        : false,
            effective,
            isPaused        : false,
            isRegular       : false,
            pausedEntry     : null,
            policy          : policyState.policy,
            reason          : 'missing-actor-id',
            regularEntry    : null,
            regularsFallback: Boolean(policyState.regularsFallback)
        }
    }

    const
        pausedEntry  = isPausedAccount(policyState.paused, actorId, atMs),
        regularEntry = pausedEntry ? null : isActiveRegular(policyState.regulars, actorId, atMs);

    return {
        complete        : true,
        effective,
        isPaused        : Boolean(pausedEntry),
        isRegular       : Boolean(regularEntry),
        pausedEntry,
        policy          : policyState.policy,
        reason          : null,
        regularEntry,
        regularsFallback: Boolean(policyState.regularsFallback)
    }
}

/**
 * @summary Builds the canonical `neo-claim:v1` `kind: "pr-admission"` marker emitted on `github-actions[bot]` pull
 * request transition comments. Contains no `admissionId` field; readers derive `admissionId` from the admitted
 * transition comment's REST `comment.id` (`null` for `held`).
 * @param {Object} options
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} options.pr Pull request number
 * @param {Number} options.actorId Numeric GitHub account ID of the PR author
 * @param {'held'|'admitted'} options.outcome Admission transition outcome
 * @param {Number|null} [options.handledCommandId=null] Numeric comment ID of a handled `/claim` command, or `null`
 * @param {String|null} [options.reviewAfter=null] Exact ISO-8601 UTC review-after timestamp, or `null`
 * @returns {String}
 */
export function prAdmissionMarker({actorId, handledCommandId = null, outcome, pr, repo, reviewAfter = null}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(pr)) throw new Error(`Invalid pull request number: ${pr}`);
    if (!isPositiveInt(actorId)) throw new Error(`Invalid actorId: ${actorId}`);
    if (outcome !== 'held' && outcome !== 'admitted') throw new Error(`Invalid pr-admission outcome: ${outcome}`);
    if (handledCommandId !== null && handledCommandId !== undefined && !isPositiveInt(handledCommandId)) {
        throw new Error(`Invalid handledCommandId: ${handledCommandId}`)
    }

    let normalizedReviewAfter = null;
    if (reviewAfter !== null && reviewAfter !== undefined) {
        const ms = parseStrictIsoMs(reviewAfter);
        if (!Number.isFinite(ms)) throw new Error(`Invalid reviewAfter timestamp: ${reviewAfter}`);
        normalizedReviewAfter = new Date(ms).toISOString()
    }

    const payload = {
        kind            : 'pr-admission',
        repo,
        pr,
        actorId,
        outcome,
        handledCommandId: handledCommandId ?? null,
        reviewAfter     : normalizedReviewAfter
    };

    return `<!-- neo-claim:v1 ${JSON.stringify(payload)} -->`
}

/**
 * @summary Parses the latest valid `github-actions[bot]` `neo-claim:v1` `kind: "pr-admission"` transition record for
 * `repo#pr` (and `actorId` when supplied) in creation order. Derives `admissionId` from the admitted transition
 * comment's REST `comment.id` (`null` for `held`), ignoring contributor spoofs, unrelated bot markers, and edits.
 * @param {Object[]} prComments Pull request comments
 * @param {Object} target
 * @param {String} target.repo Repository `owner/name`
 * @param {Number} target.pr Pull request number
 * @param {Number|null} [target.actorId=null] Optional numeric PR author ID to bind
 * @returns {{actorId: Number, admissionId: Number|null, commentId: Number, handledCommandId: Number|null, outcome: 'held'|'admitted', pr: Number, repo: String, reviewAfter: String|null}|null}
 */
export function parsePrAdmission(prComments, {actorId = null, pr, repo} = {}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo) || !isPositiveInt(pr)) return null;
    const repoLower = lower(repo);
    const ordered   = sortByCreation(Array.isArray(prComments) ? prComments : []);
    const rec       = claimRecords(ordered).findLast(record =>
        record.kind === 'pr-admission' &&
        lower(record.repo) === repoLower &&
        record.pr === pr &&
        (!isPositiveInt(actorId) || record.actorId === actorId)
    );
    if (!rec) return null;

    return {
        actorId         : rec.actorId,
        admissionId     : rec.outcome === 'admitted' ? rec.commentId : null,
        commentId       : rec.commentId,
        handledCommandId: rec.handledCommandId ?? null,
        outcome         : rec.outcome,
        pr              : rec.pr,
        repo            : rec.repo,
        reviewAfter     : rec.reviewAfter ?? null
    }
}

/**
 * @summary Single canonical predicate checking whether `login` currently holds an accepted, unexpired claim on open
 * issue `issue`, shared by PR opening, held-PR return, and CI held-run release:
 * (1) a live `github-actions[bot]` `neo-claim:v1` `kind: "claim"` receipt in the current reopen epoch,
 * (2) a grandfathered pre-cutover bot acceptance reply (`created_at < policySince`), or
 * (3) an active explicit manual maintainer assignment (`assigner.type === 'User'` on REST issue events — never
 *     reading `actor`, which REST populates with the assignee) or pre-cutover assignment (`created_at < policySince`).
 * Unbacked post-cutover bot assignments, withdrawn or unassigned claims, and claims that `decideScheduledExpiry`
 * would release at `atMs` (expired 24-hour / 3-day window or expired review-response window without a timely
 * qualifying pull request or finite extension) never qualify.
 * @param {Object} options
 * @param {Number|String} [options.atMs=Date.now()] Evaluation timestamp (epoch ms or strict ISO-8601)
 * @param {String|null} [options.claim24hSince=CLAIM_24H_SINCE] 24-hour claim window activation boundary
 * @param {Object[]} [options.comments=[]] Issue comments in REST shape
 * @param {Object[]} [options.events=[]] Issue events in REST shape (`assigned`, `unassigned`, `reopened`, `assigner`, `assignee`, `created_at`)
 * @param {Object} options.issue Target REST issue payload
 * @param {String} options.login Contributor login
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests targeting `issue`
 * @param {String} [options.policySince=DEFAULT_POLICY_SINCE] Claim-first policy activation timestamp
 * @param {String} options.repo Repository `owner/name`
 * @returns {Boolean}
 */
export function hasAcceptedIssueClaim({
    atMs             = Date.now(),
    claim24hSince    = CLAIM_24H_SINCE,
    comments         = [],
    events           = [],
    issue,
    login,
    openPullRequests = [],
    policySince      = DEFAULT_POLICY_SINCE,
    repo
} = {}) {
    if (!issue || issue.state !== 'open' || issue.pull_request || !isPositiveInt(issue.number) || !login || !repo) return false;

    const evalMs = parseStrictIsoMs(atMs);
    if (!Number.isFinite(evalMs)) return false;

    const
        ordered       = sortByCreation(Array.isArray(comments) ? comments : []),
        sortedEvents  = sortByCreation(Array.isArray(events) ? events : []),
        loginLower    = lower(login),
        repoLower     = lower(repo),
        epochMs       = latestReopenEpochMs(sortedEvents, evalMs),
        policySinceMs = parseStrictIsoMs(policySince),
        claim24hMs    = resolvePolicySinceMs(claim24hSince),
        ownComments   = ordered.filter(c => lower(c?.user?.login) === loginLower),
        botComments   = ordered.filter(isWorkflowBotComment),
        assignEvents  = sortedEvents.filter(ev => ev.event === 'assigned' && lower(ev.assignee?.login) === loginLower);

    let proof = null;

    // 1. Canonical bot claim receipt (`neo-claim:v1` `kind: "claim"`).
    const claims = claimRecords(ordered).filter(record =>
        record.kind === 'claim' && record.issue === issue.number &&
        lower(record.repo) === repoLower && lower(record.login) === loginLower
    );
    if (claims.length) {
        const latest     = claims.at(-1),
              botComment = ordered.find(c => c.id === latest.commentId && isWorkflowBotComment(c)),
              claimMs    = botComment ? parseStrictIsoMs(latest.effectiveAt ?? botComment.created_at) : NaN;
        if (botComment && Number.isFinite(claimMs) && claimMs >= epochMs &&
            !hasUnassignedAfter(sortedEvents, loginLower, claimMs) &&
            !hasWithdrawalAfter(ownComments, loginLower, botComment, claimMs)) {
            proof = {
                claimStartMs: claimMs,
                kind        : 'claim-receipt',
                windowHours : isPositiveInt(latest.windowHours) ? latest.windowHours : CLAIM_WINDOW_HOURS
            }
        }
    }

    // 2. Pre-cutover accepted bot claim reply (preserved without retroactive revocation).
    if (!proof && Number.isFinite(policySinceMs)) {
        const preCutReply = ordered.findLast(c => isClaimReply(c, loginLower) && !refusedClaim(c, loginLower));
        if (preCutReply) {
            const replyMs = parseStrictIsoMs(preCutReply.created_at);
            if (Number.isFinite(replyMs) && replyMs >= epochMs && replyMs < policySinceMs &&
                !hasUnassignedAfter(sortedEvents, loginLower, replyMs) &&
                !hasWithdrawalAfter(ownComments, loginLower, preCutReply, replyMs)) {
                proof = {claimStartMs: replyMs, kind: 'pre-cutover-reply', windowHours: CLAIM_WINDOW_HOURS}
            }
        }
    }

    // 3. Explicit manual maintainer assignment (REST `assigner.type === 'User'`) or pre-cutover assignment.
    if (!proof) {
        const isAssigned = (issue.assignees || []).some(a => lower(a?.login) === loginLower);
        if (isAssigned && !isWithdrawnOutsideAssignee(loginLower, {comments: ordered, events: sortedEvents, issue})) {
            const latestAssign = assignEvents.at(-1),
                  assignMs     = latestAssign ? parseStrictIsoMs(latestAssign.created_at) : NaN;
            if (latestAssign && Number.isFinite(assignMs) && assignMs >= epochMs &&
                !hasUnassignedAfter(sortedEvents, loginLower, assignMs) &&
                (latestAssign.assigner?.type === 'User' || (Number.isFinite(policySinceMs) && assignMs < policySinceMs))) {
                proof = {claimStartMs: assignMs, kind: 'assigned', windowHours: CLAIM_WINDOW_HOURS}
            }
        }
    }

    if (!proof) return false;

    const isCurated = Boolean(curatedLabel(issue));
    if (proof.kind === 'assigned' && !isCurated) return true;

    const claimState = evaluateClaimState({
        at              : evalMs,
        claimant        : login,
        comments        : ordered,
        events          : sortedEvents,
        issue,
        openPullRequests: Array.isArray(openPullRequests) ? openPullRequests : [],
        policySince     : claim24hSince,
        repository      : repo
    });
    if (['expired', 'review-response-expired', 'withdrawn'].includes(claimState.status)) {
        return false
    }

    if (proof.kind === 'assigned') return true;

    const
        claimStartMs  = proof.claimStartMs,
        legacyPromise = botComments.some(reply => isClaimReply(reply, loginLower) && !refusedClaim(reply, loginLower) &&
            parseStrictIsoMs(reply.created_at) >= claimStartMs &&
            String(reply.body || '').toLowerCase().includes(LEGACY_PROMISE_TEXT)),
        ext           = parseFiniteExtension(ordered, {afterMs: claimStartMs, atMs: evalMs, issueNumber: issue.number, login}),
        ownPrs        = openPrsBy(Array.isArray(openPullRequests) ? openPullRequests : [], repoLower, loginLower);

    if (claimStartMs < claim24hMs || legacyPromise) {
        if (ownPrs.length > 0) return true;
        const epochAssign   = assignEvents.filter(ev => parseStrictIsoMs(ev.created_at) >= epochMs),
              activityTimes = [
                  claimStartMs,
                  ...ownComments
                      .filter(c => {
                          const ms = parseStrictIsoMs(c.created_at);
                          return Number.isFinite(ms) && ms >= epochMs && ms <= evalMs && !isWithdrawal(c.body)
                      })
                      .map(c => parseStrictIsoMs(c.created_at)),
                  ...epochAssign
                      .filter(ev => {
                          const ms = parseStrictIsoMs(ev.created_at);
                          return Number.isFinite(ms) && ms <= evalMs
                      })
                      .map(ev => parseStrictIsoMs(ev.created_at)),
                  ...(lower(issue?.user?.login) === loginLower && Number.isFinite(parseStrictIsoMs(issue?.created_at)) &&
                      parseStrictIsoMs(issue.created_at) >= epochMs ? [parseStrictIsoMs(issue.created_at)] : [])
              ].filter(Number.isFinite);
        const lastActivityMs = Math.max(...activityTimes),
              deadlineMs     = Math.max(lastActivityMs + LEGACY_CLAIM_WINDOW_DAYS * DAY_MS, ext?.untilMs ?? -Infinity);
        return evalMs <= deadlineMs
    }

    const
        baseDeadlineMs      = claimStartMs + proof.windowHours * HOUR_MS,
        effectiveDeadlineMs = Math.max(baseDeadlineMs, ext?.untilMs ?? -Infinity);

    let expiredReview = false;

    for (const pr of ownPrs) {
        const evalPr = evaluatePullRequestQualification(pr, {
            atMs            : evalMs,
            claimantLogin   : login,
            deadlineMs      : baseDeadlineMs,
            extensionUntilMs: ext?.untilMs ?? null,
            issueNumber     : issue.number,
            repository      : repo
        });
        if (evalPr.unknown) return false;
        if (evalPr.qualified) return true;
        if (evalPr.status === 'review-response-expired') expiredReview = true
    }

    if (expiredReview) return false;

    return evalMs <= effectiveDeadlineMs
}

/**
 * @summary Reports whether the latest valid `pr-admission` transition on `repo#pr` is `held`.
 * @param {Object[]} prComments Pull request comments
 * @param {Object} target `{repo, pr, actorId?}`
 * @returns {Boolean}
 */
export function isPrAdmissionHeld(prComments, target) {
    return parsePrAdmission(prComments, target)?.outcome === 'held'
}

/**
 * @summary Reports whether the latest valid `pr-admission` transition on `repo#pr` already matches `outcome`,
 * enforcing one decision comment per actual transition.
 * @param {Object[]} prComments Pull request comments
 * @param {Object} target `{repo, pr, actorId?, outcome}`
 * @returns {Boolean}
 */
export function hasPrAdmissionOutcome(prComments, {actorId = null, outcome, pr, repo} = {}) {
    return parsePrAdmission(prComments, {actorId, pr, repo})?.outcome === outcome
}

/**
 * @summary Reports whether a workflow-bot comment is a claim refusal addressed to `login` (curated or uncurated `/claim`).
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
 * @summary Reports whether a pull request already has `pr-admission` outcome `'held'` as its latest bot decision.
 * @param {Object[]} prComments Pull request comments
 * @param {String} repo `owner/name`
 * @param {Number} prNumber Pull request number
 * @param {Number|null} [actorId=null] Optional numeric PR author ID
 * @returns {Boolean}
 */
export function hasThroughputNotice(prComments, repo, prNumber, actorId = null) {
    return hasPrAdmissionOutcome(prComments, {actorId, outcome: 'held', pr: prNumber, repo})
}

/**
 * @summary Renders the polite refusal reply for a claim blocked by contributor limits, pause standing, or unknown
 * history. Omits curated-start invitations, never promises a time on a stock ceiling, and carries `claim-refused`.
 * @param {Object} options
 * @returns {String}
 */
export function renderClaimThroughputRefusal({
    claimant, commentId, maxOpenTickets = DEFAULT_MAX_OPEN_TICKETS, maxTicketsPerDay = DEFAULT_MAX_TICKETS_PER_DAY,
    nextEligibleAt = null, paused = false, pausedEntry = null, repoUrl, stockAtCap = false, unknown = false
}) {
    const
        footer  = replyFooter(repoUrl, replyMarker(claimant)),
        refusal = Number.isSafeInteger(commentId) ? `${footer}\n<!-- claim-refused:${commentId} -->` : footer;

    if (paused) {
        const why = pausedEntry?.reason ? ` (${pausedEntry.reason})` : '';
        return [
            `Thanks, @${claimant}! Automatic claims are currently paused for this account in \`neomjs/pages\` (\`contributors/paused.json\`)${why}. A maintainer needs to lift the pause before new claims can be accepted.`,
            '', refusal
        ].join('\n')
    }
    if (unknown) {
        return [
            `Thanks, @${claimant}! The bot could not verify your contributor policy or rolling 24-hour and open-ticket history right now, so it cannot auto-assign this issue automatically. Please wait for a maintainer to review and assign, or comment \`/claim\` again once GitHub recovers.`,
            '', refusal
        ].join('\n')
    }
    if (stockAtCap) {
        return [
            `Thanks, @${claimant}! External contributors can hold at most ${maxOpenTickets} open tickets (open pull requests and active reservations combined) across \`neomjs\` at a time, and up to ${maxTicketsPerDay} in any rolling 24 hours. Please finish, merge, or \`/unclaim\` existing open work before claiming another ticket.`,
            '', refusal
        ].join('\n')
    }
    const when = nextEligibleAt
        ? `Your next eligible slot opens after \`${nextEligibleAt}\`.`
        : 'Please finish or `/unclaim` an existing reservation before claiming another ticket.';
    return [
        `Thanks, @${claimant}! External contributors can take up to ${maxTicketsPerDay} curated tickets across \`neomjs\` in any rolling 24 hours (and at most ${maxOpenTickets} open at a time). ${when}`,
        '', refusal
    ].join('\n')
}

/**
 * @summary Renders the polite refusal reply when a contributor with `>= goodFirstIssueMaxMerges` merged PRs (or an
 * unreadable merge count) tries to claim a `good first issue`.
 * @param {Object} options
 * @returns {String}
 */
export function renderGoodFirstIssueRefusal({claimant, commentId, goodFirstIssueMaxMerges = DEFAULT_GFI_MAX_MERGES, repoUrl, unknown = false}) {
    const
        footer  = replyFooter(repoUrl, replyMarker(claimant)),
        refusal = Number.isSafeInteger(commentId) ? `${footer}\n<!-- claim-refused:${commentId} -->` : footer;

    if (unknown) {
        return [
            `Thanks, @${claimant}! The bot could not verify your merged pull request count across \`neomjs\` right now, so it cannot auto-assign this \`good first issue\` automatically. Please wait for a maintainer or try \`/claim\` again shortly.`,
            '', refusal
        ].join('\n')
    }
    return [
        `Thanks, @${claimant}! \`good first issue\` tickets are reserved for contributors with fewer than ${goodFirstIssueMaxMerges} merged pull requests across \`neomjs\`. Please pick a \`help wanted\` or \`help appreciated\` ticket instead.`,
        '', refusal
    ].join('\n')
}

/**
 * @summary Formats active holder links (without pinging) for a held pull request notice.
 * @param {Object[]} [held=[]] Active holders from `claimResponse#holders`
 * @returns {String}
 * @private
 */
function formatHolderDescriptions(held = []) {
    const person = login => `[${login}](https://github.com/${login})`,
          parts  = held.map(holder =>
              holder.kind === 'assignee'     ? `${person(holder.login)} is currently assigned` :
              holder.kind === 'pull-request' ? `#${holder.number} is already open for it` :
                                               `${person(holder.login)} holds an earlier active claim`
          );

    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] || 'another contributor holds an active claim')
}

/**
 * @summary Renders the single neutral transition comment on a held pull request carrying the canonical `neo-claim:v1`
 * `kind: "pr-admission"` marker (`outcome: "held"`, `handledCommandId`, `reviewAfter`).
 * Explicitly distinguishes submitted, held, and accepted status: states that the PR is held and not accepted for CI,
 * review, or merge, confers no reservation or priority, explains the current reason, and gives the fair return path
 * without inventing dates or requiring a replacement pull request. Appends {@link HELD_WAIT_MAINTAINER_MARKER} when
 * the next step belongs to maintainers (`closed-target`, `uncurated-target`, `unknown`, `paused`) so `decideHeldExpiry`
 * never closes the pull request while waiting on us.
 * @param {Object} options
 * @returns {String}
 */
export function renderPrThroughputNotice({
    actorId, author, claimLimit = 1, goodFirstIssueBlocked = false, goodFirstIssueMaxMerges = DEFAULT_GFI_MAX_MERGES,
    handledCommandId = null, heldByAuthor = [], holders: activeHolders = [], issueNumber = null,
    maxOpenTickets = DEFAULT_MAX_OPEN_TICKETS, maxTicketsPerDay = DEFAULT_MAX_TICKETS_PER_DAY,
    mergedPullRequests = [], paused = false, prNumber, reason = null, repo, repoUrl,
    reviewEligibleAt = null, stockOver = false, targetNumbers = []
}) {
    const
        effectiveReason      = reason || (paused ? 'paused' : goodFirstIssueBlocked ? 'good-first-issue' : 'over-limit'),
        effectiveReviewAfter = (effectiveReason === 'over-limit' && !paused && !stockOver && !goodFirstIssueBlocked)
            ? reviewEligibleAt
            : null,
        marker               = prAdmissionMarker({actorId, handledCommandId, outcome: 'held', pr: prNumber, repo, reviewAfter: effectiveReviewAfter}),
        markers              = MAINTAINER_WAIT_HOLD_REASONS.has(effectiveReason)
            ? `${marker}\n${HELD_WAIT_MAINTAINER_MARKER}`
            : marker,
        footer               = replyFooter(repoUrl, markers, {kind: 'notice'}),
        statusLine           = `Thanks for submitting #${prNumber}, @${author} — this pull request is currently **held** (not accepted for CI, review, or merge) and stays open without creating a reservation or priority.`,
        reply                = lines => [...lines, '', footer].join('\n');

    if (effectiveReason === 'paused') {
        return reply([
            `Thanks for opening #${prNumber}, @${author} — this pull request stays open on **hold** (not accepted for CI, review, or merge) while automatic claims are paused for this account in \`neomjs/pages\` (\`contributors/paused.json\`). Until a maintainer lifts the pause, this submission reserves nothing and someone else can take the ticket.`
        ])
    }

    if (effectiveReason === 'occupied') {
        const who = formatHolderDescriptions(activeHolders);
        return reply([
            statusLine,
            '',
            `#${issueNumber} is currently reserved (${who}). A quota slot alone does not grant access to a reserved ticket, and this pull request will not displace the active holder. If you want to work on something else, claim an unclaimed curated issue first and wait for bot acceptance before opening a pull request.`
        ])
    }

    if (effectiveReason === 'good-first-issue') {
        return reply([
            `Thanks for opening #${prNumber}, @${author} — this pull request stays open on **hold** (not accepted for CI, review, or merge) because \`good first issue\` tickets are reserved for contributors with fewer than ${goodFirstIssueMaxMerges} merged pull requests across \`neomjs\`. This submission reserves nothing, and someone else can take the ticket.`
        ])
    }

    if (effectiveReason === 'no-accepted-claim') {
        return reply([
            statusLine,
            '',
            `Curated work on #${issueNumber} requires an **accepted** \`/claim\` on the issue before a pull request can be admitted. Opening a pull request first does not claim #${issueNumber} or take precedence over another contributor's valid claim.`,
            '',
            `**Next step:** Comment \`/claim\` on #${issueNumber}. If the bot accepts your claim there, return here and comment \`/claim\` on this same pull request to bring it in without opening a new one.`
        ])
    }

    if (effectiveReason === 'repo-claim-cap') {
        const list = heldByAuthor.map(n => `#${n}`).join(', ');
        return reply([
            statusLine,
            '',
            `You already hold ${list || `${claimLimit} open curated ticket(s)`} in this repository (limit: ${claimLimit} open curated claim${claimLimit === 1 ? '' : 's'} here), and you do not have an accepted claim on #${issueNumber}.`,
            '',
            `**Next step:** Finish, merge, or \`/unclaim\` your existing ticket in this repository, then comment \`/claim\` on #${issueNumber} if it is still free, and finally comment \`/claim\` on this same pull request.`
        ])
    }

    if (effectiveReason === 'missing-target') {
        return reply([
            statusLine,
            '',
            'No linked issue (`Resolves #<issue>`) was found in this pull request description, so no implicit claim or admission can be granted.',
            '',
            '**Next step:** Secure an accepted `/claim` on an open issue first, add `Resolves #<issue>` on its own line to this pull request description, and then comment `/claim` here to have it reconsidered.'
        ])
    }

    if (effectiveReason === 'ambiguous-target') {
        const list = targetNumbers.map(n => `#${n}`).join(', ');
        return reply([
            statusLine,
            '',
            `Multiple closing targets (${list}) were found in this pull request description, and each pull request resolves one issue. No implicit claim or admission can be granted.`,
            '',
            '**Next step:** Update the description to link the single open issue you hold an accepted claim for (`Resolves #<issue>`), and then comment `/claim` here to have it reconsidered.'
        ])
    }

    if (effectiveReason === 'closed-target') {
        const mergedNote = mergedPullRequests.length > 0
            ? ` (#${issueNumber} was already completed by ${mergedPullRequests.map(pr => `#${pr.number}`).join(', ')})`
            : '';
        return reply([
            statusLine,
            '',
            `#${issueNumber} is not an open issue${mergedNote}, so this pull request cannot be accepted as-is and creates no implicit claim. Wait for a maintainer to check whether distinct residual scope remains, or claim an open curated issue first.`
        ])
    }

    if (effectiveReason === 'uncurated-target') {
        return reply([
            statusLine,
            '',
            `#${issueNumber} does not carry a curated label (\`good first issue\`, \`help wanted\`, or \`help appreciated\`) and is not assigned to you, so no implicit claim can be granted.`,
            '',
            `**Next step:** Wait for a maintainer to triage #${issueNumber} and confirm scope/assignment (if assigned to you, comment \`/claim\` here to reconsider), or pick an open curated issue and \`/claim\` it first.`
        ])
    }

    if (effectiveReason === 'unknown') {
        return reply([
            statusLine,
            '',
            'The bot could not verify your claim status or contributor limits right now, so this pull request cannot be admitted automatically. Wait for a maintainer to check, or comment `/claim` here once verification recovers.'
        ])
    }

    const when = stockOver
        ? `it stays on hold until your open tickets drop below ${maxOpenTickets}`
        : effectiveReviewAfter
            ? `your earliest rolling 24-hour window opens after \`${effectiveReviewAfter}\` (elapsed time alone does not admit a held pull request)`
            : 'it stays on hold until a slot is free';

    const returnStep = issueNumber
        ? `Once you are eligible again, if #${issueNumber} is still free and you do not already hold an accepted claim on it, comment \`/claim\` on #${issueNumber} first, then comment \`/claim\` on this same pull request to bring it in without opening a new one.`
        : 'Once you are eligible again, secure an accepted `/claim` on the still-available issue if needed, then comment `/claim` on this same pull request to bring it in without opening a new one.';

    return reply([
        `Thanks for opening #${prNumber}, @${author} — this pull request stays open on **hold** (not accepted for CI, review, or merge). Under our contributor limits (up to ${maxTicketsPerDay} curated tickets across \`neomjs\` in any rolling 24 hours, max ${maxOpenTickets} open at a time), ${when}. ${returnStep} This submission confers no reservation or priority. Until then, someone else can take the ticket.`
    ])
}

/**
 * @summary Renders the concise pace-limit note replacing `Next, if you want one` in a merge comment when at ceiling or paused.
 * @param {Object} [options={}]
 * @returns {String}
 */
export function renderMergeThroughputNote({
    maxOpenTickets = DEFAULT_MAX_OPEN_TICKETS, maxTicketsPerDay = DEFAULT_MAX_TICKETS_PER_DAY,
    nextEligibleAt = null, paused = false, stockAtCap = false
} = {}) {
    if (paused) return '**Contributor status:** Automatic claims are currently paused for this account in `neomjs/pages` (`contributors/paused.json`).';
    if (stockAtCap) return `**Contributor pace limit:** You currently hold ${maxOpenTickets} or more open tickets across \`neomjs\`. Finish existing open work before taking another ticket.`;
    return nextEligibleAt
        ? `**Contributor pace limit:** You have used your rolling 24-hour allowance (${maxTicketsPerDay} curated tickets across \`neomjs\`, max ${maxOpenTickets} open at a time). Your next eligible slot opens after \`${nextEligibleAt}\`.`
        : `**Contributor pace limit:** External contributors can take up to ${maxTicketsPerDay} curated tickets across \`neomjs\` in any rolling 24 hours, with at most ${maxOpenTickets} open at a time.`
}
