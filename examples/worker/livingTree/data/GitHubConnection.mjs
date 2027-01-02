import Fetch from '../../../../src/data/connection/Fetch.mjs';

const
    cacheOrigin = 'https://living-tree.cache/v1/repos/',
    nextUrlRe   = /<([^>]+)>;\s*rel="next"/i,
    ownerRe     = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/,
    rateLimitRe = /rate limit/i,
    repoPartRe  = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * @summary Data Worker connection that loads GitHub repository issues via dual cursors with Cache Storage and rate-limit resume.
 *
 * Fetches GitHub REST `/repos/{owner}/{name}/issues` starting from the oldest page (`sort=created&direction=asc`), then
 * alternates oldest (`direction=asc`) and newest (`direction=desc`) `Link: rel="next"` cursors until both fronts meet
 * or the request budget is reached. Persists compact slim records (without titles or bodies) in Cache Storage, serves
 * same-UTC-day revisits with zero network requests, refreshes later days incrementally via `since=`, enforces a
 * same-origin check before following any `Link` URL or attaching credentials, pauses and resumes automatically on
 * `X-RateLimit-Reset`, and holds any optional personal token strictly in Data Worker memory.
 *
 * @class Neo.examples.worker.livingTree.data.GitHubConnection
 * @extends Neo.data.connection.Fetch
 */
