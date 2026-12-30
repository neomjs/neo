import Catalog           from '../../localization/Catalog.mjs';
import NeoArray          from '../../util/Array.mjs';
import SpinDownTrigger   from './trigger/SpinDown.mjs';
import SpinUpTrigger     from './trigger/SpinUp.mjs';
import SpinUpDownTrigger from './trigger/SpinUpDown.mjs';
import Text              from './Text.mjs';

const
    bidiFormatRE     = /[\u061c\u200e\u200f]/g,
    completeNumberRE = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$/,
    exponentTokenRE  = /(?:[×·]\s*10\^|[\u0415\u0435])/g,
    partialNumberRE  = /^(?:[+-]|[+-]?[.,]|[+-]?\d+[.,]|[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)[eE][+-]?)$/;

/**
 * @summary Numeric form field with optional spin buttons and opt-in locale-aware text formatting.
 *
 * Uses `<input type="number">` by default and optionally provides custom spin buttons for up and down.
 * When `useLocalizedFormat` is enabled, renders `<input type="text" inputmode="decimal">` formatted through
 * `Intl.NumberFormat` in the field's effective locale (explicit `locale`, owning `localeProvider`, or
 * `Neo.config.locale`), parses either `.` or `,` decimal separators, preserves partial spellings while focused,
 * and never lets `NaN` reach `value`.
 *
 * @class Neo.form.field.Number
 * @extends Neo.form.field.Text
 */
class Number extends Text {
    /**
     * Valid values for triggerPosition
     * @member {String[]} triggerPositions=['right', 'sides']
     * @protected
     * @static
     */
    static triggerPositions = ['right', 'sides']

    static config = {
        /**
         * @member {String} className='Neo.form.field.Number'
         * @protected
         */
        className: 'Neo.form.field.Number',
        /**
         * @member {String} ntype='numberfield'
         * @protected
         */
        ntype: 'numberfield',
        /**
         * @member {String[]} baseCls=['neo-numberfield','neo-textfield']
         */
        baseCls: ['neo-numberfield', 'neo-textfield'],
        /**
         * Prevent users from typing specific characters.
         * @member {String[]|null} disabledChars=['e','E']
         * @reactive
         */
        disabledChars: ['e', 'E'],
        /**
         * Error text shown when `useLocalizedFormat` receives text that does not parse as a finite number.
         * @member {String} errorTextInvalidNumber
         * @default 'Invalid number'
         */
        errorTextInvalidNumber: 'Invalid number',
        /**
         * data passes maxLength, minLength & valueLength properties
         * @member {Function} errorTextMaxValue=data=>`Max value violation: ${data.value} / ${data.maxValue}`
         */
        errorTextMaxValue: data => `Max value violation: ${data.value} / ${data.maxValue}`,
        /**
         * data passes maxLength, minLength & valueLength properties
         * @member {Function} errorTextMinValue=data=>`Min value violation: ${data.value} / ${data.minValue}`
         */
        errorTextMinValue: data => `Min value violation: ${data.value} / ${data.minValue}`,
        /**
         * Formats the step-size validation message using `data.value` and `data.stepSize`.
         * @member {(data: {value: Number, stepSize: Number}) => String} errorTextStepSize
         * @default data => `step-size violation: ${data.value} / ${data.stepSize}`
         */
        errorTextStepSize: data => `step-size violation: ${data.value} / ${data.stepSize}`,
        /**
         * @member {Number[]|null} excludedValues=null
         */
        excludedValues: null,
        /**
         * false only allows changing the field using the spin buttons
         * @member {Boolean} inputEditable_=true
         * @reactive
         */
        inputEditable_: true,
        /**
         * Value for the inputType_ textfield config
         * @member {String} inputType='number'
         * @reactive
         */
        inputType: 'number',
        /**
         * Explicit BCP 47 locale tag for `useLocalizedFormat` formatting. Null follows the owning
         * `localeProvider`, then `Neo.config.locale` (`'default'` resolves to the runtime `Intl` locale).
         * @member {String|null} locale_=null
         * @reactive
         */
        locale_: null,
        /**
         * The highest number the field accepts, so a higher one changes to it when the focus leaves the field
         * @member {Number} maxValue_=100
         * @reactive
         */
        maxValue_: 100,
        /**
         * The lowest number the field accepts, so a lower one changes to it when the focus leaves the field
         * @member {Number} minValue_=0
         * @reactive
         */
        minValue_: 0,
        /**
         * The amount a spin button adds or removes, and the distance between two valid numbers counted from `minValue`,
         * so 0 makes every number invalid
         * @member {Number} stepSize_=1
         * @reactive
         */
        stepSize_: 1,
        /**
         * Valid values: 'right', 'sides'
         * @member {String} triggerPosition_='right'
         * @reactive
         */
        triggerPosition_: 'right',
        /**
         * True switches the input to `type="text"` with `inputmode="decimal"`, formats values through
         * `Intl.NumberFormat` in the field's effective locale (no grouping, Latin digits), accepts either `.`
         * or `,` decimal separators, and preserves partial spellings while focused. False keeps the native
         * `<input type="number">` unchanged.
         * @member {Boolean} useLocalizedFormat_=false
         * @reactive
         */
        useLocalizedFormat_: false,
        /**
         * True adds an up and a down button to the field, which change the number by `stepSize`
         * @member {Boolean} useSpinButtons_=true
         * @reactive
         */
        useSpinButtons_: true,
        /**
         * True wraps spin buttons from one bound to the other; false stops them at the bounds.
         * @member {Boolean} wrapValue_=true
         * @reactive
         */
        wrapValue_: true
    }

