import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Label         from '../../../src/component/Label.mjs';
import Scheduler     from '../../../src/scheduler/Container.mjs';
import StopModel     from './StopModel.mjs';
import Store         from '../../../src/data/Store.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import VanModel      from './VanModel.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

const
    DEPOT_DAY       = '2026-11-20',
    AXIS_START      = `${DEPOT_DAY}T07:00:00Z`,
    AXIS_END        = `${DEPOT_DAY}T19:00:00Z`,
    MIN_DURATION    = 30,
    DEFAULT_SNAP    = 15,
    SNAP_STEPS      = [5, 15, 30, 60],
    INITIAL_PROMPT  = 'Drag Stop 14 onto Van 3, or pull a stop\'s edge to resize it. A van takes one stop at a time.',
    BAR_CLS_BY_KIND = {
        cold   : 'neo-scheduler-bar-amber',
        freight: 'neo-scheduler-bar-violet',
        parcel : 'neo-scheduler-bar-emerald'
    },
    dayFormatter = new Intl.DateTimeFormat('en-GB', {
        day     : 'numeric',
        month   : 'short',
        timeZone: 'UTC',
        weekday : 'short'
    }),
    timeFormatter = new Intl.DateTimeFormat('en-GB', {
        hour     : '2-digit',
        hourCycle: 'h23',
        minute   : '2-digit',
        timeZone : 'UTC'
    });

const VANS = [
    {id: 'van-1',  name: 'Van 1',  zone: 'Core',      label: 'Van 1 · Core'},
    {id: 'van-2',  name: 'Van 2',  zone: 'Harbor',    label: 'Van 2 · Harbor'},
    {id: 'van-3',  name: 'Van 3',  zone: 'North',     label: 'Van 3 · North'},
    {id: 'van-4',  name: 'Van 4',  zone: 'Westpark',  label: 'Van 4 · West'},
    {id: 'van-5',  name: 'Van 5',  zone: 'Airport',   label: 'Van 5 · Airport'},
    {id: 'van-6',  name: 'Van 6',  zone: 'Eastgate',  label: 'Van 6 · East'},
    {id: 'van-7',  name: 'Van 7',  zone: 'Old Town',  label: 'Van 7 · Old Town'},
    {id: 'van-8',  name: 'Van 8',  zone: 'River',     label: 'Van 8 · River'},
    {id: 'van-9',  name: 'Van 9',  zone: 'Campus',    label: 'Van 9 · Campus'},
    {id: 'van-10', name: 'Van 10', zone: 'South',     label: 'Van 10 · South'}
];

