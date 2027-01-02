import CellEditing from '../../grid/plugin/CellEditing.mjs';
import TimeAxis    from '../../timeline/TimeAxis.mjs';

/**
 * @summary Edits a Gantt's cells in place, and writes a start or end date edit the way the task editor does.
 *
 * A direct `record.set` on a task changes that task only, so a cell edit of its start or end goes through
 * {@link Neo.gantt.Container#commitTimelineEdit} instead: it clamps the dates to the axis and cascades the change to
 * the task's successors. A refused edit keeps the cell's editor open with its draft and shows the refusal as the
 * editor's error; Escape restores the old value. Every other field is written directly, once the chart's
 * {@link Neo.scheduler.EventRefusals#eventValidator} allows it.
 *
 * {@link Neo.gantt.Container} loads this plugin when `cellEditing` is on. It keeps the grid's ntype, which the grid
 * looks it up by.
 * @class Neo.gantt.plugin.CellEditing
 * @extends Neo.grid.plugin.CellEditing
 */
class GanttCellEditing extends CellEditing {
    static config = {
        /**
         * @member {String} className='Neo.gantt.plugin.CellEditing'
         * @protected
         */
        className: 'Neo.gantt.plugin.CellEditing'
    }

    /**
     * @summary Writes a start or end date through the Gantt's writer, and other fields directly after the app's rule
     * allowed them.
     * @param {Object}         data
     * @param {String}         data.dataField Field name being edited
     * @param {Neo.data.Model} data.record    Target task record for the edit
     * @param {*}              data.value     The editor's submit value
     * @returns {String|null} why the Gantt refused the edit, or null once it is written
     * @protected
     */
    writeEdit({dataField, record, value}) {
        let {owner} = this,
            edit, ms, refusal, result;

        if (dataField !== owner.startDateField && dataField !== owner.endDateField) {
            edit = owner.describeEdit({
                meta   : {source: 'editor'},
                record,
                span   : [record[owner.startDateField], record[owner.endDateField]],
                updates: {[dataField]: value}
            });

            refusal = owner.refuseEventEdit(edit);

            return refusal ? owner.reportRefusal(edit, refusal).message : super.writeEdit({dataField, record, value})
        }

        result = owner.commitTimelineEdit(record, {[dataField]: value}, {source: 'editor'});

        // No commit for the date the task already has is a finished edit, read the way moveTask reads a draft. Any other
        // uncommitted draft (cleared, unparseable, or a span the chart cannot resolve) stays open with the message.
        if (result === false) {
            ms = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
                ? (owner.timeAxis || TimeAxis).parseDayKey(value.trim()).getTime()
                : value == null ? NaN : new Date(value).getTime();

            // A task with no date of its own has none to match: new Date(null) would be the epoch
            return record[dataField] != null && ms === new Date(record[dataField]).getTime() ? null : 'The edit could not be saved.'
        }

        return result?.status === 'refused' ? result.message || 'The edit could not be saved.' : null
    }
}

export default Neo.setupClass(GanttCellEditing);
