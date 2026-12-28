import {buffer}         from '../../util/Function.mjs';
import ClassSystemUtil  from '../../util/ClassSystem.mjs';
import ComponentManager from '../../manager/Component.mjs';
import List             from '../../list/Base.mjs';
import NeoArray         from '../../util/Array.mjs';
import Picker           from './Picker.mjs';
import Store            from '../../data/Store.mjs';
import VDomUtil         from '../../util/VDom.mjs';

/**
 * @summary A highly configurable input field that provides a dropdown list for item selection, filtering, and autocompletion.
 *
 * The ComboBox is a powerful and flexible component that combines a text input with a dropdown list (picker).
 * It supports several key operational modes controlled by its configuration, making it adaptable to a wide range of use cases.
 *
 * ---
 * ### Core Features & Modes:
 *
 * 1.  **Editable vs. Non-Editable (`editable` config):**
 *     - `editable: true` (default): Users can type freely into the input field. A click focuses the field, and picker visibility is typically triggered by typing, arrow keys, or the trigger icon.
 *     - `editable: false`: The field behaves more like a traditional `<select>` element. The input is non-editable, and a click on either the field or the trigger icon opens the picker.
 *
 * 2.  **Type Ahead (`typeAhead` config):**
 *     - When `true`, the component displays a "hint" of the first matching record in a grayed-out overlay within the input field as the user types. This provides an immediate suggestion for autocompletion.
 *
 * 3.  **Force Selection (`forceSelection` config):**
 *     - When `true` (default), the component ensures that the field's final value corresponds to a valid record from the store.
 *     - On blur, if the user has typed partial text, the component will automatically select the "closest" match (the current typeahead suggestion) and fill the input with its full `displayField` value.
 *     - Text that matches no record is refused. Until the field is left, `validate()` reports it (`errorTextNoMatch`), so a commit gated on it writes nothing; on blur the field returns to the record it held before the user typed, or to empty if it held none.
 *
 * 4.  **Filtering (`useFilter`, `filterOperator`, `triggerAction`):**
 *     - The dropdown list can be dynamically filtered as the user types.
 *     - The `triggerAction` config determines whether clicking the trigger icon shows all items or only the currently filtered items.
 *
 * ---
 * Conforms to ARIA accessibility standards outlined in https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 *
 * @class Neo.form.field.ComboBox
 * @extends Neo.form.field.Picker
 */
class ComboBox extends Picker {
    /**
     * Valid values for triggerAction
     * @member {String[]} triggerActions=['all','filtered']
     * @protected
     * @static
     */
    static triggerActions = ['all', 'filtered']

    static config = {
        /**
         * @member {String} className='Neo.form.field.ComboBox'
         * @protected
         */
        className: 'Neo.form.field.ComboBox',
        /**
         * @member {String} ntype='combobox'
         * @protected
         */
        ntype: 'combobox',
        /**
         * @member {String|Number|null} activeRecordId=null
         */
        activeRecordId: null,
        /**
         * @member {String[]} baseCls=['neo-combobox','neo-pickerfield','neo-textfield']
         */
        baseCls: ['neo-combobox', 'neo-pickerfield', 'neo-textfield'],
        /**
         * @member {String} displayField='name'
         */
        displayField: 'name',
        /**
         * The error {@link #validate} reports under {@link #forceSelection} while the input holds text and no record
         * @member {Function} errorTextNoMatch=data=>`No match: ${data.input}`
         */
        errorTextNoMatch: data => `No match: ${data.input}`,
        /**
         * The millisecond time to delay between input field mutation and applying the input field's
         * new value to the filter
         * @member {Number} filterDelay=50
         */
        filterDelay : 50,
        /**
         * @member {String} filterOperator_='like'
         * @reactive
         */
        filterOperator_: 'like',
        /**
         * True will only fire a change event, in case the TextField input value matches a record.
         * onFocusLeave() will try to select a hint record, if needed and possible.
         * @member {Boolean} forceSelection=true
         */
        forceSelection: true,
        /**
         * A cell editor opens on the scalar previously written by {@link #getSubmitValue}. Resolve that
         * initial value by {@link #valueField}, even when it is another record's key. Subsequent assignments
         * use the ordinary key lookup.
         * @member {Boolean} initialValueIsSubmitValue=false
         * @protected
         */
        initialValueIsSubmitValue: false,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {
            Down  : 'onKeyDownDown',
            Escape: 'onKeyDownEscape'
        },
        /**
         * @member {String|null} lastManualInput=null
         * @protected
         */
        lastManualInput: null,
        /**
         * @member {Neo.list.Base} list=null
         * @protected
         */
        list: null,
        /**
         * @member {Object|null} listConfig_=null
         * @reactive
         */
        listConfig_: null,
        /**
         * The height of the picker container. Defaults to px.
         * @member {Number|null} pickerHeight=null
         */
        pickerHeight: null,
        /**
         * @member {String|null} role='combobox'
         * @reactive
         */
        role: 'combobox',
        /**
         * The records to pick from. A config or an array makes the field create the store, which it
         * then owns. A store instance, passed or bound, stays its owner's: the field filters and destroys
         * only its own view of it (see `listStore`), so every other reader keeps every record.
         * A config without a model, or an array, gets fields for `displayField`, `valueField` and the key of the store.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * Showing the list via the down trigger can either show all list items or only show items which
         * match the filter string inside the input field.
         * Valid values: all, filtered
         * @member {String} triggerAction_='all'
         * @reactive
         */
        triggerAction_: 'all',
        /**
         * Display the first matching result while typing
         * @member {Boolean} typeAhead_=true
         * @reactive
         */
        typeAhead_: true,
        /**
         * Set this config to false, in case typing into the input field should not filter list items
         * @member {Boolean} useFilter_=true
         * @reactive
         */
        useFilter_: true,
        /**
         * This config should point to the store keyProperty or a different model field,
         * which you want to submit instead
         * @member {Number|String} valueField='id'
         */
        valueField: 'id'
    }

