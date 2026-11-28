import List from '../../../src/list/Base.mjs';

/**
 * @summary Renders each matching nearby place with its title, distance/hours badge, area tags, and summary.
 *
 * @class Neo.examples.list.mobileSearch.ResultList
 * @extends Neo.list.Base
 */
class ResultList extends List {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.mobileSearch.ResultList'
         * @protected
         */
        className: 'Neo.examples.list.mobileSearch.ResultList',
        /**
         * @member {String[]} cls=['neo-mobile-search-results']
         * @reactive
         */
        cls: ['neo-mobile-search-results']
    }

    /**
     * @summary Builds structured row content for one filtered place record.
     * @param {Object} record
     * @param {Number} index
     * @returns {Object[]}
     */
    createItemContent(record, index) {
        return [{
            cls: ['neo-mobile-search-row-header'],
            cn : [{
                tag : 'span',
                cls : ['neo-mobile-search-row-title'],
                text: record.name
            }, {
                tag : 'span',
                cls : ['neo-mobile-search-row-badge'],
                text: record.meta
            }]
        }, {
            cls : ['neo-mobile-search-row-subtitle'],
            text: `${record.area} · ${record.tags.join(', ')}`
        }, {
            cls : ['neo-mobile-search-row-summary'],
            text: record.summary
        }]
    }
}

export default Neo.setupClass(ResultList);
