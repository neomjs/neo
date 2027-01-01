/**
 * @module buildScripts/util/claimResponse
 * @summary Decides replies, assignments, and fair 24-hour claim custody on curated and uncurated issues.
 *
 * @description The claim responder workflow uses these rules on issue, comment, and pull-request events.
 *
 * - **uncurated report / `/claim`:** an outside reporter offering to fix their open, unassigned report gets one triage
 *   acknowledgment (`decideIssueClaim`). Another outside contributor writing `/claim` on an open, unassigned uncurated
 *   issue gets one reply noting that a maintainer decides scope and naming claimable curated tickets, with zero
 *   assignment (`decideUncuratedClaim`).
 * - **first valid eligible claim:** priority follows the first valid eligible claim comment's effective timestamp and
 *   immutable ID within the current issue reopen epoch (using edit history when a non-claim comment is edited into a
 *   claim); assignment records custody without adding extra clock time.
 * - **24-hour delivery & review-response clock:** post-activation claims grant 24 hours to open a substantive,
 *   ready-for-review, same-scope pull request linked by the deadline. A timely pull request retains priority through
 *   CI, review, and merge waits. `CHANGES_REQUESTED` opens a 24-hour response window renewed only by substantive
 *   file-changing commits; plain comments and no-op pushes never renew. Finite explicit maintainer extensions are
 *   honored, and pre-activation 3-day promises remain grandfathered.
 * - **taken / overlap:** active holders block new claims and discourage speculative pull requests without automatic
 *   closure or automatic merge.
 *
 * These rules import nothing and run purely on workflow-supplied data so they stay hermetic and unit-testable.
 */

/**
 * The labels that mark an issue as curated for outside contributors, in the order the reply prefers when an issue
 * carries both.
 * @member {String[]} CURATED_LABELS
 */
export const CURATED_LABELS = Object.freeze(['good first issue', 'help wanted', 'help appreciated']);

/**
 * `author_association` values that belong to the team: their comments are never claims to answer.
 * @member {String[]} TEAM_ASSOCIATIONS
 */
export const TEAM_ASSOCIATIONS = Object.freeze(['COLLABORATOR', 'MEMBER', 'OWNER']);

/**
 * Repository permissions that belong to the team, as
 * `GET /repos/{owner}/{repo}/collaborators/{username}/permission` names them.
 * @member {String[]} TEAM_PERMISSIONS
 */
export const TEAM_PERMISSIONS = Object.freeze(['admin', 'maintain', 'write']);

/**
 * Repository permissions an outside account can hold.
 * @member {String[]} OUTSIDE_PERMISSIONS
 */
const OUTSIDE_PERMISSIONS = Object.freeze(['triage', 'read', 'none']);

/**
 * Canonical post-activation claim window in hours (24 hours from effective claim comment timestamp).
 * @member {Number} CLAIM_WINDOW_HOURS
 */
export const CLAIM_WINDOW_HOURS = 24;

/** @summary Claim states that affirm current priority. Unknown history can block a rival but cannot confer priority. */
export const LIVE_CLAIM_STATUSES = Object.freeze(['active', 'extended', 'protected-pr', 'review-response-active']);

/**
 * Canonical post-activation claim window in whole days (1 day = 24 hours).
 * @member {Number} CLAIM_WINDOW_DAYS
 */
export const CLAIM_WINDOW_DAYS = 1;

/**
 * Legacy pre-activation claim window in days, preserved for grandfathered claims accepted before {@link CLAIM_24H_SINCE}
 * or explicitly promised 3 days by an earlier bot reply.
 * @member {Number} LEGACY_CLAIM_WINDOW_DAYS
 */
export const LEGACY_CLAIM_WINDOW_DAYS = 3;

/**
 * Author response window in hours opened by a formal `CHANGES_REQUESTED` review and renewed on substantive
 * file-changing commits.
 * @member {Number} REVIEW_RESPONSE_WINDOW_HOURS
 */
export const REVIEW_RESPONSE_WINDOW_HOURS = 24;

/**
 * Engine-owned post-v14.3.0 ISO-8601 UTC activation timestamp for the fair 24-hour claim policy.
 * Claims whose effective timestamp predates this boundary — or that received a prior workflow-bot 3-day acceptance
 * promise — retain their grandfathered 3-day terms.
 * @member {String} CLAIM_24H_SINCE
 */
export const CLAIM_24H_SINCE = '2026-12-26T10:00:00Z';

/**
 * ISO timestamp from which unmerged pull-request closes emit release notices on open curated issues, or `null` while
 * release notices remain disabled pending operational repository activation. Keeping the default `null` (and passing
 * an explicit timestamp only when enabled, e.g. via workflow variable `NEO_CLAIM_RELEASE_SINCE`) ensures merging the
 * module creates no premature notifications and historical pre-activation closes are never backfilled.
 * @member {String|null} CLAIM_RELEASE_SINCE
 */
export const CLAIM_RELEASE_SINCE = null;

