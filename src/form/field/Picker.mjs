import Container     from '../../container/Base.mjs';
import NeoArray      from '../../util/Array.mjs';
import PickerTrigger from './trigger/Picker.mjs';
import Text          from './Text.mjs';

/**
 * @summary The abstract picker field provides an arrow down trigger which opens a floating container to provide more data selection options.
 *
 * The abstract picker field provides an arrow down trigger which opens a floating container to provide
 * more data selection options. The field and picker form one focus/pointer interaction island: while
 * visible, one listener on the owning app main view dismisses the picker on outside pointer input even
 * when the target is non-focusable and browser focus remains on the field.
 *
 * @class Neo.form.field.Picker
 * @extends Neo.form.field.Text
 * @abstract
 */
class Picker extends Text {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Picker'
         * @protected
         */
        className: 'Neo.form.field.Picker',
        /**
         * @member {String} ntype='pickerfield'
         * @protected
         */
        ntype: 'pickerfield',
        /**
         * @member {String[]} baseCls=['neo-pickerfield','neo-textfield']
         */
        baseCls: ['neo-pickerfield', 'neo-textfield'],
        /**
         * Stores the data from the getBoundingClientRect() call (picker & body DomRects)
         * @member {Array} clientRects=null
         * @protected
         */
        clientRects: null,
        /**
         * True hides the floating picker when a value is selected.
         * @member {Boolean} hidePickerOnSelect=false
         */
        hidePickerOnSelect: false,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {
            Down  : 'onKeyDownDown',
            Enter : 'onKeyDownEnter',
            Escape: 'onKeyDownEscape'
        },
        /**
         * @member {Neo.container.Base|null} picker=null
         * @protected
         */
        picker: null,
        /**
         * Configs to pass to the picker container
         * @member {Object|null} pickerConfig=null
         */
        pickerConfig: null,
        /**
         * The height of the picker container. Defaults to px.
         * @member {Number|null} pickerHeight=100
         */
        pickerHeight: 100,
        /**
         * @member {Boolean} pickerIsMounted_=false
         * @protected
         * @reactive
         */
        pickerIsMounted_: false,
        /**
         * The height of the picker container. Defaults to px.
         * @member {Number|null} pickerMaxHeight=200
         */
        pickerMaxHeight: 200,
        /**
         * The width of the picker container. Defaults to px.
         * By default, the width of the picker matches the width of the input wrap element.
         * @member {Number|null} pickerWidth=null
         */
        pickerWidth: null,
        /**
         * True opens the closed picker on Enter. A host whose Enter means something else turns it off and keeps the
         * key: {@link Neo.grid.plugin.CellEditing} commits on it.
         * @member {Boolean} showPickerOnEnter=true
         */
        showPickerOnEnter: true,
        /**
         * @member {Boolean} showPickerOnFocus=false
         * @protected
         */
        showPickerOnFocus: false,
        /**
         * @member {Object|Object[]} triggers=[]
         * @protected
         * @reactive
         */
        triggers: [{
            module: PickerTrigger
        }]
    }

    /**
     * The exact listener config attached to the owning app's main view while the picker is visible.
     * @member {Object|null} outsidePointerListener=null
     * @protected
     */
    outsidePointerListener = null
    /**
     * The main view currently carrying `outsidePointerListener`.
     * @member {Neo.component.Base|null} outsidePointerListenerOwner=null
     * @protected
     */
    outsidePointerListenerOwner = null

    /** @member {Boolean} #applyingInheritedTheme=false Identifies an update sent through applyParentTheme(). */
    #applyingInheritedTheme = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click: me.onInputClick,
            scope: me
        })
    }

    /**
     * @summary Hides an open floating picker when the field becomes disabled.
     * @param {Boolean} value    The new disabled state
     * @param {Boolean} oldValue The previous disabled state
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        super.afterSetDisabled(value, oldValue);

        if (value && this.pickerIsMounted) {
            this.hidePicker()
        }
    }

    /**
     * Triggered after the mounted config got changed. Unmounting closes an open picker via `hidePicker()`
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        if (value === false && oldValue && this.pickerIsMounted) {
            this.hidePicker()
        }

        if (value === false && oldValue !== undefined) {
            this.syncOutsidePointerListener(false)
        }

        super.afterSetMounted(value, oldValue)
    }

    /**
     * @summary Hides an open floating picker when the field becomes read-only.
     * @param {Boolean} value    The new read-only state
     * @param {Boolean} oldValue The previous read-only state
     * @protected
     */
    afterSetReadOnly(value, oldValue) {
        super.afterSetReadOnly(value, oldValue);

        if (value && this.pickerIsMounted) {
            this.hidePicker()
        }
    }

    /**
     * @summary Synchronizes the field's theme class and propagates runtime theme changes to its floating picker.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let inherited = this.#applyingInheritedTheme;

        this.#applyingInheritedTheme = false;
        super.afterSetTheme(value, oldValue);

        if (inherited && this.pickerConfig?.theme) return;

        if (oldValue !== undefined && this.pickerConfig?.theme) {
            let {theme, ...rest} = this.pickerConfig;
            this.pickerConfig = rest
        }

        if (this.picker) {
            this.picker.applyParentTheme(this.resolvePickerTheme())
        }
    }

    /**
     * @summary Preserves an explicit popup theme while the field receives an inherited theme.
     * @param {String|null} theme
     * @param {Object} [config]
     * @protected
     */
    applyParentTheme(theme, config) {
        let previous = this.#applyingInheritedTheme;
        this.#applyingInheritedTheme = true;

        try {
            super.applyParentTheme(theme, config)
        } finally {
            this.#applyingInheritedTheme = previous
        }
    }

    /**
     * @summary Creates the floating picker container on `document.body` carrying the field's effective component-tree theme.
     *
     * The picker floats on the document body, and belongs to this field: `parentComponent` puts it into the field's
     * component tree, which is the tree {@link Neo.manager.Focus} reads. Focus moving between the input and the
     * picker is then a move inside the field — the field and every ancestor keep `containsFocus`, and none of them
     * sees a `focusLeave` until focus leaves both.
     * @returns {Neo.container.Base}
     */
    createPicker() {
        let
            me              = this,
            {pickerWidth}   = me,
            pickerComponent = me.createPickerComponent();

        me.picker =  Neo.create({
            module  : Container,
            parentId: 'document.body',
            floating: true,
            align   : {
                edgeAlign: pickerWidth ? 't0-b0' : 't-b',
                matchSize: !pickerWidth,
                axisLock : true,
                target   : me.getInputWrapperId()
            },
            appName                 : me.appName,
            cls                     : ['neo-picker-container', 'neo-container'],
            focusReturnPreventScroll: true,
            height                  : me.pickerHeight,
            hidden                  : true,
            id                      : me.getPickerId(),
            items                   : pickerComponent ? [pickerComponent] : [],
            maxHeight               : me.pickerMaxHeight,
            ownsTheme               : Boolean(me.pickerConfig?.theme),
            parentComponent         : me,
            theme                   : me.resolvePickerTheme(),
            width                   : pickerWidth,
            windowId                : me.windowId,
            ...me.pickerConfig
        });

        me.picker.on('hiddenChange', me.onPickerHiddenChange, me);

        return me.picker
    }

    /**
     * Override this method to create your picker content as needed
     * @returns {Neo.component.Base|null}
     */
    createPickerComponent() {
        return null
    }

    /**
     * @param args
     */
    destroy(...args) {
        let {picker} = this;

        this.syncOutsidePointerListener(false);

        if (picker?.hidden === false) {
            picker.unmount()
        }

        picker?.destroy();
        super.destroy(...args)
    }

    /**
     * Returns the picker instance and creates it in case it does not exist yet
     * @returns {Neo.container.Base}
     */
    getPicker() {
        return this.picker || this.createPicker()
    }

    /**
     * @returns {String}
     */
    getPickerId() {
        return `${this.id}__picker`
    }

    /**
     * @summary Tests whether a serialized DOM path belongs to the field or its floating picker.
     * @param {Object[]} [path]
     * @returns {Boolean}
     * @protected
     */
    isInteractionPath(path=[]) {
        let ids = new Set(path.map(item => item.id).filter(Boolean));

        return ids.has(this.id) || ids.has(this.picker?.id)
    }

    /**
     *
     */
    async hidePicker() {
        if (this.picker) {
            this.picker.hidden = true
        }
    }

    /**
     * Hides the picker when pointer input lands outside its field/picker interaction island.
     * @param {Object} data
     * @param {Object[]} [data.path]
     * @protected
     */
    onAppMouseDown(data) {
        if (this.picker?.hidden === false && !this.isInteractionPath(data.path)) {
            this.hidePicker()
        }
    }

    /**
     * @param {Object} data
     * @protected
     */
    onFocusEnter(data) {
        super.onFocusEnter(data);

        let me = this;

        me.showPickerOnFocus && me.showPicker()
    }

    /**
     * Focus left the field and its picker. The field owns its picker (`parentComponent`), so focus moving between
     * the input and the floating picker is a move inside the field, and never arrives here.
     * @param {Object} data
     * @protected
     */
    onFocusLeave(data) {
        this.hidePicker();
        super.onFocusLeave(data)
    }

    /**
     * @param {Object} data
     */
    onInputClick(data) {
        !this.editable && this.togglePicker()
    }

    /**
     * Alt+ArrowDown opens the closed picker: the key the WAI-ARIA combobox and date-picker patterns name, and the one
     * that is free everywhere. Plain ArrowDown steps the focused segment of a date or time input, and Enter may belong
     * to the field's host ({@link #showPickerOnEnter}). The picker takes focus as it mounts, and `main.DomEvents` cancels
     * the combination's native default on picker inputs.
     * @param {Object} data
     * @protected
     */
    onKeyDownDown(data) {
        data.altKey && !this.pickerIsMounted && this.showPicker()
    }

    /**
     * Opens the closed picker, unless {@link #showPickerOnEnter} leaves Enter to the field's host.
     * @param {Object} data
     * @param {Function} [callback]
     * @param {Object} [callbackScope]
     * @protected
     */
    onKeyDownEnter(data, callback, callbackScope) {
        !this.pickerIsMounted && this.showPickerOnEnter && this.showPicker(callback, callbackScope)
    }

    /**
     * @param {Object} data
     * @protected
     */
    onKeyDownEscape(data) {
        if (this.pickerIsMounted) {
            this.hidePicker();

            // We processed this event, and it should not proceed to ancestor components
            data.cancelBubble = true;

            // And no further listeners should be notified
            return false
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.id
     * @param {Boolean} data.oldValue
     * @param {Boolean} data.value
     * @protected
     */
    onPickerHiddenChange(data) {
        let visible = !data.value;

        this.pickerIsMounted = visible;
        this.syncOutsidePointerListener(visible)
    }

    /**
     * Called by form.field.trigger.Picker
     * @protected
     */
    onPickerTriggerClick() {
        this.togglePicker()
    }

    /**
     * @summary Resolves this field's effective component-tree theme for its floating picker via {@link #getTheme}.
     * @returns {String|null}
     * @protected
     */
    resolvePickerTheme() {
        return this.getTheme() ?? null
    }

    /**
     * @summary Synchronizes the floating picker's theme and mounts it visibly when the field is interactive.
     */
    showPicker() {
        let me = this;

        if (me.disabled || me.readOnly) {
            return
        }

        let picker = me.getPicker();

        me.syncPickerTheme();
        picker.hidden = false
    }

    /**
     * Adds or removes one retained `mousedown` config on the owning app main view.
     * @param {Boolean} attach
     * @protected
     */
    syncOutsidePointerListener(attach) {
        let me    = this,
            owner = me.outsidePointerListenerOwner;

        if (attach && !owner) {
            owner = me.app?.mainView;

            if (owner) {
                me.outsidePointerListener ||= {mousedown: me.onAppMouseDown, scope: me};
                owner.addDomListeners(me.outsidePointerListener);
                me.outsidePointerListenerOwner = owner
            }
        } else if (!attach && owner) {
            owner.removeDomListeners(me.outsidePointerListener);
            me.outsidePointerListenerOwner = null
        }
    }

    /**
     * @summary Keeps an un-owned floating picker aligned with its field's effective component-tree theme on open.
     * @protected
     */
    syncPickerTheme() {
        let {picker} = this;

        if (picker && !picker.ownsTheme) {
            let theme = this.resolvePickerTheme();

            if (picker.theme !== theme) {
                picker.applyParentTheme(theme)
            }
        }
    }

    /**
     * @summary Toggles floating picker visibility, delegating opening to {@link #showPicker} so closing works without allocating a picker.
     */
    togglePicker() {
        let me       = this,
            {picker} = me;

        if (picker?.hidden === false) {
            picker.hidden = true
        } else {
            me.showPicker()
        }
    }

    /**
     * Serializes the field into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            clientRects       : me.clientRects,
            hidePickerOnSelect: me.hidePickerOnSelect,
            picker            : me.picker?.toJSON(),
            pickerConfig      : me.serializeConfig(me.pickerConfig),
            pickerHeight      : me.pickerHeight,
            pickerIsMounted   : me.pickerIsMounted,
            pickerMaxHeight   : me.pickerMaxHeight,
            pickerWidth       : me.pickerWidth,
            showPickerOnEnter : me.showPickerOnEnter,
            showPickerOnFocus : me.showPickerOnFocus
        }
    }
}

export default Neo.setupClass(Picker);
