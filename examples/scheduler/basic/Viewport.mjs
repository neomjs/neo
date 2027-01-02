import Button        from '../../../src/button/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Label         from '../../../src/component/Label.mjs';
import Provider      from '../../../src/state/Provider.mjs';
import Scheduler     from '../../../src/scheduler/Container.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

const
    rooms = [
        {id: 'r-1', name: 'Recording studio'},
        {id: 'r-2', name: 'Mixing suite'},
        {id: 'r-3', name: 'Rehearsal room'},
        {id: 'r-4', name: 'Listening room'},
        {id: 'r-5', name: 'Vocal booth'},
        {id: 'r-6', name: 'Mastering room'},
        {id: 'r-7', name: 'Live room'}
    ],

    bookings = [
        ['ev-1', 'r-1', 'Quartet recording', '00:00', '04:00'],
        ['ev-2', 'r-1', 'Piano overdubs',    '01:00', '04:00'],
        ['ev-3', 'r-2', 'Score mix',         '05:00', '08:00'],
        ['ev-4', 'r-3', 'String rehearsal',  '02:00', '05:00'],
        ['ev-5', 'r-4', 'Album playback',    '04:00', '07:00'],
        ['ev-6', 'r-1', 'Voice session',     '08:00', '11:00'],
        ['ev-7', 'r-2', 'Orchestral mix',    '10:00', '14:00'],
        ['ev-8', 'r-3', 'Brass rehearsal',   '08:00', '12:00'],
        ['ev-9', 'r-4', 'Reference review',  '11:00', '14:00'],
        ['ev-10','r-5', 'Narration session', '03:00', '07:00'],
        ['ev-11','r-5', 'Vocal tracking',    '09:00', '13:00'],
        ['ev-12','r-6', 'Album mastering',   '05:00', '11:00'],
        ['ev-13','r-7', 'Band recording',    '02:00', '08:00'],
        ['ev-14','r-7', 'Drum session',      '10:00', '15:00'],
        ['ev-15','r-1', 'Jazz session',      '16:00', '20:00'],
        ['ev-16','r-2', 'Film mix',          '18:00', '22:00'],
        ['ev-17','r-4', 'Client review',     '15:00', '18:00'],
        ['ev-18','r-5', 'Podcast edit',      '19:00', '23:00'],
        ['ev-19','r-7', 'Live tracking',     '08:00', '13:00', '2026-11-10'],
        ['ev-20','r-3', 'Ensemble rehearsal','10:00', '15:00', '2026-11-10']
    ].map(([id, resourceId, title, start, end, day='2026-11-09']) => ({
        id, resourceId, title, startDate: day + 'T' + start + ':00Z', endDate: day + 'T' + end + ':00Z'
    })),

    storageKey = 'neo-examples-scheduler-studio-bookings-v1';

/**
 * @summary Displays studio bookings on a shared resource timeline and restores edits on reload.
 * @description The Hour/Day control writes the scheduler's reactive `zoomLevel` config through a two-way
 * provider binding, and each button binds `pressed` to the same provider value, so one click changes scale
 * and button. The creation-time provider value opens the plan on the day scale.
 * @class Neo.examples.scheduler.basic.Viewport
 * @extends Neo.container.Viewport
 */
class StudioViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.basic.Viewport'
         * @protected
         */
        className: 'Neo.examples.scheduler.basic.Viewport',
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Toolbar,
            cls   : ['studio-toolbar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [
                {module: Label, cls: ['studio-title'], text: 'Studio bookings'},
                {module: Label, cls: ['studio-date'],  text: 'Monday, 9 November · UTC'},
                '->',
                {
                    module   : Label,
                    cls      : ['studio-save-status'],
                    reference: 'save-status',
                    text     : 'Move Score mix to another room or time. Reload to see edits saved in this browser.'
                },
                {
                    module   : Button,
                    cls      : ['studio-restore'],
                    reference: 'restore-sample',
                    text     : 'Restore sample',
                    handler  : 'up.onRestoreSample'
                },
                {
                    module: Container,
                    cls   : ['studio-zoom-group'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center'},
                    role  : 'group',
                    vdom  : {'aria-label': 'Time scale', cn: []},
                    items : [
                        {module: Button, bind: {pressed: data => data.scale === 'hour'}, cls: ['studio-zoom', 'studio-zoom-first'], reference: 'zoom-hour', text: 'Hour', handler: 'up.onHour'},
                        {module: Button, bind: {pressed: data => data.scale === 'day'},  cls: ['studio-zoom', 'studio-zoom-last'],  reference: 'zoom-day',  text: 'Day',  handler: 'up.onDay'}
                    ]
                },
                {module: ThemeSwitcher}
            ]
        }, {
            module         : Scheduler,
            bind           : {zoomLevel: {key: 'scale', twoWay: true}},
            reference      : 'scheduler',
            flex           : 1,
            rowHeight      : 64,
            resourceColumns: [{dataField: 'name', text: 'Studio', width: 175, locked: 'start'}],
            store          : {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: rooms},
            eventStore     : {},
            barTooltip     : {},
            barRenderer    : (bar, {vdom}) => {
                let colors = ['violet', 'emerald', 'amber'];
                vdom.cls.push(`neo-scheduler-bar-${colors[(Number(String(bar.resourceId).split('-').pop()) - 1) % colors.length]}`);
                return vdom
            },
            timeAxis       : {
                start: '2026-11-09', end: '2026-11-11', timeZone: 'UTC'
            },
            // The opening scale lives in a custom day preset: the creation-time provider value
            // applies it through zoomLevel, and the Hour button falls back to the built-in hour preset
            zoomLevels     : {
                day: {majorTickStep: 1, majorTickUnit: 'day', pxPerMinute: 0.5, snapMinutes: 30, tickStep: 2, tickUnit: 'hour'}
            },
            listeners: {eventChange: 'up.onBookingChange'}
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * The scale name drives the scheduler's `zoomLevel` config both ways, and each zoom button binds
         * its `pressed` state to it: one click changes scale and button, and a commanded zoom writes back.
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: Provider,
            data  : {scale: 'day'}
        }
    }

    /**
     * Monotonic generation counter invalidating stale async storage loads.
     * @member {Number} #generation=0
     * @private
     */
    #generation = 0
    /**
     * Map of persisted booking overrides keyed by event ID.
     * @member {Map<String, Object>} #saved
     * @default new Map()
     * @private
     */
    #saved = new Map()
    /**
     * Serialized write queue promise chain.
     * @member {Promise} #write=Promise.resolve()
     * @private
     */
    #write = Promise.resolve()

    /**
     * @summary Rebuilds the store from the sample records and previously saved edits.
     */
    async loadBookings() {
        let me         = this,
            generation = me.#generation;

        try {
            let {value} = await Neo.main.addon.LocalStorage.readLocalStorageItem({key: storageKey, windowId: me.windowId});

            if (me.isDestroyed || me.#generation !== generation) return;

            if (value) {
                let rows = JSON.parse(value);

                if (Array.isArray(rows)) {
                    for (let row of rows) {
                        if (row && rooms.some(room => room.id === row.resourceId) &&
                            bookings.some(seed => seed.id === row.id) && Date.parse(row.endDate) >= Date.parse(row.startDate)) {
                            me.#saved.set(row.id, row)
                        }
                    }
                }
            }
        } catch {
            if (!me.isDestroyed && me.#generation === generation) {
                me.getReference('save-status').text = 'Browser storage unavailable'
            }
        }

        if (!me.isDestroyed && me.#generation === generation) {
            me.getReference('scheduler').eventStore.data = bookings.map(seed => ({...seed, ...me.#saved.get(seed.id)}))
        }
    }

    /**
     * @summary Saves committed bookings in edit order so a subsequent reload restores the latest change.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     */
    onBookingChange({record}) {
        let me = this;

        me.#generation += 1;

        let {id, resourceId, title, startDate, endDate, description, percentDone} = record;

        me.#saved.set(id, {id, resourceId, title, startDate, endDate, description, percentDone});

        let value      = JSON.stringify([...me.#saved.values()]),
            {windowId} = me;

        me.queueStorageWrite({
            errorText  : 'Changes could not be saved',
            okText     : 'Saved on this device',
            pendingText: 'Saving…',
            run        : () => Neo.main.addon.LocalStorage.updateLocalStorageItem({key: storageKey, value, windowId})
        })
    }

    /**
     * @summary Loads this browser's edits before exposing bookings for interaction.
     */
    onConstructed() {
        super.onConstructed();
        this.loadBookings()
    }

    /**
     * @summary Shows more of the day's bookings by writing the `zoomLevel` config; the binding keeps the
     * provider value and both buttons' `pressed` states in sync.
     */
    onDay() {
        this.getReference('scheduler').zoomLevel = 'day'
    }

    /**
     * @summary Shows a tighter time scale for individual bookings by writing the `zoomLevel` config.
     */
    onHour() {
        this.getReference('scheduler').zoomLevel = 'hour'
    }

    /**
     * @summary Restores the sample bookings and removes saved browser edits without changing theme or time scale.
     */
    onRestoreSample() {
        let me         = this,
            {windowId} = me;

        me.#generation += 1;
        me.#saved.clear();
        me.getReference('scheduler').eventStore.data = bookings.map(seed => ({...seed}));

        me.queueStorageWrite({
            errorText  : 'Sample restored here, but saved edits could not be cleared from browser storage',
            okText     : 'Sample bookings restored',
            pendingText: 'Restoring sample…',
            run        : () => Neo.main.addon.LocalStorage.destroyLocalStorageItem({key: storageKey, windowId})
        })
    }

    /**
     * @summary Serializes browser storage updates so the latest user action wins on reload and in the status line.
     * @param {Object}   data
     * @param {String}   data.errorText
     * @param {String}   data.okText
     * @param {String}   data.pendingText
     * @param {Function} data.run
     */
    queueStorageWrite({errorText, okText, pendingText, run}) {
        let me = this;

        me.getReference('save-status').text = pendingText;

        let write = me.#write.then(run);

        me.#write = write.catch(() => {});

        let latest = me.#write,
            status = text => {
                if (!me.isDestroyed && me.#write === latest) me.getReference('save-status').text = text
            };

        write.then(() => status(okText), () => status(errorText))
    }
}

export default Neo.setupClass(StudioViewport);
