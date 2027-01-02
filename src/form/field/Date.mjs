import DateSelector from '../../component/DateSelector.mjs'
import DateTrigger  from './trigger/Date.mjs'
import DateUtil     from '../../util/Date.mjs';
import Picker       from './Picker.mjs';

/**
 * @summary Date input field paired with a floating `Neo.component.DateSelector` dialog and `minValue` / `maxValue` validation
 * parsed via `Neo.util.Date.convertFromyyyymmdd`.
 *
 * @class Neo.form.field.Date
 * @extends Neo.form.field.Picker
 */
class DateField extends Picker {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Date'
         * @protected
         */
        className: 'Neo.form.field.Date',
        /**
         * @member {String} ntype='datefield'
         * @protected
         */
        ntype: 'datefield',
        /**
         * @member {String[]} baseCls=['neo-datefield','neo-pickerfield','neo-textfield']
         */
        baseCls: ['neo-datefield', 'neo-pickerfield', 'neo-textfield'],
        /**
         * @member {Neo.component.DateSelector|null} dateSelector=null
         * @protected
         */
        dateSelector: null,
        /**
         * @member {Object|null} dateSelectorConfig=null
         */
        dateSelectorConfig: null,
        /**
         * Error message shown when the value is not a valid date (defaults to `'Not a valid date'`).
         * @member {String} errorTextInvalidDate
         */
        errorTextInvalidDate: 'Not a valid date',
        /**
         * data passes maxValue, minValue & value properties
         * @member {Function} errorTextMaxValue=data=>`Max value violation: ${data.value} / ${data.maxValue}`
         */
        errorTextMaxValue: data => `Max value violation: ${data.value} / ${data.maxValue}`,
        /**
         * data passes maxValue, minValue & value properties
         * @member {Function} errorTextMinValue=data=>`Min value violation: ${data.value} / ${data.minValue}`
         */
        errorTextMinValue: data => `Min value violation: ${data.value} / ${data.minValue}`,
        /**
         * @member {String} inputType='date'
         * @reactive
         */
        inputType: 'date',
        /**
         * @member {Boolean} isoDate=false
         */
        isoDate: false,
        /**
         * @member {String|null} maxValue_=null
         * @reactive
         */
        maxValue_: null,
        /**
         * @member {String|null} minValue_=null
         * @reactive
         */
        minValue_: null,
        /**
         * @member {Number} pickerHeight=225
         */
        pickerHeight: 225,
        /**
         * @member {Number|null} pickerMaxHeight=225
         */
        pickerMaxHeight: 225,
        /**
         * @member {Number} pickerWidth=200
         */
        pickerWidth: 200,
        /**
         * @member {Object|Object[]} triggers=[{module:DateTrigger}]
         * @protected
         * @reactive
         */
        triggers: [{
            module: DateTrigger
        }]
    }

    /**
     * Internal flag to store the dom based validity of this field
     * @member {Boolean} invalidInput=false
     */
    invalidInput = false
    /**
     * Setting the value to true will return a Date object when calling getSubmitValue()
     * @member {Boolean} submitDateObject=false
     */
    submitDateObject = false

    /**
     * @param config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.dateSelector = Neo.create({
            module       : DateSelector,
            dayNameFormat: 'short',
            maxValue     : me.maxValue,
            minValue     : me.minValue,
            ...(me.value ? {value: me.value} : null),
            ...me.dateSelectorConfig
        });

        if (!me.value && !me.dateSelectorConfig?.value) {
            me.dateSelector.value = me.getInitialDateSelectorValue()
        }

        me.dateSelector.keys._keys.push(
            {fn: 'onContainerKeyDownEscape', key: 'Escape', scope: me.id}
        );

        me.dateSelector.on({
            change: me.onDatePickerChange,
            scope : me
        })
    }

    /**
     * Triggered after the maxValue config got changed
     * @param {Text} value
     * @param {Text} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        let me = this;

        me.changeInputElKey('max', value);

        if (me.dateSelector) {
            me.dateSelector.maxValue = value
        }

        oldValue !== undefined && me.validate()
    }

    /**
     * Triggered after the minValue config got changed
     * @param {Text} value
     * @param {Text} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        let me = this;

        me.changeInputElKey('min', value);

        if (me.dateSelector) {
            me.dateSelector.minValue = value
        }

        oldValue !== undefined && me.validate()
    }

    /**
     * Triggered after the value config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        super.afterSetValue(value, oldValue);

        if (oldValue !== undefined && this.dateSelector) {
            this.dateSelector.value = value
        }
    }

    /**
     * Triggered before the value config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetValue(value, oldValue) {
        if (Neo.typeOf(value) === 'Date') {
            value = DateUtil.convertToyyyymmdd(value);
            this.originalConfig.value = value
        }

        value = super.beforeSetValue(value, oldValue);

        return (this.isoDate && value) ? value.substring(0, 10) : value
    }

    /**
     * @summary Configures the floating date picker container with non-modal WAI-ARIA dialog semantics and delegates initial focus to the active calendar day cell.
     * @returns {Neo.container.Base}
     */
    createPicker() {
        let me     = this,
            picker = super.createPicker(),
            {vdom} = picker;

        picker.focusOnMount = false;
        vdom['aria-label']  = vdom['aria-label'] || 'Choose Date';
        vdom.role           = 'dialog';

        picker.on('mounted', me.onPickerMounted, me);

        return picker
    }

    /**
     * @returns {Neo.component.DateSelector}
     */
    createPickerComponent() {
        return this.dateSelector
    }

    /**
     * Releases the dateSelector, which is created eagerly and therefore needs its own cleanup
     * in case the picker was never opened. An opened picker has already destroyed it.
     * @param {Array} args
     */
    destroy(...args) {
        let {dateSelector} = this;

        super.destroy(...args);

        if (dateSelector && !dateSelector.isDestroyed) {
            dateSelector.destroy()
        }
    }

    /**
     * @summary Parses the local calendar day via `DateUtil.convertFromyyyymmdd` and clamps it through `dateSelector#clampDateToBounds`.
     * @returns {String}
     * @protected
     */
    getInitialDateSelectorValue() {
        let today = DateUtil.convertFromyyyymmdd(DateUtil.convertToyyyymmdd(new Date()));

        return DateUtil.convertToyyyymmdd(this.dateSelector.clampDateToBounds(today))
    }

    /**
     * @returns {Date|String|null}
     */
    getSubmitValue() {
        let me      = this,
            {value} = me;

        if (me.submitDateObject && value) {
            return new Date(`${value}T12:00:00.000Z`);
        } else if (me.isoDate && value) {
            return new Date(value).toISOString();
        }

        return value;
    }

    /**
     * @returns {Boolean}
     */
    hasContent() {
        if (this.labelPosition === 'inline') {
            return true
        }

        return super.hasContent()
    }

    /**
     * @summary Annotates the date input element with WAI-ARIA dialog popup and expansion state attributes.
     */
    onConstructed() {
        let me      = this,
            inputEl = me.getInputEl();

        inputEl['aria-controls'] = me.getPickerId();
        inputEl['aria-expanded'] = false;
        inputEl['aria-haspopup'] = 'dialog';

        super.onConstructed(...arguments)
    }

    /**
     * @param {Object} data
     * @protected
     */
    onContainerKeyDownEscape(data) {
        let me = this;

        me.hidePicker();
        me.focus(me.getInputElId())
    }

    /**
     * @summary Propagates the committed date and delegates optional dismissal to the floating picker's owner.
     * @param {Object} opts
     */
    onDatePickerChange(opts) {
        let me = this;

        me.clean = false;

        me.hidePickerOnSelect && me.hidePicker();
        me.value = opts.value
    }

    /**
     * @param {Object} data
     * @protected
     */
    onInputValueChange(data) {
        this.invalidInput = !data.valid;

        if (data.valid) {
            super.onInputValueChange(data)
        } else {
            this.validate(false)
        }
    }

    /**
     * @param {Object} data
     * @protected
     */
    onKeyDownEnter(data) {
        let me = this;

        if (me.pickerIsMounted) {
            me.dateSelector.focusCurrentItem();
            super.onKeyDownEnter(data)
        } else {
            super.onKeyDownEnter(data, me.dateSelector.focusCurrentItem, me.dateSelector)
        }
    }

    /**
     * @summary Synchronizes the input element's `aria-expanded` state when the date picker opens or closes.
     * @param {Object} data
     * @protected
     */
    onPickerHiddenChange(data) {
        super.onPickerHiddenChange(data);

        this.getInputEl()['aria-expanded'] = !data.value;
        this.update()
    }

    /**
     * @summary Moves focus to the active or selected day cell inside the DateSelector when the floating picker mounts.
     * @protected
     */
    onPickerMounted() {
        this.dateSelector?.focusCurrentItem()
    }

    /**
     * Serializes the field into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            dateSelector      : me.dateSelector?.toJSON(),
            dateSelectorConfig: me.serializeConfig(me.dateSelectorConfig),
            isoDate           : me.isoDate,
            maxValue          : me.maxValue,
            minValue          : me.minValue,
            submitDateObject  : me.submitDateObject
        }
    }

    /**
     * @summary Checks client-side validity, parsing `yyyy-mm-dd` values via `DateUtil.convertFromyyyymmdd` against `minValue` and `maxValue`.
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        let me                          = this,
            {maxValue, minValue, value} = me,
            returnValue                 = super.validate(silent),
            errorParam                  = {maxValue, minValue, value},
            valueDate;

        if (returnValue) {
            if (me.invalidInput) {
                me._error   = me.errorTextInvalidDate;
                returnValue = false
            } else if (value) {
                valueDate = DateUtil.convertFromyyyymmdd(value);

                if (Number.isNaN(valueDate.getTime())) {
                    me._error   = me.errorTextInvalidDate;
                    returnValue = false
                } else if (maxValue && valueDate > DateUtil.convertFromyyyymmdd(maxValue)) {
                    me._error   = me.errorTextMaxValue(errorParam);
                    returnValue = false
                } else if (minValue && valueDate < DateUtil.convertFromyyyymmdd(minValue)) {
                    me._error   = me.errorTextMinValue(errorParam);
                    returnValue = false
                }
            }
        }

        !returnValue && !me.clean && me.updateError(me._error, silent);

        return returnValue
    }
}

export default Neo.setupClass(DateField);
