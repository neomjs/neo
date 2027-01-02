import ListModel from './ListModel.mjs';
import NeoArray  from '../util/Array.mjs';

/**
 * @summary The selection model of `Neo.tree.List`, with the arrow keys of the WAI-ARIA Tree View pattern.
 *
 * - **ArrowDown / ArrowUp** select the next / previous visible item in tree order. Items inside a collapsed folder,
 *   hidden records and items a filter hid are skipped.
 * - **ArrowRight** expands a collapsed folder, moves into the first visible child of an open folder, and does nothing
 *   on a leaf.
 * - **ArrowLeft** collapses an open folder, and moves from a leaf or a collapsed folder to its parent folder.
 * - **Type-ahead:** When `Neo.tree.List#typeAhead` is enabled, literal prefixes focus the next navigable match
 *   without activating it; each model owns its prefix and reset timer.
 *
 * Enter belongs to the Navigator: it clicks the focused item, which opens or closes a folder and selects a leaf.
 * @class Neo.selection.TreeModel
 * @extends Neo.selection.ListModel
 * @see https://www.w3.org/WAI/ARIA/apg/patterns/treeview/
 */
class TreeModel extends ListModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.TreeModel'
         * @protected
         */
        className: 'Neo.selection.TreeModel',
        /**
         * @member {String} ntype='selection-treemodel'
         * @protected
         */
        ntype: 'selection-treemodel'
    }

    /**
     * Keys added to `view.navigator.workerKeys` by {@link #register}, tracked so {@link #unregister}
     * removes only what this model added without touching caller-supplied keys.
     * @member {String[]|null} #addedWorkerKeys=null
     * @private
     */
    #addedWorkerKeys = null
    /**
     * True when {@link #register} created `view.navigator.workerKeys` itself rather than extending a
     * caller-supplied array.
     * @member {Boolean} #createdWorkerKeys=false
     * @private
     */
    #createdWorkerKeys = false
    /**
     * The last requested focus and the native origins that can still be in flight. A focus target
     * outside that sequence starts a new one. The request object also fences older acknowledgements.
     * @member {Object|null} #pendingFocus=null
     * @private
     */
    #pendingFocus = null
    /**
     * Type-ahead state owned by this model instance. The abort controller supersedes older reset timers,
     * while the listener tuple and config cleanup are installed only while the view opts in.
     * @member {Object} #typeAhead
     * @private
     */
    #typeAhead = {
        controller: null,
        listeners : null,
        prefix    : '',
        unfollow  : null
    }

    /**
     * @summary Adds the opt-in type-ahead listeners when the base selection model registers this instance.
     * @protected
     */
    addDomListener() {
        this.onTypeAheadChange(this.view.typeAhead)
    }

    /**
     * @summary Clears the literal prefix and aborts its pending reset without removing the opt-in listeners.
     */
    clearTypeAhead() {
        let state = this.#typeAhead;

        state.controller?.abort();
        state.controller = null;
        state.prefix     = ''
    }

    /**
     * @summary Finds a display-field match, wrapping once; multi-character extensions include the start record so
     * the current match stays focused until the prefix diverges.
     * @param {Object}      options
     * @param {String}      options.prefix      Literal, case-insensitive prefix; no regular expression is constructed
     * @param {Object[]}    options.records     Navigable records in tree order
     * @param {Boolean}     options.repeated    True for repeated-initial cycling
     * @param {Object|null} options.startRecord Focused record, or null to start at the first record
     * @returns {Object|null}
     * @protected
     */
    findTypeAheadMatch({prefix, records, repeated, startRecord}) {
        let me         = this,
            {view}     = me,
            index      = records.indexOf(startRecord),
            cycle      = repeated || [...prefix].length === 1,
            startIndex = index < 0 ? 0 : (cycle ? index + 1 : index),
            ordered    = [...records.slice(startIndex), ...records.slice(0, startIndex)],
            normalized = prefix.toLowerCase();

        return ordered.find(record => String(record[view.displayField] ?? '').toLowerCase().startsWith(normalized)) || null
    }

    /**
     * @summary Moves focus through the existing Navigator path and fences older acknowledgements.
     * @param {Object}  options
     * @param {String}  options.itemId      Target item's vdom id
     * @param {Object}  [options.data]      Native key event, when available
     * @param {Boolean} [options.autoClick] Overrides the Navigator's autoClick config for this focus move
     * @protected
     */
    focusRecord({itemId, data, autoClick}) {
        let me     = this,
            {view} = me;

        if (view.mounted) {
            let origins = me.#pendingFocus?.origins || new Set(),
                pending = {itemId, origins},
                clear   = () => {
                    if (me.#pendingFocus === pending) me.#pendingFocus = null
                };

            if (data?.target?.id) origins.add(data.target.id);
            origins.add(itemId);
            me.#pendingFocus = pending;

            Promise.resolve(
                autoClick === undefined
                    ? view.focus?.(itemId)
                    : Neo.main.addon.Navigator.navigateTo({
                        autoClick,
                        data    : view.navigator,
                        target  : itemId,
                        windowId: view.windowId
                    })
            ).finally(clear)
        }
    }

    /**
     * @summary Returns the focused record from a native key event, falling back to selection for callers without
     * a DOM target. Focus and selection differ after Tab, Home and End and when selection is disabled.
     * While Navigator is catching up, an event from an in-flight origin continues from the latest request.
     * @param {Object} data
     * @returns {Object|null}
     */
    getNavigationRecord(data) {
        let me      = this,
            {view}  = me,
            pending = me.#pendingFocus,
            id      = data?.target?.id;

        if (typeof id === 'string' && id.startsWith(`${view.id}__`)) {
            if (pending?.origins.has(id)) {
                id = pending.itemId
            } else {
                me.#pendingFocus = null
            }

            let record = view.store.get(view.getItemRecordId(id));

            if (record) return record
        }

        return me.getSelectedRecord()
    }

    /**
     * @summary Returns the record of the first selected item, or null.
     * @returns {Object|null}
     */
    getSelectedRecord() {
        let {view} = this,
            itemId = this.getSelection()[0];

        return itemId ? view.store.get(view.getItemRecordId(itemId)) || null : null
    }

    /**
     * @summary Returns the visible records which the tree's own navigability rule allows type-ahead to focus.
     * @returns {Object[]}
     * @protected
     */
    getTypeAheadRecords() {
        return this.getVisibleRecords().filter(record => this.isRecordNavigable(record))
    }

    /**
     * @summary Returns the visible direct children of a folder, in tree order.
     * @param {Object} record The folder's record
     * @returns {Object[]}
     */
    getVisibleChildRecords(record) {
        let me     = this,
            {view} = me;

        return view.store.find('parentId', record[view.getKeyProperty()]).filter(item => !me.isRecordHidden(item))
    }

    /**
     * @summary Returns the items a keyboard user can reach, in tree order: the items whose ancestors are all open,
     * without hidden records and without items a filter hid.
     * @returns {Object[]}
     */
    getVisibleRecords() {
        let me          = this,
            {view}      = me,
            keyProperty = view.getKeyProperty(),
            records     = [],
            walk;

        walk = parentId => {
            view.store.find('parentId', parentId).forEach(record => {
                if (!me.isRecordHidden(record)) {
                    records.push(record);

                    if (!record.isLeaf && !record.collapsed) {
                        walk(record[keyProperty])
                    }
                }
            })
        };

        walk(null);

        return records
    }

    /**
     * @summary Returns the arrow keys this selection model handles in the App Worker so the Main-thread
     * `Navigator` cancels browser defaults without also moving DOM focus on the same keystroke.
     * @param {Neo.tree.List} view The registered tree view
     * @returns {String[]}
     */
    getWorkerKeys(view) {
        return view.selectOnFocus
            ? ['ArrowLeft', 'ArrowRight']
            : ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']
    }

    /**
     * @summary True for a hidden record and for an item a filter hid (`Neo.tree.List#filter()` sets `display: none`).
     * @param {Object} record
     * @returns {Boolean}
     */
    isRecordHidden(record) {
        let {view} = this;

        if (record.hidden) {
            return true
        }

        return view.getVdomChild(view.getItemId(record[view.getKeyProperty()]))?.style?.display === 'none'
    }

    /**
     * @summary True when a record is neither disabled nor excluded by the view's non-interactive classes.
     * @param {Object} record
     * @returns {Boolean}
     * @protected
     */
    isRecordNavigable(record) {
        let {view}    = this,
            node      = view.getVdomChild(view.getItemId(record[view.getKeyProperty()])),
            recordCls = record.cls,
            nodeCls   = node?.cls,
            classes   = [
                ...(Array.isArray(recordCls) ? recordCls : [recordCls]),
                ...(Array.isArray(nodeCls) ? nodeCls : [nodeCls])
            ].filter(Boolean);

        return !record[view.disabledField] && !record.isHeader &&
            !(view.nonInteractiveItemCls || []).some(cls => classes.includes(cls))
    }

    /**
     * @summary ArrowDown selects the next visible item.
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.onNavKey(data, 1)
    }

    /**
     * @summary Enter belongs to the Navigator, which clicks the focused item: that opens or closes a folder and
     * selects a leaf. Acting on the selection here as well would move it one item past the focused one.
     * @param {Object} data
     */
    onKeyDownEnter(data) {}

    /**
     * @summary ArrowLeft collapses an open folder, and moves from a leaf or a collapsed folder to its parent folder.
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        let me     = this,
            {view} = me,
            record = me.getNavigationRecord(data),
            parent;

        if (!record) {
            me.selectFirstVisible(data);
            return
        }

        if (!record.isLeaf && !record.collapsed) {
            view.toggleFolder?.(record, false);
            return
        }

        parent = record.parentId != null ? view.store.get(record.parentId) : null;

        parent && me.selectRecord(parent, data)
    }

    /**
     * @summary ArrowRight expands a collapsed folder, moves into the first visible child of an open folder,
     * and does nothing on a leaf.
     * @param {Object} data
     */
    onKeyDownRight(data) {
        let me     = this,
            {view} = me,
            record = me.getNavigationRecord(data),
            child;

        if (!record) {
            me.selectFirstVisible(data);
            return
        }

        if (record.isLeaf) {
            return
        }

        if (record.collapsed) {
            view.toggleFolder?.(record, true);
            return
        }

        child = me.getVisibleChildRecords(record)[0];

        child && me.selectRecord(child, data)
    }

    /**
     * @summary ArrowUp selects the previous visible item.
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.onNavKey(data, -1)
    }

    /**
     * @summary Clears a pending prefix before the base click selection toggles or activates the item.
     * @param {Object} data
     */
    onListClick(data) {
        let me = this;

        me.clearTypeAhead();
        super.onListClick(data)
    }

    /**
     * @summary Moves the selection by `step` across the visible items, without wrapping.
     *
     * With `selectOnFocus` on the view, the Navigator already selects the item it focuses, so the model leaves
     * ArrowUp and ArrowDown to it. When the selected item is no longer visible, because a folder above it was
     * collapsed, its nearest visible ancestor gets selected.
     * @param {Object} data
     * @param {Number} step 1 for down, -1 for up
     */
    onNavKey(data, step) {
        let me     = this,
            {view} = me,
            index, record, records;

        if (view.selectOnFocus) {
            return
        }

        record = me.getNavigationRecord(data);

        if (!record) {
            me.selectFirstVisible(data);
            return
        }

        records = me.getVisibleRecords();
        index   = records.indexOf(record);

        if (index < 0) {
            while (record && !records.includes(record)) {
                record = record.parentId != null ? view.store.get(record.parentId) : null
            }

            record && me.selectRecord(record, data);
            return
        }

        records[index + step] && me.selectRecord(records[index + step], data)
    }

    /**
     * @summary Installs or removes the generic keydown/focusout listeners and store observer for type-ahead.
     * @param {Boolean} value
     * @protected
     */
    onTypeAheadChange(value) {
        let me     = this,
            {view} = me,
            state  = me.#typeAhead;

        if (value && view && !state.listeners) {
            state.listeners = [{
                keydown: me.onTypeAheadKeyDown,
                scope  : me
            }, {
                focusout: me.onTypeAheadFocusOut,
                scope   : me
            }];

            view.addDomListeners(state.listeners);
            state.unfollow = me.observeConfig(view, 'store', () => me.clearTypeAhead())
        } else if (!value) {
            if (view && !view.isDestroying && state.listeners) {
                view.removeDomListeners(state.listeners)
            }

            state.listeners = null;
            state.unfollow?.();
            state.unfollow = null;

            me.clearTypeAhead()
        }
    }

    /**
     * @summary Clears the prefix only when focus leaves the tree, not when it moves between two tree items.
     * @param {Object} data
     */
    onTypeAheadFocusOut(data) {
        let {view}    = this,
            relatedId = data.relatedTarget?.id;

        if (view && (!relatedId || (relatedId !== view.id && !view.getVdomChild(relatedId)))) {
            this.clearTypeAhead()
        }
    }

    /**
     * @summary Accumulates a literal prefix and focuses the next navigable display-field match without activation.
     * Navigation and cancel keys clear the pending prefix. Space remains ignored to preserve native activation and scrolling.
     * @param {Object} data Native keyboard event
     */
    onTypeAheadKeyDown(data) {
        let me     = this,
            {view} = me,
            state  = me.#typeAhead,
            {key}  = data,
            repeated, prefix, records, startRecord, match;

        if ([
            'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', 'Escape', 'Tab'
        ].includes(key)) {
            me.clearTypeAhead();
            return
        }

        if (!view?.typeAhead || data.altKey || data.ctrlKey || data.metaKey || data.isComposing || data.keyCode === 229 ||
            typeof key !== 'string' || key === ' ' || [...key].length !== 1 ||
            ['input', 'textarea', 'select'].includes(data.target?.tagName?.toLowerCase()) || data.target?.isContentEditable
        ) {
            return
        }

        repeated = [...state.prefix].length === 1 && state.prefix.toLowerCase() === key.toLowerCase();
        prefix   = repeated ? state.prefix : state.prefix + key;
        records  = me.getTypeAheadRecords();

        state.prefix = prefix;
        me.scheduleTypeAheadReset();

        startRecord = me.getNavigationRecord(data);

        while (startRecord && !records.includes(startRecord)) {
            startRecord = startRecord.parentId != null ? view.store.get(startRecord.parentId) : null
        }

        match = me.findTypeAheadMatch({prefix, records, repeated, startRecord});
        match && me.selectTypeAheadRecord(match, data)
    }

    /**
     * @summary Registers DOM/key listeners and declares this model's arrow keys on `component.navigator.workerKeys`
     * without clobbering any caller-supplied navigator config.
     * @param {Neo.component.Base} component The tree view registering this selection model
     */
    register(component) {
        super.register(component);

        let me         = this,
            workerKeys = me.getWorkerKeys(component),
            added      = [],
            existing;

        me.#addedWorkerKeys   = null;
        me.#createdWorkerKeys = false;

        if (workerKeys.length > 0) {
            component.navigator ||= {};

            existing              = Array.isArray(component.navigator.workerKeys) ? component.navigator.workerKeys : null;
            me.#createdWorkerKeys = !existing;

            if (!existing) {
                existing                       = [];
                component.navigator.workerKeys = existing
            }

            workerKeys.forEach(key => {
                if (!existing.includes(key)) {
                    existing.push(key);
                    added.push(key)
                }
            });

            me.#addedWorkerKeys = added
        }
    }

    /**
     * @summary Schedules one cancellable prefix reset, aborting the previous reset before replacing it.
     * @protected
     */
    scheduleTypeAheadReset() {
        let me         = this,
            state      = me.#typeAhead,
            controller = new AbortController();

        state.controller?.abort();
        state.controller = controller;

        me.timeout(me.view.typeAheadTimeout, {signal: controller.signal}).then(() => {
            if (state.controller === controller) {
                state.controller = null;
                state.prefix     = ''
            }
        }, () => {})
    }

    /**
     * @summary Selects the first visible item.
     * @param {Object} [data] Native key event, when available
     */
    selectFirstVisible(data) {
        let record = this.getVisibleRecords()[0];

        record && this.selectRecord(record, data)
    }

    /**
     * @summary Selects the item of a record and moves the focus to it, so the Navigator goes on from there.
     *
     * With `selectOnFocus` on the view the focus stays where it is: the Navigator would click the item it moves to,
     * and a click toggles a folder.
     * @param {Object} record
     * @param {Object} [data] Native key event, when available
     */
    selectRecord(record, data) {
        let me     = this,
            {view} = me,
            itemId = view.getItemId(record[view.getKeyProperty()]);

        me.select(itemId);

        if (!view.selectOnFocus) {
            me.focusRecord({itemId, data})
        }
    }

    /**
     * @summary Selects a type-ahead match and moves focus with autoClick disabled, so folders never toggle.
     * @param {Object} record
     * @param {Object} [data] Native key event, when available
     * @protected
     */
    selectTypeAheadRecord(record, data) {
        let me     = this,
            {view} = me,
            itemId = view.getItemId(record[view.getKeyProperty()]);

        me.select(itemId);
        me.focusRecord({itemId, data, autoClick: false})
    }

    /**
     * @summary Removes the `workerKeys` added by {@link #register} before tearing down listeners.
     */
    unregister() {
        let me     = this,
            {view} = me;

        me.onTypeAheadChange(false);

        if (!view) {
            return
        }

        if (!view.isDestroying && me.#addedWorkerKeys?.length && Array.isArray(view.navigator?.workerKeys)) {
            me.#addedWorkerKeys.forEach(key => {
                NeoArray.remove(view.navigator.workerKeys, key)
            });

            if (me.#createdWorkerKeys && view.navigator.workerKeys.length === 0) {
                delete view.navigator.workerKeys
            }
        }

        me.#addedWorkerKeys   = null;
        me.#createdWorkerKeys = false;
        me.#pendingFocus      = null;

        super.unregister()
    }
}

export default Neo.setupClass(TreeModel);
