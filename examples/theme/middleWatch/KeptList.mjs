import List from '../../../src/list/Base.mjs';

/**
 * @summary Kept tonight: the tied threads, latest first, each as a knot, the time it was tied and what was kept.
 *
 * Nothing here asks for attention, so its items take no selection.
 *
 * @class Neo.examples.theme.middleWatch.KeptList
 * @extends Neo.list.Base
 */
class KeptList extends List {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.KeptList'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.KeptList',
        /**
         * @member {String[]} cls=['mw-kept']
         */
        cls: ['mw-kept'],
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
     * @summary Renders one kept thread as knot, time and sentence.
     * @param {Neo.data.Record} record
     * @param {Number}          index
     * @returns {Object[]}
     */
    createItemContent(record, index) {
        return [
            {cls: ['mw-knot']},
            {cls: ['mw-kept-time'], text: record.tiedAt},
            {cls: ['mw-kept-text'], text: record.keptAs}
        ]
    }
}

export default Neo.setupClass(KeptList);
