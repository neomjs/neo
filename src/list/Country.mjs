import CountryFlags from '../util/CountryFlags.mjs';
import List         from './Base.mjs';
import StringUtil   from '../util/String.mjs';

/**
 * @summary List rendering country flag icons alongside country names with optional filter highlighting.
 * @class Neo.list.Country
 * @extends Neo.list.Base
 */
class Country extends List {
    static config = {
        /**
         * @member {String} className='Neo.list.Country'
         * @protected
         */
        className: 'Neo.list.Country',
        /**
         * @member {String} ntype='countrylist'
         * @protected
         */
        ntype: 'countrylist',
        /**
         * @member {String[]} baseCls=['neo-country-list','neo-list']
         */
        baseCls: ['neo-country-list', 'neo-list']
    }

    /**
     * @summary Renders the country flag and text for a list item, highlighting literal store filter matches when enabled.
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|Object[]|String} Either a config object to assign to the item, a vdom cn array or a html string
     */
    createItemContent(record, index) {
        let me       = this,
            itemText = record[me.displayField],
            filter   = me.highlightFilterValue ? me.store.getFilter(me.displayField, null) : null,
            flagUrl  = CountryFlags.getFlagUrl(record[me.displayField] || record.code),
            flagNode = null,
            textNode;

        if (flagUrl) {
            flagNode = {
                tag: 'img',
                cls: ['neo-country-flag'],
                src: flagUrl
            }
        }

        if (filter && filter.value !== null && filter.value !== '' && itemText != null) {
            itemText = String(itemText).replace(
                new RegExp(StringUtil.escapeRegExp(String(filter.value)), 'gi'),
                match => '<span class="neo-highlight-search">' + match + '</span>'
            )
        }

        textNode = {
            tag : 'span',
            cls : ['neo-country-text'],
            html: itemText ?? ''
        };

        return flagNode ? [flagNode, textNode] : [textNode]
    }
}

export default Neo.setupClass(Country);