    /**
     * @member {WeakSet<Neo.form.field.trigger.Base>} #generatedSpinTriggers
     * @summary Identifies the spin triggers installed by this field, not those supplied by an author.
     * @private
     */
    #generatedSpinTriggers = new WeakSet()

    /**
     * Guards programmatic value writes from user-typing sync inside `onInputValueChange()`.
     * @member {Boolean} #isSyncingFromInput=false
     * @private
     */
    #isSyncingFromInput = false
    /**
     * Cached `Intl.NumberFormat` instance for the current locale and fraction-digit ceiling.
     * @member {Intl.NumberFormat|null} #numberFormatter=null
     * @private
     */
    #numberFormatter = null
    /**
     * Cache key (`"<locale>|<maxFractionDigits>"`) for `#numberFormatter`.
     * @member {String|null} #numberFormatterKey=null
     * @private
     */
    #numberFormatterKey = null
    /**
     * Cached scientific-notation `Intl.NumberFormat` instance used when standard decimal formatting
     * would lose non-zero magnitude past ECMA-402's 20-fraction-digit ceiling (e.g. `1e-21`).
     * @member {Intl.NumberFormat|null} #scientificFormatter=null
     * @private
     */
    #scientificFormatter = null
    /**
     * Cache key (`"<locale>"`) for `#scientificFormatter`.
     * @member {String|null} #scientificFormatterKey=null
     * @private
     */
    #scientificFormatterKey = null
    /**
     * Classification of the current user-typed text when `useLocalizedFormat` is active:
     * `'empty'`, `'valid'`, `'partial'`, or `'invalid'`.
     * @member {String} localizedInputState='empty'
     * @protected
     */
    localizedInputState = 'empty'
    /**
     * The fraction digits which a value always shows with `useLocalizedFormat`, such as the two of an amount of money.
     * @member {Number} minFractionDigits=0
     * @protected
     */
    minFractionDigits = 0
    /**
     * Raw text most recently typed by the user while `useLocalizedFormat` is active; preserved while focused
     * (or while invalid) so partial and unparseable spellings are never overwritten mid-keystroke.
     * @member {String|null} rawInputValue=null
     * @protected
     */
    rawInputValue = null
    /**
     * @member {Number|null} stepSizeDigits=null
     */
    stepSizeDigits = null

