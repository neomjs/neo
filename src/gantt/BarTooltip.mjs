import Base           from '../core/Base.mjs';
import StringUtil     from '../util/String.mjs';
import TimeAxisHeader from '../timeline/TimeAxisHeader.mjs';
import Tooltip        from '../tooltip/Base.mjs';

/**
 * @summary Gives a Gantt container one delegated tooltip over its virtualized task bars.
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
        className: 'Neo.gantt.BarTooltip',
        /**
         * Optional tooltip configs and a content `renderer(task)`. Set to `false` to disable bar tooltips.
         * @member {Object|Boolean} barTooltip_={}
         * @reactive
         */
        barTooltip_: {},
        /**
         * The delegated tooltip owned by the chart.
         * @member {Neo.tooltip.Base|null} barTooltipInstance=null
         * @protected
         */
        barTooltipInstance: null
    }

    /**
     * @summary Reconciles the tooltip and the native-title fallback on mounted rows.
     * @protected
     */
    afterSetBarTooltip() {
        let me = this;

        if (me.isConstructed) {
            me.syncBarTooltip();
            me.timelineColumn?.refreshMountedRows()
        }
    }

    /**
     * @summary Releases the chart's tooltip and its delegated listeners.
     * @protected
     */
    destroyBarTooltip() {
        let me      = this,
            tooltip = me.barTooltipInstance;

        tooltip && !tooltip.isDestroyed && tooltip.destroy(tooltip.mounted);
        me.barTooltipInstance = null
    }

    /**
     * @summary Creates the single delegated tooltip for the chart's current configuration.
     * @protected
     */
    syncBarTooltip() {
        let me = this;

        me.destroyBarTooltip();
        if (me.barTooltip === false) return;

        let {renderer, ...config} = me.barTooltip || {};

        me.barTooltipInstance = Neo.create(Tooltip, {
            anchor     : false,
            appName    : me.appName,
            componentId: me.id,
            delegate   : '.neo-timeline-bar',
            height     : 'auto',
            showDelay  : 300,
            stayOnHover: false,
            windowId   : me.windowId,
            ...config
        });

        me.barTooltipInstance.on({
            scope     : me,
            targetOver: ({data}) => me.onBarTooltipTargetOver(data, renderer)
        })
    }

    /**
     * @summary Resolves the hovered VDOM bar key through the task store.
     * @param {Object} data Delegated event data.
     * @param {Function} [renderer] Custom task renderer.
     * @protected
     */
    onBarTooltipTargetOver(data, renderer) {
        let me   = this,
            node = data.path?.find(item => item.id === data.currentTarget) ?? data.target,
            task = me.resolveTaskRecord(node?.data?.eventId);

        me.barTooltipInstance.html = task
            ? typeof renderer === 'function' ? renderer(task) : me.renderBarTooltip(task)
            : ''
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
