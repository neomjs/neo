import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import ComposerFiles             from './ComposerFiles.mjs';
import Container                 from '../container/Base.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import TextArea                  from '../form/field/TextArea.mjs';

/**
 * @summary Multi-line chat message composer with IME-safe Enter handling, auto-grow clamping, drafts, and attachments.
 *
 * Composes keyed `field`, `files`, and `send` slots via `[mergeFrom]` in Tab order without overriding
 * `createItems()`. Coordinates modifier- and composition-aware `Enter` prevention on the main thread so
 * IME confirmations and `Shift+Enter` line breaks never send prematurely, preserves unsent `{text, files}`
 * drafts across conversation switches without cloning `File` references, attaches pasted and dropped files
 * while preserving pasted text, and switches its action button between Send and Stop while {@link #running}
 * is active.
 *
 * Subclasses may override {@link #canSend} to customize send eligibility and {@link #getPayload} to enrich
 * the `send` event payload.
 *
 * @class Neo.chat.Composer
 * @extends Neo.container.Base
 */
class Composer extends Container {
    /**
     * @member {Object} i18n English defaults and translator context for composer field and action buttons.
     */
    static i18n = {
        'neo.chat.composer.fieldLabel': {
            context: 'Accessible name (aria-label) of the multi-line message input in the chat composer',
            default: 'Message'
        },
        'neo.chat.composer.placeholder': {
            context: 'Placeholder text shown in the chat composer message input when empty',
            default: 'Write a message…'
        },
        'neo.chat.composer.send': {
            context: 'Label and accessible name of the primary button that sends the composed chat message',
            default: 'Send'
        },
        'neo.chat.composer.stop': {
            context: 'Label and accessible name of the button that stops an in-progress assistant response',
            default: 'Stop'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.Composer'
         * @protected
         */
        className: 'Neo.chat.Composer',
        /**
         * @member {String} ntype='chat-composer'
         * @protected
         */
        ntype: 'chat-composer',
        /**
         * @member {String[]} baseCls=['neo-chat-composer','neo-container']
         */
        baseCls: ['neo-chat-composer', 'neo-container'],
        /**
         * The unsent `{text, files}` draft held by this composer. Non-blueprint and uncloned so `File`
         * objects survive switching conversations back and forth without corruption.
         * @member {Object|null} draft_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: () => false, value: null}
         * @reactive
         */
        draft_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : () => false,
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the `field` slot (`Neo.form.field.TextArea`) via `[mergeFrom]`.
         * Construction-time config read when the child slot is created.
         * @member {Object} fieldConfig
         */
        fieldConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module   : TextArea,
                autoGrow : true,
                cls      : ['neo-chat-composer-field'],
                hideLabel: true,
                rows     : 1
            }
        },
        /**
         * Construction-time flag read when the composer is built. `true` enables picking, pasting, and dropping files;
         * `false` hides the `files` slot and ignores file input.
         * @member {Boolean} files=true
         */
        files: true,
        /**
         * Deep-merged configuration overrides applied to the `files` slot (`Neo.chat.ComposerFiles`) via `[mergeFrom]`.
         * Construction-time config read when the child slot is created.
         * @member {Object} filesConfig
         */
        filesConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: ComposerFiles
            }
        },
        /**
         * Keyed composite layout (`field`, `files`, `send`) in Tab order, merged via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                field: {
                    [mergeFrom]: 'fieldConfig',
                    weight     : 10
                },
                files: {
                    [mergeFrom]: 'filesConfig',
                    weight     : 20
                },
                send: {
                    [mergeFrom]: 'sendConfig',
                    weight     : 30
                }
            }
        },
        /**
         * Uses base layout so CSS Grid governs the multi-row field + anchored footer bar without injecting flex rules.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Maximum height (in pixels when numeric, or any CSS length string) before the message field scrolls internally
         * while keeping the attachment and send controls anchored in place.
         * @member {Number|String|null} maxHeight=200
         * @reactive
         */
        maxHeight: 200,
        /**
         * True while an assistant response is in progress, switching the action button to Stop and emitting `stop`.
         * @member {Boolean} running_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        running_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * Deep-merged configuration overrides applied to the `send` slot (`Neo.button.Base`) via `[mergeFrom]`.
         * Construction-time config read when the child slot is created.
         * @member {Object} sendConfig
         */
        sendConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module : Button,
                cls    : ['neo-chat-composer-send'],
                handler: 'up.onSendButtonClick',
                ui     : 'primary'
            }
        },
        /**
         * When `true`, unmodified `Enter` sends and `Shift+Enter` inserts a newline.
         * When `false`, `Ctrl+Enter` or `Meta+Enter` sends and `Enter` inserts a newline.
         * Defaults to `true`, or `false` on touch devices (`Neo.config.hasTouchEvents`, including touch laptops).
         * @member {Boolean} sendOnEnter_=true
         * @reactive
         */
        sendOnEnter_: true
    }

    /**
     * Monotonic draft mutation counter used by {@link #submit} to detect a synchronous replacement draft
     * installed inside a `send` listener so it is not cleared afterward.
     * @member {Number} #draftVersion=0
     * @private
     */
    #draftVersion = 0
    /**
     * Tracks nested `dragenter` / `dragleave` depth for dropzone highlighting.
     * @member {Number} dragDepth=0
     * @protected
     */
    dragDepth = 0
    /**
     * Guards against feeding programmatic draft writes back into `draftChange` loops.
     * @member {Boolean} isSyncingDraft=false
     * @protected
     */
    isSyncingDraft = false
    /**
     * Last localized strings applied to child controls so explicit application overrides survive locale changes.
     * @member {Object} lastLabels={}
     * @protected
     */
    lastLabels = {}
    /**
     * Raw (untrimmed) text currently held in the message field, preserving trailing spaces and line breaks across drafts.
     * @member {String} rawText=''
     * @protected
     */
    rawText = ''
    /**
     * Input element DOM id currently registered with `Neo.main.DomEvents.registerPreventDefaultKeys`.
     * @member {String|null} registeredPreventKeysId=null
     * @protected
     */
    registeredPreventKeysId = null

    /**
     * @param {Object} config
     */
    construct(config) {
        let me         = this,
            nextConfig = config ? {...config} : {};

        if (nextConfig.sendOnEnter === undefined && me.isTouchDevice()) {
            nextConfig.sendOnEnter = false
        }

        // Non-reactive *Config entries are assigned in Base#setFields before Base#mergeConfig runs,
        // so deep-merge caller overrides onto class defaults here before [mergeFrom] consumes them.
        for (const key of ['fieldConfig', 'filesConfig', 'sendConfig']) {
            if (nextConfig[key]) {
                nextConfig[key] = Neo.mergeConfig(me.constructor.config[key], nextConfig[key], 'deep')
            } else if (me.constructor !== Composer && me.constructor.config[key]) {
                nextConfig[key] = Neo.clone(me.constructor.config[key], true)
            }
        }

        super.construct(nextConfig);

        me.addDomListeners([
            {dragenter: me.onDragEnter,    scope: me},
            {dragleave: me.onDragLeave,    scope: me},
            {dragover : me.onDragOver,     scope: me},
            {drop     : me.onDrop,         scope: me},
            {input    : me.onFieldInput,   scope: me},
            {keydown  : me.onFieldKeyDown, scope: me},
            {paste    : me.onPaste,        scope: me}
        ])
    }

    /**
     * @summary Appends files to the composer when {@link #files} is enabled.
     * @param {File[]|FileList} incomingFiles Files to attach
     */
    addFiles(incomingFiles) {
        let me       = this,
            filesCmp = me.getFilesComponent();

        if (!me.files || !filesCmp) {
            return
        }

        filesCmp.addFiles(incomingFiles)
    }

    /**
     * @summary Applies an assigned `{text, files}` draft to the field and attachment strip without cloning `File` entries.
     * @param {Object}      value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetDraft(value, oldValue) {
        let me = this;

        if (!me.isConstructed) {
            return
        }

        me.applyDraft(value);

        if (oldValue !== undefined) {
            me.fireDraftChange()
        }
    }

    /**
     * @summary Writes the configured maximum field height into the `--neo-chat-composer-field-max-height` custom property.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetMaxHeight(value, oldValue) {
        let me       = this,
            cssValue = typeof value === 'number' ? `${value}px` : (value || null),
            style    = {...me.style};

        if (cssValue) {
            style['--neo-chat-composer-field-max-height'] = cssValue
        } else {
            delete style['--neo-chat-composer-field-max-height']
        }

        me.style = style
    }

    /**
     * @summary Registers or unregisters main-thread Enter prevent-default rules as the composer mounts and unmounts.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value) {
            me.syncPreventDefaultKeys()
        } else if (oldValue) {
            me.unregisterPreventDefaultKeys()
        }
    }

    /**
     * @summary Switches the action button between Send and Stop when {@link #running} changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRunning(value, oldValue) {
        let me = this;

        me.toggleCls('neo-chat-composer-running', Boolean(value));

        if (me.isConstructed) {
            me.syncSendButton()
        }
    }

    /**
     * @summary Updates main-thread Enter key rules when {@link #sendOnEnter} changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSendOnEnter(value, oldValue) {
        if (oldValue !== undefined && this.mounted) {
            this.syncPreventDefaultKeys()
        }
    }

    /**
     * @summary Applies a normalized `{text, files}` object to the field and attachment strip.
     * @param {Object} draft Normalized `{text, files}` object
     * @protected
     */
    applyDraft(draft) {
        let me       = this,
            field    = me.getField(),
            filesCmp = me.getFilesComponent(),
            nextText = draft?.text ?? '',
            nextList = me.files && Array.isArray(draft?.files) ? draft.files : [];

        me.#draftVersion++;
        me.isSyncingDraft = true;

        try {
            me.rawText = nextText;

            if (field) {
                let reported = field.reportedInputValue;

                // Only drop reportedInputValue when its trimmed value matches nextText (e.g. clearing whitespace-only input),
                // otherwise keep it so an in-flight render's afterVnodeSync preserves the live DOM value until our write lands.
                if (typeof reported === 'string' && reported !== nextText && reported.trim() === nextText) {
                    field.reportedInputValue = null
                }

                field.value = nextText;

                let inputEl = field.getInputEl?.();

                if (inputEl && (inputEl.value !== nextText || inputEl.text !== nextText)) {
                    inputEl.value = nextText;
                    inputEl.text  = nextText;
                    field.update()
                }
            }

            if (filesCmp) {
                filesCmp.files = nextList
            }
        } finally {
            me.isSyncingDraft = false
        }

        me.syncSendButton()
    }

    /**
     * @summary Returns a fresh `{text, files}` snapshot of the current unsent draft without cloning `File` objects.
     * @returns {{files: File[], text: String}}
     * @protected
     */
    beforeGetDraft() {
        return {
            files: [...this.getFiles()],
            text : this.getText()
        }
    }

    /**
     * @summary Normalizes assigned draft values into `{text, files}` while preserving `File` object references.
     * @param {Object|null|undefined} value
     * @returns {{files: File[], text: String}}
     * @protected
     */
    beforeSetDraft(value) {
        return {
            files: Array.isArray(value?.files) ? value.files.filter(Boolean) : [],
            text : typeof value?.text === 'string' ? value.text : ''
        }
    }

    /**
     * @summary Returns true when the current draft has non-empty text or at least one attached file.
     * Override in a subclass to tighten or extend send eligibility.
     * @returns {Boolean}
     * @protected
     */
    canSend() {
        return this.getText().trim().length > 0 || this.getFiles().length > 0
    }

    /**
     * @summary Clears both the message text and all attached files, emitting `draftChange` when non-empty.
     */
    clear() {
        let me = this;

        if (me.getText().length === 0 && me.getFiles().length === 0) {
            return
        }

        me.applyDraft({files: [], text: ''});
        me.fireDraftChange()
    }

    /**
     * @summary Unregisters main-thread key rules and child listeners before destroying the composer.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me       = this,
            field    = me.getField(),
            filesCmp = me.getFilesComponent();

        me.unregisterPreventDefaultKeys();
        field?.un?.('change', me.onFieldChange, me);
        filesCmp?.un?.('filesChange', me.onFilesChange, me);

        super.destroy(...args)
    }

    /**
     * @summary Emits `draftChange` with the current `{text, files}` draft snapshot.
     * @protected
     */
    fireDraftChange() {
        let me = this;

        me.fire('draftChange', {
            component: me,
            draft    : me.draft
        })
    }

    /**
     * @summary Omits internally managed composite slot children from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredItems() {
        return undefined
    }

    /**
     * @summary Returns the message text area child in the `field` slot.
     * @returns {Neo.form.field.TextArea|null}
     */
    getField() {
        return this.getReference('field')
    }

    /**
     * @summary Returns the currently attached `File` array (empty when {@link #files} is `false`).
     * @returns {File[]}
     */
    getFiles() {
        if (!this.files) {
            return []
        }

        return this.getFilesComponent()?.files || []
    }

    /**
     * @summary Returns the attachment strip child in the `files` slot.
     * @returns {Neo.chat.ComposerFiles|null}
     */
    getFilesComponent() {
        return this.getReference('files')
    }

    /**
     * @summary Builds the payload carried by the `send` event.
     * Override in a subclass to transform or enrich what `send` carries.
     * @returns {{files: File[], text: String}}
     * @protected
     */
    getPayload() {
        return {
            files: [...this.getFiles()],
            text : this.getText()
        }
    }

    /**
     * @summary Returns the modifier-qualified key rules registered with `Neo.main.DomEvents.registerPreventDefaultKeys`.
     * @returns {Object[]}
     * @protected
     */
    getPreventDefaultKeyRules() {
        if (this.sendOnEnter) {
            return [{
                altKey  : false,
                ctrlKey : false,
                key     : 'Enter',
                metaKey : false,
                shiftKey: false
            }]
        }

        return [{
            altKey  : false,
            ctrlKey : true,
            key     : 'Enter',
            shiftKey: false
        }, {
            altKey  : false,
            key     : 'Enter',
            metaKey : true,
            shiftKey: false
        }]
    }

    /**
     * @summary Returns the Send/Stop button child in the `send` slot.
     * @returns {Neo.button.Base|null}
     */
    getSendButton() {
        return this.getReference('send')
    }

    /**
     * @summary Returns the current unsent message text.
     * @returns {String}
     */
    getText() {
        return this.rawText
    }

    /**
     * @summary Returns true when the runtime environment supports touch events (`Neo.config.hasTouchEvents`),
     * including touch laptops.
     * @returns {Boolean}
     * @protected
     */
    isTouchDevice() {
        return Neo.config.hasTouchEvents === true
    }

    /**
     * @summary Wires child component listeners, applies initial draft state, and synchronizes labels and controls.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me       = this,
            field    = me.getField(),
            filesCmp = me.getFilesComponent();

        field?.on?.('change', me.onFieldChange, me);
        filesCmp?.on?.('filesChange', me.onFilesChange, me);

        if (me._draft) {
            me.applyDraft(me._draft)
        } else if (typeof field?.value === 'string') {
            me.rawText = field.value
        }

        me.syncLabels();
        me.syncFilesSlot();
        me.syncSendButton()
    }

    /**
     * @summary Highlights the composer as a file drop target while dragging over it.
     * @param {Object} data Drag event data
     * @protected
     */
    onDragEnter(data) {
        let me = this;

        if (!me.files) {
            return
        }

        me.dragDepth++;
        me.addCls('neo-chat-composer-drag-over')
    }

    /**
     * @summary Removes the file drop target highlight once the drag leaves the composer subtree.
     * @param {Object} data Drag event data
     * @protected
     */
    onDragLeave(data) {
        let me = this;

        if (!me.files) {
            return
        }

        me.dragDepth = Math.max(0, me.dragDepth - 1);

        if (me.dragDepth === 0) {
            me.removeCls('neo-chat-composer-drag-over')
        }
    }

    /**
     * @summary Keeps the composer eligible as an HTML5 file drop target.
     * @param {Object} data Dragover event data
     * @protected
     */
    onDragOver(data) {
        // Default cancellation is handled synchronously on the main thread by Neo.main.DomEvents.
    }

    /**
     * @summary Attaches dropped files and clears the drop target highlight.
     * @param {Object} data Drop event payload containing forwarded `files`
     * @protected
     */
    onDrop(data) {
        let me = this;

        me.dragDepth = 0;
        me.removeCls('neo-chat-composer-drag-over');

        if (!me.files || !data?.files?.length) {
            return
        }

        me.addFiles(data.files)
    }

    /**
     * @summary Synchronizes send button state and `draftChange` when the field value changes programmatically or by typing.
     * @param {Object} data Field change payload
     * @protected
     */
    onFieldChange(data) {
        let me = this;

        if (me.isSyncingDraft) {
            return
        }

        let nextValue = typeof data?.value === 'string' ? data.value : '';

        if (me.rawText.trim() !== nextValue) {
            me.rawText = nextValue;
            me.#draftVersion++;
            me.syncSendButton();
            me.fireDraftChange()
        }
    }

    /**
     * @summary Captures untrimmed text from DOM `input` events on the message `<textarea>` so drafts and `draftChange`
     * preserve trailing spaces and whitespace-only edits.
     * @param {Object} data Native input event payload
     * @protected
     */
    onFieldInput(data) {
        let me    = this,
            field = me.getField();

        if (me.isSyncingDraft || !field || data?.target?.id !== field.getInputElId()) {
            return
        }

        let nextText = typeof data.value === 'string' ? data.value : '';

        if (me.rawText !== nextText) {
            me.rawText = nextText;
            me.#draftVersion++;
            me.syncSendButton();
            me.fireDraftChange()
        }
    }

    /**
     * @summary Handles Enter send shortcuts while ignoring IME composition and Shift+Enter line breaks.
     * @param {Object} data Keyboard event payload forwarded from Main
     * @protected
     */
    onFieldKeyDown(data) {
        let me    = this,
            field = me.getField();

        if (!field || data?.key !== 'Enter') {
            return
        }

        if (data.isComposing || data.keyCode === 229) {
            return
        }

        if (data.target?.id !== field.getInputElId()) {
            return
        }

        if (me.shouldSendOnKeyDown(data)) {
            me.submit()
        }
    }

    /**
     * @summary Updates send button state and emits `draftChange` whenever the attachment list changes.
     * @param {Object} data `filesChange` payload from {@link Neo.chat.ComposerFiles}
     * @protected
     */
    onFilesChange(data) {
        let me = this;

        if (me.isSyncingDraft) {
            return
        }

        me.#draftVersion++;
        me.syncSendButton();
        me.fireDraftChange()
    }

    /**
     * @summary Refreshes localized field and action button labels when the active locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncLabels();
            me.syncSendButton()
        }
    }

    /**
     * @summary Attaches any files carried on a clipboard `paste` event without disturbing pasted plain text.
     * @param {Object} data Paste event payload forwarded from Main
     * @protected
     */
    onPaste(data) {
        let me = this;

        if (!me.files || !data?.files?.length) {
            return
        }

        me.addFiles(data.files)
    }

    /**
     * @summary Emits `stop` while {@link #running} is active, or submits the message otherwise.
     */
    onSendButtonClick() {
        let me = this;

        if (me.running) {
            me.fire('stop', {component: me})
        } else {
            me.submit()
        }
    }

    /**
     * @summary Determines whether a non-composing `Enter` keydown matches the active {@link #sendOnEnter} mode.
     * @param {Object} data Keyboard event payload
     * @returns {Boolean}
     * @protected
     */
    shouldSendOnKeyDown(data) {
        if (data.shiftKey || data.altKey) {
            return false
        }

        if (this.sendOnEnter) {
            return !data.ctrlKey && !data.metaKey
        }

        return Boolean(data.ctrlKey || data.metaKey)
    }

    /**
     * @summary Fires `send` with {@link #getPayload} when not {@link #running} and {@link #canSend} is true.
     * Keeps the draft intact if a listener sets `data.abort = true`, preserves any replacement draft installed
     * synchronously by a `send` listener, and clears text and files otherwise.
     * @returns {Boolean} True when the message was sent, false when blocked or aborted
     */
    submit() {
        let me = this;

        if (me.running || !me.canSend()) {
            return false
        }

        let version = me.#draftVersion,
            payload = {
                ...me.getPayload(),
                abort    : false,
                component: me
            };

        me.fire('send', payload);

        if (payload.abort) {
            return false
        }

        if (!me.isDestroying && !me.isDestroyed && me.#draftVersion === version) {
            me.clear()
        }

        return true
    }

    /**
     * @summary Synchronizes the `files` slot visibility and root modifier class with {@link #files}.
     * @protected
     */
    syncFilesSlot() {
        let me       = this,
            filesCmp = me.getFilesComponent();

        if (filesCmp) {
            filesCmp.hidden = !me.files
        }

        me.toggleCls('neo-chat-composer-no-files', !me.files)
    }

    /**
     * @summary Applies localized accessible label and placeholder text to the message field while preserving explicit overrides.
     * @protected
     */
    syncLabels() {
        let me          = this,
            field       = me.getField(),
            fieldLabel  = me.t('neo.chat.composer.fieldLabel'),
            placeholder = me.t('neo.chat.composer.placeholder'),
            patch       = {};

        if (!field) {
            return
        }

        if (!field.labelText || field.labelText === 'LabelText' || field.labelText === me.lastLabels.fieldLabel) {
            patch.labelText          = fieldLabel;
            me.lastLabels.fieldLabel = fieldLabel
        }

        if (!field.placeholderText || field.placeholderText === me.lastLabels.placeholder) {
            patch.placeholderText     = placeholder;
            me.lastLabels.placeholder = placeholder
        }

        if (Object.keys(patch).length > 0) {
            field.set(patch)
        }
    }

    /**
     * @summary Registers modifier-qualified Enter key rules on the field `<textarea>` in `Neo.main.DomEvents`.
     * @protected
     */
    syncPreventDefaultKeys() {
        let me        = this,
            field     = me.getField(),
            domEvents = Neo.main?.DomEvents;

        if (!field || !me.windowId || typeof domEvents?.registerPreventDefaultKeys !== 'function') {
            return
        }

        let inputId = field.getInputElId();

        if (me.registeredPreventKeysId && me.registeredPreventKeysId !== inputId) {
            me.unregisterPreventDefaultKeys()
        }

        me.registeredPreventKeysId = inputId;
        domEvents.registerPreventDefaultKeys({
            id      : inputId,
            keys    : me.getPreventDefaultKeyRules(),
            windowId: me.windowId
        })
    }

    /**
     * @summary Synchronizes the Send/Stop button label, accessible name, icon, visual mode, and disabled state.
     * @protected
     */
    syncSendButton() {
        let me        = this,
            sendBtn   = me.getSendButton(),
            isRunning = Boolean(me.running),
            label     = me.t(isRunning ? 'neo.chat.composer.stop' : 'neo.chat.composer.send'),
            patch;

        if (!sendBtn) {
            return
        }

        patch = {
            disabled: isRunning ? false : !me.canSend(),
            iconCls : isRunning ? 'fa fa-stop' : 'fa fa-paper-plane',
            ui      : isRunning ? 'secondary' : (me.sendConfig?.ui || 'primary')
        };

        if (
            !sendBtn.text ||
            sendBtn.text === me.lastLabels.send ||
            sendBtn.text === me.lastLabels.stop
        ) {
            patch.ariaLabel = label;
            patch.text      = label;

            if (isRunning) {
                me.lastLabels.stop = label
            } else {
                me.lastLabels.send = label
            }
        }

        sendBtn.toggleCls('neo-chat-composer-stop', isRunning);
        sendBtn.set(patch)
    }

    /**
     * @summary Removes any main-thread Enter prevent-default registration owned by this composer.
     * @protected
     */
    unregisterPreventDefaultKeys() {
        let me        = this,
            domEvents = Neo.main?.DomEvents;

        if (me.registeredPreventKeysId && me.windowId && typeof domEvents?.unregisterPreventDefaultKeys === 'function') {
            domEvents.unregisterPreventDefaultKeys({
                id      : me.registeredPreventKeysId,
                windowId: me.windowId
            })
        }

        me.registeredPreventKeysId = null
    }
}

/**
 * Fires whenever the composer's unsent `{text, files}` draft changes via typing, file mutations, or programmatic assignment.
 * @event draftChange
 * @param {Object}            data
 * @param {Neo.chat.Composer} data.component
 * @param {Object}            data.draft
 * @param {File[]}            data.draft.files
 * @param {String}            data.draft.text
 */

/**
 * Fires when the user submits a non-empty message or file attachment. Setting `data.abort = true` in a listener
 * refuses the submission and keeps the composer's text and files intact.
 * @event send
 * @param {Object}            data
 * @param {Boolean}           data.abort
 * @param {Neo.chat.Composer} data.component
 * @param {File[]}            data.files
 * @param {String}            data.text
 */

/**
 * Fires when the user activates the Stop button while {@link #running} is `true`.
 * @event stop
 * @param {Object}            data
 * @param {Neo.chat.Composer} data.component
 */

Catalog.registerDefaults(Composer.i18n, 'Neo.chat.Composer');
export default Neo.setupClass(Composer);
