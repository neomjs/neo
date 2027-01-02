import Store  from '../../data/Store.mjs';
import Thread from '../model/Thread.mjs';

/**
 * @summary Ordered collection of {@link Neo.chat.model.Thread} records for {@link Neo.chat.ThreadList}.
 *
 * Defaults to sorting pinned threads first, then threads with `status === 'waiting'`, then by most
 * recent `updatedAt`, re-applying automatically on record edits (`reapplyOnRecordChange: true`).
 * Applications that pass their own `sorters` override the defaults cleanly.
 *
 * @class Neo.chat.store.Threads
 * @extends Neo.data.Store
 */
class Threads extends Store {
    static config = {
        /**
         * @member {String} className='Neo.chat.store.Threads'
         * @protected
         */
        className: 'Neo.chat.store.Threads',
        /**
         * @member {String} ntype='chat-threads-store'
         * @protected
         */
        ntype: 'chat-threads-store',
        /**
         * @member {Neo.data.Model} model=Thread
         */
        model: Thread,
        /**
         * Default priority ordering: pinned desc, waiting status desc, updatedAt desc.
         * @member {Object[]} sorters
         * @reactive
         */
        sorters: [{
            direction            : 'DESC',
            property             : 'pinned',
            reapplyOnRecordChange: true
        }, {
            direction            : 'DESC',
            fields               : ['status'],
            property             : 'status',
            reapplyOnRecordChange: true,
            sortBy               : Threads.compareWaitingStatus
        }, {
            direction            : 'DESC',
            fields               : ['updatedAt'],
            property             : 'updatedAt',
            reapplyOnRecordChange: true,
            sortBy               : Threads.compareUpdatedAt
        }]
    }

    /**
     * @summary Compares two thread records by `updatedAt` descending, sinking missing timestamps.
     * @param {Object} a First thread record
     * @param {Object} b Second thread record
     * @returns {Number}
     * @static
     */
    static compareUpdatedAt(a, b) {
        let timeA = Threads.toTimestamp(a?.updatedAt),
            timeB = Threads.toTimestamp(b?.updatedAt);

        if (timeA === null || timeB === null) {
            if (timeA === null && timeB === null) {
                return 0
            }

            return timeA === null ? 1 : -1
        }

        return timeB - timeA
    }

    /**
     * @summary Compares two thread records so `status === 'waiting'` sorts ahead of all other states.
     * @param {Object} a First thread record
     * @param {Object} b Second thread record
     * @returns {Number}
     * @static
     */
    static compareWaitingStatus(a, b) {
        let waitA = a?.status === 'waiting' ? 1 : 0,
            waitB = b?.status === 'waiting' ? 1 : 0;

        return waitB - waitA
    }

    /**
     * @summary Parses a `Date`, epoch millisecond number, or ISO timestamp string into epoch milliseconds.
     * @param {Date|Number|String|null|undefined} value Raw timestamp value
     * @returns {Number|null}
     * @static
     */
    static toTimestamp(value) {
        if (value instanceof Date) {
            let ms = value.getTime();
            return Number.isFinite(ms) ? ms : null
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : null
        }

        if (typeof value === 'string' && value.trim()) {
            let ms = Date.parse(value);
            return Number.isFinite(ms) ? ms : null
        }

        return null
    }
}

export default Neo.setupClass(Threads);