const
    HOUR_MS                     = 60 * 60 * 1000,
    DAY_MS                      = 24 * HOUR_MS,
    CLAIM_WINDOW_MS             = CLAIM_WINDOW_HOURS * HOUR_MS,
    LEGACY_WINDOW_MS            = LEGACY_CLAIM_WINDOW_DAYS * DAY_MS,
    REVIEW_WINDOW_MS            = REVIEW_RESPONSE_WINDOW_HOURS * HOUR_MS,
    ISO_TIMESTAMP               = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/,
    LEGACY_PROMISE_TEXT         = 'reserves this issue for 3 days',
    MARKER_PREFIX               = '<!-- claim-responder:',
    NEO_CLAIM_RECORD            = /<!-- neo-claim:v(\d+) (\{[^\n]*?\}) -->/g,
    REFUSED_COMMENT             = /<!-- claim-refused:(\d+) -->/,
    REPO_PATTERN                = /^[^/\s]+\/[^/\s]+$/,
    SLASH_CLAIM_PATTERN         = /^\s*\/(assign|claim|take)\b/im,
    EXTENSION_DIRECTIVE_PATTERN = /^\s*\/extend-claim\s+@?([a-z\d](?:[a-z\d-]*[a-z\d])?)\s+until\s+(\S+)/im,
    CAPACITY_REFUSAL_START      = Object.freeze(["you're already assigned to ", 'you already hold ']),
    CLAIM_TARGET                = String.raw`(this|it|#\d+|the\s[^\n]{1,80}?\brow\b)`,
    APOSTROPHE_LOOKALIKES       = /[\u{2018}\u{2019}\u{2BC}\u{B4}]/gu,
    SLASH_WITHDRAWAL_PATTERN    = /^\s*\/(unassign|unclaim)(?:[ \t]+me)?[ \t.!]*$/im,
    INLINE_QUOTE_PATTERN        = /`[^`\n]*`|"[^"\n]*"|(?:^|(?<=[\s([:;,-]))'[^'\n]+'(?=$|[\s.,!?;:)\]-])/g,
    SENTENCE_MATCH_PATTERN            = /[^.!?\n;]+[.!?\n;]?/g,
    CONDITIONAL_SENTENCE              = /\b(?:if(?!\s+(?:useful|helpful|needed)\b)|unless|whether|when|whenever|provided\s+that|in\s+case|suppos(?:e|ing)|assum(?:e|ing))\b/i,
    STRONG_CLAUSE_SPLIT_PATTERN       = /\b(?:so|therefore|thus)\s+/i,
    WEAK_CLAUSE_SPLIT_PATTERN         = /[,:\u2013\u2014]+|\s+-\s+|\band\s+(?=(?:i\b|i'|please\b|unclaim|withdraw|drop|releas|giv|step|consider))/i,
    PRIOR_NEGATION_OR_FRAME           = /\b(?:not|never|no|neither|nor|without|say|said|saying|write|wrote|written|writing|post|posted|posting|type|typed|typing|comment|commented|reply|replied|quote|quoted|mean|meant|meaning|read|reads|sound|sounds|phrase|wording|example|such\s+as|instead\s+of|rather\s+than|wrong|mistake|false|pretend|imagine)\b|n't\b/i,
    PRIOR_HARD_FRAME                  = /\b(?:say|said|saying|write|wrote|written|writing|post|posted|posting|type|typed|typing|comment|commented|reply|replied|quote|quoted|mean|meant|meaning|read|reads|sound|sounds|phrase|wording|example|such\s+as|instead\s+of|rather\s+than|wrong|mistake|false|pretend|imagine|think|thought|plan|planned|planning|intend|intended|consider|considering|want|wanted|should|would)\b/i,
    PRIOR_INABILITY_REASON            = /\b(?:work(?:\s+on)?|finish|continue|proceed|time|bandwidth|capacity|reproduce|build|compile|run|running|pass|passing|setup|set\s+up|environment|docker|windows|mac|linux|figure(?:\s+it)?\s+out|get\s+(?:it|this|the\b))\b/i,
    PRIOR_CONTRAST_RESET              = /\b(?:earlier|before|previously|yesterday)\b/i,
    PRIOR_DANGLING_TAIL               = /(?:\b(?:not|never|no|and|or|but|will|would|can|could|should|do|does|did|have|has|had|am|is|are|to)|n't)$/i,
    POLITE_LEAD                       = String.raw`(?:(?:sorry|apologies|unfortunately|hey|hi|hello)\s+)?`,
    AFFIRMATIVE_SUBJECT               = String.raw`(?:(?:i'?m|i\s+am|i'?ll|i\s+will|i'?ve|i\s+have|i'?d\s+like\s+to|i\s+(?:want|need|have)\s+to|i)\s+(?:now\s+|hereby\s+|going\s+to\s+)?)`,
    AFFIRMATIVE_WITHDRAWAL_PATTERNS   = Object.freeze([
        new RegExp(String.raw`^${POLITE_LEAD}(?:please\s+)?unassign\s+me\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:${AFFIRMATIVE_SUBJECT}unclaim(?:ing)?|unclaiming|unclaim\s+(?:this|it|#\d+))\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:${AFFIRMATIVE_SUBJECT}(?:withdraw(?:ing|n)?|withdrew)|withdrawing)\s+(?:(?:my|this|the)\s+claim|from\s+(?:this|it|#\d+))\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:${AFFIRMATIVE_SUBJECT}(?:drop(?:ping|ped)?|releas(?:e|ed|ing)|giv(?:e|en|ing)\s+(?:back|up))|(?:dropping|releasing|giving\s+(?:back|up)))\s+(?:(?:my|this|the)\s+)?claim\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:${AFFIRMATIVE_SUBJECT}step(?:ping|ped)?|stepping)\s+(?:back|away)\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:please\s+)?consider\s+(?:it|this)\s+available\b`, 'i'),
        new RegExp(String.raw`^${POLITE_LEAD}(?:the\s+)?(?:issue|this|it)\s+is\s+(?:now\s+)?(?:free|available)\s+for\s+(?:anyone|others|another)\b`, 'i')
    ]),
    MODAL_CLAUSE_WITHDRAWAL           = new RegExp(String.raw`^${POLITE_LEAD}(?:(?:i'?m|i\s+am)\s+(?:no\s+longer|not)\s+(?:able|going|planning)\s+to|(?:i\s+)?(?:can'?t|cannot|won'?t|will\s+not|(?:no\s+longer|not)\s+(?:able|going|planning)\s+to))\s+(?:be\s+able\s+to\s+)?(?:work(?:\s+on)?|take|continue|finish|proceed)\b(.*)$`, 'i'),
    WITHDRAWAL_TOPIC_WORD             = /\b(?:unclaim|unassign|withdraw|drop|releas|giv(?:e|en|ing)\s+(?:back|up)|step(?:ping)?\s+(?:back|away))/i,
    WITHDRAWAL_NEGATION_WORD          = /\b(?:not|never|cannot|without|no)\b|n't\b/i,
    DEFERRAL_CLAUSE_PATTERN           = /\b(?:before|by|until|till|today|tonight|tomorrow|this\s+(?:morning|afternoon|evening|week|weekend)|right\s+now|yet)\b/i,
    CONTINUATION_PATTERN      = /\b(?:(?:the\s+|a\s+)?(?:pr|pull\s+request|fix|patch|work|branch)\s+(?:comes|is\s+coming|will\s+be\s+(?:up|ready|open|opened|pushed|submitted|sent|soon|tomorrow|tonight|today|this\b|on\b|by\b)|is\s+(?:still\s+)?(?:underway|in\s+progress|ongoing|nearly\s+ready|almost\s+ready))|(?:i'?ll|i\s+will)\s+(?:push|open|submit|send|finish)|still\s+(?:working\s+on|underway|in\s+progress|on\s+it))\b/i,
    CLAIM_PATTERNS         = Object.freeze([
        /\b(i'?d|i would|i'?m|i am|i)\s+(really\s+|also\s+)?(like|love|want|wish|hope|happy|keen|eager)\s+(to\s+)?(work|take|claim|pick|handle|tackle|contribute|fix|give)\b/i,
        /\binterested\s+in\s+(working|taking|claiming|fixing|contributing|picking)\b/i,
        /\b(can|could|may)\s+i\s+(please\s+)?(work|take|claim|pick|handle|tackle|have|get|be\s+assigned)\b/i,
        /\bassign(ed)?\s+(this|it)\s+to\s+me\b/i,
        /\b(please\s+)?assign\s+me\b/i,
        new RegExp(String.raw`\b(i'?ll|i will|let me)\s+(also\s+)?(take|work\s+on|pick\s+up|handle|tackle|claim)\s+${CLAIM_TARGET}`, 'i'),
        new RegExp(String.raw`\b(i'?m|i am)\s+(already\s+|also\s+)?(working\s+on|starting\s+work\s+on|taking|claiming|picking\s+up|tackling|handling)\s+${CLAIM_TARGET}`, 'i'),
        new RegExp(String.raw`(?:^|[.!?\n]\s*)(claiming|taking|picking\s+up)\s+${CLAIM_TARGET}`, 'im'),
        /^\s*\/(assign|claim|take)\b/im
    ]);

/**
 * The comment text a claim is read from: quoted lines and fenced code removed, so a reply that quotes an assignment
 * ("it's yours") or a snippet is judged by its own words only, and the apostrophe look-alikes that smart punctuation
 * and some keyboard layouts type (’ ‘ ʼ ´) folded to the `'` every pattern spells.
 * @param {String} body
 * @returns {String}
 */
export function claimText(body = '') {
    return String(body)
        .replace(/```[\s\S]*?```/g, '')
        .replace(APOSTROPHE_LOOKALIKES, "'")
        .split('\n')
        .filter(line => !line.trimStart().startsWith('>'))
        .join('\n')
}

/**
 * Whether a comment asks to work on the issue. A question, thanks or a note about something else is not a claim, and
 * gets no reply: answering every comment would amplify exactly the noise a quiet issue should not carry.
 * @param {String} body
 * @returns {Boolean}
 */
export function isClaim(body) {
    const text = claimText(body);

    return CLAIM_PATTERNS.some(pattern => pattern.test(text))
}

/**
 * @summary Whether a comment carries an explicit slash claim command (`/claim`, `/assign`, or `/take`) outside quotes and code blocks.
 * @param {String} body
 * @returns {Boolean}
 */
export function isExplicitSlashClaim(body) {
    return SLASH_CLAIM_PATTERN.test(claimText(body))
}

/**
 * @summary Matches prose withdrawals only on non-question, non-conditional clauses stated affirmatively by the claimant.
 * @param {String} text Stripped comment text from {@link claimText}
 * @returns {Boolean}
 * @private
 */
function hasAffirmativeProseWithdrawal(text) {
    const cleaned = text.replace(INLINE_QUOTE_PATTERN, ' ');
    for (const rawSentence of cleaned.match(SENTENCE_MATCH_PATTERN) || []) {
        const sentence = rawSentence.trim();
        if (!sentence || sentence.endsWith('?') || CONDITIONAL_SENTENCE.test(sentence)) continue;
        for (const strongClause of sentence.split(STRONG_CLAUSE_SPLIT_PATTERN)) {
            let priorBlocked = false;
            for (const rawClause of strongClause.split(WEAK_CLAUSE_SPLIT_PATTERN)) {
                const clause = rawClause.trim();
                if (!clause) continue;
                if (!priorBlocked) {
                    if (AFFIRMATIVE_WITHDRAWAL_PATTERNS.some(pattern => pattern.test(clause))) return true;
                    const modal = clause.match(MODAL_CLAUSE_WITHDRAWAL);
                    if (modal && !DEFERRAL_CLAUSE_PATTERN.test(modal[1] || '')) return true;
                }
                if (PRIOR_NEGATION_OR_FRAME.test(clause)) {
                    const allowedInability = (PRIOR_INABILITY_REASON.test(clause) || PRIOR_CONTRAST_RESET.test(clause)) &&
                        !PRIOR_HARD_FRAME.test(clause) &&
                        !PRIOR_DANGLING_TAIL.test(clause);
                    if (!allowedInability) priorBlocked = true;
                }
            }
        }
    }
    return false
}

/**
 * @summary Detects sentences explicitly denying a withdrawal so later denials supersede an older `/unclaim`.
 * @param {String} text Stripped comment text from {@link claimText}
 * @returns {Boolean}
 * @private
 */
function hasWithdrawalDenial(text) {
    return text.split(/[.!?\n]+/).some(sentence =>
        WITHDRAWAL_TOPIC_WORD.test(sentence) && WITHDRAWAL_NEGATION_WORD.test(sentence)
    )
}

/**
 * Whether a comment gives a claim back ("I'm stepping back from this one"), which frees the issue for the next person.
 * Negated statements ("I am not withdrawing my claim"), active-work continuation notes, scheduled deferrals that still
 * signal ongoing work, and comments that also claim the issue return `false`.
 * @param {String} body
 * @returns {Boolean}
 */
export function isWithdrawal(body) {
    const text = claimText(body);

    if (CLAIM_PATTERNS.some(pattern => pattern.test(text))) return false;
    if (SLASH_WITHDRAWAL_PATTERN.test(text)) return true;
    if (CONTINUATION_PATTERN.test(text)) return false;

    return hasAffirmativeProseWithdrawal(text)
}

/**
 * Whether a comment author is outside the team and human: only their claims get an automatic reply.
 * @param {Object} comment A REST issue comment: `user.login`, `user.type`, `author_association`
 * @returns {Boolean}
 */
export function isOutsideHuman(comment) {
    return comment?.user?.type !== 'Bot' && !TEAM_ASSOCIATIONS.includes(comment?.author_association)
}

/**
 * Whether a repository permission belongs to the team. A caller asks it where {@link isOutsideHuman} cannot decide:
 * a pull request's `author_association` hides a membership that is not public, in a merge event's payload and for a
 * workflow's token alike, so a team account reads as `CONTRIBUTOR` there. An issue comment's payload does name it.
 * @param {String} permission `permission` of `GET /repos/{owner}/{repo}/collaborators/{username}/permission`
 * @returns {Boolean}
 * @throws {Error} When the value names no permission: an account that cannot be told apart is not an outside one
 */
export function isTeamPermission(permission) {
    if (TEAM_PERMISSIONS.includes(permission)) return true;

    if (!OUTSIDE_PERMISSIONS.includes(permission)) throw new Error(`"${permission}" names no repository permission`);

    return false
}

/**
 * The curated label an issue carries, preferring the first matching label in `offeredLabels` (`good first issue`,
 * `help wanted`, `help appreciated`), or null when it carries none.
 * @param {Object} issue A REST issue: `labels[].name`
 * @param {String[]} [offeredLabels=CURATED_LABELS] Allowed offered labels from policy
 * @returns {String|null}
 */
export function curatedLabel(issue, offeredLabels = CURATED_LABELS) {
    const names = (issue?.labels || []).map(label => typeof label === 'string' ? label : label.name);
    const list  = Array.isArray(offeredLabels) && offeredLabels.length > 0 ? offeredLabels : CURATED_LABELS;

    return list.find(label => names.includes(label)) || null
}

/**
 * @summary Whether `issue` is an uncurated issue filed by the outside human `user`.
 * @param {Object} issue A REST issue (`labels`, `pull_request`, `author_association`, `user`)
 * @param {Object} user A REST user (`id`, `login`, `type`)
 * @returns {Boolean}
 */
export function isOwnUncuratedIssue(issue, user) {
    if (!issue || issue.pull_request || curatedLabel(issue) || !isOutsideHuman(issue)) {
        return false
    }

    return user?.type !== 'Bot' && sameAccount(user, issue.user)
}

/**
 * @summary Match a renamed account by numeric id. Compare logins only when either id is unavailable.
 * @param {Object} a REST user
 * @param {Object} b REST user
 * @returns {Boolean}
 */
function sameAccount(a, b) {
    if (typeof a?.login !== 'string' || !a.login || typeof b?.login !== 'string' || !b.login) return false;
    return isPositiveInt(a.id) && isPositiveInt(b.id) ? a.id === b.id : lower(a.login) === lower(b.login)
}

/**
 * @summary Resolve an issue-comment delivery to the same outside contributor's current comment.
 * @param {Object} trigger Comment from the event
 * @param {Object[]} comments Current paginated issue comments
 * @returns {Object|null} The live comment, or null if the event no longer identifies an eligible author and comment
 */
export function currentIssueComment(trigger, comments) {
    if (!isPositiveInt(trigger?.id)) return null;

    const current = comments.find(item => item.id === trigger.id);
    return current && isOutsideHuman(current) && sameAccount(trigger.user, current.user) ? current : null
}

/**
 * Identifies a reply to this claimant. A refusal can be reconsidered on a later explicit claim.
 * @param {String} login
 * @returns {String}
 */
export function replyMarker(login) {
    return `${MARKER_PREFIX}@${String(login).toLowerCase()} -->`
}

/**
 * @summary Identifies the bot confirmation reply for a claimant's withdrawal.
 * @param {String} login
 * @returns {String}
 */
export function withdrawalMarker(login) {
    return `${MARKER_PREFIX}withdrawn:@${String(login).toLowerCase()} -->`
}

/** @summary Lowercases a login or identifier safely. */
function lower(value) {
    return String(value || '').toLowerCase()
}

/** @summary Orders REST comments, including comments posted in the same second. */
function follows(later, earlier) {
    return later.created_at > earlier.created_at ||
        (later.created_at === earlier.created_at && later.id > earlier.id)
}

/** @summary True when `value` is a safe positive integer. */
function isPositiveInt(value) {
    return Number.isSafeInteger(value) && value > 0
}

/** @summary Formats a grammatical human list ("a", "a and b", "a, b and c"). */
function formatList(items) {
    return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]
}

/** @summary Builds the shared automatic-reply footer pointing to `CONTRIBUTING.md` and carrying optional markers. */
function replyFooter(repoUrl, marker = '', {extra = '', kind = 'reply'} = {}) {
    const sub = `<sub>An automatic ${kind}.${extra ? ` ${extra}` : ''} [How claims work](${repoUrl}/blob/dev/CONTRIBUTING.md)</sub>`;
    return marker ? `${sub}\n${marker}` : sub
}

/** @summary Shared markdown options block naming rotated claimable alternatives or the open-issues search link. */
function alternativeOptions({alternatives = [], label, repoUrl}) {
    const listUrl = `${repoUrl}/issues?q=${encodeURIComponent(`is:issue is:open label:"${label}" no:assignee -linked:pr -is:blocked`)}`;

    return alternatives.length > 0
        ? [`These \`${label}\` issues are open and nobody holds them:`, '', ...alternatives.map(number => `- #${number}`), '', `The [full list](${listUrl}) has the rest. Comment on one to claim it.`]
        : [`Check the [list of open \`${label}\` issues](${listUrl}) for another issue to claim.`]
}

/** @summary Sorts REST comments or events in chronological creation order (breaking timestamp ties by id). */
function sortByCreation(items = []) {
    return [...items].sort((a, b) => {
        const aTime = String(a?.created_at || ''), bTime = String(b?.created_at || '');
        if (aTime !== bTime) return aTime < bTime ? -1 : 1;
        return (a?.id || 0) - (b?.id || 0)
    })
}

/**
 * @summary Check for a withdrawal after a comment, ignoring withdrawals before it became a claim.
 * @param {Object[]} comments
 * @param {String} loginLower
 * @param {Object} afterComment
 * @param {Number} [effectiveMs=-Infinity]
 * @returns {Boolean}
 */
function hasWithdrawalAfter(comments, loginLower, afterComment, effectiveMs = -Infinity) {
    return comments.some(later => lower(later.user?.login) === loginLower && follows(later, afterComment) &&
        Date.parse(later.created_at) >= effectiveMs && isWithdrawal(later.body))
}

/** @summary True when `loginLower` received an `unassigned` event strictly after `afterMs`. */
function hasUnassignedAfter(events, loginLower, afterMs) {
    return events.some(ev => ev.event === 'unassigned' && lower(ev.assignee?.login) === loginLower && Date.parse(ev.created_at) > afterMs)
}

/** @summary True when `reply` is a matching bot refusal covering `claim` (by `claim-refused` id or chronological position). */
function isRefusalCovering(reply, loginLower, claim, {matcher = refusedClaim, beforeComment = null} = {}) {
    if (!matcher(reply, loginLower)) return false;
    const through = reply.body.match(REFUSED_COMMENT);
    return through ? claim.id <= Number(through[1]) : follows(reply, claim) && (!beforeComment || follows(beforeComment, reply))
}

/** @summary Open pull requests in `repoLower` authored by `loginLower`, optionally excluding `excludeNumber`. */
function openPrsBy(openPullRequests, repoLower, loginLower, excludeNumber = null) {
    return openPullRequests.filter(pr =>
        (excludeNumber === null || pr.number !== excludeNumber) &&
        lower(pr.repository) === repoLower &&
        lower(pr.author) === loginLower
    )
}

/** @summary Validates pull-request author identity and timestamps so unknown identities fail visibly. */
function assertPullRequestIdentity(pullRequest, {requireClosedAt = false} = {}) {
    if (!isPositiveInt(pullRequest?.number)) throw new Error(`Invalid pull request number: ${pullRequest?.number}`);
    if (pullRequest?.user?.type === 'Bot') throw new Error(`Pull request #${pullRequest.number} belongs to a bot account`);
    if (typeof pullRequest?.user?.login !== 'string' || !pullRequest.user.login) throw new Error(`Pull request #${pullRequest.number} has no author login`);
    if (!isPositiveInt(pullRequest?.user?.id)) throw new Error(`Pull request #${pullRequest.number} has no numeric author id`);
    if (!Number.isFinite(Date.parse(pullRequest?.created_at))) throw new Error(`Pull request #${pullRequest.number} has an invalid created_at timestamp`);
    if (requireClosedAt && !Number.isFinite(Date.parse(pullRequest?.closed_at))) throw new Error(`Pull request #${pullRequest.number} has an invalid closed_at timestamp`)
}

/** @summary True when a comment or reaction came from the workflow bot account. */
function isWorkflowBotComment(reply) {
    return reply?.user?.type === 'Bot' && reply.user.login === 'github-actions[bot]'
}

/**
 * @summary Matches the responder's eyes on this request only. An edit that starts a new claim
 * leaves old reactions attached, so a count or a reaction before the effective request cannot settle it.
 * @param {Object} comment Issue comment with reactions read from its own endpoint
 * @param {Object} effective Result of effectiveClaimTimestamp
 * @param {Number} atMs Last observable instant
 * @returns {Boolean}
 */
function hasQuietRefusal(comment, effective, atMs) {
    return effective.status === 'exact' && Array.isArray(comment.claimReactions) && comment.claimReactions.some(reaction => {
        const time = parseStrictIsoMs(reaction?.created_at);
        return reaction?.content === 'eyes' && isWorkflowBotComment(reaction) && time >= effective.ms && time <= atMs
    })
}

/**
 * @summary An uncurated notice names a login only. Keep ambiguous requests pending and leave later retries alone.
 * @param {Object} claim Candidate comment
 * @param {Object} effective Result of effectiveClaimTimestamp
 * @param {Object[]} ownComments Comments from the same claimant
 * @param {Object[]} botComments Workflow replies through the observation time
 * @returns {Boolean}
 */
function hasUncuratedNotice(claim, effective, ownComments, botComments) {
    if (effective.status !== 'exact' || !isExplicitSlashClaim(claim.body)) return false;
    const marker = uncuratedMarker(claim.user.login);
    return botComments.some(reply => reply.body?.trimEnd().endsWith(marker) && follows(reply, claim) &&
        Date.parse(reply.created_at) >= effective.ms &&
        !ownComments.some(other => other.id !== claim.id && isExplicitSlashClaim(other.body) && follows(reply, other)))
}

/** @summary Identifies a workflow reply deferring a request for an uncurated issue to maintainer triage. */
function uncuratedMarker(login) {
    return `${MARKER_PREFIX}uncurated:@${lower(login)} -->`
}

/** @summary Only this workflow's bot can issue a claim receipt or own a refusal to update. */
function isClaimReply(reply, login) {
    return isWorkflowBotComment(reply) && reply.body?.includes(replyMarker(login))
}

/** @summary Only this workflow's bot can record a withdrawal release confirmation. */
function isWithdrawalReply(reply, login) {
    return isWorkflowBotComment(reply) && Boolean(reply.body?.includes(withdrawalMarker(login)))
}

/** @summary Parses a strict ISO-8601 timestamp with timezone (`Z` or `±HH:MM`) or finite epoch ms, rejecting rollovers. */
function parseStrictIsoMs(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value !== 'string') return NaN;
    const match = ISO_TIMESTAMP.exec(value);
    if (!match) return NaN;
    const [, y, m, d, h, min, s, frac, tz, sign, oh, om] = match,
          [year, month, day, hour, minute, second]       = [y, m, d, h, min, s].map(Number),
          ms                                             = frac ? Number(frac.padEnd(3, '0')) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return NaN;
    let offsetMs = 0;
    if (tz !== 'Z') {
        const [offH, offM] = [Number(oh), Number(om)];
        if (offH > 23 || offM > 59) return NaN;
        offsetMs = (sign === '+' ? -1 : 1) * (offH * 60 + offM) * 60000
    }
    const utc = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
    return (utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day)
        ? utc.getTime() + offsetMs
        : NaN
}