class GitHubConnection extends Fetch {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.data.GitHubConnection'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.data.GitHubConnection',
        /**
         * Base URL for GitHub REST API requests.
         * @member {String} apiBase='https://api.github.com'
         */
        apiBase: 'https://api.github.com',
        /**
         * Cache Storage bucket name for compact repository history snapshots.
         * @member {String} cacheName='neo-living-tree-github-v1'
         */
        cacheName: 'neo-living-tree-github-v1',
        /**
         * Optional CacheStorage override for unit testing.
         * @member {Object|null} cacheStorage=null
         * @protected
         */
        cacheStorage: null,
        /**
         * Maximum pages fetched when an in-memory personal GitHub token is active.
         * @member {Number} maxAuthenticatedPages=500
         */
        maxAuthenticatedPages: 500,
        /**
         * Maximum pages fetched without a personal GitHub token (60 pages x 100 = 6,000 issues).
         * @member {Number} maxUnauthenticatedPages=60
         */
        maxUnauthenticatedPages: 60,
        /**
         * Minimum cooldown in milliseconds between consecutive rate-limit retries regardless of local clock skew.
         * @member {Number} minRateLimitWaitMs=60000
         */
        minRateLimitWaitMs: 60000,
        /**
         * Issues requested per GitHub REST API page (maximum allowed by GitHub is 100).
         * @member {Number} perPage=100
         */
        perPage: 100,
        /**
         * Safety overlap in milliseconds subtracted from stored `since` timestamps to absorb fast visitor clocks.
         * @member {Number} sinceClockSkewMs=3600000
         */
        sinceClockSkewMs: 3600000
    }

    /**
     * Active abort controller for cancelling in-flight fetches and rate-limit waits.
     * @member {AbortController|null} #abortController=null
     * @private
     */
    #abortController = null
    /**
     * Latest unsaved dual-cursor progress snapshot so aborts and pauses persist partial work cleanly.
     * @member {Object|null} #activeSnapshot=null
     * @private
     */
    #activeSnapshot = null
    /**
     * Epoch millisecond timestamp of the most recent rate-limit refusal on this connection, or `0` when clear.
     * @member {Number} #lastRateLimitAt=0
     * @private
     */
    #lastRateLimitAt = 0
    /**
     * In-flight Cache Storage write promises keyed by cache URL so reads never race recent pause writes.
     * @member {Map<String, Promise<void>>} #pendingWrites
     * @private
     */
    #pendingWrites = new Map()
    /**
     * Optional personal GitHub token held strictly in Data Worker memory — never stored, logged or placed in URLs.
     * @member {String|null} #token=null
     * @private
     */
    #token = null
    /**
     * Default HTTP headers sent on every GitHub REST request.
     * @member {Object} defaultHeaders
     */
    defaultHeaders = {Accept: 'application/vnd.github+json'}

    /**
     * @summary Strips a raw GitHub REST issue or pull request down to the compact slim fields stored in cache.
     * @param {Object} raw Raw item from `/repos/{owner}/{name}/issues`.
     * @returns {{a: String, c: String|null, d: String, k: String, n: Number, s: String, u: String}}
     * @static
     */
    static compactItem(raw) {
        let isPull  = Boolean(raw.pull_request),
            isOpen  = raw.state === 'open',
            created = String(raw.created_at || '').slice(0, 10),
            closed  = !isOpen && raw.closed_at ? String(raw.closed_at).slice(0, 10) : null,
            updated = String(raw.updated_at || raw.created_at || ''),
            state   = isPull
                ? (isOpen ? 'p' : (raw.pull_request?.merged_at ? 'M' : 'P'))
                : (isOpen ? 'i' : 'I');

        return {a: raw.user?.login || 'ghost', c: closed, d: created, k: isPull ? 'p' : 'i', n: Number(raw.number), s: state, u: updated}
    }

    /**
     * @summary Validates an `owner/name` repository slug against GitHub owner and repository naming rules.
     * @param {String} repo Candidate repository slug.
     * @returns {Boolean}
     * @static
     */
    static isValidRepoSlug(repo) {
        if (typeof repo !== 'string') {
            return false
        }

        let parts = repo.split('/');

        if (parts.length !== 2) {
            return false
        }

        let [owner, name] = parts,
            bare          = name.replace(/\.git$/i, '');

        return ownerRe.test(owner)
            && repoPartRe.test(name)
            && bare.length > 0
            && name !== '.'
            && name !== '..'
            && bare !== '.'
            && bare !== '..'
    }

    /**
     * @summary Merges incoming compact slim items into an existing list by issue number and sorts chronologically.
     * @param {Object[]} existing Previously cached compact items.
     * @param {Object[]} incoming Newly fetched compact items.
     * @returns {Object[]}
     * @static
     */
    static mergeSlimItems(existing, incoming) {
        let byNumber = new Map();

        for (let item of existing || []) {
            byNumber.set(item.n, item)
        }

        for (let item of incoming || []) {
            byNumber.set(item.n, item)
        }

        return [...byNumber.values()].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.n - b.n))
    }

    /**
     * @summary Extracts the cursor-carrying `rel="next"` URL from a GitHub `Link` response header.
     * @param {String|null} header Value of the `Link` header.
     * @returns {String|null}
     * @static
     */
    static parseNextUrl(header) {
        let match = typeof header === 'string' ? header.match(nextUrlRe) : null;

        return match ? match[1] : null
    }

    /**
     * @summary Shifts an ISO-8601 timestamp by `offsetMs`, returning the original string when unparseable.
     * @param {String} iso      ISO-8601 timestamp.
     * @param {Number} offsetMs Signed millisecond offset.
     * @returns {String}
     * @static
     */
    static shiftIso(iso, offsetMs) {
        let ms = Date.parse(iso);

        return Number.isFinite(ms) ? new Date(ms + offsetMs).toISOString() : iso
    }

    /**
     * @summary Strips the transient `u` (`updated_at`) field before writing slim records to Cache Storage.
     * @param {Object} item Compact item produced by {@link #compactItem}.
     * @returns {{a: String, c: String|null, d: String, k: String, n: Number, s: String}}
     * @static
     */
    static toCacheItem({a, c, d, k, n, s}) {
        return {a, c, d, k, n, s}
    }

    /**
     * @summary Aborts any in-flight HTTP fetch or active rate-limit countdown wait, saving active partial progress by default.
     * @param {Object}  [data={}]
     * @param {Boolean} [data.persist=true] True to persist active partial progress to Cache Storage before aborting.
     * @returns {{aborted: Boolean}}
     */
    abort({persist=true}={}) {
        let me       = this,
            snapshot = me.#activeSnapshot;

        me.#activeSnapshot = null;

        if (persist && snapshot && !snapshot.persisted) {
            me.persistSnapshot(snapshot)
        }

        if (me.#abortController) {
            me.#abortController.abort();
            me.#abortController = null;
            return {aborted: true}
        }

        return {aborted: false}
    }

    /**
     * @summary Builds the canonical Cache Storage snapshot record shared by paused, partial, and finished loads.
     * @param {Object} data Snapshot fields describing items, cursors, coverage, and refresh state.
     * @returns {Object}
     * @protected
     */
    buildCachePayload(data) {
        let items         = GitHubConnection.mergeSlimItems([], data.items || []),
            partial       = Boolean(data.partial),
            coverageMode  = partial ? 'partial' : 'full',
            coverageStart = items[0]?.d || '',
            coverageEnd   = items.at(-1)?.d || '',
            since         = data.since || data.firstRequestAt || this.nowIso();

        return {
            ascCount         : data.ascCount || 0,
            complete         : true,
            coverageEnd,
            coverageMode,
            coverageStart,
            descCount        : data.descCount || 0,
            descStarted      : Boolean(data.descStarted),
            fetchedDay       : data.fetchedDay || this.currentUtcDay(),
            fetchedPages     : data.fetchedPages || 1,
            firstRequestAt   : data.firstRequestAt || since,
            items,
            partial,
            pendingAscUrl    : partial ? (data.pendingAscUrl || null) : null,
            pendingDescUrl   : partial ? (data.pendingDescUrl || null) : null,
            pendingRefreshUrl: data.refreshIncomplete ? (data.pendingRefreshUrl || null) : null,
            pendingSinceAt   : data.refreshIncomplete ? (data.pendingSinceAt || null) : null,
            refreshIncomplete: Boolean(data.refreshIncomplete),
            repo             : data.repo,
            since,
            version          : 2
        }
    }

    /**
     * @summary Composes a GitHub REST issues endpoint URL for cursor pagination or incremental `since` queries.
     * @param {Object}      data
     * @param {String}      [data.direction='asc'] Sort direction (`'asc'` or `'desc'`).
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {Number|null} [data.page=null]       Optional 1-based page number.
     * @param {Number|null} [data.perPage=null]    Page size override (defaults to `this.perPage`).
     * @param {String|null} [data.since=null]      ISO-8601 timestamp for incremental queries.
     * @param {String}      [data.sort='created']  Sort field (`'created'` or `'updated'`).
     * @returns {String}
     * @protected
     */
    buildIssueUrl({direction='asc', name, owner, page=null, perPage=null, since=null, sort='created'}) {
        let me    = this,
            base  = `${me.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`,
            query = {direction, per_page: perPage ?? me.perPage, sort, state: 'all'};

        if (since) {
            query.since = since
        } else if (page != null) {
            query.page = page
        }

        return me.appendParams(base, query)
    }

    /**
     * @summary Clears the in-memory personal token.
     * @returns {{hasToken: Boolean}}
     */
    clearToken() {
        this.#token = null;
        return {hasToken: false}
    }

    /**
     * @summary Compacts a raw GitHub page payload, detects overlap with the opposite cursor, and deduplicates against `seenNumbers`.
     * @param {Object}           data
     * @param {Set<Number>|null} [data.oppositeSeen=null] Issue numbers already collected by the opposite cursor.
     * @param {*}                data.rawData             Parsed JSON response body from GitHub REST.
     * @param {Set<Number>}      data.seenNumbers         Combined deduplication set updated in place.
     * @param {Set<Number>|null} [data.sideSeen=null]     Issue numbers collected by this cursor, updated in place.
     * @returns {{cacheItems: Object[], metOpposite: Boolean, rawCount: Number}}
     * @protected
     */
    collectPageItems({oppositeSeen=null, rawData, seenNumbers, sideSeen=null}) {
        let rawItems    = Array.isArray(rawData) ? rawData : [],
            compact     = rawItems.map(item => GitHubConnection.compactItem(item)),
            metOpposite = false,
            cacheItems  = [];

        for (let item of compact) {
            if (oppositeSeen?.has(item.n)) {
                metOpposite = true
            }

            if (seenNumbers.has(item.n)) {
                continue
            }

            seenNumbers.add(item.n);
            sideSeen?.add(item.n);
            cacheItems.push(GitHubConnection.toCacheItem(item))
        }

        return {
            cacheItems,
            metOpposite,
            rawCount: rawItems.length
        }
    }

    /**
     * @summary Builds a structured stream error chunk carrying retained item counts for mid-load failure reporting.
     * @param {Object}      data
     * @param {Number}      [data.ascCount=0]         Items loaded from oldest end.
     * @param {String}      data.code                 Error code (`offline`, `httpError`, `crossOrigin`, etc.).
     * @param {String|null} [data.coverageMode=null]  Existing coverage mode (`'full'` or `'partial'`) when known.
     * @param {Number}      [data.descCount=0]        Items loaded from newest end.
     * @param {Number|null} [data.loadId=null]        Caller load identifier.
     * @param {Number}      [data.loadedCount=0]      Total items already published.
     * @param {String}      data.repo                 Repository slug.
     * @param {Number|null} [data.status=null]        Optional HTTP status code.
     * @returns {Object}
     * @protected
     */
    createErrorChunk({ascCount=0, code, coverageMode=null, descCount=0, loadId=null, loadedCount=0, repo, status=null}) {
        let error = {ascCount, code, descCount, loadId, loadedCount, repo};

        if (coverageMode) {
            error.coverageMode = coverageMode
        }

        if (status != null) {
            error.status = status
        }

        return {error, loadId, repo, type: 'error'}
    }

    /**
     * @summary Builds a normalized `page` stream chunk with attached progress metadata.
     * @param {Object}   data
     * @param {Boolean}  [data.fromCache=false] Whether items came from Cache Storage.
     * @param {Object[]} data.items             Compact slim items to publish.
     * @param {Number|null} [data.loadId=null]  Caller load identifier.
     * @param {Object}   data.progress          Progress fields merged via {@link #createProgress}.
     * @param {String}   data.repo              Repository slug.
     * @returns {Object}
     * @protected
     */
    createPageChunk({fromCache=false, items, loadId=null, progress, repo}) {
        return {
            fromCache,
            items,
            loadId,
            progress: this.createProgress({fromCache, loadId, repo, ...progress}),
            repo,
            type    : 'page'
        }
    }

    /**
     * @summary Builds a normalized progress payload for progressive page and status updates.
     * @param {Object} data Fields to merge into the progress defaults.
     * @returns {Object}
     * @protected
     */
    createProgress(data) {
        return {ascCount: 0, complete: false, descCount: 0, fromCache: false, loadedCount: 0, loadedPages: 0, phase: 'loading', ...data}
    }

    /**
     * @summary Builds terminal stream metadata from a canonical cache payload and optional overrides.
     * @param {Object} payload  Cache payload produced by {@link #buildCachePayload} or read from Cache Storage.
     * @param {Object} [extras={}] Additional summary fields (`fromCache`, `incremental`, `loadId`, `repo`, etc.).
     * @returns {Object}
     * @protected
     */
    createSummary(payload, extras={}) {
        let items   = Array.isArray(payload.items) ? payload.items : [],
            partial = Boolean(payload.partial || payload.coverageMode === 'partial');

        return {
            ascCount         : payload.ascCount || 0,
            complete         : !payload.refreshIncomplete,
            coverageEnd      : payload.coverageEnd || items.at(-1)?.d || '',
            coverageMode     : partial ? 'partial' : 'full',
            coverageStart    : payload.coverageStart || items[0]?.d || '',
            descCount        : payload.descCount || 0,
            empty            : items.length === 0,
            fromCache        : false,
            incompleteRefresh: Boolean(payload.refreshIncomplete),
            loadedCount      : items.length,
            loadedPages      : payload.fetchedPages || 1,
            partial,
            repo             : payload.repo,
            ...extras
        }
    }

    /**
     * @summary Returns the current UTC calendar day as `YYYY-MM-DD`.
     * @returns {String}
     * @protected
     */
    currentUtcDay() {
        return new Date().toISOString().slice(0, 10)
    }

    /**
     * @summary Aborts open requests and wipes the in-memory token before destroying the connection.
     * @param {...*} args
     */
    destroy(...args) {
        this.abort({persist: false});
        this.#token = null;
        super.destroy(...args)
    }

    /**
     * @summary Executes one same-origin GitHub REST page fetch, capturing rate-limit and pagination headers without logging credentials.
     * @param {Object}      data
     * @param {String}      [data.direction='asc'] Sort direction.
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {Number|null} [data.page=null]       Optional 1-based page number.
     * @param {Number|null} [data.perPage=null]    Optional page size override.
     * @param {AbortSignal} [data.signal]          Cancellation signal.
     * @param {String|null} [data.since=null]      ISO-8601 timestamp for incremental queries.
     * @param {String}      [data.sort='created']  Sort field.
     * @param {String|null} [data.url=null]        Direct cursor URL from a `Link: rel="next"` header.
     * @returns {Promise<Object>}
     * @protected
     */
    async fetchPage({direction='asc', name, owner, page=null, perPage=null, signal, since=null, sort='created', url=null}) {
        let me         = this,
            requestUrl = url || me.buildIssueUrl({direction, name, owner, page, perPage, since, sort}),
            resolved   = me.resolveUrl(requestUrl),
            headers    = new Headers(me.defaultHeaders ?? undefined),
            answer, data, remaining, reset, retryAfter;

        if (!me.isSameApiOrigin(resolved)) {
            let error = new Error('Refused cross-origin GitHub API request');

            error.code = 'crossOrigin';
            throw error
        }

        if (me.#token) {
            headers.set('Authorization', `Bearer ${me.#token}`)
        }

        answer     = await fetch(resolved, {headers, method: 'GET', signal});
        data       = await me.readBody(answer, 'json');
        remaining  = answer.headers?.get?.('x-ratelimit-remaining');
        reset      = answer.headers?.get?.('x-ratelimit-reset');
        retryAfter = answer.headers?.get?.('retry-after');

        return {
            data,
            headers: {
                link      : answer.headers?.get?.('link') || null,
                remaining : remaining == null ? null : parseInt(remaining, 10),
                reset     : reset == null ? null : parseInt(reset, 10),
                retryAfter: retryAfter == null ? null : parseInt(retryAfter, 10)
            },
            ok        : answer.ok,
            status    : answer.status,
            statusText: answer.statusText
        }
    }

    /**
     * @summary Persists a finished or partial dual-cursor snapshot to Cache Storage, running the trailing `since=` refresh when a continued load meets.
     * @param {Object}      data
     * @param {Object[]}    data.allItems          Accumulated slim items across both cursors.
     * @param {Number}      data.budget            Total request budget for this load.
     * @param {Boolean}     [data.continued=false] True when this load resumed from cache or a rate-limit pause.
     * @param {String}      data.firstRequestAt    ISO timestamp captured immediately before the tree's first GitHub request.
     * @param {Number|null} data.loadId            Caller load identifier.
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {String}      data.repo              Repository slug (`owner/name`).
     * @param {Number}      [data.requestsUsed=0]  HTTP requests already spent in this load.
     * @param {Object}      data.result            Result summary from {@link #streamDualCursors}.
     * @param {AbortSignal} data.signal            Cancellation signal.
     * @param {String}      [data.since]           Active incremental `since` cursor (defaults to `firstRequestAt`).
     * @param {String}      data.todayUtc          Current UTC calendar day (`YYYY-MM-DD`).
     * @returns {AsyncGenerator<Object>}
     * @protected
     */
    async *finalizeDualCursorLoad({allItems, budget, continued=false, firstRequestAt, loadId, name, owner, repo, requestsUsed=0, result, signal, since=null, todayUtc}) {
        let me = this;

        me.#activeSnapshot = null;

        if (signal.aborted) {
            yield {loadId, repo, type: 'aborted'};
            return
        }

        let partial     = Boolean(result.partial),
            sinceCursor = since || firstRequestAt || me.nowIso(),
            payload     = me.buildCachePayload({
                ascCount         : result.ascCount,
                descCount        : result.descCount,
                descStarted      : result.descStarted,
                fetchedDay       : todayUtc,
                fetchedPages     : result.fetchedPages,
                firstRequestAt   : firstRequestAt || sinceCursor,
                items            : allItems,
                partial,
                pendingAscUrl    : partial ? result.ascNextUrl : null,
                pendingDescUrl   : partial ? result.descNextUrl : null,
                refreshIncomplete: Boolean(continued && !partial),
                repo,
                since            : sinceCursor
            });

        await me.writeCache(repo, payload);

        if (signal.aborted) {
            yield {loadId, repo, type: 'aborted'};
            return
        }

        if (continued && !partial) {
            let remainingBudget = Math.max(0, budget - requestsUsed);

            if (remainingBudget > 0) {
                yield* me.streamIncrementalRefresh({budget: remainingBudget, cached: payload, emitUpdatesOnly: true, loadId, name, owner, repo, signal, todayUtc});
                return
            }
        }

        yield {loadId, metadata: me.createSummary(payload, {loadId, repo}), repo, type: 'done'}
    }

    /**
     * @summary Returns the configured origin (`scheme://host[:port]`) of `apiBase`.
     * @returns {String|null}
     * @protected
     */
    getApiOrigin() {
        try {
            let origin = new URL(this.resolveUrl(this.apiBase)).origin;

            return origin && origin !== 'null' ? origin : null
        } catch {
            return null
        }
    }

    /**
     * @summary Returns the whole-page request budget for the current authentication state.
     * @returns {Number}
     * @protected
     */
    getBudget() {
        let me = this;

        return me.#token ? me.maxAuthenticatedPages : me.maxUnauthenticatedPages
    }

    /**
     * @summary Computes the synthetic Cache Storage key URL for a repository slug.
     * @param {String} repo Repository in `owner/name` form.
     * @returns {String}
     * @protected
     */
    getCacheKey(repo) {
        return `${cacheOrigin}${repo.toLowerCase()}`
    }

    /**
     * @summary Returns the active CacheStorage API when available in the current runtime.
     * @returns {CacheStorage|null}
     * @protected
     */
    getCacheStorage() {
        return this.cacheStorage ?? (typeof globalThis.caches !== 'undefined' ? globalThis.caches : null)
    }

    /**
     * @summary Reports whether a personal GitHub token is currently held in memory without exposing its value.
     * @returns {Boolean}
     */
    hasToken() {
        return Boolean(this.#token)
    }

    /**
     * @summary Checks whether a failed GitHub response represents a rate-limit refusal.
     * @param {Object} response Parsed response from {@link #fetchPage}.
     * @returns {Boolean}
     * @protected
     */
    isRateLimitResponse(response) {
        let message = typeof response?.data?.message === 'string' ? response.data.message : '';

        return response?.status === 429
            || (response?.status === 403 && (response.headers?.remaining === 0 || rateLimitRe.test(message)))
    }

    /**
     * @summary Checks whether an absolute URL shares the exact origin of `apiBase`.
     * @param {String} targetUrl Candidate absolute URL.
     * @returns {Boolean}
     * @protected
     */
    isSameApiOrigin(targetUrl) {
        let apiOrigin = this.getApiOrigin();

        if (!apiOrigin || typeof targetUrl !== 'string') {
            return false
        }

        try {
            return new URL(targetUrl).origin === apiOrigin
        } catch {
            return false
        }
    }

    /**
     * @summary Returns the current UTC timestamp in ISO-8601 format.
     * @returns {String}
     * @protected
     */
    nowIso() {
        return new Date().toISOString()
    }

    /**
     * @summary Parses `Link: rel="next"` and verifies its origin matches `apiBase` before it can be followed.
     * @param {String|null} header Raw `Link` response header.
     * @returns {{refused: Boolean, url: String|null}}
     * @protected
     */
    parseSafeNextUrl(header) {
        let rawUrl = GitHubConnection.parseNextUrl(header);

        if (!rawUrl) {
            return {refused: false, url: null}
        }

        let apiOrigin = this.getApiOrigin();

        if (!apiOrigin) {
            return {refused: true, url: null}
        }

        try {
            let parsed = new URL(rawUrl, this.apiBase);

            return parsed.origin === apiOrigin ? {refused: false, url: parsed.href} : {refused: true, url: null}
        } catch {
            return {refused: true, url: null}
        }
    }

    /**
     * @summary Persists a paused or in-progress snapshot to Cache Storage once per dirty state.
     * @param {Object|null} snapshot Active snapshot created via {@link #setActiveSnapshot}.
     * @returns {Promise<void>}
     * @protected
     */
    persistSnapshot(snapshot) {
        let me = this;

        if (!snapshot || snapshot.persisted || !(snapshot.items?.length > 0)) {
            return Promise.resolve()
        }

        snapshot.persisted = true;

        return me.writeCache(snapshot.repo, me.buildCachePayload(snapshot))
    }

    /**
     * @summary Opens a cancellable dual-cursor stream of issue pages for `params.repo`.
     * @param {Object}      [params={}]
     * @param {Number}      [params.existingCount=0]    Rows already live on stage when continuing without clearing.
     * @param {Boolean}     [params.force=false]        True to continue partial history or bypass same-day cache reuse.
     * @param {Number|null} [params.loadId=null]        Caller-assigned monotonic load identifier for stale-batch filtering.
     * @param {Boolean}     [params.preserveStage=false] True to avoid re-emitting cached rows already on stage.
     * @param {String}      [params.repo]               Target repository as `owner/name`.
     * @returns {Promise<{loadId: Number|null, pages: AsyncGenerator, repo: String}>}
     */
    async read(params={}) {
        let me            = this,
            existingCount = Number(params.existingCount) || 0,
            force         = Boolean(params.force),
            loadId        = params.loadId ?? null,
            preserveStage = Boolean(params.preserveStage),
            repo          = typeof params.repo === 'string' ? params.repo.trim() : '',
            controller    = new AbortController();

        me.abort();
        me.#abortController = controller;

        return {
            loadId,
            pages: me.streamRepo({existingCount, force, loadId, preserveStage, repo, signal: controller.signal}),
            repo
        }
    }

    /**
     * @summary Reads a previously stored compact repository snapshot from Cache Storage.
     * @param {String} repo Repository slug.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async readCache(repo) {
        let me      = this,
            storage = me.getCacheStorage();

        if (!storage) {
            return null
        }

        let key     = me.getCacheKey(repo),
            pending = me.#pendingWrites.get(key);

        if (pending) {
            await pending
        }

        try {
            let cache    = await storage.open(me.cacheName),
                response = await cache.match(key);

            return response ? await response.json() : null
        } catch {
            return null
        }
    }

    /**
     * @summary Computes the epoch millisecond timestamp when a rate-limited request may resume.
     *
     * Enforces at least {@link #minRateLimitWaitMs} (default 60 seconds) whenever the server reset timestamp is
     * already in the past (fast local clock) or a second consecutive rate-limit refusal arrives within the cooldown window.
     * @param {Object} headers           Parsed response headers from {@link #fetchPage}.
     * @param {Number} [now=Date.now()]  Current epoch millisecond timestamp.
     * @returns {Number}
     * @protected
     */
    resolveResetAt(headers, now=Date.now()) {
        let me            = this,
            minWaitMs     = Math.max(0, Number(me.minRateLimitWaitMs) || 0),
            cooldownAt    = me.#lastRateLimitAt > 0 ? me.#lastRateLimitAt + minWaitMs : 0,
            headerResetAt = Number.isFinite(headers?.reset) && headers.reset > 0
                ? headers.reset * 1000
                : now + (Number.isFinite(headers?.retryAfter) && headers.retryAfter > 0 ? headers.retryAfter : 60) * 1000;

        if (headerResetAt <= now) {
            return now + minWaitMs
        }

        return Math.max(headerResetAt, cooldownAt)
    }

    /**
     * @summary Records the latest in-progress dual-cursor or refresh snapshot so any pause or abort saves cleanly.
     * @param {Object|null} snapshot Snapshot payload or `null` to clear.
     * @protected
     */
    setActiveSnapshot(snapshot) {
        this.#activeSnapshot = snapshot ? {persisted: false, ...snapshot} : null
    }

    /**
     * @summary Stores a personal GitHub token in Data Worker memory only, never persisting or returning the secret.
     * @param {Object}      [data={}]
     * @param {String|null} [data.token=null] Personal GitHub access token.
     * @returns {{hasToken: Boolean}}
     */
    setToken({token=null}={}) {
        let cleaned = typeof token === 'string' ? token.trim() : '';

        this.#token = cleaned || null;
        return {hasToken: Boolean(this.#token)}
    }

    /**
     * @summary Alternates oldest (`direction=asc`) and newest (`direction=desc`) cursor pages until they meet or reach budget.
     * @param {Object}      data
     * @param {Object[]}    data.allItems         Accumulated slim items across both ends.
     * @param {Number}      data.ascCount         Unique items loaded from the oldest cursor so far.
     * @param {String|null} data.ascNextUrl       Next same-origin cursor URL for `direction=asc`.
     * @param {Set<Number>} data.ascSeen          Issue numbers seen from the ascending end.
     * @param {Number}      data.budget           Maximum HTTP requests allowed in this load.
     * @param {Number}      data.descCount        Unique items loaded from the newest cursor so far.
     * @param {String|null} data.descNextUrl      Next same-origin cursor URL for `direction=desc`.
     * @param {Set<Number>} data.descSeen         Issue numbers seen from the descending end.
     * @param {Boolean}     data.descStarted      True once the initial `direction=desc` page has been requested.
     * @param {Number}      data.fetchedPages     Pages already published before entering the loop.
     * @param {String}      data.firstRequestAt   ISO timestamp captured before the tree's very first request.
     * @param {Number|null} data.loadId           Caller load identifier for stale-event filtering.
     * @param {String}      data.name             Repository name.
     * @param {String}      data.owner            Repository owner.
     * @param {String}      data.repo             Repository slug (`owner/name`).
     * @param {Number}      data.requestsUsed     HTTP requests already spent in this load.
     * @param {Boolean}     [data.resuming=false] True when continuing saved partial cursors from cache.
     * @param {Set<Number>} data.seenNumbers      Combined deduplication set across both cursors.
     * @param {AbortSignal} data.signal           Cancellation signal.
     * @param {String}      data.since            Active incremental `since` cursor carried across pauses.
     * @param {String}      data.todayUtc         Current UTC calendar day (`YYYY-MM-DD`).
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamDualCursors({
        allItems, ascCount, ascNextUrl, ascSeen, budget, descCount, descNextUrl, descSeen,
        descStarted, fetchedPages, firstRequestAt, loadId, name, owner, repo, requestsUsed,
        resuming=false, seenNumbers, signal, since, todayUtc
    }) {
        let me            = this,
            cursorsMet    = false,
            hadPause      = false,
            truncated     = false,
            nextDirection = descStarted ? (ascNextUrl ? 'asc' : 'desc') : 'desc',
            cursors       = {
                asc : {count: ascCount,  nextUrl: ascNextUrl,  resumedOk: !resuming, seen: ascSeen,  seenUrls: new Set()},
                desc: {count: descCount, nextUrl: descNextUrl, resumedOk: !resuming, seen: descSeen, seenUrls: new Set()}
            },
            onPause       = async reason => {
                if (reason === 'rateLimited') {
                    hadPause = true
                }

                await me.persistSnapshot(me.#activeSnapshot)
            };

        while (requestsUsed < budget) {
            if (signal.aborted) {
                yield {loadId, repo, type: 'aborted'};
                return null
            }

            let canAsc  = Boolean(cursors.asc.nextUrl),
                canDesc = !descStarted || Boolean(cursors.desc.nextUrl);

            if (!canAsc && !canDesc) {
                break
            }

            let side         = nextDirection === 'asc' ? (canAsc ? 'asc' : 'desc') : (canDesc ? 'desc' : 'asc'),
                other        = side === 'asc' ? 'desc' : 'asc',
                cur          = cursors[side],
                opp          = cursors[other],
                wasDescStart = descStarted,
                cursorUrl    = side === 'asc' ? cur.nextUrl : (descStarted ? cur.nextUrl : null),
                isResumedHop = Boolean(resuming && cursorUrl && !cur.resumedOk);

            if (cursorUrl) {
                if (!me.isSameApiOrigin(cursorUrl)) {
                    me.setActiveSnapshot(null);
                    yield me.createErrorChunk({ascCount: cursors.asc.count, code: 'crossOrigin', descCount: cursors.desc.count, loadId, loadedCount: allItems.length, repo});
                    return null
                }

                if (cur.seenUrls.has(cursorUrl)) {
                    cur.nextUrl   = null;
                    truncated     = true;
                    nextDirection = other;
                    continue
                }

                cur.seenUrls.add(cursorUrl)
            }

            let response = yield* me.streamRequest({
                direction      : side,
                loadId,
                name,
                onPause,
                owner,
                progressState  : me.createProgress({ascCount: cursors.asc.count, descCount: cursors.desc.count, loadId, loadedCount: allItems.length, loadedPages: fetchedPages, repo}),
                recoverStatuses: isResumedHop ? [400, 410, 422] : null,
                signal,
                sort           : 'created',
                url            : cursorUrl
            });

            if (!response) {
                return null
            }

            requestsUsed++;

            if (response.recoverable) {
                me.setActiveSnapshot(null);
                return {expiredCursor: true}
            }

            cur.resumedOk = true;
            side === 'desc' && (descStarted = true);

            let collected = me.collectPageItems({
                    oppositeSeen: opp.seen,
                    rawData     : response.data,
                    seenNumbers,
                    sideSeen    : cur.seen
                }),
                nextLink  = me.parseSafeNextUrl(response.headers.link),
                pageItems = side === 'asc' ? collected.cacheItems : [...collected.cacheItems].reverse();

            if (pageItems.length > 0) {
                cur.count += pageItems.length;
                fetchedPages++;
                allItems.push(...pageItems)
            }

            if (nextLink.refused && !collected.metOpposite) {
                me.setActiveSnapshot(null);

                if (pageItems.length > 0) {
                    yield me.createPageChunk({
                        items   : pageItems,
                        loadId,
                        progress: {ascCount: cursors.asc.count, complete: false, descCount: cursors.desc.count, loadedCount: allItems.length, loadedPages: fetchedPages},
                        repo
                    })
                }

                yield me.createErrorChunk({ascCount: cursors.asc.count, code: 'crossOrigin', descCount: cursors.desc.count, loadId, loadedCount: allItems.length, repo});
                return null
            }

            cur.nextUrl = nextLink.url;

            let sideExhausted = collected.rawCount === 0 || !nextLink.url,
                sideStuck     = collected.rawCount > 0 && pageItems.length === 0 && !collected.metOpposite;

            if (side === 'desc' && !wasDescStart && collected.rawCount === 0) {
                cur.nextUrl = null
            } else if (collected.metOpposite || (sideExhausted && !truncated && (side === 'asc' || cursors.desc.count > 0))) {
                cursorsMet           = true;
                cursors.asc.nextUrl  = null;
                cursors.desc.nextUrl = null
            } else if (sideStuck) {
                cur.nextUrl = null;
                truncated   = true
            }

            if (allItems.length > 0) {
                me.setActiveSnapshot({
                    ascCount      : cursors.asc.count,
                    descCount     : cursors.desc.count,
                    descStarted,
                    fetchedDay    : todayUtc,
                    fetchedPages,
                    firstRequestAt,
                    items         : allItems,
                    partial       : !cursorsMet,
                    pendingAscUrl : cursors.asc.nextUrl,
                    pendingDescUrl: cursors.desc.nextUrl,
                    repo,
                    since
                })
            }

            if (pageItems.length > 0) {
                yield me.createPageChunk({
                    items   : pageItems,
                    loadId,
                    progress: {ascCount: cursors.asc.count, complete: cursorsMet && !resuming && !hadPause, descCount: cursors.desc.count, loadedCount: allItems.length, loadedPages: fetchedPages},
                    repo
                })
            }

            if (cursorsMet) {
                break
            }

            nextDirection = other
        }

        return {
            ascCount     : cursors.asc.count,
            ascNextUrl   : cursors.asc.nextUrl,
            cursorsMet,
            descCount    : cursors.desc.count,
            descNextUrl  : cursors.desc.nextUrl,
            descStarted,
            expiredCursor: false,
            fetchedPages,
            hadPause,
            partial      : !cursorsMet,
            requestsUsed,
            truncated
        }
    }

    /**
     * @summary Incrementally refreshes a cached snapshot via `since=`, following same-origin `rel="next"` links within budget before advancing `since`.
     * @param {Object}      data
     * @param {Number}      data.budget                   Maximum HTTP requests allowed in this load.
     * @param {Object}      data.cached                   Previously cached repository snapshot.
     * @param {Boolean}     [data.emitUpdatesOnly=false]  True when stage already holds `cached.items` and only new updates need publishing.
     * @param {Number|null} data.loadId                   Caller load identifier for stale-event filtering.
     * @param {String}      data.name                     Repository name.
     * @param {String}      data.owner                    Repository owner.
     * @param {String}      data.repo                     Repository slug (`owner/name`).
     * @param {AbortSignal} data.signal                   Cancellation signal.
     * @param {String}      data.todayUtc                 Current UTC calendar day (`YYYY-MM-DD`).
     * @returns {AsyncGenerator<Object>}
     * @protected
     */
    async *streamIncrementalRefresh({budget, cached, emitUpdatesOnly=false, loadId, name, owner, repo, signal, todayUtc}) {
        let me               = this,
            sinceCursor      = cached.since || cached.firstRequestAt || cached.lastUpdatedAt || `${cached.fetchedDay}T00:00:00Z`,
            sinceQuery       = GitHubConnection.shiftIso(sinceCursor, -(Math.max(0, Number(me.sinceClockSkewMs) || 0))),
            firstRequestAt   = cached.firstRequestAt || sinceCursor,
            nextUrl          = cached.refreshIncomplete && cached.pendingRefreshUrl ? cached.pendingRefreshUrl : null,
            refreshStartedAt = cached.refreshIncomplete && cached.pendingSinceAt ? cached.pendingSinceAt : me.nowIso(),
            pagesLimit       = Math.max(1, Math.floor(budget)),
            pagesUsed        = 0,
            seenUrls         = new Set(),
            updates          = [],
            partial          = Boolean(cached.partial || cached.coverageMode === 'partial'),
            progressBase     = me.createProgress({
                ascCount     : cached.ascCount || 0,
                coverageEnd  : cached.coverageEnd || cached.items.at(-1)?.d || '',
                coverageMode : partial ? 'partial' : 'full',
                coverageStart: cached.coverageStart || cached.items[0]?.d || '',
                descCount    : cached.descCount || 0,
                loadId,
                loadedCount  : cached.items.length,
                loadedPages  : cached.fetchedPages || 1,
                repo
            }),
            onPause          = async () => {await me.persistSnapshot(me.#activeSnapshot)};

        if (!emitUpdatesOnly && cached.items.length > 0) {
            yield me.createPageChunk({
                fromCache: true,
                items    : cached.items,
                loadId,
                progress : {...progressBase, complete: false, fromCache: true, phase: 'cached'},
                repo
            });
            emitUpdatesOnly = true
        }

        if (nextUrl && !me.isSameApiOrigin(nextUrl)) {
            me.setActiveSnapshot(null);
            yield me.createErrorChunk({code: 'crossOrigin', coverageMode: progressBase.coverageMode, loadId, loadedCount: cached.items.length, repo});
            return
        }

        while (pagesUsed < pagesLimit && (pagesUsed === 0 || nextUrl)) {
            if (signal.aborted) {
                yield {loadId, repo, type: 'aborted'};
                return
            }

            let usingPending = pagesUsed === 0 && Boolean(nextUrl),
                requestOpts  = {loadId, name, onPause, owner, progressState: {...progressBase, loadedPages: pagesUsed || progressBase.loadedPages}, signal};

            if (nextUrl) {
                seenUrls.add(nextUrl);
                requestOpts.url = nextUrl;

                if (usingPending) {
                    requestOpts.recoverStatuses = [400, 410, 422]
                }
            } else {
                requestOpts.since = sinceQuery
            }

            let response = yield* me.streamRequest(requestOpts);

            if (!response) {
                return
            }

            if (response.recoverable) {
                seenUrls.clear();
                nextUrl          = null;
                refreshStartedAt = me.nowIso();
                continue
            }

            pagesUsed++;

            let rawItems  = Array.isArray(response.data) ? response.data : [],
                compact   = rawItems.map(item => GitHubConnection.toCacheItem(GitHubConnection.compactItem(item))),
                candidate = rawItems.length > 0 ? me.parseSafeNextUrl(response.headers.link) : {refused: false, url: null};

            if (candidate.refused) {
                me.setActiveSnapshot(null);
                yield me.createErrorChunk({code: 'crossOrigin', coverageMode: progressBase.coverageMode, loadId, loadedCount: cached.items.length, repo});
                return
            }

            updates.push(...compact);
            nextUrl = candidate.url && !seenUrls.has(candidate.url) ? candidate.url : null;

            if (nextUrl) {
                me.setActiveSnapshot({
                    ...cached,
                    fetchedDay       : cached.fetchedDay,
                    firstRequestAt,
                    items            : GitHubConnection.mergeSlimItems(cached.items, updates),
                    pendingRefreshUrl: nextUrl,
                    pendingSinceAt   : refreshStartedAt,
                    refreshIncomplete: true,
                    repo,
                    since            : sinceCursor
                })
            }
        }

        me.setActiveSnapshot(null);

        if (signal.aborted) {
            yield {loadId, repo, type: 'aborted'};
            return
        }

        let incomplete = Boolean(nextUrl),
            merged     = GitHubConnection.mergeSlimItems(cached.items, updates),
            payload    = me.buildCachePayload({
                ascCount         : cached.ascCount || (partial ? merged.length : 0),
                descCount        : cached.descCount || 0,
                descStarted      : Boolean(cached.descStarted),
                fetchedDay       : incomplete ? cached.fetchedDay : todayUtc,
                fetchedPages     : cached.fetchedPages || 1,
                firstRequestAt,
                items            : merged,
                partial,
                pendingAscUrl    : cached.pendingAscUrl || null,
                pendingDescUrl   : cached.pendingDescUrl || null,
                pendingRefreshUrl: incomplete ? nextUrl : null,
                pendingSinceAt   : incomplete ? refreshStartedAt : null,
                refreshIncomplete: incomplete,
                repo,
                since            : incomplete ? sinceCursor : refreshStartedAt
            }),
            summary    = me.createSummary(payload, {incremental: true, loadId, repo});

        await me.writeCache(repo, payload);

        if (signal.aborted) {
            yield {loadId, repo, type: 'aborted'};
            return
        }

        let pageItems = emitUpdatesOnly ? updates : merged;

        if (pageItems.length > 0) {
            yield me.createPageChunk({items: pageItems, loadId, progress: {...summary, complete: true}, repo})
        }

        yield {loadId, metadata: summary, repo, type: 'done'}
    }

    /**
     * @summary Streams cached, incrementally refreshed, resumed partial, or fresh dual-cursor GitHub issues for one repository.
     * @param {Object}      data
     * @param {Number}      [data.existingCount=0]     Rows already live on stage when continuing without clearing.
     * @param {Boolean}     [data.force=false]         True to continue partial history or bypass same-day cache reuse.
     * @param {Number|null} [data.loadId=null]         Caller load identifier for stale-event filtering.
     * @param {Boolean}     [data.preserveStage=false] True to avoid re-emitting cached rows already live on stage.
     * @param {String}      data.repo                  Target `owner/name`.
     * @param {AbortSignal} data.signal                Cancellation signal.
     * @returns {AsyncGenerator<Object>}
     * @protected
     */
    async *streamRepo({existingCount=0, force=false, loadId=null, preserveStage=false, repo, signal}) {
        let me = this;

        if (!GitHubConnection.isValidRepoSlug(repo)) {
            yield me.createErrorChunk({code: 'invalidRepo', loadId, repo});
            return
        }

        let [owner, name] = repo.split('/'),
            todayUtc      = me.currentUtcDay(),
            budget        = me.getBudget(),
            cached        = await me.readCache(repo),
            isPartial     = Boolean(cached?.partial || cached?.coverageMode === 'partial'),
            canExpand     = Boolean(isPartial && me.hasToken() && (cached.fetchedPages || 0) < budget);

        if (signal.aborted) {
            yield {loadId, repo, type: 'aborted'};
            return
        }

        if (cached?.complete && Array.isArray(cached.items)) {
            let emitUpdatesOnly = Boolean(preserveStage && cached.items.length <= existingCount);

            if (cached.refreshIncomplete) {
                yield* me.streamIncrementalRefresh({budget, cached, emitUpdatesOnly, loadId, name, owner, repo, signal, todayUtc});
                return
            }

            let hasPendingCursor = Boolean(cached.pendingAscUrl || cached.pendingDescUrl || !cached.descStarted);

            if (isPartial && (canExpand || force) && hasPendingCursor) {
                let cachedItems    = cached.items,
                    allItems       = [...cachedItems],
                    seenNumbers    = new Set(cachedItems.map(item => item.n)),
                    ascCount       = Math.min(cached.ascCount || 0, cachedItems.length),
                    descCount      = Math.min(cached.descCount || 0, cachedItems.length - ascCount),
                    ascSeen        = new Set(cachedItems.slice(0, ascCount).map(item => item.n)),
                    descSeen       = new Set(descCount > 0 ? cachedItems.slice(cachedItems.length - descCount).map(item => item.n) : []),
                    fetchedPages   = cached.fetchedPages || 1,
                    since          = cached.since || cached.firstRequestAt || cached.lastUpdatedAt || me.nowIso(),
                    firstRequestAt = cached.firstRequestAt || since;

                if (!emitUpdatesOnly && cachedItems.length > 0) {
                    yield me.createPageChunk({
                        fromCache: true, items: cachedItems, loadId, repo,
                        progress : {ascCount, complete: false, descCount, loadedCount: cachedItems.length, loadedPages: fetchedPages}
                    })
                } else {
                    yield {loadId, progress: me.createProgress({ascCount, complete: false, descCount, loadId, loadedCount: cachedItems.length, loadedPages: fetchedPages, repo}), repo, type: 'progress'}
                }

                me.setActiveSnapshot({
                    ascCount, descCount, descStarted: Boolean(cached.descStarted), fetchedDay: cached.fetchedDay || todayUtc,
                    fetchedPages, firstRequestAt, items: allItems, partial: true,
                    pendingAscUrl: cached.pendingAscUrl || null, pendingDescUrl: cached.pendingDescUrl || null, persisted: true, repo, since
                });

                let resumed = yield* me.streamDualCursors({
                    allItems, ascCount, ascNextUrl: cached.pendingAscUrl || null, ascSeen, budget,
                    descCount, descNextUrl: cached.pendingDescUrl || null, descSeen,
                    descStarted: Boolean(cached.descStarted), fetchedPages, firstRequestAt,
                    loadId, name, owner, repo, requestsUsed: 0, resuming: true, seenNumbers, signal, since, todayUtc
                });

                if (!resumed) {
                    return
                }

                if (!resumed.expiredCursor) {
                    yield* me.finalizeDualCursorLoad({allItems, budget, continued: true, firstRequestAt, loadId, name, owner, repo, requestsUsed: resumed.requestsUsed, result: resumed, signal, since, todayUtc});
                    return
                }
            }

            if (!isPartial || (!canExpand && !force)) {
                if (!force && cached.fetchedDay === todayUtc) {
                    let summary = me.createSummary(cached, {complete: true, fromCache: true, incompleteRefresh: false, loadId, repo});

                    if (cached.items.length > 0 && !emitUpdatesOnly) {
                        yield me.createPageChunk({fromCache: true, items: cached.items, loadId, progress: {...summary, phase: 'cached'}, repo})
                    }

                    yield {loadId, metadata: summary, repo, type: 'done'};
                    return
                }

                yield* me.streamIncrementalRefresh({budget, cached, emitUpdatesOnly, loadId, name, owner, repo, signal, todayUtc});
                return
            }
        }

        let firstRequestAt = me.nowIso(),
            firstResponse  = yield* me.streamRequest({
                direction    : 'asc',
                loadId,
                name,
                owner,
                progressState: me.createProgress({loadId, repo}),
                signal,
                sort         : 'created'
            });

        if (!firstResponse) {
            return
        }

        let seenNumbers    = new Set(),
            ascSeen        = new Set(),
            descSeen       = new Set(),
            firstCollected = me.collectPageItems({rawData: firstResponse.data, seenNumbers, sideSeen: ascSeen}),
            firstCache     = firstCollected.cacheItems,
            allItems       = [...firstCache],
            firstNext      = me.parseSafeNextUrl(firstResponse.headers.link);

        if (allItems.length === 0 && !firstNext.url && !firstNext.refused) {
            yield me.createErrorChunk({code: 'empty', loadId, repo});
            return
        }

        if (firstCache.length > 0) {
            yield me.createPageChunk({
                items   : firstCache,
                loadId,
                progress: {ascCount: firstCache.length, complete: !firstNext.url && !firstNext.refused, loadedCount: allItems.length, loadedPages: 1},
                repo
            })
        }

        if (firstNext.refused) {
            me.setActiveSnapshot(null);
            yield me.createErrorChunk({ascCount: firstCache.length, code: 'crossOrigin', loadId, loadedCount: allItems.length, repo});
            return
        }

        if (allItems.length > 0) {
            me.setActiveSnapshot({
                ascCount: firstCache.length, descCount: 0, descStarted: false, fetchedDay: todayUtc, fetchedPages: 1,
                firstRequestAt, items: allItems, partial: Boolean(firstNext.url), pendingAscUrl: firstNext.url,
                pendingDescUrl: null, repo, since: firstRequestAt
            })
        }

        let result = firstNext.url
            ? yield* me.streamDualCursors({
                allItems, ascCount: firstCache.length, ascNextUrl: firstNext.url, ascSeen, budget,
                descCount    : 0, descNextUrl: null, descSeen, descStarted: false, fetchedPages: 1,
                firstRequestAt, loadId, name, owner, repo, requestsUsed: 1, seenNumbers, signal,
                since        : firstRequestAt, todayUtc
            })
            : {ascCount: firstCache.length, ascNextUrl: null, cursorsMet: true, descCount: 0, descNextUrl: null, descStarted: false, fetchedPages: 1, hadPause: false, partial: false, requestsUsed: 1, truncated: false};

        if (result) {
            yield* me.finalizeDualCursorLoad({allItems, budget, continued: Boolean(result.hadPause), firstRequestAt, loadId, name, owner, repo, requestsUsed: result.requestsUsed, result, signal, since: firstRequestAt, todayUtc})
        }
    }

    /**
     * @summary Fetches one cursor page or `since` refresh, saving partial progress before pausing on rate limit or error.
     * @param {Object}        data
     * @param {String}        [data.direction='asc']     Sort direction.
     * @param {Number|null}   [data.loadId=null]         Caller load identifier.
     * @param {String}        data.name                  Repository name.
     * @param {Function|null} [data.onPause=null]        Optional async hook invoked to save progress before pausing or stopping.
     * @param {String}        data.owner                 Repository owner.
     * @param {Number|null}   [data.page=null]           Optional 1-based page number.
     * @param {Number|null}   [data.perPage=null]        Optional page size override.
     * @param {Object}        data.progressState         Current load progress metadata for rate-limit and error notices.
     * @param {Number[]|null} [data.recoverStatuses=null] Non-2xx HTTP statuses returned to the caller instead of emitting an error.
     * @param {AbortSignal}   data.signal                Cancellation signal.
     * @param {String|null}   [data.since=null]          Optional `since` ISO timestamp.
     * @param {String}        [data.sort='created']      Sort field.
     * @param {String|null}   [data.url=null]            Direct cursor URL from `Link: rel="next"`.
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamRequest({direction='asc', loadId=null, name, onPause=null, owner, page=null, perPage=null, progressState, recoverStatuses=null, signal, since=null, sort='created', url=null}) {
        let me = this;

        while (true) {
            if (signal.aborted) {
                yield {loadId, repo: progressState.repo, type: 'aborted'};
                return null
            }

            let response;

            try {
                response = await me.fetchPage({direction, name, owner, page, perPage, signal, since, sort, url})
            } catch (error) {
                if (signal.aborted || error?.name === 'AbortError') {
                    yield {loadId, repo: progressState.repo, type: 'aborted'};
                    return null
                }

                let code = error?.code === 'crossOrigin' ? 'crossOrigin' : 'offline';

                if (code === 'crossOrigin') {
                    me.setActiveSnapshot(null)
                } else {
                    await onPause?.('error')
                }

                yield me.createErrorChunk({
                    ascCount    : progressState.ascCount || 0,
                    code,
                    coverageMode: progressState.coverageMode || null,
                    descCount   : progressState.descCount || 0,
                    loadId,
                    loadedCount : progressState.loadedCount || 0,
                    repo        : progressState.repo
                });
                return null
            }

            if (signal.aborted) {
                yield {loadId, repo: progressState.repo, type: 'aborted'};
                return null
            }

            if (response.ok) {
                me.#lastRateLimitAt = 0;
                return response
            }

            if (me.isRateLimitResponse(response)) {
                let now     = Date.now(),
                    resetAt = me.resolveResetAt(response.headers, now);

                me.#lastRateLimitAt = now;

                await onPause?.('rateLimited');

                if (signal.aborted) {
                    yield {loadId, repo: progressState.repo, type: 'aborted'};
                    return null
                }

                yield {loadId, progress: {...progressState, loadId, phase: 'rateLimited', resetAt}, repo: progressState.repo, type: 'progress'};

                try {
                    await me.waitUntil(resetAt, signal)
                } catch {
                    yield {loadId, repo: progressState.repo, type: 'aborted'};
                    return null
                }

                if (signal.aborted) {
                    yield {loadId, repo: progressState.repo, type: 'aborted'};
                    return null
                }

                yield {loadId, progress: {...progressState, loadId, phase: 'resuming', resetAt: null}, repo: progressState.repo, type: 'progress'};
                continue
            }

            if (Array.isArray(recoverStatuses) && recoverStatuses.includes(response.status)) {
                return {...response, recoverable: true}
            }

            await onPause?.('error');

            let code = response.status === 404 ? 'notFound'
                : response.status === 401 ? 'unauthorized'
                : response.status === 403 ? 'forbidden'
                : 'httpError';

            yield me.createErrorChunk({
                ascCount    : progressState.ascCount || 0,
                code,
                coverageMode: progressState.coverageMode || null,
                descCount   : progressState.descCount || 0,
                loadId,
                loadedCount : progressState.loadedCount || 0,
                repo        : progressState.repo,
                status      : response.status
            });
            return null
        }
    }

    /**
     * @summary Serializes connection state for inspection without ever exposing the in-memory token.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            apiBase                : me.apiBase,
            cacheName              : me.cacheName,
            hasToken               : me.hasToken(),
            maxAuthenticatedPages  : me.maxAuthenticatedPages,
            maxUnauthenticatedPages: me.maxUnauthenticatedPages,
            perPage                : me.perPage
        }
    }

    /**
     * @summary Waits until `timestampMs`, rejecting immediately when `signal` aborts.
     * @param {Number}      timestampMs Target epoch timestamp in milliseconds.
     * @param {AbortSignal} signal      Cancellation signal.
     * @returns {Promise<void>}
     * @protected
     */
    waitUntil(timestampMs, signal) {
        let delay = Math.max(0, timestampMs - Date.now());

        if (signal?.aborted) {
            return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
        }

        if (delay === 0) {
            return Promise.resolve()
        }

        return new Promise((resolve, reject) => {
            let onAbort = () => {
                    clearTimeout(timer);
                    reject(new DOMException('The operation was aborted.', 'AbortError'))
                },
                timer   = setTimeout(() => {
                    signal?.removeEventListener('abort', onAbort);
                    resolve()
                }, delay);

            signal?.addEventListener('abort', onAbort, {once: true})
        })
    }

    /**
     * @summary Persists a compact repository snapshot in Cache Storage, serializing writes per repository key.
     * @param {String} repo    Repository slug.
     * @param {Object} payload Compact cache payload without titles, bodies or tokens.
     * @returns {Promise<void>}
     * @protected
     */
    async writeCache(repo, payload) {
        let me      = this,
            storage = me.getCacheStorage();

        if (!storage) {
            return
        }

        let key   = me.getCacheKey(repo),
            prev  = me.#pendingWrites.get(key) || Promise.resolve(),
            write = prev.then(async () => {
                try {
                    let cache    = await storage.open(me.cacheName),
                        response = new Response(JSON.stringify(payload), {
                            headers: {'content-type': 'application/json'}
                        });

                    await cache.put(key, response)
                } catch {
                    // Quota or private-browsing storage restrictions stay non-fatal.
                }
            });

        me.#pendingWrites.set(key, write);

        try {
            await write
        } finally {
            if (me.#pendingWrites.get(key) === write) {
                me.#pendingWrites.delete(key)
            }
        }
    }
}

export default Neo.setupClass(GitHubConnection);
