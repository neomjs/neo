import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';
import Field                     from './Base.mjs';
import NeoArray                  from '../../util/Array.mjs';
import SliderComponent           from '../../component/Slider.mjs';

/**
 * @summary Form field wrapper around {@link Neo.component.Slider} providing labels, validation,
 * dirty tracking, reset semantics, and `Neo.form.Container` integration.
 *
 * Wraps a single-thumb scalar or dual-thumb `[low, high]` {@link Neo.component.Slider} inside a
 * standard form field chrome while leaving unset fields (`value: null`) compatible with `required: true`
 * validation, `getValues()`, `setValues()`, `reset()`, and `fieldDefaults`.
 *
 * @class Neo.form.field.Slider
 * @extends Neo.form.field.Base
 */
class Slider extends Field {
    /**
     * Valid values for labelPosition
     * @member {String[]} labelPositions=['left','top']
     * @protected
     * @static
     */
    static labelPositions = ['left', 'top']
    /**
     * Config keys forwarded between the field and its wrapped `Neo.component.Slider`.
     * @member {String[]} sliderProxyConfigs=['marks','maxValue','minValue','orientation','snapMode','step']
     * @protected
     * @static
     */
    static sliderProxyConfigs = ['marks', 'maxValue', 'minValue', 'orientation', 'snapMode', 'step']