/** @summary Resolves the policy activation boundary in epoch ms (`Infinity` when explicitly disabled with `null`). */
function resolvePolicySinceMs(policySince = CLAIM_24H_SINCE) {
    if (policySince === null) return Infinity;
    const ms = parseStrictIsoMs(policySince);
    if (!Number.isFinite(ms)) throw new TypeError(`Invalid claim policy activation timestamp: ${policySince}`);
    return ms
}

/** @summary Returns the latest `reopened` event timestamp at or before `atMs`, or `-Infinity` if never reopened. */
export function latestReopenEpochMs(events = [], atMs = Infinity) {
    let latest = -Infinity;
    for (const ev of events || []) {
        if (ev?.event !== 'reopened') continue;
        const ms = Date.parse(ev.created_at);
        if (Number.isFinite(ms) && ms <= atMs && ms > latest) latest = ms
    }
    return latest
}

/** @summary Walks chronological revision edits backward from latest to find when `predicate` entered its current run. */
function earliestContiguousRevisionMs(edits, body, createdMs, updatedMs, predicate) {
    if (edits.length < 1) return {editId: null, ms: createdMs};
    const revisions = edits.map(entry => ({
        editId: isPositiveInt(entry?.id) ? entry.id : null,
        ms    : Date.parse(entry?.editedAt),
        text  : entry?.diff ?? ''
    }));
    if (revisions.some(rev => !Number.isFinite(rev.ms))) return null;
    revisions.sort((a, b) => a.ms - b.ms || (a.editId || 0) - (b.editId || 0));
    const tailMs = Number.isFinite(updatedMs) ? Math.max(createdMs, updatedMs) : createdMs;
    if (revisions.at(-1).text !== body || revisions.at(-1).ms < tailMs) {
        revisions.push({editId: null, ms: Math.max(tailMs, revisions.at(-1).ms), text: body})
    }
    let idx = revisions.length - 1;
    while (idx > 0 && predicate(revisions[idx - 1].text)) idx--;
    return {editId: revisions[idx].editId, ms: revisions[idx].ms}
}

/**
 * @summary Computes the effective timestamp at which a comment became a valid claim (anti-gaming edit history).
 * @param {Object} comment REST/GraphQL comment (`created_at`, optional `updated_at`, `userContentEdits`, `editsIncomplete`)
 * @returns {{at: String|null, editId: Number|null, ms: Number, status: String}}
 */
export function effectiveClaimTimestamp(comment) {
    const createdMs = Date.parse(comment?.created_at);
    if (!Number.isFinite(createdMs) || comment?.editsIncomplete === true) return {at: null, editId: null, ms: NaN, status: 'unknown'};
    if (!isClaim(comment?.body)) return {at: null, editId: null, ms: NaN, status: 'not-claim'};

    const updatedMs = Date.parse(comment?.updated_at);
    if (Array.isArray(comment?.userContentEdits)) {
        const found = earliestContiguousRevisionMs(comment.userContentEdits, comment.body, createdMs, updatedMs, isClaim);
        return found
            ? {at: new Date(found.ms).toISOString(), editId: found.editId, ms: found.ms, status: 'exact'}
            : {at: null, editId: null, ms: NaN, status: 'unknown'}
    }
    if (Number.isFinite(updatedMs) && updatedMs > createdMs) {
        return {at: new Date(updatedMs).toISOString(), editId: null, ms: updatedMs, status: 'conservative'}
    }
    return {at: new Date(createdMs).toISOString(), editId: null, ms: createdMs, status: 'exact'}
}

/** @summary Deterministic event tie-break ordering comparing effective timestamp first, then immutable event ID. */
function compareEffective(a, b) {
    const aMs = a.effectiveMs ?? Date.parse(a.created_at), bMs = b.effectiveMs ?? Date.parse(b.created_at);
    return aMs !== bMs ? aMs - bMs : (a.effectiveId ?? a.id ?? 0) - (b.effectiveId ?? b.id ?? 0)
}

/** @summary Parses the latest valid finite explicit maintainer claim extension in the active claim cycle. */
export function parseFiniteExtension(comments = [], {afterMs = -Infinity, atMs = Infinity, issueNumber = null, login}) {
    const targetLower = lower(login);
    if (!targetLower) return null;
    let best = null;

    for (const item of sortByCreation(comments)) {
        const ms = Date.parse(item?.created_at);
        if (!Number.isFinite(ms) || ms < afterMs || ms > atMs) continue;

        if (isWorkflowBotComment(item)) {
            for (const rec of claimRecords([item])) {
                if (rec.kind !== 'extension' || lower(rec.login) !== targetLower || (isPositiveInt(issueNumber) && rec.issue !== issueNumber)) continue;
                const untilMs = parseStrictIsoMs(rec.until);
                if (Number.isFinite(untilMs) && untilMs > afterMs) best = {by: item.user.login, commentId: item.id, until: new Date(untilMs).toISOString(), untilMs}
            }
            continue
        }

        if (item?.user?.type === 'Bot' || !TEAM_ASSOCIATIONS.includes(item?.author_association)) continue;
        const match = EXTENSION_DIRECTIVE_PATTERN.exec(claimText(item.body));
        if (!match || lower(match[1]) !== targetLower) continue;
        const untilMs = parseStrictIsoMs(match[2].replace(/[.,;!?]+$/, ''));
        if (Number.isFinite(untilMs) && untilMs > afterMs) {
            best = {by: item.user?.login || 'maintainer', commentId: item.id, until: new Date(untilMs).toISOString(), untilMs}
        }
    }
    return best
}

/** @summary True when `pr` is a minimal `{number, author, repository}` stub carrying no rich qualification fields. */
function isMinimalPrStub(pr) {
    return pr.createdAt === undefined && pr.isDraft === undefined && pr.mergeable === undefined &&
        pr.mergeStateStatus === undefined && pr.statusCheckRollup === undefined &&
        pr.changedFiles === undefined && pr.additions === undefined && pr.deletions === undefined &&
        !Array.isArray(pr.reviews) && !Array.isArray(pr.commits) &&
        !Array.isArray(pr.timelineItems) && !Array.isArray(pr.userContentEdits)
}

/**
 * @summary Whether a linked pull request is blocked by a merge conflict with its base branch (`mergeable: CONFLICTING`
 * or `mergeStateStatus: DIRTY`) or failing commit/check status (`statusCheckRollup.state: FAILURE` or `ERROR`).
 * Pending checks and branch-protection review waits (`mergeStateStatus: BLOCKED` without failing checks) are not
 * treated as blocked.
 * @param {Object} pr Linked pull request mapped from GraphQL
 * @returns {Boolean}
 */
