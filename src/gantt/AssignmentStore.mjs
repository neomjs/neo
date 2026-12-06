import AssignmentModel from './AssignmentModel.mjs';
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
