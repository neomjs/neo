import Deadline        from './column/Deadline.mjs';
import DependencyLayer from './DependencyLayer.mjs';
import TimelineColumn  from '../timeline/Column.mjs';

/**
 * @summary Adds Gantt task rendering, deadline markers and the finish link terminal to a timeline bar.
 * @class Neo.gantt.Column
 * @extends Neo.timeline.Column
 */
class Column extends TimelineColumn {
    static config = {
        /**
         * @member {String} className='Neo.gantt.Column'
         * @protected
         */
        className: 'Neo.gantt.Column'
    }

    /**
     * @summary Adds task-kind styling, milestone diamond geometry, a link terminal and the current link-target highlight to a timeline bar.
     * @param {Object} descriptor Task bar geometry and record.
     * @param {Object} context    Renderer context containing the Gantt and row record.
     * @returns {Object} Bar VDOM with the Gantt affordances.
     */
    buildBarVdom(descriptor, context) {
        let record = descriptor.bar,
            grid   = context.gridContainer,
            node   = super.buildBarVdom(descriptor, context, !grid?.store?.isDerivedParent(record)),
            bracket, half, progress, size;

        if (Deadline.isTaskLate(record, {axis: this.timeAxis, endDate: descriptor.endDate, endDateField: this.endDateField})) {
            node.cls.push('neo-gantt-bar-late')
        }
        if (record.isLeaf === false) {
            node.cls.push('neo-gantt-bar-summary');
            // Clip the existing progress fill to the bracket without clipping labels, handles or the link terminal.
            progress = node.cn.findIndex(child => child.cls?.includes('neo-timeline-bar-progress'));
            bracket  = {'aria-hidden': 'true', cls: ['neo-gantt-summary-bracket'], id: node.id + '__bracket'};

            if (progress !== -1) {
                bracket.cn = node.cn.splice(progress, 1)
            }

            node.cn.unshift(bracket)
        }

        if (record.isLeaf !== false && record.milestone) {
            half = grid?.dependencyLayer?.constructor?.milestoneHalfSize?.(grid?.rowHeight)
                ?? grid?.dependencyLayerConfig?.module?.milestoneHalfSize?.(grid?.rowHeight)
                ?? DependencyLayer.milestoneHalfSize(grid?.rowHeight);
            size = half * 2;

            node.cls.push('neo-gantt-bar-milestone');
            node.style = {
                ...node.style,
                '--neo-timeline-bar-left' : `${descriptor.left - half}px`,
                '--neo-timeline-bar-width': `${size}px`,
                height                    : `${size}px`,
                insetInlineStart          : `${descriptor.left - half}px`,
                top                       : `calc(50% - ${half}px)`,
                width                     : `${size}px`
            };
            node.cn = [
                {
                    tag          : 'svg',
                    'aria-hidden': 'true',
                    cls          : ['neo-gantt-milestone-diamond'],
                    id           : `${node.id}__diamond`,
                    viewBox      : `0 0 ${size} ${size}`,
                    cn           : [{
                        tag   : 'polygon',
                        cls   : ['neo-gantt-milestone-shape'],
                        id    : `${node.id}__diamond-shape`,
                        points: `${half},1 ${size - 1},${half} ${half},${size - 1} 1,${half}`
                    }]
                },
                ...node.cn
                    .filter(child => !child.cls?.includes('neo-timeline-bar-handle') && !child.cls?.includes('neo-timeline-bar-progress'))
                    .map(child => child.cls?.includes('neo-timeline-bar-label')
                        ? {...child, cls: [...child.cls, 'neo-gantt-milestone-label']}
                        : child)
            ]
        }

        if (!grid) {
            return node
        }

        if (grid.taskContextMenu !== false) {
            node.cls.push('neo-gantt-task-context-target')
        }

        if (grid.eventDragZone?.taskPreviewRecord === record) {
            node.cls.push('neo-gantt-task-source')
        }

        if (grid.eventDragZone?.linkTarget === record) {
            node.cls.push('neo-gantt-link-target')
        }

        if (grid.canLinkTasks(context.record)) {
            node.cls = [].concat(node.cls || [], 'neo-gantt-linkable');

            if (grid.isKeyboardLinkSource(context.record, node.id)) {
                node.cls.push('neo-gantt-link-armed')
            }

            node['aria-keyshortcuts'] = [node['aria-keyshortcuts'], 'L'].filter(Boolean).join(' ');

            if (grid.barTooltip === false) {
                node.title ||= 'Press L on the predecessor, then L on the successor to link the tasks'
            }

            node.cn.push({
                'aria-hidden': 'true',
                cls          : ['neo-gantt-link-terminal', 'neo-draggable'],
                data         : {linkFrom: String(descriptor.barKey)},
                id           : node.id + '__link-finish',
                ...(grid.barTooltip === false ? {title: grid.labels.linkTerminal} : {})
            })
        }

        return node
    }

    /**
     * @summary Adds a visible task deadline marker to its track when its resolved boundary falls inside the projected date window.
     * @param {Object} data Renderer data for one task row.
     * @returns {Object} Timeline-cell VDOM with an optional deadline marker.
     */
    cellRenderer(data) {
        let axis     = this.timeAxis,
            node     = super.cellRenderer(data),
            resolved = Deadline.resolveDeadline(data.record?.deadlineDate ?? data.record?.get?.('deadlineDate'), axis),
            cls, range, track;

        if (!resolved) {
            return node
        }

        range = this.getProjectedDateRange();

        if (resolved.boundary < range.visibleStart || resolved.boundary > range.visibleEnd) {
            return node
        }

        cls   = ['neo-gantt-deadline-marker'];
        track = node.cn[0];

        if (Deadline.isTaskLate(data.record, {axis, deadlineDate: resolved.date, endDateField: data.gridContainer?.endDateField})) {
            cls.push('neo-gantt-deadline-marker-late')
        }

        track.cn.push({
            'aria-hidden': 'true',
            cls,
            id           : `${track.id}__deadline`,
            style        : {insetInlineStart: `${axis.dateToOffset(resolved.boundary)}px`}
        });

        return node
    }

    /**
     * @summary Draws a task a cascade is moving over its in-flight span ({@link Neo.gantt.Container#drawnSpans}).
     * @param {Neo.data.Model} item    Task record
     * @param {Number}         startMs The record's start
     * @param {Number}         endMs   The record's end
     * @returns {Number[]}
     * @protected
     */
    getDrawnSpan(item, startMs, endMs) {
        let chart = this.parent,
            spans = chart?.drawnSpans;

        return spans?.size && spans.get(String(chart.store.getKey(item))) || super.getDrawnSpan(item, startMs, endMs)
    }

    /**
     * @summary Marks an unscheduled task's empty track as draggable so a drag creates its dates.
     * @param {Object} record Task record
     * @returns {String[]}
     * @protected
     */
    getTrackCls(record) {
        let
            me       = this,
            startVal = record[me.startDateField] ?? record.get?.(me.startDateField),
            endVal   = record[me.endDateField]   ?? record.get?.(me.endDateField);

        return startVal == null || endVal == null
            ? ['neo-timeline-track', 'neo-draggable']
            : super.getTrackCls(record)
    }
}

export default Neo.setupClass(Column);
