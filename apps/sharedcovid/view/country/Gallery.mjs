import CountryStore from '../../store/Countries.mjs';
import Gallery      from '../../../../src/component/Gallery.mjs';
import Util         from '../../Util.mjs';

/**
 * @summary Country-bound gallery of the SharedCovid app: one flag card per country record.
 *
 * @class SharedCovid.view.country.Gallery
 * @extends Neo.component.Gallery
 */
class CountryGallery extends Gallery {
    static config = {
        /**
         * @member {String} className='SharedCovid.view.country.Gallery'
         * @protected
         */
        className: 'SharedCovid.view.country.Gallery',
        /**
         * @member {String[]} baseCls=['covid-country-gallery','neo-gallery','page','view']
         */
        baseCls: ['covid-country-gallery', 'neo-gallery', 'page', 'view'],
        /**
         * @member {Object} bind
         */
        bind: {
            country: {key: 'country', twoWay: true}
        },
        /**
         * @member {String|null} country_=null
         * @reactive
         */
        country_: null,
        /**
         * The item height of the gallery
         * @member {Number} itemHeight=240
         */
        itemHeight: 280,
        /**
         * @member {Object} itemTpl_
         * @reactive
         */
        itemTpl:
        {cls: ['neo-gallery-item', 'image-wrap', 'view', 'neo-transition-1000'], tabIndex: '-1', cn: [
            {cls: ['neo-item-wrapper'], style: {}, cn: [
                {cls: ['neo-country-gallery-item'], style: {}, cn: [
                    {cls: ['neo-item-header'], cn: [
                        {tag: 'img', cls: ['neo-flag']},
                        {}
                    ]},
                    {tag: 'table', cls: ['neo-content-table'], cn: [
                        {tag: 'tr', cn: [
                            {tag: 'td', text: 'Cases'},
                            {tag: 'td', cls: ['neo-align-right']},
                            {tag: 'td', style: {width: '100%'}},
                            {tag: 'td', text: 'Cases today'},
                            {tag: 'td', cls: ['neo-align-right']}
                        ]},
                        {tag: 'tr', cn: [
                            {tag: 'td', text: 'Deaths'},
                            {tag: 'td', cls: ['neo-align-right', 'neo-content-deaths']},
                            {tag: 'td', style: {width: '100%'}},
                            {tag: 'td', text: 'Deaths today'},
                            {tag: 'td', cls: ['neo-align-right', 'neo-content-deaths']}
                        ]},
                        {tag: 'tr', cn: [
                            {tag: 'td', text: 'Recovered'},
                            {tag: 'td', cls: ['neo-align-right', 'neo-content-recovered']},
                            {tag: 'td', style: {width: '100%'}},
                            {tag: 'td', text: 'Critical'},
                            {tag: 'td', cls: ['neo-align-right', 'neo-content-critical']}
                        ]}
                    ]}
                ]}
            ]}
        ]},
        /**
         * The item width of the gallery
         * @member {Number} itemWidth=320
         */
        itemWidth: 340,
        /**
         * The unique record field containing the id.
         * @member {String} keyProperty='id'
         */
        keyProperty: 'country',
        /**
         * True to select the item inside the middle of the store items on mount
         * @member {Boolean} selectOnMount=false
         */
        selectOnMount: false,
        /**
         * @member {Neo.data.Store} store=CountryStore
         * @reactive
         */
        store: CountryStore
    }
/**
 * Triggered after the country config got changed.
 * We need to distinguish between manual view-based selections (like keynav or clicks) and
 * programmatic selections that originate from other widgets (like the combobox or hash change).
 * @param {String|null} value
 * @param {String|null} oldValue
 * @protected
 */
afterSetCountry(value, oldValue) {
    if (oldValue !== undefined) {
        let me             = this,
            selectionModel = me.selectionModel,
            recordId       = value;

        if (me.useInternalId && value) {
            let record = me.store.get(value);
            if (record) {
                recordId = me.getRecordId(record);
            }
        }

        if (recordId && !selectionModel.isSelected(recordId)) {
            selectionModel.select(recordId);
        }
    }
}

    /**
     * Override this method to get different item-markups
     * @param {Object} vdomItem
     * @param {Object} record
     * @param {Number} index
     * @returns {Object} vdomItem
     */
    createItem(vdomItem, record, index) {
        let me         = this,
            firstChild = vdomItem.cn[0].cn[0],
            fN         = Util.formatNumber,
            table      = firstChild.cn[1];

        vdomItem.id = me.getItemVnodeId(me.getRecordId(record));

        vdomItem.cn[0].style.height = me.itemHeight + 'px';

        firstChild.style.height = (me.itemHeight - 70) + 'px';
        firstChild.style.width  = me.itemWidth  + 'px';

        firstChild.cn[0].cn[0].src  = Util.getCountryFlagUrl(record.country);
        firstChild.cn[0].cn[1].text = record.country;

        table.cn[0].cn[1].text = fN({value: record.cases});
        table.cn[1].cn[1].text = fN({value: record.deaths});
        table.cn[2].cn[1].text = fN({value: record.recovered});

        table.cn[0].cn[4].text = fN({value: record.todayCases});
        table.cn[1].cn[4].text = fN({value: record.todayDeaths});
        table.cn[2].cn[4].text = fN({value: record.critical});

        return vdomItem;
    }

    /**
     * @param {String} vnodeId
     * @returns {String} itemId
     */
    getItemId(vnodeId) {
        let itemId = vnodeId.split('__')[1];

        if (this.store.getKeyType()?.includes('int')) {
            itemId = parseInt(itemId)
        }

        return itemId
    }

    /**
     * Gets triggered from selection.Model: select()
     * @param {String[]} items
     */
    onSelect(items) {
        let record = items[0] ? this.store.get(items[0]) : null;
        this.country = record ? record.country : null;
    }

    /**
     * @param {Array} items
     */
    onStoreLoad(items) {
        super.onStoreLoad(items);

        let me = this;

        me.timeout(400).then(() => {
            me.selectOnMount = true;
            me.afterSetMounted(true, false)
        })
    }
}

export default Neo.setupClass(CountryGallery);
