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
 * Everything here is a pure function of data the workflow fetched, so the words are unit-tested without GitHub.
 */

import {CURATED_LABELS, isOutsideHuman, pickAlternatives} from './claimResponse.mjs';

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

const
    BADGE_ROOT      = 'https://neomjs.com/badges',
    ENGINE_PATHS    = Object.freeze(['src/', 'apps/', 'examples/', 'resources/css/']),
    ENGINE_REPO     = 'https://github.com/neomjs/neo',
    GENERIC_LABELS  = new Set([...CURATED_LABELS, 'ai', 'bug', 'documentation', 'enhancement']),
    HEADS_UP_PREFIX = '<!-- contributor-heads-up:',
    ISO_TIMESTAMP   = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/,
    MARKER_PREFIX   = '<!-- merge-comment:',
    RETURNING_AT    = RUNGS.find(entry => entry.slug === 'returning').merges;

/**
 * @summary An issue's label names, whether the REST shape carries strings or `{name}` objects.
 * @param {Object} issue
 * @returns {String[]}
 * @private
 */
function labelNames(issue) {
    return (issue?.labels || []).map(label => typeof label === 'string' ? label : label.name)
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
 * @summary Parses an explicit ISO-8601 timestamp with timezone (`Z` or `±HH:MM`, optional 1-3 fractional digits) or a
 * finite epoch millisecond number, rejecting ambiguous locale dates and impossible calendar rollovers (such as
 * `2026-02-30`).
 * @param {String|Number|null|undefined} value
 * @returns {Number} Epoch milliseconds, or `NaN` when invalid
 * @private
 */
function parseTimestampMs(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : NaN
    }

    if (typeof value !== 'string') {
        return NaN
    }

    const match = ISO_TIMESTAMP.exec(value);

    if (!match) {
        return NaN
    }

    const
        year   = Number(match[1]),
        month  = Number(match[2]),
        day    = Number(match[3]),
        hour   = Number(match[4]),
        minute = Number(match[5]),
        second = Number(match[6]),
        ms     = match[7] ? Number(match[7].padEnd(3, '0')) : 0;

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
        return NaN
    }

    let offsetMs = 0;

    if (match[8] !== 'Z') {
        const
            offsetHours   = Number(match[10]),
            offsetMinutes = Number(match[11]);

        if (offsetHours > 23 || offsetMinutes > 59) {
            return NaN
        }

        offsetMs = (match[9] === '+' ? -1 : 1) * (offsetHours * 60 + offsetMinutes) * 60000
    }

    const utcDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));

    if (
        utcDate.getUTCFullYear() !== year ||
        utcDate.getUTCMonth() !== month - 1 ||
        utcDate.getUTCDate() !== day
    ) {
        return NaN
    }

    return utcDate.getTime() + offsetMs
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
    if (since === null) {
        return false
    }

    const sinceMs = parseTimestampMs(since);

    if (!Number.isFinite(sinceMs)) {
        throw new TypeError(`since must be null, a valid ISO-8601 timestamp with timezone, or finite epoch ms, got ${since}`)
    }

    const mergedMs = parseTimestampMs(mergedAt);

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
 * @summary Up to two open curated issues to suggest after a merge. An issue that shares a label with the merged work
 * comes first, and that label is its reason; the curated, type and `ai` labels say nothing about the work and never
 * count. The order is rotated by `seed`, so two contributors merged in the same hour are not sent to one issue.
 * @param {Object} options
 * @param {String[]} [options.closedLabels=[]] The labels of the issues the pull request closed
 * @param {Object[]} [options.candidates=[]] Open, unassigned curated issues: `number`, `labels`
 * @param {String} [options.seed=''] The author's login
 * @returns {{number: Number, reason: String|null}[]}
 */
export function nextIssues({closedLabels = [], candidates = [], seed = ''}) {
    const
        shared  = new Set(closedLabels.filter(label => !GENERIC_LABELS.has(label))),
        reasons = new Map(candidates.map(issue => [issue.number, labelNames(issue).find(label => shared.has(label)) || null])),
        rotated = pickAlternatives({candidates: [...reasons.keys()], seed, count: reasons.size});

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
 * @summary Extracts the plain repository name segment from a GitHub repository URL (`https://github.com/<owner>/<repo>`),
 * returning null for malformed URLs, extra path segments, queries or fragments.
 * @param {String} repoUrl
 * @returns {String|null}
 * @private
 */
function repositoryName(repoUrl) {
    if (typeof repoUrl !== 'string' || !repoUrl.trim()) {
        return null
    }

    try {
        const parsed = new URL(repoUrl);

        if (parsed.search || parsed.hash) {
            return null
        }

        const segments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);

        return segments.length === 2 ? segments[1] : null
    } catch {
        return null
    }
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
 * @param {Object[]} [options.candidates=[]] See {@link nextIssues}
 * @param {String[]} [options.closedLabels=[]] See {@link nextIssues}
 * @param {String[]} [options.paths=[]] The files the pull request changed
 * @param {String} options.repoUrl e.g. `https://github.com/neomjs/neo`, which also picks the {@link invitation}
 * @param {String|null} [options.badgesSince=BADGES_SINCE]
 * @param {String|null} [options.mergePagesSince=MERGE_PAGES_SINCE]
 * @param {Boolean} [options.folderWritten=false] Whether the workflow found the account's badge folder on Pages main
 * @param {Number[]|null} [options.optOut=null] The ids on the Pages opt-out list (see {@link parseOptOut}), or null
 * while it is unread
 * @returns {{body: String}|null}
 * @throws {TypeError} When `mergedBefore` is not a count, so the workflow warns instead of posting a wrong standing
 */
export function decideMergeComment({pullRequest, mergedBefore, comments = [], candidates = [], closedLabels = [], paths = [], repoUrl, badgesSince = BADGES_SINCE, mergePagesSince = MERGE_PAGES_SINCE, optOut = null, folderWritten = false}) {
    if (!pullRequest?.merged || !isOutsideHuman(pullRequest)) {
        return null
    }

    const marker = mergeMarker(pullRequest.number);

    // Under a heads-up, a later dispatch would thank for a merge its author was already told of
    if ([marker, headsUpMarker(pullRequest.number)].some(either => botMarked(comments, either).length > 0)) {
        return null
    }

    if (!Number.isInteger(mergedBefore) || mergedBefore < 0) {
        throw new TypeError(`mergedBefore must be a count, got ${mergedBefore}`)
    }

    const
        count        = mergedBefore + 1,
        atRung       = RUNGS.some(entry => entry.merges === count),
        suggested    = nextIssues({closedLabels, candidates, seed: pullRequest.user.login}),
        standingLine = renderStanding(count) + (count === RETURNING_AT
            ? ' You can now hold two curated claims at once in this repository.' : ''),
        nextLine      = suggested.length > 0
            ? renderNext(suggested, repoUrl)
            : repoUrl === ENGINE_REPO ? renderEngineNextWithoutIssues() : null,
        badgeUrl      = eligibleBadgeUrl(pullRequest, badgesSince, optOut),
        writtenUrl    = folderWritten === true ? badgeUrl : null,
        mergePageHref = eligibleMergePageUrl(pullRequest, badgeUrl, mergePagesSince, repoUrl),
        mergePageLine = mergePageHref ? renderMergePage(mergePageHref) : null;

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