export function isPullRequestBlocked(pr) {
    const mergeable        = String(pr?.mergeable || '').toUpperCase(),
          mergeStateStatus = String(pr?.mergeStateStatus || '').toUpperCase(),
          checkState       = String(pr?.statusCheckRollup?.state || '').toUpperCase();

    return mergeable === 'CONFLICTING' ||
        mergeStateStatus === 'DIRTY' ||
        checkState === 'FAILURE' ||
        checkState === 'ERROR'
}

/** @summary Resolves the earliest contiguous timestamp at which `pr` linked `issueNumber`, via body edits or sidebar events. */
function effectivePrLinkMs(pr, {atMs, createdAtMs, issueNumber, repository, timeline}) {
    let   bodyLinkedMs = NaN;
    const linksIssue   = text => closeTargets(text, repository).includes(issueNumber);
    if (typeof pr.body === 'string' && isPositiveInt(issueNumber) && linksIssue(pr.body)) {
        if (Array.isArray(pr.userContentEdits) && pr.userContentEdits.length > 0) {
            const found = earliestContiguousRevisionMs(pr.userContentEdits, pr.body, createdAtMs, Date.parse(pr.updatedAt), linksIssue);
            if (!found) return NaN;
            bodyLinkedMs = found.ms
        } else {
            bodyLinkedMs = createdAtMs
        }
    }

    let sidebarLinkedMs = NaN;
    for (const ev of timeline) {
        const type = ev.__typename, target = ev.subject?.number, ms = Date.parse(ev.created_at);
        if (type !== 'ConnectedEvent' && type !== 'DisconnectedEvent') continue;
        if ((isPositiveInt(issueNumber) && isPositiveInt(target) && target !== issueNumber) || !Number.isFinite(ms) || ms > atMs) continue;
        sidebarLinkedMs = type === 'ConnectedEvent' ? ms : NaN
    }

    const candidates = [bodyLinkedMs, sidebarLinkedMs].filter(Number.isFinite);
    if (candidates.length > 0) return Math.min(...candidates);
    return (typeof pr.body === 'string' && isPositiveInt(issueNumber)) ? null : createdAtMs
}

/** @summary True when a commit entry changes at least one file (rejects empty/no-op commits and non-author merge syncs). */
function isSubstantiveAuthorCommit(entry, prAuthorLower) {
    const c = entry?.commit ?? entry;
    if (!c) return false;
    const authorLogin = lower(c.author?.user?.login);
    if (authorLogin && prAuthorLower && authorLogin !== prAuthorLower && (c.parents?.totalCount ?? 1) >= 2) return false;
    const files = c.changedFilesIfAvailable, adds = c.additions, dels = c.deletions;
    if (files === 0 || (adds === 0 && dels === 0)) return false;
    return (Number.isFinite(files) && files > 0) || (Number.isFinite(adds) && adds > 0) || (Number.isFinite(dels) && dels > 0)
}

/**
 * @summary Evaluates whether an open upstream PR qualifies as a timely, substantive, ready-for-review, linked
 * delivery and tracks its post-`CHANGES_REQUESTED` 24-hour author response clock (team reviews only).
 * @param {Object} pr Open pull request descriptor mapped by `claim-responder.yml`
 * @param {Object} options
 * @param {Number} options.atMs Evaluation timestamp in epoch ms
 * @param {String} [options.claimantLogin] PR/claimant login
 * @param {Number} [options.deadlineMs=Infinity] Initial delivery deadline in epoch ms
 * @param {Number|null} [options.extensionUntilMs=null] Explicit finite extension deadline in epoch ms
 * @param {Number} [options.issueNumber] Target issue number
 * @param {Boolean} [options.rejectBlocked=false] Reject PRs with base conflicts or failing checks (competing-PR fallback)
 * @param {String} options.repository `owner/name`
 * @returns {Object}
 */
export function evaluatePullRequestQualification(pr, {atMs, claimantLogin, deadlineMs = Infinity, extensionUntilMs = null, issueNumber, rejectBlocked = false, repository}) {
    if (!pr || lower(pr.repository) !== lower(repository) || (pr.state && pr.state !== 'OPEN')) return {qualified: false, reason: 'not-open-upstream'};
    if (pr.historyIncomplete === true) return {qualified: false, reason: 'incomplete-pr-history', unknown: true};
    if (rejectBlocked && isPullRequestBlocked(pr)) return {qualified: false, reason: 'blocked-pr'};
    if (isMinimalPrStub(pr)) return {qualified: true, reason: 'minimal-open-pr', status: 'protected-pr'};

    if ((Number.isFinite(pr.changedFiles) && pr.changedFiles < 1) ||
        (Number.isFinite(pr.additions) && Number.isFinite(pr.deletions) && (pr.additions + pr.deletions) < 1)) {
        return {qualified: false, reason: 'not-substantive'}
    }

    const createdAtMs = pr.createdAt === undefined ? NaN : Date.parse(pr.createdAt);
    if (pr.createdAt !== undefined && !Number.isFinite(createdAtMs)) return {qualified: false, reason: 'incomplete-pr-history', unknown: true};

    const timeline = sortByCreation((pr.timelineItems || []).map(ev => ({...ev, created_at: ev.createdAt})))
        .filter(ev => Date.parse(ev.created_at) <= atMs);
    const isDraftEv = ev => ev.__typename === 'ConvertToDraftEvent',
          isReadyEv = ev => ev.__typename === 'ReadyForReviewEvent',
          draftTr   = timeline.filter(ev => isDraftEv(ev) || isReadyEv(ev)),
          isDraft   = draftTr.length > 0 ? isDraftEv(draftTr.at(-1)) : Boolean(pr.isDraft),
          readyEvs  = draftTr.filter(isReadyEv),
          readyAtMs = readyEvs.length > 0 ? Date.parse(readyEvs.at(-1).created_at) : createdAtMs,
          linkedMs  = effectivePrLinkMs(pr, {atMs, createdAtMs, issueNumber, repository, timeline});

    if (linkedMs === null) return {qualified: false, reason: 'unlinked-pr'};
    if (Number.isNaN(linkedMs) && pr.userContentEdits?.length > 0) return {qualified: false, reason: 'incomplete-pr-history', unknown: true};

    const effectiveDeadlineMs = Math.max(deadlineMs, extensionUntilMs ?? -Infinity),
          firstReadyMs        = readyEvs.length > 0 ? Date.parse(readyEvs[0].created_at) : (!Boolean(pr.isDraft) || draftTr.some(isDraftEv) ? createdAtMs : NaN),
          qTimes              = [createdAtMs, isDraft ? firstReadyMs : readyAtMs, linkedMs].filter(Number.isFinite),
          qualifiedAtMs       = qTimes.length > 0 ? Math.max(...qTimes) : NaN;

    if (Number.isFinite(effectiveDeadlineMs) && Number.isFinite(qualifiedAtMs) && qualifiedAtMs > effectiveDeadlineMs) {
        return {qualified: false, qualifiedAt: new Date(qualifiedAtMs).toISOString(), reason: 'late-pr'}
    }
    if (isDraft && (!Number.isFinite(firstReadyMs) || firstReadyMs > effectiveDeadlineMs)) return {qualified: false, reason: 'draft-pr'};

    const prAuthorLower = lower(pr.author ?? claimantLogin), latestByRev = new Map();
    const sortedReviews = [...(pr.reviews || [])].map(r => ({
        association: String(r.authorAssociation || '').toUpperCase(),
        author     : lower(r.author?.login),
        id         : r.databaseId ?? 0,
        ms         : Date.parse(r.submittedAt),
        state      : String(r.state || '').toUpperCase()
    })).filter(r => Number.isFinite(r.ms) && r.ms <= atMs && r.author !== prAuthorLower && TEAM_ASSOCIATIONS.includes(r.association))
        .sort((a, b) => a.ms - b.ms || a.id - b.id);

    for (const r of sortedReviews) {
        if (['CHANGES_REQUESTED', 'APPROVED', 'DISMISSED'].includes(r.state)) latestByRev.set(r.author || `anon-${r.id}`, r)
    }

    const activeRcs = [...latestByRev.values()].filter(r => r.state === 'CHANGES_REQUESTED');
    if (activeRcs.length < 1) {
        return isDraft ? {qualified: false, reason: 'draft-pr'}
            : {qualified: true, qualifiedAt: Number.isFinite(qualifiedAtMs) ? new Date(qualifiedAtMs).toISOString() : null, reason: 'awaiting-project-wait', status: 'protected-pr'}
    }

    const rcMs             = Math.max(...activeRcs.map(r => r.ms));
    let   reviewDeadlineMs = Math.max(rcMs + REVIEW_WINDOW_MS, extensionUntilMs ?? -Infinity), lastPushMs = null;
    const substantiveMs    = (pr.commits || []).filter(entry => isSubstantiveAuthorCommit(entry, prAuthorLower))
        .map(entry => { const c = entry?.commit ?? entry; return Date.parse(c.pushedDate ?? c.committedDate) })
        .filter(ms => Number.isFinite(ms) && ms > rcMs && ms <= atMs).sort((a, b) => a - b);

    for (const commitMs of substantiveMs) {
        if (commitMs > reviewDeadlineMs) break;
        lastPushMs = commitMs;
        reviewDeadlineMs = Math.max(reviewDeadlineMs, commitMs + REVIEW_WINDOW_MS, extensionUntilMs ?? -Infinity)
    }

    if (lastPushMs !== null) {
        if (!isDraft) {
            return {qualified: true, reason: 'review-response-submitted', renewedAt: new Date(lastPushMs).toISOString(), status: 'protected-pr'}
        }
        return atMs <= reviewDeadlineMs
            ? {deadlineMs: reviewDeadlineMs, qualified: true, reason: 'review-response-renewed', renewedAt: new Date(lastPushMs).toISOString(), status: 'review-response-active'}
            : {deadlineMs: reviewDeadlineMs, qualified: false, reason: 'review-response-expired', status: 'review-response-expired'}
    }

    return atMs <= reviewDeadlineMs
        ? {deadlineMs: reviewDeadlineMs, qualified: true, reason: 'review-response-open', reviewRequestedAt: new Date(rcMs).toISOString(), status: 'review-response-active'}
        : {deadlineMs: reviewDeadlineMs, qualified: false, reason: 'review-response-expired', status: 'review-response-expired'}
}

/**
 * @summary Find the latest unreleased acceptance in the current epoch, even if the request was deleted.
 * A quiet refusal has no reply. Only the bot receipt identifies which later request actually succeeded.
 * @param {Object} options Ordered history through the evaluation time and the grandfathering boundary
 * @returns {Object|null}
 */
function latestAcceptance({acceptedBefore, botComments, epochMs, events, issue, login, ownComments, repository}) {
    for (let i = botComments.length - 1; i >= 0; i--) {
        const reply = botComments[i], at = Date.parse(reply.created_at);
        if (at < epochMs) break;
        const records = claimRecords([reply]).filter(r => r.kind === 'claim'),
              receipt = records.findLast(r => r.issue === issue?.number && lower(r.repo) === lower(repository) && lower(r.login) === login);
        if (!receipt && (records.length || !(at < acceptedBefore) || !isClaimReply(reply, login) || refusedClaim(reply, login))) continue;

        const start = receipt ? parseStrictIsoMs(receipt.effectiveAt) : at,
              claim = receipt && ownComments.find(c => c.id === receipt.triggerCommentId);
        if (!(start >= epochMs && start <= at) || (claim && effectiveClaimTimestamp(claim).ms !== start)) continue;
        if (receipt && botComments.some(c => refusedClaim(c, login) && Number(c.body.match(REFUSED_COMMENT)?.[1]) === receipt.triggerCommentId)) return null;
        if (hasUnassignedAfter(events, login, start) || hasWithdrawalAfter(ownComments, login, claim || reply, start)) return null;
        return {commentId: receipt?.triggerCommentId, effectiveMs: start, receiptId: reply.id}
    }
    return null
}

/**
 * @summary Single canonical claim state machine evaluating a contributor's claim lifecycle at `at` within the current
 * reopen epoch, enforcing 24h effective claim-comment timing, edit-history anti-gaming, PR protection, post-review
 * response clocks, finite maintainer extensions, and pre-activation 3-day grandfathering.
 * @param {Object} options
 * @param {Number} [options.acceptedBefore] Also recognize unversioned bot acceptances before this epoch millisecond
 * @param {String|Number} options.at Evaluation timestamp (ISO string or epoch ms)
 * @param {String} options.claimant Contributor login
 * @param {Object[]} [options.comments=[]] Issue comments
 * @param {Object[]} [options.events=[]] Issue events
 * @param {Object} [options.issue] Target issue
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests targeting the issue
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} [options.repository=''] `owner/name`
 * @returns {Object}
 */
