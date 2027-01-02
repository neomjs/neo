import Fetch       from '../../../src/data/connection/Fetch.mjs';
import Pipeline    from '../../../src/data/Pipeline.mjs';
import Store       from '../../../src/data/Store.mjs';
import TicketModel from './TicketModel.mjs';

const
    botLoginRe   = /(\[bot\]$|^dependabot$|^github-actions$|^renovate$)/i,
    bundledPath  = 'examples/data/livingTree.json',
    dayMs        = 864e5,
    maxTeamCount = 12;

/**
 * @summary Every issue and pull request of the active repository, ordered chronologically so each row's index is its light's index.
 *
 * In default mode the store loads Neo.mjs's prepared columnar file (`resources/examples/data/livingTree.json`) and keeps
 * `columns` directly for the Canvas Worker. For any public GitHub repository (`?repo=owner/name`), it switches to a
 * Data Worker {@link Neo.data.Pipeline} backed by {@link Neo.examples.worker.livingTree.data.GitHubConnection},
 * streaming chronological pages and rebuilding `columns` per page so the 3D tree grows while later pages load.
 *
 * @class Neo.examples.worker.livingTree.Tickets
 * @extends Neo.data.Store
 */
class Tickets extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.Tickets'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.Tickets',
        /**
         * Keep raw objects for bulk read performance since lights are never edited.
         * @member {Boolean} autoInitRecords=false
         */
        autoInitRecords: false,
        /**
         * Loaded explicitly by {@link Neo.examples.worker.livingTree.TreeState} once the active `?repo=` route is resolved.
         * @member {Boolean} autoLoad=false
         */
        autoLoad: false,
        /**
         * Compact record schema without issue titles or bodies.
         * @member {Neo.data.Model} model=TicketModel
         * @reactive
         */
        model: TicketModel,
        /**
         * URL of the prepared bundled history for Neo.mjs.
         * @member {String} url
         */
        url: Neo.config.url?.base ? new URL(Neo.config.resourcesPath + bundledPath, Neo.config.url.base).href : `../../../resources/${bundledPath}`
    }

    /**
     * Monotonic identifier incremented on every repository or bundled load so late batches from superseded loads are dropped.
     * @member {Number} activeLoadId=0
     * @protected
     */
    activeLoadId = 0
    /**
     * Repository slug (`owner/name`) currently loaded via GitHub, or `null` for the bundled Neo.mjs history.
     * @member {String|null} activeRepo=null
     */
    activeRepo = null
    /**
     * Reusable pipeline for loading the prepared bundled `livingTree.json` file.
     * @member {Neo.data.Pipeline|null} bundledPipeline=null
     * @protected
     */
    bundledPipeline = null
    /**
     * Columnar representation sent directly to the Canvas Worker's {@link Neo.examples.worker.livingTree.canvas.TreeScene}.
     * @member {Object|null} columns=null
     */
    columns = null
    /**
     * Reusable Data Worker pipeline for chronological GitHub REST loading and Cache Storage.
     * @member {Neo.data.Pipeline|null} githubPipeline=null
     * @protected
     */
    githubPipeline = null
    /**
     * Count of progressive streaming batches received during the current load.
     * @member {Number} streamBatches=0
     */
    streamBatches = 0

    /**
     * @summary Computes a deterministic non-zero 32-bit FNV-1a seed from a repository slug.
     * @param {String} text Repository slug (`owner/name`).
     * @returns {Number}
     * @static
     */
    static hashSeed(text) {
        let hash = 2166136261,
            str  = String(text || '').toLowerCase(),
            i    = 0;

        for (; i < str.length; i++) {
            hash ^= str.charCodeAt(i);
            hash  = Math.imul(hash, 16777619)
        }

        return (hash >>> 0) || 1
    }

    /**
     * @summary Reports whether a GitHub login is an automated bot that should remain in the central trunk.
     * @param {String} login GitHub username.
     * @returns {Boolean}
     * @static
     */
    static isBotLogin(login) {
        return botLoginRe.test(String(login || ''))
    }

    /**
     * @summary Cancels any in-flight GitHub fetch or rate-limit countdown across worker or local execution modes.
     * @returns {Promise<void>}
     */
    async abortGitHub() {
        let me       = this,
            pipeline = me.githubPipeline;

        if (pipeline && !pipeline.isDestroyed) {
            try {
                if (pipeline.remoteId) {
                    await pipeline.execute('abort', {})
                } else {
                    pipeline.connection?.abort?.()
                }
            } catch {
                // Best-effort cancellation when worker is shutting down.
            }
        }
    }

    /**
     * @summary Drops stale rows from superseded loads and releases the initial `isLoading` guard on page 1.
     * @param {Array|Object} items          Incoming rows.
     * @param {Boolean}      [append=false] Whether rows append to the existing set.
     * @returns {Number|Object[]|Neo.data.Model[]}
     * @protected
     */
    addLoadedItems(items, append=false) {
        let me = this;

        if (Array.isArray(items)) {
            let accepted = [];

            for (let item of items) {
                if (item && typeof item === 'object') {
                    let hasStamp = Object.hasOwn(item, '_loadId') || Object.hasOwn(item, '_repo');

                    if (hasStamp) {
                        if (item._loadId != null && item._loadId !== me.activeLoadId) {
                            continue
                        }

                        if (item._repo != null && item._repo !== me.activeRepo) {
                            continue
                        }

                        delete item._loadId;
                        delete item._repo
                    }
                }

                accepted.push(item)
            }

            if (accepted.length === 0) {
                return 0
            }

            items = accepted
        }

        if (me.isStreaming && me.isLoading) {
            me.isLoading = false
        }

        if (me.isStreaming) {
            me.streamBatches++
        }

        if (me.activeRepo && Array.isArray(items) && me.count > 0) {
            let existing = [];

            for (let item of items) {
                let key = me.getKey(item);

                if (key != null && me.map.has(key)) {
                    existing.push(key)
                }
            }

            if (existing.length > 0) {
                me.splice(null, existing, null, true)
            }
        }

        return super.addLoadedItems(items, append)
    }

    /**
     * @summary Builds the columnar structure expected by `TreeLayout` from chronologically loaded GitHub rows.
     * @param {String} repo Active repository slug (`owner/name`).
     * @returns {Object|null}
     */
    buildColumns(repo) {
        let me     = this,
            sorted = me._items;

        if (!sorted.length) {
            return null
        }

        sorted.sort((a, b) => {
            let da = a.createdAt || '',
                db = b.createdAt || '';

            return da < db ? -1 : da > db ? 1 : a.id - b.id
        });

        let first     = sorted[0].createdAt || '2020-01-01',
            asOf      = sorted.at(-1).createdAt || first,
            firstMs   = Date.parse(first),
            authorMap = new Map(),
            authors   = [],
            by        = [],
            days      = [],
            marks     = '',
            numbers   = [],
            open      = [],
            prevDay   = 0,
            prevId    = 0,
            openedArr = [],
            i         = 0;

        for (; i < sorted.length; i++) {
            let row       = sorted[i],
                createdMs = row.createdAt ? Date.parse(row.createdAt) : firstMs,
                opened    = Number.isFinite(createdMs) ? Math.max(prevDay, Math.round((createdMs - firstMs) / dayMs)) : prevDay,
                closedMs  = row.closedAt ? Date.parse(row.closedAt) : NaN,
                closed    = Number.isFinite(closedMs) ? Math.max(opened, Math.round((closedMs - firstMs) / dayMs)) : null,
                login     = row.author || 'ghost',
                authorIdx = authorMap.get(login);

            if (authorIdx === undefined) {
                authorIdx = authors.length;
                authorMap.set(login, authorIdx);
                authors.push(login)
            }

            row.opened = opened;
            row.closed = closed;

            openedArr.push(opened);
            numbers.push(row.id - prevId);
            days.push(opened - prevDay);
            by.push(authorIdx);
            marks += row.state || (row.kind === 'pull' ? 'p' : 'i');
            open.push(closed === null ? -1 : Math.max(0, closed - opened));

            prevId  = row.id;
            prevDay = opened
        }

        // Choose a natural fork day at ~22% of rows so early work forms the trunk and later contributors form boughs.
        let forkIdx = Math.min(sorted.length - 1, Math.max(1, Math.floor(sorted.length * 0.22))),
            forkDay = openedArr[forkIdx];

        if (forkDay === 0) {
            let firstLater = openedArr.find(day => day > 0);

            forkDay = firstLater ?? 0
        }

        let forkDate      = new Date(firstMs + forkDay * dayMs).toISOString().slice(0, 10),
            postCount     = new Map(),
            postForkTotal = 0,
            trunkSet      = new Set(),
            team          = new Map();

        for (i = 0; i < sorted.length; i++) {
            if (openedArr[i] >= forkDay) {
                let login = authors[by[i]];

                postForkTotal++;

                if (Tickets.isBotLogin(login)) {
                    trunkSet.add(login)
                } else if (login !== 'ghost') {
                    postCount.set(login, (postCount.get(login) || 0) + 1)
                }
            }
        }

        let minBoughRows = postCount.size > 6 ? Math.max(3, Math.ceil(postForkTotal * 0.015)) : 1,
            ranked       = [...postCount.entries()]
                .filter(([, count]) => count >= minBoughRows)
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .slice(0, maxTeamCount);

        for (let [login] of ranked) {
            team.set(login, login)
        }

        return {
            asOf,
            authors,
            by,
            days,
            files    : {},
            first,
            fork     : forkDate,
            isBundled: false,
            marks,
            numbers,
            open,
            repo,
            seed     : Tickets.hashSeed(repo),
            subs     : {},
            team,
            trunk    : [...trunkSet]
        }
    }

    /**
     * @param {Number} time From 0 to 1. Every row takes the same moment of it
     * @returns {Number} The day on which the last one of them was opened
     */
    dayAt(time) {
        let {count, items} = this;

        return count ? items[Math.max(0, Math.round(time * count) - 1)].opened : 0
    }

    /**
     * @summary Destroys the owned bundled and Data Worker pipelines alongside the store.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.bundledPipeline?.destroy();
        me.githubPipeline?.destroy();
        me.set({bundledPipeline: null, githubPipeline: null});
        super.destroy(...args)
    }

    /**
     * @summary Returns the reusable pipeline for the bundled Neo.mjs history file.
     * @returns {Neo.data.Pipeline}
     * @protected
     */
    ensureBundledPipeline() {
        let me = this;

        me.bundledPipeline ??= Neo.create(Pipeline, {
            connection: {
                module: Fetch,
                url   : me.url
            },
            store: me
        });

        return me.bundledPipeline
    }

    /**
     * @summary Returns the reusable Data Worker pipeline for chronological GitHub issue loading.
     * @returns {Neo.data.Pipeline}
     * @protected
     */
    ensureGitHubPipeline() {
        let me = this;

        me.githubPipeline ??= Neo.create(Pipeline, {
            connection: {
                ...(Neo.config.livingTreeApiBase ? {apiBase: Neo.config.livingTreeApiBase} : {}),
                className : 'Neo.examples.worker.livingTree.data.GitHubConnection',
                modulePath: 'examples/worker/livingTree/data/GitHubConnection.mjs'
            },
            maxRemoteRetries: 0,
            normalizer      : {
                className : 'Neo.examples.worker.livingTree.data.GitHubNormalizer',
                modulePath: 'examples/worker/livingTree/data/GitHubNormalizer.mjs'
            },
            parser: {
                className : 'Neo.examples.worker.livingTree.data.GitHubParser',
                modulePath: 'examples/worker/livingTree/data/GitHubParser.mjs'
            },
            store          : me,
            workerExecution: 'data'
        });

        return me.githubPipeline
    }

    /**
     * @summary Loads Neo.mjs's bundled prepared history without contacting GitHub.
     * @returns {Promise<Object[]|null>}
     */
    async loadBundled() {
        let me     = this,
            loadId = ++me.activeLoadId;

        me.set({
            activeRepo   : null,
            columns      : null,
            isLoaded     : false,
            streamBatches: 0
        });

        await me.abortGitHub();

        if (me.activeLoadId !== loadId) {
            return null
        }

        me.pipeline = me.ensureBundledPipeline();

        return me.load()
    }

    /**
     * @summary Streams a public GitHub repository's issues through the Data Worker pipeline.
     * @param {String}  repo                   Target repository as `owner/name`.
     * @param {Object}  [options={}]
     * @param {Boolean} [options.append=false] True to keep existing stage rows while continuing a partial load.
     * @param {Boolean} [options.force=false]  True to continue partial history or bypass same-day cache reuse.
     * @returns {Promise<Object[]|null>}
     */
    async loadRepo(repo, {append=false, force=false}={}) {
        let me            = this,
            loadId        = ++me.activeLoadId,
            pipeline      = me.ensureGitHubPipeline(),
            preserveStage = Boolean(append && me.activeRepo === repo && me.count > 0);

        if (!preserveStage) {
            me.set({
                activeRepo   : repo,
                columns      : null,
                isLoaded     : false,
                streamBatches: 0
            })
        }

        await me.abortGitHub();

        if (me.activeLoadId !== loadId) {
            return null
        }

        if (pipeline.workerExecution === 'data' && !pipeline.remoteId) {
            await pipeline.initRemoteExecution()
        }

        if (me.activeLoadId !== loadId) {
            return null
        }

        if (pipeline.remoteInitializationError) {
            throw pipeline.remoteInitializationError
        }

        me.pipeline = pipeline;

        return me.load({
            append: preserveStage,
            params: {
                existingCount: preserveStage ? me.count : 0,
                force,
                loadId,
                preserveStage,
                repo
            }
        })
    }

    /**
     * @summary Rebuilds columnar scene data before publishing each progressive `load` event for GitHub streams.
     * @param {Object} opts Collection mutation payload.
     * @protected
     */
    onCollectionMutate(opts) {
        let me = this;

        if (me.activeRepo && me.count > 0) {
            me.columns = me.buildColumns(me.activeRepo)
        }

        super.onCollectionMutate(opts)
    }

    /**
     * @summary Turns bundled columnar files into rows, or passes through Data Worker streaming envelopes.
     * @param {Object} response
     * @returns {{items: Object[], totalCount: Number}}
     * @protected
     */
    readResponse(response) {
        let me      = this,
            payload = response?.data || response?.json || response;

        if (payload?.numbers && payload?.days) {
            let {authors, by, days, marks, numbers, open, subs} = payload,
                id                                              = 0,
                opened                                          = 0,
                items;

            me.activeRepo = null;
            me.columns    = payload;

            items = numbers.map((gap, index) => {
                id     += gap;
                opened += days[index];

                return {
                    author: authors[by[index]],
                    closed: open[index] < 0 ? null : opened + open[index],
                    id,
                    opened,
                    state : marks[index],
                    subs  : subs[index] ?? 0
                }
            });

            return {items, totalCount: items.length}
        }

        return {
            items     : Array.isArray(response?.data) ? response.data : [],
            totalCount: response?.totalCount ?? me.count
        }
    }

    /**
     * @summary Sends a personal GitHub token to Data Worker memory only without persisting or logging it.
     * @param {String|null} token Personal GitHub access token, or empty/null to clear.
     * @returns {Promise<Boolean>} True when a token is active in Data Worker memory.
     */
    async setToken(token) {
        let me       = this,
            pipeline = me.ensureGitHubPipeline();

        if (pipeline.workerExecution === 'data' && !pipeline.remoteId) {
            await pipeline.initRemoteExecution()
        }

        let result = await pipeline.execute('setToken', {token: token || null});

        return Boolean(result?.hasToken)
    }

    /**
     * @param {Number} day Counted from the first one
     * @returns {Number} The time at the end of this day
     */
    timeOf(day) {
        let {count, items} = this,
            high           = count,
            low            = 0,
            middle;

        if (!count) {
            return 0
        }

        while (low < high) {
            middle = (low + high) >> 1;
            items[middle].opened <= day ? low = middle + 1 : high = middle
        }

        return low / count
    }
}

export default Neo.setupClass(Tickets);
