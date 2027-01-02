import Fetch from '../../../../src/data/connection/Fetch.mjs';

const
    cacheOrigin = 'https://living-tree.cache/v1/repos/',
    lastPageRe  = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/i,
    nextUrlRe   = /<([^>]+)>;\s*rel="next"/i,
    repoNameRe  = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/,
    rateLimitRe = /rate limit/i;

/**
 * @summary Data Worker connection that loads GitHub repository issues chronologically with Cache Storage, sampling and rate-limit resume.
 *
 * Fetches GitHub REST `/repos/{owner}/{name}/issues` pages from oldest to newest (`sort=created&direction=asc`),
 * learns total pages from the `Link` header after page 1, samples evenly-spaced whole pages above the request budget,
 * persists compact slim records (without titles or bodies) in Cache Storage, serves same-UTC-day revisits with zero
 * network requests, uses a single incremental `since=` request on later days, pauses and automatically resumes on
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
         * Issues requested per GitHub REST API page (maximum allowed by GitHub is 100).
         * @member {Number} perPage=100
         */
        perPage: 100
    }

    /**
     * Active abort controller for cancelling in-flight fetches and rate-limit waits.
     * @member {AbortController|null} #abortController=null
     * @private
     */
    #abortController = null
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

        return {
            a: raw.user?.login || 'ghost',
            c: closed,
            d: created,
            k: isPull ? 'p' : 'i',
            n: Number(raw.number),
            s: state,
            u: updated
        }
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
     * @summary Extracts the final page index from a GitHub `Link` response header.
     * @param {String|null} header Value of the `Link` header.
     * @returns {Number}
     * @static
     */
    static parseLastPage(header) {
        let match = typeof header === 'string' ? header.match(lastPageRe) : null;

        return match ? Math.max(1, parseInt(match[1], 10)) : 1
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
     * @summary Builds the chronological list of whole pages to fetch, evenly sampled across the full range above budget.
     * @param {Object} data
     * @param {Number} data.budget     Maximum whole pages allowed in one load.
     * @param {Number} data.lastPage   Total pages reported by GitHub's `Link` header.
     * @param {Number} [data.perPage=100] Entries per page.
     * @returns {{estimatedTotal: Number, pages: Number[], sampled: Boolean, sampleStep: Number}}
     * @static
     */
    static planPages({budget, lastPage, perPage=100}) {
        let total = Math.max(1, Math.floor(lastPage)),
            limit = Math.max(1, Math.floor(budget)),
            pages = [],
            i;

        if (total <= limit) {
            for (i = 1; i <= total; i++) {
                pages.push(i)
            }

            return {
                estimatedTotal: total * perPage,
                pages,
                sampled       : false,
                sampleStep    : 1
            }
        }

        if (limit === 1) {
            pages.push(1)
        } else {
            let seen = new Set();

            for (i = 0; i < limit; i++) {
                let page = 1 + Math.round(i * (total - 1) / (limit - 1));

                if (!seen.has(page)) {
                    seen.add(page);
                    pages.push(page)
                }
            }
        }

        return {
            estimatedTotal: total * perPage,
            pages,
            sampled       : true,
            sampleStep    : Math.max(1, Math.round(total / pages.length))
        }
    }

    /**
     * @summary Computes verified history coverage (`full`, `sampled`, or `partial`) from actually retained slim items.
     * @param {Object}   data
     * @param {Number}   data.estimatedPages          Estimated total pages in the repository.
     * @param {Number}   data.estimatedTotal          Estimated total issues and pull requests.
     * @param {Number}   [data.firstCreatedMs=NaN]    Epoch ms of the earliest issue creation date.
     * @param {Object[]} data.items                   Chronologically sorted retained slim items.
     * @param {Number}   [data.latestCreatedMs=NaN]   Epoch ms of the newest known creation date.
     * @param {Number}   [data.latestNumber=0]        Newest known issue number from a descending probe.
     * @param {Number}   data.pagesWithNewItems       Count of distinct pages that contributed new items.
     * @param {Number}   [data.perPage=100]           Entries requested per page.
     * @param {Boolean}  data.plannedSampled          True when strided timeline sampling was planned.
     * @param {Boolean}  data.reachedEnd              True when the planned final page or cursor chain completed.
     * @param {Boolean}  data.truncatedByBudgetOrApi  True when loading stopped early on budget, 422, or duplicates.
     * @returns {{coverageEnd: String, coverageMode: String, coverageStart: String, estimatedTotal: Number, partial: Boolean, sampled: Boolean, sampleStep: Number}}
     * @static
     */
    static resolveCoverage({
        estimatedPages,
        estimatedTotal,
        firstCreatedMs=NaN,
        items,
        latestCreatedMs=NaN,
        latestNumber=0,
        pagesWithNewItems,
        perPage=100,
        plannedSampled,
        reachedEnd,
        truncatedByBudgetOrApi
    }) {
        let retainedCount = items.length,
            coverageStart = items[0]?.d || '',
            coverageEnd   = items.at(-1)?.d || '',
            rawStep       = Math.max(1, Math.round(estimatedPages / Math.max(1, pagesWithNewItems)));

        if (!plannedSampled && reachedEnd && !truncatedByBudgetOrApi) {
            return {
                coverageEnd,
                coverageMode  : 'full',
                coverageStart,
                estimatedTotal: retainedCount,
                partial       : false,
                sampled       : false,
                sampleStep    : 1
            }
        }

        if (plannedSampled && reachedEnd && !truncatedByBudgetOrApi && pagesWithNewItems >= 2) {
            let coversTimeline = true;

            if (Number.isFinite(firstCreatedMs) && Number.isFinite(latestCreatedMs) && latestCreatedMs > firstCreatedMs) {
                let retainedLastMs = Date.parse(coverageEnd),
                    spanRatio      = Number.isFinite(retainedLastMs)
                        ? (retainedLastMs - firstCreatedMs) / (latestCreatedMs - firstCreatedMs)
                        : 0,
                    lastRetainedId = items.at(-1)?.n || 0,
                    nearLatestId   = latestNumber > 0 && lastRetainedId >= latestNumber - perPage * Math.max(2, rawStep);

                coversTimeline = spanRatio >= 0.75 || nearLatestId
            }

            if (coversTimeline) {
                return {
                    coverageEnd,
                    coverageMode  : 'sampled',
                    coverageStart,
                    estimatedTotal: Math.max(estimatedTotal, retainedCount),
                    partial       : false,
                    sampled       : true,
                    sampleStep    : rawStep
                }
            }
        }

        return {
            coverageEnd,
            coverageMode  : 'partial',
            coverageStart,
            estimatedTotal: Math.max(estimatedTotal, latestNumber, retainedCount),
            partial       : true,
            sampled       : false,
            sampleStep    : 1
        }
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
     * @summary Aborts any in-flight HTTP fetch or active rate-limit countdown wait.
     * @returns {{aborted: Boolean}}
     */
    abort() {
        let me = this;

        if (me.#abortController) {
            me.#abortController.abort();
            me.#abortController = null;
            return {aborted: true}
        }

        return {aborted: false}
    }

    /**
     * @summary Composes a GitHub REST issues endpoint URL for a page, size probe, or incremental `since` query.
     * @param {Object}      data
     * @param {String}      [data.direction='asc'] Sort direction (`'asc'` or `'desc'`).
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {Number|null} [data.page=null]       1-based page number.
     * @param {Number|null} [data.perPage=null]    Page size override (defaults to `this.perPage`).
     * @param {String|null} [data.since=null]      ISO-8601 timestamp for incremental or windowed queries.
     * @param {String}      [data.sort='created']  Sort field (`'created'` or `'updated'`).
     * @returns {String}
     * @protected
     */
    buildIssueUrl({direction='asc', name, owner, page=null, perPage=null, since=null, sort='created'}) {
        let me    = this,
            base  = `${me.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`,
            query = {
                direction,
                per_page: perPage ?? me.perPage,
                sort,
                state   : 'all'
            };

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
     * @summary Compacts a raw GitHub page payload, deduplicates against `seenNumbers`, and advances `lastUpdatedAt`.
     * @param {Object}      data
     * @param {String}      data.lastUpdatedAt Highest `updated_at` seen prior to this page.
     * @param {*}           data.rawData       Parsed JSON response body from GitHub REST.
     * @param {Set<Number>} data.seenNumbers   Deduplication set updated in place.
     * @returns {{cacheItems: Object[], lastUpdatedAt: String, rawCount: Number}}
     * @protected
     */
    collectPageItems({lastUpdatedAt, rawData, seenNumbers}) {
        let rawItems   = Array.isArray(rawData) ? rawData : [],
            compact    = rawItems.map(item => GitHubConnection.compactItem(item)),
            cacheItems = compact.map(item => GitHubConnection.toCacheItem(item)).filter(item => {
                if (seenNumbers.has(item.n)) {
                    return false
                }

                seenNumbers.add(item.n);
                return true
            });

        return {
            cacheItems,
            lastUpdatedAt: this.trackLastUpdated(lastUpdatedAt, compact),
            rawCount     : rawItems.length
        }
    }

    /**
     * @summary Builds a normalized progress payload for progressive page and status updates.
     * @param {Object} data Fields to merge into the progress defaults.
     * @returns {Object}
     * @protected
     */
    createProgress(data) {
        return {
            complete  : false,
            fromCache : false,
            phase     : 'loading',
            sampled   : false,
            sampleStep: 1,
            ...data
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
        this.abort();
        this.#token = null;
        super.destroy(...args)
    }

    /**
     * @summary Executes one GitHub REST page fetch, capturing rate-limit and pagination headers without logging credentials.
     * @param {Object}      data
     * @param {String}      [data.direction='asc'] Sort direction.
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {Number|null} [data.page=null]       1-based page number.
     * @param {Number|null} [data.perPage=null]    Optional page size override.
     * @param {AbortSignal} [data.signal]          Cancellation signal.
     * @param {String|null} [data.since=null]      ISO-8601 timestamp for incremental or windowed queries.
     * @param {String}      [data.sort='created']  Sort field.
     * @param {String|null} [data.url=null]        Direct cursor URL from a `Link: rel="next"` header.
     * @returns {Promise<Object>}
     * @protected
     */
    async fetchPage({direction='asc', name, owner, page=null, perPage=null, signal, since=null, sort='created', url=null}) {
        let me         = this,
            requestUrl = url || me.buildIssueUrl({direction, name, owner, page, perPage, since, sort}),
            headers    = new Headers(me.defaultHeaders ?? undefined),
            answer, data, remaining, reset, retryAfter;

        if (me.#token) {
            headers.set('Authorization', `Bearer ${me.#token}`)
        }

        answer     = await fetch(me.resolveUrl(requestUrl), {headers, method: 'GET', signal});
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
     * @summary Opens a cancellable chronological stream of issue pages for `params.repo`.
     * @param {Object} [params={}]
     * @param {String} [params.repo] Target repository as `owner/name`.
     * @returns {Promise<{pages: AsyncGenerator, repo: String}>}
     */
    async read(params={}) {
        let me         = this,
            repo       = typeof params.repo === 'string' ? params.repo.trim() : '',
            controller = new AbortController();

        me.abort();
        me.#abortController = controller;

        return {
            pages: me.streamRepo({repo, signal: controller.signal}),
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

        try {
            let cache    = await storage.open(me.cacheName),
                response = await cache.match(me.getCacheKey(repo));

            return response ? await response.json() : null
        } catch {
            return null
        }
    }

    /**
     * @summary Computes the epoch millisecond timestamp when a rate-limited request may resume.
     * @param {Object} headers Parsed response headers from {@link #fetchPage}.
     * @returns {Number}
     * @protected
     */
    resolveResetAt(headers) {
        if (Number.isFinite(headers?.reset) && headers.reset > 0) {
            return headers.reset * 1000
        }

        let waitSec = Number.isFinite(headers?.retryAfter) && headers.retryAfter > 0 ? headers.retryAfter : 60;

        return Date.now() + waitSec * 1000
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
     * @summary Continues a cursor-paginated load after page 1 is already published, probing size and striding by creation time when supported.
     * @param {Object}      data
     * @param {Object[]}    data.allItems      Accumulated slim items including page 1.
     * @param {Number}      data.budget        Total HTTP request budget for this load.
     * @param {Object[]}    data.firstCache    Page 1 slim items already published to the Store.
     * @param {String}      data.lastUpdatedAt Highest `updated_at` observed so far.
     * @param {String}      data.name          Repository name.
     * @param {String}      data.nextUrl       Cursor URL from page 1's `Link: rel="next"` header.
     * @param {String}      data.owner         Repository owner.
     * @param {String}      data.repo          Repository slug (`owner/name`).
     * @param {Set<Number>} data.seenNumbers   Deduplication set of retained issue numbers.
     * @param {AbortSignal} data.signal        Cancellation signal.
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamCursorPages({allItems, budget, firstCache, lastUpdatedAt, name, nextUrl, owner, repo, seenNumbers, signal}) {
        let me            = this,
            probeResponse = yield* me.streamRequest({
                direction    : 'desc',
                name,
                owner,
                perPage      : 1,
                progressState: me.createProgress({estimatedTotal: allItems.length, loadedCount: allItems.length, loadedPages: 1, repo, totalPages: 2}),
                signal,
                sort         : 'created'
            });

        if (!probeResponse) {
            return null
        }

        let latestIssue            = Array.isArray(probeResponse.data) ? probeResponse.data[0] : null,
            latestNumber           = Math.max(allItems.length, Number(latestIssue?.number || 0)),
            estimatedPages         = Math.max(2, Math.ceil(latestNumber / me.perPage)),
            firstCreatedMs         = Date.parse(firstCache[0]?.d || ''),
            latestCreatedMs        = Date.parse(String(latestIssue?.created_at || '').slice(0, 10)),
            requestsUsed           = 2,
            maxIssuePages          = Math.max(1, budget - 1),
            needsSampling          = estimatedPages > maxIssuePages,
            pagesWithNewItems      = firstCache.length > 0 ? 1 : 0,
            fetchedPages           = 1,
            plannedSampled         = needsSampling,
            reachedEnd             = false,
            truncatedByBudgetOrApi = false,
            fallbackToCursor       = !needsSampling;

        if (needsSampling && maxIssuePages >= 2) {
            let plan  = GitHubConnection.planPages({budget: maxIssuePages, lastPage: estimatedPages, perPage: me.perPage}),
                index = 1;

            for (; index < plan.pages.length; index++) {
                if (signal.aborted) {
                    yield {type: 'aborted'};
                    return null
                }

                let response = yield* me.streamRequest({
                    direction      : 'asc',
                    name,
                    owner,
                    page           : plan.pages[index],
                    progressState  : me.createProgress({estimatedTotal: latestNumber, loadedCount: allItems.length, loadedPages: fetchedPages, repo, totalPages: plan.pages.length}),
                    recoverStatuses: [400, 422],
                    signal,
                    sort           : 'created'
                });

                if (!response) {
                    return null
                }

                requestsUsed++;

                if (response.recoverable) {
                    index === 1 ? (fallbackToCursor = true) : (truncatedByBudgetOrApi = true);
                    break
                }

                let collected = me.collectPageItems({lastUpdatedAt, rawData: response.data, seenNumbers});

                lastUpdatedAt = collected.lastUpdatedAt;

                if (collected.rawCount === 0) {
                    index === 1 ? (fallbackToCursor = true) : (reachedEnd = true);
                    break
                }

                if (collected.cacheItems.length === 0) {
                    index === 1 ? (fallbackToCursor = true) : (truncatedByBudgetOrApi = true);
                    break
                }

                fetchedPages++;
                pagesWithNewItems++;
                allItems.push(...collected.cacheItems);

                yield {
                    fromCache: false,
                    items    : collected.cacheItems,
                    progress : me.createProgress({
                        complete      : index === plan.pages.length - 1,
                        estimatedTotal: latestNumber,
                        loadedCount   : allItems.length,
                        loadedPages   : fetchedPages,
                        repo,
                        totalPages    : plan.pages.length
                    }),
                    type: 'page'
                };

                if (index === plan.pages.length - 1) {
                    reachedEnd = true
                }
            }
        } else if (needsSampling) {
            truncatedByBudgetOrApi = true
        }

        if (fallbackToCursor) {
            let seenUrls      = new Set(),
                cursorUrl     = nextUrl,
                plannedCursor = Math.min(estimatedPages, Math.max(2, budget - 1));

            plannedSampled = false;

            while (cursorUrl && requestsUsed < budget) {
                if (signal.aborted) {
                    yield {type: 'aborted'};
                    return null
                }

                if (seenUrls.has(cursorUrl)) {
                    truncatedByBudgetOrApi = true;
                    break
                }

                seenUrls.add(cursorUrl);

                let response = yield* me.streamRequest({
                    name,
                    owner,
                    progressState  : me.createProgress({
                        estimatedTotal: needsSampling ? latestNumber : allItems.length,
                        loadedCount   : allItems.length,
                        loadedPages   : fetchedPages,
                        repo,
                        totalPages    : Math.max(plannedCursor, fetchedPages + 1)
                    }),
                    recoverStatuses: [400, 422],
                    signal,
                    url            : cursorUrl
                });

                if (!response) {
                    return null
                }

                requestsUsed++;

                if (response.recoverable) {
                    truncatedByBudgetOrApi = true;
                    break
                }

                let collected = me.collectPageItems({lastUpdatedAt, rawData: response.data, seenNumbers});

                lastUpdatedAt = collected.lastUpdatedAt;

                if (collected.rawCount === 0) {
                    cursorUrl = null;
                    break
                }

                if (collected.cacheItems.length === 0) {
                    truncatedByBudgetOrApi = true;
                    break
                }

                cursorUrl = GitHubConnection.parseNextUrl(response.headers.link);
                fetchedPages++;
                pagesWithNewItems++;
                allItems.push(...collected.cacheItems);

                yield {
                    fromCache: false,
                    items    : collected.cacheItems,
                    progress : me.createProgress({
                        complete      : !cursorUrl || requestsUsed >= budget,
                        estimatedTotal: needsSampling ? latestNumber : allItems.length,
                        loadedCount   : allItems.length,
                        loadedPages   : fetchedPages,
                        repo,
                        totalPages    : cursorUrl ? Math.max(plannedCursor, fetchedPages + 1) : fetchedPages
                    }),
                    type: 'page'
                }
            }

            reachedEnd             = !cursorUrl && !truncatedByBudgetOrApi;
            truncatedByBudgetOrApi = !reachedEnd
        }

        return {
            estimatedPages,
            estimatedTotal: needsSampling ? latestNumber : allItems.length,
            fetchedPages,
            firstCreatedMs,
            lastUpdatedAt,
            latestCreatedMs,
            latestNumber,
            pagesWithNewItems,
            plannedSampled,
            reachedEnd,
            totalPages    : fetchedPages,
            truncatedByBudgetOrApi
        }
    }

    /**
     * @summary Incrementally refreshes a cached snapshot via `since=`, following `rel="next"` within budget before committing freshness.
     * @param {Object}      data
     * @param {Number}      data.budget   Maximum HTTP requests allowed in this load.
     * @param {Object}      data.cached   Previously cached repository snapshot.
     * @param {String}      data.name     Repository name.
     * @param {String}      data.owner    Repository owner.
     * @param {String}      data.repo     Repository slug (`owner/name`).
     * @param {AbortSignal} data.signal   Cancellation signal.
     * @param {String}      data.todayUtc Current UTC calendar day (`YYYY-MM-DD`).
     * @returns {AsyncGenerator<Object>}
     * @protected
     */
    async *streamIncrementalRefresh({budget, cached, name, owner, repo, signal, todayUtc}) {
        let me           = this,
            sinceCursor  = cached.lastUpdatedAt || `${cached.fetchedDay}T00:00:00Z`,
            pendingUrl   = cached.refreshIncomplete && cached.pendingRefreshUrl ? cached.pendingRefreshUrl : null,
            highWater    = cached.refreshIncomplete && cached.pendingUpdatedAt ? cached.pendingUpdatedAt : (cached.lastUpdatedAt || ''),
            pagesLimit   = Math.max(1, Math.floor(budget)),
            seenUrls     = new Set(),
            updates      = [],
            progressBase = me.createProgress({estimatedTotal: cached.estimatedTotal || cached.items.length, loadedCount: 0, loadedPages: 0, repo, totalPages: 1}),
            response;

        if (pendingUrl) {
            seenUrls.add(pendingUrl);
            response = yield* me.streamRequest({name, owner, progressState: progressBase, recoverStatuses: [400, 410, 422], signal, url: pendingUrl});

            if (!response) {
                return
            }

            if (response.recoverable) {
                seenUrls.clear();
                highWater = cached.lastUpdatedAt || '';
                response  = yield* me.streamRequest({name, owner, progressState: progressBase, signal, since: sinceCursor});

                if (!response) {
                    return
                }
            }
        } else {
            response = yield* me.streamRequest({name, owner, progressState: progressBase, signal, since: sinceCursor});

            if (!response) {
                return
            }
        }

        let pagesUsed = 1,
            rawItems  = Array.isArray(response.data) ? response.data : [],
            compact   = rawItems.map(item => GitHubConnection.compactItem(item)),
            nextUrl   = rawItems.length > 0 ? GitHubConnection.parseNextUrl(response.headers.link) : null;

        highWater = me.trackLastUpdated(highWater, compact);
        updates.push(...compact);

        if (nextUrl && seenUrls.has(nextUrl)) {
            nextUrl = null
        }

        while (nextUrl && pagesUsed < pagesLimit) {
            if (signal.aborted) {
                yield {type: 'aborted'};
                return
            }

            seenUrls.add(nextUrl);
            response = yield* me.streamRequest({
                name,
                owner,
                progressState: {...progressBase, loadedPages: pagesUsed, totalPages: pagesUsed + 1},
                signal,
                url          : nextUrl
            });

            if (!response) {
                return
            }

            pagesUsed++;
            rawItems  = Array.isArray(response.data) ? response.data : [];
            compact   = rawItems.map(item => GitHubConnection.compactItem(item));
            highWater = me.trackLastUpdated(highWater, compact);
            updates.push(...compact);

            let candidate = rawItems.length > 0 ? GitHubConnection.parseNextUrl(response.headers.link) : null;

            nextUrl = candidate && !seenUrls.has(candidate) ? candidate : null
        }

        let incomplete    = Boolean(nextUrl),
            merged        = GitHubConnection.mergeSlimItems(cached.items, updates.map(item => GitHubConnection.toCacheItem(item))),
            coverageMode  = cached.coverageMode || (cached.partial ? 'partial' : cached.sampled ? 'sampled' : 'full'),
            sampled       = coverageMode === 'sampled',
            partial       = coverageMode === 'partial',
            sampleStep    = sampled ? (cached.sampleStep || 1) : 1,
            estimated     = (sampled || partial) ? Math.max(cached.estimatedTotal || merged.length, merged.length) : merged.length,
            coverageStart = merged[0]?.d || '',
            coverageEnd   = merged.at(-1)?.d || '',
            totalPages    = cached.totalPages || 1,
            summary       = {
                coverageEnd,
                coverageMode,
                coverageStart,
                estimatedTotal   : estimated,
                fromCache        : false,
                incompleteRefresh: incomplete,
                incremental      : true,
                loadedCount      : merged.length,
                partial,
                repo,
                sampled,
                sampleStep,
                totalPages
            };

        await me.writeCache(repo, {
            complete         : true,
            coverageEnd,
            coverageMode,
            coverageStart,
            estimatedTotal   : estimated,
            fetchedDay       : incomplete ? cached.fetchedDay : todayUtc,
            fetchedPages     : cached.fetchedPages || totalPages,
            items            : merged,
            lastUpdatedAt    : incomplete ? (cached.lastUpdatedAt || '') : (highWater || cached.lastUpdatedAt || new Date().toISOString()),
            partial,
            pendingRefreshUrl: incomplete ? nextUrl : null,
            pendingUpdatedAt : incomplete ? highWater : null,
            refreshIncomplete: incomplete,
            repo,
            sampled,
            sampleStep,
            totalPages,
            version          : 1
        });

        if (merged.length > 0) {
            yield {
                fromCache: false,
                items    : merged,
                progress : me.createProgress({...summary, complete: true, loadedPages: totalPages}),
                type     : 'page'
            }
        }

        yield {metadata: {...summary, complete: !incomplete, empty: merged.length === 0}, type: 'done'}
    }

    /**
     * @summary Fetches remaining pages in a planned `rel="last"` range after page 1 is already published.
     * @param {Object}      data
     * @param {Object[]}    data.allItems      Accumulated slim items including page 1.
     * @param {Object[]}    data.firstCache    Page 1 slim items already published.
     * @param {Number}      data.lastPage      Final page reported by `Link: rel="last"`.
     * @param {String}      data.lastUpdatedAt Highest `updated_at` observed so far.
     * @param {String}      data.name          Repository name.
     * @param {String|null} data.nextUrl       Optional `Link: rel="next"` URL from page 1.
     * @param {String}      data.owner         Repository owner.
     * @param {Object}      data.plan          Page plan produced by {@link #planPages}.
     * @param {String}      data.repo          Repository slug (`owner/name`).
     * @param {Set<Number>} data.seenNumbers   Deduplication set of retained issue numbers.
     * @param {AbortSignal} data.signal        Cancellation signal.
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamPlannedPages({allItems, firstCache, lastPage, lastUpdatedAt, name, nextUrl, owner, plan, repo, seenNumbers, signal}) {
        let me                     = this,
            totalPages             = plan.pages.length,
            fetchedPages           = 1,
            pagesWithNewItems      = firstCache.length > 0 ? 1 : 0,
            reachedEnd             = totalPages === 1,
            truncatedByBudgetOrApi = false,
            index                  = 1;

        for (; index < totalPages; index++) {
            if (signal.aborted) {
                yield {type: 'aborted'};
                return null
            }

            let pageNum  = plan.pages[index],
                useNext  = !plan.sampled && nextUrl && pageNum === index + 1,
                response = yield* me.streamRequest({
                    name,
                    owner,
                    page         : useNext ? null : pageNum,
                    progressState: me.createProgress({
                        estimatedTotal: plan.sampled ? plan.estimatedTotal : allItems.length,
                        loadedCount   : allItems.length,
                        loadedPages   : fetchedPages,
                        repo,
                        totalPages
                    }),
                    recoverStatuses: plan.sampled ? [400, 422] : null,
                    signal,
                    url            : useNext ? nextUrl : null
                });

            if (!response) {
                return null
            }

            if (response.recoverable) {
                truncatedByBudgetOrApi = true;
                reachedEnd             = false;
                break
            }

            nextUrl = GitHubConnection.parseNextUrl(response.headers.link);

            let collected = me.collectPageItems({lastUpdatedAt, rawData: response.data, seenNumbers});

            lastUpdatedAt = collected.lastUpdatedAt;

            if (collected.rawCount === 0) {
                reachedEnd = true;
                break
            }

            if (collected.cacheItems.length === 0 && plan.sampled) {
                truncatedByBudgetOrApi = true;
                reachedEnd             = false;
                break
            }

            fetchedPages++;

            if (collected.cacheItems.length > 0) {
                pagesWithNewItems++;
                allItems.push(...collected.cacheItems);

                yield {
                    fromCache: false,
                    items    : collected.cacheItems,
                    progress : me.createProgress({
                        complete      : index === totalPages - 1,
                        estimatedTotal: plan.sampled ? plan.estimatedTotal : allItems.length,
                        loadedCount   : allItems.length,
                        loadedPages   : fetchedPages,
                        repo,
                        totalPages
                    }),
                    type: 'page'
                }
            }

            if (index === totalPages - 1) {
                reachedEnd = true
            }
        }

        return {
            estimatedPages : lastPage,
            estimatedTotal : plan.sampled ? plan.estimatedTotal : allItems.length,
            fetchedPages,
            firstCreatedMs : Date.parse(firstCache[0]?.d || ''),
            lastUpdatedAt,
            latestCreatedMs: NaN,
            latestNumber   : 0,
            pagesWithNewItems,
            plannedSampled : plan.sampled,
            reachedEnd,
            totalPages     : fetchedPages,
            truncatedByBudgetOrApi
        }
    }

    /**
     * @summary Streams cached, incrementally refreshed, or chronologically paged GitHub issues for one repository.
     * @param {Object}      data
     * @param {String}      data.repo   Target `owner/name`.
     * @param {AbortSignal} data.signal Cancellation signal.
     * @returns {AsyncGenerator<Object>}
     * @protected
     */
    async *streamRepo({repo, signal}) {
        let me = this;

        if (!repoNameRe.test(repo)) {
            yield {error: {code: 'invalidRepo', repo}, type: 'error'};
            return
        }

        let [owner, name] = repo.split('/'),
            todayUtc      = me.currentUtcDay(),
            budget        = me.getBudget(),
            cached        = await me.readCache(repo),
            canExpand     = Boolean((cached?.sampled || cached?.partial) && me.hasToken() && (cached.fetchedPages || 0) < budget);

        if (signal.aborted) {
            yield {type: 'aborted'};
            return
        }

        if (cached?.complete && Array.isArray(cached.items) && !canExpand) {
            if (cached.fetchedDay === todayUtc && !cached.refreshIncomplete) {
                let count        = cached.items.length,
                    coverageMode = cached.coverageMode || (cached.partial ? 'partial' : cached.sampled ? 'sampled' : 'full'),
                    sampled      = coverageMode === 'sampled',
                    totalPages   = cached.totalPages || 1,
                    summary      = {
                        complete         : true,
                        coverageEnd      : cached.coverageEnd || cached.items.at(-1)?.d || '',
                        coverageMode,
                        coverageStart    : cached.coverageStart || cached.items[0]?.d || '',
                        estimatedTotal   : cached.estimatedTotal || count,
                        fromCache        : true,
                        incompleteRefresh: false,
                        loadedCount      : count,
                        partial          : coverageMode === 'partial',
                        repo,
                        sampled,
                        sampleStep       : sampled ? (cached.sampleStep || 1) : 1,
                        totalPages
                    };

                if (count > 0) {
                    yield {
                        fromCache: true,
                        items    : cached.items,
                        progress : {...summary, loadedPages: totalPages, phase: 'cached'},
                        type     : 'page'
                    }
                }

                yield {metadata: {...summary, empty: count === 0}, type: 'done'};
                return
            }

            yield* me.streamIncrementalRefresh({budget, cached, name, owner, repo, signal, todayUtc});
            return
        }

        // Fresh chronological fetch: page 1 first, oldest to newest, published immediately before any probe or next page.
        let firstResponse = yield* me.streamRequest({
            name,
            owner,
            page         : 1,
            progressState: me.createProgress({estimatedTotal: 0, loadedCount: 0, loadedPages: 0, repo, totalPages: 1}),
            signal
        });

        if (!firstResponse) {
            return
        }

        let linkHeader        = firstResponse.headers.link,
            hasLastLink       = typeof linkHeader === 'string' && lastPageRe.test(linkHeader),
            nextUrl           = GitHubConnection.parseNextUrl(linkHeader),
            lastPage          = GitHubConnection.parseLastPage(linkHeader),
            seenNumbers       = new Set(),
            firstCollected    = me.collectPageItems({lastUpdatedAt: '', rawData: firstResponse.data, seenNumbers}),
            firstCache        = firstCollected.cacheItems,
            allItems          = [...firstCache],
            lastUpdatedAt     = firstCollected.lastUpdatedAt,
            initialPlan       = (hasLastLink || !nextUrl) ? GitHubConnection.planPages({budget, lastPage, perPage: me.perPage}) : null,
            initialTotalPages = initialPlan ? initialPlan.pages.length : 2;

        if (allItems.length === 0 && !nextUrl && lastPage === 1) {
            yield {error: {code: 'empty', repo}, type: 'error'};
            return
        }

        if (firstCache.length > 0) {
            yield {
                fromCache: false,
                items    : firstCache,
                progress : me.createProgress({
                    complete      : initialPlan ? initialTotalPages === 1 : false,
                    estimatedTotal: initialPlan?.sampled ? initialPlan.estimatedTotal : allItems.length,
                    loadedCount   : allItems.length,
                    loadedPages   : 1,
                    repo,
                    totalPages    : initialTotalPages
                }),
                type: 'page'
            }
        }

        let result = initialPlan
            ? yield* me.streamPlannedPages({allItems, firstCache, lastPage, lastUpdatedAt, name, nextUrl, owner, plan: initialPlan, repo, seenNumbers, signal})
            : yield* me.streamCursorPages({allItems, budget, firstCache, lastUpdatedAt, name, nextUrl, owner, repo, seenNumbers, signal});

        if (!result) {
            return
        }

        let finalItems = GitHubConnection.mergeSlimItems([], allItems),
            coverage   = GitHubConnection.resolveCoverage({
                estimatedPages        : result.estimatedPages,
                estimatedTotal        : result.estimatedTotal,
                firstCreatedMs        : result.firstCreatedMs,
                items                 : finalItems,
                latestCreatedMs       : result.latestCreatedMs,
                latestNumber          : result.latestNumber,
                pagesWithNewItems     : result.pagesWithNewItems,
                perPage               : me.perPage,
                plannedSampled        : result.plannedSampled,
                reachedEnd            : result.reachedEnd,
                truncatedByBudgetOrApi: result.truncatedByBudgetOrApi
            });

        await me.writeCache(repo, {
            complete         : true,
            coverageEnd      : coverage.coverageEnd,
            coverageMode     : coverage.coverageMode,
            coverageStart    : coverage.coverageStart,
            estimatedTotal   : coverage.estimatedTotal,
            fetchedDay       : todayUtc,
            fetchedPages     : result.fetchedPages,
            items            : finalItems,
            lastUpdatedAt    : result.lastUpdatedAt || new Date().toISOString(),
            partial          : coverage.partial,
            pendingRefreshUrl: null,
            pendingUpdatedAt : null,
            refreshIncomplete: false,
            repo,
            sampled          : coverage.sampled,
            sampleStep       : coverage.sampleStep,
            totalPages       : result.totalPages,
            version          : 1
        });

        yield {
            metadata: {
                complete         : true,
                coverageEnd      : coverage.coverageEnd,
                coverageMode     : coverage.coverageMode,
                coverageStart    : coverage.coverageStart,
                empty            : finalItems.length === 0,
                estimatedTotal   : coverage.estimatedTotal,
                fromCache        : false,
                incompleteRefresh: false,
                loadedCount      : finalItems.length,
                partial          : coverage.partial,
                repo,
                sampled          : coverage.sampled,
                sampleStep       : coverage.sampleStep,
                totalPages       : result.totalPages
            },
            type: 'done'
        }
    }

    /**
     * @summary Fetches one page, cursor URL, size probe or `since` refresh, pausing on rate limit until `X-RateLimit-Reset` passes.
     * @param {Object}        data
     * @param {String}        [data.direction='asc']     Sort direction.
     * @param {String}        data.name                  Repository name.
     * @param {String}        data.owner                 Repository owner.
     * @param {Number|null}   [data.page=null]           1-based page number.
     * @param {Number|null}   [data.perPage=null]        Optional page size override.
     * @param {Object}        data.progressState         Current load progress metadata for rate-limit notices.
     * @param {Number[]|null} [data.recoverStatuses=null] Non-2xx HTTP statuses returned to the caller instead of emitting an error.
     * @param {AbortSignal}   data.signal                Cancellation signal.
     * @param {String|null}   [data.since=null]          Optional `since` ISO timestamp.
     * @param {String}        [data.sort='created']      Sort field.
     * @param {String|null}   [data.url=null]            Direct cursor URL from `Link: rel="next"`.
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamRequest({direction='asc', name, owner, page=null, perPage=null, progressState, recoverStatuses=null, signal, since=null, sort='created', url=null}) {
        let me = this;

        while (true) {
            if (signal.aborted) {
                yield {type: 'aborted'};
                return null
            }

            let response;

            try {
                response = await me.fetchPage({direction, name, owner, page, perPage, signal, since, sort, url})
            } catch (error) {
                if (signal.aborted || error?.name === 'AbortError') {
                    yield {type: 'aborted'};
                    return null
                }

                yield {error: {code: 'offline', repo: progressState.repo}, type: 'error'};
                return null
            }

            if (response.ok) {
                return response
            }

            if (me.isRateLimitResponse(response)) {
                let resetAt = me.resolveResetAt(response.headers);

                yield {
                    progress: {
                        ...progressState,
                        phase  : 'rateLimited',
                        resetAt
                    },
                    type: 'progress'
                };

                try {
                    await me.waitUntil(resetAt, signal)
                } catch {
                    yield {type: 'aborted'};
                    return null
                }

                yield {
                    progress: {
                        ...progressState,
                        phase  : 'resuming',
                        resetAt: null
                    },
                    type: 'progress'
                };

                continue
            }

            if (Array.isArray(recoverStatuses) && recoverStatuses.includes(response.status)) {
                return {
                    ...response,
                    recoverable: true
                }
            }

            let code = response.status === 404 ? 'notFound'
                : response.status === 401 ? 'unauthorized'
                : response.status === 403 ? 'forbidden'
                : 'httpError';

            yield {
                error: {code, repo: progressState.repo, status: response.status},
                type : 'error'
            };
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
     * @summary Returns the latest ISO timestamp across a baseline timestamp and incoming compact items.
     * @param {String}   baseline Previous maximum ISO timestamp.
     * @param {Object[]} items    Compact items carrying optional `u` timestamps.
     * @returns {String}
     * @protected
     */
    trackLastUpdated(baseline, items) {
        let latest = baseline || '';

        for (let item of items) {
            if (item.u && item.u > latest) {
                latest = item.u
            }
        }

        return latest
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
     * @summary Persists a compact repository snapshot in Cache Storage.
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

        try {
            let cache    = await storage.open(me.cacheName),
                response = new Response(JSON.stringify(payload), {
                    headers: {'content-type': 'application/json'}
                });

            await cache.put(me.getCacheKey(repo), response)
        } catch {
            // Quota or private-browsing storage restrictions stay non-fatal.
        }
    }
}

export default Neo.setupClass(GitHubConnection);