    /**
     * Triggered after the inputEditable config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetInputEditable(value, oldValue) {
        let me      = this,
            inputEl = me.getInputEl(),
            style   = inputEl.style || {};

        if (value) {
            delete style.pointerEvents
        } else {
            style.pointerEvents = 'none'
        }

        me.update()
    }

    /**
     * Triggered after the locale config got changed.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLocale(value, oldValue) {
        if (oldValue !== undefined && this.useLocalizedFormat) {
            this.syncLocalizedInputValue()
        }
    }

    /**
     * Triggered after the maxValue config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        let me = this;

        me.validate(); // silent
        !me.useLocalizedFormat && me.changeInputElKey('max', value)
    }

    /**
     * Triggered after the minValue config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        let me = this;

        me.validate(); // silent
        !me.useLocalizedFormat && me.changeInputElKey('min', value)
    }

    /**
     * Triggered after the stepSize config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStepSize(value, oldValue) {
        let me  = this,
            val = me.value;

        !me.useLocalizedFormat && me.changeInputElKey('step', value);

        me.stepSizeDigits = Math.max(0, -me.parseDecimal(value).exponent);

        if (val !== null && Neo.isNumber(val) && Neo.isNumber(value) && value > 0) { // snap to the closest valid value
            let snapped = me.snapToStepGrid(val, value);

            snapped !== null && (me.value = snapped)
        }

        if (oldValue !== undefined && me.useLocalizedFormat) {
            me.syncLocalizedInputValue()
        }
    }

    /**
     * Triggered after the triggerPosition config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTriggerPosition(value, oldValue) {
        oldValue && this.updateTriggers()
    }

    /**
     * Triggered after the useLocalizedFormat config got changed.
     * Switches between native `<input type="number">` and `<input type="text" inputmode="decimal">`
     * and opts into `localeProvider` updates when enabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseLocalizedFormat(value, oldValue) {
        let me = this;

        if (value) {
            me.inputType = 'text';
            me.changeInputElKey('inputmode', 'decimal');
            me.changeInputElKey('min',       null);
            me.changeInputElKey('max',       null);
            me.changeInputElKey('step',      null);

            if (!me.localized) {
                me.localized = true
            }

            if (oldValue !== undefined) {
                me.syncLocalizedInputValue()
            }
        } else if (oldValue === true) {
            me.setSilent({
                inputType          : 'number',
                localizedInputState: 'empty',
                rawInputValue      : null
            });
            me.changeInputElKey('inputmode', null);
            me.changeInputElKey('min',       me.minValue);
            me.changeInputElKey('max',       me.maxValue);
            me.changeInputElKey('step',      me.stepSize);
            me.syncLocalizedInputValue()
        }
    }

    /**
     * Triggered after the useSpinButtons config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseSpinButtons(value, oldValue) {
        if (Neo.isBoolean(oldValue)) {
            this.updateTriggers()
        }
    }

    /**
     * Clears any raw user spelling on programmatic `value` updates before synchronizing the input.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        if (me.useLocalizedFormat && !me.#isSyncingFromInput) {
            me.rawInputValue       = null;
            me.localizedInputState = 'empty'
        }

        super.afterSetValue(value, oldValue)
    }

    /**
     * Normalizes incoming BCP 47 locale tags before committing `locale_`.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetLocale(value, oldValue) {
        if (value === null || value === undefined || value === '') {
            return null
        }

        return Catalog.normalizeLocale(value)
    }

    /**
     * Triggered before the maxLength config gets changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    beforeSetMaxLength(value, oldValue) {
        if (value !== null) {
            console.warn('input type number does not support maxLength. use maxValue instead.', this)
        }

        return null
    }

    /**
     * Triggered before the minLength config gets changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    beforeSetMinLength(value, oldValue) {
        if (value !== null) {
            console.warn('input type number does not support minLength. use minValue instead.', this)
        }

        return null
    }

    /**
     * Triggered before the triggerPosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetTriggerPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'triggerPosition')
    }

    /**
     * Triggered before the value config gets changed
     * @param {Number|String|null} value
     * @param {Number|null}        oldValue
     * @returns {Number|null}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        let me = this;

        if (value === null || value === '') {
            if (me.useLocalizedFormat && !me.#isSyncingFromInput && me.rawInputValue !== null && oldValue === null) {
                me.rawInputValue       = null;
                me.localizedInputState = 'empty';
                me.syncLocalizedInputValue();
                me.validate()
            }

            return null
        }

        if (me.useLocalizedFormat) {
            if (Neo.isNumber(value)) {
                if (!globalThis.Number.isFinite(value)) {
                    return null
                }

                value = value === 0 ? 0 : value
            } else {
                let parsed = me.parseLocalizedInput(value);

                if (parsed.state !== 'valid') {
                    return null
                }

                value = parsed.value
            }
        } else if (!Neo.isNumber(value)) {
            value = +value
        }

        if (me.stepSizeDigits > 0 && me.stepSizeDigits <= 100) {
            value = +value.toFixed(me.stepSizeDigits)
        }

        return value
    }

    /**
     * Checks whether value aligns with stepSize relative to minValue (or 0 when minValue is null).
     * Uses exact BigInt decimal scaling so neither large offsets nor tiny exponents lose precision.
     * @param {Number|null} value
     * @returns {Boolean}
     */
    fitsStepSize(value) {
        if (value === null) {
            return true
        }

        let me                   = this,
            {minValue, stepSize} = me,
            base, baseDec, minExponent, scaledBase, scaledStep, scaledValue, stepDec, valueDec;

        if (
            !Neo.isNumber(value)    || !globalThis.Number.isFinite(value)    ||
            !Neo.isNumber(stepSize) || !globalThis.Number.isFinite(stepSize) ||
            stepSize <= 0
        ) {
            return false
        }

        base        = Neo.isNumber(minValue) && globalThis.Number.isFinite(minValue) ? minValue : 0;
        valueDec    = me.parseDecimal(value);
        baseDec     = me.parseDecimal(base);
        stepDec     = me.parseDecimal(stepSize);
        minExponent = Math.min(valueDec.exponent, baseDec.exponent, stepDec.exponent);
        scaledValue = valueDec.coefficient === 0n ? 0n : valueDec.coefficient * (10n ** BigInt(valueDec.exponent - minExponent));
        scaledBase  = baseDec.coefficient  === 0n ? 0n : baseDec.coefficient  * (10n ** BigInt(baseDec.exponent  - minExponent));
        scaledStep  = stepDec.coefficient  === 0n ? 0n : stepDec.coefficient  * (10n ** BigInt(stepDec.exponent  - minExponent));

        if (scaledStep === 0n) {
            return false
        }

        return (scaledValue - scaledBase) % scaledStep === 0n
    }

