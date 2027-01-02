import BaseField                 from '../../form/field/Base.mjs';
import Button                    from '../../button/Base.mjs';
import Catalog                   from '../../localization/Catalog.mjs';
import CheckBox                  from '../../form/field/CheckBox.mjs';
import Component                 from '../../component/Base.mjs';
import Container                 from '../../container/Base.mjs';
import FormContainer             from '../../form/Container.mjs';
import NumberField               from '../../form/field/Number.mjs';
import SelectField               from '../../form/field/Select.mjs';
import SplitButton               from '../../button/Split.mjs';
import TextArea                  from '../../form/field/TextArea.mjs';
import TextField                 from '../../form/field/Text.mjs';
import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';

const
    invisibleCharsRE = /[^\P{Cf}\u200C\u200D]|[\p{Zl}\p{Zp}]/gu,
    maxTimeoutMs     = 2147483647;

/**
 * @summary Renders a chat interrupt card for tool approvals, confirmations, and structured or free-text user input.
 *
 * Composes keyed `message`, `details`, and `actions` slots via `[mergeFrom]` while keeping `actions` outside any
 * `<form>` and ensuring every action button (including `Neo.button.Split`) carries `type="button"` so pressing Enter
 * in a field never triggers Allow or Submit. Renders untrusted agent text strictly via VDOM `text` inside an
 * app-owned frame, enforces single-answer locking across double-clicks and pooled row recycling, and switches live
 * to the expired state when `expiresAt` arrives.
 *
 * @class Neo.chat.part.Interrupt
 * @extends Neo.container.Base
 */
