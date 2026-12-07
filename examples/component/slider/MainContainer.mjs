import CheckBox              from '../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Container             from '../../../src/container/Base.mjs';
import NumberField           from '../../../src/form/field/Number.mjs';
import Radio                 from '../../../src/form/field/Radio.mjs';
import Slider                from '../../../src/component/Slider.mjs';

/**
 * @summary Interactive workbench and live showcase for `Neo.component.Slider`.
 *
 * Pairs a configurable primary `Neo.component.Slider` and live `drag` (`rawValue`) vs `change`
 * (`value`) readout with three compact showcase cards: an anchored dual-thumb range slider, a
 * vertical 3-band EQ fader rack, and a color hue slider using a structured VDOM `tooltipFormatter`.
 *
 * @class Neo.examples.component.slider.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 * @see Neo.component.Slider
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.slider.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.slider.MainContainer',
        /**
         * @member {String[]} cls=['neo-examples-component-slider']
         */
        cls: ['neo-examples-component-slider'],
        /**
         * @member {String} componentName='Slider'
         */
        componentName: 'Slider',
        /**
         * @member {Number} configItemLabelWidth=130
         */
        configItemLabelWidth: 130,
        /**
         * @member {Number} configItemWidth=250
         */
        configItemWidth: 250
    }

    /**
     * @summary Builds inspector controls bound to the primary `Neo.component.Slider`.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me      = this,
            slider  = me.exampleComponent,
            numbers = [
                ['minValue', -100, 90, 5],
                ['maxValue', 10, 500, 10],
                ['step', 1, 50, 1]
            ];

        return [
            ...numbers.map(([labelText, minValue, maxValue, stepSize]) => ({
                module   : NumberField,
                labelText,
                listeners: {change: me.onConfigChange.bind(me, labelText)},
                maxValue,
                minValue,
                stepSize,
                value    : slider[labelText]
            })),
            ...me.createRadioGroup('snapMode', ['continuous', 'step', 'release']),
            ...me.createRadioGroup('orientation', ['horizontal', 'vertical']),
            ...me.createRadioGroup('tooltipMode', ['never', 'active', 'always']),
            ...me.createRadioGroup('tooltipPosition', [null, 'top', 'bottom', 'left', 'right']),
            ...['showFill', 'disabled', 'readOnly'].map((cfg, index) => ({
                module   : CheckBox,
                checked  : slider[cfg],
                labelText: cfg,
                listeners: {change: me.onConfigChange.bind(me, cfg)},
                style    : index === 0 ? {marginTop: '10px'} : null
            })), {
                module   : CheckBox,
                checked  : Boolean(slider.marks),
                labelText: 'marks',
                listeners: {change: me.onMarksToggle.bind(me)},
                name     : 'marks'
            }, {
                module   : CheckBox,
                checked  : Array.isArray(slider.value),
                labelText: 'dualThumb',
                listeners: {change: me.onDualThumbToggle.bind(me)},
                reference: 'dual-thumb-toggle'
            }
        ]
    }

    /**
     * @summary Creates the primary configurable `Neo.component.Slider`.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module     : Slider,
            ariaLabel  : 'Primary slider',
            marks      : [0, 25, 50, 75, 100],
            maxValue   : 100,
            minValue   : 0,
            step       : 5,
            tooltipMode: 'active',
            value      : 40
        }
    }

    /**
     * @summary Generates a mutually-exclusive inspector radio group bound to an enum config.
     * @param {String}   config
     * @param {String[]} values
     * @returns {Object[]}
     * @protected
     */
    createRadioGroup(config, values) {
        let me = this;

        return values.map((val, index) => ({
            module        : Radio,
            checked       : me.exampleComponent[config] === val,
            hideValueLabel: false,
            labelText     : index === 0 ? config : '',
            listeners     : {change: me.onRadioChange.bind(me, config, val)},
            name          : config,
            style         : index === 0 ? {marginTop: '10px'} : null,
            valueLabel    : val ?? 'auto'
        }))
    }

    /**
     * @summary Builds the live drag/change readout bar and 3-card showcase strip below the primary slider.
     * @returns {Object[]}
     */
    createStageItems() {
        let eqBands = [{label: 'Low', value: 4}, {label: 'Mid', value: -2}, {label: 'High', value: 6}];

        return [{
            module   : Container,
            cls      : ['neo-slider-readout'],
            layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            reference: 'event-readout',

            items: [{
                ntype: 'component',
                cls  : ['neo-slider-readout-item'],
                vdom : {cn: [
                    {cls: ['neo-slider-readout-label'], tag: 'span', text: 'Drag rawValue'},
                    {cls: ['neo-slider-readout-value'], 'data-readout': 'raw', tag: 'span', text: '40'}
                ]}
            }, {
                ntype: 'component',
                cls  : ['neo-slider-readout-item'],
                vdom : {cn: [
                    {cls: ['neo-slider-readout-label'], tag: 'span', text: 'Committed value'},
                    {cls: ['neo-slider-readout-value'], 'data-readout': 'committed', tag: 'span', text: '40'}
                ]}
            }]
        }, {
            module: Container,
            cls   : ['neo-slider-showcase'],
            layout: 'base',

            items: [{
                module: Container,
                cls   : ['neo-slider-card'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [
                    {ntype: 'label', cls: ['neo-slider-card-title'], flex: 'none', text: 'Anchored Dual-Thumb Range'},
                    {ntype: 'label', cls: ['neo-slider-card-caption'], flex: 'none', text: 'release snap · anchored tooltip'},
                    {
                        module          : Slider,
                        ariaLabel       : 'Sweep range',
                        marks           : [{label: '0°', value: 0}, {label: '30°', value: 30}, {label: '60°', value: 60}, {label: '90°', value: 90}, {label: '120°', value: 120}],
                        maxValue        : 120,
                        minDistance     : 10,
                        minValue        : 0,
                        reference       : 'sweep-slider',
                        snapMode        : 'release',
                        step            : 10,
                        tooltipConfig   : {align: 'b-t', anchor: true},
                        tooltipFormatter: ({rawValue}) => `${Math.round(rawValue)}°`,
                        value           : [20, 80]
                    }
                ]
            }, {
                module: Container,
                cls   : ['neo-slider-card'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [
                    {ntype: 'label', cls: ['neo-slider-card-title'], flex: 'none', text: 'Vertical Fader Rack'},
                    {ntype: 'label', cls: ['neo-slider-card-caption'], flex: 'none', text: '3-band EQ · right tooltip'},
                    {
                        module: Container,
                        cls   : ['neo-slider-eq-rack'],
                        layout: {ntype: 'hbox', align: 'end', pack: 'center'},
                        items : eqBands.map(({label, value}) => ({
                            module: Container,
                            cls   : ['neo-slider-eq-band'],
                            layout: {ntype: 'vbox', align: 'center'},
                            items : [{
                                module          : Slider,
                                ariaLabel       : label,
                                maxValue        : 12,
                                minValue        : -12,
                                orientation     : 'vertical',
                                step            : 1,
                                tooltipFormatter: ({value: val}) => `${val > 0 ? '+' : ''}${val} dB`,
                                tooltipMode     : 'active',
                                tooltipPosition : 'right',
                                value
                            }, {
                                ntype: 'label',
                                cls  : ['neo-slider-eq-label'],
                                text : label
                            }]
                        }))
                    }
                ]
            }, {
                module: Container,
                cls   : ['neo-slider-card'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [
                    {ntype: 'label', cls: ['neo-slider-card-title'], flex: 'none', text: 'Rich VDOM Tooltip'},
                    {ntype: 'label', cls: ['neo-slider-card-caption'], flex: 'none', text: 'Color hue · VDOM swatch'},
                    {
                        module          : Slider,
                        ariaLabel       : 'Accent hue',
                        maxValue        : 360,
                        minValue        : 0,
                        reference       : 'hue-slider',
                        tooltipFormatter: ({value}) => [
                            {cls: ['neo-slider-hue-swatch'], style: {backgroundColor: `hsl(${value}, 75%, 52%)`}, tag: 'span'},
                            {tag: 'span', text: `${value}°`}
                        ],
                        tooltipMode: 'always',
                        value      : 210
                    }
                ]
            }]
        }]
    }

    /**
     * @summary Formats scalar or dual-thumb slider values for the readout bar.
     * @param {Number|Number[]} value
     * @returns {String}
     * @protected
     */
    formatValue(value) {
        return Array.isArray(value)
            ? `[${value.map(v => Number.isInteger(v) ? v : v.toFixed(1)).join(', ')}]`
            : (Number.isInteger(value) ? String(value) : value.toFixed(1))
    }

    /**
     * @summary Subscribes to primary slider `change` and `drag` events for the live readout.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();

        me.exampleComponent.on({
            change: me.onPrimarySliderChange,
            drag  : me.onPrimarySliderDrag,
            scope : me
        })
    }

    /**
     * @summary Switches the primary slider between single-thumb (`40`) and dual-thumb (`[25, 75]`) mode.
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onDualThumbToggle({value}) {
        let me = this;

        me.exampleComponent.value = value ? [25, 75] : 40;
        me.updateReadout('raw', me.formatValue(me.exampleComponent.value));
        me.updateCodeView();
        me.syncUrlState()
    }

    /**
     * @summary Toggles predefined tick marks on the primary slider.
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onMarksToggle({value}) {
        let me = this;

        me.exampleComponent.marks = value ? [0, 25, 50, 75, 100] : false;
        me.updateCodeView();
        me.syncUrlState()
    }

    /**
     * @summary Updates the committed value readout on primary slider `change`.
     * @param {Object} data
     * @param {Number|Number[]} data.value
     */
    onPrimarySliderChange({value}) {
        this.updateReadout('committed', this.formatValue(value))
    }

    /**
     * @summary Updates the live `rawValue` readout during pointer drags.
     * @param {Object} data
     * @param {Number} data.rawValue
     */
    onPrimarySliderDrag({rawValue}) {
        this.updateReadout('raw', this.formatValue(rawValue))
    }

    /**
     * @summary Restores primary slider bounds, step, value, and live readouts alongside workbench reset.
     */
    onReset() {
        let me       = this,
            slider   = me.exampleComponent,
            defaults = me.createExampleComponent();

        super.onReset();

        slider.set({
            marks   : defaults.marks,
            maxValue: defaults.maxValue,
            minValue: defaults.minValue,
            step    : defaults.step
        });

        slider.value = defaults.value;

        let formatted = me.formatValue(slider.value);

        me.updateReadout('raw', formatted);
        me.updateReadout('committed', formatted);
        me.updateCodeView();
        me.syncUrlState()
    }

    /**
     * @summary Writes a formatted string into the raw or committed readout badge.
     * @param {String} kind
     * @param {String} text
     * @protected
     */
    updateReadout(kind, text) {
        let readout = this.down({reference: 'event-readout'}),
            index   = kind === 'raw' ? 0 : 1,
            badge   = readout?.items?.[index];

        if (badge) {
            badge.vdom.cn[1].text = text;
            badge.update()
        }
    }
}

export default Neo.setupClass(MainContainer);
