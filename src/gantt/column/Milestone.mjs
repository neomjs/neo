import Column from '../../grid/column/Base.mjs';

/**
 * @summary A check mark in the row of each task that is a milestone.
 * @description Reads the task's `milestone` field. A milestone's cell holds a check icon whose accessible name is
 * {@link #checkedText}; every other task's cell stays empty.
 * @class Neo.gantt.column.Milestone
 * @extends Neo.grid.column.Base
 */
class Milestone extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.Milestone'
         * @protected
         */
        className: 'Neo.gantt.column.Milestone',
        /**
         * @member {String} cellAlign='center'
         */
        cellAlign: 'center',
        /**
         * The accessible name of a milestone's check mark.
         * @member {String} checkedText='Milestone'
         */
        checkedText: 'Milestone',
        /**
         * @member {String} dataField='milestone'
         */
        dataField: 'milestone',
        /**
         * @member {String[]} iconCls=['fa-solid','fa-check']
         */
        iconCls: ['fa-solid', 'fa-check'],
        /**
         * @member {String} type='milestone'
         * @protected
         */
        type: 'milestone'
    }

    /**
     * @param {Object} data
     * @param {*}      data.value
     * @returns {Object|null}
     */
    cellRenderer({value}) {
        let me = this;

        if (value !== true) {
            return null
        }

        return {tag: 'i', cls: ['neo-gantt-milestone-check', ...me.iconCls], role: 'img', 'aria-label': me.checkedText}
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            checkedText: this.checkedText
        }
    }
}

export default Neo.setupClass(Milestone);
