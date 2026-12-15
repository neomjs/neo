import Ledger    from './Ledger.mjs';
import Scheduler from '../../src/scheduler/Container.mjs';

/**
 * @summary Converts a horizontal native Scheduler drag into a proposal without mutating its event store.
 * @class Neo.examples.tidewatch.Schedule
 * @extends Neo.scheduler.Container
 */
class Schedule extends Scheduler {
    static config = {
        /** @member {String} className='Neo.examples.tidewatch.Schedule' */
        className: 'Neo.examples.tidewatch.Schedule',
        /** @member {Boolean} barDraggable Controls whether a pointer gesture can request a move. */
        barDraggable: true,
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-schedule'],
        /** @member {Boolean} editable Disables the built-in editor. */
        editable: false,
        /** @member {Object} eventStore Starts with an empty projection of the ledger. */
        eventStore: {},
        /** @member {Boolean} resizableBars Keeps the example focused on rescheduling only. */
        resizableBars: false,
        /** @member {Object[]} resourceColumns Identifies both crews beside the timeline. */
        resourceColumns: [{dataField: 'name', text: 'Crew', width: 82, locked: 'start'}],
        /** @member {Number} rowHeight Provides room for a readable visit bar. */
        rowHeight: 44,
        /** @member {Object} store Collects the rows consumed by this view. */
        store: {
            model: {fields: [{name: 'id'}, {name: 'name'}]},
            data : [{id: 'tern', name: 'Tern'}, {id: 'heron', name: 'Heron'}]
        },
        /** @member {Object} timeAxis Uses one UTC watch with a five-minute snap. */
        timeAxis: {
            start   : '2026-12-14T07:50:00Z', end: '2026-12-14T09:50:00Z',
            timeZone: 'UTC', tickUnit: 'minute', tickStep: 15, pxPerMinute: 4, snapMinutes: 5
        }
    }

    /**
     * @summary Converts a prospective edit to a pane-local event. The native bar keeps its filed slot.
     * @param {Object|String|Number} eventIdOrRecord Event or options object
     * @param {Object} [changes] Prospective fields; gesture metadata is not needed
     * @returns {Null}
     */
    moveEvent(eventIdOrRecord, changes={}) {
        let me = this;
        ({eventIdOrRecord, changes} = me.normalizeMoveEventArgs(eventIdOrRecord, changes, undefined, arguments.length));
        let
            record = me.resolveEventRecord(eventIdOrRecord),
            date   = new Date(changes?.startDate);
        if (!record || !Number.isFinite(date.getTime())) return null;

        me.fire('proposeMove', {
            id        : record.id,
            start     : date.getUTCHours() * 60 + date.getUTCMinutes(),
            resourceId: changes.resourceId ?? record.resourceId
        });
        return null
    }

    /**
     * @summary Projects filed bookings into the Scheduler after construction and after each watch update.
     */
    onAfterConstructed() {
        super.onAfterConstructed();
        let me = this;
        me.eventStore.data = Ledger.rows();
        me.observeConfig(Ledger, 'snapshot', () => {me.eventStore.data = Ledger.rows()})
    }
}

export default Neo.setupClass(Schedule);
