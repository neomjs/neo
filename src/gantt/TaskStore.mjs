import Events    from '../timeline/store/Events.mjs';
import TaskModel from './TaskModel.mjs';
import TreeStore from '../data/TreeStore.mjs';

const derivedFields = ['startDate', 'endDate', 'percentDone'];

/**
 * @summary Hierarchical task store (`Neo.gantt.TaskStore`) for `Neo.gantt.Container`.
 * @description Extends `Neo.data.TreeStore` with {@link Neo.gantt.TaskModel} so `Neo.grid.Body` and
 * `Neo.grid.column.Tree` project the flattened visible (expanded) task hierarchy while `get(id)` resolves
 * any task in $O(1)$ across both expanded and collapsed branches. Also provides `getRangeRecords(start, end)`
 * over currently visible tasks intersecting `[start, end)`.
 * @class Neo.gantt.TaskStore
 * @extends Neo.data.TreeStore
 * @see Neo.gantt.TaskModel
 * @see Neo.gantt.Container
 */
class TaskStore extends TreeStore {
    static config = {
        /**
         * @member {String} className='Neo.gantt.TaskStore'
         * @protected
         */
        className: 'Neo.gantt.TaskStore',
        /**
         * @member {String} ntype='gantt-task-store'
         * @protected
         */
        ntype: 'gantt-task-store',
        /**
         * @member {Neo.data.Model} model=TaskModel
         * @reactive
         */
        model: TaskModel,
        /**
         * Derive phase spans and elapsed-duration-weighted leaf progress.
         * Zero-duration work has no weight; an empty phase keeps its stored values.
         * @member {Boolean} rollupParents_=false
         * @reactive
         */
        rollupParents_: false
    }

    /**
     * The listeners that keep the booking view in step with this store, null until the view exists.
     * @member {Object|null} #bookingListeners=null
     * @private
     */
    #bookingListeners = null
    /**
     * Counts the `mutate` events the booking view has settled. {@link #splice} compares it to find a write that
     * fired none.
     * @member {Number} #bookingMutationVersion=0
     * @private
     */
    #bookingMutationVersion = 0
    /**
     * The flat view of structural leaves that {@link #getBookingStore} owns, null until it is first asked for.
     * @member {Neo.timeline.store.Events|null} #bookingStore=null
     * @private
     */
    #bookingStore = null
    /**
     * Task keys collected before `splice()`/`clear()` removes their subtrees so `mutate` listeners can prune only deleted tasks.
     * @member {Set<String|Number>} #pendingRemovedTaskIds
     * @private
     */
    #pendingRemovedTaskIds = new Set()
    /**
     * True once the internal before-`mutate` hook attaches {@link #pendingRemovedTaskIds} to outgoing mutation events.
     * @member {Boolean} #removeListenerAttached=false
     * @private
     */
    #removeListenerAttached = false
    /**
     * True while this store writes the phases a rollup planned, so that write starts no further rollup.
     * @member {Boolean} #rollingUp=false
     * @private
     */
    #rollingUp = false
    /**
     * The listeners that keep derived phases in step, null while `rollupParents` is off.
     * @member {Object|null} #rollupListeners=null
     * @private
     */
    #rollupListeners = null
    /**
     * True while a silent {@link #splice} runs so leaf-state syncing suppresses recordChange emissions.
     * @member {Boolean} #silentSplice=false
     * @private
     */
    #silentSplice = false

    /**
     * @summary Recomputes the plan when the opt-in policy is enabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRollupParents(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.syncRollupListeners();
            if (value) me.rollupParentTasks()
        }
    }

    /**
     * @summary Clears all tasks while recording removed subtree keys for the outgoing `mutate` event.
     */
    clear() {
        let me = this;

        me.ensureRemovedTaskHook();
        for (let root of me.getChildren()) {
            let subtree = [];
            me.collectAllDescendants(root, subtree);
            for (let node of subtree) {
                let key = me.getKey(node);
                if (key != null) me.#pendingRemovedTaskIds.add(key)
            }
        }
        try {
            super.clear()
        } finally {
            if (!me.updating) me.#pendingRemovedTaskIds.clear()
        }
    }