    /** @member {Boolean} #acceptingValue=false */
    #acceptingValue = false
    /** @member {Object|null} #originalSelection=null Accepted Store key and whether it still awaits its record. */
    #originalSelection = null
    /**
     * What the picker list shows and the typing filter narrows: the store itself when the field created
     * it, otherwise a view the field owns over it (`sourceId`), which follows the store's changes.
     * @member {Neo.data.Store|null} listStore=null
     * @protected
     */
    listStore = null
    /**
     * Stores created by this field and the Models created for its private views.
     * A passed or bound Store and its Model remain outside this set.
     * @member {WeakSet} #owned
     * @private
     */
    #owned = new WeakSet()
    /**
     * A saved cell code waiting for its option. It cannot go into `preStoreLoadValue`, which holds a
     * Store key and could identify a different record while the field is waiting.
     * @member {Boolean|Number|String|null} #pendingSubmitValue=null
     * @private
     */
    #pendingSubmitValue = null
    /**
     * Internal flag to store the value, in case it was set before the store was loaded
     * @member {Number|String} preStoreLoadValue=null
     */
    preStoreLoadValue = null
    /**
     * Internal flag to not show a picker when non user-based input value changes happen
     * @member {Boolean} programmaticValueChange=false
     */
    programmaticValueChange = false
    /**
     * The record the field held when the user started typing over it: the value {@link #forceSelection} returns to
     * when the typed text matches no record. It lives for one input attempt, which leaving the field ends.
     * @member {Object|null} valueBeforeInput=null
     * @protected
     */
    valueBeforeInput = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        // Create buffered function to respond to input field mutation
        me.filterOnInput = buffer(me.filterOnInput, me, me.filterDelay);