export function evaluateClaimState({acceptedBefore, at, claimant, comments = [], events = [], issue, openPullRequests = [], policySince = CLAIM_24H_SINCE, repository = ''}) {
    const atMs = typeof at === 'number' ? at : Date.parse(at), policySinceMs = resolvePolicySinceMs(policySince), loginLower = lower(claimant);
    if (!Number.isFinite(atMs)) throw new Error(`Invalid claim evaluation timestamp: ${at}`);
    if (!loginLower) return {policy: '24h', status: 'none'};

    const epochMs        = latestReopenEpochMs(events, atMs),
          sortedComments = sortByCreation(comments).filter(c => Date.parse(c?.created_at) <= atMs),
          sortedEvents   = sortByCreation(events).filter(ev => Date.parse(ev?.created_at) <= atMs),
          isAssigned     = (issue?.assignees || []).some(a => lower(a?.login) === loginLower);

    const botComments = sortedComments.filter(isWorkflowBotComment),
          ownComments = sortedComments.filter(c => lower(c.user?.login) === loginLower),
          allAssign   = sortedEvents.filter(ev => ev.event === 'assigned' && lower(ev.assignee?.login) === loginLower),
          epochAssign = allAssign.filter(ev => Date.parse(ev.created_at) >= epochMs),
          receipt     = latestAcceptance({acceptedBefore, botComments, epochMs, events: sortedEvents, issue, login: loginLower, ownComments, repository}),
          liveClaims  = [];

    if ((!receipt || ownComments.length) && !isOutsideAssignee(loginLower, {comments: sortedComments, issue})) {
        return {policy: 'team', status: isAssigned ? 'team' : 'none'}
    }

    for (const c of ownComments) {
        if (!isOutsideHuman(c) || !isClaim(c.body)) continue;
        const eff = effectiveClaimTimestamp(c);
        if (eff.status === 'unknown') return {policy: '24h', reason: 'incomplete-edit-history', status: 'unknown'};
        if (eff.ms < epochMs || eff.ms > atMs || hasQuietRefusal(c, eff, atMs) || hasUncuratedNotice(c, eff, ownComments, botComments) ||
            botComments.some(reply => isRefusalCovering(reply, loginLower, c)) ||
            hasWithdrawalAfter(ownComments, loginLower, c, eff.ms) || hasUnassignedAfter(sortedEvents, loginLower, eff.ms)) continue;
        liveClaims.push({comment: c, effectiveAt: eff.at, effectiveId: eff.editId ?? c.id, effectiveMs: eff.ms})
    }
    liveClaims.sort(compareEffective);

    if (isAssigned && isWithdrawnOutsideAssignee(loginLower, {
        comments: sortedComments.filter(c => Date.parse(c.created_at) >= epochMs),
        events  : sortedEvents.filter(ev => Date.parse(ev.created_at) >= epochMs),
        issue
    })) return {policy: '24h', reason: 'withdrawn', status: 'withdrawn'};

    const firstClaim = liveClaims[0],
          commentId  = receipt?.commentId ?? firstClaim?.comment.id ?? null;
    let claimStartMs = receipt?.commentId ? receipt.effectiveMs : firstClaim?.effectiveMs ?? receipt?.effectiveMs;
    if (claimStartMs === undefined) {
        if (!isAssigned) return {policy: '24h', status: 'none'};
        if (epochAssign.length) claimStartMs = Date.parse(epochAssign.at(-1).created_at);
        else if (allAssign.length) return {policy: '24h', reason: 'pre-reopen-epoch', status: 'expired'};
        else if (lower(issue?.user?.login) === loginLower && Number.isFinite(Date.parse(issue?.created_at))) claimStartMs = Date.parse(issue.created_at);
        else return {policy: '24h', status: 'none'}
    }

    const legacyPromise = botComments.some(reply => isClaimReply(reply, loginLower) && !refusedClaim(reply, loginLower) &&
            Date.parse(reply.created_at) >= claimStartMs && String(reply.body || '').toLowerCase().includes(LEGACY_PROMISE_TEXT)),
          origin        = {commentId, effectiveAt: new Date(claimStartMs).toISOString(), effectiveMs: claimStartMs},
          ext           = parseFiniteExtension(sortedComments, {afterMs: claimStartMs, atMs, issueNumber: issue?.number, login: claimant}),
          ownPrs        = repository ? openPrsBy(openPullRequests, lower(repository), loginLower).filter(pr => !isThroughputHeldPr(pr, repository)) : [];

    if (receipt) origin.receiptId = receipt.receiptId;
    if (claimStartMs < policySinceMs || legacyPromise) {
        if (ownPrs.length > 0) return {...origin, policy: '3d-grandfathered', protectingPr: ownPrs[0], reason: 'open-pr-hold', status: 'protected-pr'};
        const activityTimes = [
            claimStartMs,
            ...ownComments.filter(c => Date.parse(c.created_at) >= epochMs && !isWithdrawal(c.body)).map(c => Date.parse(c.created_at)),
            ...epochAssign.map(ev => Date.parse(ev.created_at)),
            ...(lower(issue?.user?.login) === loginLower && Number.isFinite(Date.parse(issue?.created_at)) && Date.parse(issue.created_at) >= epochMs ? [Date.parse(issue.created_at)] : [])
        ].filter(Number.isFinite);
        const lastActivityMs = Math.max(...activityTimes), deadlineMs = Math.max(lastActivityMs + LEGACY_WINDOW_MS, ext?.untilMs ?? -Infinity);
        return atMs <= deadlineMs
            ? {...origin, deadlineMs, lastActivityMs, policy: '3d-grandfathered', reason: 'grandfathered-3d', status: 'active'}
            : {...origin, deadlineMs, lastActivityMs, policy: '3d-grandfathered', reason: 'expired-3d', status: 'expired'}
    }

    const baseDeadlineMs    = claimStartMs + CLAIM_WINDOW_MS, effectiveDeadlineMs = Math.max(baseDeadlineMs, ext?.untilMs ?? -Infinity);
    let   expiredReviewEval = null;
    for (const pr of ownPrs) {
        const evalPr = evaluatePullRequestQualification(pr, {atMs, claimantLogin: claimant, deadlineMs: baseDeadlineMs, extensionUntilMs: ext?.untilMs ?? null, issueNumber: issue?.number, repository});
        if (evalPr.unknown) return {...origin, deadlineMs: effectiveDeadlineMs, policy: '24h', reason: evalPr.reason, status: 'unknown'};
        if (evalPr.qualified) return {...origin, deadlineMs: evalPr.deadlineMs ?? effectiveDeadlineMs, extension: ext, policy: '24h', protectingPr: pr, reason: evalPr.reason, status: evalPr.status};
        if (evalPr.status === 'review-response-expired') expiredReviewEval = {evalPr, pr}
    }

    if (expiredReviewEval) {
        return {...origin, deadlineMs: expiredReviewEval.evalPr.deadlineMs, expiredPr: expiredReviewEval.pr, policy: '24h', reason: 'review-response-expired', status: 'review-response-expired'}
    }
    if (atMs <= effectiveDeadlineMs) {
        const extended = Boolean(ext && atMs > baseDeadlineMs);
        return {...origin, deadlineMs: effectiveDeadlineMs, extension: ext, policy: '24h', reason: extended ? 'finite-extension' : 'within-24h', status: extended ? 'extended' : 'active'}
    }
    return {...origin, deadlineMs: effectiveDeadlineMs, policy: '24h', reason: 'expired-24h', status: 'expired'}
}

/**
 * @summary Marks a refusal that came from a blocker and not from the claimant. It costs them nothing: it isn't counted among
 * the day's refusals, and once nothing blocks the ticket any more, they get a full answer again.
 * @member {String} WAITING_REFUSAL
 */
export const WAITING_REFUSAL = '<!-- claim-waits -->';

/** @summary Recognises a bot refusal, including replies written before refusals had a separate marker. */
function refusedClaim(reply, login) {
    if (!isClaimReply(reply, login)) return false;

    const opening = `thanks, @${String(login).toLowerCase()}! `;
    const body    = reply.body.toLowerCase();

    return REFUSED_COMMENT.test(body) || body.startsWith(opening + "you're already assigned to ") ||
        body.startsWith(opening + 'this one is taken:')
}

/** @summary True when `reply` refused `login` solely for their own active-claim slot capacity. */
function isCapacityRefusal(reply, login) {
    if (!refusedClaim(reply, login)) return false;

    const opening = `thanks, @${String(login).toLowerCase()}! `;
    const body    = reply.body.toLowerCase();

    return CAPACITY_REFUSAL_START.some(prefix => body.startsWith(opening + prefix))
}

/** @summary Validates a decoded `neo-claim:v1` marker object against the overlap, release, claim, or pr-admission wire contract. */
function isValidClaimRecord(record) {
    if (!record || typeof record !== 'object') return false;
    const hasRepo  = typeof record.repo === 'string' && REPO_PATTERN.test(record.repo),
          hasLogin = typeof record.login === 'string' && record.login.length > 0;

    if (record.kind === 'overlap') return isPositiveInt(record.issue) && isPositiveInt(record.pr) && /^(?:pr:[1-9]\d*|user:[1-9]\d*)$/.test(String(record.heldBy || ''));
    if (record.kind === 'release') return hasRepo && isPositiveInt(record.issue) && isPositiveInt(record.pr) && isPositiveInt(record.to) && hasLogin;
    if (record.kind === 'expiry') return hasRepo && isPositiveInt(record.issue) && hasLogin && typeof record.assignedAt === 'string' && Number.isFinite(Date.parse(record.assignedAt));
    if (record.kind === 'claim') return hasRepo && isPositiveInt(record.issue) && isPositiveInt(record.commentId) && hasLogin && typeof record.effectiveAt === 'string' && Number.isFinite(Date.parse(record.effectiveAt)) && isPositiveInt(record.windowHours);
    if (record.kind === 'extension') return isPositiveInt(record.issue) && hasLogin && typeof record.until === 'string' && Number.isFinite(parseStrictIsoMs(record.until));
    if (record.kind === 'coordination') return hasRepo && isPositiveInt(record.issue) && isPositiveInt(record.pr) && typeof record.to === 'string' && record.to.length > 0;
    if (record.kind === 'pr-admission') {
        return hasRepo && isPositiveInt(record.pr) && isPositiveInt(record.actorId) &&
            (record.outcome === 'held' || record.outcome === 'admitted') &&
            (record.handledCommandId === null || isPositiveInt(record.handledCommandId)) &&
            (record.reviewAfter === null || (typeof record.reviewAfter === 'string' && Number.isFinite(parseStrictIsoMs(record.reviewAfter))))
    }
    return false
}

/** @summary True when `pr` carries a workflow-bot `pr-admission` hold as its latest decision and must not reserve free tickets. */
function isThroughputHeldPr(pr, repository) {
    if (pr?.throughputHeld === true) return true;
    const actorId = pr?.authorId ?? pr?.user?.id;
    const rec     = claimRecords(sortByCreation(pr?.comments || [])).findLast(r =>
        r.kind === 'pr-admission' && lower(r.repo) === lower(repository) && r.pr === pr.number &&
        (!isPositiveInt(actorId) || r.actorId === actorId)
    );
    return rec?.outcome === 'held'
}

/**
 * Up to `count` claimable issues, rotated by the claimant's login so that two people redirected in the same hour are
 * not both sent to the same ticket, which is how the collision this reply prevents came about.
 * @param {Object} options
 * @param {Number[]} options.candidates Claimable issue numbers with the same label
 * @param {Number} options.exclude The issue being claimed
 * @param {String} options.seed The claimant's login
 * @param {Number} [options.count=3]
 * @returns {Number[]}
 */
export function pickAlternatives({candidates = [], exclude, seed = '', count = 3}) {
    const pool = [...new Set(candidates)].filter(number => number !== exclude).sort((a, b) => a - b);

    if (pool.length < 1) {
        return []
    }

    const start = [...String(seed).toLowerCase()].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % pool.length;

    return [...pool.slice(start), ...pool.slice(0, start)].slice(0, count)
}

