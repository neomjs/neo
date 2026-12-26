import Column from '../../grid/column/Base.mjs';

/**
 * @summary A task's 1-based position in the whole task tree, counted depth first: a parent, then all of its subtasks.
 * @description Unlike {@link Neo.grid.column.Index}, which numbers the rows on screen, the sequence counts every
 * task the tree store holds, collapsed and filtered ones included. Collapsing a parent keeps every number; adding,
 * removing or moving a task renumbers the tasks after it. A cell counts the tasks before its own, so it costs time
 * in proportion to the task's position. The column has no field of its own: `dataField` only keys it among the
 * grid's columns.
 * @class Neo.gantt.column.Sequence
 * @extends Neo.grid.column.Base
 * @see Neo.gantt.column.Wbs
 */
class Sequence extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.Sequence'
         * @protected
         */
        className: 'Neo.gantt.column.Sequence',
        /**
         * @member {String} dataField='sequence'
         */
        dataField: 'sequence',
        /**
         * @member {String} type='sequence'
         * @protected
         */
        type: 'sequence'
    }

    /**
     * @param {Object}         data
     * @param {Object}         data.record
     * @param {Neo.data.Store} data.store
     * @returns {Number|null}
     */
    cellRenderer({record, store}) {
        return this.getSequence(record, store || this.parent?.store)
    }

    /**
     * @summary Counts a task's descendants, at every depth.
     * @param {Neo.data.TreeStore} store
     * @param {Number|String}      key   The task's key
     * @returns {Number}
     */
    countDescendants(store, key) {
        let count = 0;

        for (const child of store.getRawChildren(key)) {
            count += 1 + this.countDescendants(store, store.getKey(child))
        }

        return count
    }

    /**
     * @summary The task's position in a depth-first walk of the whole tree: at each level up, one for the task or
     * its ancestor, plus every earlier sibling with all of its subtasks.
     * @param {Neo.data.Record|Object}  record The task
     * @param {Neo.data.TreeStore|null} store  The tree store that holds it
     * @returns {Number|null} The 1-based sequence, or `null` for a task the store does not hold
     */
    getSequence(record, store) {
        let me       = this,
            node     = record,
            sequence = 0,
            found, key, parentKey, siblingKey;

        if (!node || !store?.getRawChildren) {
            return null
        }

        while (node) {
            key       = store.getKey(node);
            parentKey = store.normalizeParentKey(me.getRecordValue(node, 'parentId'));
            found     = false;

            for (const sibling of store.getRawChildren(parentKey)) {
                siblingKey = store.getKey(sibling);

                if (siblingKey === key) {
                    found = true;
                    break
                }

                sequence += 1 + me.countDescendants(store, siblingKey)
            }

            if (!found) {
                return null
            }

            sequence += 1;
            node     = parentKey === 'root' ? null : store.get(parentKey)
        }

        return sequence
    }
}

export default Neo.setupClass(Sequence);
