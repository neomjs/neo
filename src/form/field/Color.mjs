import ColorList from '../../list/Color.mjs'
import ComboBox  from './ComboBox.mjs';
import VDomUtil  from '../../util/VDom.mjs';

/**
 * @summary A combo box for picking a color, with a swatch in each option and in front of the input.
 *
 * Give it a `store` whose model has the field which {@link #colorField} names (default `name`). {@link #colorFormatter}
 * can turn its value into another CSS color, such as a theme variable.
 * @class Neo.form.field.Color
 * @extends Neo.form.field.ComboBox
 */
class Color extends ComboBox {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Color'
         * @protected
         */
        className: 'Neo.form.field.Color',
        /**
         * @member {String} ntype='colorfield'
         * @protected
         */
        ntype: 'colorfield',
        /**
         * @member {String[]} baseCls=['neo-colorfield','neo-combobox','neo-pickerfield','neo-textfield']
         */
        baseCls: ['neo-colorfield', 'neo-combobox', 'neo-pickerfield', 'neo-textfield'],
        /**
         * The data.Model field which contains the color value
         * @member {String} colorField='name'
         */
        colorField: 'name',
        /**
         * Override the formatter to apply a custom background-color styling.
         * E.g. using CSS vars for different themes
         * @member {Function} colorFormatter=(scope,data)=>data[scope.colorField]
         */
        colorFormatter: (scope,data) => data[scope.colorField],
        /**
         * @member {Object|null} listConfig
         */
        listConfig: {
            module            : ColorList,
            colorField        : '@config:colorField',
            colorFormatter    : '@config:colorFormatter',
            silentSelectUpdate: true
        }
    }

    /**
     * @summary Prepends the swatch indicator node into the input wrapper when present.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me           = this,
            inputWrapper = VDomUtil.find(me.vdom, me.getInputWrapperId());

        if (inputWrapper) {
            inputWrapper.vdom.cn.unshift({
                cls  : 'neo-color',
                id   : me.getColorIndicatorId(),
                style: {
                    backgroundColor: me.getColor()
                }
            });

            me.update()
        }
    }

    /**
     * @summary Updates the color swatch indicator and keeps the picker list selection aligned with `value`.
     * @param {Object|Number|String|null} value
     * @param {Object|Number|String|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me             = this,
            colorIndicator = VDomUtil.find(me.vdom, me.getColorIndicatorId())?.vdom;

        if (colorIndicator) {
            colorIndicator.style.backgroundColor = me.getColor()
        }

        // the super call will trigger the vdom update and sync selectionModel while pickerIsMounted
        super.afterSetValue(value, oldValue);

        !me.pickerIsMounted && me.syncPickerSelection(value, true);

        if (!(Neo.isRecord(value) || Neo.isObject(value)) && me.list?.store) {
            me.list.createItems(!me.pickerIsMounted)
        }
    }

    /**
     * @returns {String}
     */
    getColor() {
        let me                  = this,
            {inputValue, value} = me;

        return value ? me.colorFormatter(me, value) : me.forceSelection ? null : inputValue
    }

    /**
     * @returns {String}
     */
    getColorIndicatorId() {
        return `${this.id}__color-indicator`
    }

    /**
     * @summary Refreshes the last list item VDOM after navigation passes the end of the list.
     * @protected
     */
    onSelectPostLastItem() {
        let {list} = this,
            index  = list?.store ? list.store.getCount() - 1 : -1;

        if (index >= 0 && list.vdom?.cn) {
            list.vdom.cn[index] = list.createItem(list.store.getAt(index), index);
            list.update()
        }
    }

    /**
     * @summary Refreshes the first list item VDOM after navigation precedes the start of the list.
     * @protected
     */
    onSelectPreFirstItem() {
        let {list} = this;

        if (list?.store?.getCount() > 0 && list.vdom?.cn) {
            list.vdom.cn[0] = list.createItem(list.store.getAt(0), 0);
            list.update()
        }
    }
}

export default Neo.setupClass(Color);