    /**
     * Formats a non-zero number in scientific notation using the field's localized decimal separator
     * with a canonical ASCII `E` exponent token and ASCII sign so formatted output round-trips across
     * all ICU locales (including locales whose raw `Intl` exponent token is `×10^`, `·10^`, or Cyrillic `Е`).
     * @param {Number} value
     * @returns {String}
     * @protected
     */
    formatScientificValue(value) {
        return this.getNumberFormatter('scientific').formatToParts(value).map(part => {
            if (part.type === 'minusSign' || part.type === 'exponentMinusSign') {
                return '-'
            }

            if (part.type === 'plusSign') {
                return '+'
            }

            if (part.type === 'exponentSeparator') {
                return 'E'
            }

            if (part.type === 'literal') {
                return ''
            }

            return part.value
        }).join('')
    }

    /**
     * @summary The authored triggers: the field's own filter for the Clear triggers, without the spin triggers this
     * field installs for `useSpinButtons`. A trigger somebody added stays.
     * @param {Neo.form.field.trigger.Base[]|null} value The stored triggers
     * @returns {Neo.form.field.trigger.Base[]|undefined}
     * @protected
     */
    getAuthoredTriggers(value) {
        return super.getAuthoredTriggers(value)?.filter(trigger => !this.#generatedSpinTriggers.has(trigger))
    }

    /**
     * Preserves active raw typing (partial or invalid spellings) while focused in `useLocalizedFormat` mode,
     * and formats programmatic or blurred values through `inputValueRenderer()`.
     * @param {*} value
     * @returns {*}
     * @protected
     */
    getInputElValue(value) {
        let me = this;

        if (!me.useLocalizedFormat) {
            return super.getInputElValue(value)
        }

        if (me.rawInputValue !== null && (me.containsFocus || me.localizedInputState === 'invalid')) {
            return me.rawInputValue
        }

        let renderedValue = me.inputValueRenderer(value);

        return value === null && renderedValue === null && me.reportedInputValue === '' ? '' : renderedValue
    }

    /**
     * Returns a cached `Intl.NumberFormat` instance for the effective locale with no grouping and Latin digits.
     * Pass `notation='scientific'` when standard decimal formatting cannot preserve non-zero magnitude.
     * @param {'standard'|'scientific'} [notation='standard']
     * @returns {Intl.NumberFormat}
     * @protected
     */
    getNumberFormatter(notation='standard') {
        let me     = this,
            locale = me.resolveFormatLocale();

        if (notation === 'scientific') {
            let key = locale ?? '';

            if (!me.#scientificFormatter || me.#scientificFormatterKey !== key) {
                me.#scientificFormatterKey = key;
                me.#scientificFormatter    = new Intl.NumberFormat(locale, {
                    maximumFractionDigits: 20,
                    notation             : 'scientific',
                    numberingSystem      : 'latn',
                    useGrouping          : false
                })
            }

            return me.#scientificFormatter
        }

        let minDigits = me.minFractionDigits,
            maxDigits = me.stepSizeDigits > 0 ? Math.max(minDigits, Math.min(20, me.stepSizeDigits)) : 20,
            key       = `${locale ?? ''}|${maxDigits}`;

