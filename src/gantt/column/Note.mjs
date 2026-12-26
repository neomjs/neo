import Column from '../../grid/column/Base.mjs';

/**
 * @summary A task's note: the `description` its {@link Neo.gantt.TaskModel} carries, as plain text.
 * @class Neo.gantt.column.Note
 * @extends Neo.grid.column.Base
 */
class Note extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.Note'
         * @protected
         */
        className: 'Neo.gantt.column.Note',
        /**
         * @member {String} dataField='description'
         */
        dataField: 'description',
        /**
         * @member {String} type='note'
         * @protected
         */
        type: 'note'
    }

    /**
     * @param {Object} data
     * @param {*}      data.value
     * @returns {Object|null} A text node, so markup in a note shows as typed
     */
    cellRenderer({value}) {
        return value == null || value === '' ? null : {text: String(value)}
    }
}

export default Neo.setupClass(Note);
