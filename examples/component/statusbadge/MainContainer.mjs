import CheckBox              from '../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import NumberField           from '../../../src/form/field/Number.mjs';
import Radio                 from '../../../src/form/field/Radio.mjs';
import StatusBadge           from '../../../src/component/StatusBadge.mjs';
import TextField             from '../../../src/form/field/Text.mjs';

/**
 * @summary Interactive workbench demonstrating generic `Neo.component.StatusBadge` configs and custom states.
 *
 * @class Neo.examples.component.statusbadge.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.statusbadge.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.statusbadge.MainContainer',
        /**
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {Number} configItemLabelWidth=120
         */
        configItemLabelWidth: 120,
        /**
         * @member {Number} configItemWidth=250
         */
        configItemWidth: 250,
        /**
         * @member {Object} layout={ntype:'hbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'hbox', align: 'stretch'}
    }

    /**
     * @summary Builds interactive configuration controls for the generic StatusBadge API.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : NumberField,
            clearable: true,
            labelText: 'height',
            listeners: {change: me.onConfigChange.bind(me, 'height')},
            maxValue : 100,
            minValue : 20,
            stepSize : 2,
            value    : me.exampleComponent.height
        }, {
            module   : NumberField,
            clearable: true,
            labelText: 'width',
            listeners: {change: me.onConfigChange.bind(me, 'width')},
            maxValue : 300,
            minValue : 100,
            stepSize : 5,
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.width
        }, {
            module         : TextField,
            clearable      : true,
            labelText      : 'text',
            listeners      : {change: me.onNullableConfigChange.bind(me, 'text')},
            placeholderText: 'Preset fallback',
            style          : {marginTop: '20px'},
            value          : me.exampleComponent.text
        }, {
            module         : TextField,
            clearable      : true,
            labelText      : 'iconCls',
            listeners      : {change: me.onNullableConfigChange.bind(me, 'iconCls')},
            placeholderText: 'Preset fallback',
            style          : {marginTop: '10px'},
            value          : me.exampleComponent.iconCls
        }, {
            module         : TextField,
            clearable      : true,
            labelText      : 'trailingIconCls',
            listeners      : {change: me.onNullableConfigChange.bind(me, 'trailingIconCls')},
            placeholderText: 'e.g. fa fa-arrow-right',
            style          : {marginTop: '10px'},
            value          : me.exampleComponent.trailingIconCls
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.iconCls === false,
            labelText: 'hide icon',
            listeners: {change: me.onHideIconChange.bind(me)},
            style    : {marginTop: '10px'}
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'alert',
            hideValueLabel: false,
            labelText     : 'state',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'alert')},
            name          : 'state',
            style         : {marginTop: '20px'},
            valueLabel    : 'alert'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'error',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'error')},
            name          : 'state',
            valueLabel    : 'error'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'info',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'info')},
            name          : 'state',
            valueLabel    : 'info'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'neutral',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'neutral')},
            name          : 'state',
            valueLabel    : 'neutral'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'success',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'success')},
            name          : 'state',
            valueLabel    : 'success'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.state === 'pending',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'state', 'pending')},
            name          : 'state',
            valueLabel    : 'pending (custom)'
        }]
    }

    /**
     * @summary Returns the `Neo.component.StatusBadge` config with one custom `pending` preset merged onto defaults.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module: StatusBadge,
            height: 30,
            state : 'info',
            states: {
                pending: {iconCls: 'fa fa-clock', text: 'Pending'}
            }
        }
    }

    /**
     * @summary Toggles leading icon suppression (`false`) vs active-state preset restoration (`null`).
     * @param {Object} data
     */
    onHideIconChange(data) {
        this.exampleComponent.iconCls = data.value ? false : null
    }

    /**
     * @summary Maps cleared text-field values back to `null` so preset fallbacks restore cleanly.
     * @param {String} config
     * @param {Object} data
     */
    onNullableConfigChange(config, data) {
        this.exampleComponent[config] = data.value || null
    }
}

export default Neo.setupClass(MainContainer);