const STOPS = [
    // Van 1 (4 stops)
    [1,  'van-1',  '07:15', '08:15', 'parcel'],
    [2,  'van-1',  '08:45', '10:00', 'cold'],
    [3,  'van-1',  '11:15', '12:30', 'parcel'],
    [4,  'van-1',  '14:00', '15:30', 'freight'],
    // Van 2 (4 stops)
    [5,  'van-2',  '07:30', '09:00', 'freight'],
    [6,  'van-2',  '09:45', '11:00', 'parcel'],
    [7,  'van-2',  '12:30', '13:45', 'cold'],
    [8,  'van-2',  '15:15', '16:45', 'parcel'],
    // Van 3 (3 stops — 07:00–08:30 and 09:45–12:15 open so Stop 14 drops cleanly on mobile or desktop)
    [9,  'van-3',  '08:30', '09:45', 'parcel'],
    [10, 'van-3',  '12:15', '13:30', 'cold'],
    [11, 'van-3',  '15:00', '16:30', 'freight'],
    // Van 4 (4 stops — Stop 14 opens at 07:15–07:45 so it is visible on both 390×844 and 1440×900)
    [14, 'van-4',  '07:15', '07:45', 'parcel'],
    [12, 'van-4',  '08:45', '10:15', 'cold'],
    [15, 'van-4',  '11:30', '13:00', 'freight'],
    [16, 'van-4',  '14:45', '16:00', 'parcel'],
    // Van 5 (4 stops)
    [13, 'van-5',  '07:00', '08:30', 'freight'],
    [17, 'van-5',  '09:15', '10:45', 'parcel'],
    [18, 'van-5',  '12:00', '13:15', 'cold'],
    [19, 'van-5',  '15:30', '17:00', 'freight'],
    // Van 6 (4 stops)
    [20, 'van-6',  '07:45', '09:00', 'parcel'],
    [21, 'van-6',  '10:15', '11:45', 'cold'],
    [22, 'van-6',  '13:15', '14:30', 'parcel'],
    [23, 'van-6',  '16:00', '17:30', 'freight'],
    // Van 7 (3 stops)
    [24, 'van-7',  '08:00', '09:30', 'cold'],
    [25, 'van-7',  '11:00', '12:30', 'parcel'],
    [26, 'van-7',  '14:15', '15:45', 'cold'],
    // Van 8 (4 stops)
    [27, 'van-8',  '07:30', '08:30', 'parcel'],
    [28, 'van-8',  '09:30', '11:00', 'freight'],
    [29, 'van-8',  '12:45', '14:00', 'parcel'],
    [30, 'van-8',  '16:15', '18:00', 'cold'],
    // Van 9 (3 stops)
    [31, 'van-9',  '08:15', '09:45', 'freight'],
    [32, 'van-9',  '11:15', '12:45', 'cold'],
    [33, 'van-9',  '14:30', '16:15', 'parcel'],
    // Van 10 (3 stops)
    [34, 'van-10', '07:45', '09:15', 'parcel'],
    [35, 'van-10', '10:30', '12:00', 'freight'],
    [36, 'van-10', '15:00', '16:30', 'cold']
].map(([num, resourceId, start, end, kind]) => ({
    id       : `stop-${num}`,
    kind,
    resourceId,
    startDate: `${DEPOT_DAY}T${start}:00Z`,
    endDate  : `${DEPOT_DAY}T${end}:00Z`,
    title    : `Stop ${num}`
}));

/**
 * @summary Delivery depot dispatch board demonstrating cross-resource drag, edge resize, configurable snap grids, and minimum duration clamping.
 * @class Neo.examples.scheduler.dragAndResize.Viewport
 * @extends Neo.container.Viewport
 */
class DepotViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.dragAndResize.Viewport'
         * @protected
         */
        className: 'Neo.examples.scheduler.dragAndResize.Viewport',
        /**
         * @member {String[]} cls=['depot-viewport']
         * @reactive
         */
        cls: ['depot-viewport'],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Toolbar,
            cls   : ['depot-toolbar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [
                {module: Label, cls: ['depot-title'], text: 'Depot dispatch'},
                {
                    module: Label,
                    cls   : ['depot-badge'],
                    text  : `${VANS.length} vans · ${STOPS.length} stops · 07:00–19:00 UTC`
                },
                {
                    module: Component,
                    cls   : ['depot-legend'],
                    vdom  : {
                        cn : [
                            {tag: 'span', cls: ['depot-legend-item', 'depot-legend-parcel'],  text: 'Parcel'},
                            {tag: 'span', cls: ['depot-legend-item', 'depot-legend-cold'],    text: 'Cold chain'},
                            {tag: 'span', cls: ['depot-legend-item', 'depot-legend-freight'], text: 'Liftgate'}
                        ]
                    }
                },
                {module: Component, cls: ['depot-spacer'], flex: 1},
                {
                    module   : Button,
                    cls      : ['depot-restore-btn'],
                    disabled : true,
                    handler  : 'up.onRestoreSample',
                    iconCls  : 'fa fa-rotate-left',
                    reference: 'restore-sample',
                    text     : 'Restore sample',
                    ui       : 'secondary'
                },
                {
                    module: Container,
                    cls   : ['depot-snap-group'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center'},
                    items : [
                        {module: Label, cls: ['depot-snap-caption'], text: 'Snap grid'},
                        ...SNAP_STEPS.map((minutes, index) => ({
                            module: Button,
                            cls   : [
                                'depot-snap-btn',
                                ...(index === 0 ? ['depot-snap-first'] : []),
                                ...(index === SNAP_STEPS.length - 1 ? ['depot-snap-last'] : [])
                            ],
                            handler  : 'up.onSelectSnap',
                            pressed  : minutes === DEFAULT_SNAP,
                            reference: `snap-${minutes}`,
                            snapStep : minutes,
                            text     : `${minutes}m`
                        }))
                    ]
                },
                {module: ThemeSwitcher}
            ]
        }, {
            module   : Container,
            cls      : ['depot-status-bar'],
            flex     : 'none',
            layout   : {ntype: 'hbox', align: 'center'},
            reference: 'status-bar',
            items    : [{
                module   : Label,
                cls      : ['depot-status-pill', 'is-idle'],
                reference: 'status-pill',
                text     : 'Ready'
            }, {
                module   : Label,
                cls      : ['depot-status-text'],
                reference: 'status-text',
                text     : INITIAL_PROMPT
            }, {
                module: Component,
                cls   : ['depot-status-spacer'],
                flex  : 1
            }, {
                module   : Label,
                cls      : ['depot-status-meta'],
                reference: 'status-meta',
                text     : `${DEFAULT_SNAP}-min grid · ${MIN_DURATION}-min min`
            }, {
                module   : Component,
                cls      : ['depot-sr-only'],
                reference: 'status-live-region',
                role     : 'status',
                vdom     : {'aria-live': 'polite'}
            }]
        }, {
            module                          : Scheduler,
            barDraggable                    : true,
            editable                        : false,
            keyboardEditable                : true,
            enableResizingAcrossOppositeEdge: false,
            eventValidator                  : 'up.validateStop',
            flex                            : 1,
            majorFormatter                  : tick => `${dayFormatter.format(tick.date)} · 07:00–19:00 UTC`,
            majorTickStep                   : 1,
            majorTickUnit                   : 'day',
            minimumDuration                 : MIN_DURATION,
            reference                       : 'scheduler',
            resizableBars                   : true,
            resourceColumns                 : [
                {dataField: 'label', text: 'Van · Route', width: 136, locked: 'start'}
            ],
            rowHeight: 66,
            store    : {
                module: Store,
                model : VanModel,
                data  : VANS
            },
            eventStore: {
                model: StopModel,
                data : STOPS
            },
            barRenderer: (barDescriptor, {vdom}) => {
                const cls = BAR_CLS_BY_KIND[barDescriptor.bar.kind];

                if (cls) {
                    vdom.cls.push(cls)
                }

                return vdom
            },
            timeAxis: {
                start      : AXIS_START,
                end        : AXIS_END,
                pxPerMinute: 2.2,
                snapMinutes: DEFAULT_SNAP,
                tickStep   : 1,
                tickUnit   : 'hour',
                timeZone   : 'UTC'
            },
            listeners: {
                eventChange : 'up.onStopChange',
                eventRefused: 'up.onStopRefused'
            }
        }]
    }

    /**
     * @summary The status line of the last outcome, restored when a pointer gesture ends and nothing came of it.
     * @member {Object} #lastStatus
     * @private
     */
    #lastStatus = {
        meta   : `${DEFAULT_SNAP}-min grid · ${MIN_DURATION}-min min`,
        pill   : 'Ready',
        pillCls: 'is-idle',
        text   : INITIAL_PROMPT
    }

    /**
     * @summary Writes a committed outcome to the dedicated polite live region without firing during drag previews.
     * @param {String} message
     */
    announce(message) {
        let region = this.getReference('status-live-region');

        if (region) {
            region.text = message
        }
    }

    /**
     * @summary Wires live drag-preview, end, and cancel listeners onto the Scheduler's `eventDragZone` once constructed.
     */
    onConstructed() {
        super.onConstructed();

        let zone = this.getReference('scheduler')?.ensureEventDragZone();

        zone?.on({
            dragCancel: this.onGestureCancel,
            dragEnd   : this.onGestureEnd,
            dragMove  : this.onGestureMove,
            scope     : this
        })
    }

    /**
     * @summary Formats `[startDate, endDate]` and `resourceId` into `"Stop 14 → Van 3, 10:15 to 10:45"`.
     * @param {Neo.data.Model} record
     * @param {Date|String|Number} startDate
     * @param {Date|String|Number} endDate
     * @param {String} resourceId
     * @returns {{durationMinutes: Number, summary: String}}
     */
    formatGestureSummary(record, startDate, endDate, resourceId) {
        let
            start           = startDate instanceof Date ? startDate : new Date(startDate),
            end             = endDate   instanceof Date ? endDate   : new Date(endDate),
            vanName         = this.getReference('scheduler')?.store.get(resourceId)?.name || resourceId,
            durationMinutes = Math.round((end.getTime() - start.getTime()) / 60_000),
            summary         = `${record.title} → ${vanName}, ${timeFormatter.format(start)} to ${timeFormatter.format(end)}`;

        return {durationMinutes, summary}
    }

    /**
     * @summary Restores the last committed status line when `Escape` aborts an in-flight drag or resize.
     */
    onGestureCancel() {
        this.onGestureEnd()
    }

    /**
     * @summary Clears resize preview state and restores the last status unless `eventChange` or `eventRefused` supersedes it.
     */
    onGestureEnd() {
        let {meta, pill, pillCls, text} = this.#lastStatus;
        this.toggleCls('depot-is-resizing', false);
        this.updateStatusDisplay({meta, pill, pillCls, text})
    }

    /**
     * @summary Previews the snapped target van, start/end window, and clamped duration live during pointer movement.
     * @param {Object} data
     */
    onGestureMove(data) {
        let
            zone   = this.getReference('scheduler')?.eventDragZone,
            record = zone?.eventRecord;

        if (!record || !data?.startDate || !data?.endDate) {
            return
        }

        let
            isResize                   = Boolean(zone.resizeEdge),
            snapMinutes                = this.getReference('scheduler').timeAxis.snapMinutes,
            {durationMinutes, summary} = this.formatGestureSummary(record, data.startDate, data.endDate, data.resourceId);

        this.toggleCls('depot-is-resizing', isResize);
        this.updateStatusDisplay({
            meta   : `${durationMinutes} min · ${snapMinutes}-min grid · ${MIN_DURATION}-min min`,
            pill   : isResize ? 'Resizing' : 'Moving',
            pillCls: 'is-preview',
            text   : summary
        })
    }

    /**
     * @summary Restores all 36 initial stops, resets the 15-minute snap grid, announces the restore, and returns focus to `snap-15`.
     */
    onRestoreSample() {
        let me         = this,
            restoreBtn = me.getReference('restore-sample'),
            scheduler  = me.getReference('scheduler'),
            snap15     = me.getReference(`snap-${DEFAULT_SNAP}`),
            initial    = {
                meta   : `${DEFAULT_SNAP}-min grid · ${MIN_DURATION}-min min`,
                pill   : 'Ready',
                pillCls: 'is-idle',
                text   : INITIAL_PROMPT
            };

        scheduler.eventStore.data        = STOPS.map(stop => ({...stop}));
        scheduler.timeAxis.snapMinutes = DEFAULT_SNAP;

        for (let step of SNAP_STEPS) {
            me.getReference(`snap-${step}`).pressed = step === DEFAULT_SNAP
        }

        me.#lastStatus = initial;
        me.toggleCls('depot-is-resizing', false);
        me.updateStatusDisplay(initial);
        restoreBtn.disabled = true;
        me.announce('Sample schedule restored.');
        snap15?.focus({restoreFrom: restoreBtn?.id})
    }

    /**
     * @summary Switches `timeAxis.snapMinutes` across `5`, `15`, `30`, and `60` minutes and updates toolbar pressed states.
     * @param {Object} data
     */
    onSelectSnap({component}) {
        let
            minutes   = component.snapStep,
            scheduler = this.getReference('scheduler');

        scheduler.timeAxis.snapMinutes = minutes;

        for (const step of SNAP_STEPS) {
            this.getReference(`snap-${step}`).pressed = step === minutes
        }

        let nextMeta = `${minutes}-min grid · ${MIN_DURATION}-min min`;
        this.#lastStatus = {
            ...this.#lastStatus,
            meta: nextMeta
        };

        this.getReference('status-meta').text = nextMeta;

        if (minutes !== DEFAULT_SNAP) {
            this.getReference('restore-sample').disabled = false
        }
    }

    /**
     * @summary Writes the committed move or resize outcome (`"Stop 14 → Van 3, 10:15 to 10:45"`) to the status bar.
     * @param {Object} payload
     */
    onStopChange({action, endDate, record, resourceId, startDate}) {
        let
            snapMinutes                = this.getReference('scheduler').timeAxis.snapMinutes,
            {durationMinutes, summary} = this.formatGestureSummary(record, startDate, endDate, resourceId),
            isResize                   = action === 'resize',
            label                      = isResize ? 'Resized' : 'Moved',
            committed                  = {
                meta   : `${durationMinutes} min · ${snapMinutes}-min grid · ${MIN_DURATION}-min min`,
                pill   : label,
                pillCls: isResize ? 'is-resized' : 'is-moved',
                text   : summary
            };

        this.#lastStatus = committed;
        this.toggleCls('depot-is-resizing', false);
        this.updateStatusDisplay(committed);
        this.getReference('restore-sample').disabled = false;
        this.announce(`${label}: ${summary}`)
    }

    /**
     * @summary Shows in the status bar why a stop stayed where it was. The scheduler announces the reason itself.
     * @param {Object} data
     * @param {String} data.message
     */
    onStopRefused({message}) {
        let me            = this,
            {snapMinutes} = me.getReference('scheduler').timeAxis;

        me.#lastStatus = {
            meta   : `${snapMinutes}-min grid · ${MIN_DURATION}-min min`,
            pill   : 'Refused',
            pillCls: 'is-refused',
            text   : message
        };

        me.toggleCls('depot-is-resizing', false);
        me.updateStatusDisplay(me.#lastStatus)
    }

    /**
     * @summary Updates the status bar pill, summary text, and grid metadata in one pass.
     * @param {{meta: String, pill: String, pillCls: String, text: String}} state
     */
    updateStatusDisplay({meta, pill, pillCls, text}) {
        let pillCmp = this.getReference('status-pill');

        pillCmp.set({
            cls : ['depot-status-pill', pillCls],
            text: pill
        });
        this.getReference('status-text').text = text;
        this.getReference('status-meta').text = meta
    }

    /**
     * @summary The depot's rule: a van takes one stop at a time. The scheduler asks it before every change.
     * @param {Object}         edit
     * @param {Date}           edit.endDate
     * @param {Neo.data.Model} edit.record
     * @param {String}         edit.resourceId
     * @param {Date}           edit.startDate
     * @returns {Boolean|String} True, or why the stop has to stay
     */
    validateStop({endDate, record, resourceId, startDate}) {
        let scheduler = this.getReference('scheduler'),
            taken     = scheduler.getResourceEvents(resourceId, startDate, endDate).find(stop => stop !== record);

        return !taken || `${scheduler.store.get(resourceId).name} is at ${taken.title} ` +
            `from ${timeFormatter.format(taken.startDate)} to ${timeFormatter.format(taken.endDate)}`
    }
}

export default Neo.setupClass(DepotViewport);
