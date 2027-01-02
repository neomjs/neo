import CountryStore from '../../store/Countries.mjs';
import Helix        from '../../../../src/component/Helix.mjs';
import Util         from '../../Util.mjs';

/**
 * @summary Country-bound helix of the SharedCovid app: one country card per record, showing its flag and case figures.
 *
 * @class SharedCovid.view.country.Helix
 * @extends Neo.component.Helix
 */
class CountryHelix extends Helix {
    static config = {
        /**
         * @member {String} className='SharedCovid.view.country.Helix'
         * @protected
         */
        className: 'SharedCovid.view.country.Helix',
        /**
         * @member {String[]} baseCls=['covid-country-helix','neo-helix']
         */
        baseCls: ['covid-country-helix', 'neo-helix'],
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
         * The vertical delta between each helix item (increasing this value will create a spiral)
         * @member {Number} deltaY=1.2
         * @reactive
         */
        deltaY: 1.2,
        /**
         * @member {Object} itemTpl_
         * @reactive
         */
        itemTpl:
        {cls: ['surface', 'neo-helix-item'], style: {}, tabIndex: '-1', cn: [
            {cls: ['neo-item-wrapper'], style: {}, cn: [
                {cls: ['neo-country-helix-item'], style: {}, cn: [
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
         * The unique record field containing the id.
         * @member {String} keyProperty='id'
         */
        keyProperty: 'country',
        /**
         * The radius of the Helix in px
         * @member {Number} radius=2500
         * @reactive
         */
        radius: 2500,
        /**
         * The rotationAngle of the Helix in degrees
         * @member {Number} rotationAngle=720
         * @reactive
         */
        rotationAngle: 720,
        /**
         * True displays the first & last name record fields below an expanded item
         * @member {Boolean} showCloneInfo=false
         */
        showCloneInfo: false,
        /**
         * @member {Neo.data.Store} store=CountryStore
         * @reactive
         */
        store: CountryStore,
        /**
         * The translateX value gets included into each helix item
         * @member {Number} translateY=500
         * @reactive
         */
        translateY: 500,
        /**
         * The translateX value gets included into each helix item
         * @member {Number} translateZ_=-2300
         * @reactive
         */
        translateZ: -2300
    }

    /**
     * Triggered after the country config got changed.
     * We need to distinguish between manual view-based selections (like keynav or clicks) and
     * programmatic selections that originate from other widgets (like the combobox or hash change).
     * If the change is external, we update the selection and trigger the rotation animation ("fireworks").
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
                me.onKeyDownSpace(null);
            }
        }
    }

    /**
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
     * @returns {String}
     */
    getCloneTransform() {
        let me         = this,
            translateX = (me.offsetWidth  - 2800) / 6,
            translateY = (me.offsetHeight - 2700) / 6,
            translateZ = 100400 + me.perspective / 1.5;

        return 'matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,'+translateX+','+translateY+','+translateZ+',1)';
    }

    /**
     * @param {String} vnodeId
     * @returns {String}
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
}

export default Neo.setupClass(CountryHelix);
