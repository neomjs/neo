import DockWorkspace from '../../src/dashboard/dock/Workspace.mjs';
import FiledBoard    from './FiledBoard.mjs';
import SchedulePane  from './SchedulePane.mjs';
import Timeline      from './Timeline.mjs';

/**
 * @summary Hosts one Scheduler, timeline and Board, retaining the actual panes through native tears and returns.
 * @class Neo.examples.tidewatch.Bridge
 * @extends Neo.dashboard.dock.Workspace
 */
class Bridge extends DockWorkspace {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.Bridge' */
        className: 'Neo.examples.tidewatch.Bridge',
        /** @member {Boolean} enableDockTearOutLifecycle Lets wide layouts move live panes between windows. */
        enableDockTearOutLifecycle: true,
        /** @member {Object} panes Declares the three stable pane identities. */
        panes: {
            schedule: {module: SchedulePane, header: {text: 'Crew schedule'}, closable: false},
            routes  : {module: Timeline, header: {text: 'Route timeline'}, closable: false},
            board   : {module: FiledBoard, header: {text: 'Visit board'}, closable: false}
        },
        /** @member {Object} zones Positions the schedule, timeline and board on desktop. */
        zones: {
            center: {
                orientation: 'horizontal', sizes: [0.72, 0.28],
                children   : [
                    {orientation: 'vertical', sizes: [0.52, 0.48], children: [{items: ['schedule']}, {items: ['routes']}]},
                    {items: ['board']}
                ]
            }
        }
    }

    /**
     * @summary Keeps native tear-out options and publishes this workspace as a return target.
     * @returns {Object}
     */
    getDockProjectionOptions() {
        return {...super.getDockProjectionOptions(), crossWindowSortGroup: this.id}
    }
}

export default Neo.setupClass(Bridge);