    /**
     * @summary Retires the owned booking view and detaches its source listeners.
     */
    destroy() {
        let me = this;

        if (me.#bookingListeners) me.un(me.#bookingListeners);
        me.#bookingListeners = null;
        if (me.#bookingStore && !me.#bookingStore.isDestroyed) me.#bookingStore.destroy();
        me.#bookingStore = null;
        me.#pendingRemovedTaskIds.clear();
        super.destroy()
    }

    /**
     * @summary Ends batched updates and discards pending removed-subtree tracking on silent batch end.
     * @param {Boolean} [endSilentUpdateMode]
     */
    endUpdate(endSilentUpdateMode) {
        try {
            super.endUpdate(endSilentUpdateMode)
        } finally {
            this.#pendingRemovedTaskIds.clear()
        }
    }

    /**
     * @summary Registers a before-`mutate` listener so removed subtree keys accompany `mutate` payloads.
     * @protected
     */
    ensureRemovedTaskHook() {
        let me = this;

        if (!me.#removeListenerAttached) {
            me.#removeListenerAttached = true;
            me.on({mutate: {fn: me.onTaskMutateBefore, order: 'before'}, scope: me})
        }
    }

    /**
     * @summary Reads canonical structural leaves, including those under collapsed or filtered phases.
     * @returns {Object[]}
     * @protected
     */
    getBookingRecords() {
        let me     = this,
            result = [],
            walk   = children => {
                for (let record of children) {
                    let key  = me.getKey(record),
                        kids = me.getChildren(key);
                    if (kids.length) walk(kids);
                    else if (record.isLeaf !== false) result.push(record)
                }
            };
        walk(me.getChildren());
        return result
    }

    /**
     * @summary Returns the owned flat booking view, independent of tree expansion and with its own filters.
     * @description The view borrows canonical leaf Records, never the TaskStore's Model instance. Its separate Model
     * keeps record-change ownership on this TaskStore; source notifications are forwarded to the view. Callers borrow
     * the view and must not destroy it or write its membership: this store owns its membership and lifetime.
     * @returns {Neo.timeline.store.Events}
     */
    getBookingStore() {
        let me   = this,
            view = me.#bookingStore;

        if (!view || view.isDestroyed) {
            let config = Neo.clone(me.model.originalConfig || {}, true, true);
            delete config.id;
            delete config.storeId;
            delete config.ntype;
            delete config.className;
            config.module = me.model.constructor;
            view = me.#bookingStore = Neo.create(Events, {
                data       : me.getBookingRecords(),
                keyProperty: me.getKeyProperty(),
                model      : config,
                sorters    : []
            });
            if (!me.#bookingListeners) {
                me.#bookingListeners = {
                    mutate      : {fn: me.onBookingSourceMutate, order: 'before'},
                    recordChange: me.onBookingRecordChange,
                    rowsChange  : me.onBookingRowsChange,
                    scope       : me,
                    updateKey   : me.onBookingUpdateKey
                };
                me.on(me.#bookingListeners)
            }
        }
        return view
    }

    /**
     * @summary Returns visible tree rows in a range, or structural leaf bookings for an explicit resource.
     * @param {Date|Number|String} start             Range start (inclusive)
     * @param {Date|Number|String} end               Range end (exclusive for positive-duration intervals)
     * @param {String|Number|null} [resourceId=null] When present, filters canonical leaf bookings by resource.
     * @returns {Neo.gantt.TaskModel[]}
     */
    getRangeRecords(start, end, resourceId=null) {
        if (resourceId != null) return this.getBookingStore().getRangeRecords(start, end, resourceId);
        let me      = this,
            startMs = start instanceof Date ? start.getTime() : new Date(start).getTime(),
            endMs   = end   instanceof Date ? end.getTime()   : new Date(end).getTime(),
            result  = [],
            count   = me.getCount();

        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
            return result
        }

