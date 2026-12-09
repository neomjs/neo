import AssignmentModel from './AssignmentModel.mjs';
import Events          from '../timeline/store/Events.mjs';
import RecordFactory   from '../data/RecordFactory.mjs';
import Store           from '../data/Store.mjs';

/**
 * @summary Store of task-to-resource assignments (`Neo.gantt.AssignmentStore`) for `Neo.gantt.Container`.
 * @description Holds {@link Neo.gantt.AssignmentModel} records (`taskId`, `resourceId`, `units`) and maintains
 * a lazily built two-way index so {@link #getTaskAssignments} and {@link #getResourceAssignments} resolve in
 * $O(1)$ across task and resource keys while invalidating automatically on mutations and record field edits.
 * @class Neo.gantt.AssignmentStore
 * @extends Neo.data.Store
 * @see Neo.gantt.AssignmentModel
 * @see Neo.gantt.ResourceStore
 */
class AssignmentStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.gantt.AssignmentStore'
         * @protected
         */
        className: 'Neo.gantt.AssignmentStore',
        /**
         * @member {String} ntype='gantt-assignment-store'
         * @protected
         */
        ntype: 'gantt-assignment-store',
        /**
         * @member {Neo.data.Model} model=AssignmentModel
         * @reactive
         */
        model: AssignmentModel
    }

    /**
     * Assignments grouped by `String(resourceId)`, null without an active index.
     * @member {Map<String, Neo.gantt.AssignmentModel[]>|null} #byResource=null
     * @private
     */
    #byResource = null
    /**
     * Assignments grouped by `String(taskId)`, null without an active index.
     * @member {Map<String, Neo.gantt.AssignmentModel[]>|null} #byTask=null
     * @private
     */
    #byTask = null
    /**
     * The store's count when the index was built, -1 without an index.
     * @member {Number} #indexedCount=-1
     * @private
     */
    #indexedCount = -1
    /**
     * The items array the index was built from, null without an index.
     * @member {Object[]|null} #indexedItems=null
     * @private
     */
    #indexedItems = null
    /**
     * The store's mutation count when the index was built, -1 without an index.
     * @member {Number} #indexedMutations=-1
     * @private
     */
    #indexedMutations = -1
    /**
     * The write epoch of each record class included in the index, null without an index.
     * @member {Map|null} #indexedRecordEpochs=null
     * @private
     */
    #indexedRecordEpochs = null

    /**
     * @summary Resolves all explicit assignments for a resource plus implicit `task.resourceId` fallback entries.
     * @param {Object}                              opts
     * @param {Neo.gantt.AssignmentStore|null}      opts.assignmentStore
     * @param {Neo.data.Store|null}                 opts.resourceStore
     * @param {Neo.data.Model|Object|String|Number} opts.resourceIdOrRecord
     * @param {Neo.data.Model[]}                    [opts.tasks=[]]
     * @param {Neo.gantt.TaskStore|null}            opts.taskStore
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    static resolveResourceAssignments({assignmentStore, resourceIdOrRecord, resourceStore, tasks=[], taskStore}) {
        let resourceKey = resourceIdOrRecord !== null && typeof resourceIdOrRecord === 'object'
            ? (resourceStore?.getKey(resourceIdOrRecord) ?? resourceIdOrRecord.id)
            : resourceIdOrRecord;

        if (resourceKey === null || resourceKey === undefined) {
            return []
        }

        let explicit = assignmentStore?.getResourceAssignments(resourceKey) || [],
            implicit = [];

        if (taskStore && tasks.length) {
            for (let task of tasks) {
                let taskKey = taskStore.getKey(task);
                if (task?.resourceId != null && Events.sameResourceId(task.resourceId, resourceKey) &&
                    !(assignmentStore?.getTaskAssignments(taskKey).length)) {
                    implicit.push({taskId: taskKey, resourceId: task.resourceId, units: 100})
                }
            }
        }

        return [...explicit, ...implicit]
    }

    /**
     * @summary Resolves explicit assignments for a task or an implicit `record.resourceId` fallback entry.
     * @param {Object}                              opts
     * @param {Neo.gantt.AssignmentStore|null}      opts.assignmentStore
     * @param {Neo.data.Model|null}                 [opts.record=null]
     * @param {Neo.data.Model|Object|String|Number} opts.taskIdOrRecord
     * @param {Neo.gantt.TaskStore|null}            opts.taskStore
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    static resolveTaskAssignments({assignmentStore, record=null, taskIdOrRecord, taskStore}) {
        let resolved = record || (taskIdOrRecord !== null && typeof taskIdOrRecord === 'object'
                ? taskStore?.get(taskStore.getKey(taskIdOrRecord))
                : taskStore?.get(taskIdOrRecord)),
            taskKey  = resolved
                ? taskStore.getKey(resolved)
                : (taskIdOrRecord !== null && typeof taskIdOrRecord === 'object'
                    ? (taskStore?.getKey(taskIdOrRecord) ?? taskIdOrRecord.id)
                    : taskIdOrRecord);

        if (taskKey === null || taskKey === undefined) {
            return []
        }

        let explicit = assignmentStore?.getTaskAssignments(taskKey) || [];

        if (explicit.length) {
            return explicit
        }

        if (resolved?.resourceId != null) {
            return [{taskId: taskKey, resourceId: resolved.resourceId, units: 100}]
        }

        return []
    }

    /**
     * @summary Drops cached task and resource assignment buckets.
     * @protected
     */
    clearAssignmentIndex() {
        let me = this;

        me.#byResource          = null;
        me.#byTask              = null;
        me.#indexedCount        = -1;
        me.#indexedItems        = null;
        me.#indexedMutations    = -1;
        me.#indexedRecordEpochs = null
    }

    /**
     * @summary Clears cached buckets alongside a silent collection clear.
     * @param {Boolean} [reset=true] True to also clear `allItems`.
     */
    clearSilent(reset=true) {
        super.clearSilent(reset);
        this.clearAssignmentIndex()
    }

    /**
     * @summary Releases cached assignment buckets before destroying the store.
     */
    destroy() {
        this.clearAssignmentIndex();
        super.destroy()
    }

    /**
     * @summary Rebuilds `taskId` and `resourceId` buckets once when membership, order, or keys changed.
     * @protected
     */
    ensureAssignmentIndex() {
        let me = this;

        if (me.hasValidAssignmentIndex()) {
            return
        }

        let count         = me.getCount(),
            items         = me._items,
            mutations     = me.getCountMutations(),
            byResource    = new Map(),
            byTask        = new Map(),
            recordClasses = new Set(),
            recordEpochs  = new Map(),
            pushBucket    = (map, key, record) => {
                let bucket = map.get(key);
                if (!bucket) {
                    bucket = [];
                    map.set(key, bucket)
                }
                bucket.push(record)
            };

        for (let i = 0; i < count; i++) {
            let record = me.getAt(i);
            if (record) {
                if (RecordFactory.isRecord(record)) {
                    recordClasses.add(record.constructor)
                }
                if (record.taskId != null) {
                    pushBucket(byTask, String(record.taskId), record)
                }
                if (record.resourceId != null) {
                    pushBucket(byResource, String(record.resourceId), record)
                }
            }
        }

        for (let cls of recordClasses) {
            recordEpochs.set(cls, RecordFactory.getWriteEpoch(cls))
        }

        me.#byResource          = byResource;
        me.#byTask              = byTask;
        me.#indexedCount        = count;
        me.#indexedItems        = items;
        me.#indexedMutations    = mutations;
        me.#indexedRecordEpochs = recordEpochs
    }

    /**
     * @summary Returns all assignment records whose `resourceId` matches `resourceId`.
     * @param {String|Number} resourceId The resource's key
     * @returns {Neo.gantt.AssignmentModel[]}
     */
    getResourceAssignments(resourceId) {
        return this.lookupAssignments(resourceId, false)
    }

    /**
     * @summary Returns all assignment records whose `taskId` matches `taskId`.
     * @param {String|Number} taskId The task's key
     * @returns {Neo.gantt.AssignmentModel[]}
     */
    getTaskAssignments(taskId) {
        return this.lookupAssignments(taskId, true)
    }

    /**
     * @summary Checks whether cached assignment buckets match current store membership, order, and record epochs.
     * @returns {Boolean}
     * @protected
     */
    hasValidAssignmentIndex() {
        let me = this;

        if (
            !me.#byTask ||
            !me.#byResource ||
            me.#indexedItems !== me._items ||
            me.#indexedCount !== me.getCount() ||
            me.#indexedMutations !== me.getCountMutations()
        ) {
            return false
        }

        for (let [cls, epoch] of me.#indexedRecordEpochs) {
            if (RecordFactory.getWriteEpoch(cls) !== epoch) {
                return false
            }
        }

        return true
    }

    /**
     * @summary Returns a fresh array of cached assignments for one task or resource key.
     * @param {String|Number} key    The task or resource key
     * @param {Boolean}       byTask True looks up by `taskId`, false by `resourceId`
     * @returns {Neo.gantt.AssignmentModel[]}
     * @protected
     */
    lookupAssignments(key, byTask) {
        let me = this;

        if (key === null || key === undefined) {
            return []
        }

        me.ensureAssignmentIndex();
        let records = (byTask ? me.#byTask : me.#byResource).get(String(key));
        return records ? records.slice() : []
    }

    /**
     * @summary Invalidates assignment bucket order after moving an item in place.
     * @param {Number} fromIndex The item's current index
     * @param {Number} toIndex   The index it moves to
     */
    move(fromIndex, toIndex) {
        super.move(fromIndex, toIndex);
        this.clearAssignmentIndex()
    }

    /**
     * @summary Removes every assignment whose `taskId` is in `taskIds` (including rows hidden by an active filter).
     * @param {Array<String|Number>} taskIds Task keys whose assignments should be dropped
     * @returns {Neo.gantt.AssignmentModel[]} Removed assignment records
     */
    removeTaskAssignments(taskIds) {
        let me = this;

        if (!Array.isArray(taskIds) || !taskIds.length) {
            return []
        }

        let keys    = new Set(taskIds.filter(id => id != null).map(id => String(id))),
            source  = me.allItems || me,
            removed = [];

        if (!keys.size) {
            return []
        }

        for (let i = 0; i < source.getCount(); i++) {
            let record = source.getAt(i);
            if (record?.taskId != null && keys.has(String(record.taskId))) {
                removed.push(record)
            }
        }

        if (removed.length) {
            let visibleSet = new Set(me.items || []),
                visible    = removed.filter(record => visibleSet.has(record)),
                hidden     = removed.filter(record => !visibleSet.has(record));

            visible.length && me.remove(visible);
            hidden.length  && me.allItems?.remove(hidden);
            me.clearAssignmentIndex()
        }

        return removed
    }

    /**
     * @summary Invalidates assignment bucket order after reversing items in place.
     * @returns {Object[]}
     */
    reverse() {
        let items = super.reverse();
        this.clearAssignmentIndex();
        return items
    }

    /**
     * @summary Replaces explicit assignments for `taskKey`, preserving kept records' `units` and optionally syncing
     * `record.resourceId`.
     * @param {String|Number}        taskKey
     * @param {Object}               [opts]
     * @param {Neo.data.Model|null}  [opts.record=null]
     * @param {Array<String|Number>} [opts.resourceIds=[]]
     * @returns {Neo.gantt.AssignmentModel[]}
     */
    setTaskAssignments(taskKey, {record=null, resourceIds=[]}={}) {
        let me = this;

        if (taskKey === null || taskKey === undefined) {
            return []
        }

        let seen      = new Set(),
            targetIds = [];

        (Array.isArray(resourceIds) ? resourceIds : []).forEach(id => {
            if (id != null && !seen.has(String(id))) {
                seen.add(String(id));
                targetIds.push(id)
            }
        });

        // Reconcile against the unfiltered collection so rows hidden by an active filter are preserved/removed instead of duplicated.
        let source   = me.allItems || me,
            existing = [],
            keep     = new Set(),
            toAdd    = [];

        for (let i = 0; i < source.getCount(); i++) {
            let item = source.getAt(i);
            if (item?.taskId != null && String(item.taskId) === String(taskKey)) {
                existing.push(item)
            }
        }

        targetIds.forEach(resId => {
            let match = existing.find(item => Events.sameResourceId(item.resourceId, resId));
            if (match) {
                keep.add(match)
            } else {
                let nextId;
                do { nextId = Neo.getId('gantt-assignment') } while (source.get(nextId));
                toAdd.push({id: nextId, taskId: taskKey, resourceId: resId, units: 100})
            }
        });

        let toRemove = existing.filter(item => !keep.has(item));

        if (toRemove.length || toAdd.length) {
            me.splice(null, toRemove.length ? toRemove : null, toAdd.length ? toAdd : null);
            me.clearAssignmentIndex()
        }

        if (record) {
            let nextPrimary = targetIds[0] ?? null;
            if (!Events.sameResourceId(record.resourceId, nextPrimary)) {
                record.resourceId = nextPrimary
            }
        }

        if (!me.allItems) {
            return me.getTaskAssignments(taskKey)
        }

        let result = [];
        for (let i = 0; i < source.getCount(); i++) {
            let item = source.getAt(i);
            if (item?.taskId != null && String(item.taskId) === String(taskKey)) {
                result.push(item)
            }
        }
        return result
    }

    /**
     * @summary Invalidates assignment bucket order after in-place sorting.
     * @param {Object[]} arr The array being sorted in place
     * @protected
     */
    sortArray(arr) {
        super.sortArray(arr);
        if (arr === this._items) {
            this.clearAssignmentIndex()
        }
    }

    /**
     * @summary Invalidates cached assignment buckets when `updateRows` modifies `taskId` or `resourceId`.
     * @param {Object[]} rows One per row: `{item, key, values}`
     * @returns {Error[]} The errors subscribers threw while the records published
     * @protected
     */
    writeRows(rows) {
        let me = this;

        let touchesKeys = rows.some(row => row?.values && (Object.hasOwn(row.values, 'taskId') || Object.hasOwn(row.values, 'resourceId')));
        if (touchesKeys) {
            me.clearAssignmentIndex();
            if (me.allItems instanceof AssignmentStore) {
                me.allItems.clearAssignmentIndex()
            }
        }
        try {
            return super.writeRows(rows)
        } finally {
            if (touchesKeys) {
                me.clearAssignmentIndex();
                if (me.allItems instanceof AssignmentStore) {
                    me.allItems.clearAssignmentIndex()
                }
            }
        }
    }
}

export default Neo.setupClass(AssignmentStore);