        if (!me.#numberFormatter || me.#numberFormatterKey !== key) {
            me.#numberFormatterKey = key;
            me.#numberFormatter    = new Intl.NumberFormat(locale, {
                maximumFractionDigits: maxDigits,
                minimumFractionDigits: minDigits,
                numberingSystem      : 'latn',
                useGrouping          : false
            })
        }

        return me.#numberFormatter
    }

    /**
     * Keeps `neo-has-content` active while unparsed partial or invalid text occupies the input.
     * @returns {Boolean}
     */
    hasContent() {
        let me = this;

        if (me.useLocalizedFormat && me.rawInputValue?.length > 0) {
            return true
        }

        return super.hasContent()
    }

    /**
     * Parses localized decimal strings without ever returning `NaN` when `useLocalizedFormat` is active.
     * @param {*} value
     * @returns {*}
     */
    inputValueAdjustor(value) {
        let me = this;

        if (!me.useLocalizedFormat) {
            return super.inputValueAdjustor(value)
        }

        if (Neo.isNumber(value)) {
            return globalThis.Number.isFinite(value) ? (value === 0 ? 0 : value) : null
        }

        return me.parseLocalizedInput(value).value
    }

    /**
     * Renders finite numeric values through `Intl.NumberFormat` when `useLocalizedFormat` is active.
     * @param {*} value
     * @returns {*}
     */
    inputValueRenderer(value) {
        let me = this;

        if (!me.useLocalizedFormat) {
            return super.inputValueRenderer(value)
        }

        if (value === null || value === undefined || value === '') {
            return null
        }

        if (!Neo.isNumber(value)) {
            let parsed = me.parseLocalizedInput(value);

            if (parsed.state !== 'valid') {
                return null
            }

            value = parsed.value
        }

        if (!globalThis.Number.isFinite(value)) {
            return null
        }

        let normalized = value === 0 ? 0 : value,
            formatted  = me.getNumberFormatter().format(normalized);

        if (normalized !== 0) {
            let parsed = me.parseLocalizedInput(formatted);

            if (parsed.state !== 'valid' || parsed.value === 0 || (me.stepSizeDigits > 20 && parsed.value !== normalized)) {
                return me.formatScientificValue(normalized)
            }
        }

        return formatted
    }

    /**
     * Returns true when `useLocalizedFormat` holds text that is invalid in the current focus state.
     * @returns {Boolean}
     * @protected
     */
    isInvalidLocalizedInput() {
        let me = this;

        return me.localizedInputState === 'invalid' || (me.localizedInputState === 'partial' && !me.containsFocus)
    }

    /**
     * @returns {Boolean}
     */
    isValid() {
        let me                          = this,
            {maxValue, minValue, value} = me,
            isNumber                    = Neo.isNumber(value);

        if (me.useLocalizedFormat && (me.localizedInputState === 'invalid' || me.localizedInputState === 'partial')) {
            return false
        }

        if (Neo.isNumber(maxValue) && isNumber && value > maxValue) {
            return false
        }

        if (Neo.isNumber(minValue) && isNumber && value < minValue) {
            return false
        }

        if (!me.fitsStepSize(value)) {
            return false
        }

        return super.isValid()
    }

    /**
     * The largest value on the step grid — anchored at `minValue`, or 0 when `minValue` is not a finite
     * number — that does not exceed `maxValue`. This is the upper end a spin may land on: `maxValue`
     * itself is returned when it already fits the grid, and unchanged when there is no finite maximum
     * or no positive step. Uses exact BigInt decimal scaling like `fitsStepSize()`, parsed back
     * through `Number()` so the result is a value the field's own validation accepts.
     * @returns {Number|null}
     * @protected
     */
    largestGridValue() {
        let me                             = this,
            {maxValue, minValue, stepSize} = me;

        if (
            !Neo.isNumber(maxValue) || !globalThis.Number.isFinite(maxValue) ||
            !Neo.isNumber(stepSize) || !globalThis.Number.isFinite(stepSize) ||
            stepSize <= 0
        ) {
            return maxValue
        }

        let base        = Neo.isNumber(minValue) && globalThis.Number.isFinite(minValue) ? minValue : 0,
            maxDec      = me.parseDecimal(maxValue),
            baseDec     = me.parseDecimal(base),
            stepDec     = me.parseDecimal(stepSize),
            minExponent = Math.min(maxDec.exponent, baseDec.exponent, stepDec.exponent),
            scaledMax   = maxDec.coefficient  === 0n ? 0n : maxDec.coefficient  * (10n ** BigInt(maxDec.exponent  - minExponent)),
            scaledBase  = baseDec.coefficient === 0n ? 0n : baseDec.coefficient * (10n ** BigInt(baseDec.exponent - minExponent)),
            scaledStep  = stepDec.coefficient === 0n ? 0n : stepDec.coefficient * (10n ** BigInt(stepDec.exponent - minExponent)),
            remainder, steps;

        if (scaledStep === 0n) {
            return maxValue
        }

        steps     = (scaledMax - scaledBase) / scaledStep;
        remainder = (scaledMax - scaledBase) % scaledStep;

        // BigInt division truncates toward zero; a negative remainder needs one more step down.
        if (remainder < 0n) {
            steps -= 1n
        }

        // Parsing the scaled decimal keeps the result exact where `* (10 ** minExponent)` adds noise.
        return globalThis.Number(`${scaledBase + steps * scaledStep}e${minExponent}`)
    }

    /**
     *
     */
    onConstructed() {
        this.updateTriggers();
        super.onConstructed()
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.oldPath
     * @protected
     */
    onFocusLeave(data) {
        let me      = this,
            {value} = me;

        if (me.useLocalizedFormat && (me.localizedInputState === 'invalid' || me.localizedInputState === 'partial')) {
            me.localizedInputState = 'invalid';

            if (Neo.isString(me.rawInputValue)) {
                me.rawInputValue      = me.rawInputValue.trim();
                me.getInputEl().value = me.rawInputValue
            }

            super.onFocusLeave(data);
            return
        }

        if (me.useLocalizedFormat) {
            me.rawInputValue       = null;
            me.localizedInputState = 'empty'
        }

        if (value !== null) {
            value = me.stepSizeDigits > 0 ? parseFloat(value) : parseInt(value);

            if (Neo.isNumber(me.minValue)) {
                value = Math.max(me.minValue, value)
            }

            if (Neo.isNumber(me.maxValue)) {
                value = Math.min(me.maxValue, value)
            }

            if (me.value !== value) {
                me.value = value
            } else {
                me.getInputEl().value = me.inputValueRenderer(value)
            }
        }

        super.onFocusLeave(data)
    }

    /**
     * Captures raw typing and partial/invalid classifications while `useLocalizedFormat` is active so
     * partial spellings survive focus and invalid text marks the field invalid without storing `NaN`.
     * @param {Object} data
     * @protected
     */
    onInputValueChange(data) {
        let me = this;

        if (!me.useLocalizedFormat) {
            return super.onInputValueChange(data)
        }

        let rawInput = Neo.isString(data.value) ? data.value : (data.value == null ? '' : String(data.value)),
            parsed   = me.parseLocalizedInput(rawInput),
            cls;

        me.#isSyncingFromInput = true;
        me.rawInputValue       = parsed.state === 'empty' ? null : rawInput;
        me.localizedInputState = parsed.state;

        try {
            super.onInputValueChange(data)
        } finally {
            me.#isSyncingFromInput = false
        }

        cls = me.cls;
        NeoArray.toggle(cls, 'neo-has-content', me.hasContent());
        me.cls = cls;

        me.validate(parsed.state === 'partial' && me.containsFocus);
        me.update()
    }

    /**
     * Re-renders the formatted display value when the owning `localeProvider` changes locale.
     * @param {Object} payload Locale-provider notification
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.useLocalizedFormat && me.locale == null && ['locale', 'owner', 'parent'].includes(payload.reason)) {
            me.syncLocalizedInputValue()
        }
    }

    /**
     * @summary Decrements the value using the field's wrap or clamp behavior when interactive.
     * @protected
     */
    onSpinButtonDownClick() {
        let me = this;

        if (me.disabled || me.readOnly) {
            return
        }

        if (me.wrapValue === false) {
            me.spinClamped(false);
            return
        }

        let {stepSize} = me,
            oldValue   = Neo.isNumber(me.value) ? me.value : me.minValue,
            value      = (oldValue - stepSize) < me.minValue ? me.largestGridValue() : (oldValue - stepSize),
            nextValue;

        if (me.excludedValues) {
            while (me.excludedValues.includes(value)) {
                nextValue = Math.max(me.minValue, value - stepSize);

                // An excluded minValue leaves no allowed value below: keep the current one
                if (nextValue === value) {
                    value = oldValue;
                    break
                }

                value = nextValue
            }
        }

        if (oldValue !== value) {
            me.value = value
        }
    }

    /**
     * @summary Increments the value using the field's wrap or clamp behavior when interactive.
     * @protected
     */
    onSpinButtonUpClick() {
        let me = this;

        if (me.disabled || me.readOnly) {
            return
        }

        if (me.wrapValue === false) {
            me.spinClamped(true);
            return
        }

        let {stepSize} = me,
            oldValue   = Neo.isNumber(me.value) ? me.value : me.maxValue,
            value      = (oldValue + stepSize) > me.maxValue ? me.minValue : (oldValue + stepSize),
            nextValue;

        if (me.excludedValues) {
            while (me.excludedValues.includes(value)) {
                nextValue = Math.min(me.largestGridValue(), value + stepSize);

                // An excluded maxValue leaves no allowed value above: keep the current one
                if (nextValue === value) {
                    value = oldValue;
                    break
                }

                value = nextValue
            }
        }

        if (oldValue !== value) {
            me.value = value
        }
    }

    /**
     * Parses a finite number into an exact `{coefficient, exponent}` BigInt decimal representation.
     * @param {Number} value
     * @returns {{coefficient: BigInt, exponent: Number}}
     */
    parseDecimal(value) {
        let match = String(value).match(/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);

        if (!match) {
            return {coefficient: BigInt(0), exponent: 0}
        }

        let [, sign, intPart, fracPart='', expPart='0'] = match,
            exponent                                   = parseInt(expPart, 10) - fracPart.length,
            coefficient                                = BigInt(intPart + fracPart);

        if (sign === '-' && coefficient !== 0n) {
            coefficient = -coefficient
        }

        return {coefficient, exponent}
    }

    /**
     * Classifies and parses user-entered decimal text accepting either `.` or `,` decimal separators
     * and ASCII `-` or Unicode `−` signs without grouping separators.
     * @param {*} rawValue
     * @returns {{state: 'empty'|'valid'|'partial'|'invalid', value: Number|null}}
     */
    parseLocalizedInput(rawValue) {
        if (rawValue === null || rawValue === undefined || rawValue === '') {
            return {state: 'empty', value: null}
        }

        let cleaned = String(rawValue).replace(bidiFormatRE, '').trim();

        if (!cleaned) {
            return {state: 'empty', value: null}
        }

        let normalized = cleaned.replace(/\u2212/g, '-').replace(exponentTokenRE, 'E');

        if (completeNumberRE.test(normalized)) {
            let parsed = globalThis.Number(normalized.replace(',', '.'));

            if (globalThis.Number.isFinite(parsed)) {
                return {state: 'valid', value: parsed === 0 ? 0 : parsed}
            }

            return {state: 'invalid', value: null}
        }

        if (partialNumberRE.test(normalized)) {
            return {state: 'partial', value: null}
        }

        return {state: 'invalid', value: null}
    }

    /**
     * Clears any raw or invalid localized input spelling before delegating to `Text#reset()`.
     * @param {Number|null} [value=null]
     */
    reset(value = null) {
        let me = this;

        if (me.useLocalizedFormat) {
            me.rawInputValue       = null;
            me.localizedInputState = 'empty';
            me.getInputEl().value  = me.getInputElValue(value)
        }

        super.reset(value)
    }

    /**
     * Resolves the effective BCP 47 locale tag for `Intl.NumberFormat`: explicit `locale`, then owning
     * `localeProvider?.getLocale()`, then `Neo.config.locale` (`'default'` yields `undefined` so `Intl`
     * tracks the runtime environment locale).
     * @returns {String|undefined}
     * @protected
     */
    resolveFormatLocale() {
        let me     = this,
            locale = me.locale ?? me.getLocaleProvider()?.getLocale() ?? Neo.config.locale;

        return Catalog.normalizeLocale(locale) || undefined
    }

    /**
     * @summary Snaps a value to the nearest step-grid multiple anchored at `minValue` (or 0), keeping values
     * that already fit the grid untouched.
     *
     * Uses exact BigInt decimal scaling like {@link #fitsStepSize}, so neither decimal drift nor negative
     * offsets corrupt the candidates, and compares the candidates against finite bounds inclusively
     * (`null` bounds are unbounded). Equidistant candidates snap up.
     * @param {Number} value A finite number
     * @param {Number} stepSize A positive finite number
     * @returns {Number|null} The nearest grid candidate inside the bounds, or null when the value already
     * fits the grid or no candidate does
     * @protected
     */
    snapToStepGrid(value, stepSize) {
        let me                   = this,
            {maxValue, minValue} = me,
            base                 = Neo.isNumber(minValue) ? minValue : 0,
            baseDec              = me.parseDecimal(base),
            hasMax               = Neo.isNumber(maxValue),
            maxDec               = hasMax ? me.parseDecimal(maxValue) : null,
            stepDec              = me.parseDecimal(stepSize),
            valueDec             = me.parseDecimal(value),
            exponents            = [valueDec.exponent, baseDec.exponent, stepDec.exponent],
            minExponent, offset, remainder, scaledBase, scaledMax, scaledStep, scaledValue, steps;

        hasMax && exponents.push(maxDec.exponent);

        minExponent = Math.min(...exponents);
        scaledValue = valueDec.coefficient === 0n ? 0n : valueDec.coefficient * (10n ** BigInt(valueDec.exponent - minExponent));
        scaledBase  = baseDec.coefficient  === 0n ? 0n : baseDec.coefficient  * (10n ** BigInt(baseDec.exponent  - minExponent));
        scaledStep  = stepDec.coefficient  === 0n ? 0n : stepDec.coefficient  * (10n ** BigInt(stepDec.exponent  - minExponent));

        if (scaledStep === 0n) {
            return null
        }

        offset    = scaledValue - scaledBase;
        steps     = offset / scaledStep; // BigInt division truncates toward zero
        remainder = offset % scaledStep;

        if (remainder === 0n) {
            return null
        }

        // normalize the remainder into (0, step) and put the lower candidate below the value
        if (remainder < 0n) {
            remainder += scaledStep;
            steps     -= 1n
        }

        let lower = scaledBase + steps * scaledStep,
            upper = lower + scaledStep,
            // a tie goes up, as in a native range input
            candidates = remainder * 2n >= scaledStep ? [upper, lower] : [lower, upper];

        scaledMax = hasMax && (maxDec.coefficient === 0n ? 0n : maxDec.coefficient * (10n ** BigInt(maxDec.exponent - minExponent)));

        for (let candidate of candidates) {
            // the grid is anchored at minValue, so the min bound rejects candidates below its base
            if (Neo.isNumber(minValue) && candidate < scaledBase) continue;
            if (hasMax && candidate > scaledMax) continue;

            return globalThis.Number(`${candidate}e${minExponent}`)
        }

        return null
    }

    /**
     * Moves toward a bound without wrapping, keeping the current value if no allowed step remains.
     * @param {Boolean} up True to step up, false to step down
     * @protected
     */
    spinClamped(up) {
        let me                                                          = this,
            {excludedValues, minValue, stepSize, stepSizeDigits, value} = me;

        if (!Neo.isNumber(stepSize) || stepSize <= 0) {
            return
        }

        let bound    = up ? me.largestGridValue() : minValue,
            clamp    = up ? Math.min : Math.max,
            limit    = Neo.isNumber(bound) ? bound : (up ? Infinity : -Infinity),
            start    = (up ? minValue : me.largestGridValue()) ?? 0,
            step     = up ? stepSize : -stepSize,
            next     = Neo.isNumber(value) ? value + step : start,
            previous = value,
            candidate;

        do {
            candidate = clamp(limit, next);

            // Match beforeSetValue's precision before checking exclusions.
            if (stepSizeDigits > 0 && stepSizeDigits <= 100) {
                candidate = +candidate.toFixed(stepSizeDigits)
            }

            // Another step at an excluded bound cannot advance to a different value.
            if (candidate === previous || !Neo.isNumber(candidate) || (up ? candidate > limit : candidate < limit)) {
                return
            }

            previous = candidate;
            next     = candidate + step
        } while (excludedValues?.includes(candidate));

        me.value = candidate
    }

    /**
     * Invalidates the cached formatter and refreshes the rendered input spelling when no active raw typing
     * or invalid input owns the input element.
     * @protected
     */
    syncLocalizedInputValue() {
        let me = this;

        me.#numberFormatter        = null;
        me.#numberFormatterKey     = null;
        me.#scientificFormatter    = null;
        me.#scientificFormatterKey = null;

        if (!(me.rawInputValue !== null && (me.containsFocus || me.localizedInputState === 'invalid'))) {
            me.getInputEl().value = me.getInputElValue(me.inputValue);
            me.update()
        }
    }

    /**
     * @summary Keeps the triggers in line with `useSpinButtons` and `triggerPosition`: both arrows in one trigger at the
     * right, one arrow at each side, or none.
     */
    updateTriggers() {
        let me                                = this,
            {triggerPosition, useSpinButtons} = me, // first: reading a config which set() has not applied yet runs this method
            triggers                          = me.triggers || [],
            installed                         = [];

        if (useSpinButtons) {
            if (triggerPosition === 'right') {
                if (!me.hasTrigger('spinupdown')) {
                    triggers.push(SpinUpDownTrigger);
                    installed.push('spinupdown')
                }

                me.removeTrigger('spindown', true, triggers);
                me.removeTrigger('spinup', true, triggers)
            } else {
                if (!me.hasTrigger('spindown')) {
                    triggers.push(SpinDownTrigger);
                    installed.push('spindown')
                }

                if (!me.hasTrigger('spinup')) {
                    triggers.push(SpinUpTrigger);
                    installed.push('spinup')
                }

                me.removeTrigger('spinupdown', true, triggers)
            }
        } else {
            me.removeTrigger('spindown', true, triggers);
            me.removeTrigger('spinup', true, triggers);
            me.removeTrigger('spinupdown', true, triggers)
        }

        me.triggers = triggers;

        // The assignment instantiates the pushed classes: registration reads the live instances of the
        // arrows this call installed, so a spin trigger somebody supplied stays in the blueprint.
        for (const type of installed) {
            me.#generatedSpinTriggers.add(me.getTrigger(type))
        }
    }

    /**
     * Checks for client-side field errors
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        let me = this;

        if (me.useLocalizedFormat) {
            if (me.isInvalidLocalizedInput()) {
                if (!silent) {
                    me.clean = false
                }

                me._error = me.errorTextInvalidNumber;
                !me.clean && me.updateError(me._error, silent);
                return false
            }

            if (me.localizedInputState === 'partial' && me.containsFocus) {
                if (silent) {
                    me._error = null;
                    !me.clean && me.updateError(null, silent);
                    return false
                }

                me.clean  = false;
                me._error = me.errorTextInvalidNumber;
                me.updateError(me._error, false);
                return false
            }
        }

        let {maxValue, minValue, stepSize, value} = me,
            isNumber                              = Neo.isNumber(value),
            returnValue                           = super.validate(silent),
            errorParam                            = {maxValue, minValue, stepSize, value};

        if (returnValue) {
            if (Neo.isNumber(maxValue) && isNumber && value > maxValue) {
                me._error = me.errorTextMaxValue(errorParam);
                returnValue = false
            } else if (Neo.isNumber(minValue) && isNumber && value < minValue) {
                me._error = me.errorTextMinValue(errorParam);
                returnValue = false
            } else if (!me.fitsStepSize(value)) {
                me._error = me.errorTextStepSize(errorParam);
                returnValue = false
            }
        }

        !returnValue && !me.clean && me.updateError(me._error, silent);

        return returnValue
    }

    /**
     * Serializes the field into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            locale            : me.locale,
            maxValue          : me.maxValue,
            minValue          : me.minValue,
            stepSize          : me.stepSize,
            useLocalizedFormat: me.useLocalizedFormat,
            useSpinButtons    : me.useSpinButtons,
            wrapValue         : me.wrapValue
        }
    }
}

export default Neo.setupClass(Number);