        for (let i = 0; i < count; i++) {
            let record = me.getAt(i);
            if (!record) {
                continue
            }

            let recStart = record.startDate instanceof Date ? record.startDate.getTime() : new Date(record.startDate).getTime(),
                recEnd   = record.endDate   instanceof Date ? record.endDate.getTime()   : new Date(record.endDate).getTime();

            if (Events.intersectsRange(recStart, recEnd, startMs, endMs)) {
                result.push(record)
            }
        }

        return result
    }

    /**
     * @summary A parent is derived only while the policy is enabled and it has structural children.
     * @param {Object} record Task record
     * @returns {Boolean}
     */
    isDerivedParent(record) {
        let me = this;

        return !!(me.rollupParents && record && me.getChildren(me.getKey(record)).length)
    }

    /**
     * @summary Reconciles membership only when structural leaves have actually changed.
     * @param {Boolean} [silent=false] True reconciles the view without its `mutate` event
     */
    onBookingMutation(silent=false) {
        let me   = this,
            view = me.#bookingStore;

        if (!view || view.isDestroyed) return;

        let records = me.getBookingRecords(),
            next    = new Map(records.map(record => [me.getKey(record), record])),
            current = (view.allItems || view).items,
            removed = current.filter(record => next.get(me.getKey(record)) !== record),
            added   = records.filter(record => view.getRow(me.getKey(record)) !== record);

        if (removed.length || added.length) view.splice(null, removed, added, silent)
    }

    /**
     * @summary Forwards edits of borrowed records so view filters and consumers react.
     * @param {Object} event The store's `recordChange` event
     */
    onBookingRecordChange(event) {
        let me   = this,
            view = me.#bookingStore;

        if (!view || view.isDestroyed) return;
        if (event.fields?.some(field => (typeof field === 'string' ? field : field.name) === 'isLeaf')) {
            me.onBookingMutation()
        }
        if (view.getRow(me.getKey(event.record)) === event.record) {
            view.onRecordChange(event)
        }
    }

    /**
     * @summary Relays a canonical batch receipt for rows held by the view.
     * @param {Object} event The store's `rowsChange` event
     */
    onBookingRowsChange(event) {
        let view = this.#bookingStore;
        if (!view || view.isDestroyed) return;
        let keys = (event.keys || []).filter(key => view.getRow(key));
        if (keys.length) view.fire('rowsChange', {...event, keys, scope: view})
    }

    /**
     * @summary Settles structural membership before source observers, ignoring visibility-only mutations.
     * @param {Object}   event                   The store's `mutate` event
     * @param {Object[]} [event.addedItems=[]]   The items that entered the visible rows
     * @param {Object[]} [event.removedItems=[]] The items that left them
     */
    onBookingSourceMutate({addedItems=[], removedItems=[]}) {
        let me   = this,
            view = me.#bookingStore;

        if (!view || view.isDestroyed) return;
        me.#bookingMutationVersion++;
        let differs = item => {
            let key       = me.getKey(item),
                current   = view.getRow(key),
                canonical = me.get(key);
            return current ? current !== canonical : canonical?.isLeaf !== false && !!canonical
        };
        if (addedItems.some(differs) || removedItems.some(differs)) me.onBookingMutation()
    }

    /**
     * @summary Re-keys a borrowed record after the canonical store commits its key.
     * @param {Object}        event        The store's `updateKey` event
     * @param {Object}        event.item   The re-keyed record
     * @param {String|Number} event.oldKey Its key before the commit
     * @param {String|Number} event.newKey Its key after the commit
     */
    onBookingUpdateKey({item, oldKey, newKey}) {
        let me   = this,
            view = me.#bookingStore;

        if (!view || view.isDestroyed || (view.allItems || view).map.get(oldKey) !== item) return;

        for (let collection of [view, view.allItems].filter(Boolean)) {
            if (collection.map.get(oldKey) === item) {
                collection.map.delete(oldKey);
                collection.map.set(newKey, item)
            }
        }
        view.onRecordChange({
            fields: [{name: me.getKeyProperty(), oldValue: oldKey, value: newKey}],
            model : me.model,
            record: item
        });
        view.fire('updateKey', {item, oldKey, newKey, scope: view})
    }

    /**
     * @summary Subscribes once to direct edits and structural changes, independent of chart count.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.syncRollupListeners();
        if (me.rollupParents) me.rollupParentTasks()
    }

    /**
     * @summary Recomputes after a structural change or reload.
     */
    onRollupMutation() {
        if (!this.isUpdatingRows) this.rollupParentTasks()
    }

    /**
     * @summary Recomputes for direct schedule-field edits; batch rows settle on rowsChange.
     * @param {Object} event          The store's `recordChange` event
     * @param {Array}  [event.fields] The changed fields, by name or as `{name}`; without them every field counts as changed
     * @param {Object} event.record   The edited task
     */
    onRollupRecordChange({fields, record}) {
        if (!this.isUpdatingRows && (!Array.isArray(fields) || fields.some(field =>
            derivedFields.includes(typeof field === 'string' ? field : field.name)))) {
            this.rollupParentTasks(record)
        }
    }

    /**
     * @summary Attaches full removed-subtree keys (including collapsed descendants) to outgoing `mutate` payloads.
     * @param {Object} data The `mutate` event payload
     * @protected
     */
    onTaskMutateBefore(data) {
        let me = this;

        if (me.#pendingRemovedTaskIds.size) {
            let keys = new Set(me.#pendingRemovedTaskIds);
            me.#pendingRemovedTaskIds.clear();
            if (Array.isArray(data?.removedItems)) {
                for (let item of data.removedItems) {
                    let key = Neo.isObject(item) ? me.getKey(item) : item;
                    if (key != null) keys.add(key)
                }
            }
            data.removedTaskIds = [...keys]
        }
    }

    /**
     * @summary Plans one phase using pending leaf values without mutating records.
     * @param {Object} data
     * @param {Map}    [data.cache=new Map()]   Subtree summaries for this set of staged fields.
     * @param {Map}    [data.pending=new Map()] Staged model fields keyed by task.
     * @param {Object} data.record              Parent task.
     * @returns {Object|null} Changed parent receipt.
     */
    planParentRollup({cache=new Map(), pending=new Map(), record}) {
        if (!this.isDerivedParent(record)) return null;
        let total    = this.summary({cache, pending, record}),
            changes  = {},
            previous = {},
            values   = {percentDone: total.weight ? total.completed / total.weight : 0};
        if (Number.isFinite(total.start) && Number.isFinite(total.end)) {
            values.startDate = new Date(total.start);
            values.endDate   = new Date(total.end)
        }
        for (let [field, value] of Object.entries(values)) {
            let old  = record[field],
                same = value instanceof Date ? old instanceof Date && old.getTime() === value.getTime() : old === value;
            if (!same) { previous[field] = old; changes[field] = value }
        }
        if (!Object.keys(changes).length) return null;
        return {record, previous, changes}
    }

    /**
     * @summary Plans phases bottom-up, optionally limited to the ancestors of changed records.
     * @param {Map}      [pending] Staged values keyed by record.
     * @param {Object[]} [changed] Changed records, or omitted for the whole tree.
     * @returns {Object[]}
     */
    planParentRollups(pending=new Map(), changed) {
        let me = this;

        if (!me.rollupParents) return [];
        let parents  = [],
            cache    = new Map(),
            affected = changed ? new Set() : null;
        if (affected) {
            for (let record of changed) {
                let node = record;
                while (node && !affected.has(node)) {
                    affected.add(node);
                    node = node.parentId == null || node.parentId === 'root' ? null : me.get(node.parentId)
                }
            }
        }
        // A subtree enters the cache after its children, giving every receipt its dependency order.
        for (let record of affected || me.getChildren()) me.summary({cache, pending, record});
        for (let record of cache.keys()) {
            if (affected && !affected.has(record)) continue;
            let receipt = me.planParentRollup({cache, pending, record});
            if (receipt) parents.push(receipt)
        }
        return parents
    }

    /**
     * @summary Records task keys for target nodes and their collapsed or expanded subtrees before `TreeStore#splice` clears `#childrenMap`.
     * @param {Number|null}     index
     * @param {Number|Object[]} removeCountOrToRemoveArray
     * @protected
     */
    recordRemovedSubtrees(index, removeCountOrToRemoveArray) {
        let me = this;

        let targets = Array.isArray(removeCountOrToRemoveArray)
            ? removeCountOrToRemoveArray
            : (Neo.isNumber(index) && Neo.isNumber(removeCountOrToRemoveArray)
                ? me._items.slice(index, index + removeCountOrToRemoveArray)
                : []);

        if (!targets.length) return;

        let removed = [];
        for (let entry of targets) {
            let node = me.isItem(entry) ? entry : me.get(entry);
            node && me.collectAllDescendants(node, removed)
        }
        for (let node of removed) {
            let key = me.getKey(node);
            if (key != null) me.#pendingRemovedTaskIds.add(key)
        }
    }

    /**
     * @summary Updates phases bottom-up, or just a changed task's ancestors, and returns changed receipts.
     * @param {Object} [changed] A changed task, when the hierarchy itself has not changed.
     * @returns {Object[]}
     */
    rollupParentTasks(changed) {
        let me = this;

        if (!me.rollupParents || me.#rollingUp || me.isUpdatingRows) return [];
        let parents = me.planParentRollups(new Map(), changed ? [changed] : undefined);
        me.#rollingUp = true;
        try {
            if (parents.length) me.updateRows(parents.map(({record, changes}) => ({key: me.getKey(record), values: changes})))
        } finally { me.#rollingUp = false }
        return parents
    }

    /**
     * @summary Reconciles the view after structural writes, including silent and hidden writes.
     * @param {Number|null}     index                        Passed on to the tree store
     * @param {Number|Object[]} [removeCountOrToRemoveArray] Passed on to the tree store
     * @param {Object|Object[]} [toAddArray]                 Passed on to the tree store
     * @param {Boolean}         [silent=false]               True writes without `mutate`; the view is then reconciled silently too
     * @returns {Object} An object containing the addedItems & removedItems arrays
     */
    splice(index, removeCountOrToRemoveArray, toAddArray, silent=false) {
        let me      = this,
            version = me.#bookingMutationVersion,
            prev    = me.#silentSplice,
            result;

        me.ensureRemovedTaskHook();
        if (removeCountOrToRemoveArray && !silent) {
            me.recordRemovedSubtrees(index, removeCountOrToRemoveArray);
            if (toAddArray) {
                for (let entry of Array.isArray(toAddArray) ? toAddArray : [toAddArray]) {
                    let key = me.getKey(entry);
                    if (key != null) me.#pendingRemovedTaskIds.delete(key)
                }
            }
        }

        me.#silentSplice = Boolean(silent);

        try {
            result = super.splice(index, removeCountOrToRemoveArray, toAddArray, silent)
        } finally {
            me.#silentSplice = prev
        }

        if (!me.updating) me.#pendingRemovedTaskIds.clear();
        if (version === me.#bookingMutationVersion) me.onBookingMutation(silent);
        return result
    }

    /**
     * @summary Returns leaf work and the structural envelope for a subtree, regardless of visibility.
     * @param {Object} data
     * @param {Map}    data.cache   Subtree summaries computed so far, by record
     * @param {Map}    data.pending Staged field values by record, which win over a record's own
     * @param {Object} data.record  Task record.
     * @returns {Object} Envelope and weighted completion.
     * @protected
     */
    summary({cache, pending, record}) {
        if (cache.has(record)) return cache.get(record);
        let me       = this,
            children = me.getChildren(me.getKey(record)),
            result;
        if (children.length) {
            result = {start: Infinity, end: -Infinity, weight: 0, completed: 0};
            for (let child of children) {
                let part = me.summary({cache, pending, record: child});
                result.start     = Math.min(result.start, part.start);
                result.end       = Math.max(result.end, part.end);
                result.weight    += part.weight;
                result.completed += part.completed
            }
        } else {
            let values     = pending.get(record) || {},
                startValue = Object.hasOwn(values, 'startDate') ? values.startDate : record.startDate,
                endValue   = Object.hasOwn(values, 'endDate') ? values.endDate : record.endDate,
                progress   = Object.hasOwn(values, 'percentDone') ? values.percentDone : record.percentDone,
                start      = startValue == null ? NaN : new Date(startValue).getTime(),
                end        = endValue == null ? NaN : new Date(endValue).getTime(),
                valid      = Number.isFinite(start) && Number.isFinite(end) && end >= start,
                weight     = valid ? end - start : 0,
                percent    = Number.isFinite(progress) ? progress : 0;
            result = {start: valid ? start : Infinity, end: valid ? end : -Infinity, weight, completed: weight * percent}
        }
        cache.set(record, result);
        return result
    }

    /**
     * @summary Attaches derivation only while the opt-in policy is enabled.
     */
    syncRollupListeners() {
        let me = this;

        if (me.#rollupListeners) me.un(me.#rollupListeners);
        me.#rollupListeners = me.rollupParents ? {
            load        : me.onRollupMutation,
            mutate      : me.onRollupMutation,
            recordChange: me.onRollupRecordChange,
            scope       : me
        } : null;
        if (me.#rollupListeners) me.on(me.#rollupListeners)
    }

    /**
     * @summary Keeps each structurally affected Gantt parent's `isLeaf` synchronized with its children.
     * @description Unlike filesystem folders in {@link Neo.data.TreeStore}, a Gantt task is a summary bar only
     * while it holds subtasks; when its last child leaves, `isLeaf` resets to `true` and notifies observers
     * directly outside silent splices, or queues one `isBatch: true` publication before `rowsChange` during
     * `updateRows` batches.
     * @param {String|Number} parentId The parent node key, or `'root'`.
     * @protected
     */
    updateSiblingStats(parentId) {
        super.updateSiblingStats(parentId);

        if (parentId !== 'root') {
            let me     = this,
                parent = me.getRow(parentId);

            if (parent) {
                let nextLeaf = me.getChildCount(parentId) === 0;

                if (parent.isLeaf !== nextLeaf) {
                    if (parent.isRecord) {
                        let changedFields = [];
                        parent.notifyChange({changedFields, fields: {isLeaf: nextLeaf}, model: me.model, record: parent}, true);
                        if (!me.#silentSplice && changedFields.length > 0) {
                            me.isUpdatingRows
                                ? me.recordBatchDerivedChanges(parent, changedFields)
                                : me.onRecordChange({fields: changedFields, model: me.model, record: parent})
                        }
                    } else {
                        parent.isLeaf = nextLeaf
                    }
                }
            }
        }
    }

    /**
     * @summary Adds derived phase writes to the same prepared batch as edited tasks.
     * @param {Object[]} rows One per row: `{item, key, values}`
     * @returns {Error[]} The errors subscribers threw while the records published
     * @protected
     */
    writeRows(rows) {
        let me        = this,
            scheduled = me.rollupParents && !me.#rollingUp &&
                rows.filter(({values}) => derivedFields.some(field => Object.hasOwn(values, field)));

        if (scheduled?.length) {
            // getChildren hydrates Turbo rows. Bind staged inputs to those same identities before planning.
            for (let row of rows) row.item = me.get(row.key) || row.item;
            let pending  = new Map(rows.map(({item, values}) => [item, values])),
                existing = new Map(rows.map(row => [row.item, row])),
                changed  = scheduled.map(({item}) => item);
            for (let {item, values} of scheduled) {
                if (me.isDerivedParent(item)) {
                    for (let field of derivedFields) delete values[field]
                }
            }
            for (let {record, changes} of me.planParentRollups(pending, changed)) {
                let row = existing.get(record);
                if (row) Object.assign(row.values, changes);
                else rows.push({item: record, key: me.getKey(record), values: changes})
            }
        }
        return super.writeRows(rows)
    }
}

export default Neo.setupClass(TaskStore);
