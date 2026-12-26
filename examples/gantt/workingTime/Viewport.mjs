import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Container       from '../../../src/container/Base.mjs';
import DependencyStore from './DependencyStore.mjs';
import Gantt           from '../../../src/gantt/Container.mjs';
import Label           from '../../../src/component/Label.mjs';
import StateProvider   from '../../../src/state/Provider.mjs';
import TaskStore       from './TaskStore.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar         from '../../../src/toolbar/Base.mjs';
import Viewport        from '../../../src/container/Viewport.mjs';

const
    AXIS_START     = '2026-11-02',
    AXIS_END       = '2026-11-25',
    TOTAL_DAYS     = 23,
    DESKTOP_DAY_PX = 53,
    COMPACT_DAY_PX = 18,
    HOLIDAY_KEY    = '2026-11-12',
    WEEKDAY_SHORT  = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
    SHORT_DATE_FMT = new Intl.DateTimeFormat('en-GB', {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}),
    MONTH_FMT      = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'}),
    BAR_CLS_MAP    = {
        finish: 'kitchen-bar-finish',
        mep   : 'kitchen-bar-mep',
        prep  : 'kitchen-bar-prep'
    };

/**
 * @summary Locked `Task` (`156px`) and `Days` (`48px`) column descriptors (`204px` total), leaving `1236px` on
 * `1440 × 900` (`23 × 53px = 1219px`) and `186px` on `390 × 844` (`10 × 18px = 180px` so `Mon 2..Wed 11` fits on first paint).
 * @type {Object[]}
 */
const TASK_COLUMNS = [{
    columnMenu: false,
    dataField : 'title',
    locked    : 'start',
    sortable  : false,
    text      : 'Task',
    width     : 156
}, {
    cellAlign : 'right',
    cls       : ['kitchen-days-header'],
    columnMenu: false,
    dataField : 'duration',
    locked    : 'start',
    renderer  : ({value}) => `${Math.max(1, Math.round(Number(value) || 1))}d`,
    sortable  : false,
    text      : 'Days',
    width     : 48
}];

/**
 * @summary Kitchen renovation Gantt chart demonstrating `useWorkingTime` duration evaluation across shaded
 * weekends and one public holiday (`Thu 12 Nov`).
 * @description Starts with `"Count working days only"` enabled (`useWorkingTime: true`), so the 5-day `"Rough plumbing & gas"`
 * task starting Thursday `5 Nov` skips `Sat 7–Sun 8 Nov` and finishes at the end of Wednesday `11 Nov` (`2026-11-12T00:00:00Z`),
 * while `"Hood & exterior duct"` (`3d`) crosses the `Thu 12 Nov` holiday and `"Drywall & plaster"` (`2d`) skips both
 * `Thu 12 Nov` and `Sat 14–Sun 15 Nov`. Flipping `gantt.useWorkingTime` delegates rescheduling and `taskChange` publication
 * directly to `Neo.gantt.Container`.
 * @class Neo.examples.gantt.workingTime.Viewport
 * @extends Neo.container.Viewport
 */
