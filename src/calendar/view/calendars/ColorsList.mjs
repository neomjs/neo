import List from '../../../list/Base.mjs';

/**
 * @summary Color swatches to pick a calendar's color from.
 *
 * Setting {@link #value} to a color name such as `blue` selects its swatch, and a selection fires `change` with the
 * color record. {@link Neo.calendar.view.calendars.EditContainer} creates it.
 * @class Neo.calendar.view.calendars.ColorsList
 * @extends Neo.list.Base
 */
class ColorsList extends List {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.calendars.ColorsList'
         * @protected
         */
        className: 'Neo.calendar.view.calendars.ColorsList',
        /**
         * @member {String[]} baseCls=['neo-calendars-colors-list','neo-list']
         */
        baseCls: ['neo-calendars-colors-list', 'neo-list'],
        /**
         * @member {Object} bind
         */
        bind: {
            store: 'stores.colors'
        },
        /**
         * Set this to true in case a keyboard navigation should immediately select the focussed item
         * @member {Boolean} selectOnFocus=true
         */
        selectOnFocus: true,
        /**
         * @member {Boolean} useWrapperNode=false
         * @reactive
         */
        useWrapperNode: false,
        /**
         * The list gets used as a form field, so we are adjusting the selection based on this config
         * @member {String} value_=null
         * @reactive
         */
        value_: null,
        /**
         * Added a tabIndex to enable tabbing through the form
         * @member {Object} _vdom={tag:'ul',cn:[],tabIndex:'0'}
         */
        _vdom:
        {tag: 'ul', cn: [], tabIndex: '0'}
    }

    /**
     * @summary Syncs the swatch selection with `value`, deselecting when cleared or unmatched.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this,
            record;

        if (oldValue !== undefined && !me.disableSelection && me.store) {
            if (value) {
                record = me.store.find('name', value)[0];

                if (record) {
                    me.selectionModel?.select(me.getItemId(me.getRecordId(record)))
                } else {
                    me.selectionModel?.deselectAll()
                }
            } else {
                me.selectionModel?.deselectAll()
            }
        }
    }

    /**
     * Override this method for custom renderers
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|Object[]|String} Either a config object to assign to the item, a vdom cn array or a string.
     */
    createItemContent(record, index) {
        return {style: {
            backgroundColor: `var(--neo-event-${record.name}-color)`,
            color          : `var(--neo-event-${record.name}-color)` // needed for the box-shadow (CSS currentColor)
        }}
    }

    /**
     * @returns {Object}
     */
    getVdomRoot() {
        return this.vdom
    }

    /**
     * @returns {Object}
     */
    getVnodeRoot() {
        return this.vnode
    }

    /**
     * @summary Applies the initial `value` selection once construction and store binding complete.
     */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            {value} = me;

        value && me.afterSetValue(value, null)
    }

    /**
     * @summary Fires `change` with the selected color record when a valid list item is selected.
     * @param {String[]} items
     */
    onSelect(items) {
        let me     = this,
            itemId = items?.[0],
            record;

        if (!itemId || !me.store) {
            return
        }

        record = me.store.get(me.getItemRecordId(itemId));

        if (record) {
            me._value = record.name;
            me.fire('change', {
                record
            })
        }
    }
}

/**
 * Fires after a color swatch gets selected, by pointer, keyboard or the `value` config.
 * @event change
 * @param {Object}          data
 * @param {Neo.data.Record} data.record The selected color record
 */

export default Neo.setupClass(ColorsList);
