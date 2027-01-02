import Base from '../../../../src/data/normalizer/Base.mjs';

const dayMs = 864e5;

/**
 * @summary Normalizes compact GitHub issue records and terminal stream envelopes for the Living Tree store.
 *
 * Converts cached or freshly fetched slim records `{a, c, d, k, n, s}` into {@link Neo.examples.worker.livingTree.TicketModel}
 * rows without carrying issue titles or bodies, and wraps the streaming parser's terminal metadata into a standard
 * Store response envelope.
 *
 * @class Neo.examples.worker.livingTree.data.GitHubNormalizer
 * @extends Neo.data.normalizer.Base
 */
class GitHubNormalizer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.data.GitHubNormalizer'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.data.GitHubNormalizer'
    }

    /**
     * @summary Converts one compact slim item into a `TicketModel`-shaped raw row with day offsets from `firstMs`.
     * @param {Object}      item           Compact slim item `{a, c, d, k, n, s}`.
     * @param {Number|null} [firstMs=null] Epoch milliseconds of the repository's earliest day.
     * @returns {Object}
     * @static
     */
    static normalizeSlimRow(item, firstMs=null) {
        let createdMs = item.d ? Date.parse(item.d) : 0,
            originMs  = Number.isFinite(firstMs) ? firstMs : createdMs,
            opened    = Number.isFinite(createdMs) ? Math.max(0, Math.round((createdMs - originMs) / dayMs)) : 0,
            closedMs  = item.c ? Date.parse(item.c) : NaN,
            closed    = Number.isFinite(closedMs) ? Math.max(opened, Math.round((closedMs - originMs) / dayMs)) : null;

        return {
            author   : item.a || 'ghost',
            closed,
            closedAt : item.c || null,
            createdAt: item.d || '',
            id       : item.n,
            kind     : item.k === 'p' ? 'pull' : 'issue',
            number   : item.n,
            opened,
            state    : item.s || (item.k === 'p' ? 'p' : 'i'),
            subs     : 0
        }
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
     * @summary Wraps the terminal stream result from {@link Neo.examples.worker.livingTree.data.GitHubParser} for the Store.
     * @param {Object} data Terminal parser result.
     * @returns {{aborted: Boolean, data: Object[], error: Object|null, metadata: Object|null, totalCount: Number}|null}
     */
    normalize(data) {
        if (data?.aborted) {
            return null
        }

        let items = Array.isArray(data?.items) ? data.items : [];

        return {
            aborted   : false,
            data      : items,
            error     : data?.error || null,
            metadata  : data?.metadata || null,
            totalCount: data?.count ?? items.length
        }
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

export default Neo.setupClass(GitHubNormalizer);