    static config = {
        /**
         * @member {String} className='Neo.form.field.Slider'
         * @protected
         */
        className: 'Neo.form.field.Slider',
        /**
         * @member {String} ntype='sliderfield'
         * @protected
         */
        ntype: 'sliderfield',
        /**
         * @member {String[]} baseCls=['neo-sliderfield']
         */
        baseCls: ['neo-sliderfield'],
        /**
         * Explicit or validation error message displayed below the slider.
         * @member {String|null} error_=null
         * @reactive
         */
        error_: null,
        /**
         * Positions the error message absolutely so it does not shift grid/flex form layouts.
         * @member {Boolean} errorPositionAbsolute_=false
         * @reactive
         */
        errorPositionAbsolute_: false,
        /**
         * Validation message shown when {@link #required} is `true` and the field has no value.
         * @member {String} errorTextRequired='Required'
         */
        errorTextRequired: 'Required',
        /**
         * Hides the label node and uses a string labelText as `aria-label` instead of `aria-labelledby` on the thumbs.
         * @member {Boolean} hideLabel_=false
         * @reactive
         */
        hideLabel_: false,
        /**
         * Base CSS class always retained on the label element.
         * @member {String[]} labelBaseCls=['neo-sliderfield-label']
         */
        labelBaseCls: ['neo-sliderfield-label'],
        /**
         * Additional CSS classes applied to the label element.
         * @member {String[]} labelCls_=[]
         * @reactive
         */
        labelCls_: [],
        /**
         * Placement of the label relative to the slider control: `'left'` or `'top'`.
         * @member {String} labelPosition_='left'
         * @reactive
         */
        labelPosition_: 'left',
        /**
         * Label text or VDOM content rendered beside or above the slider.
         * @member {Object|Object[]|String|null} labelText_=null
         * @reactive
         */
        labelText_: null,
        /**
         * Label width when {@link #labelPosition} is `'left'` (numbers default to `px`).
         * @member {Number|String} labelWidth_=150
         * @reactive
         */
        labelWidth_: 150,
        /**
         * Tick marks forwarded to the wrapped {@link Neo.component.Slider}.
         * @member {Boolean|Array<Number|Object>} marks_=false
         * @reactive
         */
        marks_: false,
        /**
         * Upper numeric bound forwarded to the wrapped {@link Neo.component.Slider}.
         * @member {Number} maxValue_=100
         * @reactive
         */
        maxValue_: 100,
        /**
         * Lower numeric bound forwarded to the wrapped {@link Neo.component.Slider}.
         * @member {Number} minValue_=0
         * @reactive
         */
        minValue_: 0,
        /**
         * Track orientation (`'horizontal'` or `'vertical'`) forwarded to the wrapped {@link Neo.component.Slider}.
         * @member {String} orientation_='horizontal'
         * @reactive
         */
        orientation_: 'horizontal',
        /**
         * Keeps thumbs focusable while blocking pointer and keyboard mutations.
         * @member {Boolean} readOnly_=false
         * @reactive
         */
        readOnly_: false,
        /**
         * Allows error text rendering when invalid.
         * @member {Boolean} showErrorTexts_=true
         * @reactive
         */
        showErrorTexts_: true,
        /**
         * Consumer config merged into the wrapped {@link Neo.component.Slider} via {@link #sliderDefaults}.
         * @member {Object|null} sliderConfig_=null
         * @reactive
         */
        sliderConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Class-level defaults for the wrapped {@link Neo.component.Slider} instance.
         * @member {Object} sliderDefaults_
         * @reactive
         */
        sliderDefaults_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module     : SliderComponent,
                [mergeFrom]: 'sliderConfig'
            }
        },
        /**
         * Drag quantization mode (`'step'`, `'continuous'`, or `'release'`) forwarded to the wrapped slider.
         * @member {String} snapMode_='step'
         * @reactive
         */
        snapMode_: 'step',
        /**
         * Step increment forwarded to the wrapped {@link Neo.component.Slider}.
         * @member {Number} step_=1
         * @reactive
         */
        step_: 1,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-sliderfield-body'], cn: [
                {tag: 'label', cls: ['neo-sliderfield-label']},
                {cls: ['neo-sliderfield-control'], cn: []}
            ]},
            {cls: ['neo-error-wrapper'], removeDom: true, cn: [
                {cls: ['neo-error']}
            ]}
        ]}
    }

    /**
     * Keeps initial required errors hidden until interaction or explicit validation.
     * @member {Boolean} clean=true
     */
    clean = true
    /**
     * Stores an explicitly assigned external/server error across `isValid()` checks until cleared or value changes.
     * @member {String|null} externalError=null
     * @protected
     */
    externalError = null
    /**
     * Tracks whether the wrapped slider declared an explicit `ariaLabel` or `ariaLabelledBy` via `sliderConfig`.
     * @member {Boolean} hasExplicitAriaLabel=false
     * @protected
     */
    hasExplicitAriaLabel = false
    /**
     * Guards `afterSetValue` during `reset()` so resetting does not mark the field dirty or unclean.
     * @member {Boolean} resetting=false
     * @protected
     */
    resetting = false
    /**
     * Wrapped {@link Neo.component.Slider} instance.
     * @member {Neo.component.Slider|null} slider=null
     * @protected
     */
    slider = null
    /**
     * Re-entrancy guard preventing feedback loops between `field.value` and `slider.value`.
     * @member {Boolean} syncingSlider=false
     * @protected
     */
    syncingSlider = false

    /**
     * @summary Instantiates the wrapped `Neo.component.Slider`, merges defaults/proxies, and wires label ARIA + events.
     * @param {Object} [config={}]
     */
    construct(config={}) {
        let explicitProxyKeys = new Set(
            Slider.sliderProxyConfigs.filter(key => Object.hasOwn(config, key) && config[key] !== undefined)
        );

        super.construct(config);

        let me            = this,
            sliderConfigs = [Neo.clone(me.sliderDefaults, true)];

        me.parseItemConfigs(sliderConfigs);

        let sliderCfg = sliderConfigs[0];

        delete sliderCfg[mergeFrom];

        me.hasExplicitAriaLabel = Boolean(sliderCfg.ariaLabel || sliderCfg.ariaLabelledBy);

        for (const key of Slider.sliderProxyConfigs) {
            if (explicitProxyKeys.has(key) || !Object.hasOwn(sliderCfg, key)) {
                sliderCfg[key] = me[key]
            }
        }

        Object.assign(sliderCfg, {
            appName : me.appName,
            disabled: me.disabled,
            id      : me.getSliderId(),
            parentId: me.id,
            readOnly: me.readOnly,
            windowId: me.windowId
        });

        let hasFieldValue  = me.value !== null && me.value !== undefined,
            hasSliderValue = Object.hasOwn(sliderCfg, 'value') && sliderCfg.value !== null && sliderCfg.value !== undefined;

        if (hasFieldValue) {
            sliderCfg.value = me.cloneValue(me.value)
        } else if (!hasSliderValue) {
            sliderCfg.value = me.minValue
        }

        me.slider = Neo.create(sliderCfg);

        if (hasFieldValue || hasSliderValue) {
            me._value               = me.cloneValue(me.slider.value);
            me.originalConfig.value = me.getSubmitValue()
        } else {
            me._value               = null;
            me.originalConfig.value = null
        }

        me.syncEmptyCls();

        me.slider.on({
            change : me.onSliderChange,
            dragEnd: me.onSliderDragEnd,
            scope  : me
        });

        me.addDomListeners([
            {
                click: {
                    fn   : me.onLabelClick,
                    id   : me.getLabelId(),
                    scope: me
                }
            },
            {
                keydown: me.onSliderKeyDown,
                scope  : me
            }
        ]);

        me.vdom.cn[0].cn[1].cn = [me.slider.createVdomReference()];

        me.syncSliderAria();

        if (me.error) {
            me.clean = false;
            me.updateError(me.error, true)
        }
    }

    /**
     * @summary Propagates application identity to the wrapped slider.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);
        this.slider && (this.slider.appName = value)
    }

    /**
     * @summary Propagates disabled state to the wrapped slider.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        super.afterSetDisabled(value, oldValue);
        this.slider && (this.slider.disabled = value)
    }

    /**
     * @summary Applies an externally assigned error message and updates slider ARIA validity.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetError(value, oldValue) {
        let me = this;

        if (oldValue !== undefined || value) {
            me.externalError = value
        }

        if (value && oldValue !== undefined) {
            me.clean = false
        }

        me.updateError(value)
    }

    /**
     * @summary Toggles absolute error positioning without changing layout geometry when hidden.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetErrorPositionAbsolute(value, oldValue) {
        let me  = this,
            cls = me.vdom.cn[1].cn[0].cls;

        NeoArray.toggle(cls, 'neo-absolute', Boolean(value));
        me.update()
    }

    /**
     * @summary Toggles label DOM presence, width, and slider `aria-labelledby` wiring.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHideLabel(value, oldValue) {
        let me      = this,
            labelEl = me.getLabelEl();

        labelEl.removeDom = value || !me.labelText;

        if (!value && me.labelPosition === 'left') {
            labelEl.width = me.labelWidth
        } else {
            delete labelEl.width
        }

        me.syncSliderAria();
        me.update()
    }

    /**
     * @summary Updates label CSS classes on the label node.
     * @param {String[]} value
     * @param {String[]} oldValue
     * @protected
     */
    afterSetLabelCls(value, oldValue) {
        let me  = this,
            cls = me.getLabelEl().cls;

        NeoArray.remove(cls, oldValue);
        NeoArray.add(cls, value);
        me.update()
    }

    /**
     * @summary Switches label layout between `'left'` and `'top'` and clears inline width on `'top'`.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLabelPosition(value, oldValue) {
        let me      = this,
            labelEl = me.getLabelEl();

        me.removeAddCls(oldValue ? `neo-label-${oldValue}` : null, `neo-label-${value}`);

        if (value === 'left' && !me.hideLabel) {
            labelEl.width = me.labelWidth
        } else {
            delete labelEl.width
        }

        me.update()
    }

    /**
     * @summary Updates label content, visibility, and automatic slider `aria-labelledby` linkage.
     * @param {Object|Object[]|String|null} value
     * @param {Object|Object[]|String|null} oldValue
     * @protected
     */
    afterSetLabelText(value, oldValue) {
        let me      = this,
            labelEl = me.getLabelEl();

        if (Neo.isString(value)) {
            labelEl.text = value;
            delete labelEl.cn
        } else if (value) {
            labelEl.cn = Array.isArray(value) ? value : [value];
            delete labelEl.text
        } else {
            delete labelEl.text;
            delete labelEl.cn
        }

        labelEl.removeDom = me.hideLabel || !value;

        me.syncSliderAria();
        me.update()
    }

    /**
     * @summary Updates the label width when {@link #labelPosition} is `'left'` and the label is visible.
     * @param {Number|String} value
     * @param {Number|String} oldValue
     * @protected
     */
    afterSetLabelWidth(value, oldValue) {
        let me      = this,
            labelEl = me.getLabelEl();

        if (!me.hideLabel && me.labelPosition === 'left') {
            labelEl.width = value;
            me.update()
        }
    }

    /**
     * @summary Forwards {@link #marks} updates to the wrapped slider.
     * @param {Boolean|Array<Number|Object>} value
     * @param {Boolean|Array<Number|Object>} oldValue
     * @protected
     */
    afterSetMarks(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('marks', value)
    }

    /**
     * @summary Forwards {@link #maxValue} updates and keeps {@link #value} aligned if clamped.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('maxValue', value)
    }

    /**
     * @summary Forwards {@link #minValue} updates and keeps {@link #value} aligned if clamped.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('minValue', value)
    }

    /**
     * @summary Propagates mounted state changes to the wrapped slider.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined && this.slider) {
            this.slider.mounted = value
        }
    }

    /**
     * @summary Forwards {@link #orientation} updates to the wrapped slider.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetOrientation(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('orientation', value)
    }

    /**
     * @summary Toggles `neo-readonly` and forwards {@link #readOnly} to the wrapped slider.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetReadOnly(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-readonly', value);
        me.cls = cls;
        me.slider && (me.slider.readOnly = value)
    }

    /**
     * @summary Re-validates to show or hide error text when {@link #showErrorTexts} changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowErrorTexts(value, oldValue) {
        oldValue !== undefined && this.validate(false)
    }

    /**
     * @summary Applies live {@link #sliderConfig} mutations onto the wrapped slider while preserving wrapper-owned interaction and identity state.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetSliderConfig(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && value && me.slider) {
            let sliderCfg   = {...value},
                touchesAria = Object.hasOwn(value, 'ariaLabel') || Object.hasOwn(value, 'ariaLabelledBy');

            delete sliderCfg.appName;
            delete sliderCfg.id;
            delete sliderCfg.parentId;
            delete sliderCfg.windowId;

            sliderCfg.disabled = me.disabled;
            sliderCfg.readOnly = me.readOnly;

            me.slider.set(sliderCfg);

            if (touchesAria) {
                me.hasExplicitAriaLabel = Boolean(me.slider.ariaLabel || me.slider.ariaLabelledBy);

                if (me.hasExplicitAriaLabel && !Object.hasOwn(value, 'ariaLabelledBy') && me.slider.ariaLabelledBy === me.getLabelId()) {
                    me.slider.ariaLabelledBy = null
                } else if (!me.hasExplicitAriaLabel) {
                    me.syncSliderAria()
                }
            }
        }
    }

    /**
     * @summary Forwards {@link #snapMode} updates and keeps {@link #value} aligned if snapped.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetSnapMode(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('snapMode', value)
    }

    /**
     * @summary Forwards {@link #step} updates and keeps {@link #value} aligned if snapped.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStep(value, oldValue) {
        oldValue !== undefined && this.syncSliderProxyConfig('step', value)
    }

    /**
     * @summary Validates and pushes programmatic field value writes into the wrapped slider without double-firing events.
     * Clears the wrapped slider to its deterministic resting endpoints when `value` becomes `null`.
     * @param {Number|Number[]|null} value
     * @param {Number|Number[]|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.externalError = null;

            if (!me.resetting) {
                me.clean = false;
                me.validate(true)
            }
        }

        me.syncEmptyCls();

        if (!me.syncingSlider && me.slider) {
            me.syncingSlider = true;

            try {
                me.slider.value = value !== null && value !== undefined
                    ? me.cloneValue(value)
                    : me.getClearedSliderValue()
            } finally {
                me.syncingSlider = false
            }
        }
    }

    /**
     * @summary Propagates window identity to the wrapped slider.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);
        this.slider && (this.slider.windowId = value)
    }

    /**
     * @summary Ensures {@link #labelBaseCls} stays present on {@link #labelCls}.
     * @param {String[]} value
     * @returns {String[]}
     * @protected
     */
    beforeSetLabelCls(value) {
        return NeoArray.union(value || [], this.labelBaseCls)
    }

    /**
     * @summary Validates {@link #labelPosition} against {@link Neo.form.field.Slider.labelPositions}.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetLabelPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'labelPosition')
    }

    /**
     * @summary Normalizes scalar and dual-thumb values via the wrapped slider while keeping `null` unset.
     * @param {Number|Number[]|null} value
     * @returns {Number|Number[]|null}
     * @protected
     */
    beforeSetValue(value) {
        let me = this;

        if (value === null || value === undefined) {
            return null
        }

        value = me.cloneValue(value);

        return me.slider ? me.slider.normalizeValue(value, me.slider.isStepped()) : value
    }

    /**
     * @summary Shallow-clones range arrays so caller, field, baseline, and slider never share array references.
     * @param {*} value
     * @returns {*}
     * @protected
     */
    cloneValue(value) {
        return Array.isArray(value) ? [...value] : value
    }

    /**
     * @summary Commits a user-selected slider value onto the field without re-entering the child slider setter.
     * @param {Number|Number[]} value
     * @protected
     */
    commitSliderValue(value) {
        let me = this;

        if (me.syncingSlider) {
            return
        }

        me.syncingSlider = true;

        try {
            me.clean = false;
            me.value = me.cloneValue(value)
        } finally {
            me.syncingSlider = false
        }
    }

    /**
     * @summary Detaches listeners and destroys the wrapped slider before destroying the field.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.slider?.un('change',  me.onSliderChange,  me);
        me.slider?.un('dragEnd', me.onSliderDragEnd, me);
        me.slider?.destroy();
        me.slider = null;

        super.destroy(...args)
    }

    /**
     * @summary Assigns deterministic DOM ids for the label and error message nodes.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let me = this;

        me.getLabelEl().id     = me.getLabelId();
        me.vdom.cn[1].cn[0].id = me.getErrorId()
    }

    /**
     * @summary Computes the deterministic resting value for the wrapped slider when the field value is `null`.
     * Scalar fields rest at `minValue`; dual-thumb ranges rest across the full normalized `[min, effectiveMax]` span.
     * @returns {Number|Number[]|null}
     * @protected
     */
    getClearedSliderValue() {
        let {slider} = this;

        if (!slider) {
            return null
        }

        let {max, min} = slider.getEffectiveRange();

        return slider.normalizeValue(slider.isRange() ? [min, max] : min, slider.isStepped())
    }

    /**
     * @summary Returns the stable DOM id for the error text node.
     * @returns {String}
     */
    getErrorId() {
        return `${this.id}__error`
    }

    /**
     * @summary Returns the `<label>` VDOM node.
     * @returns {Object}
     */
    getLabelEl() {
        return this.vdom.cn[0].cn[0]
    }

    /**
     * @summary Returns the stable DOM id for the `<label>` element.
     * @returns {String}
     */
    getLabelId() {
        return `${this.id}__label`
    }

    /**
     * @summary Returns the deterministic id assigned to the wrapped {@link Neo.component.Slider}.
     * @returns {String}
     */
    getSliderId() {
        return `${this.id}__slider`
    }

    /**
     * @summary Returns an isolated copy of the field value for form submission and dirty comparisons.
     * @returns {Number|Number[]|null}
     */
    getSubmitValue() {
        return this.cloneValue(this.value)
    }

    /**
     * @summary Checks field validity silently without forcing error display on a clean field.
     * @returns {Boolean}
     */
    isValid() {
        this.validate(true);

        return this.error ? false : super.isValid()
    }

    /**
     * @summary Focuses the primary slider thumb when the field label is clicked.
     * @protected
     */
    onLabelClick() {
        let me = this;

        me.slider && !me.disabled && me.slider.focus(me.slider.getThumbId(0))
    }

    /**
     * @summary Mirrors interactive or programmatic changes on the wrapped slider back onto the field.
     * @param {Object} data
     * @param {Number|Number[]} data.value
     * @protected
     */
    onSliderChange({value}) {
        this.commitSliderValue(value)
    }

    /**
     * @summary Commits the displayed slider value once when a pointer interaction ends without a numeric delta on an unset field.
     * @param {Object} data
     * @param {Number|Number[]} data.value
     * @protected
     */
    onSliderDragEnd({value}) {
        let me = this;

        if (!me.syncingSlider && !me.disabled && !me.readOnly && me.value === null) {
            me.commitSliderValue(value)
        }
    }

    /**
     * @summary Commits the displayed slider value once when an explicit slider navigation key leaves an unset field's numeric value unchanged (e.g. `Home` at minimum).
     * @param {Object} data
     * @protected
     */
    onSliderKeyDown(data) {
        let me = this;

        if (
            !me.syncingSlider &&
            !me.disabled &&
            !me.readOnly &&
            me.value === null &&
            me.slider &&
            SliderComponent.preventDefaultKeys.includes(data.key) &&
            me.slider.getThumbIndexFromEvent(data) !== null
        ) {
            me.commitSliderValue(me.slider.value)
        }
    }

    /**
     * @summary Resets the field to `value` (default `null`), clears errors, and updates the dirty baseline.
     * @param {Number|Number[]|null} [value=null]
     */
    reset(value=null) {
        let me         = this,
            oldValue   = me.value,
            resetValue = me.cloneValue(value);

        me.externalError = null;
        me.clean         = false;
        me.updateError(null, true);
        me.clean         = true;
        me.resetting     = true;

        try {
            super.reset(resetValue);
            me.originalConfig.value = me.getSubmitValue()
        } finally {
            me.resetting = false
        }

        if (Neo.isEqual(me.value, oldValue)) {
            me.update()
        }
    }

    /**
     * @summary Toggles `neo-empty` on the field root so unset/cleared sliders visually distinguish themselves from committed values.
     * @protected
     */
    syncEmptyCls() {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-empty', me.value === null || me.value === undefined);
        me.cls = cls
    }

    /**
     * @summary Wires visible labels through `aria-labelledby` and hidden string labels through `aria-label`.
     * @protected
     */
    syncSliderAria() {
        let me        = this,
            labelText = me.labelText;

        if (me.slider && !me.hasExplicitAriaLabel) {
            me.slider.set({
                ariaLabel     : me.hideLabel && labelText && Neo.isString(labelText) ? labelText : null,
                ariaLabelledBy: !me.hideLabel && labelText ? me.getLabelId() : null
            })
        }
    }

    /**
     * @summary Forwards a proxy config change to the wrapped slider and aligns `field.value` if bounds/step clamped it.
     * @param {String} key
     * @param {*}      value
     * @protected
     */
    syncSliderProxyConfig(key, value) {
        let me = this;

        if (!me.slider) {
            return
        }

        me.syncingSlider = true;

        try {
            me.slider[key] = value;

            if (me.value === null || me.value === undefined) {
                me.slider.value = me.getClearedSliderValue()
            }
        } finally {
            me.syncingSlider = false
        }

        if (me.value !== null && me.value !== undefined && !Neo.isEqual(me.slider.value, me.value)) {
            me.value = me.cloneValue(me.slider.value)
        }
    }

    /**
     * @summary Serializes the slider field configuration and wrapped slider reference.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            error        : me.error,
            hideLabel    : me.hideLabel,
            labelPosition: me.labelPosition,
            labelText    : me.labelText,
            labelWidth   : me.labelWidth,
            maxValue     : me.maxValue,
            minValue     : me.minValue,
            orientation  : me.orientation,
            readOnly     : me.readOnly,
            sliderId     : me.slider?.id || null,
            snapMode     : me.snapMode,
            step         : me.step
        }
    }

    /**
     * @summary Updates invalid CSS state, error DOM text, and ARIA validity/description on the wrapped slider.
     * @param {String|null} value
     * @param {Boolean}     silent=false
     * @protected
     */
    updateError(value, silent=false) {
        let me        = this,
            {cls}     = me,
            showError = Boolean(value && me.showErrorTexts),
            errorNode, errorWrapper;

        if (!(me.clean && !me.mounted)) {
            me._error = value;

            NeoArray.toggle(cls, 'neo-invalid', Boolean(value));
            me.cls = cls;

            errorWrapper = me.vdom.cn[1];
            errorNode    = errorWrapper.cn[0];

            if (showError) {
                errorNode.text = value
            } else {
                delete errorNode.text
            }

            errorWrapper.removeDom = !showError;

            me.slider?.set({
                ariaDescribedBy: showError ? me.getErrorId() : null,
                ariaInvalid    : Boolean(value)
            });

            !silent && me.update()
        }
    }

    /**
     * @summary Validates required presence and external errors, updating error UI when unclean or non-silent.
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns `true` when no client-side or external errors exist
     */
    validate(silent=true) {
        let me          = this,
            returnValue = true;

        if (!silent) {
            me.clean = false
        }

        if (me.required && (me.value === null || me.value === undefined)) {
            me._error   = me.errorTextRequired;
            returnValue = false
        } else if (me.externalError) {
            me._error   = me.externalError;
            returnValue = false
        } else {
            me._error = null
        }

        !me.clean && me.updateError(me._error, silent);

        return !returnValue ? false : super.validate(silent)
    }
}

export default Neo.setupClass(Slider);
