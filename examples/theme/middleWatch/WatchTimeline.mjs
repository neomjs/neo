import EventStore     from '../../../src/timeline/store/Events.mjs';
import GridContainer  from '../../../src/grid/Container.mjs';
import TimelineColumn from '../../../src/timeline/Column.mjs';

/**
 * @summary The watch: its four hours as a time axis with one lane per area.
 *
 * It is the same record as the open threads, read along time, so it is a plain grid with a timeline column and
 * nothing here is dragged, resized or moved by a key. A click on a bar, or Enter on a focused one, reports its
 * thread (`barPick`), and `highlight()` marks the selected thread's bar. The time axis opens with its `now` at 03:12
 * and the desk moves it with the ship's clock (`setClock()`); while that clock is held, a frame and a spec see the
 * same watch on every run. A bar carries its thread's state in the event's `cls` (`mw-bar-open`, `mw-bar-carried`,
 * `mw-bar-tied`).
 *
 * @class Neo.examples.theme.middleWatch.WatchTimeline
 * @extends Neo.grid.Container
 */
class WatchTimeline extends GridContainer {
    /**
     * Midnight of the watch, UTC: the ship's clock in this example.
     * @member {Number} midnight=Date.UTC(2026,11,4)
     * @static
     */
    static midnight = Date.UTC(2026, 11, 4)

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.WatchTimeline'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.WatchTimeline',
        /**
         * @member {String[]} cls=['mw-watch']
         */
        cls: ['mw-watch'],
        /**
         * The time axis's `pxPerMinute` ends its four hours at the grid's right edge in the desk's three columns, as
         * the axis has no option that fills its column.
         * @member {Object[]} columns
         */
        columns: [{
            dataField: 'lane',
            text     : '',
            width    : 50
        }, {
            module       : TimelineColumn,
            ntype        : 'timeline-header',
            dataField    : 'timeline',
            eventStore   : EventStore,
            resizableBars: false,
            text         : 'The four hours',

            timeAxis: {
                end        : new Date(WatchTimeline.midnight + 4 * 3600000),
                now        : new Date(WatchTimeline.midnight + 192 * 60000),
                pxPerMinute: 1.325,
                snapMinutes: 1,
                start      : new Date(WatchTimeline.midnight),
                tickStep   : 1,
                tickUnit   : 'hour',
                timeZone   : 'UTC'
            }
        }],
        /**
         * @member {Number} rowHeight=64
         */
        rowHeight: 64,
        /**
         * @member {Boolean} sortable=false
         */
        sortable: false,
        /**
         * @member {Object} store
         */
        store: {
            model: {
                fields: [{
                    name: 'id',
                    type: 'String'
                }, {
                    name: 'lane',
                    type: 'String'
                }]
            }
        },
        /**
         * @member {Object} view
         */
        view: {
            selectionModel: null,
            stripedRows   : false
        }
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click  : me.onBarClick,   delegate: '.neo-timeline-bar', scope: me},
            {keydown: me.onBarKeyDown, delegate: '.neo-timeline-bar', scope: me}
        ])
    }

    /**
     * @summary The instant of a time on the ship's clock. An hour from 20 on belongs to the evening before.
     * @param {String} time `HH:MM`
     * @returns {Date}
     */
    static at(time) {
        let [hours, minutes] = time.split(':').map(Number);

        return new Date(WatchTimeline.midnight + ((hours >= 20 ? hours - 24 : hours) * 60 + minutes) * 60000)
    }

    /**
     * @summary An instant as a time on the ship's clock.
     * @param {Date|Number} instant
     * @returns {String} `HH:MM`
     */
    static format(instant) {
        let date = new Date(instant);

        return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
    }

    /**
     * @summary The id of the thread whose bar a DOM event happened on.
     * @param {Object}   data
     * @param {Object[]} data.path
     * @returns {String|null}
     */
    getBarThreadId({path=[]}) {
        return path.find(node => node.cls?.includes('neo-timeline-bar'))?.data?.eventId ?? null
    }

    /**
     * @summary The store of the bars: one event per thread.
     * @returns {Neo.timeline.store.Events}
     */
    getEventStore() {
        return this.columns.get('timeline').eventStore
    }

    /**
     * @summary Marks one thread's bar as the selected one.
     * @param {String|null} threadId
     */
    highlight(threadId) {
        this.columns.get('timeline').highlightedRecordIds = threadId == null ? [] : [threadId]
    }

    /**
     * @summary Whether the ship's clock has reached a time: a check planned for it is due.
     * @param {String} time  `HH:MM`, or empty when nothing is planned
     * @param {String} clock `HH:MM`
     * @returns {Boolean}
     */
    static isDue(time, clock) {
        return !!time && +WatchTimeline.at(time) <= +WatchTimeline.at(clock)
    }

    /**
     * @summary Moves the time axis's now to a time on the ship's clock. The watch's last minute, 04:00, lies past
     * the axis, so the handed-over watch shows no now line and no hours still to stand.
     * @param {String} time `HH:MM`
     */
    setClock(time) {
        this.columns.get('timeline').timeAxis.now = WatchTimeline.at(time)
    }

    /**
     * @summary Reports the thread whose bar was clicked with a `barPick` event.
     * @param {Object} data
     * @protected
     */
    onBarClick(data) {
        let id = this.getBarThreadId(data);

        id != null && this.fire('barPick', {id})
    }

    /**
     * @summary Enter or Space on a focused bar picks its thread, as a click does.
     * @param {Object} data
     * @param {String} data.key
     * @protected
     */
    onBarKeyDown(data) {
        (data.key === 'Enter' || data.key === ' ') && this.onBarClick(data)
    }
}

export default Neo.setupClass(WatchTimeline);
