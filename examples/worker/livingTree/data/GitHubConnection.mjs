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
            sampleStep    : Math.max(2, Math.round(total / pages.length))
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
            canExpand     = Boolean(cached?.sampled && me.hasToken() && (cached.fetchedPages || 0) < budget);

        if (signal.aborted) {
            yield {type: 'aborted'};
            return
        }

        if (cached?.complete && Array.isArray(cached.items) && !canExpand) {
            if (cached.fetchedDay === todayUtc) {
                let count = cached.items.length;

                if (count > 0) {
                    yield {
                        fromCache: true,
                        items    : cached.items,
                        progress : {
                            complete      : true,
                            estimatedTotal: cached.estimatedTotal || count,
                            fromCache     : true,
                            loadedCount   : count,
                            loadedPages   : cached.totalPages || 1,
                            phase         : 'cached',
                            repo,
                            sampled       : Boolean(cached.sampled),
                            sampleStep    : cached.sampleStep || 1,
                            totalPages    : cached.totalPages || 1
                        },
                        type: 'page'
                    }
                }

                yield {
                    metadata: {
                        complete      : true,
                        empty         : count === 0,
                        estimatedTotal: cached.estimatedTotal || count,
                        fromCache     : true,
                        loadedCount   : count,
                        repo,
                        sampled       : Boolean(cached.sampled),
                        sampleStep    : cached.sampleStep || 1,
                        totalPages    : cached.totalPages || 1
                    },
                    type: 'done'
                };
                return
            }

            // Later UTC day: issue a single incremental request with `since=` and merge changes.
            let sinceResult = yield* me.streamRequest({
                name,
                owner,
                progressState: {
                    estimatedTotal: cached.estimatedTotal || cached.items.length,
                    loadedCount   : cached.items.length,
                    loadedPages   : cached.totalPages || 1,
                    repo,
                    sampled       : Boolean(cached.sampled),
                    sampleStep    : cached.sampleStep || 1,
                    totalPages    : cached.totalPages || 1
                },
                signal,
                since: cached.lastUpdatedAt || `${cached.fetchedDay}T00:00:00Z`
            });

            if (!sinceResult) {
                return
            }

            let rawUpdates    = Array.isArray(sinceResult.data) ? sinceResult.data : [],
                slimUpdates   = rawUpdates.map(item => GitHubConnection.compactItem(item)),
                lastUpdatedAt = me.trackLastUpdated(cached.lastUpdatedAt, slimUpdates),
                merged        = GitHubConnection.mergeSlimItems(
                    cached.items,
                    slimUpdates.map(item => GitHubConnection.toCacheItem(item))
                ),
                estimated     = cached.sampled ? Math.max(cached.estimatedTotal || merged.length, merged.length) : merged.length;

            await me.writeCache(repo, {
                complete      : true,
                estimatedTotal: estimated,
                fetchedDay    : todayUtc,
                fetchedPages  : cached.fetchedPages || cached.totalPages || 1,
                items         : merged,
                lastUpdatedAt,
                repo,
                sampled       : Boolean(cached.sampled),
                sampleStep    : cached.sampleStep || 1,
                totalPages    : cached.totalPages || 1,
                version       : 1
            });

            if (merged.length > 0) {
                yield {
                    fromCache: false,
                    items    : merged,
                    progress : {
                        complete      : true,
                        estimatedTotal: estimated,
                        fromCache     : false,
                        incremental   : true,
                        loadedCount   : merged.length,
                        loadedPages   : cached.totalPages || 1,
                        phase         : 'loading',
                        repo,
                        sampled       : Boolean(cached.sampled),
                        sampleStep    : cached.sampleStep || 1,
                        totalPages    : cached.totalPages || 1
                    },
                    type: 'page'
                }
            }

            yield {
                metadata: {
                    complete      : true,
                    empty         : merged.length === 0,
                    estimatedTotal: estimated,
                    fromCache     : false,
                    incremental   : true,
                    loadedCount   : merged.length,
                    repo,
                    sampled       : Boolean(cached.sampled),
                    sampleStep    : cached.sampleStep || 1,
                    totalPages    : cached.totalPages || 1
                },
                type: 'done'
            };
            return
        }

        // Fresh chronological fetch: page 1 first, oldest to newest, then evenly-spaced pages up to budget.
        let firstResponse = yield* me.streamRequest({
            name,
            owner,
            page         : 1,
            progressState: {estimatedTotal: 0, loadedCount: 0, loadedPages: 0, repo, sampled: false, sampleStep: 1, totalPages: 1},
            signal
        });

        if (!firstResponse) {
            return
        }

        let linkHeader    = firstResponse.headers.link,
            hasLastLink   = typeof linkHeader === 'string' && lastPageRe.test(linkHeader),
            nextUrl       = GitHubConnection.parseNextUrl(linkHeader),
            lastPage      = GitHubConnection.parseLastPage(linkHeader),
            firstRaw      = Array.isArray(firstResponse.data) ? firstResponse.data : [],
            firstCompact  = firstRaw.map(item => GitHubConnection.compactItem(item)),
            firstCache    = firstCompact.map(item => GitHubConnection.toCacheItem(item)),
            allItems      = [...firstCache],
            seenNumbers   = new Set(firstCache.map(item => item.n)),
            lastUpdatedAt = me.trackLastUpdated('', firstCompact),
            estimatedTotal, fetchedPages, sampled, sampleStep, totalPages;

        if (allItems.length === 0 && !nextUrl && lastPage === 1) {
            yield {error: {code: 'empty', repo}, type: 'error'};
            return
        }

        // Real GitHub REST `/issues` uses cursor-only pagination (`rel="next"` without `rel="last"`).
        // When `rel="last"` is absent and more pages exist, probe the newest issue once to learn repository size.
        let cursorWindows = null;

        if (hasLastLink || !nextUrl) {
            let plan = GitHubConnection.planPages({budget, lastPage, perPage: me.perPage});

            sampled        = plan.sampled;
            sampleStep     = plan.sampleStep;
            estimatedTotal = plan.sampled ? plan.estimatedTotal : allItems.length;
            totalPages     = plan.pages.length;
            fetchedPages   = totalPages;

            if (firstCache.length > 0) {
                yield {
                    fromCache: false,
                    items    : firstCache,
                    progress : {
                        complete   : totalPages === 1,
                        estimatedTotal,
                        fromCache  : false,
                        loadedCount: allItems.length,
                        loadedPages: 1,
                        phase      : 'loading',
                        repo,
                        sampled,
                        sampleStep,
                        totalPages
                    },
                    type: 'page'
                }
            }

            let index = 1;

            for (; index < plan.pages.length; index++) {
                if (signal.aborted) {
                    yield {type: 'aborted'};
                    return
                }

                let pageNum  = plan.pages[index],
                    useNext  = !plan.sampled && nextUrl && pageNum === index + 1,
                    response = yield* me.streamRequest({
                        name,
                        owner,
                        page         : useNext ? null : pageNum,
                        progressState: {
                            estimatedTotal: plan.sampled ? plan.estimatedTotal : allItems.length,
                            loadedCount   : allItems.length,
                            loadedPages   : index,
                            repo,
                            sampled,
                            sampleStep,
                            totalPages
                        },
                        signal,
                        url: useNext ? nextUrl : null
                    });

                if (!response) {
                    return
                }

                nextUrl = GitHubConnection.parseNextUrl(response.headers.link);

                let rawItems   = Array.isArray(response.data) ? response.data : [],
                    compact    = rawItems.map(item => GitHubConnection.compactItem(item)),
                    cacheItems = compact.map(item => GitHubConnection.toCacheItem(item)).filter(item => {
                        if (seenNumbers.has(item.n)) {
                            return false
                        }

                        seenNumbers.add(item.n);
                        return true
                    });

                lastUpdatedAt = me.trackLastUpdated(lastUpdatedAt, compact);
                allItems.push(...cacheItems);

                if (cacheItems.length > 0) {
                    yield {
                        fromCache: false,
                        items    : cacheItems,
                        progress : {
                            complete      : index === plan.pages.length - 1,
                            estimatedTotal: plan.sampled ? plan.estimatedTotal : allItems.length,
                            fromCache     : false,
                            loadedCount   : allItems.length,
                            loadedPages   : index + 1,
                            phase         : 'loading',
                            repo,
                            sampled,
                            sampleStep,
                            totalPages
                        },
                        type: 'page'
                    }
                }

                if (rawItems.length === 0 && !plan.sampled) {
                    break
                }
            }

            estimatedTotal = plan.sampled ? plan.estimatedTotal : allItems.length
        } else {
            // Cursor-only pagination without `rel="last"`: emit page 1 immediately, then probe latest issue once.
            let probeResponse = yield* me.streamRequest({
                    direction    : 'desc',
                    name,
                    owner,
                    perPage      : 1,
                    progressState: {estimatedTotal: 0, loadedCount: allItems.length, loadedPages: 1, repo, sampled: false, sampleStep: 1, totalPages: 2},
                    signal,
                    sort         : 'created'
                }),
                latestIssue     = Array.isArray(probeResponse?.data) ? probeResponse.data[0] : null,
                latestNumber    = Math.max(allItems.length, Number(latestIssue?.number || 0)),
                estimatedPages  = Math.max(2, Math.ceil(latestNumber / me.perPage)),
                firstCreatedMs  = Date.parse(firstCache[0]?.d || ''),
                latestCreatedMs = Date.parse(String(latestIssue?.created_at || '').slice(0, 10));

            if (!probeResponse) {
                return
            }

            sampled        = estimatedPages > budget;
            totalPages     = sampled ? Math.max(2, budget - 1) : Math.min(estimatedPages, budget);
            sampleStep     = sampled ? Math.max(2, Math.round(estimatedPages / totalPages)) : 1;
            estimatedTotal = sampled ? latestNumber : allItems.length;
            fetchedPages   = totalPages;

            if (firstCache.length > 0) {
                yield {
                    fromCache: false,
                    items    : firstCache,
                    progress : {
                        complete      : false,
                        estimatedTotal: sampled ? latestNumber : allItems.length,
                        fromCache     : false,
                        loadedCount   : allItems.length,
                        loadedPages   : 1,
                        phase         : 'loading',
                        repo,
                        sampled,
                        sampleStep,
                        totalPages
                    },
                    type: 'page'
                }
            }

            if (sampled && Number.isFinite(firstCreatedMs) && Number.isFinite(latestCreatedMs) && latestCreatedMs > firstCreatedMs) {
                // Sample evenly across the full chronological lifespan using documented `sort=updated&direction=asc&since=`.
                let windowCount = Math.max(1, totalPages - 1),
                    i           = 1;

                cursorWindows = [];

                for (; i <= windowCount; i++) {
                    let atMs = Math.round(firstCreatedMs + (i / windowCount) * (latestCreatedMs - firstCreatedMs));

                    cursorWindows.push(new Date(atMs).toISOString())
                }

                for (i = 0; i < cursorWindows.length; i++) {
                    if (signal.aborted) {
                        yield {type: 'aborted'};
                        return
                    }

                    let response = yield* me.streamRequest({
                        direction    : 'asc',
                        name,
                        owner,
                        progressState: {
                            estimatedTotal: latestNumber,
                            loadedCount   : allItems.length,
                            loadedPages   : i + 1,
                            repo,
                            sampled,
                            sampleStep,
                            totalPages
                        },
                        signal,
                        since: cursorWindows[i],
                        sort : 'updated'
                    });

                    if (!response) {
                        return
                    }

                    let rawItems   = Array.isArray(response.data) ? response.data : [],
                        compact    = rawItems.map(item => GitHubConnection.compactItem(item)),
                        cacheItems = compact.map(item => GitHubConnection.toCacheItem(item)).filter(item => {
                            if (seenNumbers.has(item.n)) {
                                return false
                            }

                            seenNumbers.add(item.n);
                            return true
                        });

                    lastUpdatedAt = me.trackLastUpdated(lastUpdatedAt, compact);
                    allItems.push(...cacheItems);

                    if (cacheItems.length > 0) {
                        yield {
                            fromCache: false,
                            items    : cacheItems,
                            progress : {
                                complete      : i === cursorWindows.length - 1,
                                estimatedTotal: latestNumber,
                                fromCache     : false,
                                loadedCount   : allItems.length,
                                loadedPages   : i + 2,
                                phase         : 'loading',
                                repo,
                                sampled,
                                sampleStep,
                                totalPages
                            },
                            type: 'page'
                        }
                    }
                }
            } else {
                // Follow `Link: rel="next"` cursors chronologically until the final page or budget ceiling.
                let pageIndex = 1;

                while (nextUrl && pageIndex < budget) {
                    if (signal.aborted) {
                        yield {type: 'aborted'};
                        return
                    }

                    let response = yield* me.streamRequest({
                        name,
                        owner,
                        progressState: {
                            estimatedTotal: sampled ? latestNumber : allItems.length,
                            loadedCount   : allItems.length,
                            loadedPages   : pageIndex,
                            repo,
                            sampled,
                            sampleStep,
                            totalPages    : Math.max(totalPages, pageIndex + 1)
                        },
                        signal,
                        url: nextUrl
                    });

                    if (!response) {
                        return
                    }

                    nextUrl = GitHubConnection.parseNextUrl(response.headers.link);
                    pageIndex++;

                    let rawItems   = Array.isArray(response.data) ? response.data : [],
                        compact    = rawItems.map(item => GitHubConnection.compactItem(item)),
                        cacheItems = compact.map(item => GitHubConnection.toCacheItem(item)).filter(item => {
                            if (seenNumbers.has(item.n)) {
                                return false
                            }

                            seenNumbers.add(item.n);
                            return true
                        });

                    lastUpdatedAt = me.trackLastUpdated(lastUpdatedAt, compact);
                    allItems.push(...cacheItems);

                    if (cacheItems.length > 0) {
                        yield {
                            fromCache: false,
                            items    : cacheItems,
                            progress : {
                                complete      : !nextUrl || pageIndex >= budget,
                                estimatedTotal: sampled ? latestNumber : allItems.length,
                                fromCache     : false,
                                loadedCount   : allItems.length,
                                loadedPages   : pageIndex,
                                phase         : 'loading',
                                repo,
                                sampled,
                                sampleStep,
                                totalPages    : nextUrl ? Math.max(totalPages, pageIndex + 1) : pageIndex
                            },
                            type: 'page'
                        }
                    }

                    if (rawItems.length === 0) {
                        break
                    }
                }

                totalPages     = pageIndex;
                fetchedPages   = pageIndex;
                estimatedTotal = sampled ? latestNumber : allItems.length
            }
        }

        let finalItems = GitHubConnection.mergeSlimItems([], allItems);

        if (!sampled) {
            estimatedTotal = finalItems.length
        }

        await me.writeCache(repo, {
            complete     : true,
            estimatedTotal,
            fetchedDay   : todayUtc,
            fetchedPages,
            items        : finalItems,
            lastUpdatedAt: lastUpdatedAt || new Date().toISOString(),
            repo,
            sampled,
            sampleStep,
            totalPages,
            version      : 1
        });

        yield {
            metadata: {
                complete   : true,
                empty      : finalItems.length === 0,
                estimatedTotal,
                fromCache  : false,
                loadedCount: finalItems.length,
                repo,
                sampled,
                sampleStep,
                totalPages
            },
            type: 'done'
        }
    }

    /**
     * @summary Fetches one page, cursor URL, size probe or `since` refresh, pausing on rate limit until `X-RateLimit-Reset` passes.
     * @param {Object}      data
     * @param {String}      [data.direction='asc'] Sort direction.
     * @param {String}      data.name              Repository name.
     * @param {String}      data.owner             Repository owner.
     * @param {Number|null} [data.page=null]       1-based page number.
     * @param {Number|null} [data.perPage=null]    Optional page size override.
     * @param {Object}      data.progressState     Current load progress metadata for rate-limit notices.
     * @param {AbortSignal} data.signal            Cancellation signal.
     * @param {String|null} [data.since=null]      Optional `since` ISO timestamp.
     * @param {String}      [data.sort='created']  Sort field.
     * @param {String|null} [data.url=null]        Direct cursor URL from `Link: rel="next"`.
     * @returns {AsyncGenerator<Object, Object|null>}
     * @protected
     */
    async *streamRequest({direction='asc', name, owner, page=null, perPage=null, progressState, signal, since=null, sort='created', url=null}) {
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
