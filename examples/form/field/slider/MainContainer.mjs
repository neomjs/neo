import Button                from '../../../../src/button/Base.mjs';
import CheckBox              from '../../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../../ConfigurationViewport.mjs';
import Container             from '../../../../src/container/Base.mjs';
import FormContainer         from '../../../../src/form/Container.mjs';
import NumberField           from '../../../../src/form/field/Number.mjs';
import Radio                 from '../../../../src/form/field/Radio.mjs';
import SliderField           from '../../../../src/form/field/Slider.mjs';
import TextField             from '../../../../src/form/field/Text.mjs';

/**
 * @summary Interactive workbench and live `Neo.form.Container` integration demo for `Neo.form.field.Slider`.
 *
 * Wraps the configurable `volume` slider field and a companion dual-thumb `budget` range field inside
 * a `Neo.form.Container` stage panel with Validate, Clear volume, and Reset form actions plus a live
 * readout of `getValues()`, `Any field dirty` (`fields.some(field => field.isDirty)`), and `isValid()`.
 *
 * @class Neo.examples.form.field.slider.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 * @see Neo.form.field.Slider
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.form.field.slider.MainContainer'
         * @protected
         */
        className: 'Neo.examples.form.field.slider.MainContainer',
        /**
         * @member {String[]} cls=['neo-examples-form-field-slider']
         */
        cls: ['neo-examples-form-field-slider'],
        /**
         * Display title shown in the workbench stage header (`'Slider field'`).
         * @member {String} componentName
         */
        componentName: 'Slider field',
        /**
         * @member {Number} configItemLabelWidth=120
         */
        configItemLabelWidth: 120,
        /**
         * @member {Number} configItemWidth=240
         */
        configItemWidth: 240,
        /**
         * Promotes the stage body container to a `Neo.form.Container` wrapping both fields.
         * @member {Object} exampleContainerConfig={module:Neo.form.Container,reference:'example-form'}
         * @protected
         */
        exampleContainerConfig: {
            module   : FormContainer,
            reference: 'example-form'
        }
    }

    /**
     * @summary Builds inspector controls bound to the primary `Neo.form.field.Slider`.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me    = this,
            field = me.exampleComponent;

        return [{
            module   : TextField,
            labelText: 'labelText',
            listeners: {change: me.onConfigChange.bind(me, 'labelText')},
            value    : field.labelText
        },
        ...me.createRadioGroup({config: 'labelPosition', values: ['left', 'top']}),
        {
            module   : NumberField,
            labelText: 'labelWidth',
            listeners: {change: me.onConfigChange.bind(me, 'labelWidth')},
            maxValue : 220,
            minValue : 60,
            stepSize : 10,
            style    : {marginTop: '10px'},
            value    : field.labelWidth
        }, {
            module   : CheckBox,
            checked  : field.hideLabel,
            labelText: 'hideLabel',
            listeners: {change: me.onConfigChange.bind(me, 'hideLabel')},
            style    : {marginTop: '10px'}
        }, {
            module   : CheckBox,
            checked  : field.required,
            labelText: 'required',
            listeners: {change: me.onRequiredChange.bind(me)}
        }, {
            module   : CheckBox,
            checked  : field.readOnly,
            labelText: 'readOnly',
            listeners: {change: me.onConfigChange.bind(me, 'readOnly')}
        }, {
            module   : CheckBox,
            checked  : field.disabled,
            labelText: 'disabled',
            listeners: {change: me.onConfigChange.bind(me, 'disabled')}
        },
        ...me.createRadioGroup({config: 'snapMode', values: ['continuous', 'step', 'release']}),
        ...me.createRadioGroup({
            config      : 'tooltipMode',
            currentValue: field.sliderConfig?.tooltipMode || 'active',
            onSelect    : mode => {
                me.onTooltipModeChange(mode)
            },
            values      : ['never', 'active', 'always']
        })]
    }

    /**
     * @summary Creates the primary configurable `Neo.form.field.Slider`.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module      : SliderField,
            labelText   : 'Volume',
            labelWidth  : 120,
            maxValue    : 100,
            minValue    : 0,
            name        : 'volume',
            sliderConfig: {tooltipMode: 'active'},
            step        : 5,
            value       : 40
        }
    }

    /**
     * @summary Generates a mutually-exclusive inspector radio group.
     * @param {Object}        data
     * @param {String}        data.config
     * @param {String|null}   [data.currentValue=null]
     * @param {Function|null} [data.onSelect=null]
     * @param {String[]}      data.values
     * @returns {Object[]}
     * @protected
     */
    createRadioGroup({config, currentValue=null, onSelect=null, values}={}) {
        let me       = this,
            selected = currentValue ?? me.exampleComponent[config];

        return values.map((val, index) => ({
            module        : Radio,
            checked       : selected === val,
            hideValueLabel: false,
            labelText     : index === 0 ? config : '',
            listeners     : {change: ({value}) => {
                if (onSelect) {
                    value && onSelect(val)
                } else {
                    me.onRadioChange(config, val, {value})
                }
            }},
            name      : config,
            style     : index === 0 ? {marginTop: '10px'} : null,
            valueLabel: val
        }))
    }

    /**
     * @summary Builds the companion dual-thumb range field, form actions, and live form-state readout.
     * @returns {Object[]}
     */
    createStageItems() {
        let me = this;

        return [{
            module      : SliderField,
            labelText   : 'Budget range',
            labelWidth  : 120,
            listeners   : {change: me.refreshFormState, scope: me},
            maxValue    : 500,
            minValue    : 0,
            name        : 'budget',
            reference   : 'budget-field',
            sliderConfig: {minDistance: 50, tooltipFormatter: ({value}) => `$${value}`, tooltipMode: 'active'},
            step        : 25,
            value       : [100, 350]
        }, {
            module: Container,
            cls   : ['neo-sliderfield-actions'],
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module : Button,
                handler: me.onValidateForm.bind(me),
                text   : 'Validate'
            }, {
                module : Button,
                handler: me.onClearVolume.bind(me),
                text   : 'Clear volume'
            }, {
                module : Button,
                handler: me.onResetForm.bind(me),
                text   : 'Reset form'
            }]
        }, {
            module   : Container,
            cls      : ['neo-sliderfield-state'],
            layout   : {ntype: 'vbox', align: 'stretch'},
            reference: 'form-state-panel',
            items    : [{
                ntype: 'label',
                cls  : ['neo-sliderfield-state-title'],
                text : 'Form container state'
            }, {
                ntype    : 'component',
                cls      : ['neo-sliderfield-state-rows'],
                reference: 'form-state-readout',
                vdom     : {cn: [
                    {cls: ['neo-sliderfield-state-row'], cn: [
                        {cls: ['neo-sliderfield-state-key'], tag: 'span', text: 'getValues()'},
                        {cls: ['neo-sliderfield-state-val'], 'data-state': 'values', tag: 'code', text: '{"volume":40,"budget":[100,350]}'}
                    ]},
                    {cls: ['neo-sliderfield-state-row'], cn: [
                        {cls: ['neo-sliderfield-state-key'], tag: 'span', text: 'Any field dirty'},
                        {cls: ['neo-sliderfield-state-val'], 'data-state': 'dirty', tag: 'code', text: 'false'}
                    ]},
                    {cls: ['neo-sliderfield-state-row'], cn: [
                        {cls: ['neo-sliderfield-state-key'], tag: 'span', text: 'isValid()'},
                        {cls: ['neo-sliderfield-state-val'], 'data-state': 'valid', tag: 'code', text: 'true'}
                    ]}
                ]}
            }]
        }]
    }

    /**
     * @summary Clears `volume` to `null` to demonstrate unset & required validation states.
     * @returns {Promise<void>}
     */
    async onClearVolume() {
        this.exampleComponent.value = null;
        await this.refreshFormState()
    }

    /**
     * @summary Syncs the initial form readout once mounted.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.exampleComponent.on('change', me.refreshFormState, me);
        me.down({reference: 'example-form'})?.on('mounted', () => me.refreshFormState(), me, {once: true})
    }

    /**
     * @summary Updates `required` on the primary field and refreshes the live form-state readout.
     * @param {Object} opts
     */
    onRequiredChange(opts) {
        this.onConfigChange('required', opts);
        this.refreshFormState()
    }

    /**
     * @summary Restores both form fields and inspector controls to initial defaults.
     * @returns {Promise<void>}
     */
    async onReset() {
        let me   = this,
            form = me.down({reference: 'example-form'});

        me.exampleComponent.sliderConfig = {tooltipMode: 'active'};
        super.onReset();
        await form?.reset({budget: [100, 350], volume: 40});
        await me.refreshFormState()
    }

    /**
     * @summary Resets both fields inside the form container to their initial values and clears errors.
     * @returns {Promise<void>}
     */
    async onResetForm() {
        let me   = this,
            form = me.down({reference: 'example-form'});

        await form?.reset({budget: [100, 350], volume: 40});
        await me.refreshFormState();
        me.updateCodeView();
        me.syncUrlState()
    }

    /**
     * @summary Forwards `tooltipMode` changes into `sliderConfig` on the primary slider field.
     * @param {String} mode
     */
    onTooltipModeChange(mode) {
        let me = this;

        me.exampleComponent.sliderConfig = {...me.exampleComponent.sliderConfig, tooltipMode: mode};
        me.updateCodeView();
        me.syncUrlState()
    }

    /**
     * @summary Runs explicit non-silent validation across all form fields and updates the readout.
     * @returns {Promise<void>}
     */
    async onValidateForm() {
        let me   = this,
            form = me.down({reference: 'example-form'});

        await form?.validate();
        await me.refreshFormState()
    }

    /**
     * @summary Queries `getValues()`, per-field `isDirty` aggregate, and `isValid()` from the form container and updates the readout.
     * @returns {Promise<void>}
     */
    async refreshFormState() {
        let me      = this,
            form    = me.down({reference: 'example-form'}),
            readout = me.down({reference: 'form-state-readout'});

        if (!form || !readout || me.isDestroyed) {
            return
        }

        let [fields, valid, values] = await Promise.all([
                form.getFields(),
                form.isValid(),
                form.getValues()
            ]),
            dirty = fields.some(field => field.isDirty),
            rows  = readout.vdom.cn;

        rows[0].cn[1].text = JSON.stringify(values);
        rows[1].cn[1].text = String(dirty);
        rows[2].cn[1].text = String(valid);
        readout.update()
    }
}

export default Neo.setupClass(MainContainer);
