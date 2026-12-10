import Column from '../../grid/column/Base.mjs';

/**
 * @summary A task's work breakdown structure code: its position in the task tree, one number per level (1, 1.2, 1.2.3).
 * @description The code is computed from the tree store's structure, not from the rows on screen. Collapsing a
 * parent, filtering or scrolling keeps every task's code; indenting, outdenting, adding or removing a task renumbers
 * the tasks after it. The column has no field of its own: `dataField` only keys it among the grid's columns.
 * @class Neo.gantt.column.Wbs
 * @extends Neo.grid.column.Base
 * @see Neo.gantt.column.Sequence
 */
class Wbs extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.Wbs'
         * @protected
         */
        className: 'Neo.gantt.column.Wbs',
        /**
         * @member {String} dataField='wbs'
         */
        dataField: 'wbs',
        /**
         * @member {String} type='wbs'
         * @protected
         */
        type: 'wbs'
    }

    /**
     * @param {Object}         data
     * @param {Object}         data.record
     * @param {Neo.data.Store} data.store
     * @returns {String|null}
     */
    cellRenderer({record, store}) {
        return this.getWbsCode(record, store || this.parent?.store)
    }

    /**
     * @summary The task's 1-based position among its siblings at each level, from the top level down, joined by dots.
     * @param {Neo.data.Record|Object}  record The task
     * @param {Neo.data.TreeStore|null} store  The tree store that holds it
     * @returns {String|null} e.g. `1.2.3`, or `null` for a task the store does not hold
     */
    getWbsCode(record, store) {
        let me    = this,
            parts = [],
            node  = record,
            key, parentKey, index;

        if (!node || !store?.getRawChildren) {
            return null
        }

        while (node) {
            key       = store.getKey(node);
            parentKey = store.normalizeParentKey(me.getRecordValue(node, 'parentId'));
            index     = store.getRawChildren(parentKey).findIndex(item => store.getKey(item) === key);

            if (index < 0) {
                return null
            }

            parts.unshift(index + 1);
            node = parentKey === 'root' ? null : store.get(parentKey)
        }

        return parts.join('.')
    }
}

export default Neo.setupClass(Wbs);