        me.typeAhead && me.updateTypeAhead()
    }

    /**
     * @summary Releases field-owned stores and private schemas after their picker is gone.
     * Destroys what this field owns — its list view, or a store it created — once the list showing it is
     * gone. A passed or bound store stays its owner's, minus this field's load and edit listeners. A filter still buffered
     * from the last keystroke is cancelled: it would run against the destroyed field.
     * @param {...*} args
     */
    destroy(...args) {
        let me                 = this,
            {listStore, store} = me;

        me.filterOnInput.cancel();
        store?.un('load', me.onStoreLoad, me);
        store?.un('recordChange', me.onSourceRecordChange, me);

        super.destroy(...args);

        listStore !== store && me.#destroyOwnedStore(listStore);
        me.#destroyOwnedStore(store)
    }

    /**
     * @summary Retires a field-owned Store and only the private schema this field created for it.
     * @param {Neo.data.Store|null} store
     * @private
     */
    #destroyOwnedStore(store) {
        let owned = this.#owned;
        if (owned.has(store)) {
            let {model} = store;
            store.destroy();
            owned.has(model) && model.destroy()
        }
    }

    /**
     * @summary Synchronizes the input spelling, dirty class, and typeahead hint when `inputValue` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetInputValue(value, oldValue) {
        let me = this,
            cls;

        super.afterSetInputValue(value, oldValue);

        if (oldValue !== undefined && !me.hasNtype('chipfield')) {
            cls = me.cls;
            NeoArray.toggle(cls, 'neo-is-dirty', me.isDirty || (!me.programmaticValueChange && Boolean(value)));
            me.typeAhead && (me.silentVdomUpdate = true);
            me.cls = cls;
            me.typeAhead && (me.silentVdomUpdate = false)
        }

        me.updateTypeAheadValue(value)
    }

    /**
     * @summary Gives a borrowed Store a private picker view without transferring its Model's edit routing.
     * The view retains the live schema and Model class, while sourceId keeps the original records; the field forwards
     * the Store's record edits to the view (onSourceRecordChange()). The picker filter starts empty: a store the
     * field attaches is offered whole, until the person narrows it by typing.
     * Triggered after the store config got changed
     * @param {Neo.data.Store} value
     * @param {Neo.data.Store} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me           = this,
            owned        = me.#owned,
            previousView = me.listStore,
            filters, listStore, rawValue;

        if (value) {
            if (owned.has(value)) {
                listStore = value
            } else {
                let sourceModel = value.model,
                    model       = Neo.create(sourceModel.constructor, {
                        fields             : Neo.clone(sourceModel.fields, true),
                        keyProperty        : sourceModel.keyProperty,
                        trackModifiedFields: sourceModel.trackModifiedFields
                    });
                owned.add(model);
                listStore = Neo.create(Store, {
                    keyProperty: value.keyProperty,
                    model,
                    sourceId   : value.id
                });

                // A sourceId view shares the records but receives none of their edits
                value.on('recordChange', me.onSourceRecordChange, me)
            }

            owned.add(listStore);
            me.listStore = listStore;

            if (me.useFilter) {
                filters = listStore.filters || [];

                filters.push({
                    includeEmptyValues: true,
                    operator          : me.filterOperator,
                    property          : me.displayField,
                    value             : null
                });

                listStore.filters = filters
            }

            if (me.list) {
                me.list.store = listStore
            }

            // A view follows the store's items, but only the store itself announces a load
            value.on('load', me.onStoreLoad, me);

            // Re-resolve what no previous store resolved or may keep: a parked key, a storeless field's raw key
            // (once constructed: before, `_value` may be a config processConfigs() has yet to apply), and a record
            // of a store destroyed below. Silently, as onStoreLoad() does; beforeSetValue() parks a miss again.
            rawValue = Neo.isRecord(me._value)
                ? owned.has(oldValue) ? me._value[value.keyProperty] : null
                : (me.isConstructed ? me._value : null) ?? me.preStoreLoadValue;

            if (me.#pendingSubmitValue != null) {
                me.applyPendingSubmitValue()
            } else if (rawValue != null) {
                me.preStoreLoadValue = null;
                me._value            = undefined;
                me.value             = rawValue
            }

            me.resolveOriginalSelection()
        } else {
            me.listStore = null
        }

        // Retired only now, with the list already showing the new store
        if (oldValue) {
            oldValue.un('load', me.onStoreLoad, me);
            oldValue.un('recordChange', me.onSourceRecordChange, me);
            previousView !== oldValue && me.#destroyOwnedStore(previousView);
            me.#destroyOwnedStore(oldValue)
        }
    }

    /**
     * Triggered after the typeAhead config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetTypeAhead(value, oldValue) {
        this.vnodeInitialized && this.updateTypeAhead()
    }

    /**
     * @summary Updates input spelling, dirty state, and open picker list selection after `value` changes.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        // Text paints the dirty class and notifies listeners before Base.reset() finishes.
        if (me.#acceptingValue || !me.isConstructed) {
            me.#acceptingValue = false;
            me.rememberSelection()
        }

        // input value changes (super call) need a flag to prevent showing the picker
        me.programmaticValueChange = true;
        super.afterSetValue(value, oldValue);
        me.programmaticValueChange = false;

        me.pickerIsMounted && me.syncPickerSelection(value)
    }

    /**
     * @summary Accepts a late option as the initial selection, without firing a user change.
     * @protected
     */
    applyPendingSubmitValue() {
        let me     = this,
            record = me.findSubmittedRecord(me.#pendingSubmitValue);

        if (record) {
            me._value = undefined;
            me.reset(record)
        }
    }

    /**
     * Triggered before the listConfig config gets changed.
     * Resolves its `'@config:'` strings, passed as one item: a bare object would read as a keyed items map.
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetListConfig(value, oldValue) {
        value && this.parseItemConfigs([value]);
        return value
    }

    /**
     * Triggered before the store config gets changed.
     * @param {Object|Neo.data.Store|null} value
     * @param {Neo.data.Store} oldValue
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me                         = this,
            {displayField, valueField} = me;

        // Do not create a default store instance, in case there is a bound store to be created
        if (!value && me.bind?.store) {
            return null
        }

        // Promote an array of items to be a Store
        if (Array.isArray(value)) {
            value = {
                data: value.map((v, i) => {
                    // Simplest case is just picking string values.
                    if (typeof v === 'string') {
                        v = {
                            [displayField]: v,
                            [valueField]  : v
                        }
                    }

                    return v
                })
            }
        }

        // to reduce boilerplate code, a store config object without a defined model should default
        // to displayField & valueField defaults
        if (Neo.typeOf(value) === 'Object' && !value.model && !value.module && !value.ntype) {
            let keyProperty = value.keyProperty || 'id';

            value.model = {
                fields: [
                    {name: displayField, type: 'String'},
                    {name: valueField,   type: 'String'}
                ]
            };

            // Without a field for its key, every row has the key undefined. No type, so that a key keeps its own.
            if (keyProperty !== displayField && keyProperty !== valueField) {
                value.model.fields.push({name: keyProperty})
            }
        }

        let store = ClassSystemUtil.beforeSetInstance(value, Store);

        // Built here from a config or an array, so this field's to destroy; an instance comes back as is
        store && store !== value && me.#owned.add(store);

        return store
    }

    /**
     * Triggered before the triggerAction config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetTriggerAction(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'triggerAction')
    }

    /**
     * Triggered before the value config gets changed. A value the field accepts, whether a record, a resolved key or
     * `null`, supersedes a key parked for a later load. A key the store cannot resolve yet stays parked.
     * @param {Number|Object|String} value
     * @param {Number|Object|String} oldValue
     * @returns {Number|Object|String}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        let me                    = this,
            {displayField, store} = me,
            record;

        me.#pendingSubmitValue = null;

        if (me.initialValueIsSubmitValue && !me.isConstructed && value != null && !Neo.isRecord(value)) {
            record = me.findSubmittedRecord(value);

            // Until the option arrives, an untouched Enter must not write an empty value to the cell.
            me.#pendingSubmitValue  = record ? null : value;
            me.originalConfig.value = record?.[me.valueField] ?? me.emptyValue;

            return record
        }

        // getting a record, nothing to do
        if (Neo.isRecord(value)) {
            me.preStoreLoadValue = null;
            return value
        }

        if (value === null) {
            me.preStoreLoadValue = null;
            return null
        }

        if (!store) { // We will (re)set the value once the store is created
            return value
        }

        // we can only match record ids or display values in case the store is loaded
        if (store.isLoaded) {
            record = store.isFiltered() ? store.allItems.get(value) : store.get(value);

            if (record) {
                me.preStoreLoadValue = null;
                return record
            }

            record = store.find(displayField, value)[0];

            // A miss during construction may be against a store the field is about to lose: a binding delivers
            // its store once construction ends. Park the key where a pending load parks it, for afterSetStore().
            if (record) {
                me.preStoreLoadValue = null
            } else if (!me.isConstructed) {
                me.preStoreLoadValue = value
            }

            return record || null
        } else {
            // store not loaded yet
            me.preStoreLoadValue = value;
            return null
        }
    }

    /**
     * @summary Creates the listbox option picker and tags it with `.neo-combobox-list` for floating popup styling.
     * @returns {Neo.list.Base}
     */
    createPickerComponent() {
        let me                     = this,
            {listConfig, windowId} = me;

        me.list = Neo.create({
            module        : List,
            appName       : me.appName,
            displayField  : me.displayField,
            itemRole      : 'option',
            itemsFocusable: false,
            keepFocusIndex: true,
            navigator     : {eventSource: me.getInputElId(), windowId},
            parentId      : me.id,
            role          : 'listbox',
            selectionModel: {stayInList: false},
            store         : me.listStore,
            windowId,
            ...listConfig,
            cls           : listConfig?.cls ? NeoArray.union(['neo-combobox-list'], listConfig.cls) : ['neo-combobox-list']
        });

        me.getInputEl()['aria-controls'] = me.list.id;

        me.list.addDomListeners({
            neonavigate: {
                fn   : me.onListItemNavigate,
                scope: me
            }
        });

        me.list.selectionModel.on({
            noChange       : me.onListItemSelectionNoChange,
            selectionChange: me.onListItemSelectionChange,
            scope          : me
        });

        return me.list
    }

    /**
     * @summary Filters the picker list store and opens the picker while the field is interactive.
     *
     * All routes which expect to open the picker route through here. This updates the
     * filter and ensures that the picker is visible and reflecting the state of the filter.
     *
     * Input event processing passes the current input field value in as the filter value.
     *
     * Invocation of the expand trigger passes `null` so as to clear filtering.
     * @param {String|null} value The value to filter the picker by
     * @private
     */
    doFilter(value) {
        let me = this;

        if (me.disabled || me.readOnly) {
            return
        }

        let {picker} = me,
            store    = me.listStore,
            record   = me.value,
            filter   = store.getFilter(me.displayField, null);

        if (filter) {
            filter.value = value
        }

        // Filter resulting in something to show
        if (store.getCount()) {
            me.showPicker();

            // List might not exist until the picker is created
            let {list} = me,
                index  = store.indexOf(record);

            // On show, set the active item to be the current selected record or the first
            record && me.syncPickerSelection(record);

            list._focusIndex = -1; // silent update to ensure afterSetFocusIndex() always gets called
            list.focusIndex  = index > -1 ? index : 0
        }
        // Filtered down to nothing - hide picker if it has been created.
        else {
            picker?.hide()
        }
    }

    /**
     * @param {String} value
     */
    filterOnInput(value) {
        if (value) {
            this.doFilter(value)
        } else {
            this.picker?.hide()
        }
    }

    /**
     * @summary Looks up a saved choice without treating a different field's key or display text as its code.
     * Prefer the visible Store so a lazy record is hydrated by its owner. Only a hidden option needs allItems.
     * @param {Boolean|Number|String} value
     * @returns {Neo.data.Record|null}
     * @protected
     */
    findSubmittedRecord(value) {
        let {store, valueField} = this;

        if (!store?.isLoaded) return null;

        if (valueField === store.getKeyProperty()) {
            return store.get(value) ?? store.allItems?.get(value) ?? null
        }

        return store.findFirst(valueField, value) ?? store.allItems?.findFirst(valueField, value) ?? null
    }

    /**
     * Overrides form.field.Base
     * @param {*} value
     * @param {*} oldValue
     * @override
     */
    fireChangeEvent(value, oldValue) {
        let me            = this,
            FormContainer = Neo.form?.Container,
            params        = {component: me, oldValue, value};

        me.fire('change', params);

        if (!me.suspendEvents) {
            ComponentManager.getParents(me).forEach(parent => {
                if (FormContainer && parent instanceof FormContainer) {
                    parent.fire('fieldChange', params)
                }
            })
        }
    }

    /**
     * @returns {Object}
     */
    getInputHintEl() {
        return VDomUtil.find(this.vdom, this.getInputHintId())?.vdom
    }

    /**
     * @returns {String}
     */
    getInputHintId() {
        return this.id + '__input-hint'
    }

    /**
     * @summary Resolves the accepted key in the current Store, including filtered records. The submitted
     * `valueField` may be a different record's key, so it cannot identify the original selection.
     * @returns {*}
     */
    getOriginalValue() {
        let me      = this,
            key     = me.#originalSelection?.key,
            {store} = me;

        if (key === undefined) return super.getOriginalValue();
        if (key === null || !store?.isLoaded) return key;

        return (store.isFiltered() ? store.allItems : store).get(key) ?? null
    }

    /**
     * Returns the first selected record or null
     * @returns {Object}
     */
    getRecord() {
        let {list}    = this,
            recordKey = list.selectionModel.getSelection()[0];

        return recordKey && this.listStore.get(list.getItemRecordId(recordKey)) || null
    }

    /**
     * @summary Submits the selected record's `valueField` unchanged, including `0`, `false` and `''`.
     * Uses `emptyValue` when there is no selection or the record's submitted value is null or undefined.
     * @returns {Boolean|Number|String|null}
     */
    getSubmitValue() {
        let me = this;

        return me.value?.[me.valueField] ?? me.emptyValue
    }

    /**
     *
     */
    onConstructed() {
        let inputEl = this.getInputEl();

        inputEl['aria-activedescendant'] = '';
        inputEl['aria-expanded']         = false;
        inputEl['aria-haspopup']         = 'listbox';

        super.onConstructed(...arguments)
    }

    /**
     * Handles the component losing focus. This is a critical method for `forceSelection` behavior.
     * If `forceSelection` is true and the user has typed partial text without explicitly selecting an item,
     * this method selects the current typeahead suggestion (`activeRecordId`) and sets it as the component's value.
     * It is also responsible for clearing the typeahead hint.
     * @param {Object} data
     * @param {Object[]} data.oldPath
     * @protected
     */
    onFocusLeave(data) {
        let me = this;

        /*
         * If we are leaving the field, using forceSelection=true and the field does not have a selected record,
         * we do want to pick the closest match => the focussed record (honoring filters).
         * Text that matches no record returns to the record the field held before the user typed, or to empty.
         * A value that stays empty re-renders nothing, so the input is written from the value either way.
         */
        if (me.forceSelection && !me.value) {
            me.programmaticValueChange = true;
            me.value                   = me.listStore.get(me.activeRecordId) || (me.lastManualInput && me.valueBeforeInput) || null;
            me.updateInputValueFromValue(me.value);
            me.programmaticValueChange = false
        }

        // leaving ends the input attempt, and its fallback with it: the next attempt starts from what the field holds
        me.valueBeforeInput = null;

        me.updateTypeAheadValue(null);

        super.onFocusLeave(data)
    }

    /**
     * @param {Object} data
     * @protected
     */
    onKeyDownDown(data) {
        let me = this;

        if (!me.picker || me.picker?.hidden) {
            me.onPickerTriggerClick()
        }
    }

    /**
     * todo:
     * When we are using a `Collection` as our `valueCollection`, and that `Collection` is the
     * `items` of the List's `selectionModel`, then this will be `onValueCollectionChange`,
     * a `mutate` listener on our own `valueCollection` which backs our `value` field which
     * will be implemented by a getter which accesses `valueCollection`.
     * This will become important for implementing multiSelect
     * @param {Object} selectionChangeEvent
     * @param {Object[]} selectionChangeEvent.selection
     * @protected
     */
    async onListItemSelectionChange({selection}) {
        if (selection?.length) {
            let me       = this,
                {list}   = me,
                store    = me.listStore,
                selected = selection[0],
                record;

            if (typeof selected === 'string') {
                selected = list.getItemRecordId(selected);
                record   = store.get(selected);

                if (!record && list.useInternalId) {
                    record = store.items.find(r => list.getRecordId(r) === selected)
                }
            } else {
                record = selected
            }

            me.hintRecordId = null;

            me.updateTypeAheadValue(null, true);

            await me.hidePicker();

            me.preventFiltering = true;
            me.value            = record;
            me.preventFiltering = false;

            me.fire('select', {
                value: record
            })
        }
    }

    /**
     * Selection was attempted to be changed but resulted in no action.
     * For example clicking on already selected list item.
     */
    onListItemSelectionNoChange() {
        this.hidePicker()
    }

    /**
     * Handles virtual focus navigation within the picker list (e.g., via arrow keys).
     * This method updates the `activeRecord` and `activeRecordId` to track the focused list item.
     * It then calls `updateTypeAheadValue` to ensure the typeahead hint is reset, preventing a mismatch
     * between the navigated item and the original typed-text suggestion.
     * @param {Object} data The neonavigate event data from the list.
     * @protected
     */
    onListItemNavigate(data) {
        let {activeIndex} = data;

        if (activeIndex >= 0) {
            let me    = this,
                store = me.listStore;

            me.activeRecord   = data.record || store.getAt(activeIndex);
            me.activeRecordId = me.activeRecord[store.getKeyProperty()];

            // Update typeahead hint (which updates DOM), or update DOM
            me.typeAhead ? me.updateTypeAheadValue(me.lastManualInput) : me.update()
        }
    }

    /**
     * @param {Object} data
     */
    onPickerHiddenChange({ value }) {
        let inputEl = this.getInputEl();

        super.onPickerHiddenChange(...arguments);

        if (value) {
            inputEl['aria-activedescendant'] = ''
        }

        inputEl['aria-expanded'] = !value;
        this.update()
    }

    /**
     * @summary Hands a borrowed Store's record edit to the private picker view holding that record, so the view
     * announces it and an open picker list repaints the item.
     * @param {Object} data The Store's recordChange payload
     * @protected
     */
    onSourceRecordChange(data) {
        let {listStore} = this;

        listStore?.indexOfItem(data.record) > -1 && listStore.onRecordChange(data)
    }

    /**
     * Replays a key parked before the store held its records. {@link #beforeSetValue} drops the key once the field
     * accepts any value, so a later load never writes it over the user's choice.
     * @param {Object[]} items
     */
    onStoreLoad(items) {
        let me    = this,
            value = me.preStoreLoadValue;

        if (me.#pendingSubmitValue != null) {
            me.applyPendingSubmitValue()
        } else if (value !== null) {
            me._value = undefined; // silent update
            me.value  = value
        }

        me.resolveOriginalSelection()
    }

    /**
     * @summary Keeps the accepted Store key independently of the scalar used for dirty comparison.
     * A key supplied before data loads takes its baseline when it resolves.
     * @protected
     */
    rememberSelection() {
        let me      = this,
            {value} = me,
            pending = !Neo.isRecord(value),
            key     = pending ? me.preStoreLoadValue ?? value : me.store?.getKey(value);

        me.#originalSelection   = {key, pending: pending && key != null};
        me.originalConfig.value = me.getSubmitValue()
    }

    /**
     * @summary Accepts the selection for restoration and its submitted value for dirty comparison.
     * @param {*} [value=null] Record or key to accept, or null to apply the field's reset policy.
     */
    reset(value=null) {
        let me = this;

        me.#acceptingValue = true;
        try {
            super.reset(value);

            // Accepting the current selection does not run afterSetValue.
            if (me.#acceptingValue && !Array.isArray(me.value)) me.rememberSelection()
        } finally {
            me.#acceptingValue = false
        }
    }

    /**
     * @summary Resolves the accepted key once, even if a newer selection or a clear superseded its pending display.
     * @protected
     */
    resolveOriginalSelection() {
        let me       = this,
            original = me.#originalSelection,
            {store}  = me;

        if (original?.pending && store?.isLoaded) {
            let record = me.getOriginalValue() ?? store.find(me.displayField, original.key)[0];

            if (record) {
                me.#originalSelection   = {key: store.getKey(record), pending: false};
                me.originalConfig.value = record[me.valueField] ?? me.emptyValue;
                me.toggleCls('neo-is-dirty', me.isDirty)
            }
        }
    }

    /**
     *
     */
    selectFirstListItem() {
        this.selectListItem(0)
    }

    /**
     *
     */
    selectLastListItem() {
        this.selectListItem(this.listStore.getCount() -1)
    }

    /**
     * If no index is passed, the index matching to the field input will get used (0 if none)
     * @param {Number} [index]
     */
    selectListItem(index) {
        let me = this;

        if (!Neo.isNumber(index)) {
            if (me.activeRecordId) {
                index = me.listStore.indexOfKey(me.activeRecordId)
            } else {
                index = 0
            }
        }

        me.list.selectItem(index)
    }

    /**
     * @summary Aligns the picker list selection with `value` without re-emitting selection events.
     * @param {Object|null} [value=this.value]
     * @param {Boolean}     [silent=false]
     * @protected
     */
    syncPickerSelection(value=this.value, silent=false) {
        let selectionModel = this.list?.selectionModel;

        if (selectionModel) {
            let wasSuspended = selectionModel.suspendEvents;

            selectionModel.suspendEvents = true;

            try {
                Neo.isRecord(value) || Neo.isObject(value)
                    ? selectionModel.select(value)
                    : selectionModel.deselectAll(silent)
            } finally {
                selectionModel.suspendEvents = wasSuspended
            }
        }
    }

    /**
     * @summary Toggles floating picker visibility, delegating opening to {@link #doFilter}.
     * @override
     */
    togglePicker() {
        let me       = this,
            {picker} = me;

        if (picker?.hidden === false) {
            picker.hidden = true
        } else {
            me.doFilter(null)
        }
    }

    /**
     * Override this method as needed inside class extensions.
     * @param {*} value
     * @protected
     */
    updateInputValueFromValue(value) {
        let inputValue = null;

        if (Neo.isObject(value) || Neo.isRecord(value)) {
            inputValue = value[this.displayField]
        }

        this.inputValue = inputValue
    }

    /**
     * @param {Boolean} [silent=false]
     * @protected
     */
    updateTypeAhead(silent=false) {
        let me      = this,
            inputEl = VDomUtil.find(me.vdom, {flag: 'neo-real-input'});

        if (me.typeAhead) {
            inputEl.parentNode.cn[inputEl.index] = {
                tag: 'span',
                cls: ['neo-input-field-wrapper'],
                cn : [{
                    tag         : 'input',
                    autocomplete: 'no', // while "off" is the correct value, browser vendors ignore it. Arbitrary strings do the trick.
                    autocorrect : 'off',
                    cls         : ['neo-textfield-input', 'neo-typeahead-input'],
                    disabled    : true,
                    id          : me.getInputHintId(),
                    spellcheck  : 'false'
                }, inputEl.vdom]
            }
        } else {
            VDomUtil.replaceVdomChild(me.vdom, inputEl.parentNode.id, inputEl.vdom)
        }

        !silent && me.update()
    }

    /**
     * Manages the typeahead hint overlay.
     * When a user types, this method searches for the first matching record in the store. If a match is found,
     * it populates a secondary, grayed-out input field with the remainder of the suggested term.
     * This method is also responsible for setting the `activeRecordId`, which is used by `forceSelection` on blur.
     * @param {String|null} value=this.lastManualInput The text to search for.
     * @param {Boolean} silent=false True to prevent a VDOM update.
     * @protected
     */
    updateTypeAheadValue(value=this.lastManualInput, silent=false) {
        let me             = this,
            match          = false,
            inputHintEl    = me.getInputHintEl(),
            {displayField} = me,
            store          = me.listStore;

        if (me.typeAhead) {
            if (!me.value && value?.length > 0) {
                let search = value.toLocaleLowerCase();

                for (let i = 0; i < store.count; i++) {
                    let r = store.getAt(i);
                    if (r[displayField]?.toLowerCase?.()?.startsWith(search)) {
                        match = r;
                        break;
                    }
                }

                if (match && inputHintEl) {
                    inputHintEl.value = value + match[displayField].substr(value.length);
                    me.activeRecord   = match;
                    me.activeRecordId = match[store.getKeyProperty()]
                }
            }

            if (!match && inputHintEl) {
                inputHintEl.value = me.activeRecord = me.activeRecordId = null;
            }

            !silent && me.update()
        }
    }
    /**
     * @param {String} inputValue
     * @protected
     */
    updateValueFromInputValue(inputValue) {
        let me = this;

        me.lastManualInput = inputValue;

        if (!me.programmaticValueChange) {
            // changing the input => silent record reset, remembering the record for a refused entry to return to
            me.#pendingSubmitValue = null;
            me._value && (me.valueBeforeInput = me._value);
            me._value = null;
            me.list?.selectionModel.deselectAll();

            me.filterOnInput(inputValue)
        }
    }

    /**
     * Under {@link #forceSelection}, input text without a record is refused: the value is empty while the input shows
     * something else, and a commit gated on this method would otherwise write that empty value over the old one.
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        let me          = this,
            returnValue = super.validate(silent);

        if (returnValue && me.forceSelection && !me.value && me.lastManualInput) {
            me._error   = me.errorTextNoMatch({input: me.lastManualInput});
            returnValue = false
        }

        !returnValue && !me.clean && me.updateError(me._error, silent);

        return returnValue
    }
}

/**
 * Fires after the field value changed, by user interaction or by code. Surrounding form containers receive the same
 * payload as `fieldChange`.
 * @event change
 * @param {Object}                 data
 * @param {Neo.form.field.ComboBox} data.component This field
 * @param {*}                      data.oldValue  The previous value
 * @param {*}                      data.value     The new value
 */

/**
 * Fires after an item of the list got picked, once `value` holds it and the picker is closed.
 * @event select
 * @param {Object}          data
 * @param {Neo.data.Record} data.value The picked record
 */

export default Neo.setupClass(ComboBox);
