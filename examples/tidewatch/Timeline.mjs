import Gantt     from '../../src/gantt/Container.mjs';
import TaskStore from '../../src/gantt/TaskStore.mjs';
import Ledger    from './Ledger.mjs';

/**
 * @summary Shows only filed visits in a Gantt pane that Dock can move to another browser window.
 * @class Neo.examples.tidewatch.Timeline
 * @extends Neo.gantt.Container
 */
class Timeline extends Gantt {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.Timeline' */
        className: 'Neo.examples.tidewatch.Timeline',
        /** @member {Boolean} barDraggable Controls whether a pointer gesture can request a move. */
        barDraggable: false,
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-timeline'],
        /** @member {Boolean} editable Disables the built-in editor. */
        editable: false,
        /** @member {Boolean} resizableBars Keeps the example focused on rescheduling only. */
        resizableBars: false,
        /** @member {Number} rowHeight Provides room for a readable visit bar. */
        rowHeight: 44,
        /** @member {Object} store Collects the rows consumed by this view. */
        store: {module: TaskStore, data: []},
        /** @member {Object[]} taskColumns Labels timeline rows with the visit title. */
        taskColumns: [{type: 'tree', dataField: 'title', text: 'Visit', width: 140, locked: 'start'}],
        /** @member {Object} timeAxis Uses one UTC watch with a five-minute snap. */
        timeAxis: {
            start   : '2026-12-14T07:50:00Z', end: '2026-12-14T09:50:00Z',
            timeZone: 'UTC', tickUnit: 'minute', tickStep: 15, pxPerMinute: 4, snapMinutes: 5
        }
    }

    /**
     * @summary Updates only the Gantt projection on a committed revision.
     */
    onAfterConstructed() {
        super.onAfterConstructed();
        let me = this;
        me.store.data = Ledger.rows();
        me.observeConfig(Ledger, 'snapshot', () => {me.store.data = Ledger.rows()})
    }
}

export default Neo.setupClass(Timeline);
