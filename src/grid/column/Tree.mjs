import ComponentColumn from './Component.mjs';
import TreeComponent   from './component/Tree.mjs';

/**
 * @summary Renders a hierarchical tree cell with expand/collapse controls and optional helper lines.
 *
 * @class Neo.grid.column.Tree
 * @extends Neo.grid.column.Component
 */
class Tree extends ComponentColumn {
    static config = {
        /**
         * @member {String} className='Neo.grid.column.Tree'
         * @protected
         */
        className: 'Neo.grid.column.Tree',
        /**
         * @member {Function|String|String[]|null} cellCls
         */
        cellCls: ({column, gridContainer}) => {
            let cls = ['neo-grid-tree-column-cell'];

            if (column.showHelperLines) {
                cls.push('show-helper-lines')
            }

            // Content-sized rows wrap the label, which ContentSizedRows measures; a fixed-height row keeps the one-line ellipsis
            if (column.wrapText && (gridContainer.contentSizedRows || gridContainer.view?.rowGeometry)) {
                cls.push('neo-wrap-text')
            }

            return cls
        },
        /**
         * @member {Object} defaults
         * @protected
         */
        defaults: {
            module: TreeComponent
        },
        /**
         * @member {Boolean} hideable=false
         */
        hideable: false,
        /**
         * @member {Boolean} showHelperLines_=true
         * @reactive
         */
        showHelperLines_: true,
        /**
         * @member {String} type='tree'
         * @protected
         */
        type: 'tree'
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHelperLines(value, oldValue) {
        if (oldValue !== undefined) {
            this.parent?.repaintCells()
        }
    }

    /**
     * @param {Object} config
     * @param {Neo.data.Record} record
     * @returns {Object}
     */
    applyRecordConfigs(config, record) {
        return {
            collapsed      : record.collapsed,
            depth          : record.depth,
            hasError       : record.hasError,
            isLastChild    : record.siblingIndex === record.siblingCount,
            isLeaf         : record.isLeaf,
            isNodeLoading  : record.isLoading,
            showHelperLines: this.showHelperLines,
            value          : this.getRecordValue(record),
            ...config
        }
    }
}

export default Neo.setupClass(Tree);
