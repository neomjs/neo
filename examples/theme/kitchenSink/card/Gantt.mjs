import Gantt           from '../../../../src/gantt/Container.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import Card            from './Base.mjs';

const dependencies = [
    {id: 1, fromId: 2, lag: 0, lagUnit: 'hour', toId: 3, type: 'FS'},
    {id: 2, fromId: 3, lag: 0, lagUnit: 'hour', toId: 4, type: 'FS'},
    {id: 3, fromId: 4, lag: 0, lagUnit: 'hour', toId: 6, type: 'FS'},
    {id: 4, fromId: 6, lag: 0, lagUnit: 'hour', toId: 7, type: 'FS'},
    {id: 5, fromId: 7, lag: 0, lagUnit: 'hour', toId: 8, type: 'FS'}
];

const tasks = [
    {id: 1, collapsed: false, endDate: '2026-12-06T17:00:00Z', isLeaf: false, parentId: null, percentDone: 72,  startDate: '2026-11-30T08:00:00Z', title: 'Design System'},
    {id: 2,                   endDate: '2026-12-02T16:00:00Z', isLeaf: true,  parentId: 1,    percentDone: 100, startDate: '2026-11-30T08:00:00Z', title: 'Density roles'},
    {id: 3,                   endDate: '2026-12-04T16:00:00Z', isLeaf: true,  parentId: 1,    percentDone: 75,  startDate: '2026-12-02T18:00:00Z', title: 'Bento showcase'},
    {id: 4,                   endDate: '2026-12-06T17:00:00Z', isLeaf: true,  parentId: 1,    percentDone: 40,  startDate: '2026-12-04T18:00:00Z', title: 'Theme parity'},
    {id: 5, collapsed: false, endDate: '2026-12-11T17:00:00Z', isLeaf: false, parentId: null, percentDone: 20,  startDate: '2026-12-07T08:00:00Z', title: 'Release Track'},
    {id: 6,                   endDate: '2026-12-09T12:00:00Z', isLeaf: true,  parentId: 5,    percentDone: 35,  startDate: '2026-12-07T08:00:00Z', title: 'Visual frames'},
    {id: 7,                   endDate: '2026-12-10T18:00:00Z', isLeaf: true,  parentId: 5,    percentDone: 10,  startDate: '2026-12-09T14:00:00Z', title: 'Release notes'},
    {id: 8,                   endDate: '2026-12-11T17:00:00Z', isLeaf: true,  milestone: true, parentId: 5, percentDone: 0, startDate: '2026-12-11T17:00:00Z', title: 'v14.2 Cut'}
];

/**
 * @summary A multi-phase gantt chart with summary bars, progress, dependencies, a milestone, and the now line.
 * @class Neo.examples.theme.kitchenSink.card.Gantt
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class GanttCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Gantt'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Gantt',
        /**
         * @member {String} category='Scheduling'
         * @reactive
         */
        category: 'Scheduling',
        /**
         * @member {String} docsClass='Neo.gantt.Container'
         * @reactive
         */
        docsClass: 'Neo.gantt.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Gantt'},
            purpose: {text: 'Plans work over time: a task tree, bars with progress, dependencies and a milestone.'},
            body   : {items: [{
                module         : Gantt,
                height         : 360,
                majorTickUnit  : 'week',
                rowHeight      : 36,
                dependencyStore: {module: DependencyStore, data: dependencies},
                store          : {module: TaskStore, data: tasks},
                taskColumns    : [{
                    dataField: 'title',
                    locked   : 'start',
                    text     : 'Task',
                    type     : 'tree',
                    width    : 184
                }, {
                    cellAlign: 'right',
                    dataField: 'percentDone',
                    locked   : 'start',
                    renderer : ({value}) => `${value ?? 0}%`,
                    text     : 'Done',
                    width    : 80
                }],
                timeAxis: {
                    end        : '2026-12-14',
                    now        : '2026-12-03T12:00:00Z',
                    pxPerMinute: 0.048,
                    snapMinutes: 60,
                    start      : '2026-11-30',
                    tickUnit   : 'day',
                    timeZone   : 'UTC'
                }
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=360
         * @reactive
         */
        lazyHeight: 360,
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../gantt/basic/index.html'
         * @reactive
         */
        workbenchUrl: '../../gantt/basic/index.html'
    }
}

export default Neo.setupClass(GanttCard);