class Interrupt extends Container {
    /**
     * @member {Object} i18n English defaults and translator context for interrupt card copy and controls.
     */
    static i18n = {
        'neo.chat.part.interrupt.action.allowConversation'      : {context: 'Menu item label granting approval for the current conversation', default: 'Allow for this conversation'},
        'neo.chat.part.interrupt.action.allowMore'              : {context: 'Accessible name on the split-button dropdown trigger beside Allow once', default: 'More allow options'},
        'neo.chat.part.interrupt.action.allowOnce'              : {context: 'Primary approval button label permitting a single tool call execution', default: 'Allow once'},
        'neo.chat.part.interrupt.action.cancel'                 : {context: 'Secondary button label cancelling an input request without submitting', default: 'Cancel'},
        'neo.chat.part.interrupt.action.continueWithout'        : {context: 'Only action button shown after an interrupt expires', default: 'Go on without it'},
        'neo.chat.part.interrupt.action.deny'                   : {context: 'Refusal button label rejecting a requested tool call', default: 'Deny'},
        'neo.chat.part.interrupt.action.no'                     : {context: 'Negative response button label on a confirmation interrupt', default: 'No'},
        'neo.chat.part.interrupt.action.submit'                 : {context: 'Primary submission button label on an input-required interrupt', default: 'Submit'},
        'neo.chat.part.interrupt.action.yes'                    : {context: 'Affirmative response button label on a confirmation interrupt', default: 'Yes'},
        'neo.chat.part.interrupt.agentPromptLabel'              : {context: 'App-owned attribution label framing untrusted agent prompt text', default: 'Agent request'},
        'neo.chat.part.interrupt.expiredNotice'                 : {context: 'Notice shown when an interrupt passes its expiresAt deadline', default: 'This request expired before a response was submitted.'},
        'neo.chat.part.interrupt.heading.confirmation'          : {context: 'Card heading for a yes/no confirmation interrupt', default: 'Confirmation required'},
        'neo.chat.part.interrupt.heading.expired'               : {context: 'Card heading once an interrupt has expired', default: 'Request expired'},
        'neo.chat.part.interrupt.heading.input'                 : {context: 'Card heading for an input-required or custom interrupt', default: 'Input required'},
        'neo.chat.part.interrupt.heading.resolved'              : {context: 'Card heading after an interrupt has been resolved or cancelled', default: 'Decision recorded'},
        'neo.chat.part.interrupt.heading.toolCall'              : {context: 'Card heading for a tool-call approval interrupt', default: 'Tool approval required'},
        'neo.chat.part.interrupt.input.label'                   : {context: 'Field label for a plain-text interrupt response', default: 'Response'},
        'neo.chat.part.interrupt.input.placeholder'             : {context: 'Placeholder text inside a plain-text interrupt response input', default: 'Enter your response…'},
        'neo.chat.part.interrupt.json.invalid'                  : {context: 'Inline validation error when a complex-schema JSON response fails to parse', default: 'Enter valid JSON.'},
        'neo.chat.part.interrupt.json.label'                    : {context: 'Field label for the JSON fallback textarea used by complex response schemas', default: 'JSON response'},
        'neo.chat.part.interrupt.json.placeholder'              : {context: 'Placeholder example inside the JSON fallback textarea', default: 'Enter valid JSON…'},
        'neo.chat.part.interrupt.missingMessage'                : {context: 'Warning when a confirmation interrupt has no message; only No is shown', default: 'Confirmation requested without a message. Only No is available.'},
        'neo.chat.part.interrupt.missingTool'                   : {context: 'Warning when a tool_call interrupt references a missing toolCallId; {id} is the ID', default: 'The referenced tool call ({id}) could not be found in this message. Only Deny is available.', params: ['id']},
        'neo.chat.part.interrupt.missingToolUnnamed'            : {context: 'Warning when a tool_call interrupt has no resolvable tool call', default: 'The referenced tool call could not be found in this message. Only Deny is available.'},
        'neo.chat.part.interrupt.number.exclusiveMax'           : {context: 'Inline validation error when a numeric input is not strictly below exclusiveMaximum; {max} is the bound', default: 'Must be less than {max}.', params: ['max']},
        'neo.chat.part.interrupt.number.exclusiveMin'           : {context: 'Inline validation error when a numeric input is not strictly above exclusiveMinimum; {min} is the bound', default: 'Must be greater than {min}.', params: ['min']},
        'neo.chat.part.interrupt.number.integer'                : {context: 'Inline validation error when an integer schema field receives a fractional number', default: 'Enter a whole number.'},
        'neo.chat.part.interrupt.number.invalid'                : {context: 'Inline validation error when a numeric schema field cannot be parsed as a finite number', default: 'Enter a valid number.'},
        'neo.chat.part.interrupt.number.max'                    : {context: 'Inline validation error when a numeric input exceeds maximum; {max} is the bound', default: 'Must be at most {max}.', params: ['max']},
        'neo.chat.part.interrupt.number.min'                    : {context: 'Inline validation error when a numeric input is below minimum; {min} is the bound', default: 'Must be at least {min}.', params: ['min']},
        'neo.chat.part.interrupt.number.multipleOf'             : {context: 'Inline validation error when a numeric input is not a multiple of multipleOf; {step} is the divisor', default: 'Must be a multiple of {step}.', params: ['step']},
        'neo.chat.part.interrupt.resolution.allowedConversation': {context: 'Resolution label after approving a tool call for the conversation', default: 'Allowed for this conversation'},
        'neo.chat.part.interrupt.resolution.allowedOnce'        : {context: 'Resolution label after approving a tool call once', default: 'Allowed once'},
        'neo.chat.part.interrupt.resolution.approved'           : {context: 'Resolution label after an affirmative confirmation or approval', default: 'Approved'},
        'neo.chat.part.interrupt.resolution.cancelled'          : {context: 'Resolution label after cancelling or continuing past an expired interrupt', default: 'Cancelled'},
        'neo.chat.part.interrupt.resolution.denied'             : {context: 'Resolution label after denying a tool call or answering No', default: 'Denied'},
        'neo.chat.part.interrupt.resolution.submitted'          : {context: 'Resolution label after submitting an input response', default: 'Submitted'},
        'neo.chat.part.interrupt.toolLabel'                     : {context: 'Header showing the tool name inside a tool_call approval card; {name} is the tool name', default: 'Tool: {name}', params: ['name']}
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.part.Interrupt'
         * @protected
         */
        className: 'Neo.chat.part.Interrupt',
        /**
         * @member {String} ntype='chat-part-interrupt'
         * @protected
         */
        ntype: 'chat-part-interrupt',
        /**
         * Deep-merged configuration overrides applied to the `actions` container slot via `[mergeFrom]`.
         * @member {Object|null} actionsConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        actionsConfig: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * @member {String[]} baseCls=['neo-chat-part-interrupt','neo-container']
         */
        baseCls: ['neo-chat-part-interrupt', 'neo-container'],
        /**
         * Deep-merged configuration overrides applied to the `details` container slot via `[mergeFrom]`.
         * @member {Object|null} detailsConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        detailsConfig: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * Optional shared `Map<String, Object>` keyed by interrupt ID preserving half-typed form values across
         * pooled row recycling until the interrupt is resolved or cancelled.
         * @member {Map<String, Object>|null} drafts={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         */
        drafts: {[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * Keyed composite layout (`message`, `details`, `actions`) merged via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true, clone: 'deep', merge: 'deep',
            value         : {
                message: {
                    module: Container, [mergeFrom]: 'messageConfig', baseCls: ['neo-chat-part-interrupt-message', 'neo-container'], layout: 'base', weight: 10,
                    items : {
                        heading: {module: Component, baseCls: ['neo-chat-part-interrupt-heading']},
                        prompt : {
                            module: Component, baseCls: ['neo-chat-part-interrupt-prompt'], hidden: true,
                            vdom  : {cls: ['neo-chat-part-interrupt-prompt'], cn: [
                                {tag: 'span', cls: ['neo-chat-part-interrupt-prompt-label']},
                                {tag: 'p',    cls: ['neo-chat-part-interrupt-prompt-text']}
                            ]}
                        }
                    }
                },
                details: {module: Container, [mergeFrom]: 'detailsConfig', baseCls: ['neo-chat-part-interrupt-details', 'neo-container'], hidden: true, layout: 'base', weight: 20},
                actions: {module: Container, [mergeFrom]: 'actionsConfig', baseCls: ['neo-chat-part-interrupt-actions', 'neo-container'], hidden: true, layout: 'base', weight: 30}
            }
        },
        /**
         * Uses base layout so `message`, `details`, and `actions` size intrinsically via CSS flexbox.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Deep-merged configuration overrides applied to the `message` container slot via `[mergeFrom]`.
         * @member {Object|null} messageConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        messageConfig: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * Interrupt message part rendered by this component. Uses reference equality without cloning.
         * @member {Object|null} part_={[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * Owning message record reference used to locate referenced `toolCall` parts.
         * @member {Object|null} record_={[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        record_: {[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * @member {Object} _vdom={tag:'section',cn:[]}
         */
        _vdom:
        {tag: 'section', cn: []}
    }

    /** @member {String|null} #currentState=null */
    #currentState = null
    /** @member {Number|Object|null} #expiryTimerId=null */
    #expiryTimerId = null
    /** @member {String|null} #inputMode=null */
    #inputMode = null
    /** @member {Object|null|undefined} #lastPart=undefined */
    #lastPart = undefined
    /** @member {Object|null|undefined} #lastToolCall=undefined */
    #lastToolCall = undefined
    /** @member {String|null} #lockedInterruptId=null */
    #lockedInterruptId = null
    /** @member {Object|null} #lockedRecord=null */
    #lockedRecord = null
    /** @member {Number} #submitVersion=0 */
    #submitVersion = 0
    /**
     * Ordered mapping from synthetic form field names (`field-0`, `field-1`, ...) back to original
     * `responseSchema.properties` keys so untrusted agent property names never reach `form.Container`.
     * @member {Array<{fieldName: String, prop: Object, propKey: String, required: Boolean}>|null} schemaFields=null
     * @protected
     */
    schemaFields = null

    /**
     * @summary Resets any stale single-resolve lock for a different interrupt or record and reconciles card state.
     * @param {Object|null} value    Incoming interrupt part
     * @param {Object|null} oldValue Previous interrupt part
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me = this;

        if (!value || value.id !== me.#lockedInterruptId || me.record !== me.#lockedRecord) {
            me.#lockedInterruptId = null;
            me.#lockedRecord     = null
        }
        if (me.isConstructed) me.syncState()
    }

    /**
     * @summary Clears a single-resolve lock held for a previous record and re-syncs a card referencing a tool call
     * only when that tool call inside `record.parts` changed.
     * @param {Object|null} value    Incoming message record
     * @param {Object|null} oldValue Previous message record
     * @protected
     */
    afterSetRecord(value, oldValue) {
        let me          = this,
            lockCleared = false;

        if (me.#lockedInterruptId !== null && me.record !== me.#lockedRecord) {
            me.#lockedInterruptId = null;
            me.#lockedRecord     = null;
            lockCleared          = true
        }

        if (me.isConstructed && (lockCleared || (me.hasToolCallRef(me.part) && me.resolveToolCall(me.part) !== me.#lastToolCall))) {
            me.syncState(true)
        }
    }

    /**
     * @summary Applies saved draft values onto newly built schema, text, or JSON input configs.
     * @param {Object} fieldConfig Field or field-group config produced by {@link #buildSchemaFormConfig}
     * @param {Object} saved       Saved draft values keyed by field name
     * @protected
     */
    applySavedDraftToConfig(fieldConfig, saved) {
        let target = Array.isArray(fieldConfig?.items) ? fieldConfig.items[0] : fieldConfig,
            name   = target?.name;

        if (!target || !name || !Object.hasOwn(saved, name)) return;

        if (target.module === CheckBox) {
            target.checked = Boolean(saved[name])
        } else {
            target.value = saved[name]
        }
    }

    /**
     * @summary Tracks live user edits on form fields inside {@link #drafts} so pooled row recycling preserves half-typed answers.
     * @param {Neo.container.Base|null} container Form or nested field-group container
     * @param {String}                  partId    Active interrupt identifier
     * @protected
     */
    bindDraftFields(container, partId) {
        let me = this;

        if (!container || !me.drafts || !partId) return;

        container.items?.forEach(item => {
            if (item instanceof BaseField) {
                item.on('change', () => {
                    if (me.isDestroyed || me.part?.id !== partId || me.part?.resolution != null) return;

                    let next = {...(me.drafts.get(partId) || {})};

                    next[item.name] = item instanceof CheckBox ? Boolean(item.checked) : item.value;
                    me.drafts.set(partId, next)
                })
            } else if (item instanceof Container) {
                me.bindDraftFields(item, partId)
            }
        })
    }

    /**
     * @summary Builds one Neo form field (or field + description group) config from a simple JSON Schema property.
     * @param {Object}  data             Field descriptor payload
     * @param {String}  [data.fieldName] Synthetic form field name isolating agent keys from `form.Container`
     * @param {String}  data.key         Original schema property key used for fallback label generation
     * @param {Object}  data.prop        JSON Schema property definition
     * @param {Boolean} data.required    True when the schema lists `key` in `required`
     * @returns {Object} Field or wrapper container config for `Neo.form.Container`
     * @protected
     */
    buildFieldConfig({fieldName, key, prop, required}) {
        let me          = this,
            description = typeof prop.description === 'string' && prop.description.trim().length > 0
                ? me.escapeControlChars(prop.description) : '',
            label       = me.escapeControlChars(typeof prop.title === 'string' && prop.title.length > 0 ? prop.title : me.formatFieldLabel(key)),
            name        = fieldName ?? key,
            config;

        if (Array.isArray(prop.enum)) {
            config = {
                module : SelectField, labelPosition: 'top', labelText: label, name,
                options: prop.enum.map(item => ({id: item, name: me.escapeControlChars(String(item))})), required
            };
            if (prop.default !== undefined) config.value = prop.default
        } else if (prop.type === 'boolean') {
            return {
                module        : CheckBox, checked: prop.default === true, hideLabel: true, name,
                uncheckedValue: false, value: true,
                valueLabel    : description || label
            }
        } else if (prop.type === 'number' || prop.type === 'integer') {
            // Bounds or a coarser step would correct the number as Submit takes the focus, so the validator checks the schema.
            config = {
                module                : NumberField, clearable: false, labelPosition: 'top', labelText: label, name, required,
                disabledChars         : null,
                errorTextInvalidNumber: me.t('neo.chat.part.interrupt.number.invalid'),
                maxValue              : null,
                minValue              : null,
                stepSize              : Number.MIN_VALUE,
                useLocalizedFormat    : true,
                useSpinButtons        : false,
                validator             : field => me.validateNumericField(field, prop)
            };
            if (Neo.isNumber(prop.default)) config.value = prop.default
        } else {
            config = {
                module: TextField, clearable: false, emptyValue: '', labelPosition: 'top', labelText: label,
                name, required
            };
            if (Neo.isNumber(prop.minLength))     config.minLength = prop.minLength;
            if (Neo.isNumber(prop.maxLength))     config.maxLength = prop.maxLength;
            if (typeof prop.default === 'string') config.value     = prop.default
        }

        if (description) {
            return {
                module: Container, baseCls: ['neo-chat-part-interrupt-field-group', 'neo-container'], layout: 'base',
                items : [config, {
                    module: Component, baseCls: ['neo-chat-part-interrupt-field-description'],
                    tag   : 'p', text: description
                }]
            }
        }

        return config
    }

    /**
     * @summary Builds the `Neo.form.Container` config for plain text, simple `responseSchema`, or JSON fallback input.
     * @param {Object|null|undefined} schema Optional JSON Schema attached to the interrupt
     * @returns {Object} Form container config
     * @protected
     */
    buildSchemaFormConfig(schema) {
        let me    = this,
            saved = me.part?.id ? me.drafts?.get(me.part.id) : null,
            items, requiredSet;

        me.schemaFields = null;

        if (schema == null) {
            me.#inputMode = 'text';
            items         = [{
                module         : TextField, clearable: false, emptyValue: '', labelPosition: 'top',
                labelText      : me.t('neo.chat.part.interrupt.input.label'), name: 'text',
                placeholderText: me.t('neo.chat.part.interrupt.input.placeholder')
            }]
        } else if (me.isSimpleObjectSchema(schema)) {
            me.#inputMode   = 'schema';
            me.schemaFields = [];
            requiredSet     = new Set(Array.isArray(schema.required) ? schema.required : []);
            items           = Object.entries(schema.properties).map(([propKey, prop], index) => {
                let fieldName = `field-${index}`,
                    required  = requiredSet.has(propKey);

                me.schemaFields.push({fieldName, prop, propKey, required});
                return me.buildFieldConfig({fieldName, key: propKey, prop, required})
            })
        } else {
            me.#inputMode = 'json';
            items         = [{
                module         : TextArea, cls: ['neo-chat-part-interrupt-json-field'], labelPosition: 'top',
                labelText      : me.t('neo.chat.part.interrupt.json.label'), name: 'json',
                placeholderText: me.t('neo.chat.part.interrupt.json.placeholder'), required: true, rows: 4
            }]
        }

        if (saved && Neo.isObject(saved)) {
            items.forEach(item => me.applySavedDraftToConfig(item, saved))
        }

        return {module: FormContainer, baseCls: ['neo-chat-part-interrupt-form', 'neo-form-container'], layout: 'base', items}
    }

    /**
     * @summary Builds the tool call preview component or missing-tool warning for an interrupt referencing a tool call.
     * @param {Object} part Interrupt part object
     * @returns {Object} Component config for the `details` slot
     * @protected
     */
    buildToolCallDetails(part) {
        let me       = this,
            toolCall = me.resolveToolCall(part),
            argsText, cn, toolName;

        if (!toolCall) {
            return {
                module: Component, baseCls: ['neo-chat-part-interrupt-notice', 'neo-chat-part-interrupt-missing-tool'],
                tag   : 'p',
                text  : part.toolCallId
                    ? me.t('neo.chat.part.interrupt.missingTool', {id: me.escapeControlChars(String(part.toolCallId))})
                    : me.t('neo.chat.part.interrupt.missingToolUnnamed')
            }
        }

        argsText = me.formatJson(toolCall.parsedArgs ?? toolCall.args);
        toolName = me.escapeControlChars(toolCall.name || toolCall.id || '');
        cn       = [{tag: 'div', cls: ['neo-chat-part-interrupt-tool-name'], text: me.t('neo.chat.part.interrupt.toolLabel', {name: toolName})}];
        if (argsText) cn.push({tag: 'pre', cls: ['neo-chat-part-interrupt-tool-args'], cn: [{tag: 'code', text: argsText}]});
        return {module: Component, baseCls: ['neo-chat-part-interrupt-tool'], vdom: {cls: ['neo-chat-part-interrupt-tool'], cn}}
    }

    /**
     * @summary Cancels any pending wall-clock expiry timer.
     * @protected
     */
    clearExpiryTimer() {
        let me = this;

        if (me.#expiryTimerId !== null) {
            clearTimeout(me.#expiryTimerId);
            me.#expiryTimerId = null
        }
    }

    /**
     * @summary Clears the expiry timer and invalidates pending async submit validation before destroying the component.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.#submitVersion++;
        me.clearExpiryTimer();
        super.destroy(...args)
    }

    /**
     * @summary Recursively disables every descendant form field inside a container immediately on resolution.
     * @param {Neo.container.Base|null} container Form or nested field-group container
     * @protected
     */
    disableFormFields(container) {
        container?.items?.forEach(item => {
            if (item instanceof BaseField) {
                item.disabled = true
            } else if (item instanceof Container) {
                this.disableFormFields(item)
            }
        })
    }

    /**
     * @summary Enforces expiry and single-resolve locking, disables controls immediately, and fires `resolve`.
     * @param {Object} data           Resolution emission payload
     * @param {*}      [data.payload] Optional structured resolution payload
     * @param {String} data.status    Resolution status (`'resolved'` or `'cancelled'`)
     * @protected
     */
    emitResolve({payload, status}) {
        let me     = this,
            {part} = me,
            eventData;

        if (!part || part.resolution != null || me.isLockHeld(part)) return;

        if (status !== 'cancelled' && me.isPartExpired(part)) {
            me.syncState(true);
            return
        }

        me.#lockedInterruptId = part.id;
        me.#lockedRecord     = me.record;
        me.drafts?.delete(part.id);
        me.clearExpiryTimer();
        me.lockControls();

        eventData = {component: me, interruptId: part.id, status};
        if (payload !== undefined) eventData.payload = payload;
        me.fire('resolve', eventData)
    }

    /**
     * @summary Escapes invisible Unicode format, line-separator, and paragraph-separator characters as `\u{XXXX}`,
     * preserving `U+200C` (ZWNJ) and `U+200D` (ZWJ) so ligatures and ZWJ emoji render intact.
     * @param {*} text Value to sanitize for visible display
     * @returns {String}
     * @protected
     */
    escapeControlChars(text) {
        return String(text ?? '').replace(invisibleCharsRE, ch => `\\u{${ch.codePointAt(0).toString(16).padStart(4, '0')}}`)
    }

    /**
     * @summary Converts a schema property identifier into a readable human label.
     * @param {String} key Schema property name
     * @returns {String}
     * @protected
     */
    formatFieldLabel(key) {
        let words = String(key || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
        return words ? words.charAt(0).toUpperCase() + words.slice(1) : ''
    }

    /**
     * @summary Safely formats a value as pretty-printed JSON with invisible/bidi control characters visibly escaped.
     * @param {*} value Arbitrary value to format
     * @returns {String}
     * @protected
     */
    formatJson(value) {
        if (value === null || value === undefined) return '';

        let formatted;

        if (typeof value === 'string') {
            try {formatted = JSON.stringify(JSON.parse(value), null, 2)} catch {formatted = value}
        } else {
            try {formatted = JSON.stringify(value, null, 2)} catch {formatted = String(value)}
        }

        return this.escapeControlChars(formatted)
    }

    /**
     * @summary Produces a localized summary label and optional payload preview for an answered interrupt.
     * @param {Object} resolution Resolution object `{status, payload?, resolvedAt?}`
     * @returns {{detail: String, label: String}}
     * @protected
     */
    formatResolutionSummary(resolution) {
        let me      = this,
            payload = resolution?.payload;

        if (resolution?.status === 'cancelled') return {detail: '', label: me.t('neo.chat.part.interrupt.resolution.cancelled')};

        if (payload?.approved === true) {
            if (payload.scope === 'conversation') return {detail: '', label: me.t('neo.chat.part.interrupt.resolution.allowedConversation')};
            if (payload.scope === 'once')         return {detail: '', label: me.t('neo.chat.part.interrupt.resolution.allowedOnce')};
            return {detail: '', label: me.t('neo.chat.part.interrupt.resolution.approved')}
        }

        if (payload?.approved === false) return {detail: '', label: me.t('neo.chat.part.interrupt.resolution.denied')};

        if (typeof payload?.text === 'string' && Object.keys(payload).length === 1) {
            return {detail: me.escapeControlChars(payload.text), label: me.t('neo.chat.part.interrupt.resolution.submitted')}
        }

        return {detail: payload !== undefined ? me.formatJson(payload) : '', label: me.t('neo.chat.part.interrupt.resolution.submitted')}
    }

    /**
     * @summary Formats a resolution timestamp for display using the active locale.
     * @param {String|Number|Date|null|undefined} value Raw ISO or epoch timestamp
     * @returns {String}
     * @protected
     */
    formatTimestamp(value) {
        if (value === null || value === undefined || value === '') return '';

        let date   = value instanceof Date ? value : new Date(value),
            locale = this.getLocaleProvider?.()?.getLocale?.() || undefined;

        if (Number.isNaN(date.getTime())) return String(value);

        try {
            return new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format(date)
        } catch {
            return date.toISOString()
        }
    }

    /**
     * @summary Returns the action button configs for the current interrupt part and state. Subclasses may override.
     * @param {Object|null} part Interrupt part object
     * @returns {Object[]} Ordered action button configs (refusal/cancel first in DOM and Tab order)
     * @protected
     */
    getActions(part) {
        let me    = this,
            state = me.getCardState(part);

        if (state === 'empty' || state === 'resolved') return [];

        if (state === 'expired') {
            return [{
                module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-continue'],
                handler: 'up.onContinueWithoutClick', text: me.t('neo.chat.part.interrupt.action.continueWithout'), ui: 'secondary'
            }]
        }

        if (part.reason === 'tool_call') {
            let items = [{
                module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-deny'],
                handler: 'up.onDenyClick', text: me.t('neo.chat.part.interrupt.action.deny'), tone: 'danger', ui: 'secondary'
            }];

            if (me.resolveToolCall(part)) {
                items.push({
                    module             : SplitButton, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-allow'],
                    handler            : 'up.onAllowOnceClick',
                    menu               : [{handler: 'up.onAllowConversationClick', text: me.t('neo.chat.part.interrupt.action.allowConversation')}],
                    text               : me.t('neo.chat.part.interrupt.action.allowOnce'),
                    triggerButtonConfig: {ariaLabel: me.t('neo.chat.part.interrupt.action.allowMore')},
                    ui                 : 'primary'
                })
            }

            return items
        }

        if (part.reason === 'confirmation') {
            let items = [{
                module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-no'],
                handler: 'up.onDenyClick', text: me.t('neo.chat.part.interrupt.action.no'), ui: 'secondary'
            }];

            if (me.hasPromptMessage(part) && (!me.hasToolCallRef(part) || me.resolveToolCall(part))) {
                items.push({
                    module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-yes'],
                    handler: 'up.onConfirmYesClick', text: me.t('neo.chat.part.interrupt.action.yes'), ui: 'primary'
                })
            }

            return items
        }

        let items = [{
            module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-cancel'],
            handler: 'up.onCancelClick', text: me.t('neo.chat.part.interrupt.action.cancel'), ui: 'secondary'
        }];

        if (!me.hasToolCallRef(part) || me.resolveToolCall(part)) {
            items.push({
                module : Button, cls: ['neo-chat-part-interrupt-action', 'neo-chat-part-interrupt-submit'],
                handler: 'up.onSubmitClick', text: me.t('neo.chat.part.interrupt.action.submit'), ui: 'primary'
            })
        }

        return items
    }

    /**
     * @summary Computes the current lifecycle state of an interrupt part.
     * @param {Object|null} part Interrupt part object
     * @returns {'empty'|'resolved'|'expired'|'active'}
     * @protected
     */
    getCardState(part) {
        if (!part) return 'empty';
        if (part.resolution != null) return 'resolved';
        return this.isPartExpired(part) ? 'expired' : 'active'
    }

    /**
     * @summary Returns the detail content config for the current interrupt part and state. Subclasses may override.
     * @param {Object|null} part Interrupt part object
     * @returns {Object|Object[]|null} Component config(s) for the `details` slot, or `null`
     * @protected
     */
    getDetailsConfig(part) {
        let me    = this,
            state = me.getCardState(part),
            cn, formatted, items, summary;

        me.#inputMode   = null;
        me.schemaFields = null;

        if (state === 'empty') return null;

        if (state === 'resolved') {
            summary   = me.formatResolutionSummary(part.resolution);
            formatted = me.formatTimestamp(part.resolution?.resolvedAt);
            cn        = [{tag: 'span', cls: ['neo-chat-part-interrupt-resolution-label'], text: summary.label}];

            if (formatted) cn.push({tag: 'time', cls: ['neo-chat-part-interrupt-resolution-time'], datetime: String(part.resolution.resolvedAt), text: formatted});
            if (summary.detail) cn.push({tag: 'pre', cls: ['neo-chat-part-interrupt-resolution-detail'], cn: [{tag: 'code', text: summary.detail}]});
            return {module: Component, baseCls: ['neo-chat-part-interrupt-resolution'], vdom: {cls: ['neo-chat-part-interrupt-resolution'], cn}}
        }

        if (state === 'expired') {
            return {
                module: Component, baseCls: ['neo-chat-part-interrupt-notice', 'neo-chat-part-interrupt-expired-notice'],
                tag   : 'p', text: me.t('neo.chat.part.interrupt.expiredNotice')
            }
        }

        if (part.reason === 'tool_call') {
            return me.buildToolCallDetails(part)
        }

        if (part.reason === 'confirmation') {
            items = [];

            if (!me.hasPromptMessage(part)) {
                items.push({
                    module: Component, baseCls: ['neo-chat-part-interrupt-notice', 'neo-chat-part-interrupt-missing-message'],
                    tag   : 'p', text: me.t('neo.chat.part.interrupt.missingMessage')
                })
            }

            if (me.hasToolCallRef(part)) {
                items.push(me.buildToolCallDetails(part))
            }

            return items.length === 0 ? null : (items.length === 1 ? items[0] : items)
        }

        items = [];

        if (me.hasToolCallRef(part)) {
            items.push(me.buildToolCallDetails(part));
            if (!me.resolveToolCall(part)) return items[0]
        }

        items.push(me.buildSchemaFormConfig(part.responseSchema));
        return items.length === 1 ? items[0] : items
    }

    /**
     * @summary Parses `part.expiresAt` into an epoch millisecond timestamp, or `null` when absent or invalid.
     * @param {Object|null} part Interrupt part object
     * @returns {Number|null}
     * @protected
     */
    getExpiryMs(part) {
        let raw = part?.expiresAt,
            ms;

        if (raw === null || raw === undefined || raw === '') return null;
        if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
        ms = raw instanceof Date ? raw.getTime() : Date.parse(raw);
        return Number.isNaN(ms) ? null : ms
    }

    /**
     * @summary Returns the active `Neo.form.Container` inside the `details` slot, if one is rendered.
     * @returns {Neo.form.Container|null}
     * @protected
     */
    getFormContainer() {
        return this.getReference('details')?.items?.find(item => item instanceof FormContainer) ?? null
    }

    /**
     * @summary Returns the localized app-owned heading for the current state and interrupt reason.
     * @param {Object}      data       Heading lookup payload
     * @param {Object|null} data.part  Interrupt part object
     * @param {String}      data.state Current card state
     * @returns {String}
     * @protected
     */
    getHeadingText({part, state}) {
        let me = this;

        if (state === 'resolved')            return me.t('neo.chat.part.interrupt.heading.resolved');
        if (state === 'expired')             return me.t('neo.chat.part.interrupt.heading.expired');
        if (part?.reason === 'tool_call')    return me.t('neo.chat.part.interrupt.heading.toolCall');
        if (part?.reason === 'confirmation') return me.t('neo.chat.part.interrupt.heading.confirmation');
        return me.t('neo.chat.part.interrupt.heading.input')
    }

    /**
     * @summary Returns true when `part.message` contains non-whitespace text.
     * @param {Object|null} part Interrupt part object
     * @returns {Boolean}
     * @protected
     */
    hasPromptMessage(part) {
        return typeof part?.message === 'string' && part.message.trim().length > 0
    }

    /**
     * @summary Returns true when an interrupt either uses `reason: 'tool_call'` or names a `toolCallId`.
     * @param {Object|null} part Interrupt part object
     * @returns {Boolean}
     * @protected
     */
    hasToolCallRef(part) {
        return Boolean(part?.reason === 'tool_call' || (typeof part?.toolCallId === 'string' && part.toolCallId.length > 0))
    }

    /**
     * @summary Returns true when the single-resolve lock is held for `part` on the currently bound record.
     * @param {Object|null} part Interrupt part object
     * @returns {Boolean}
     * @protected
     */
    isLockHeld(part) {
        let me = this;
        return Boolean(part && me.#lockedInterruptId === part.id && me.#lockedRecord === me.record)
    }

    /**
     * @summary Checks `multipleOf` on exact decimals, because `0.3 % 0.1` isn't 0 for floating-point numbers.
     * @param {Neo.form.field.Number} field Field holding the number
     * @param {Number}                step  Positive `multipleOf` divisor
     * @returns {Boolean}
     * @protected
     */
    isMultipleOf(field, step) {
        let value    = field.parseDecimal(field.value),
            divisor  = field.parseDecimal(step),
            exponent = Math.min(value.exponent, divisor.exponent),
            scale    = decimal => decimal.coefficient * 10n ** BigInt(decimal.exponent - exponent);

        return scale(value) % scale(divisor) === 0n
    }

    /**
     * @summary Returns true when `part.expiresAt` is valid and has reached or passed the wall clock.
     * @param {Object|null} part Interrupt part object
     * @returns {Boolean}
     * @protected
     */
    isPartExpired(part) {
        let ms = this.getExpiryMs(part);
        return ms !== null && Date.now() >= ms
    }

    /**
     * @summary Returns true when `schema` is a flat object schema whose properties are simple scalar or enum fields.
     * @param {*} schema Candidate JSON Schema object
     * @returns {Boolean}
     * @protected
     */
    isSimpleObjectSchema(schema) {
        let entries;

        if (
            !Neo.isObject(schema) || schema.type !== 'object' || !Neo.isObject(schema.properties) ||
            schema.oneOf || schema.anyOf || schema.allOf || schema.not || schema.$ref || schema.patternProperties
        ) {
            return false
        }

        entries = Object.values(schema.properties);
        if (entries.length === 0) return false;

        return entries.every(prop => {
            if (!Neo.isObject(prop) || prop.$ref || prop.oneOf || prop.anyOf || prop.allOf || prop.not) return false;
            if (Array.isArray(prop.enum)) return prop.enum.length > 0 && prop.enum.every(v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
            return prop.type === 'string' || prop.type === 'number' || prop.type === 'integer' || prop.type === 'boolean'
        })
    }

    /**
     * @summary Disables active action buttons and form fields immediately after the first resolution activation.
     * @protected
     */
    lockControls() {
        let me = this;

        me.getReference('actions')?.items?.forEach(item => {item.disabled = true});
        me.disableFormFields(me.getFormContainer())
    }

    /**
     * @summary Handles the `Allow for this conversation` split-button menu option.
     * @param {Object} [data] Click or menu activation event data
     * @protected
     */
    onAllowConversationClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({payload: {approved: true, scope: 'conversation'}, status: 'resolved'})
    }

    /**
     * @summary Handles the primary `Allow once` split-button click.
     * @param {Object} [data] Click event data
     * @protected
     */
    onAllowOnceClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({payload: {approved: true, scope: 'once'}, status: 'resolved'})
    }

    /**
     * @summary Handles the `Cancel` button click on input interrupts.
     * @param {Object} [data] Click event data
     * @protected
     */
    onCancelClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({status: 'cancelled'})
    }

    /**
     * @summary Handles the `Yes` button click on confirmation interrupts.
     * @param {Object} [data] Click event data
     * @protected
     */
    onConfirmYesClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({payload: {approved: true}, status: 'resolved'})
    }

    /**
     * @summary Populates initial card slots and expiry timer once construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.syncState(true)
    }

    /**
     * @summary Handles the `Go on without it` button click on expired interrupts.
     * @param {Object} [data] Click event data
     * @protected
     */
    onContinueWithoutClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({status: 'cancelled'})
    }

    /**
     * @summary Handles `Deny` (tool call) and `No` (confirmation) button clicks.
     * @param {Object} [data] Click event data
     * @protected
     */
    onDenyClick(data) {
        if (data?.detail > 1) return;
        this.emitResolve({payload: {approved: false}, status: 'resolved'})
    }

    /**
     * @summary Transitions the card live to expired state when `part.expiresAt` arrives.
     * @protected
     */
    onExpiryTimer() {
        let me = this;

        me.#expiryTimerId = null;
        if (!me.part || me.part.resolution != null) return;
        me.isPartExpired(me.part) ? me.syncState(true) : me.scheduleExpiryTimer(me.part)
    }

    /**
     * @summary Re-resolves localized card headings, labels, notices, and buttons when locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        let me = this;

        super.onLocaleChange(payload);
        if (me.isConstructed) me.syncState(true)
    }

    /**
     * @summary Validates the form or JSON input and emits `resolve` with the submitted payload.
     * @param {Object} [data] Click event data
     * @returns {Promise<void>}
     * @protected
     */
    async onSubmitClick(data) {
        if (data?.detail > 1) return;

        let me             = this,
            {part, record} = me,
            submitVersion  = ++me.#submitVersion,
            entries, field, form, isEmpty, parsed, payload, raw, valid, val, values;

        if (!part || part.resolution != null || me.isLockHeld(part)) return;

        if (me.isPartExpired(part)) {
            me.syncState(true);
            return
        }

        form = me.getFormContainer();

        if (!form) {
            me.emitResolve({payload: {}, status: 'resolved'});
            return
        }

        if (me.#inputMode === 'json') {
            field = form.items?.[0];
            raw   = typeof field?.value === 'string' ? field.value.trim() : '';

            try {parsed = raw ? JSON.parse(raw) : undefined} catch {parsed = undefined}

            if (parsed === undefined || (part.responseSchema?.type === 'object' && !Neo.isObject(parsed))) {
                if (field) field.error = me.t('neo.chat.part.interrupt.json.invalid');
                return
            }

            if (field) field.error = null;
            me.emitResolve({payload: parsed, status: 'resolved'});
            return
        }

        valid = await form.validate();
        if (!valid || me.#submitVersion !== submitVersion || me.part !== part || me.record !== record) return;

        values = await form.getSubmitValues();
        if (me.#submitVersion !== submitVersion || me.part !== part || me.record !== record) return;

        if (me.#inputMode === 'text') {
            payload = {text: values.text ?? ''}
        } else {
            entries = [];

            for (let {fieldName, prop, propKey, required} of me.schemaFields || []) {
                val     = Object.hasOwn(values, fieldName) ? values[fieldName] : undefined;
                isEmpty = Array.isArray(prop.enum) || prop.type === 'boolean'
                    ? (val === null || val === undefined)
                    : (val === null || val === undefined || val === '');

                if (!required && isEmpty) continue;
                entries.push([propKey, val])
            }

            payload = Object.fromEntries(entries)
        }

        me.emitResolve({payload, status: 'resolved'})
    }

    /**
     * @summary Locates the `toolCall` part referenced by `part.toolCallId` strictly on the owning message record.
     * @param {Object|null} part Interrupt part object
     * @returns {Object|null} Matching `toolCall` part or `null` when missing
     * @protected
     */
    resolveToolCall(part) {
        let id    = part?.toolCallId,
            parts = this.record?.parts;

        return id && Array.isArray(parts) ? (parts.find(item => item?.type === 'toolCall' && item.id === id) ?? null) : null
    }

    /**
     * @summary Hands focus from departing interrupt controls to the containing transcript when a card resolves or expires.
     * @param {String|null} prevState Previous lifecycle state before synchronization
     * @param {String}      state     Incoming lifecycle state
     * @protected
     */
    restoreTranscriptFocus(prevState, state) {
        let me          = this,
            actions     = me.getReference('actions'),
            form        = me.getFormContainer(),
            resolved    = (prevState === 'active' || prevState === 'expired') && state === 'resolved',
            expired     = prevState === 'active' && state === 'expired',
            restoreFrom = null,
            rows;

        if (!resolved && !expired) return;

        rows = me.up('chat-message-rows');
        if (!rows) return;

        if (form?.containsFocus) {
            restoreFrom = form.id
        } else if (actions?.containsFocus) {
            restoreFrom = expired
                ? (actions.items?.find(item => item.containsFocus)?.id ?? actions.id)
                : actions.id
        }

        if (restoreFrom) {
            Neo.main.DomAccess.focus({
                id           : rows.id,
                preventScroll: true,
                restoreFrom,
                windowId     : rows.windowId
            })
        }
    }

    /**
     * @summary Arms a wall-clock timeout for `part.expiresAt` so active cards transition live on expiry.
     * @param {Object|null} part Interrupt part object
     * @protected
     */
    scheduleExpiryTimer(part) {
        let me = this,
            delay, ms;

        me.clearExpiryTimer();
        if (!part || part.resolution != null || me.isLockHeld(part)) return;

        ms = me.getExpiryMs(part);
        if (ms === null) return;

        delay             = Math.max(0, ms - Date.now() + 1);
        me.#expiryTimerId = setTimeout(() => me.onExpiryTimer(), Math.min(delay, maxTimeoutMs))
    }

    /**
     * @summary Rebuilds the `actions` container from {@link #getActions}, enforcing `type="button"` on split buttons.
     * @param {Object}      data        Action sync payload
     * @param {Boolean}     data.locked True when buttons should immediately render disabled
     * @param {Object|null} data.part   Current interrupt part
     * @protected
     */
    syncActions({locked, part}) {
        let me      = this,
            actions = me.getReference('actions'),
            configs = me.getActions(part);

        if (!actions) return;

        actions.removeAll(true, true);

        if (Array.isArray(configs) && configs.length > 0) {
            actions.add(configs, true);
            actions.items.forEach(item => {
                if (item instanceof SplitButton) item.getVdomRoot().type = 'button';
                if (locked) item.disabled = true
            })
        }

        actions.setSilent({
            hidden     : actions.items.length === 0,
            updateDepth: -1
        });
        actions.update()
    }

    /**
     * @summary Rebuilds the `details` container from {@link #getDetailsConfig}.
     * @param {Object}      data        Details sync payload
     * @param {Boolean}     data.locked True when form controls should immediately render disabled
     * @param {Object|null} data.part   Current interrupt part
     * @protected
     */
    syncDetails({locked, part}) {
        let me      = this,
            details = me.getReference('details'),
            config  = me.getDetailsConfig(part),
            items   = Array.isArray(config) ? config : (config ? [config] : []);

        if (!details) return;

        details.removeAll(true, true);

        if (items.length > 0) {
            details.add(items, true);
            me.schemaFields?.forEach(({fieldName, prop}) => {
                // A phone shows only digits for a whole number
                if (prop.type === 'integer' && !prop.enum) {
                    me.down({name: fieldName}).changeInputElKey('inputmode', 'numeric', true)
                }
            });
            if (locked) {
                me.disableFormFields(me.getFormContainer())
            } else if (part?.id && me.getCardState(part) === 'active') {
                me.bindDraftFields(me.getFormContainer(), part.id)
            }
        }

        details.setSilent({
            hidden     : details.items.length === 0,
            updateDepth: -1
        });
        details.update()
    }

    /**
     * @summary Synchronizes ARIA alert role, state modifiers, framed agent prompt, details, actions, and expiry timer.
     * @param {Boolean} [force=false] True forces a full slot resync even when part and state match
     * @protected
     */
    syncState(force=false) {
        let me       = this,
            {part}   = me,
            state    = me.getCardState(part),
            toolCall = me.hasToolCallRef(part) ? me.resolveToolCall(part) : null,
            locked   = me.isLockHeld(part),
            heading  = me.getReference('heading'),
            prompt   = me.getReference('prompt'),
            hasPrompt, headingText, prevState;

        if (!force && me.#currentState === state && me.#lastPart === part && me.#lastToolCall === toolCall) return;

        prevState        = me.#currentState;
        me.#currentState = state;
        me.#lastPart     = part;
        me.#lastToolCall = toolCall;

        if (prevState && prevState !== state) me.removeCls(`neo-chat-part-interrupt-state-${prevState}`);
        me.addCls(`neo-chat-part-interrupt-state-${state}`);
        me.vdom['data-state'] = state;

        if (part?.reason) me.vdom['data-reason'] = String(part.reason);
        else delete me.vdom['data-reason'];

        headingText = state === 'empty' ? '' : me.getHeadingText({part, state});

        if (state === 'active' || state === 'expired') {
            me.vdom.role = 'alert';
            delete me.vdom['aria-label']
        } else if (state === 'resolved') {
            me.vdom.role          = 'region';
            me.vdom['aria-label'] = headingText
        } else {
            delete me.vdom.role;
            delete me.vdom['aria-label']
        }

        heading?.set({hidden: !headingText, text: headingText});

        if (prompt) {
            hasPrompt              = me.hasPromptMessage(part);
            prompt.vdom.cn[0].text = me.t('neo.chat.part.interrupt.agentPromptLabel');
            prompt.vdom.cn[1].text = hasPrompt ? me.escapeControlChars(part.message) : '';
            prompt.hidden          = !hasPrompt;
            prompt.update()
        }

        me.restoreTranscriptFocus(prevState, state);
        me.syncDetails({locked, part});
        me.syncActions({locked, part});
        state === 'active' && !locked ? me.scheduleExpiryTimer(part) : me.clearExpiryTimer();
        me.update()
    }

    /**
     * @summary Validates a number against its schema and leaves it as the person typed it.
     * @param {Neo.form.field.Number} field Field holding the number
     * @param {Object}                prop  JSON Schema numeric property definition
     * @returns {Boolean|String} `true` when valid, or a localized inline error message
     * @protected
     */
    validateNumericField(field, prop) {
        let me  = this,
            num = field.value;

        if (prop.type === 'integer' && !Number.isInteger(num)) {
            return me.t('neo.chat.part.interrupt.number.integer')
        }

        if (Neo.isNumber(prop.exclusiveMinimum) && Number.isFinite(prop.exclusiveMinimum) && num <= prop.exclusiveMinimum) {
            return me.t('neo.chat.part.interrupt.number.exclusiveMin', {min: prop.exclusiveMinimum})
        }

        if (Neo.isNumber(prop.minimum) && Number.isFinite(prop.minimum)) {
            if (prop.exclusiveMinimum === true ? num <= prop.minimum : num < prop.minimum) {
                return me.t(
                    prop.exclusiveMinimum === true ? 'neo.chat.part.interrupt.number.exclusiveMin' : 'neo.chat.part.interrupt.number.min',
                    {min: prop.minimum}
                )
            }
        }

        if (Neo.isNumber(prop.exclusiveMaximum) && Number.isFinite(prop.exclusiveMaximum) && num >= prop.exclusiveMaximum) {
            return me.t('neo.chat.part.interrupt.number.exclusiveMax', {max: prop.exclusiveMaximum})
        }

        if (Neo.isNumber(prop.maximum) && Number.isFinite(prop.maximum)) {
            if (prop.exclusiveMaximum === true ? num >= prop.maximum : num > prop.maximum) {
                return me.t(
                    prop.exclusiveMaximum === true ? 'neo.chat.part.interrupt.number.exclusiveMax' : 'neo.chat.part.interrupt.number.max',
                    {max: prop.maximum}
                )
            }
        }

        if (Neo.isNumber(prop.multipleOf) && Number.isFinite(prop.multipleOf) && prop.multipleOf > 0 && !me.isMultipleOf(field, prop.multipleOf)) {
            return me.t('neo.chat.part.interrupt.number.multipleOf', {step: prop.multipleOf})
        }

        return true
    }
}

/**
 * Fires when the user resolves or cancels an active or expired interrupt.
 * @event resolve
 * @param {Object}                  data
 * @param {Neo.chat.part.Interrupt} data.component
 * @param {String}                  data.interruptId
 * @param {*}                       [data.payload]
 * @param {'resolved'|'cancelled'}  data.status
 */

Catalog.registerDefaults(Interrupt.i18n, 'Neo.chat.part.Interrupt');
export default Neo.setupClass(Interrupt);
