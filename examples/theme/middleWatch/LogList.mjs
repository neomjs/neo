import List from '../../../src/list/Base.mjs';

/**
 * @summary The selected thread's log, newest first: a time, what happened, and the reading when there was one.
 *
 * It is a record to read, so its items take no selection. A reading on the wrong side of the thread's limit carries
 * `mw-breached`, and the line for the check still to come carries `mw-next`.
 *
 * @class Neo.examples.theme.middleWatch.LogList
 * @extends Neo.list.Base
 */
class LogList extends List {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.LogList'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.LogList',
        /**
         * @member {String[]} cls=['mw-log']
         */
        cls: ['mw-log'],
        /**
         * @member {Boolean} disableSelection=true
         */
        disableSelection: true,
        /**
         * @member {Boolean} itemsFocusable=false
         */
        itemsFocusable: false
    }

    /**
     * @summary Renders one log line as time, text and value.
     * @param {Neo.data.Record} record
     * @param {Number}          index
     * @returns {Object}
     */
    createItemContent(record, index) {
        return {
            cls: record.next ? ['mw-next'] : [],
            cn : [
                {cls: ['mw-log-time'], text: record.time},
                {cls: ['mw-log-text'], text: record.text},
                {cls: record.breached ? ['mw-log-value', 'mw-breached'] : ['mw-log-value'], text: record.value}
            ]
        }
    }
}

export default Neo.setupClass(LogList);