class KitchenWorkingTimeViewport extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.gantt.workingTime.Viewport'
         * @protected
         */
        className: 'Neo.examples.gantt.workingTime.Viewport',
        /**
         * @member {String[]} cls=['kitchen-viewport']
         */
        cls: ['kitchen-viewport'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Toolbar,
            cls   : ['kitchen-toolbar'],
            flex  : 'none',
            items : [{
                module: Label,
                cls   : ['kitchen-title'],
                text  : 'Kitchen renovation'
            }, {
                module: Component,
                cls   : ['kitchen-legend'],
                vdom  : {
                    cn : [
                        {tag: 'span', cls: ['kitchen-legend-pill', 'is-weekend'], text: 'Weekend · Sat–Sun'},
                        {tag: 'span', cls: ['kitchen-legend-pill', 'is-holiday'], text: 'Holiday · Thu 12 Nov'},
                        {tag: 'span', cls: ['kitchen-legend-dot', 'is-prep'],     text: 'Strip & shell'},
                        {tag: 'span', cls: ['kitchen-legend-dot', 'is-mep'],      text: 'Plumbing & MEP'},
                        {tag: 'span', cls: ['kitchen-legend-dot', 'is-finish'],   text: 'Cabinetry & stone'}
                    ]
                }
            }, {
                module: Component,
                cls   : ['kitchen-spacer'],
                flex  : 1
            }, {
                module   : Button,
                cls      : ['kitchen-working-switch'],
                handler  : 'up.onToggleWorkingDays',
                pressed  : true,
                reference: 'working-switch',
                text     : 'Count working days only'
            }, {
                module   : Button,
                cls      : ['kitchen-reset-btn'],
                disabled : true,
                handler  : 'up.onResetPlan',
                reference: 'reset-btn',
                text     : 'Reset',
                ui       : 'secondary'
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module: Container,
            cls   : ['kitchen-summary-bar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center'},
            items : [{
                module   : Label,
                cls      : ['kitchen-mode-pill', 'is-working'],
                reference: 'mode-pill',
                text     : 'Working calendar active'
            }, {
                module   : Label,
                cls      : ['kitchen-summary-text'],
                reference: 'summary-text',
                role     : 'status',
                text     : 'Rough plumbing & gas (5d): Thu 5 Nov → Wed 11 Nov · Sign-off: Fri 20 Nov',
                vdom     : {'aria-live': 'polite'}
            }]
        }, {
            module        : Gantt,
            animateCascade: true,
            barMarginPct  : 16,
            bind          : {
                dependencyStore: 'stores.dependencies',
                store          : 'stores.tasks'
            },
            cascadeDependencies: true,
            cls                : ['kitchen-gantt'],
            dependencyCreation : false,
            editable           : true,
            flex               : 1,
            listeners          : {taskChange: 'up.onTaskChange'},
            majorTickUnit      : 'week',
            percentDoneField   : 'percentDone',
            reference          : 'gantt',
            rowHeight          : 44,
            showNonWorkingTime : true,
            taskColumns        : TASK_COLUMNS,
            useWorkingTime     : true,
            barRenderer(barDescriptor, {record, vdom}) {
                let
                    task     = barDescriptor?.event || record,
                    days     = Math.max(1, Math.round(Number(task?.duration) || 1)),
                    widthPx  = parseFloat(vdom?.style?.width) || 0,
                    tradeCls = BAR_CLS_MAP[task?.trade] || 'kitchen-bar-prep',
                    baseName = task?.shortLabel || task?.title || '';

                vdom.cls.push(tradeCls);

                if (widthPx > 0 && widthPx < 24) {
                    return ''
                }
                if (widthPx > 0 && widthPx < 46) {
                    return `${days}d`
                }

                if (days > 1) {
                    let label = baseName;
                    if (widthPx > 0 && widthPx < 155 && baseName === 'Rough plumbing & gas') {
                        label = 'Rough plumbing'
                    } else if (widthPx > 0 && widthPx < 115 && baseName === 'Circuits & LEDs') {
                        label = 'Circuits'
                    }
                    return `${label} (${days}d)`
                }

                return baseName
            },
            majorFormatter: tick => `Week of ${MONTH_FMT.format(tick.date)}`,
            minorFormatter: tick => {
                let d = tick.date;

                return tick.size < 44
                    ? String(d.getUTCDate())
                    : `${WEEKDAY_SHORT[d.getUTCDay()]} ${d.getUTCDate()}`
            },
            timeAxis: {
                end            : AXIS_END,
                nonWorkingDates: [HOLIDAY_KEY],
                nonWorkingDays : [0, 6],
                now            : '2026-10-01T00:00:00Z',
                size           : TOTAL_DAYS * DESKTOP_DAY_PX,
                snapMinutes    : 1440,
                start          : AXIS_START,
                tickStep       : 1,
                tickUnit       : 'day',
                timeZone       : 'UTC'
            }
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            stores: {
                dependencies: {module: DependencyStore},
                tasks       : {module: TaskStore}
            }
        }
    }

    #isCompact = null

    /** @member {Map<String, Object>} #seedById Original tasks, kept separate from the editable records */
    #seedById

    /**
     * @summary Returns `true` when a task is not a seed task or any field `buildSeedTasks()` sets differs from its seed
     * (dates compare as instants, so a `Date` and `'2026-11-05T00:00:00Z'` are equal).
     * @param {Neo.data.Model} task Current task record
     * @returns {Boolean} Whether Reset would change this record
     */
    deviatesFromSeed(task) {
        let seed = this.#seedById.get(task.id);

        return !seed || Object.entries(seed).some(([field, value]) =>
            field === 'startDate' || field === 'endDate'
                ? new Date(task[field]).getTime() !== Date.parse(value)
                : task[field] !== value
        )
    }

    /**
     * @summary Shows the last active UTC day, so a task ending at midnight displays the previous day.
     * @param {Date|String|Number} startValue Inclusive start of the task
     * @param {Date|String|Number} endValue   Exclusive end of the task
     * @returns {String} Last active day in UTC
     */
    formatInclusiveFinish(startValue, endValue) {
        let
            startMs = startValue instanceof Date ? startValue.getTime() : new Date(startValue).getTime(),
            endMs   = endValue   instanceof Date ? endValue.getTime()   : new Date(endValue).getTime();

        return SHORT_DATE_FMT.format(new Date(Math.max(startMs, endMs - 1)))
    }

    /**
     * @summary Observes grid width so desktop (`53px/day`) and compact mobile (`18px/day`) keep integer day gridlines.
     */
    onConstructed() {
        super.onConstructed();

        let
            me    = this,
            gantt = me.getReference('gantt');

        if (gantt?.body) {
            me.observeConfig(gantt.body, 'containerWidth', width => me.syncViewportDensity(width));

            if (gantt.body.containerWidth > 0) {
                me.syncViewportDensity(gantt.body.containerWidth)
            }
        }

        me.syncSummaryReadout()
    }

    /**
     * @summary Restores the opening plan: working days on and the 12 seeded kitchen tasks, then hands focus to the working-days switch.
     */
    onResetPlan() {
        let
            me            = this,
            gantt         = me.getReference('gantt'),
            store         = me.getStateProvider().getStore('tasks'),
            workingSwitch = me.getReference('working-switch');

        // Switch back first, so the chart reschedules the edited tasks and the seeds below are not converted again
        workingSwitch.pressed = true;
        gantt.useWorkingTime  = true;

        store.data = store.buildSeedTasks();

        gantt.timelineColumn?.refreshMountedRows();
        gantt.syncDependencyLayer();
        me.syncSummaryReadout();

        workingSwitch.focus({restoreFrom: me.getReference('reset-btn')?.id})
    }

    /**
     * @summary Refreshes the top readout whenever a task edit or working-calendar switch commits.
     */
    onTaskChange() {
        this.syncSummaryReadout()
    }

    /**
     * @summary Switches calendars so the Gantt chart reschedules tasks and their dependents.
     * @param {Object}          data           Toggle event
     * @param {Neo.button.Base} data.component Working days switch
     */
    onToggleWorkingDays({component}) {
        let
            gantt = this.getReference('gantt'),
            next  = !gantt.useWorkingTime;

        component.pressed    = next;
        gantt.useWorkingTime = next;
        this.syncSummaryReadout()
    }

    /**
     * @summary Updates the sub-toolbar pill and task finish readout to reflect current `t3` and `t12` dates, and disables
     * Reset while working days are on and the store holds exactly the seed tasks on their seed dates.
     */
    syncSummaryReadout() {
        let
            me          = this,
            gantt       = me.getReference('gantt'),
            store       = me.getStateProvider()?.getStore('tasks'),
            modePill    = me.getReference('mode-pill'),
            summaryText = me.getReference('summary-text');

        if (!gantt || !store || !modePill || !summaryText) {
            return
        }

        let
            useWorking = Boolean(gantt.useWorkingTime),
            plumbing   = store.get('t3'),
            signOff    = store.get('t12');

        me.#seedById ??= new Map(store.buildSeedTasks().map(task => [task.id, task]));

        // Check the count too because a deleted task won't appear in the loop.
        let isDirty = !useWorking || store.getCount() !== me.#seedById.size;

        store.forEach(task => {
            if (me.deviatesFromSeed(task)) {
                isDirty = true
            }
        });

        let resetBtn = me.getReference('reset-btn');

        if (resetBtn) {
            resetBtn.disabled = !isDirty
        }

        modePill.set({
            cls : ['kitchen-mode-pill', useWorking ? 'is-working' : 'is-calendar'],
            text: useWorking ? 'Working calendar active' : 'Calendar days (weekends counted)'
        });

        if (plumbing && signOff) {
            let
                pDays  = Math.max(1, Math.round(Number(plumbing.duration) || 5)),
                pStart = SHORT_DATE_FMT.format(new Date(plumbing.startDate)),
                pEnd   = me.formatInclusiveFinish(plumbing.startDate, plumbing.endDate),
                sEnd   = me.formatInclusiveFinish(signOff.startDate, signOff.endDate);

            summaryText.text = `Rough plumbing & gas (${pDays}d): ${pStart} → ${pEnd} · Sign-off: ${sEnd}`
        }
    }

    /**
     * @summary Adjusts `timeAxis.size` to integer day widths (`53px` desktop, `18px` compact mobile)
     * so both `1440 × 900` and `390 × 844` display the 5-day Thursday task spanning the shaded weekend on first paint.
     * @param {Number} width Available chart width in pixels
     */
    syncViewportDensity(width) {
        if (!width || width <= 0) {
            return
        }

        let
            me      = this,
            compact = width < 520;

        if (compact === me.#isCompact) {
            return
        }

        me.#isCompact = compact;
        me.toggleCls('kitchen-is-compact', compact);

        let switchBtn = me.getReference('working-switch');
        if (switchBtn) {
            switchBtn.text = compact ? 'Working days' : 'Count working days only'
        }

        let axis = me.getReference('gantt')?.timeAxis;

        if (axis) {
            axis.size = TOTAL_DAYS * (compact ? COMPACT_DAY_PX : DESKTOP_DAY_PX)
        }
    }
}

export default Neo.setupClass(KitchenWorkingTimeViewport);
