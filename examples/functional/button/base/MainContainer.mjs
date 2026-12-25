import CheckBox              from '../../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../../ConfigurationViewport.mjs';
import FunctionalButton      from '../../../../src/functional/button/Base.mjs';
import NumberField           from '../../../../src/form/field/Number.mjs';
import Radio                 from '../../../../src/form/field/Radio.mjs';
import TextField             from '../../../../src/form/field/Text.mjs';

/**
 * @summary Workbench for {@link Neo.functional.button.Base} where clicks increment the button's badge counter.
 * @class Neo.examples.functional.button.base.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        className           : 'Neo.examples.functional.button.base.MainContainer',
        configItemLabelWidth: 160,
        configItemWidth     : 280,
        layout              : {ntype: 'hbox', align: 'stretch'}
    }

    /**
     * @summary Builds inspector controls for badge, icon, ripple, state, and text configs.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module        : Radio,
            checked       : me.exampleComponent.badgePosition === 'bottom-end',
            hideValueLabel: false,
            labelText     : 'badgePosition',
            listeners     : {change: me.onRadioChange.bind(me, 'badgePosition', 'bottom-end')},
            name          : 'badgePosition',
            valueLabel    : 'bottom-end'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.badgePosition === 'bottom-start',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'badgePosition', 'bottom-start')},
            name          : 'badgePosition',
            valueLabel    : 'bottom-start'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.badgePosition === 'top-end',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'badgePosition', 'top-end')},
            name          : 'badgePosition',
            valueLabel    : 'top-end'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.badgePosition === 'top-start',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'badgePosition', 'top-start')},
            name          : 'badgePosition',
            valueLabel    : 'top-start'
        }, {
            module   : TextField,
            labelText: 'badgeText',
            listeners: {change: me.onConfigChange.bind(me, 'badgeText')},
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.badgeText
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.disabled,
            labelText: 'disabled',
            listeners: {change: me.onConfigChange.bind(me, 'disabled')},
            style    : {marginTop: '10px'}
        }, {
            module   : TextField, // todo: selectField with options
            labelText: 'iconCls',
            listeners: {change: me.onConfigChange.bind(me, 'iconCls')},
            value    : me.exampleComponent.iconCls
        }, {
            module   : TextField, // todo: colorPickerField
            clearable: true,
            labelText: 'iconColor',
            listeners: {change: me.onConfigChange.bind(me, 'iconColor')},
            value    : me.exampleComponent.iconColor
        }, {
            module        : Radio,
            checked       : me.exampleComponent.iconPosition === 'start',
            hideValueLabel: false,
            labelText     : 'iconPosition',
            listeners     : {change: me.onRadioChange.bind(me, 'iconPosition', 'start')},
            name          : 'iconPosition',
            style         : {marginTop: '10px'},
            valueLabel    : 'start'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.iconPosition === 'end',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'iconPosition', 'end')},
            name          : 'iconPosition',
            valueLabel    : 'end'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.iconPosition === 'top',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'iconPosition', 'top')},
            name          : 'iconPosition',
            valueLabel    : 'top'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.iconPosition === 'bottom',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'iconPosition', 'bottom')},
            name          : 'iconPosition',
            valueLabel    : 'bottom'
        }, {
            module   : NumberField,
            clearable: true,
            labelText: 'rippleEffectDuration',
            listeners: {change: me.onConfigChange.bind(me, 'rippleEffectDuration')},
            maxValue : 5000,
            minValue : 100,
            stepSize : 100,
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.rippleEffectDuration
        }, {
            module   : TextField,
            clearable: true,
            labelText: 'text',
            listeners: {change: me.onConfigChange.bind(me, 'text')},
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.text
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.useRippleEffect,
            labelText: 'useRippleEffect',
            listeners: {change: me.onConfigChange.bind(me, 'useRippleEffect')},
            style    : {marginTop: '10px'}
        }]
    }

    /**
     * @summary Returns the `Neo.functional.button.Base` config that increments `badgeText` on each click.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module   : FunctionalButton,
            badgeText: '0',
            flex     : 'none',
            handler  : ({component}) => {component.badgeText = String((Number.parseInt(component.badgeText, 10) || 0) + 1)},
            iconCls  : 'fa fa-home',
            text     : 'Hello World'
        }
    }

    /**
     * @summary Keeps the inspector's `badgeText` control in step with the clicks the button counts.
     */
    onConstructed() {
        super.onConstructed();

        let me    = this,
            field = me.down({labelText: 'badgeText'});

        me.observeConfig(me.exampleComponent, 'badgeText', value => {field.value = value})
    }
}

export default Neo.setupClass(MainContainer);
