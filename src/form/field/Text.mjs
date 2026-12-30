import {isDescriptor} from '../../core/ConfigSymbols.mjs';
import BaseTrigger    from './trigger/Base.mjs';
import ClearTrigger   from './trigger/Clear.mjs';
import Field          from './Base.mjs';
import NeoArray       from '../../util/Array.mjs';
import StringUtil     from '../../util/String.mjs';
import VDomUtil       from '../../util/VDom.mjs';
import VNodeUtil      from '../../util/VNode.mjs';

/**
 * @summary A text input with validation, labels, triggers and an optional live character counter.
 * @class Neo.form.field.Text
 * @extends Neo.form.field.Base
 */
class Text extends Field {
    /**
     * Valid values for autoCapitalize
     * @member {String[]} autoCapitalizeValues=['characters','none','on','off','sentences','words']
     * @protected
     * @static
     */
    static autoCapitalizeValues = ['characters', 'none', 'on', 'off', 'sentences', 'words']
    /**
     * Valid values for labelPosition
     * @member {String[]} labelPositions=['bottom','inline','left','right','top']
     * @protected
     * @static
     */
    static labelPositions = ['bottom', 'inline', 'left', 'right', 'top']

    static config = {
        /**
         * @member {String} className='Neo.form.field.Text'
         * @protected
         */
        className: 'Neo.form.field.Text',
        /**
         * @member {String} ntype='textfield'
         * @protected
         */
        ntype: 'textfield',
        /**
         * An enumerated attribute that controls whether and how text input is automatically capitalized as it is
         * entered/edited by the user.
         * Valid values: 'characters', 'none', 'on', 'off', 'sentences', 'words'
         * @member {String} autoCapitalize_='off'
         * @reactive
         */
        autoCapitalize_: 'off',
        /**
         * True lets the browser suggest earlier entries, false asks it not to
         * @member {Boolean} autoComplete_=false
         * @reactive
         */
        autoComplete_: false,
        /**
         * @member {String[]} baseCls=['neo-textfield']
         */
        baseCls: ['neo-textfield'],
        /**
         * Formats the visible and accessible character count. data passes length and maxLength (null without a limit).
         * @member {Function} characterCountText
         */
        characterCountText: data => data.maxLength == null ? String(data.length) : `${data.length} / ${data.maxLength}`,
        /**
         * True shows a clear trigger in case the field has a non-empty value.
         * @member {Boolean} clearable_=true
         * @reactive
         */
        clearable_: true,
        /**
         * True will reset the field to its initial value config.
         * Recommended for fields with required: true
         * @member {Boolean} clearToOriginalValue_=false
         * @reactive
         */
        clearToOriginalValue_: false,
        /**
         * Prevent users from typing specific characters.
         * E.g. disabling +-e for NumberFields
         * @member {String[]|null} disabledChars_=null
         * @reactive
         */
        disabledChars_: null,
        /**
         * Setting `editable` to `false` means that the input field will be read-only
         * but the field is still workable and may have its value changed by user interaction.
         *
         * For example picker fields such as `Date` and `Select` may still have their
         * values changed by selecting from the picker using keyboard or pointer.
         * @member {Boolean} editable_=true
         * @reactive
         */
        editable_: true,
        /**
         * Configure the value of empty fields. null or an empty string is recommended.
         * @member {String|null} emptyValue=null
         */
        emptyValue: null,
        /**
         * The error text below the input, which also marks the field as invalid until `value` changes,
         * or `null` for none
         * @member {String|null} error_=null
         * @reactive
         */
        error_: null,
        /**
         * Useful for fields inside a css grid where errors should live outside the layout
         * @member {Boolean} errorPositionAbsolute_=false
         * @reactive
         */
        errorPositionAbsolute_: false,
        /**
         * data passes inputPattern, maxLength, minLength & valueLength properties
         * @member {Function} errorTextInputPattern=data=>`Input pattern violation: ${data.inputPattern}`
         */
        errorTextInputPattern: data => `Input pattern violation: ${data.inputPattern}`,
        /**
         * data passes inputPattern, maxLength, minLength & valueLength properties
         * @member {Function} errorTextMaxLength=data=>`Max length violation: ${valueLength} / ${maxLength}`
         */
        errorTextMaxLength: data => `Max length violation: ${data.valueLength} / ${data.maxLength}`,
        /**
         * data passes inputPattern, maxLength, minLength & valueLength properties
         * @member {Function} errorTextMinLength=data=>`Min length violation: ${data.valueLength} / ${data.minLength}`
         */
        errorTextMinLength: data => `Min length violation: ${data.valueLength} / ${data.minLength}`,
        /**
         * The error text of a required field which is empty
         * @member {String} errorTextRequired='Required'
         */
        errorTextRequired: 'Required',
        /**
         * Hides the label node and exposes a custom string labelText as the input's aria-label.
         * @member {Boolean} hideLabel_=false
         * @reactive
         */
        hideLabel_: false,
        /**
         * Pattern checked against `value` and, while `inputPatternDOM` is true, written to the input's `pattern` attribute.
         * A String is compiled with `new RegExp(value)`; the config holds a RegExp.
         * @member {RegExp|String|null} inputPattern_=null
         * @example inputPattern: '^[A-Z]{3}$'
         * @reactive
         */
        inputPattern_: null,
        /**
         * If false, the inputPattern will only get validated via JavaScript, but not getting applied on DOM level.
         * The regex support for input based patterns is not fully there yet, so feel free to disable this feature
         * if needed (E.g. form.field.Phone).
         * @member {Boolean} inputPatternDOM_=true
         * @reactive
         */
        inputPatternDOM_: true,
        /**
         * @member {String} inputType_='text'
         * @reactive
         */
        inputType_: 'text',
        /**
         * @member {String|null} inputValue_=null
         * @reactive
         */
        inputValue_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {String[]} labelBaseCls=['neo-textfield-label']
         */
        labelBaseCls: ['neo-textfield-label'],
        /**
         * @member {String[]} labelCls_=[]
         * @reactive
         */
        labelCls_: [],
        /**
         * Edge-case config in case we want to render leading content with their own selectors like:
         * `<span class="my-label-id-cls">E10</span> • Firstname`
         * @member {String|null} labelId_=null
         * @reactive
         */
        labelId_: null,
        /**
         * CSS rules for labelId
         * @member {String[]} labelIdCls_=[]
         * @reactive
         */
        labelIdCls_: [],
        /**
         * Separator between labelId & labelText
         * @member {String} labelIdSeparator_=' · '
         * @reactive
         */
        labelIdSeparator_: ' · ',
        /**
         * @member {String} labelOptionalText_=' (Optional)'
         * @reactive
         */
        labelOptionalText_: ' (Optional)',
        /**
         * Valid values: 'bottom', 'inline', 'left', 'right', 'top'
         * @member {String} labelPosition_='left'
         * @reactive
         */
        labelPosition_: 'left',
        /**
         * The label text or VDOM.
         * Supports:
         * - String: Renders as safe text (textContent).
         * - Object: A single VDOM object.
         * - Object[]: An array of VDOM objects.
         * @member {Object|Object[]|String} labelText_='LabelText'
         * @reactive
         */
        labelText_: 'LabelText',
        /**
         * defaults to px
         * @member {Number|String} labelWidth_=150
         * @reactive
         */
        labelWidth_: 150,
        /**
         * The maximum amount of chars which you can enter into this field
         * @member {Number|null} maxLength_=null
         * @reactive
         */
        maxLength_: null,
        /**
         * The minimum amount of chars which you can enter into this field
         * @member {Number|null} minLength_=null
         * @reactive
         */
        minLength_: null,
        /**
         * The hint inside the empty input, or `null` for none
         * @member {String|null} placeholderText_=null
         * @reactive
         */
        placeholderText_: null,
        /**
         * Setting `readOnly` means that the field may not be changed by user interaction.
         *
         * The input field will be read-only and other ways of changing the field's value
         * (such as by operating pickers) will be disabled.
         * @member {Boolean} readOnly_=false
         * @reactive
         */
        readOnly_: false,
        /**
         * Shows the visible input's string length below its right edge, followed by maxLength when set.
         * Uses the same UTF-16 string-length convention as maxLength validation.
         * @member {Boolean} showCharacterCount_=false
         * @reactive
         */
        showCharacterCount_: false,
        /**
         * True adds `labelOptionalText` to a label given as a string, unless the field is required
         * @member {Boolean} showOptionalText_=false
         * @reactive
         */
        showOptionalText_: false,
        /**
         * null => Follow the element's default behavior for spell checking
         * @member {Boolean|null} spellCheck_=false
         * @reactive
         */
        spellCheck_: false,
        /**
         * @member {String[]} subLabelBaseCls=['neo-textfield-sublabel']
         */
        subLabelBaseCls: ['neo-textfield-sublabel'],
        /**
         * @member {String[]} subLabelCls_=[]
         * @reactive
         */
        subLabelCls_: [],
        /**
         * A second label between the label and the input, which only shows while `labelPosition` is `'top'`
         * @member {String} subLabelText_=null
         * @reactive
         */
        subLabelText_: null,
        /**
         * @member {Object|Object[]|null} triggers_=null
         * @reactive
         */
        triggers_: null,
        /**
         * Using the alert state will display an empty but required field in orange instead of red.
         * Intended to get combined with form.Container: getFormState().
         * See apps/form as an example.
         * @member {Boolean} useAlertState_=false
         * @reactive
         */
        useAlertState_: false,
        /**
         * A string based value will get resolved into the closest controller which implements it
         * @member {Function|String|null} validator=null
         */
        validator: null,
        /**
         * get value can be xssProtected and values are escaped
         * @member {Boolean} xssProtected_=false
         * @reactive
         */
        xssProtected_: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'label', cls: [], style: {}},
            {tag: 'label', cls: []},
            {tag: 'input', cls: ['neo-textfield-input'], flag: 'neo-real-input', style: {}},
            {cls: ['neo-textfield-error-wrapper'], removeDom: true, cn: [
                {cls: ['neo-textfield-error']}
            ]},
            {tag: 'span', cls: ['neo-textfield-character-count'], removeDom: true}
        ]}
    }

    /**
     * Set this value to false, in case a field should display errors up front.
     * Otherwise, errors will stay hidden on mounting, unless you trigger validate(false).
     * @member {Boolean} clean=true
     */
    clean = true

    /**
     * Stores an error assigned externally through `error` / `form.Container#setErrors` so `validate()` can preserve it
     * until `value` changes or `error` is explicitly cleared (`null`), without freezing `validator`-computed errors.
     * @member {String|null} externalError=null
     * @protected
     */
    externalError = null

    /**
     * The value the DOM input reported last through `onInputValueChange()`, kept until a render writes the input's
     * value itself or the field unmounts. See {@link #afterVnodeSync} for what it restores.
     * @member {String|null} reportedInputValue=null
     * @protected
     */
    reportedInputValue = null

    /**
     * @member {WeakSet<Neo.form.field.trigger.Clear>} #generatedClearTriggers
     * @summary Identifies the Clear triggers installed by this field, not those supplied by an author.
     */
    #generatedClearTriggers = new WeakSet()

    /**
     * @member {WeakSet<Neo.form.field.trigger.Base>} #installedTriggers
     * @summary Identifies the triggers this field created itself, so an authored replacement can take the id back.
     */
    #installedTriggers = new WeakSet()

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {input     : me.onInputValueChange, scope: me},
            {mouseenter: me.onMouseEnter,       scope: me},
            {mouseleave: me.onMouseLeave,       scope: me}
        ])
    }

    /**
     * Triggered after the appName config got changed
     * @param {String} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);

        value && this.triggers?.forEach(item => {
            item.appName = value
        })
    }

    /**
     * Triggered after the autoCapitalize config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetAutoCapitalize(value, oldValue) {
        this.changeInputElKey('autocapitalize', value === 'off' || value === 'none' ? null : value)
    }

    /**
     * Triggered after the autoComplete config got changed
     * Chrome ignores a value of "off", so we stick to a different value instead
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAutoComplete(value, oldValue) {
        // while "off" is the correct value, browser vendors ignore it. Arbitrary strings do the trick.
        this.changeInputElKey('autocomplete', value ? null : 'no')
    }

    /**
     * @summary Installs a Clear trigger only when an authored or generated one is not already present.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetClearable(value, oldValue) {
        let me = this;

        if (value) {
            if (!me.hasTrigger('clear')) {
                me.triggers = [ClearTrigger, ...(me.triggers || [])];
                me.#generatedClearTriggers.add(me.getTrigger('clear'))
            }
        } else {
            me.removeTrigger('clear')
        }
    }

    /**
     * Triggered after the clearToOriginalValue config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetClearToOriginalValue(value, oldValue) {
        this.fire('changeClearToOriginalValue', {
            oldValue,
            value
        })
    }

    /**
     * @summary Projects boolean `disabled` onto the owning native input element while preserving `.neo-disabled`
     * and clearing transient focus or hover classes in a single VDOM update.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        let me         = this,
            isDisabled = Boolean(value),
            wasSilent  = me.silentVdomUpdate;

        me.silentVdomUpdate = true;

        super.afterSetDisabled(value, oldValue);

        if (isDisabled && oldValue !== undefined) {
            me.removeCls(['neo-focus', 'neo-hovered'])
        }

        me.changeInputElKey('disabled', isDisabled ? true : null, true);

        me.silentVdomUpdate = wasSilent;

        if (!wasSilent && oldValue !== undefined) {
            me.update()
        }
    }

    /**
     * Triggered after the disabledChars config got changed
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetDisabledChars(value, oldValue) {
        if (value) {
            let me = this;

            Neo.main.DomEvents.registerDisabledInputChars({
                chars   : value,
                id      : me.getInputEl().id,
                windowId: me.windowId
            })
        }
    }

    /**
     * Triggered after the editable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetEditable(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-not-editable', !value);
        me.cls = cls;

        me.updateReadOnlyState()
    }

    /**
     * Triggered after the error config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetError(value, oldValue) {
        if (oldValue !== undefined || value) {
            this.externalError = value
        }

        if (value && oldValue !== undefined) {
            this.clean = false
        }

        this.updateError(value)
    }

    /**
     * Triggered after the errorPositionAbsolute config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetErrorPositionAbsolute(value, oldValue) {
        let me  = this,
            cls = VDomUtil.find(me.vdom, {cls: 'neo-textfield-error'}).vdom.cls;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-absolute');

        me.update()
    }

    /**
     * Triggered after the hideLabel config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHideLabel(value, oldValue) {
        let me   = this,
            node = me.labelPosition === 'inline' ? me.getCenterBorderEl() : me.vdom.cn[0];

        node.removeDom = value;
        me.syncLabelAria();
        me.updateInputWidth()
    }

    /**
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let me        = this,
            inputEl   = me.getInputEl(),
            inputElId = me.getInputElId(),
            labelEl   = me.getLabelEl();

        inputEl.id  = inputElId;
        labelEl.id  = me.getLabelId();
        labelEl.for = inputElId
    }

    /**
     * Triggered after the inputPattern config got changed
     * @param {RegExp|null} value
     * @param {RegExp|null} oldValue
     * @protected
     */
    afterSetInputPattern(value, oldValue) {
        if (this.inputPatternDOM) {
            if (value) {
                value = value.toString();
                value = value.substring(1, value.length - 1)
            }

            this.changeInputElKey('pattern', value)
        }
    }

    /**
     * Triggered after the inputType config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetInputType(value, oldValue) {
        this.changeInputElKey('type', value)
    }

    /**
     * @summary Synchronizes the input spelling, optional count and value when inputValue changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetInputValue(value, oldValue) {
        let me    = this,
            {cls} = me;

        me.getInputEl().value = me.getInputElValue(value);

        NeoArray.toggle(cls, 'neo-has-content', me.hasContent());
        me.cls = cls;

        me.showCharacterCount && me.syncCharacterCount();
        me.updateValueFromInputValue(value)
    }

    /**
     * Triggered after the labelCls config got changed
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
     * Triggered after the labelOptionalText config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLabelOptionalText(value, oldValue) {
        this.labelText = this.labelText // triggers a vdom update
    }

    /**
     * @summary Rewires the label wrapper VDOM structure and input width when `labelPosition` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLabelPosition(value, oldValue) {
        let me          = this,
            {cls, vdom} = me,
            centerBorderElCls;

        vdom.cn[1].removeDom = value !== 'top' ? true : !Boolean(me.subLabelText);

        NeoArray.remove(cls, 'label-' + oldValue);
        NeoArray.add(cls, 'label-' + value);
        me.cls = cls; // todo: silent update if needed

        if (oldValue === 'inline') {
            vdom.cn[0]           = me.getLabelEl(); // remove the wrapper
            vdom.cn[0].removeDom = me.hideLabel;
            vdom.cn[0].width     = me.labelWidth;
            me.updateInputWidth()
        } else if (value === 'inline') {
            centerBorderElCls = ['neo-center-border'];
            vdom              = me.vdom;

            !me.isEmpty() && centerBorderElCls.push('neo-float-above');

            delete vdom.cn[0].width;

            vdom.cn[0] = {
                cls: ['neo-label-wrapper'],
                cn : [{
                    cls: ['neo-left-border']
                }, {
                    cls      : centerBorderElCls,
                    cn       : [vdom.cn[0]],
                    removeDom: me.hideLabel
                }, {
                    cls: ['neo-right-border']
                }]
            };

            me.updateInputWidth()
        } else {
            // changes from e.g. left to top
            me.updateInputWidth()
        }
    }

    /**
     * @summary Updates the rendered label text or child VDOM nodes when `labelText` changes.
     * @param {Object|Object[]|String|null} value
     * @param {Object|Object[]|String|null} oldValue
     * @protected
     */
    afterSetLabelText(value, oldValue) {
        let me      = this,
            labelEl = me.getLabelEl();

        if (me.labelId) {
            value = [{
                tag : 'span',
                cls : me.labelIdCls,
                text: me.labelId
            }, {
                tag : 'span',
                text: me.labelIdSeparator
            }, ...(value == null ? [] : Array.isArray(value) ? value : (Neo.isString(value) ? [{text: value}] : [value]))];

            labelEl.cn = value;
            delete labelEl.text
        } else {
            if (Neo.isString(value)) {
                labelEl.text = value;
                delete labelEl.cn
            } else if (value == null) {
                delete labelEl.cn;
                delete labelEl.text
            } else {
                labelEl.cn = Array.isArray(value) ? value : [value];
                delete labelEl.text
            }
        }

        me.syncLabelAria();
        me.update()
    }

    /**
     * Triggered after the labelWidth config got changed
     * @param {Number|String} value
     * @param {Number|String} oldValue
     * @protected
     */
    afterSetLabelWidth(value, oldValue) {
        if (this.labelPosition !== 'inline') {
            let me    = this,
                label = me.vdom.cn[0];

            label.width = value;
            !me.hideLabel && me.updateInputWidth()
        }
    }

    /**
     * @summary Applies the maximum length to validation, the native input and the optional counter.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetMaxLength(value, oldValue) {
        this.validate(); // silent
        this.showCharacterCount && this.syncCharacterCount();
        this.changeInputElKey('maxlength', value)
    }

    /**
     * Triggered after the minLength config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetMinLength(value, oldValue) {
        this.validate(); // silent
        this.changeInputElKey('minlength', value)
    }

    /**
     * @summary Propagates mount state to visible triggers and clears cached native input spelling on unmount.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (oldValue !== undefined) {
            let triggers = me.triggers || [],
                i        = 0,
                len      = triggers.length;

            // An unmounted input left the DOM, and what it reported left with it
            value || (me.reportedInputValue = null);

            for (; i < len; i++) {
                if (!triggers[i].vdom.removeDom) {
                    triggers[i].mounted = value
                }
            }
        }
    }

    /**
     * @summary Updates the placeholder and keeps the inline label floated while either text source is present.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetPlaceholderText(value, oldValue) {
        let me    = this,
            {cls} = me;

        me.changeInputElKey('placeholder', value === '' ? null : value);

        if (Neo.isEmpty(value) !== Neo.isEmpty(oldValue)) {
            NeoArray.toggle(cls, 'neo-has-content', me.hasContent());
            me.cls = cls
        }
    }

    /**
     * @summary Updates read-only styling, input attribute, and trigger visibility when `readOnly` changes.
     * @param {Boolean} value    The new read-only state
     * @param {Boolean} oldValue The previous read-only state
     * @protected
     */
    afterSetReadOnly(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-readonly');
        me.cls = cls;

        me.updateReadOnlyState();

        me.triggers?.forEach(trigger => {
            trigger.hidden = value ? true : (trigger.showOnHover && !trigger.isHovered) || trigger.getHiddenState?.() || false
        })
    }

    /**
     * Triggered after the required config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRequired(value, oldValue) {
        let me = this;

        me.silentVdomUpdate = true;

        oldValue !== undefined && me.validate(me.clean);
        me.changeInputElKey('required', value ? value : null);
        me.labelText = me.labelText; // apply the optional text if needed

        me.silentVdomUpdate = false;

        me.update()
    }

    /**
     * @summary Toggles the counter and its input description without changing the field's value policy.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowCharacterCount(value, oldValue) {
        if (!value && oldValue === undefined) return;

        let   me  = this,
              cls = me.cls;

        NeoArray.toggle(cls, 'neo-has-character-count', value);
        me.cls = cls;
        me.syncCharacterCount();
        me.update()
    }

    /**
     * Triggered after the showOptionalText config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowOptionalText(value, oldValue) {
        this.labelText = this.labelText // triggers a vdom update
    }

    /**
     * Triggered after the spellCheck config got changed
     * @param {Boolean|null} value
     * @param {Boolean|null} oldValue
     * @protected
     */
    afterSetSpellCheck(value, oldValue) {
        this.changeInputElKey('spellcheck', Neo.isBoolean(value) ? value : null)
    }

    /**
     * Triggered after the subLabelCls config got changed
     * @param {String[]} value
     * @param {String[]} oldValue
     * @protected
     */
    afterSetSubLabelCls(value, oldValue) {
        let me    = this,
            {cls} = me.vdom.cn[1];

        NeoArray.remove(cls, oldValue);
        NeoArray.add(cls, value);

        me.update()
    }

    /**
     * Triggered after the subLabelText config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSubLabelText(value, oldValue) {
        let me        = this,
            showLabel = me.labelPosition === 'top',
            subLabel  = me.vdom.cn[1];

        subLabel.removeDom = !showLabel;
        subLabel.text      = value;

        me.update()
    }

    /**
     * @summary Exchanges the triggers inside the input wrapper. What a field shows beside or around its input (chips,
     * a swatch, the type-ahead hint) stays, and the wrapper goes once nothing but the input is left in it.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetTriggers(value, oldValue) {
        let me           = this,
            {vdom}       = me,
            inputEl      = vdom.cn[2], // inputEl or inputWrapperEl
            isWrapped    = inputEl.flag === 'neo-input-wrapper',
            nodes        = isWrapped ? inputEl.cn.filter(node => !oldValue.some(item => item.id === node.componentId)) : [inputEl],
            postTriggers = value.filter(item => item.align !== 'start').sort((a, b) => b.weight - a.weight), // DESC
            preTriggers  = value.filter(item => item.align === 'start').sort((a, b) => a.weight - b.weight); // ASC

        if (me.readOnly) {
            value.forEach(trigger => {
                trigger.hidden = true
            })
        }

        nodes = [
            ...preTriggers.map( trigger => trigger.createVdomReference()),
            ...nodes,
            ...postTriggers.map(trigger => trigger.createVdomReference())
        ];

        if (isWrapped) {
            inputEl.cn = nodes;

            if (nodes.length === 1 && nodes[0].flag === 'neo-real-input') {
                // replacing the input wrapper div with the input tag
                vdom.cn[2]       = nodes[0];
                vdom.cn[2].width = inputEl.width
            }
        } else if (value.length > 0) {
            // wrap the input tag
            vdom.cn[2] = {
                cls  : ['neo-input-wrapper'],
                cn   : nodes,
                flag : 'neo-input-wrapper',
                id   : me.getInputWrapperId(),
                width: inputEl.width
            };

            delete inputEl.width
        }

        // Last, so the vdom never holds a reference to a destroyed trigger
        oldValue?.forEach(item => {
            if (!me.getTrigger(item.type)) {
                item.destroy()
            }
        });

        me.promiseUpdate().then(() => {
            me.updateTriggerVnodes()
        })
    }

    /**
     * @summary Syncs the input, the validation and the value-derived classes (`neo-is-dirty`, `neo-empty-required`).
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this,
            cls;

        if (oldValue !== undefined) {
            me.externalError = null
        }

        me.silentVdomUpdate = true;

        me.updateInputValueFromValue(value);

        me.validate(); // silent

        cls = me.cls;
        NeoArray.toggle(cls, 'neo-is-dirty', oldValue === undefined ? false : me.isDirty);
        me.useAlertState && NeoArray.toggle(cls, 'neo-empty-required', me.isEmpty() && me.required);
        me.cls = cls;

        me.silentVdomUpdate = false;

        me.update();

        super.afterSetValue(value, oldValue) // fires the change event
    }

    /**
     * Triggered after the width config got changed
     * @param {Number|String} value
     * @param {Number|String} oldValue
     * @protected
     */
    afterSetWidth(value, oldValue) {
        super.afterSetWidth(value, oldValue);
        this.updateInputWidth()
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        value && this.triggers?.forEach(item => {
            item.windowId = value
        })
    }

    /**
     * A render lands with the vnode it was diffed against, the field's own render or an ancestor's that covered it.
     * When the user typed after that render collected its payload, the vnode no longer holds what the DOM shows, and
     * `onInputValueChange()`'s sync is undone: the next render would write a stale value over newer typing. Unless
     * that render wrote the input's value itself, the DOM still shows the reported value, so the vnode gets it back.
     * A first render built the input from the vnode, which leaves the report nothing to restore.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        let me                   = this,
            {reportedInputValue} = me;

        if (reportedInputValue !== null) {
            let inputId = me.getInputElId();

            if (!deltas || deltas.some(delta => delta.id === inputId && (delta.action === 'removeNode' || Object.hasOwn(delta.attributes || {}, 'value')))) {
                me.reportedInputValue = null
            } else {
                let {vnode} = VNodeUtil.find(me.vnode, me.getInputElId()) || {};

                vnode && (vnode.attributes.value = reportedInputValue)
            }
        }

        super.afterVnodeSync(deltas)
    }

    /**
     * Return a shallow copy of the triggers config
     * @param {Array|null} value
     * @protected
     */
    beforeGetTriggers(value) {
        if (Array.isArray(value)) {
            return [...value]
        }

        return value
    }

    /**
     * Triggered before the autoCapitalize config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetAutoCapitalize(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'autoCapitalize', 'autoCapitalizeValues')
    }

    /**
     * @summary Compiles a text pattern into a RegExp and keeps a RegExp as it is.
     * @param {RegExp|String|null} value The pattern to store
     * @returns {RegExp|null}
     * @protected
     */
    beforeSetInputPattern(value) {
        return Neo.isString(value) ? new RegExp(value) : value
    }

    /**
     * Triggered before the labelCls config gets changed.
     * @param {String[]} value
     * @param {String[]} oldValue
     * @protected
     */
    beforeSetLabelCls(value, oldValue) {
        return NeoArray.union(value || [], this.labelBaseCls)
    }

    /**
     * Triggered before the labelPosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetLabelPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'labelPosition')
    }

    /**
     * Triggered before the labelText config gets changed.
     * Only a String label gets the optional text; null and VDOM labels pass through unchanged.
     * @param {Object|Object[]|String|null} value
     * @param {Object|Object[]|String|null} oldValue
     * @protected
     * @returns {Object|Object[]|String|null}
     */
    beforeSetLabelText(value, oldValue) {
        if (!Neo.isString(value)) {
            return value
        }

        let me                = this,
            labelOptionalText = me.labelOptionalText,
            hasOptionalText   = value.endsWith(labelOptionalText);

        if (me.showOptionalText && !me.required) {
            if (!hasOptionalText) {
                value += labelOptionalText
            }
        } else if (value && hasOptionalText) {
            value = value.replace(labelOptionalText, '')
        }

        return value
    }

    /**
     * Triggered before the subLabelCls config gets changed
     * @param {String[]} value
     * @param {String[]} oldValue
     * @returns {String[]}
     * @protected
     */
    beforeSetSubLabelCls(value, oldValue) {
        return NeoArray.union(value || [], this.subLabelBaseCls)
    }

    /**
     * Triggered before the triggers config gets changed
     * @param {Object|Object[]} value
     * @param {Object[]} oldValue
     * @returns {Object[]} the parsed triggers config
     * @protected
     * @returns {Object|Object[]}
     */
    beforeSetTriggers(value, oldValue) {
        if (!value) {
            value = [];
        } else if (!Array.isArray(value)) {
            value = [value]
        }

        let me                  = this,
            {appName, windowId} = me;

        value.forEach((item, index) => {
            if (item.isClass) {
                value[index] = Neo.create(item, {
                    appName,
                    id   : me.getTriggerId(item.prototype.type),
                    field: me,
                    windowId
                });

                me.#installedTriggers.add(value[index])
            } else if (!(item instanceof BaseTrigger)) {
                if (!item.module && !item.ntype) {
                    item.ntype = 'trigger'
                }

                if (item.module) {
                    item.className = item.module.prototype.className
                }

                // A saved field carries `className`, not `module`: a rebuilt trigger keeps the id the class
                // path hands out. While a trigger of the same type the field installed itself still stands,
                // an authored replacement takes a fresh id: the config comparison works over ids, so the
                // replacement must not look like the value it replaces.
                if (item.className) {
                    let type            = Neo.ns(item.className, false)?.prototype?.type ?? item.className.split('.').pop().toLowerCase(),
                        deterministicId = me.getTriggerId(type),
                        standing        = Neo.getComponent(deterministicId);

                    if (standing && !me.#installedTriggers.has(standing)) {
                        value[index] = standing;
                        return
                    }

                    if (standing) {
                        standing.destroy(false, true)
                    } else {
                        item.id = deterministicId
                    }
                }

                value[index] = Neo[item.className ? 'create' : 'ntype']({
                    ...item,
                    appName,
                    field: me,
                    windowId
                })
            }
        });

        return value
    }

    /**
     * Triggered before the value config gets changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        if (value === null || value === '') {
            return this.emptyValue
        }

        return value
    }

    /**
     * Resets the field to its original value or null depending on the clearToOriginalValue config
     */
    clear() {
        let me = this;

        me.value = me.clearToOriginalValue ? me.getOriginalValue() : null;
        me.fire('clear')
    }

    /**
     *
     * @param args
     */
    destroy(...args) {
        let me = this;

        if (me.disabledChars) {
            Neo.main.DomEvents.unregisterDisabledInputChars({
                id      : me.getInputEl().id,
                windowId: me.windowId
            })
        }

        me.triggers?.forEach(trigger => {
            trigger.destroy()
        });

        super.destroy(...args)
    }

    /**
     * Calls focus() on the inputEl node instead
     * @param {Object|String} [data={}] Focus options object; any id is replaced by the field's input element
     * @override
     */
    focus(data={}) {
        let options = Neo.isObject(data) ? data : {};

        super.focus({...options, id: this.getInputElId()})
    }

    /**
     * @summary The pattern somebody chose as text without flags. A pattern with flags stays a RegExp, so data lists it as missing.
     * @param {RegExp|null} value The stored pattern
     * @returns {String|RegExp|undefined} `undefined` for the class default, text for a pattern without flags, the pattern itself otherwise
     * @protected
     */
    getAuthoredInputPattern(value) {
        let classDefault = this.constructor.config.inputPattern;

        if (Neo.isEqual(value, classDefault)) {
            return
        }

        if (!value?.flags) {
            return value?.source ?? null
        }

        return value
    }

    /**
     * @summary The label classes somebody chose, without the ones this class adds to every label.
     * @param {String[]|null} value The stored classes
     * @returns {String[]|undefined} `undefined` leaves the key out
     * @protected
     */
    getAuthoredLabelCls(value) {
        let me      = this,
            written = (me.originalConfig?.labelCls || me.constructor.config.labelCls_ || []).flat();

        return value?.filter(name => written.includes(name) || !me.labelBaseCls.includes(name))
    }

    /**
     * @summary The sub label classes somebody chose, without the ones this class adds to every sub label.
     * @param {String[]|null} value The stored classes
     * @returns {String[]|undefined} `undefined` leaves the key out
     * @protected
     */
    getAuthoredSubLabelCls(value) {
        let me      = this,
            written = (me.originalConfig?.subLabelCls || me.constructor.config.subLabelCls_ || []).flat();

        return value?.filter(name => written.includes(name) || !me.subLabelBaseCls.includes(name))
    }

    /**
     * @summary The authored triggers, excluding only the Clear instances installed by this field.
     * @param {Neo.form.field.trigger.Base[]|null} value The stored triggers
     * @returns {Neo.form.field.trigger.Base[]|undefined}
     * @protected
     */
    getAuthoredTriggers(value) {
        return value?.filter(trigger => !this.#generatedClearTriggers.has(trigger))
    }

    /**
     * @summary The class names without the `neo-` prefix that this class adds to `cls` by itself.
     * @returns {String[]}
     * @protected
     */
    getStateCls() {
        let {labelPosition} = this;

        return labelPosition ? [`label-${labelPosition}`] : []
    }

    /**
     * @summary Selects the input's text, so the next keystroke replaces it instead of appending.
     *
     * Selection is the same node's next step after {@link #focus}, and the facts it needs — the input element's id
     * and the field's `windowId` — are the field's own. Callers reaching for `Neo.main.DomAccess.selectNode()`
     * directly have to reassemble both. Omitting the range selects the whole value: `selectNode()` clamps its own.
     * @param {Number} [start=0]
     * @param {Number} [end] Defaults to the end of the value.
     */
    selectText(start=0, end) {
        let me = this;

        Neo.main.DomAccess.selectNode({end, id: me.getInputElId(), start, windowId: me.windowId})
    }

    /**
     * @returns {Object|null}
     */
    getCenterBorderEl() {
        return VDomUtil.find(this.vdom, {cls: 'neo-center-border'})?.vdom || null
    }

    /**
     * @returns {Object|null}
     */
    getInputEl() {
        return VDomUtil.find(this.vdom, {flag: 'neo-real-input'})?.vdom || null
    }

    /**
     * @returns {String}
     */
    getInputElId() {
        return `${this.id}__input`
    }

    /**
     * What the input's vdom says for an input value. `value` is trimmed, the DOM is not: a space typed at either end
     * is in the input and in the vnode, and a vdom holding the trimmed spelling would make every render write it back
     * over the input, with whatever was typed while that render was on its way. So while the DOM's last report is such
     * a spelling, the vdom keeps the report. A native empty string likewise stays in the vnode when the model uses
     * null for empty. Explicit value writes and renderer corrections still reach the input.
     * @param {*} value
     * @returns {*}
     * @protected
     */
    getInputElValue(value) {
        let me                   = this,
            {reportedInputValue} = me;

        if (Neo.isString(reportedInputValue) && reportedInputValue !== value && reportedInputValue.trim() === value) {
            return reportedInputValue
        }

        let renderedValue = me.containsFocus ? value : me.inputValueRenderer(value);

        return value === null && renderedValue === null && reportedInputValue === '' ? '' : renderedValue
    }

    /**
     * Calculates the new inputWidth based on the labelWidth & total width
     * @returns {Number|null} null in case this.width is unknown
     */
    getInputWidth() {
        let me          = this,
            ignoreLabel = me.hideLabel || me.labelPosition === 'bottom' || me.labelPosition === 'inline' || me.labelPosition === 'top',
            labelWidth  = ignoreLabel ? 0 : me.labelWidth,
            {width}     = me;

        if (labelWidth && width) {
            return parseInt(width) - parseInt(labelWidth)
        } else if (width) {
            return width
        }

        return null
    }

    /**
     * @returns {String}
     */
    getInputWrapperId() {
        return `${this.id}__input-wrapper`
    }

    /**
     * @returns {Object|null}
     */
    getLabelEl() {
        return VDomUtil.find(this.vdom, {tag: 'label'})?.vdom || null
    }

    /**
     * @returns {String}
     */
    getLabelId() {
        return `${this.id}__label`
    }

    /**
     * @summary Returns the value to restore on Clear or Reset. A picker can restore a different value than it submits.
     * @returns {*}
     */
    getOriginalValue() {
        return this.originalConfig.value
    }

    /**
     * @returns {*}
     */
    getSubmitValue() {
        let superSubmitValue = super.getSubmitValue();

        return this.xssProtected ? StringUtil.escapeHtml(superSubmitValue) : superSubmitValue
    }

    /**
     * @param {String} type
     * @returns {Neo.form.field.trigger.Base|null}
     */
    getTrigger(type) {
        let me       = this,
            triggers = me.triggers || [],
            i        = 0,
            len      = triggers.length;

        for (; i < len; i++) {
            if (triggers[i].type === type) {
                return triggers[i]
            }
        }

        return null
    }

    /**
     * @param {String} id
     * @returns {Neo.form.field.trigger.Base|null}
     */
    getTriggerById(id) {
        let me       = this,
            triggers = me.triggers || [],
            i        = 0,
            len      = triggers.length;

        for (; i < len; i++) {
            if (triggers[i].id === id) {
                return triggers[i]
            }
        }

        return null
    }

    /**
     * @param {String} type
     * @protected
     * @returns {String} The trigger node id
     */
    getTriggerId(type) {
        return this.id + '-trigger-' + type
    }

    /**
     * @returns {Boolean}
     */
    hasContent() {
        let value = this.inputValue;

        return this.placeholderText?.length > 0 || value !== null && value.toString().length > 0
    }

    /**
     * Finds a trigger by a given type config
     * @param {String} type
     * @returns {Boolean}
     */
    hasTrigger(type) {
        let triggers = this.triggers || [],
            i        = 0,
            len      = triggers.length;

        for (; i < len; i++) {
            if (triggers[i].type === type) {
                return true
            }
        }

        return false
    }

    /**
     * Transform an input node value before applied to this.value.
     * Override as needed
     * @param {*} value
     * @returns {*}
     */
    inputValueAdjustor(value) {
        return value
    }

    /**
     * Transform a value before getting rendered.
     * Override as needed
     * @param {*} value
     * @returns {*}
     */
    inputValueRenderer(value) {
        return value
    }

    /**
     * @returns {Boolean}
     */
    isEmpty() {
        return !(this.value?.toString().length > 0)
    }

    /**
     * @returns {Boolean}
     */
    isEmptyAndRequired() {
        return this.isEmpty() && this.required
    }

    /**
     * @returns {Boolean}
     */
    isValid() {
        this.validate(true); // silent

        return this.error ? false : super.isValid()
    }

    /**
     * @param args
     * @returns {Object} config
     */
    mergeConfig(...args) {
        let me       = this,
            config   = super.mergeConfig(...args),
            triggers = config.triggers || me.triggers;

        me[triggers ? 'triggers' : '_triggers'] = triggers;

        delete config.triggers;
        return config
    }

    /**
     * @summary Marks the field focused when editable or non-readOnly.
     * @param {Object} data
     * @param {Object[]} data.path
     * @protected
     */
    onFocusEnter(data) {
        super.onFocusEnter(data);

        let me    = this,
            {cls} = me;

        if (!me.readOnly) {
            NeoArray.add(cls, 'neo-focus');
            me.cls = cls
        }
    }

    /**
     * @summary Settles validation and input normalization, then updates the optional visible count.
     * @param {Object} data
     * @param {Object[]} data.oldPath
     * @protected
     */
    onFocusLeave(data) {
        let me      = this,
            inputEl = me.getInputEl();

        if (!me.readOnly) {
            me.validate(false);

            me.removeCls('neo-focus')
        }

        if (Neo.isString(me.value)) {
            me.value = me.value.trim()
        }

        // Spaces typed at either end stayed in the input while the typing went on (see getInputElValue())
        if (Neo.isString(inputEl.value) && inputEl.value !== inputEl.value.trim()) {
            inputEl.value = me.inputValueRenderer(me.inputValue)
        }

        me.showCharacterCount && me.syncCharacterCount();
        me.update();

        super.onFocusLeave(data)
    }

    /**
     * @summary Preserves the reported native spelling while synchronizing the value and optional counter.
     * @param {Object} data
     * @protected
     */
    onInputValueChange(data) {
        let me         = this,
            oldValue   = me.value,
            inputValue = data.value;

        // Find the VNode for the real input element within the component's vnode tree.
        let {vnode: inputVNode} = VNodeUtil.find(me.vnode, me.getInputElId()) || {};

        if (inputVNode) {
            // This is the critical synchronization step. The user's input has changed the
            // real DOM on the Main Thread. We must manually update our "last known state"
            // (this.vnode) to match this reality *before* the next diffing cycle runs.
            // This prevents the Engine from sending a redundant delta update that could
            // overwrite the user's input or cause cursor jumps.
            // Required e.g. for validation -> revert a wrong user input
            inputVNode.attributes.value = inputValue;
            me.reportedInputValue       = inputValue
        }

        if (Neo.isString(inputValue)) {
            inputValue = inputValue.trim()
        }

        me.clean      = false;
        me.inputValue = me.inputValueAdjustor(inputValue); // updates this.value

        // A space at either end changes no config, so afterSetInputValue() never ran for it
        me.getInputEl().value = me.getInputElValue(me.inputValue);

        if (me.showCharacterCount) {
            me.syncCharacterCount();
            me.update()
        }

        me.fireUserChangeEvent(me.value, oldValue)
    }

    /**
     * @param {Object} data
     */
    onMouseEnter(data) {
        let me    = this,
            {cls} = me;

        if (!me.readOnly) {
            NeoArray.add(cls, 'neo-hovered');
            me.cls = cls
        }
    }

    /**
     * @param {Object} data
     */
    onMouseLeave(data) {
        let me = this;

        if (!me.readOnly) {
            me.removeCls('neo-hovered')
        }
    }

    /**
     * Removes all triggers of a given type
     * @param {String} type
     * @param {Boolean} [silent=false] true prevents a vdom update
     * @param {Array} [triggerSource] pass a shallow copy of this.triggers
     * @returns {Boolean} true in case a trigger was found & removed
     */
    removeTrigger(type, silent = false, triggerSource) {
        let me       = this,
            hasMatch = false,
            triggers = triggerSource || me.triggers || [],
            i        = 0,
            len      = triggers.length,
            trigger;

        for (; i < len; i++) {
            trigger = triggers[i];

            if (trigger.type === type) {
                NeoArray.remove(triggers, trigger);
                len--;
                hasMatch = true
            }
        }

        if (hasMatch && !silent) {
            me.triggers = triggers
        }

        return hasMatch
    }

    /**
     * @summary Resets the field and its dirty baseline to `value` (or `emptyValue`) in a single VDOM update and fires `change` last.
     *
     * Restores `clean` to its initial configuration, clears any active or external error silently before
     * delegating to `super.reset(value)`, and syncs validation plus `neo-is-dirty` in one `update()` even when
     * the current value already matches the accepted baseline. A reset is not a repair: it drops `neo-repaired`
     * together with the error it clears.
     * @param {*} [value=null]
     */
    reset(value = null) {
        let me        = this,
            isClean   = me.originalConfig.clean ?? true,
            oldValue  = me.value,
            wasSilent = me.silentVdomUpdate,
            cls;

        me.externalError = null;

        me.silentVdomUpdate = true;
        me.removeCls(['neo-invalid', 'neo-repaired']);
        me.silentVdomUpdate = wasSilent;

        if (me.clearToOriginalValue) {
            if (value !== null) {
                me.originalConfig.value = value
            } else {
                value = me.getOriginalValue()
            }
        }

        if (value === null || value === '') {
            value = me.emptyValue
        }

        if (isClean) {
            me.clean = false;
            me.updateError(null, true)
        }

        me.clean = isClean;

        super.reset(value);

        if (me.value === oldValue) {
            me.silentVdomUpdate = true;
            me.validate();

            cls = me.cls;
            NeoArray.toggle(cls, 'neo-is-dirty', me.isDirty);
            me.cls = cls;

            me.silentVdomUpdate = false;
            me.update()
        }
    }

    /**
     * @summary Projects the visible input spelling into the counter, preserving other accessible descriptions.
     * Does not write the input value or schedule a render; input/config hooks own those operations.
     * @protected
     */
    syncCharacterCount() {
        let   me           = this,
              counter      = VDomUtil.find(me.vdom, {cls: 'neo-textfield-character-count'}).vdom,
              input        = me.getInputEl(),
              id           = `${me.id}__character-count`,
              descriptions = String(input['aria-describedby'] || '').split(/\s+/).filter(value => value && value !== id);

        counter.id        = id;
        counter.removeDom = !me.showCharacterCount;

        if (me.showCharacterCount) {
            let length = String(input.value ?? '').length;
            counter.text = me.characterCountText({length, maxLength: me.maxLength});
            descriptions.push(id)
        }

        if (descriptions.length) input['aria-describedby'] = descriptions.join(' ');
        else delete input['aria-describedby']
    }

    /**
     * @summary Keeps a custom string label available through aria-label while the visible label is hidden.
     * @protected
     */
    syncLabelAria() {
        let me        = this,
            labelText = me.labelText,
            ariaLabel = me.hideLabel && Neo.isString(labelText) && labelText !== 'LabelText' ? labelText : null;

        me.changeInputElKey('aria-label', ariaLabel, true)
    }

    /**
     * @summary Updates the field's invalid and repaired CSS classes and error wrapper VDOM in a single batched render.
     *
     * An error that a mounted field showed and then cleared, by any path (an edit, a value set in code, a withdrawn
     * external error), leaves `neo-repaired`: the field was broken and is mended. An error cleared before mounting
     * was never seen, so it leaves no mark. A new error replaces the mark with `neo-invalid`, and `reset()` drops
     * both. `readOnly` and `disabled` keep the mark while their own borders paint. The class is a visual memory
     * only: no text, ARIA attribute or behaviour reads it.
     * @param {String|null} value
     * @param {Boolean} silent=false
     */
    updateError(value, silent = false) {
        let me    = this,
            {cls} = me,
            errorNode, errorWrapper;

        if (!(me.clean && !me.mounted)) {
            me._error           = value;
            me.silentVdomUpdate = true;

            if (value) {
                NeoArray.remove(cls, 'neo-repaired')
            } else if (me.mounted && cls.includes('neo-invalid')) {
                NeoArray.add(cls, 'neo-repaired')
            }

            NeoArray[value ? 'add' : 'remove'](cls, 'neo-invalid');
            me.cls = cls;

            errorWrapper = VDomUtil.find(me.vdom, {cls: 'neo-textfield-error-wrapper'}).vdom;
            errorNode    = errorWrapper.cn[0];

            if (value) {
                errorNode.text = value
            } else {
                delete errorNode.text
            }

            errorWrapper.removeDom = !value;

            me.silentVdomUpdate = false;

            !silent && me.update()
        }
    }

    /**
     * Override this method as needed inside class extensions.
     * @param {*} value
     * @protected
     */
    updateInputValueFromValue(value) {
        this.inputValue = value
    }

    /**
     * Calculates the new inputWidth based on the labelWidth & total width
     * @protected
     */
    updateInputWidth() {
        let me         = this,
            inputEl    = me.vdom.cn[2],
            inputWidth = me.getInputWidth();

        if (inputWidth !== null && inputWidth !== me.width) {
            inputEl.width = inputWidth
        } else {
            delete inputEl.width
        }

        me.update()
    }

    /**
     * The DOM based readonly attribute needs to honor the editable & readOnly configs
     */
    updateReadOnlyState() {
        let me = this;

        me.changeInputElKey('readonly', !me.editable || me.readOnly || null)
    }

    /**
     * Since triggers do not get vnodeInitialized, assign the relevant props
     */
    updateTriggerVnodes() {
        let me          = this,
            triggerRoot = me.vnode?.childNodes[1],
            childNodes  = triggerRoot?.childNodes || [],
            trigger;

        childNodes.forEach(vnode => {
            trigger = me.getTriggerById(vnode.id);

            trigger && Object.assign(trigger, {
                vnode,
                _mounted         : true,
                _vnodeInitialized: true
            })
        })
    }

    /**
     * Override this method as needed inside class extensions.
     * @param {String} inputValue
     * @protected
     */
    updateValueFromInputValue(inputValue) {
        this.value = inputValue
    }

    /**
     * Checks for client-side field errors
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        let me                                                    = this,
            {inputPattern, maxLength, minLength, required, value} = me,
            returnValue                                           = true,
            valueLength                                           = value?.toString().length,
            isEmpty                                               = value !== 0 && (!value || valueLength < 1),
            errorParam                                            = {inputPattern, maxLength, minLength, valueLength},
            errorText;

        if (!silent) {
            // in case we manually call validate(false) on a form or field before it is mounted, we do want to see errors.
            me.clean = false
        }

        if (isEmpty) {
            if (required) {
                me._error   = me.errorTextRequired;
                returnValue = false
            }
        } else {
            if (Neo.isNumber(maxLength) && valueLength > maxLength) {
                me._error   = me.errorTextMaxLength(errorParam);
                returnValue = false
            } else if (Neo.isNumber(minLength) && valueLength < minLength) {
                me._error   = me.errorTextMinLength(errorParam);
                returnValue = false
            } else if (inputPattern && !inputPattern.test(value)) {
                me._error   = me.errorTextInputPattern(errorParam);
                returnValue = false
            } else if (me.validator) {
                me.bindCallback(me.validator, 'validator');

                errorText = me.validator(me);

                if (errorText !== true) {
                    me._error   = errorText;
                    returnValue = false
                }
            }
        }

        if (returnValue) {
            if (me.externalError) {
                me._error   = me.externalError;
                returnValue = false
            } else {
                me._error = null
            }
        }

        !me.clean && me.updateError(me._error, silent);

        return !returnValue ? false : super.validate(silent)
    }
    /**
     * @summary Serializes the field's input, label and counter configuration.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            autoCapitalize    : me.autoCapitalize,
            autoComplete      : me.autoComplete,
            clearable         : me.clearable,
            editable          : me.editable,
            hideLabel         : me.hideLabel,
            inputPattern      : me.inputPattern?.toString(),
            inputType         : me.inputType,
            inputValue        : me.inputValue,
            labelPosition     : me.labelPosition,
            labelText         : me.labelText,
            maxLength         : me.maxLength,
            minLength         : me.minLength,
            placeholderText   : me.placeholderText,
            readOnly          : me.readOnly,
            showCharacterCount: me.showCharacterCount,
            triggers          : me.triggers?.map(trigger => trigger.toJSON())
        }
    }
}

/**
 * Fires when {@link #clearToOriginalValue} changes.
 * @event changeClearToOriginalValue
 * @param {Object}  data
 * @param {Boolean} data.oldValue
 * @param {Boolean} data.value
 */

/**
 * Fires after `clear()` emptied the field or gave it back its original value. Carries no data.
 * @event clear
 */

export default Neo.setupClass(Text);
