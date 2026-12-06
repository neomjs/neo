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
     * @param {Neo.gantt.AssignmentStore|null}    assignmentStore
     * @param {Neo.gantt.TaskStore|null}          taskStore
     * @param {Neo.data.Store|null}               resourceStore
     * @param {Neo.data.Model|Object|String|Number} resourceIdOrRecord
     * @param {Neo.data.Model[]}                  [tasks=[]]
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    static resolveResourceAssignments(assignmentStore, taskStore, resourceStore, resourceIdOrRecord, tasks=[]) {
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
     * @param {Neo.gantt.AssignmentStore|null}    assignmentStore
     * @param {Neo.gantt.TaskStore|null}          taskStore
     * @param {Neo.data.Model|Object|String|Number} taskIdOrRecord
     * @param {Neo.data.Model|null}               [record=null]
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    static resolveTaskAssignments(assignmentStore, taskStore, taskIdOrRecord, record=null) {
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
        this.#byResource          = null;
        this.#byTask              = null;
        this.#indexedCount        = -1;
        this.#indexedItems        = null;
        this.#indexedMutations    = -1;
        this.#indexedRecordEpochs = null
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
     * @summary Commits a timeline editor payload containing `assignments` alongside optional task-field updates.
     * @param {Neo.gantt.Container} chart
     * @param {Neo.data.Model}      record
     * @param {Object}              changes
     * @param {Object}              [meta={}]
     * @returns {Object|Boolean}
     */
    commitTaskEdit(chart, record, changes, meta={}) {
        let nextAssigns = changes.assignments,
            taskChanges = {...changes},
            taskFields  = changes.fields && typeof changes.fields === 'object' && !Array.isArray(changes.fields)
                ? {...changes.fields}
                : {};

        delete taskChanges.assignments;
        delete taskChanges.fields;
        delete taskFields.assignments;

        for (let [key, value] of Object.entries(taskChanges)) {
            if (!Object.hasOwn(taskFields, key)) {
                taskFields[key] = value
            }
        }

        let hasTaskEdits = Object.keys(taskChanges).length > 0 || Object.keys(taskFields).length > 0,
            result       = hasTaskEdits ? chart.moveTask(record, {...taskChanges, fields: taskFields}, meta) : null;

        if (meta.source !== 'editor' && result?.status && result.status !== 'committed') {
            chart.fire('scheduleResult', {record, result});
            return false
        }

        if (result?.status === 'refused') {
            return result
        }

        if (!hasTaskEdits && chart.schedule && !chart.usesService(chart.schedule)) {
            return {status: 'refused', message: chart.labels.refusedStoreMismatch}
        }

        let applied = this.setTaskAssignments(chart.store.getKey(record), nextAssigns, record);
        return result ? {...result, assignments: applied} : {assignments: applied}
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
        if (this.hasValidAssignmentIndex()) {
            return
        }

        let count         = this.getCount(),
            items         = this._items,
            mutations     = this.getCountMutations(),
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
            let record = this.getAt(i);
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

        this.#byResource          = byResource;
        this.#byTask              = byTask;
        this.#indexedCount        = count;
        this.#indexedItems        = items;
        this.#indexedMutations    = mutations;
        this.#indexedRecordEpochs = recordEpochs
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
        if (
            !this.#byTask ||
            !this.#byResource ||
            this.#indexedItems !== this._items ||
            this.#indexedCount !== this.getCount() ||
            this.#indexedMutations !== this.getCountMutations()
        ) {
            return false
        }

        for (let [cls, epoch] of this.#indexedRecordEpochs) {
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
        if (key === null || key === undefined) {
            return []
        }

        this.ensureAssignmentIndex();
        let records = (byTask ? this.#byTask : this.#byResource).get(String(key));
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
     * @summary Removes assignment records whose `taskId` no longer exists in `taskStore`.
     * @param {Neo.gantt.TaskStore|Neo.data.Store|null} taskStore
     * @returns {Neo.gantt.AssignmentModel[]}
     */
    pruneMissingTasks(taskStore) {
        if (!taskStore) {
            return []
        }

        let source = this.allItems || this,
            stale  = [];

        for (let i = 0; i < source.getCount(); i++) {
            let assignment = source.getAt(i);
            if (assignment?.taskId != null && !taskStore.get(assignment.taskId)) {
                stale.push(assignment.taskId)
            }
        }

        return stale.length ? this.removeTaskAssignments(stale) : []
    }

    /**
     * @summary Removes every assignment whose `taskId` is in `taskIds` (including rows hidden by an active filter).
     * @param {Array<String|Number>} taskIds Task keys whose assignments should be dropped
     * @returns {Neo.gantt.AssignmentModel[]} Removed assignment records
     */
    removeTaskAssignments(taskIds) {
        if (!Array.isArray(taskIds) || !taskIds.length) {
            return []
        }

        let keys    = new Set(taskIds.filter(id => id != null).map(id => String(id))),
            source  = this.allItems || this,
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
            let visibleSet = new Set(this.items || []),
                visible    = removed.filter(record => visibleSet.has(record)),
                hidden     = removed.filter(record => !visibleSet.has(record));

            visible.length && this.remove(visible);
            hidden.length  && this.allItems?.remove(hidden);
            this.clearAssignmentIndex()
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
     * @param {String|Number}         taskKey
     * @param {Array<String|Number>}  [resourceIds=[]]
     * @param {Neo.data.Model|null}   [record=null]
     * @returns {Neo.gantt.AssignmentModel[]}
     */
    setTaskAssignments(taskKey, resourceIds=[], record=null) {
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

        let existing = this.getTaskAssignments(taskKey),
            keep     = new Set(),
            toAdd    = [];

        targetIds.forEach(resId => {
            let match = existing.find(item => Events.sameResourceId(item.resourceId, resId));
            if (match) {
                keep.add(match)
            } else {
                let nextId;
                do { nextId = Neo.getId('gantt-assignment') } while (this.get(nextId));
                toAdd.push({id: nextId, taskId: taskKey, resourceId: resId, units: 100})
            }
        });

        let toRemove = existing.filter(item => !keep.has(item));

        if (toRemove.length || toAdd.length) {
            this.splice(null, toRemove.length ? toRemove : null, toAdd.length ? toAdd : null)
        }

        if (record) {
            let nextPrimary = targetIds[0] ?? null;
            if (!Events.sameResourceId(record.resourceId, nextPrimary)) {
                record.resourceId = nextPrimary
            }
        }

        return this.getTaskAssignments(taskKey)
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
        let touchesKeys = rows.some(row => row?.values && (Object.hasOwn(row.values, 'taskId') || Object.hasOwn(row.values, 'resourceId')));
        if (touchesKeys) {
            this.clearAssignmentIndex();
            if (this.allItems instanceof AssignmentStore) {
                this.allItems.clearAssignmentIndex()
            }
        }
        try {
            return super.writeRows(rows)
        } finally {
            if (touchesKeys) {
                this.clearAssignmentIndex();
                if (this.allItems instanceof AssignmentStore) {
                    this.allItems.clearAssignmentIndex()
                }
            }
        }
    }
}

export default Neo.setupClass(AssignmentStore);