/**
 * The earliest live claim by another outside contributor before `comment` within the current reopen epoch, ordered by
 * effective claim timestamp (honoring comment edit history) and deterministic event ID tie-breaking.
 * @param {Object} options
 * @param {String} options.claimant
 * @param {Object} options.comment The claim being answered: `id`, `created_at`
 * @param {Object[]} [options.comments=[]] Every comment on the issue
 * @param {Object[]} [options.events=[]] Issue events (`event`, `assignee.login`, `created_at`)
 * @param {Object} [options.issue] Optional target issue
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests targeting the issue
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE] 24-hour policy activation timestamp
 * @param {String} [options.repository=''] `owner/name`
 * @returns {Object|null} The earlier claim comment
 */
export function earlierClaim({claimant, comment, comments = [], events = [], issue, openPullRequests = [], policySince = CLAIM_24H_SINCE, repository = ''}) {
    const
        self    = lower(claimant),
        selfEff = isClaim(comment?.body) ? effectiveClaimTimestamp(comment) : {editId: null, ms: Date.parse(comment?.created_at)},
        atMs    = Number.isFinite(selfEff.ms) ? selfEff.ms : Date.parse(comment?.created_at),
        selfId  = selfEff.editId ?? comment?.id ?? Number.MAX_SAFE_INTEGER,
        epochMs = latestReopenEpochMs(events, atMs);

    if (!Number.isFinite(atMs)) return null;

    const candidates = [];
    for (const other of comments) {
        const login = lower(other?.user?.login);
        if (!login || login === self || other.id === comment?.id || !isOutsideHuman(other) || !isClaim(other.body)) continue;
        const eff = effectiveClaimTimestamp(other);
        if (eff.status === 'unknown') {
            if (Date.parse(other.created_at) <= atMs && Date.parse(other.created_at) >= epochMs) {
                candidates.push({comment: other, effectiveId: other.id, effectiveMs: Date.parse(other.created_at), unknown: true})
            }
            continue
        }
        if (eff.ms < epochMs) continue;
        if (eff.ms < atMs || (eff.ms === atMs && (eff.editId ?? other.id) < selfId)) {
            candidates.push({comment: other, effectiveId: eff.editId ?? other.id, effectiveMs: eff.ms})
        }
    }

    candidates.sort(compareEffective);
    const states = new Map();
    for (const entry of candidates) {
        const login = lower(entry.comment.user.login);
        if (!states.has(login)) {
            states.set(login, evaluateClaimState({
                at: atMs, claimant: entry.comment.user.login, comments, events, issue, openPullRequests, policySince, repository
            }))
        }
        const state = states.get(login);
        if (state.commentId && state.commentId !== entry.comment.id) continue;
        if (state.status === 'unknown' || LIVE_CLAIM_STATUSES.includes(state.status)) return entry.comment
    }

    return null
}

/**
 * @summary Check outside status on the claimant's comments, falling back to issue authorship only without comments.
 * @param {String} login Lowercased login
 * @param {Object} options
 * @param {Object[]} [options.comments=[]]
 * @param {Object} [options.issue]
 * @returns {Boolean}
 * @private
 */
function isOutsideAssignee(login, {comments = [], issue}) {
    const ownComments = comments.filter(other => String(other.user?.login).toLowerCase() === login);

    return ownComments.length > 0
        ? ownComments.every(isOutsideHuman)
        : String(issue?.user?.login).toLowerCase() === login && isOutsideHuman(issue)
}

/**
 * @summary Whether `login` is an outside assignee whose latest comment withdrew their claim without a later assignment.
 * @param {String} login Lowercased login
 * @param {Object} options
 * @param {Object[]} [options.comments=[]] Comments up to the evaluation boundary
 * @param {Object[]} [options.events=[]] Issue events up to the evaluation boundary
 * @param {Object} [options.issue]
 * @returns {Boolean}
 * @private
 */
function isWithdrawnOutsideAssignee(login, {comments = [], events = [], issue}) {
    if (!isOutsideAssignee(login, {comments, issue})) {
        return false
    }

    const ownComments = sortByCreation(comments.filter(other => String(other.user?.login).toLowerCase() === login));

    if (ownComments.length < 1) {
        return false
    }

    const lastComment = ownComments.at(-1);

    if (!isWithdrawal(lastComment.body)) {
        return false
    }

    const withdrawnAt = Date.parse(lastComment.created_at);

    return !events.some(ev =>
        ev.event === 'assigned' &&
        String(ev.assignee?.login).toLowerCase() === login &&
        Date.parse(ev.created_at) > withdrawnAt
    )
}

/**
 * Outside-contributor assignees on `issue` whose claim window has expired without a timely qualifying pull request,
 * whose post-review response window expired without a substantive file-changing commit, or who explicitly withdrew.
 * Team assignees and incomplete-history (`unknown`) claims never lapse.
 * @param {Object} options
 * @param {Object} options.comment The evaluation boundary (`id`, `created_at`)
 * @param {Object[]} [options.comments=[]]
 * @param {Object[]} [options.events=[]]
 * @param {Object} [options.issue]
 * @param {Object[]} [options.openPullRequests=[]]
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE]
 * @param {String} options.repository `owner/name`
 * @returns {String[]} Original-case logins of lapsed or withdrawn outside-contributor assignees
 */
export function staleAssignees({comment, comments = [], events = [], issue, openPullRequests = [], policySince = CLAIM_24H_SINCE, repository}) {
    const
        atMs   = Date.parse(comment.created_at),
        before = comments.filter(other => other.id !== comment.id && Date.parse(other.created_at) <= atMs),
        stale  = [];

    for (const assignee of issue?.assignees || []) {
        const state = evaluateClaimState({
            at: atMs, claimant: assignee.login, comments: before, events, issue, openPullRequests, policySince, repository
        });
        if (['expired', 'review-response-expired', 'withdrawn'].includes(state.status)) stale.push(assignee.login)
    }

    return stale
}

/**
 * @summary List current assignees and, until the claimant has a live acceptance, competing PRs and earlier claims.
 * The bot weighed competing requests before issuing the receipt. Repeating that comparison at PR time would
 * count a later, quietly refused request as earlier than the accepted one.
 * @param {Object} options
 * @param {String} options.claimant
 * @param {Object} options.comment The claim itself: `id`, `created_at`
 * @param {Object[]} [options.comments=[]] Every comment on the issue, including the claim
 * @param {Object[]} [options.events=[]] Issue events (`event`, `assignee.login`, `created_at`)
 * @param {Object} options.issue `assignees[].login`
 * @param {Object[]} [options.openPullRequests=[]] Open pull requests that resolve the issue
 * @param {String|null} [options.policySince=CLAIM_24H_SINCE]
 * @param {String} options.repository The repository the issue belongs to, `owner/name`
 * @returns {Object[]} Each `{kind: 'assignee'|'pull-request'|'earlier-claim', login?, number?}`
 */
export function holders({claimant, comment, comments = [], events = [], issue, openPullRequests = [], policySince = CLAIM_24H_SINCE, repository}) {
    const
        self          = lower(claimant),
        selfEff       = isClaim(comment?.body) ? effectiveClaimTimestamp(comment) : {ms: Date.parse(comment?.created_at)},
        atMs          = Number.isFinite(selfEff.ms) ? selfEff.ms : Date.parse(comment?.created_at),
        policySinceMs = resolvePolicySinceMs(policySince),
        lapsed        = new Set(staleAssignees({comment, comments, events, issue, openPullRequests, policySince, repository}).map(lower)),
        named         = new Set(),
        result        = [];

    for (const assignee of issue?.assignees || []) {
        const login = lower(assignee.login);
        if (lapsed.has(login)) continue;
        named.add(login);
        result.push({kind: 'assignee', login: assignee.login, ...(isPositiveInt(assignee.id) ? {id: assignee.id} : {})})
    }

    if (self && Number.isFinite(atMs)) {
        const state = evaluateClaimState({at: atMs, claimant, comments, events, issue, openPullRequests, policySince, repository});
        if (state.receiptId && LIVE_CLAIM_STATUSES.includes(state.status)) return result
    }

    for (const pullRequest of openPullRequests) {
        if (lower(pullRequest.repository) !== lower(repository) || lower(pullRequest.author) === self) continue;
        if (isThroughputHeldPr(pullRequest, repository)) continue;
        const prCreatedMs = Date.parse(pullRequest.createdAt),
              isLegacyPr  = Number.isFinite(prCreatedMs) ? prCreatedMs < policySinceMs : atMs < policySinceMs;

        if (!isLegacyPr && self && Number.isFinite(prCreatedMs) && Number.isFinite(atMs) && prCreatedMs > atMs) continue;

        if (!isLegacyPr) {
            const authorState = evaluateClaimState({
                at: atMs, claimant: pullRequest.author, comments, events, issue, openPullRequests: [pullRequest], policySince, repository
            });
            const hasOwnClaim = authorState.status !== 'none';
            const evalPr      = hasOwnClaim
                ? {qualified: LIVE_CLAIM_STATUSES.includes(authorState.status), unknown: authorState.status === 'unknown'}
                : evaluatePullRequestQualification(pullRequest, {atMs, claimantLogin: pullRequest.author, deadlineMs: Infinity, issueNumber: issue?.number, repository});
            if (!evalPr.qualified && !evalPr.unknown) continue
        }

        named.add(lower(pullRequest.author));
        result.push({kind: 'pull-request', login: pullRequest.author, number: pullRequest.number})
    }

    const earlier = !issue || curatedLabel(issue)
        ? earlierClaim({claimant, comment, comments, events, issue, openPullRequests, policySince, repository})
        : null;

    if (earlier && !named.has(lower(earlier.user.login))) {
        result.push({kind: 'earlier-claim', login: earlier.user.login, ...(isPositiveInt(earlier.user?.id) ? {id: earlier.user.id} : {})})
    }

    return result
}

/**
 * The reply text for a claim, carrying its marker.
 * @param {Object} options
 * @param {Boolean} [options.assigned=false] True when the workflow verified `addAssignees` succeeded
 * @param {String} options.claimant
 * @param {Number[]} [options.heldByClaimant=[]] Other open curated issue numbers already assigned to `claimant`
 * @param {Number} [options.claimLimit] Engine standing allowance. Legacy callers keep the single-claim reply.
 * @param {Number} [options.commentId] Triggering claim's REST comment ID, used to identify a refusal on replay.
 * @param {Object[]} [options.holders=[]] From {@link holders}
 * @param {Number[]} [options.alternatives=[]] From {@link pickAlternatives}
 * @param {String} options.label The curated label the alternatives share
 * @param {String} options.repoUrl e.g. `https://github.com/neomjs/neo`
 * @param {Boolean} [options.welcomeBack=false] True when the claimant has a merged pull request across the organisation
 * @returns {String}
 */
/**
 * @summary Builds the versioned claim acceptance receipt marker recording effective claim timestamp and window.
 * @param {Object} options
 * @param {Number} options.commentId Triggering claim comment ID
 * @param {String} options.effectiveAt Effective ISO timestamp of the claim
 * @param {Number} options.issue Curated issue number
 * @param {String} options.login Claimant login
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} [options.windowHours=CLAIM_WINDOW_HOURS]
 * @returns {String}
 */
export function claimReceiptMarker({commentId, effectiveAt, issue, login, repo, windowHours = CLAIM_WINDOW_HOURS}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(issue)) throw new Error(`Invalid issue number: ${issue}`);
    if (!isPositiveInt(commentId)) throw new Error(`Invalid comment id: ${commentId}`);
    if (typeof login !== 'string' || !login) throw new Error(`Invalid claimant login: ${login}`);
    if (typeof effectiveAt !== 'string' || !Number.isFinite(Date.parse(effectiveAt))) throw new Error(`Invalid effectiveAt: ${effectiveAt}`);
    if (!isPositiveInt(windowHours)) throw new Error(`Invalid windowHours: ${windowHours}`);

    return `<!-- neo-claim:v1 ${JSON.stringify({commentId, effectiveAt, issue, kind: 'claim', login, repo, windowHours})} -->`
}

