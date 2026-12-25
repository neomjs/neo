import Container from '../container/Base.mjs';
import Radio     from '../form/field/Radio.mjs';

/**
 * @summary Three-state radio filter field (`true`, `false`, or unset) for boolean columns.
 * @class Neo.filter.BooleanContainer
 * @extends Neo.container.Base
 */
class BooleanContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.filter.BooleanContainer'
         * @protected
         */
        className: 'Neo.filter.BooleanContainer',
        /**
         * @member {String} ntype='filter-booleancontainer'
         * @protected
         */
        ntype: 'filter-booleancontainer',
        /**
         * @member {String[]} baseCls=['neo-filter-booleancontainer']
         */
        baseCls: ['neo-filter-booleancontainer'],
        /**
         * @member {Object} layout={ntype:'hbox',align:'center'}
         * @reactive
         */
        layout: {ntype: 'hbox', align: 'center'},
        /**
         * Pass config to the Radio Fields
         * @member {Object|null} radioConfig=null
         */
        radioConfig: null,
        /**
         * @member {Boolean|null} value_=null
         * @reactive
         */
        value_: null
    }

    /**
     * Triggered after the value config got changed
     * @param {Boolean|null} value
     * @param {Boolean|null} oldValue
     */
    afterSetValue(value, oldValue) {
        let me = this;

        me.projectValue(value);

        if (oldValue !== undefined) {
            me.fire('change', {
                component: me,
                oldValue,
                value
            })
        }
    }

    /**
     *
     */
    createItems() {
        let me       = this,
            defaults = {
                module        : Radio,
                hideLabel     : true,
                hideValueLabel: false,
                listeners     : {change: me.onRadioChange, scope: me},
                name          : me.id
            };

        me.items = [{
            ...defaults,
            checked   : me.value === true,
            fieldValue: true,
            valueLabel: {tag: 'i', cls: ['fa', 'fa-check']},
            ...me.radioConfig
        }, {
            ...defaults,
            checked   : me.value === false,
            fieldValue: false,
            valueLabel: {tag: 'i', cls: ['fa', 'fa-times']},
            ...me.radioConfig
        }, {
            ...defaults,
            checked   : me.value === null,
            fieldValue: null,
            valueLabel: [{tag: 'i', cls: ['fa', 'fa-check']}, {tag: 'i', cls: ['fa', 'fa-times'], style: {marginLeft: '5px'}}],
            ...me.radioConfig
        }];

        super.createItems()
    }

    /**
     * @param {Object} data
     */
    onRadioChange(data) {
        if (data.value) {
            this.value = data.component.fieldValue
        }
    }

    /**
     * @summary Checks the radio standing for the container's value without echoing a radio change. A value set in
     * code (a reset, or `plugin.HeaderFilter#syncField`) shows like a click; the group unchecks the other radios.
     * @param {Boolean|null} value
     */
    projectValue(value) {
        let radio = this.items?.find(item => item?.isConstructed && item.fieldValue === value),
            suspended;

        if (radio) {
            suspended           = radio.suspendEvents;
            radio.suspendEvents = true;

            try {
                radio.checked = true
            } finally {
                radio.suspendEvents = suspended
            }
        }
    }
}

/**
 * Fires after the filter value changed and the matching radio was projected, by user interaction or by code.
 * @event change
 * @param {Object}                      data
 * @param {Neo.filter.BooleanContainer} data.component This filter field
 * @param {Boolean|null}                data.oldValue  The previous filter value
 * @param {Boolean|null}                data.value     The new filter value
 */

export default Neo.setupClass(BooleanContainer);
