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
        /** @member {Function} barRenderer Puts a deliberate short label on bars which cannot fit the full visit name. */
        barRenderer: ({title, width}) => width >= 150 ? title : title.startsWith('North') ? 'N' : 'S',
        /** @member {String[]} cls Scopes the example styling and browser assertions. */
        cls: ['tidewatch-schedule'],
        /** @member {Function} majorFormatter Names the watch in one date heading. */
        majorFormatter: () => '14 Dec · UTC',
        /** @member {String} majorTickUnit Groups the time ticks under one day. */
        majorTickUnit: 'day',
        /** @member {Boolean} editable Disables the built-in editor. */
        editable: false,
        /** @member {Object} eventStore Starts with an empty projection of the ledger. */
        eventStore: {},
        /** @member {Boolean} resizableBars Keeps the example focused on rescheduling only. */
        resizableBars: false,
        /** @member {Object[]} resourceColumns Identifies both crews beside the timeline. */
        resourceColumns: [{dataField: 'name', text: 'Crew / visit', width: 130, locked: 'start'}],
        /** @member {Number} rowHeight Provides room for a readable visit bar. */
        rowHeight: 44,
        /** @member {Object} store Collects the rows consumed by this view. */
        store: {
            model: {fields: [{name: 'id'}, {name: 'name'}]},
            data : [{id: 'tern', name: 'Tern · N. Jetty'}, {id: 'heron', name: 'Heron · S. Weir'}]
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
        let me  = this,
            fit = width => {
                let available = width - me.resourceColumns[0].width - 3;
                available > 0 && me.timeAxis.set({size: available, tickStep: available < 300 ? 30 : 15})
            };
        me.observeConfig(me.body, 'containerWidth', fit);
        fit(me.body.containerWidth);
        me.eventStore.data = Ledger.rows();
        me.observeConfig(Ledger, 'snapshot', () => {me.eventStore.data = Ledger.rows()})
    }
}

export default Neo.setupClass(Schedule);