/**
 * @summary Renders the automatic acceptance reply for an assigned or first-in-line curated claim.
 * @param {Object} options
 * @param {Boolean} [options.assigned=false] True when the workflow verified `addAssignees` succeeded
 * @param {String} options.claimant Claimant login
 * @param {String} [options.effectiveAt] Effective claim ISO timestamp
 * @param {Boolean} [options.legacy=false] True for grandfathered pre-activation 3-day claims
 * @param {String} [options.receiptMarker=''] Optional versioned {@link claimReceiptMarker}
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.welcomeBack=false] True when the claimant has a merged pull request across the organisation
 * @returns {String}
 * @private
 */
function renderAcceptedReply({assigned = false, claimant, effectiveAt = '', legacy = false, receiptMarker = '', repoUrl, welcomeBack = false}) {
    const
        markers  = [replyMarker(claimant), receiptMarker].filter(Boolean).join('\n'),
        greeting = welcomeBack === true ? 'welcome back' : 'welcome',
        terms    = legacy
            ? `Your claim reserves this issue for ${LEGACY_CLAIM_WINDOW_DAYS} days (any comment here resets the clock).`
            : `Your claim reserves this issue for ${CLAIM_WINDOW_HOURS} hours${effectiveAt ? ` from ${effectiveAt}` : ''} to open a substantive, ready-for-review pull request linked to this issue. Once opened on time, your priority stays protected through CI, review, and merge waits; if changes are requested, a ${REVIEW_RESPONSE_WINDOW_HOURS}-hour response window starts from the review and renews on substantive file-changing commits (plain comments and empty pushes do not renew it).`;

    if (assigned) {
        return [
            `Thanks for claiming this, @${claimant}, and ${greeting}! Assigned to you — you can start now.`,
            '',
            terms,
            '',
            replyFooter(repoUrl, markers)
        ].join('\n')
    }

    return [
        `Thanks for claiming this, @${claimant}, and ${greeting}! You're first in line, so you can start now.`,
        '',
        `${terms} A maintainer confirms the assignment when one is online, and that can take a while — your priority follows your claim comment, so you don't need to wait for assignment.`,
        '',
        replyFooter(repoUrl, markers, {extra: 'A maintainer follows up.'})
    ].join('\n')
}

/**
 * @summary Renders both assigned and fallback acceptance reply bodies for an eligible claim.
 * @param {Object} options
 * @returns {{assignedBody: String, body: String}}
 * @private
 */
function buildAssignedBodies(options) {
    return {
        assignedBody: renderAcceptedReply({...options, assigned: true}),
        body        : renderAcceptedReply({...options, assigned: false})
    }
}

/**
 * The reply text for a claim, carrying its marker.
 * @param {Object} options
 * @param {Boolean} [options.assigned=false] True when the workflow verified `addAssignees` succeeded
 * @param {String} options.claimant
 * @param {Number[]} [options.heldByClaimant=[]] Other open curated issue numbers already assigned to `claimant`
 * @param {Number} [options.claimLimit] Engine standing allowance. Legacy callers keep the single-claim reply.
 * @param {Number} [options.commentId] Triggering claim's REST comment ID, used to identify a refusal on replay.
 * @param {Object[]} [options.holders=[]] From {@link holders}
 * @param {Number[]} [options.alternatives=[]] From {@link pickAlternatives}
 * @param {String} options.label The curated label the alternatives share
 * @param {String} options.repoUrl e.g. `https://github.com/neomjs/neo`
 * @param {Boolean} [options.suppressAlternatives=false] Omit curated-start invitations (at rolling throughput ceiling or unknown history)
 * @param {String} [options.throughputNote=''] Optional inline throughput-limit note when `suppressAlternatives` is true
 * @param {String|null} [options.waiting=null] What the issue waits on. Such a refusal carries {@link WAITING_REFUSAL}.
 * @param {Boolean} [options.welcomeBack=false] True when the claimant has a merged pull request across the organisation
 * @returns {String}
 */
export function renderReply({assigned = false, claimant, claimLimit, commentId, heldByClaimant = [], holders: held = [], alternatives = [], label, repoUrl, suppressAlternatives = false, throughputNote = '', waiting = null, welcomeBack = false}) {
    if (held.length < 1 && heldByClaimant.length < 1 && !waiting) {
        return renderAcceptedReply({assigned, claimant, repoUrl, welcomeBack})
    }

    const
        footer  = replyFooter(repoUrl, replyMarker(claimant)),
        refusal = Number.isSafeInteger(commentId) ? `${footer}\n<!-- claim-refused:${commentId} -->` : footer,
        tail    = suppressAlternatives
            ? (throughputNote ? ['', throughputNote] : [])
            : ['', ...alternativeOptions({alternatives, label, repoUrl})];

    if (waiting) return [
        `Thanks, @${claimant}! This ticket waits on ${waiting}, so nobody can take it yet. This answer doesn't count against your limits. Once that is done, you can claim it here.`,
        ...tail, '', `${refusal}\n${WAITING_REFUSAL}`
    ].join('\n');

    if (held.length < 1) {
        const list = formatList(heldByClaimant.map(number => `#${number}`));

        return [
            claimLimit === undefined
                ? `Thanks, @${claimant}! You're already assigned to ${list} — please finish or step back from that issue before claiming another curated one, so other contributors get a turn too.`
                : `Thanks, @${claimant}! You already hold ${list}.${claimLimit === 2 ? '' : ' From five merged pull requests you can hold two at once.'} Please claim this again once a slot opens.`,
            '',
            refusal
        ].join('\n')
    }

    // Holders are linked, not mentioned: an assignee should not be notified each time someone else is redirected.
    const
        person  = login => `[${login}](https://github.com/${login})`,
        reasons = held.map(holder =>
            holder.kind === 'assignee'     ? `it's assigned to ${person(holder.login)}` :
            holder.kind === 'pull-request' ? `#${holder.number} is open for it` :
                                             `${person(holder.login)} asked first`
        );

    return [
        `Thanks, @${claimant}! This one is taken: ${formatList(reasons)}.`,
        '',
        'Please avoid opening a competing pull request while an active claim holds this issue — priority follows the first valid claim and its timely linked pull request.',
        ...tail,
        '',
        refusal
    ].join('\n')
}

/**
 * @summary Replies once (with zero assignment) when a non-reporter outside contributor writes `/claim` on an open,
 * unassigned uncurated issue, stating that a maintainer decides scope and pointing to immediately claimable tickets
 * unless suppressed by a rolling throughput ceiling, unknown history, or refusal silence.
 * @param {Object} options
 * @param {Number[]} [options.candidates=[]] Open unclaimed curated issue numbers
 * @param {Object} options.comment Triggering REST comment
 * @param {Object[]} [options.comments=[]] Issue comments for deduplication
 * @param {Object} options.issue Target REST issue
 * @param {String} [options.label='good first issue'] Curated label for alternative list links
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Object|null} [options.throughput=null] Optional rolling throughput evaluation
 * @returns {{assign: false, body: String}|null}
 */
export function decideUncuratedClaim({candidates = [], comment, comments = [], issue, label = CURATED_LABELS[0], offeredLabels, repoUrl, throughput = null}) {
    if (issue?.state !== 'open' || issue.pull_request || curatedLabel(issue, offeredLabels || throughput?.offeredLabels) || (issue.assignees || []).length > 0 ||
        !comment?.user?.login || !isOutsideHuman(comment) || isOwnUncuratedIssue(issue, comment.user) || !isExplicitSlashClaim(comment.body)) return null;

    const marker = uncuratedMarker(comment.user.login);
    if (comments.some(other => isWorkflowBotComment(other) && other.body?.includes(marker))) {
        return throughput?.quietRefusals ? {assign: false, reactOnly: true, reaction: 'eyes', reason: 'already-refused-on-ticket'} : null
    }
    if (throughput?.refusalsSilenced) {
        return throughput.quietRefusals ? {assign: false, reactOnly: true, reaction: 'eyes', reason: 'refusals-silenced'} : null
    }

    const suppress     = Boolean(throughput && (throughput.atCeiling || throughput.unknown || !throughput.allowed || throughput.paused)),
          alternatives = suppress ? [] : pickAlternatives({candidates, exclude: issue.number, seed: comment.user.login}),
          tail         = suppress ? (throughput.inlineNote ? ['', throughput.inlineNote] : []) : ['', ...alternativeOptions({alternatives, label, repoUrl})];

    return {
        assign: false,
        body  : [
            `Thanks for offering to work on this, @${comment.user.login}! Because this issue does not carry a curated label (\`good first issue\`, \`help wanted\`, or \`help appreciated\`), a maintainer decides its scope and assignment first — please wait for maintainer confirmation before starting work or opening a pull request.`,
            ...tail, '', replyFooter(repoUrl, marker)
        ].join('\n')
    }
}

/**
 * @summary Acknowledges an outside reporter's offer on an uncurated issue once, pending maintainer triage.
 * @param {Object} options
 * @param {Object} options.issue The reported issue (REST shape)
 * @param {Object} [options.comment] A follow-up claim from the reporter, when the offer came in a comment
 * @param {Object[]} [options.comments=[]] Issue comments, checked to prevent duplicate replies
 * @param {String} options.repoUrl Repository URL (`https://github.com/owner/repo`)
 * @param {Boolean} [options.welcomeBack=false] True when the author has a merged pull request across the organisation
 * @returns {{assign: false, body: String}|null}
 */
export function decideIssueClaim({issue, comment, comments = [], repoUrl, welcomeBack = false}) {
    if (issue?.state !== 'open' || (issue.assignees || []).length > 0 ||
        !isOwnUncuratedIssue(issue, comment ? comment.user : issue.user) ||
        (comment && !isOutsideHuman(comment)) || !isClaim(comment ? comment.body : issue.body)) return null;

    const marker = `${MARKER_PREFIX}triage:@${lower(issue.user.login)} -->`;
    if (comments.some(other => isWorkflowBotComment(other) && other.body?.includes(marker))) return null;

    return {
        assign: false,
        body  : [
            `Thanks for the report and for offering to fix it, @${issue.user.login}, and ${welcomeBack === true ? 'welcome back' : 'welcome'}!`,
            '',
            'Please wait for a maintainer to review the report, confirm the scope, and assign it to you before starting work or opening a pull request.',
            '',
            replyFooter(repoUrl, marker)
        ].join('\n')
    }
}

/**
 * @summary Decide eligibility and reply text for a live comment. A later reopen or release invalidates the trigger.
 *
 * Assigns on curated issues under standing and current holder rules. An outside reporter's claim on their own
 * uncurated issue can receive a triage acknowledgment. An explicit retry after expiry goes through the normal
 * checks even when the sweep has not removed the old assignment.
 * @param {Object} options
 * @param {Object} options.comment The new comment (REST shape)
 * @param {Object} options.issue The issue (REST shape)
 * @param {Object[]} [options.comments=[]] Every comment on the issue, including `comment`
 * @param {Object[]} [options.events=[]] Issue events (`event`, `assignee.login`, `created_at`)
 * @param {Object[]} [options.openPullRequests=[]] `{number, author, repository}` of open pull requests that resolve
 * the issue, `repository` being each one's base
 * @param {Number[]} [options.candidates=[]] Claimable issue numbers with the issue's curated label
 * @param {Number[]} [options.heldByClaimant=[]] Open curated issue numbers already assigned to `claimant`
 * @param {Number} [options.claimLimit] One by default, or two when the workflow verifies returning standing.
 * @param {String} options.repoUrl
 * @param {Object|null} [options.throughput=null] Optional rolling 24h throughput evaluation (`allowed`, `atCeiling`, `unknown`, `refusalsSilenced`, `refusalBody`, `inlineNote`)
 * @param {String|null} [options.waiting=null] What the issue waits on. Who already holds it keeps it when a blocker is linked later.
 * @param {Boolean} [options.welcomeBack=false] True when the workflow verified a merged pull request across the
 * organisation (`standing(count).rung` is not null). The greetings then say "welcome back".
 * @returns {{assign: Boolean, assignedBody: (String|undefined), body: String, unassign: (String[]|undefined), updateCommentId: (Number|undefined)}|null}
 * A still-blocked retry updates the workflow's existing refusal and the comment ID it covers.
 */
