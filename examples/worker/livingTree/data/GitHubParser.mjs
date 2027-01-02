import Base             from '../../../../src/data/parser/Base.mjs';
import GitHubNormalizer from './GitHubNormalizer.mjs';

/**
 * @summary Streaming Data Worker parser that turns chronological GitHub issue pages into progressive Store batches.
 *
 * Consumes the async page stream returned by {@link Neo.examples.worker.livingTree.data.GitHubConnection},
 * converts each page's compact slim records into model rows via {@link Neo.examples.worker.livingTree.data.GitHubNormalizer},
 * and emits `data` and `progress` events per page so the tree grows visibly while later pages are still in flight.
 *
 * @class Neo.examples.worker.livingTree.data.GitHubParser
 * @extends Neo.data.parser.Base
 */
class GitHubParser extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.data.GitHubParser'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.data.GitHubParser',
        /**
         * Marks this parser as streaming so `Neo.data.Pipeline` bypasses read caching and forwards batches live.
         * @member {Boolean} isStreamParser=true
         */
        isStreamParser: true
    }

    /**
     * @summary Passes through control responses from `GitHubConnection#abort()` during `pipeline.execute('abort')`.
     * @param {Object} data Connection abort receipt.
     * @returns {Object}
     */
    abort(data) {
        return data
    }

    /**
     * @summary Reads chronological page chunks from the GitHub connection stream and publishes progressive rows and status.
     * @param {Object}   rawData                    Stream carrier returned by `GitHubConnection#read()`.
     * @param {Object}   [options={}]
     * @param {Function} [options.transformChunk]   Optional per-batch interceptor transform.
     * @returns {Promise<{aborted: Boolean, count: Number, error: Object|null, items: Object[], metadata: Object|null}>}
     */
    async read(rawData, {transformChunk}={}) {
        let me       = this,
            aborted  = false,
            count    = 0,
            error    = null,
            firstMs  = null,
            loadId   = rawData?.loadId ?? null,
            metadata = null,
            repo     = rawData?.repo || null;

        if (!rawData?.pages) {
            return {aborted: false, count: 0, error: null, items: [], metadata: null}
        }

        for await (let chunk of rawData.pages) {
            if (me.isDestroyed) {
                aborted = true;
                break
            }

            let chunkLoadId = chunk.loadId ?? loadId,
                chunkRepo   = chunk.repo ?? repo;

            if (chunk.type === 'progress') {
                me.fire('progress', {...chunk.progress, loadId: chunkLoadId, repo: chunk.progress?.repo ?? chunkRepo})
            } else if (chunk.type === 'page') {
                let rows = [];

                for (let item of chunk.items || []) {
                    if (firstMs === null && item.d) {
                        firstMs = Date.parse(item.d)
                    }

                    let row = GitHubNormalizer.normalizeSlimRow(item, firstMs);

                    if (chunkLoadId != null) {
                        row._loadId = chunkLoadId
                    }

                    if (chunkRepo) {
                        row._repo = chunkRepo
                    }

                    rows.push(row)
                }

                if (rows.length > 0) {
                    if (transformChunk) {
                        rows = await transformChunk(rows)
                    }

                    count += rows.length;
                    me.fire('data', rows)
                }

                chunk.progress && me.fire('progress', {...chunk.progress, loadId: chunkLoadId, repo: chunk.progress.repo ?? chunkRepo})
            } else if (chunk.type === 'error') {
                error = chunk.error;
                me.fire('progress', {error, loadId: chunk.error?.loadId ?? chunkLoadId, phase: 'error', repo: chunk.error?.repo ?? chunkRepo})
            } else if (chunk.type === 'aborted') {
                aborted = true;
                me.fire('progress', {loadId: chunkLoadId, phase: 'aborted', repo: chunkRepo})
            } else if (chunk.type === 'done') {
                metadata = chunk.metadata;
                me.fire('progress', {loadId: chunkLoadId, phase: 'done', repo: chunkRepo, ...metadata})
            }
        }

        return {aborted, count, error, items: [], metadata}
    }

    /**
     * @summary Passes through boolean token status receipts from `GitHubConnection#setToken()` during `pipeline.execute('setToken')`.
     * @param {Object} data Connection token receipt (`{hasToken}`).
     * @returns {Object}
     */
    setToken(data) {
        return data
    }
}

export default Neo.setupClass(GitHubParser);
