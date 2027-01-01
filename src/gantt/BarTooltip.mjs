import Base           from '../core/Base.mjs';
import StringUtil     from '../util/String.mjs';
import TimeAxisHeader from '../timeline/TimeAxisHeader.mjs';

/**
 * @summary Formats task details for the timeline's delegated tooltip.
 * @class Neo.gantt.BarTooltip
 * @extends Neo.core.Base
 */
class BarTooltip extends Base {
    /**
     * @member {Object} defaultLabels
     */
    static defaultLabels = {
        tooltipDuration: 'Duration',
        tooltipEnd     : 'End',
        tooltipProgress: 'Progress',
        tooltipStart   : 'Start'
    }

    static config = {
        /**
         * @member {String} className='Neo.gantt.BarTooltip'
         * @protected
         */
        className: 'Neo.gantt.BarTooltip'
    }

    /**
     * @summary Formats the chart's default task details in the time axis's wall clock.
     * @param {Neo.gantt.TaskModel} task
     * @returns {String}
     * @protected
     */
    renderBarTooltip(task) {
        let me       = this,
            {labels} = me,
            label    = StringUtil.escapeHtml(String(task[me.titleField] ?? '')),
            start    = task[me.startDateField],
            end      = task[me.endDateField],
            title    = `<strong>${label}</strong>`,
            format   = date => TimeAxisHeader.formatWall(me.locale, {day: 'numeric', month: 'short', year: 'numeric'}, me.timeAxis.wallTime(date));

        if (task.isLeaf !== false && task.milestone) return [title, format(start)].join('<br>');

        let duration = task.duration
            ? `${task.duration} ${task.durationUnit}`
            : new Intl.NumberFormat(me.locale, {style: 'unit', unit: 'hour', maximumFractionDigits: 2}).format((end - start) / 3_600_000);

        return [
            title,
            `${labels.tooltipStart}: ${format(start)}`,
            `${labels.tooltipEnd}: ${format(end)}`,
            `${labels.tooltipDuration}: ${StringUtil.escapeHtml(duration)}`,
            `${labels.tooltipProgress}: ${task[me.percentDoneField] ?? 0}%`
        ].join('<br>')
    }
}

export default Neo.setupClass(BarTooltip);