export function decideClaim({comment, issue, comments = [], events = [], openPullRequests = [], candidates = [], heldByClaimant = [], claimLimit, offeredLabels, policySince = CLAIM_24H_SINCE, repoUrl, throughput = null, waiting = null, welcomeBack = false}) {
    if (!comment?.user?.login || issue?.pull_request || !isOutsideHuman(comment)) return null;

    const label = curatedLabel(issue, offeredLabels || throughput?.offeredLabels);
    if (!label) {
        return isOwnUncuratedIssue(issue, comment.user)
            ? decideIssueClaim({comment, comments, issue, repoUrl, welcomeBack})
            : decideUncuratedClaim({candidates, comment, comments, issue, offeredLabels, repoUrl, throughput})
    }

    const claimant = comment.user.login, self = lower(claimant),
          eff      = effectiveClaimTimestamp(comment), epochMs = latestReopenEpochMs(events);
    if (eff.status !== 'exact' || eff.ms < epochMs || hasQuietRefusal(comment, eff, Infinity) ||
        hasUncuratedNotice(comment, eff, comments.filter(c => lower(c.user?.login) === self), comments.filter(isWorkflowBotComment)) ||
        hasWithdrawalAfter(comments, self, comment, eff.ms) || hasUnassignedAfter(events, self, eff.ms)) return null;

    const repository = new URL(repoUrl).pathname.slice(1),
          assigned   = (issue.assignees || []).some(a => lower(a.login) === self),
          reply      = sortByCreation(comments).findLast(c => isClaimReply(c, self) && Date.parse(c.created_at) >= epochMs),
          refused    = reply && refusedClaim(reply, self),
          released   = reply && (hasWithdrawalAfter(comments, self, reply) || hasUnassignedAfter(events, self, Date.parse(reply.created_at)));

    if (reply && (refused ? isRefusalCovering(reply, self, comment) : !follows(comment, reply))) return null;
    if (assigned || (reply && !refused && !released)) {
        const previous = evaluateClaimState({
            at: eff.ms, claimant, comments: comments.filter(c => c.id !== comment.id), events, issue, openPullRequests, policySince, repository
        });
        if (!isExplicitSlashClaim(comment.body) || !['expired', 'review-response-expired'].includes(previous.status)) return null
    }

    const legacy = eff.ms < resolvePolicySinceMs(policySince),
          held   = holders({claimant, comment, comments, events, issue, openPullRequests, policySince, repository});

    const otherHeld            = [...new Set(heldByClaimant)].filter(number => number !== issue.number).sort((a, b) => a - b),
          full                 = otherHeld.length >= (claimLimit === 2 ? 2 : 1),
          gfiBlocked           = Boolean(label === 'good first issue' && throughput?.goodFirstIssueBlocked),
          throughputBlocked    = Boolean(throughput && (!throughput.allowed || throughput.unknown || throughput.paused)),
          suppressAlternatives = Boolean(throughput && (throughput.atCeiling || throughput.unknown || !throughput.allowed || throughput.paused)),
          // Who can't have the ticket anyway hears that, and not that it waits.
          blocker              = held.length || gfiBlocked || throughput?.paused ? null : waiting,
          // Only the same answer is given once. Who was refused for one reason hasn't heard of the other.
          answered             = refused && reply.body.includes(WAITING_REFUSAL) === Boolean(blocker);

    if (held.length || blocker || full || throughputBlocked || gfiBlocked) {
        if (throughput?.quietRefusals) {
            if (answered) return {assign: false, reactOnly: true, reaction: 'eyes', reason: 'already-refused-on-ticket'};
            if (throughput.refusalsSilenced) return {assign: false, reactOnly: true, reaction: 'eyes', reason: 'refusals-silenced'}
        } else if (throughput?.refusalsSilenced) return null;

        const useDirectBody = !held.length && !blocker && !full,
              body          = (useDirectBody && throughputBlocked && typeof throughput.refusalBody === 'string') ? throughput.refusalBody
                  : (useDirectBody && gfiBlocked && typeof throughput.goodFirstIssueRefusalBody === 'string') ? throughput.goodFirstIssueRefusalBody
                  : renderReply({
                      claimant, claimLimit, commentId: comment.id, heldByClaimant: otherHeld, holders: held, label, repoUrl,
                      alternatives        : held.length || blocker ? pickAlternatives({candidates, exclude: issue.number, seed: claimant}) : [],
                      suppressAlternatives: suppressAlternatives || Boolean(blocker && full), waiting: blocker,
                      throughputNote      : suppressAlternatives ? (throughput.inlineNote || '') : ''
                  });
        return answered ? {assign: false, body, updateCommentId: reply.id} : {assign: false, body}
    }

    const receiptMarker = (!legacy && isPositiveInt(comment.id) && isPositiveInt(issue.number) && REPO_PATTERN.test(repository))
        ? claimReceiptMarker({commentId: comment.id, effectiveAt: eff.at, issue: issue.number, login: claimant, repo: repository, windowHours: CLAIM_WINDOW_HOURS})
        : '';

    return {
        assign     : true,
        commentId  : comment.id,
        effectiveAt: eff.at,
        ...buildAssignedBodies({claimant, effectiveAt: eff.at, legacy, receiptMarker, repoUrl, welcomeBack}),
        unassign   : staleAssignees({comment, comments, events, issue, openPullRequests, policySince, repository}).filter(login => lower(login) !== self)
    }
}

/**
 * @summary Builds the versioned overlap marker appended to a pull-request overlap or residual-review notice.
 * @param {Object} options
 * @param {Number} options.issue Target curated issue number
 * @param {Number} options.pr Pull request number receiving the notice
 * @param {String} options.heldBy Holder identity (`pr:<number>` or `user:<account id>`)
 * @returns {String}
 */
export function overlapMarker({issue, pr, heldBy}) {
    if (!isPositiveInt(issue)) throw new Error(`Invalid issue number: ${issue}`);
    if (!isPositiveInt(pr)) throw new Error(`Invalid pull request number: ${pr}`);
    if (!/^(?:pr:[1-9]\d*|user:[1-9]\d*)$/.test(String(heldBy || ''))) {
        throw new Error(`Invalid overlap holder: ${heldBy}`)
    }

    return `<!-- neo-claim:v1 ${JSON.stringify({kind: 'overlap', issue, pr, heldBy})} -->`
}

/**
 * @summary Builds the versioned release marker appended to an issue release notice after an unmerged close.
 * @param {Object} options
 * @param {String} options.repo Repository `owner/name`
 * @param {Number} options.issue Curated issue number
 * @param {Number} options.pr Unmerged closed pull request number
 * @param {Number} options.to Notified claimant's numeric GitHub account id
 * @param {String} options.login Notified claimant's display login
 * @returns {String}
 */
export function releaseMarker({repo, issue, pr, to, login}) {
    if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) throw new Error(`Invalid repository: ${repo}`);
    if (!isPositiveInt(issue)) throw new Error(`Invalid issue number: ${issue}`);
    if (!isPositiveInt(pr)) throw new Error(`Invalid pull request number: ${pr}`);
    if (!isPositiveInt(to)) throw new Error(`Invalid claimant account id: ${to}`);
    if (typeof login !== 'string' || !login) throw new Error(`Invalid claimant login: ${login}`);

    return `<!-- neo-claim:v1 ${JSON.stringify({kind: 'release', repo, issue, pr, to, login})} -->`
}

/**
 * @summary Parses versioned `neo-claim:v1` records written by `github-actions[bot]`, ignoring contributor copies,
 * unknown versions and malformed payloads.
 * @param {Object[]} [comments=[]] REST issue or pull-request comments
 * @returns {Object[]} Records with the bot reply's `commentId` and, for claims, the contributor's `triggerCommentId`
 */
export function claimRecords(comments = []) {
    const records = [];

    for (const comment of comments) {
        if (!isWorkflowBotComment(comment) || typeof comment.body !== 'string') {
            continue
        }

        for (const match of comment.body.matchAll(NEO_CLAIM_RECORD)) {
            if (match[1] !== '1') {
                continue
            }

            try {
                const parsed = JSON.parse(match[2]);
                if (isValidClaimRecord(parsed)) {
                    if (parsed.kind === 'claim') parsed.triggerCommentId = parsed.commentId;
                    records.push({...parsed, commentId: comment.id})
                }
            } catch {
                // Malformed markers are ignored so partial/edited comments never block parsing.
            }
        }
    }

    return records
}

/** @summary Strips fenced code blocks, blockquoted lines, HTML comments, and single-line inline code spans linearly. */
function stripIgnoredMarkdown(body = '') {
    const src = String(body), len = src.length, out = [];
    let   i   = 0, atStart = true, fenceChar = '', fenceLen = 0;

    while (i < len) {
        if (fenceChar) {
            const nl = src.indexOf('\n', i), line = src.slice(i, nl === -1 ? len : nl).trim();
            if (line.length >= fenceLen && [...line].every(ch => ch === fenceChar)) { fenceChar = ''; fenceLen = 0 }
            out.push('\n');
            i = nl === -1 ? len : nl + 1;
            atStart = true;
            continue
        }
        if (atStart) {
            let ws = i;
            while (ws < len && (src[ws] === ' ' || src[ws] === '\t')) ws++;
            if (src[ws] === '>') {
                const nl = src.indexOf('\n', ws);
                out.push('\n');
                i = nl === -1 ? len : nl + 1;
                atStart = true;
                continue
            }
            const ch = src[ws];
            if ((ws - i) <= 3 && (ch === '`' || ch === '~')) {
                let run = ws;
                while (run < len && src[run] === ch) run++;
                const nl = src.indexOf('\n', run);
                if (run - ws >= 3 && (ch === '~' || !src.slice(run, nl === -1 ? len : nl).includes('`'))) {
                    fenceChar = ch; fenceLen = run - ws; out.push('\n');
                    i = nl === -1 ? len : nl + 1; atStart = true; continue
                }
            }
        }
        if (src.startsWith('<!--', i)) {
            const close = src.indexOf('-->', i + 4);
            out.push(' ');
            if (close === -1) break;
            i = close + 3; atStart = false; continue
        }
        if (src[i] === '`') {
            let run = i;
            while (run < len && src[run] === '`') run++;
            const tickLen = run - i, nl = src.indexOf('\n', run), end = nl === -1 ? len : nl;
            let   pos     = run, closed = -1;
            while (pos < end) {
                const hit = src.indexOf('`', pos);
                if (hit === -1 || hit >= end) break;
                let hitEnd = hit;
                while (hitEnd < end && src[hitEnd] === '`') hitEnd++;
                if (hitEnd - hit === tickLen) { closed = hitEnd; break }
                pos = hitEnd
            }
            out.push(closed !== -1 ? ' ' : src.slice(i, run));
            i = closed !== -1 ? closed : run; atStart = false; continue
        }
        const ch = src[i++];
        out.push(ch); atStart = ch === '\n'
    }
    return out.join('')
}

/**
 * @summary Extracts positive issue numbers referenced by GitHub closing keywords (`Resolves`, `Closes`, `Fixes`) in a
 * pull request body, ignoring comments, code spans/blocks, quotes and targets in other repositories.
 * @param {String} [body='']
 * @param {String} [repository=''] `owner/name` of the repository receiving the pull request
 * @returns {Number[]} Deduplicated issue numbers in order of first appearance
 */
export function closeTargets(body = '', repository = '') {
    const
        stripped  = stripIgnoredMarkdown(body),
        repoLower = String(repository).toLowerCase(),
        pattern   = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b(?::\s*|\s+(?::\s*)?)(?:(#([1-9]\d*))|([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#([1-9]\d*)|https?:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/issues\/([1-9]\d*))(?!\w)/gi,
        targets   = [],
        seen      = new Set();

    for (const match of stripped.matchAll(pattern)) {
        const
            qualifiedRepo = match[3] || match[5],
            issueNumber   = Number(match[2] || match[4] || match[6]);

        if (qualifiedRepo && repoLower && qualifiedRepo.toLowerCase() !== repoLower) continue;
        if (isPositiveInt(issueNumber) && !seen.has(issueNumber)) {
            seen.add(issueNumber);
            targets.push(issueNumber)
        }
    }

    return targets
}

export {
    CONTINUATION_PATTERN, REPO_PATTERN, alternativeOptions, assertPullRequestIdentity, follows, formatList,
    hasUnassignedAfter, hasWithdrawalAfter, hasWithdrawalDenial, isCapacityRefusal, isClaimReply, isOutsideAssignee,
    isPositiveInt, isRefusalCovering, isWithdrawalReply, isWithdrawnOutsideAssignee, isWorkflowBotComment, lower,
    openPrsBy, parseStrictIsoMs, refusedClaim, replyFooter, resolvePolicySinceMs, sortByCreation
};
