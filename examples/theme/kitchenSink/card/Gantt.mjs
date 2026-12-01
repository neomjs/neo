import Gantt           from '../../../../src/gantt/Container.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import Card            from './Base.mjs';

const dependencies = [
    {id: 1, fromId: 2, lag: 0, lagUnit: 'hour', toId: 3, type: 'FS'},
    {id: 2, fromId: 3, lag: 0, lagUnit: 'hour', toId: 4, type: 'FS'}
];

const tasks = [
    {id: 1, collapsed: false, endDate: '2026-12-11T17:00:00Z', isLeaf: false, parentId: null, percentDone: 45, startDate: '2026-11-30T08:00:00Z', title: 'Theme release'},
    {id: 2, endDate: '2026-12-02T17:00:00Z', isLeaf: true, parentId: 1, percentDone: 100, startDate: '2026-11-30T08:00:00Z', title: 'Kitchen sink'},
    {id: 3, endDate: '2026-12-08T17:00:00Z', isLeaf: true, parentId: 1, percentDone: 40, startDate: '2026-12-03T08:00:00Z', title: 'Product themes'},
    {id: 4, endDate: '2026-12-10T17:00:00Z', isLeaf: true, parentId: 1, percentDone: 0, startDate: '2026-12-09T08:00:00Z', title: 'Frames'},
    {id: 5, endDate: '2026-12-11T17:00:00Z', isLeaf: true, milestone: true, parentId: 1, startDate: '2026-12-11T17:00:00Z', title: 'Cut'}
];

/**
 * @summary A gantt chart with a summary task, progress, dependencies, a milestone and the now line.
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
                height         : 300,
                majorTickUnit  : 'week',
                rowHeight      : 37,
                dependencyStore: {module: DependencyStore, data: dependencies},
                store          : {module: TaskStore, data: tasks},
                taskColumns    : [{dataField: 'title', locked: 'start', text: 'Task', type: 'tree', width: 200}],
                timeAxis       : {
                    end        : '2026-12-14',
                    now        : '2026-12-01T11:30:00Z',
                    pxPerMinute: 0.05,
                    snapMinutes: 60,
                    start      : '2026-11-30',
                    tickUnit   : 'day',
                    timeZone   : 'UTC'
                }
            }]}
        },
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
