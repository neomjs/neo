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

        if (!view.selectOnFocus && view.mounted) {
            let origins = me.#pendingFocus?.origins || new Set(),
                pending = {itemId, origins},
                clear   = () => {
                    if (me.#pendingFocus === pending) me.#pendingFocus = null
                };

            if (data?.target?.id) origins.add(data.target.id);
            origins.add(itemId);
            me.#pendingFocus = pending;

            Promise.resolve(view.focus?.(itemId)).finally(clear)
        }
    }

    /**
     * @summary Removes the `workerKeys` added by {@link #register} before tearing down listeners.
     */
    unregister() {
        let me     = this,
            {view} = me;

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
