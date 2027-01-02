import ClassSystemUtil    from '../util/ClassSystem.mjs';
import Component          from '../component/Base.mjs';
import Events             from '../timeline/store/Events.mjs';
import RecordFactory      from '../data/RecordFactory.mjs';
import SchedulerContainer from '../scheduler/Container.mjs';
import Store              from '../data/Store.mjs';
import TimeAxis           from '../timeline/TimeAxis.mjs';
import {isDescriptor}     from '../core/ConfigSymbols.mjs';
import AddColumn          from './AddColumn.mjs';
import AssignedResources  from './column/AssignedResources.mjs';
import AssignmentStore    from './AssignmentStore.mjs';
import BarTooltip         from './BarTooltip.mjs';
import Body               from './Body.mjs';
import Cascade            from './Cascade.mjs';
import CascadeMotion      from './CascadeMotion.mjs';
import Column             from './Column.mjs';
import DependencyLayer    from './DependencyLayer.mjs';
import DependencyStore    from './DependencyStore.mjs';
import EventDragZone      from './EventDragZone.mjs';
import ResourceStore      from './ResourceStore.mjs';
import TaskOperations     from './TaskOperations.mjs';
import TaskStore          from './TaskStore.mjs';
import * as ganttColumn   from './column/_export.mjs';

const GanttColumn = Column, GanttBody = Body,
    msPerMinute   = 60_000, msPerHour = 3_600_000, msPerDay = 86_400_000,
    // What a tree store recalculates for its tasks when it sorts, hides or reveals rows
    treeViewFields = new Set(['childCount', 'collapsed', 'siblingCount', 'siblingIndex']);

/**
 * @summary Task tree and dependency timeline with a single task-edit writer.
 * @description A row is a task from the tree store. Parents use their stored dates by default. A task store
 * with `rollupParents` derives each phase from its children and publishes edits to every chart that shares it.
 * When a date edit triggers a cascade, each reachable successor
 * starts at the latest start required by its incoming links. A shorter predecessor can pull work earlier;
 * a longer one can push work beyond the visible axis. The working calendar, when enabled, determines
 * the elapsed span of the task's working duration. See {@link #moveTask} and {@link #schedule}.
 * @class Neo.gantt.Container
 * @extends Neo.scheduler.Container
 */
class Container extends SchedulerContainer {
    /**
     * The grid's column types and the Gantt's own: `assignedResources`, `deadline`, `enddate`, `milestone`, `note`,
     * `sequence`, `startdate` and `wbs`, so `taskColumns: [{type: 'wbs'}]` resolves without a `module`
     * ({@link Neo.grid.Columns#resolveColumnClass}).
     * @member {Object} columnTypes
     * @protected
     * @static
     */
    static columnTypes = {
        ...SchedulerContainer.columnTypes,
        assignedResources: AssignedResources,
        ...Object.fromEntries(Object.values(ganttColumn).map(col => [col.config.type, col]))
    }

    /**
     * The scheduler's relay descriptors with the dependency layer as a further target: `layer` names the layer
     * config a chart config feeds, at the layer's creation ({@link #getDependencyLayerInputs}) and on every later
     * change ({@link #relayTimelineConfig}).
     * @member {Object} timelineRelays
     * @static
     */
    static timelineRelays = Neo.merge(Neo.clone(SchedulerContainer.timelineRelays, true), {
        appName              : {layer: 'appName'},
        barMarginPct         : {layer: 'barMarginPct'},
        bufferPx             : {layer: 'bufferPx'},
        dependencyCreation   : {layer: 'dependencyCreation'},
        dependencyStore      : {layer: 'dependencyStore'},
        endDateField         : {layer: 'endDateField'},
        labels               : {layer: 'labels'},
        minBarWidthPx        : {layer: 'minBarWidthPx'},
        rowHeight            : {layer: 'rowHeight'},
        selectedDependencyIds: {layer: 'selectedDependencyIds'},
        startDateField       : {layer: 'startDateField'},
        store                : {layer: 'taskStore'},
        timeAxis             : {layer: 'timeAxis'},
        titleField           : {layer: 'titleField'},
        windowId             : {layer: 'windowId'}
    })

    static config = {
        /**
         * @member {String} className='Neo.gantt.Container'
         * @protected
         */
        className: 'Neo.gantt.Container',
        /**
         * @member {String} ntype='gantt'
         * @protected
         */
        ntype: 'gantt',
        /**
         * Moves the bars and links a cascade changed from their previous to their final dates over the chart's
         * `--neo-duration-panel` with `--neo-ease-out`, instead of in one update. A dragged or resized task stays where
         * its preview dropped it while its successors move. Reduced motion collapses that tier to `0ms` and keeps
         * one update, and so does a chart whose tier read has not answered yet. A scroll, a zoom, a store load,
         * filter or sort, and the next move land a running move at once; another store drops it. A service decision
         * that settles later lands in one update.
         * See {@link Neo.gantt.CascadeMotion}.
         * @member {Boolean} animateCascade_=false
         * @reactive
         */
        animateCascade_: false,
        /**
         * Task-to-resource assignment records.
         * @member {Neo.gantt.AssignmentStore|Object|null} assignmentStore_=null
         * @reactive
         */
        assignmentStore_: null,
        /**
         * Padding around bars in each row.
         * @member {Number} barMarginPct=14
         * @reactive
         */
        barMarginPct: 14,
        /**
         * @member {Object|Boolean} barTooltip={}
         * @reactive
         */
        barTooltip: {},
        /**
         * @member {String[]} baseCls=['neo-gantt','neo-grid-container']
         * @protected
         */
        baseCls: ['neo-gantt', 'neo-grid-container'],
        /**
         * @member {Object} body={module:GanttBody}
         * @reactive
         */
        body: {
            module: GanttBody
        },
        /**
         * Dependency arithmetic and downstream cascade collaborator, normalized via
         * {@link Neo.util.ClassSystem#beforeSetInstance}. Pass `{module: CustomCascade}`, a class, or an instance;
         * `null` instantiates the default {@link Neo.gantt.Cascade} class (use {@link #cascadeDependencies} to disable edit cascades).
         * @member {Neo.gantt.Cascade|Object|null} cascade_=null
         * @reactive
         */
        cascade_: null,
        /**
         * Recompute dependent tasks after an edit.
         * @member {Boolean} cascadeDependencies_=true
         * @reactive
         */
        cascadeDependencies_: true,
        /**
         * Enables or filters link gestures.
         * @member {Boolean|Function} dependencyCreation_=false
         * @reactive
         */
        dependencyCreation_: false,
        /**
         * Overrides for the dependency overlay, merged deep: a subclass or an instance changes one key, or the
         * layer class through `module`. Applied once, when {@link #ensureDependencyLayer} creates the layer.
         * Reactive so that an instance config merges too: a plain config merges only between classes.
         * @member {Object|null} dependencyLayerConfig_={[isDescriptor]:true,merge:'deep',value:null}
         * @reactive
         */
        dependencyLayerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Dependency records.
         * @member {Neo.gantt.DependencyStore|Object|null} dependencyStore_=null
         * @reactive
         */
        dependencyStore_: null,
        /**
         * The armed first endpoint of a keyboard link as `{record, barId, row}`, null while none is armed. Write
         * `{record, barId}`: {@link #beforeSetKeyboardLinkSource} adds the task's rendered row.
         * @member {Object|null} keyboardLinkSource_=null
         * @protected
         * @reactive
         */
        keyboardLinkSource_: null,
        /**
         * User-facing texts, merged shallowly so an app can translate or reword single keys.
         * `keyboardLinkStart` replaces `{title}` with the source task's title; the lag texts replace `{lag}` with a
         * link's signed lag, and `dependencyLink`, a link's accessible name, `{from}` and `{to}` with its tasks'
         * titles. The dependency layer receives them when it is created.
         * @member {Object} labels_
         * @reactive
         */
        labels_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                dependencyLink      : 'Link from {from} to {to}',
                editTask            : 'Edit task',
                keyboardLinkStart   : 'Link from {title}. Focus the destination and press L, or press Escape to cancel.',
                lagDay              : '{lag}d',
                lagHour             : '{lag}h',
                lagMinute           : '{lag}m',
                linkTerminal        : 'Drag to another task to link finish to start',
                refusedDerivedPhase : 'This phase takes its dates and progress from its tasks.',
                refusedStoreMismatch: 'The service does not match the current stores.',
                ...AddColumn.defaultLabels,
                ...BarTooltip.defaultLabels,
                ...TaskOperations.defaultLabels
            }
        },
        /**
         * Minimum visible width for a task bar.
         * @member {Number} minBarWidthPx=6
         * @reactive
         */
        minBarWidthPx: 6,
        /**
         * @member {Neo.core.Base[]} mixins
         */
        mixins: [AddColumn, BarTooltip, TaskOperations],
        /**
         * Assignable resource records.
         * @member {Neo.gantt.ResourceStore|Object|null} resourceStore_=null
         * @reactive
         */
        resourceStore_: null,
        /**
         * Optional service borrowed from the application. It writes accepted edits into the same task and
         * dependency stores the chart displays. If supplied, its `store` and `dependencyStore` must be the
         * same instances as the chart's. Each hook is optional:
         *
         * - `handlesTask(key)` selects service-owned tasks; false uses the ordinary cascade.
         * - `moveTask(key, changes)` applies an edit and returns its receipt; `linkTasks(edge)` handles a link and
         *   `unlinkTasks(edge)` its removal.
         *   If a method is absent, the chart handles that operation.
         * - `onCommit(listener)` returns an unsubscribe function and notifies after a committed batch.
         *   `isPublishing` marks the batch's notification phase so subscribed charts defer intermediate redraws.
         * - `onDecisionSettled(id, listener)` returns an unsubscribe function or null and delivers a pending
         *   decision's terminal receipt once. The originating chart publishes a committed edit if its owner,
         *   stores and record still match.
         *
         * A task-edit receipt has status `committed`, `pending`, `refused`, or `unchanged`. A commit can carry
         * `updates`, `previous`, `cascaded` entries (`taskId`, `changes`, `previous`), `cycles`, and
         * `notificationErrors`; a pending receipt carries `pending.id`. A refusal can carry a `message` for
         * the editor. Settled receipts can also identify their `taskId` and `action`.
         * @member {Neo.gantt.Container.GanttScheduleService|null} schedule_=null
         * @reactive
         */
        schedule_: null,
        /**
         * Keys of the selected links. A click on a link selects it, a click elsewhere in the chart or Escape
         * clears the selection, and Delete or Backspace removes the selected links through {@link #unlinkTasks}.
         * Where `dependencyCreation` does not admit a link, it stays selectable but is not removed. Keys are the dependency store's own, type included: `7` and `'7'` name different links.
         * @member {Array<String|Number>} selectedDependencyIds_=[]
         * @protected
         * @reactive
         */
        selectedDependencyIds_: [],
        /**
         * Displays the axis working calendar.
         * @member {Boolean} showNonWorkingTime=true
         * @reactive
         */
        showNonWorkingTime: true,
        /**
         * Locked task tree column descriptors.
         * @member {Object[]} taskColumns_=[{type:'tree',dataField:'title',text:'Task',width:260,locked:'start'}]
         * @reactive
         */
        taskColumns_: [{type: 'tree', dataField: 'title', text: 'Task', width: 260, locked: 'start'}],
        /**
         * Evaluate task durations using the axis calendar.
         * @member {Boolean} useWorkingTime_=false
         * @reactive
         */
        useWorkingTime_: false
    }

    /**
     * The registered schedule analysis, an object providing `invalidateSchedule` and `getHighlights`.
     * @member {Object|null} #analysis=null
     * @private
     */
    #analysis = null
    /**
     * The highlights from before an analysis registered as `{tasks, edges}`, restored on its release.
     * @member {Object|null} #analysisPrevious=null
     * @private
     */
    #analysisPrevious = null
    /**
     * Functions that remove this chart's listeners from the current assignment store.
     * @member {Function[]} #assignmentCleanups=[]
     * @private
     */
    #assignmentCleanups = []
    /**
     * The motion that moves a cascade's bars and links, created on first use.
     * @member {Neo.gantt.CascadeMotion|null} #cascadeMotion=null
     * @private
     */
    #cascadeMotion = null
    /**
     * Functions that end the axis, header and body subscriptions of {@link #bindTimelineSubscriptions}.
     * @member {Function[]} #cleanups=[]
     * @private
     */
    #cleanups = []
    /**
     * Functions that remove this chart's listeners from the current dependency store.
     * @member {Function[]} #dependencyCleanups=[]
     * @private
     */
    #dependencyCleanups = []
    /**
     * The dependency overlay, created by {@link #ensureDependencyLayer}.
     * @member {Neo.gantt.DependencyLayer|null} dependencyLayer=null
     */
    dependencyLayer = null
    /**
     * In-flight spans `[startMs, endMs]`, by task key as a String, of the tasks a cascade is moving. Bars and links
     * draw a listed task over its span instead of its dates. Empty unless {@link #animateCascade} moves a cascade.
     * @member {Map<String, Number[]>} drawnSpans
     */
    drawnSpans = new Map()
    /**
     * The live region that announces the steps of a keyboard link, created once link creation is on.
     * @member {Neo.component.Base|null} #keyboardLinkStatus=null
     * @private
     */
    #keyboardLinkStatus = null
    /**
     * True while the chart itself writes task dates: its store listeners then leave the overlay and a running
     * move to the writer. Only {@link #asTaskWrite} sets it.
     * @member {Boolean} _movingTask=false
     * @protected
     */
    _movingTask = false
    /**
     * The assignment stores this chart created from a config, which it destroys.
     * @member {WeakSet} #ownedAssignments
     * @private
     */
    #ownedAssignments = new WeakSet()
    /**
     * The cascade collaborators this chart created from a config or `null`, which it destroys.
     * @member {WeakSet} #ownedCascades
     * @private
     */
    #ownedCascades = new WeakSet()
    /**
     * The dependency stores this chart created from a config, which it destroys.
     * @member {WeakSet} #ownedDependencies
     * @private
     */
    #ownedDependencies = new WeakSet()
    /**
     * The resource stores this chart created from a config, which it destroys.
     * @member {WeakSet} #ownedResources
     * @private
     */
    #ownedResources = new WeakSet()
    /**
     * The task stores this chart created from a config, which it destroys.
     * @member {WeakSet} #ownedTasks
     * @private
     */
    #ownedTasks = new WeakSet()
    /**
     * Ends the wait for a pending service decision, null while none is pending.
     * @member {Function|null} #pendingCleanup=null
     * @private
     */
    #pendingCleanup = null
    /**
     * True when a task or dependency event during a schedule service's `isPublishing` window can change compiled routes.
     * @member {Boolean} #publishedRoutesDirty=false
     * @private
     */
    #publishedRoutesDirty = false
    /**
     * True when at least one non-tree-view `recordChange` or `rowsChange` fired during the active publication window.
     * @member {Boolean} #publishedSawTaskEvent=false
     * @private
     */
    #publishedSawTaskEvent = false
    /**
     * Functions that remove this chart's listeners from the current resource store.
     * @member {Function[]} #resourceCleanups=[]
     * @private
     */
    #resourceCleanups = []
    /**
     * The link record each selected key named when it was selected: a key that later names another record, in a
     * replaced store or after a replaced record, no longer selects it.
     * @member {Map} #selectedRecords
     * @private
     */
    #selectedRecords = new Map()
    /**
     * Ends the subscription to the service's commits, null without a service that offers `onCommit`.
     * @member {Function|null} #serviceCleanup=null
     * @private
     */
    #serviceCleanup = null
    /**
     * Functions that remove this chart's listeners from the current task store.
     * @member {Function[]} #storeCleanups=[]
     * @private
     */
    #storeCleanups = []

    /**
     * @summary Constructs the chart and binds its overlay to the timeline.
     * @param {Object} config The instance config
     */
    construct(config) {
        super.construct(config);

        let me     = this,
            source = me.keyboardLinkSource;

        me.addDomListeners({click: me.onDependencyClick, scope: me});
        me.ensureDependencyLayer();
        if (me.dependencyCreation) me.ensureKeyboardLinkStatus();
        if (me.dependencyCreation && !me.barDraggable) me.ensureEventDragZone();
        me.bindTimelineSubscriptions();
        me.syncDependencyLayer();
        me.syncAddColumnControl();
        me.syncTaskContextMenu();

        // An endpoint armed by config arms again now that its row and the live region exist
        if (source) {
            me.keyboardLinkSource = null;
            me.keyboardLinkSource = source
        }
    }

    /**
     * @summary Reads the motion tier when the transition is switched on; lands a running move when it is switched off.
     * @param {Boolean} value
     * @protected
     */
    afterSetAnimateCascade(value) {
        value ? this.ensureCascadeMotion().readTokens() : this.#cascadeMotion?.end()
    }

    /**
     * @summary Keeps the overlay associated with the active application.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);
        this.relayTimelineConfig('appName', value, oldValue)
    }

    /**
     * @summary Rebinds assignment listeners, refreshes assigned-resource cells, and releases an owned store.
     * @param {Neo.gantt.AssignmentStore|null} value
     * @param {Neo.gantt.AssignmentStore|null} oldValue
     * @protected
     */
    afterSetAssignmentStore(value, oldValue) {
        let me = this;

        me.observeAssignedStore(value, me.#assignmentCleanups);
        if (oldValue && oldValue !== value && me.#ownedAssignments.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Keeps the drag zone available for link gestures when bar dragging is disabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetBarDraggable(value, oldValue) {
        let me = this;

        super.afterSetBarDraggable(value, oldValue);
        if (!value && me.isConstructed && me.dependencyCreation) me.ensureEventDragZone()
    }

    /**
     * @summary Destroys a replaced cascade collaborator created by this chart, or detaches a borrowed one.
     * @param {Neo.gantt.Cascade}      value
     * @param {Neo.gantt.Cascade|null} oldValue
     * @protected
     */
    afterSetCascade(value, oldValue) {
        if (oldValue && oldValue !== value) {
            if (this.#ownedCascades.has(oldValue)) {
                oldValue.destroy()
            } else if (oldValue.chart === this) {
                oldValue.chart = null
            }
        }
    }

    /**
     * @summary Enables link gestures when creation is available.
     * @param {Boolean|Function} value
     * @param {Boolean|Function} oldValue
     * @protected
     */
    afterSetDependencyCreation(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.keyboardLinkSource = null;
            if (value) me.ensureKeyboardLinkStatus();
            if (value && !me.eventDragZone) me.ensureEventDragZone();
            me.timelineColumn?.refreshMountedRows()
        }
        me.relayTimelineConfig('dependencyCreation', value, oldValue)
    }

    /**
     * @summary Rebinds dependency changes and releases a store owned by this chart.
     * @description Like the task store, a batch of link edits re-projects the overlay once, on its `rowsChange`.
     * @param {Neo.gantt.DependencyStore|null} value
     * @param {Neo.gantt.DependencyStore|null} oldValue
     * @protected
     */
    afterSetDependencyStore(value, oldValue) {
        let me = this;

        me.#analysis?.invalidateSchedule();
        me.#dependencyCleanups.forEach(fn => fn());
        me.#dependencyCleanups = [];
        if (value) {
            let changed = () => {
                    if (me.schedule?.isPublishing && me.#serviceCleanup) me.#publishedRoutesDirty = true;
                    if (me._movingTask || value.isUpdatingRows) return;
                    me.pruneDependencySelection();
                    me.dependencyLayer?.invalidateCompiledRoutes();
                    me.#analysis?.invalidateSchedule();
                    if (!(me.schedule?.isPublishing && me.#serviceCleanup)) me.syncDependencyLayer()
                },
                listeners = {mutate: changed, recordChange: changed, rowsChange: changed, filter: changed, sort: changed};
            value.on(listeners);
            me.#dependencyCleanups.push(() => value.un(listeners))
        }
        me.pruneDependencySelection();
        me.relayTimelineConfig('dependencyStore', value, oldValue);
        if (oldValue && oldValue !== value && me.#ownedDependencies.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Invalidates dependent analysis, then forwards the end field: the relay draws it with the new highlights.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetEndDateField(value, oldValue) {
        if (oldValue !== undefined) this.#analysis?.invalidateSchedule();
        super.afterSetEndDateField(value, oldValue)
    }

    /**
     * @summary Announces the armed endpoint in the live region and redraws the rows of the old and the new one.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetKeyboardLinkSource(value, oldValue) {
        let me = this;

        // A configured endpoint waits for the live region: construct() arms it again once that exists
        if ((!value && !oldValue) || !me.#keyboardLinkStatus) return;

        let title = value && (value.record[me.titleField] || me.store.getKey(value.record));

        me.#keyboardLinkStatus.text = value ? me.labels.keyboardLinkStart.replace('{title}', title) : '';
        if (oldValue && oldValue.row?.record === oldValue.record && oldValue.row !== value?.row) oldValue.row.createVdom(false, false);
        value?.row?.createVdom(false, false)
    }

    /**
     * @summary A chart that mounts with the transition on reads its motion tier from its node, which exists now.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        if (value && this.animateCascade) this.ensureCascadeMotion().readTokens()
    }

    /**
     * @summary Rebinds resource listeners, refreshes assigned-resource cells, and releases an owned store.
     * @param {Neo.gantt.ResourceStore|Neo.data.Store|null} value
     * @param {Neo.gantt.ResourceStore|Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetResourceStore(value, oldValue) {
        let me = this;

        me.observeAssignedStore(value, me.#resourceCleanups);
        if (oldValue && oldValue !== value && me.#ownedResources.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Forwards row size changes to the overlay.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRowHeight(value, oldValue) {
        super.afterSetRowHeight(value, oldValue);
        this.relayTimelineConfig('rowHeight', value, oldValue)
    }

    /**
     * @summary Subscribes to committed service changes and releases an earlier service.
     * @param {Neo.gantt.Container.GanttScheduleService|null} value
     * @protected
     */
    afterSetSchedule(value) {
        let me = this;

        me.#pendingCleanup?.();
        me.#pendingCleanup        = null;
        me.#serviceCleanup?.();
        me.#publishedRoutesDirty  = false;
        me.#publishedSawTaskEvent = false;
        me.#serviceCleanup = value?.onCommit?.(commit => {
            if (me.usesService(value)) {
                let viewportOnly = me.canReuseRoutesForCommit(commit);

                me.#publishedRoutesDirty  = false;
                me.#publishedSawTaskEvent = false;

                if (!viewportOnly) {
                    me.dependencyLayer?.invalidateCompiledRoutes()
                }

                me.#analysis?.invalidateSchedule();
                me.syncDependencyLayer({viewportOnly})
            }
        }) || null
    }

    /**
     * @summary Remembers the records the selected keys name, then forwards the selection to the overlay.
     * @param {Array<String|Number>} value    The keys of the selected links
     * @param {Array<String|Number>} oldValue The keys selected before
     * @protected
     */
    afterSetSelectedDependencyIds(value, oldValue) {
        let me = this;

        me.#selectedRecords = new Map((value || []).map(id => [id, me.dependencyStore?.get(id)]));
        me.relayTimelineConfig('selectedDependencyIds', value, oldValue)
    }

    /**
     * @summary Invalidates dependent analysis, then forwards the start field: the relay draws it with the new highlights.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetStartDateField(value, oldValue) {
        if (oldValue !== undefined) this.#analysis?.invalidateSchedule();
        super.afterSetStartDateField(value, oldValue)
    }

    /**
     * @summary Binds record changes and keeps the overlay aligned.
     * @description An edited record re-projects the overlay: any field can feed a calculated date, a link's name or the
     * `dependencyCreation` predicate. What a sort, a filter or an expansion writes to the tasks (`treeViewFields`) does
     * not, since the store's own event follows and re-projects once for all of them. A store batch (`updateRows()`)
     * re-projects once too, on its `rowsChange`. Its records' `recordChange` events and the filter or sort it reapplies
     * arrive first, while `store.isUpdatingRows` is true, and leave the overlay to that final event.
     * @param {Neo.gantt.TaskStore|null} value
     * @param {Neo.gantt.TaskStore|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        // Another store's records reuse the keys of a running move: drop it before the grid draws them
        if (oldValue) me.#cascadeMotion?.stop();
        super.afterSetStore(value, oldValue);
        me.#analysis?.invalidateSchedule();
        me.#storeCleanups.forEach(fn => fn());
        me.#storeCleanups = [];
        if (value) {
            // A batch's events only note that the schedule went stale; its final rowsChange invalidates and projects once
            let stale      = false,
                publishing = () => Boolean(me.schedule?.isPublishing && me.#serviceCleanup),
                expected   = () => value.model && Neo.ns(`${RecordFactory.recordNamespace}.${value.model.className}.${value.model.id}`),
                markDirty  = () => { if (publishing()) me.#publishedRoutesDirty = true },
                settle     = (invalidate, data) => {
                    if (me._movingTask) return;
                    stale ||= invalidate;
                    if (value.isUpdatingRows) return;
                    if (stale) {
                        stale = false;
                        me.dependencyLayer?.invalidateCompiledRoutes();
                        me.#analysis?.invalidateSchedule(data)
                    }
                    if (!publishing()) me.syncDependencyLayer()
                },
                // A load, filter, sort or mutation lands a running cascade move, unless that move made it
                land         = () => { markDirty(); me._movingTask || me.#cascadeMotion?.end() },
                changed      = data => { land(); settle(true, data) },
                // Whether a changed field places a bar: a recordChange lists `{name}` objects, a rowsChange plain names
                placesBar    = data => {
                    if (!Array.isArray(data?.fields) || !data.fields.length) return true;
                    let names = me.getBarPlacingFields(value);
                    return data.fields.some(field => {
                        let name = field?.name ?? field;
                        return typeof name !== 'string' || !name || names.includes(name)
                    })
                },
                recordChange = data => {
                    if (Array.isArray(data?.fields) && data.fields.length && data.fields.every(field => treeViewFields.has(field?.name))) return;
                    let dirty = placesBar(data);
                    if (publishing()) {
                        let cls = expected();
                        me.#publishedSawTaskEvent = true;
                        if (dirty || !data?.record || !cls || data.record.constructor !== cls) me.#publishedRoutesDirty = true
                    }
                    settle(dirty)
                },
                rowsChange   = data => {
                    let dirty = placesBar(data);
                    if (publishing()) {
                        let cls = expected();
                        me.#publishedSawTaskEvent = true;
                        if (dirty || typeof value.getRow !== 'function' || !Array.isArray(data?.keys) || !data.keys.length || data.keys.some(key => {
                            let row = value.getRow(key);
                            return !row || (RecordFactory.isRecord(row) && (!cls || row.constructor !== cls))
                        })) {
                            me.#publishedRoutesDirty = true
                        }
                    }
                    settle(dirty)
                },
                // A sort moves rows, never dates: it lands a running move, and the links follow without a schedule pass
                mutate       = data => {
                    let removedIds = data?.removedTaskIds || data?.removedItems
                        ?.map(item => item && typeof item === 'object' ? value.getKey(item) : item)
                        .filter(id => id != null && !value.get(id));
                    if (removedIds?.length) this.assignmentStore?.removeTaskAssignments(removedIds);
                    changed(data)
                },
                listeners    = {load: land, mutate, recordChange, rowsChange, filter: changed, sort: data => { land(); settle(false, data) }};
            value.on(listeners);
            me.#storeCleanups.push(() => value.un(listeners))
        }
        if (me.eventDragZone) me.eventDragZone.store = value;
        me.relayTimelineConfig('store', value, oldValue);
        if (oldValue && oldValue !== value && me.#ownedTasks.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Rebuilds columns when task column configuration changes.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetTaskColumns(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.configsApplied && me._columns) me.createColumns(null, me._columns)
    }

    /**
     * @summary Invalidates dependent analysis, relays the replaced axis with the new highlights, and follows the
     * new axis' changes.
     * @param {Neo.timeline.TimeAxis|null} value
     * @param {Neo.timeline.TimeAxis|null} oldValue
     * @protected
     */
    afterSetTimeAxis(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) me.#analysis?.invalidateSchedule();
        super.afterSetTimeAxis(value, oldValue);
        if (me.dependencyLayer) me.bindTimelineSubscriptions()
    }

    /**
     * @summary Reschedules task spans and dependent tasks through the writer when the working-calendar mode flips.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseWorkingTime(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && Boolean(value) !== Boolean(oldValue)) {
            if (me.isConstructed) {
                me.rescheduleWorkingTime(Boolean(value), Boolean(oldValue))
            } else {
                me.#analysis?.invalidateSchedule()
            }
        }
    }

    /**
     * @summary Sends the width the timeline column now shows to the overlay.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetViewportWidth(value, oldValue) {
        super.afterSetViewportWidth(value, oldValue);
        if (oldValue !== undefined) this.syncDependencyLayerGeometry()
    }

    /**
     * @summary Keeps the overlay in the chart's window.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        super.afterSetWindowId(value, oldValue);
        me.relayTimelineConfig('windowId', value, oldValue);
        me.registerTaskContextMenuPreventDefault();
        if (me.taskContextMenuInstance && !me.taskContextMenuInstance.isDestroyed) {
            me.taskContextMenuInstance.windowId = value
        }
    }

    /**
     * @summary Announces a link operation in the chart's polite live region, creating it when needed.
     * @param {String} text The message to announce
     */
    announceLinkStatus(text) {
        let me = this;

        me.ensureKeyboardLinkStatus();

        if (me.#keyboardLinkStatus) {
            me.#keyboardLinkStatus.text = text
        }
    }

    /**
     * @summary Runs `write` as the chart's own task write: meanwhile its store listeners leave the overlay and a
     * running move to the writer. The previous state returns afterwards, also when `write` throws, so a nested
     * write keeps the outer one's. The shape of {@link Neo.data.Store#asContinuation}.
     * @param {Function} write Writes task records, or asks the service to
     * @returns {*} What `write` returns
     * @protected
     */
    asTaskWrite(write) {
        let me       = this,
            previous = me._movingTask;

        me._movingTask = true;

        try {
            return write()
        } finally {
            me._movingTask = previous
        }
    }

    /**
     * @summary Creates and tracks a configured assignment store.
     * @param {Neo.gantt.AssignmentStore|Object|null} value
     * @returns {Neo.gantt.AssignmentStore|null}
     * @protected
     */
    beforeSetAssignmentStore(value) {
        if (!value) return null;
        let store = ClassSystemUtil.beforeSetInstance(value, AssignmentStore);
        if (store !== value) this.#ownedAssignments.add(store);
        return store
    }

    /**
     * @summary Creates or binds the chart's cascade collaborator.
     * @param {Neo.gantt.Cascade|Function|Object|null} value
     * @returns {Neo.gantt.Cascade}
     * @protected
     */
    beforeSetCascade(value) {
        let me       = this,
            instance = ClassSystemUtil.beforeSetInstance(value, Cascade, {chart: me});

        if (instance !== value) {
            me.#ownedCascades.add(instance)
        } else {
            instance.chart = me
        }

        return instance
    }

    /**
     * @summary Creates and tracks a configured dependency store.
     * @param {Neo.gantt.DependencyStore|Object|null} value
     * @returns {Neo.gantt.DependencyStore|null}
     * @protected
     */
    beforeSetDependencyStore(value) {
        if (!value) return null;
        let store = ClassSystemUtil.beforeSetInstance(value, DependencyStore);
        if (store !== value) this.#ownedDependencies.add(store);
        return store
    }

    /**
     * @summary Completes an armed endpoint with the task's rendered row.
     * @param {Object|null} value `{record, barId}`, or null to disarm
     * @returns {Object|null} `{record, barId, row}`, or null
     * @protected
     */
    beforeSetKeyboardLinkSource(value) {
        let record = value?.record;

        return record ? {barId: value.barId ?? null, record, row: this.body?.items.find(item => item.record === record)} : null
    }

    /**
     * @summary Creates and tracks a configured resource store.
     * @param {Neo.gantt.ResourceStore|Neo.data.Store|Object|null} value
     * @returns {Neo.gantt.ResourceStore|Neo.data.Store|null}
     * @protected
     */
    beforeSetResourceStore(value) {
        if (!value) return null;
        let store = ClassSystemUtil.beforeSetInstance(value, ResourceStore);
        if (store !== value) this.#ownedResources.add(store);
        return store
    }

    /**
     * @summary Converts task store configurations to a task store.
     * @param {Neo.gantt.TaskStore|Object|null} value
     * @param {Neo.gantt.TaskStore|null}        oldValue
     * @returns {Neo.gantt.TaskStore|null}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        if (!value) return null;
        let store = ClassSystemUtil.beforeSetInstance(value, TaskStore);
        if (store !== value) this.#ownedTasks.add(store);
        return super.beforeSetStore(store, oldValue)
    }

    /**
     * @summary Subscribes to axis and viewport changes used by the overlay. A scroll lands a running cascade move.
     */
    bindTimelineSubscriptions() {
        let me     = this,
            {body} = me;

        me.#cleanups.forEach(fn => fn());
        me.#cleanups = [];
        if (me.timeAxis) for (let key of ['start', 'end', 'pxPerMinute', 'size', 'tickUnit', 'tickStep', 'nonWorkingDays', 'nonWorkingDates', 'timeZone']) {
            me.#cleanups.push(me.observeConfig(me.timeAxis, key, () => {
                if (['nonWorkingDays', 'nonWorkingDates', 'timeZone'].includes(key)) me.#analysis?.invalidateSchedule();
                me.syncDependencyLayer()
            }))
        }
        if (me.headerToolbar) me.#cleanups.push(me.observeConfig(me.headerToolbar, 'scrollLeft', () => {
            me.#cascadeMotion?.end();
            me.syncDependencyLayerGeometry()
        }))
        if (body) {
            // A column moving before or after the timeline moves the axis: the rebuild's second event carries the
            // geometry, and a live column resize moves it in place
            let syncGeometry = () => me.syncDependencyLayerGeometry(),
                listeners    = {cellPositionsChange: syncGeometry, isScrollingChange: ({value}) => value && me.#cascadeMotion?.end()},
                onPositions  = ({addedItems}) => {if (addedItems?.length) syncGeometry()},
                scrollbar    = me.horizontalScrollbar;
            body.on(listeners);
            body.columnPositions.on('mutate', onPositions);
            // The width the column shows is the body's less both locked regions'. The scrollbar carries those two
            // widths as its margins and outlives the locked bodies, which come and go with their columns
            me.#cleanups.push(
                me.observeConfig(body,      'containerWidth', syncGeometry),
                me.observeConfig(scrollbar, 'endWidth',       syncGeometry),
                me.observeConfig(scrollbar, 'startWidth',     syncGeometry),
                () => body.isDestroyed || (body.un(listeners), body.columnPositions.un('mutate', onPositions)))
        }
    }

    /**
     * @summary Builds the fields an edit changes: the resolved dates, the completion, the title, the further
     * `fields`, and the duration a new span gives.
     * @param {Neo.gantt.Container.GanttTaskEdit} edit      The edit, with its resolved span
     * @param {Number[]}                          edit.span The `[startMs, endMs]` {@link #resolveTaskDates} returned
     * @returns {Object} The changed fields, empty when nothing changes
     * @protected
     */
    buildTaskUpdates({axis, changes, endField, keyProp, pctField, prevSpan, record, span, startField, titleField, useWorking}) {
        let [prevStartMs, prevEndMs] = prevSpan,
            [startMs, endMs]         = span,
            prevPct                  = record[pctField] ?? 0,
            prevTitle                = record[titleField],
            rawFields                = changes.fields && typeof changes.fields === 'object' && !Array.isArray(changes.fields)
                ? changes.fields
                : {},
            updates                  = {},
            forbiddenKeys            = new Set([
                'id', keyProp, 'assignments', 'endDate', 'eventId', 'fields', 'key', 'meta', 'percentDone', 'record',
                'startDate', 'taskId', 'title', startField, endField, pctField, titleField
            ]);

        if (startMs !== prevStartMs) updates[startField] = new Date(startMs);
        if (endMs !== prevEndMs) updates[endField] = new Date(endMs);

        let rawPctInput = changes.percentDone !== undefined
            ? changes.percentDone
            : changes[pctField] !== undefined
                ? changes[pctField]
                : rawFields.percentDone !== undefined
                    ? rawFields.percentDone
                    : rawFields[pctField];

        if (rawPctInput !== undefined && rawPctInput !== null) {
            let clampedPct = Math.min(100, Math.max(0, Number(rawPctInput) || 0));
            if (clampedPct !== prevPct) updates[pctField] = clampedPct
        }

        let rawTitleInput = changes.title !== undefined
            ? changes.title
            : changes[titleField] !== undefined
                ? changes[titleField]
                : rawFields.title !== undefined
                    ? rawFields.title
                    : rawFields[titleField];

        if (rawTitleInput !== undefined && rawTitleInput !== prevTitle) updates[titleField] = rawTitleInput;

        for (let [fieldKey, fieldVal] of Object.entries(rawFields)) {
            if (forbiddenKeys.has(fieldKey) || fieldVal === undefined) {
                continue
            }
            if (fieldKey === 'resourceId' ? !Events.sameResourceId(fieldVal, record.resourceId) : fieldVal !== record[fieldKey]) {
                updates[fieldKey] = fieldVal
            }
        }

        if ((updates[startField] || updates[endField]) && record.duration !== undefined) {
            let unit         = String(record.durationUnit || 'hour').toLowerCase(),
                unitMs       = unit.startsWith('day') ? msPerDay : unit.startsWith('min') ? msPerMinute : msPerHour,
                spanMs       = useWorking ? Math.max(0, axis.diffWorkingMs(startMs, endMs)) : (endMs - startMs),
                nextDuration = Math.round((spanMs / unitMs) * 100) / 100;

            if (nextDuration !== record.duration) updates.duration = nextDuration
        }

        return updates
    }

    /**
     * @summary A derived parent is not an independent time-editable task.
     * @param {Neo.data.Model|null} record
     * @returns {Boolean}
     */
    canKeyboardStep(record) {
        return super.canKeyboardStep(record) && !this.store?.isDerivedParent(record)
    }

    /**
     * @summary Checks whether the configured link affordance accepts the endpoints.
     * @param {Neo.data.Model}      from      The predecessor task
     * @param {Neo.data.Model|null} [to=null] The successor task; null asks whether `from` can start a link
     * @returns {Boolean}
     */
    canLinkTasks(from, to=null) {
        let allowed = this.dependencyCreation;
        return Boolean(allowed && from && from !== to && !this.store?.isDerivedParent(to) &&
            (allowed === true || typeof allowed === 'function' && allowed(from, to)))
    }

    /**
     * @summary Reports whether a schedule-service commit can refresh the dependency layer without recompiling routes.
     * Fails closed unless the commit declares no dependency or structural changes, lists only non-bar task fields
     * backed by a matching store event (or an empty field list), observed no dirtying store or dependency event during
     * publication, has no active cascade spans, uses stock model resolution with plain bar fields, and has a live
     * caching layer using default route geometry.
     * @param {Neo.gantt.Container.GanttScheduleCommit} [commit] Commit descriptor emitted by `schedule.onCommit`
     * @returns {Boolean}
     * @protected
     */
    canReuseRoutesForCommit(commit) {
        let me    = this,
            layer = me.dependencyLayer,
            store = me.store;

        if (!commit || typeof commit !== 'object' ||
            commit.dependenciesChanged !== false || commit.structureChanged !== false ||
            !Array.isArray(commit.changedTaskFields) ||
            me.#publishedRoutesDirty ||
            (commit.changedTaskFields.length > 0 && !me.#publishedSawTaskEvent) ||
            me.drawnSpans.size > 0 ||
            !store?.model || store.modelOf !== Store.prototype.modelOf || !me.hasPlainBarFields(store.model) ||
            !layer || layer.isDestroyed || !layer.hasCompiledRoutes || !layer.canReuseCompiledRoutes() || !layer.usesDefaultRouteGeometry()) {
            return false
        }

        let barFields = me.getBarPlacingFields(store),
            fields    = commit.changedTaskFields;

        for (let i = 0; i < fields.length; i++) {
            let field = fields[i];
            if (typeof field !== 'string' || !field || barFields.includes(field)) return false
        }

        return true
    }

    /**
     * @summary Cancels the active keyboard link gesture.
     */
    cancelKeyboardLink() { this.keyboardLinkSource = null }

    /**
     * @summary Discards a keyboard endpoint whose task is gone or whose row was recycled. An endpoint armed before its
     * row rendered, as a configured one is, binds to that row once it exists.
     */
    checkKeyboardLinkSource() {
        let me     = this,
            source = me.keyboardLinkSource;

        if (!source) return;

        if (!me.resolveTaskRecord(source.record)) {
            me.keyboardLinkSource = null
        } else if (!source.row) {
            if (me.body?.items.some(item => item.record === source.record)) {
                me.keyboardLinkSource = {barId: source.barId, record: source.record}
            }
        } else if (source.row.record !== source.record ||
            me.timelineColumn?.getBarNodeId(source.row.vdom, me.store.getKey(source.record)) !== source.barId) {
            me.keyboardLinkSource = null
        }
    }

    /**
     * @summary Keeps a resolved span inside the axis, and keeps the minimum duration where the axis bounds the
     * edit. A moved task keeps its duration; a resized one keeps its other end. With working time, durations
     * count working time.
     * @param {Number[]}                             span    The `[startMs, endMs]` resolved so far
     * @param {Neo.gantt.Container.GanttSpanRequest} request What the edit asks for
     * @returns {Number[]} The clamped `[startMs, endMs]`
     * @protected
     */
    clampTaskToAxis([startMs, endMs], {axis, hasEndInput, hasStartInput, isEndResize, isMilestone, isStartResize, meta, minMs, prevSpan, useWorking}) {
        let [prevStartMs, prevEndMs] = prevSpan,
            axisStartMs              = axis.start.getTime(),
            axisEndMs                = axis.end.getTime();

        if (useWorking) {
            let workDurMs = isMilestone ? 0 : Math.max(minMs, axis.diffWorkingMs(startMs, endMs));

            if (startMs < axisStartMs) {
                startMs = axis.snapToWorkingTime(axisStartMs, 1).getTime();
                endMs   = axis.addWorkingMs(startMs, workDurMs).getTime()
            }
            if (endMs > axisEndMs) {
                endMs = axisEndMs;
                if (!isEndResize && !isStartResize) {
                    startMs = Math.max(axisStartMs, axis.addWorkingMs(endMs, -workDurMs).getTime())
                }
            }
        } else {
            let durationMs = Math.max(0, endMs - startMs);

            if (isMilestone || (hasStartInput && hasEndInput && meta.source !== 'resize')) {
                startMs = Math.max(axisStartMs, Math.min(startMs, Math.max(axisStartMs, axisEndMs - durationMs)));
                endMs   = startMs + durationMs
            } else if (hasStartInput && !hasEndInput) {
                endMs   = Math.min(axisEndMs, prevEndMs);
                startMs = Math.max(axisStartMs, Math.min(startMs, endMs - minMs))
            } else if (!hasStartInput && hasEndInput) {
                startMs = Math.max(axisStartMs, prevStartMs);
                endMs   = Math.min(axisEndMs, Math.max(endMs, startMs + minMs))
            }
        }

        return [startMs, endMs]
    }

    /**
     * @summary Uses one writer for timeline edits and retains service receipts.
     * @param {Neo.data.Model} record    The task being edited.
     * @param {Object}         changes   Changes keyed by their configured field names.
     * @param {Object}         [meta={}] Gesture source and resize information.
     * @returns {Object|Boolean} Applied changes or a service receipt; false when the gesture did not commit.
     */
    commitTimelineEdit(record, changes, meta={}) {
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return false;

        let me = this;

        if (Object.hasOwn(changes, 'assignments') && me.assignmentStore) {
            let nextAssigns = changes.assignments,
                taskChanges = {...changes},
                taskFields  = changes.fields && typeof changes.fields === 'object' && !Array.isArray(changes.fields)
                    ? {...changes.fields}
                    : {};

            delete taskChanges.assignments;
            delete taskChanges.fields;
            delete taskFields.assignments;

            for (let [key, value] of Object.entries(taskChanges)) {
                if (!Object.hasOwn(taskFields, key)) {
                    taskFields[key] = value
                }
            }

            let hasTaskEdits = Object.keys(taskChanges).length > 0 || Object.keys(taskFields).length > 0,
                result       = hasTaskEdits ? me.moveTask(record, {...taskChanges, fields: taskFields}, meta) : null;

            if (hasTaskEdits) {
                if (meta.source !== 'editor' && result?.status && result.status !== 'committed') {
                    me.fire('scheduleResult', {record, result});
                    return false
                }

                if (!result || (result.status && result.status !== 'committed')) {
                    return result ?? false
                }
            } else {
                if (me.schedule && !me.usesService(me.schedule)) {
                    return {status: 'refused', message: me.labels.refusedStoreMismatch}
                }
                if (!me.resolveTaskRecord(record)) {
                    return false
                }
            }

            let applied = me.assignmentStore.setTaskAssignments(me.store.getKey(record), {record, resourceIds: nextAssigns});
            return result ? {...result, assignments: applied} : {assignments: applied}
        }

        let result = me.moveTask(record, {...changes, fields: {...changes, ...changes.fields}}, meta);
        if (meta.source !== 'editor' && result?.status && result.status !== 'committed') {
            me.fire('scheduleResult', {record, result});
            return false
        }
        return result ?? false
    }

    /**
     * @summary Proposes an edit to the schedule service, which writes it, and publishes a committed receipt. A
     * pending decision is awaited: a later commit is published while the service, the stores and the task still
     * match.
     * @param {Neo.gantt.Container.GanttTaskEdit}            edit         The edit, with its changed fields
     * @param {Neo.gantt.Container.GanttScheduleService|null} edit.service The service {@link #moveTask} read once for the edit
     * @param {Object}                                       edit.updates The changed fields {@link #buildTaskUpdates} returned
     * @returns {Neo.gantt.Container.GanttScheduleReceipt} The service's receipt
     * @protected
     */
    consultScheduleService({meta, record, service, updates}) {
        let me       = this,
            proposal = {...updates},
            result;

        delete proposal.duration;
        result = me.asTaskWrite(() => service.moveTask(me.store.getKey(record), proposal));

        if (result?.status === 'committed') {
            let native = me.publishServiceResult({animate: true, meta, record, result});
            return {...native, status: 'committed', notificationErrors: result.notificationErrors}
        }

        if (result?.status === 'pending' && result.pending?.id != null && service.onDecisionSettled) {
            me.#pendingCleanup?.();
            let taskId = me.store.getKey(record);
            me.#pendingCleanup = service.onDecisionSettled(result.pending.id, settled => {
                me.#pendingCleanup = null;
                if (settled?.status === 'committed' && (!settled.action || settled.action === 'moveTask') &&
                    (settled.taskId === undefined || String(settled.taskId) === String(taskId)) &&
                    me.usesService(service) && me.resolveTaskRecord(record)) {
                    me.publishServiceResult({meta, record, result: settled})
                }
            })
        }

        return result
    }

    /**
     * @summary Releases owned dependencies and all chart subscriptions.
     * @param {...*} args Passed on to the scheduler
     */
    destroy(...args) {
        let me = this;

        me.#pendingCleanup?.();
        me.#serviceCleanup?.();
        me.#pendingCleanup = me.#serviceCleanup = null;
        me.#analysis = me.#analysisPrevious = null;
        me.#cascadeMotion?.destroy();
        me.#cascadeMotion = null; // the grid's teardown unbinds the store next, which reads it
        me.#cleanups.forEach(fn => fn());
        me.#storeCleanups.forEach(fn => fn());
        me.#dependencyCleanups.forEach(fn => fn());
        me.#assignmentCleanups.forEach(fn => fn());
        me.#resourceCleanups.forEach(fn => fn());
        me.destroyTaskContextMenu();
        let assignments = me.assignmentStore,
            cascade     = me.cascade,
            deps        = me.dependencyStore,
            resources   = me.resourceStore,
            tasks       = me.store;
        me.dependencyLayer?.destroy(true, true); // the body's vdom holds its reference
        me.dependencyLayer = null;
        super.destroy(...args);
        if (cascade) {
            if (me.#ownedCascades.has(cascade)) {
                cascade.destroy()
            } else if (cascade.chart === me) {
                cascade.chart = null
            }
        }
        if (assignments && me.#ownedAssignments.has(assignments)) assignments.destroy();
        if (deps && me.#ownedDependencies.has(deps)) deps.destroy();
        if (resources && me.#ownedResources.has(resources)) resources.destroy();
        if (tasks && me.#ownedTasks.has(tasks)) tasks.destroy()
    }

    /**
     * @summary The chart's cascade motion, created on first use.
     * @returns {Neo.gantt.CascadeMotion}
     * @protected
     */
    ensureCascadeMotion() {
        return this.#cascadeMotion ??= Neo.create(CascadeMotion, {chart: this})
    }

    /**
     * @summary Returns the dependency overlay, creating it on first use from the chart's values and
     * {@link #dependencyLayerConfig}. The center body mounts it: see {@link Neo.gantt.Body#createRowPool}.
     * @description `dependencyLayerConfig` overrides the mirrored inputs of {@link #getDependencyLayerInputs} until
     * the chart config behind one changes. It does not replace the chart's {@link #drawnSpans}: bars and links
     * read the same in-flight spans.
     * @returns {Neo.gantt.DependencyLayer}
     */
    ensureDependencyLayer() {
        let me = this;

        if (!me.dependencyLayer || me.dependencyLayer.isDestroyed) {
            me.dependencyLayer = Neo.create({
                module       : DependencyLayer,
                id           : `${me.id}__dependency-layer`,
                parentId     : me.body?.id || me.id,
                viewportWidth: me.viewportWidth,
                ...me.getDependencyLayerInputs(),
                ...me.dependencyLayerConfig,
                drawnSpans   : me.drawnSpans
            })
        }

        return me.dependencyLayer
    }

    /**
     * @summary Creates the live region used for keyboard link announcements.
     * @protected
     */
    ensureKeyboardLinkStatus() {
        let me = this;

        me.#keyboardLinkStatus ??= me.add({
            module: Component, cls: ['neo-gantt-link-status'], role: 'status', text: '',
            vdom  : {'aria-live': 'polite', 'aria-atomic': 'true'}
        }, !me.vnodeInitialized)
    }

    /**
     * @summary Applies the working-time rules to a resolved span: a resized edge snaps to working time and keeps the
     * minimum working duration; a moved task keeps its working duration, or takes the one its new dates span.
     * @param {Number[]}                             span    The `[startMs, endMs]` resolved so far
     * @param {Neo.gantt.Container.GanttSpanRequest} request What the edit asks for
     * @returns {Number[]} The `[startMs, endMs]` in working time
     * @protected
     */
    fitTaskToWorkingTime([startMs, endMs], {axis, hasEndInput, isEndResize, isMilestone, isStartResize, minMs, prevSpan}) {
        let [prevStartMs, prevEndMs] = prevSpan;

        if (isEndResize) {
            startMs = axis.snapToWorkingTime(prevStartMs, 1).getTime();
            endMs   = axis.snapToWorkingTime(endMs, -1).getTime();

            if (axis.diffWorkingMs(startMs, endMs) < minMs) {
                endMs = axis.addWorkingMs(startMs, minMs).getTime()
            }
        } else if (isStartResize) {
            endMs   = axis.snapToWorkingTime(prevEndMs, -1).getTime();
            startMs = axis.snapToWorkingTime(startMs, 1).getTime();

            if (axis.diffWorkingMs(startMs, endMs) < minMs) {
                startMs = axis.addWorkingMs(endMs, -minMs).getTime()
            }
        } else {
            let prevWallMs      = Math.max(0, prevEndMs - prevStartMs),
                prevWorkMs      = Math.max(0, axis.diffWorkingMs(prevStartMs, prevEndMs)),
                preservedWorkMs = prevWorkMs > 0 ? prevWorkMs : prevWallMs,
                inputWallMs     = hasEndInput ? Math.max(0, endMs - startMs) : preservedWorkMs,
                requestedWorkMs = preservedWorkMs;

            if (hasEndInput && Math.abs(inputWallMs - prevWallMs) > 1) {
                let rawInputWorkMs = Math.max(0, axis.diffWorkingMs(startMs, endMs));
                requestedWorkMs = rawInputWorkMs > 0 ? rawInputWorkMs : inputWallMs
            }

            let workingDurationMs = isMilestone ? 0 : Math.max(minMs, requestedWorkMs);

            startMs = axis.snapToWorkingTime(startMs, 1).getTime();
            endMs   = axis.addWorkingMs(startMs, workingDurationMs).getTime()
        }

        return [startMs, endMs]
    }

    /**
     * @summary Admits task move and dependency-link gestures.
     * @param {Neo.gantt.EventDragZone} zone   Gesture zone.
     * @param {Object[]}                path   Pointer path.
     * @param {Neo.data.Model}          record The task under the pointer
     * @returns {Object|null} `{terminal}` for an admitted gesture, else null
     * @protected
     */
    getBarDragContext(zone, path, record) {
        let me       = this,
            terminal = zone.getLinkTerminal(path);

        if (terminal ? !me.dependencyCreation : !me.barDraggable || me.store?.isDerivedParent(record)) return null;
        me.keyboardLinkSource = null;
        return {terminal: terminal || null}
    }

    /**
     * @summary Lists the task fields that determine a bar's geometry, row identity, or hierarchy placement.
     * @param {Neo.data.Store|null} [store=this.store] Task store supplying `keyProperty`
     * @param {Neo.data.Model|null} [model=store?.model] Task model fallback for `keyProperty`
     * @returns {String[]}
     * @protected
     */
    getBarPlacingFields(store=this.store, model=store?.model) {
        let me = this;

        return [me.startDateField, me.endDateField, 'milestone', 'parentId', 'isLeaf', 'id', store?.keyProperty || model?.keyProperty].filter(Boolean)
    }

    /**
     * @summary Configures the shared editor for task records.
     * @returns {Object}
     * @protected
     */
    getDefaultEditorConfig() {
        let me = this;

        return {
            showResourceField: Boolean(me.resourceStore || me.assignmentStore),
            title            : me.labels.editTask
        }
    }

    /**
     * @summary Returns the chart values the dependency layer mirrors, keyed by the layer config each one feeds.
     * @description Reads {@link Neo.gantt.Container.timelineRelays}, as {@link #relayTimelineConfig} does for every
     * later change: a subclass that points a relay at another layer config moves the layer's first value with it.
     * @returns {Object}
     * @protected
     */
    getDependencyLayerInputs() {
        let me     = this,
            inputs = {};

        for (let [configName, {layer}] of Object.entries(me.constructor.timelineRelays)) {
            if (layer) {
                inputs[layer] = me[configName]
            }
        }

        return inputs
    }

    /**
     * @summary Uses the task gesture zone.
     * @returns {Function}
     * @protected
     */
    getEventDragZoneClass() { return EventDragZone }

    /**
     * @summary Leaves gesture defaults to the task zone.
     * @returns {Object}
     * @protected
     */
    getEventDragZoneDefaults() { return {} }

    /**
     * @summary The shortest span an edit leaves a task: none for a milestone, else {@link #minimumDuration} minutes,
     * or the axis' snap or 15 when it is unset, and at least one minute.
     * @param {Object}                     data        The task and its axis
     * @param {Neo.timeline.TimeAxis|null} data.axis   The chart's time axis
     * @param {Neo.data.Model}             data.record The edited task
     * @returns {Number} Milliseconds
     * @protected
     */
    getMinimumTaskDuration({axis, isMilestone, record}) {
        return (isMilestone ?? record.milestone) ? 0 : Math.max(1, this.minimumDuration || axis?.snapMinutes || 15) * msPerMinute
    }

    /**
     * @summary Returns all explicit assignments for `resourceIdOrRecord` plus implicit `record.resourceId` fallback
     * assignments for tasks without explicit assignment rows.
     * @param {Neo.data.Model|Object|String|Number} resourceIdOrRecord Resource record or key
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    getResourceAssignments(resourceIdOrRecord) {
        let me = this;

        return AssignmentStore.resolveResourceAssignments({assignmentStore: me.assignmentStore, resourceIdOrRecord, resourceStore: me.resourceStore, tasks: me.collectAllTasks(), taskStore: me.store})
    }

    /**
     * @summary Returns explicit assignments for `taskIdOrRecord`, or an implicit `{taskId, resourceId, units: 100}`
     * entry when none exist and `record.resourceId` is set.
     * @param {Neo.data.Model|Object|String|Number} taskIdOrRecord Task record or key
     * @returns {Array<Neo.gantt.AssignmentModel|Object>}
     */
    getTaskAssignments(taskIdOrRecord) {
        let me = this;

        return AssignmentStore.resolveTaskAssignments({assignmentStore: me.assignmentStore, record: me.resolveTaskRecord(taskIdOrRecord), taskIdOrRecord, taskStore: me.store})
    }

    /**
     * @summary Uses the task-specific timeline column.
     * @returns {Function}
     * @protected
     */
    getTimelineColumnClass() { return GanttColumn }

    /**
     * @summary Task rows supply their own bars.
     * @returns {null}
     * @protected
     */
    getTimelineColumnStore() { return null }

    /**
     * @summary Returns the task-tree column descriptors.
     * @returns {Object[]}
     * @protected
     */
    getTimelineLockedColumns() { return this.taskColumns }

    /**
     * @summary Returns the task store edited by timeline gestures.
     * @returns {Neo.gantt.TaskStore|null}
     * @protected
     */
    getTimelineRecordStore() { return this.store }

    /**
     * @summary Reports whether all bar-placing fields on `model` are plain, non-calculated, non-converted,
     * non-mapped fields without function defaults, so non-bar writes cannot alter a task's rendered span or identity.
     * @param {Neo.data.Model|null} [model=this.store?.model] Task model to inspect
     * @returns {Boolean}
     * @protected
     */
    hasPlainBarFields(model=this.store?.model) {
        let me = this;

        if (!model || typeof model.getField !== 'function') {
            return false
        }

        return me.getBarPlacingFields(me.store, model).every(name => {
            let field = model.getField(name);
            return !name.includes('.') && (!field || (!field.calculate && !field.convert && !field.mapping && typeof field.defaultValue !== 'function'))
        })
    }

    /**
     * @summary Loads `Neo.gantt.plugin.CellEditing`, whose date cell edits go through {@link #commitTimelineEdit}.
     * @returns {Promise<Object>} the plugin's module
     * @protected
     */
    importCellEditing() { return import('./plugin/CellEditing.mjs') }

    /**
     * @summary Checks whether a rendered bar owns the armed endpoint.
     * @param {Neo.data.Model} record The task the bar draws
     * @param {String}         barId  The bar's node id
     * @returns {Boolean}
     */
    isKeyboardLinkSource(record, barId) {
        let source = this.keyboardLinkSource;
        return Boolean(source && source.record === record && source.barId === barId)
    }

    /**
     * @summary Checks whether the schedule service writes this task's edits: it offers `moveTask`, and its
     * `handlesTask`, when present, selects the task.
     * @param {Neo.data.Model}                                record                   The edited task
     * @param {Neo.gantt.Container.GanttScheduleService|null} [service=this.schedule] The service to ask
     * @returns {Boolean}
     * @protected
     */
    isServiceTask(record, service=this.schedule) {
        return Boolean(service?.moveTask && (!service.handlesTask || service.handlesTask(this.store.getKey(record))))
    }

    /**
     * @summary Adds an admitted finish-to-start link.
     * @param {Object}                       [input={}]     The proposed link; its other fields go into the edge
     * @param {Neo.data.Model|String|Number} [input.fromId] The predecessor task or its key
     * @param {Neo.data.Model|String|Number} [input.toId]   The successor task or its key
     * @returns {Object} The committed edge, a refusal, or the service's result
     */
    linkTasks(input={}) {
        let me   = this,
            from = me.resolveTaskRecord(input?.fromId),
            to   = me.resolveTaskRecord(input?.toId);

        if (!to || !me.dependencyStore || !me.canLinkTasks(from, to)) return {status: 'refused', reason: 'invalid-endpoints'};
        let edge = {...input, fromId: me.store.getKey(from), toId: me.store.getKey(to)};
        if (me.schedule?.linkTasks) {
            return me.usesService(me.schedule) ? me.schedule.linkTasks(edge) :
                {status: 'refused', message: me.labels.refusedStoreMismatch}
        }
        return me.dependencyStore.addFinishToStart(edge, me.store)
    }

    /**
     * @summary With {@link #animateCascade}, moves the changed tasks from their previous dates to their current ones.
     * A drag or resize already showed its task at the new dates in its preview, so that task stays there.
     * @param {Object}         data
     * @param {Object[]}       data.cascaded `{record, previous}` per changed successor
     * @param {Object}         data.meta     The edit's gesture source
     * @param {Object}         data.previous Its previous values
     * @param {Neo.data.Model} data.record   The edited task
     * @protected
     */
    moveCascade({cascaded, meta, previous, record}) {
        if (this.animateCascade) {
            let dropped = meta.source === 'drag' || meta.source === 'resize';
            this.ensureCascadeMotion().start(dropped ? cascaded : [{record, previous}, ...cascaded])
        }
    }

    /**
     * @summary Adapts inherited keyboard edits to the task writer.
     * @param {Neo.data.Model|Object|String|Number} record       Task, key, or the single-object form of {@link #moveTask}
     * @param {Object}                              [changes={}] The requested changes, passed on to {@link #moveTask}
     * @param {Object}                              [meta={}]    The gesture metadata, passed on to {@link #moveTask}
     * @returns {Object|null} The applied updates, or null when the edit did not commit
     */
    moveEvent(record, changes={}, meta={}) {
        let result = this.moveTask(record, changes, meta);
        if (result?.status && result.status !== 'committed') {
            this.fire('scheduleResult', {record, result});
            return null
        }
        return result?.updates || null
    }

    /**
     * @summary Updates a task and cascades dependent task dates.
     * @description Runs the edit's steps, each a `@protected` seam: {@link #resolveTaskDates},
     * {@link #buildTaskUpdates}, {@link #refuseTaskEdit} and {@link #refuseEventEdit}, then
     * {@link #consultScheduleService} for a task that {@link #isServiceTask} gives the service, else
     * {@link #writeTaskEdit} and {@link #publishTaskEdit}.
     * @param {Neo.data.Model|String|Number|Object} taskIdOrRecord      Task, key, or an object containing a task key and changes.
     * @param {Object}                              [changes={}]        Start, end, title, completion, or additional fields under `fields`.
     * @param {Object}                              [meta={}]           Source, resize edge, and optional clamp and cascade controls.
     * @param {String}                              [meta.source='api'] Edit origin delivered as `taskChange.changeSource`; the event's `source` is the sender id.
     * @returns {Object|null} Updates and cascade details, `{status: 'refused', message}`, an external service receipt,
     * or null for a no-op.
     */
    moveTask(taskIdOrRecord, changes={}, meta={}) {
        let me = this;

        ({eventIdOrRecord: taskIdOrRecord, changes, meta} =
            me.normalizeMoveEventArgs(taskIdOrRecord, changes, meta, arguments.length, 'taskId'));

        let record = me.resolveTaskRecord(taskIdOrRecord);

        if (!record || !changes || typeof changes !== 'object' || Array.isArray(changes)) return null;

        let axis       = me.timeAxis,
            endField   = me.endDateField,
            startField = me.startDateField,
            edit       = {
                axis,
                changes,
                endField,
                keyProp   : me.store?.keyProperty || 'id',
                meta,
                pctField  : me.percentDoneField,
                prevSpan  : [new Date(record[startField]).getTime(), new Date(record[endField]).getTime()],
                record,
                startField,
                titleField: me.titleField || 'title',
                useWorking: Boolean(me.useWorkingTime && axis?.hasWorkingCalendar())
            },
            span       = me.resolveTaskDates(edit);

        if (!span) return null;

        let updates = me.buildTaskUpdates({...edit, span});

        if (!Object.keys(updates).length) return null;

        // One read of the service: the one that admits the edit decides it, even if its admission replaces the schedule
        let service  = me.schedule,
            proposal = me.describeEdit({meta, record, span, updates}),
            refusal  = me.refuseTaskEdit({...edit, service, updates}) || me.refuseEventEdit(proposal);

        if (refusal) return me.reportRefusal(proposal, refusal);
        if (me.isServiceTask(record, service)) return me.consultScheduleService({...edit, service, updates});

        let written = me.writeTaskEdit({...edit, updates});

        return me.publishTaskEdit({
            ...written,
            meta,
            moved: Boolean(updates[startField] || updates[endField] || written.cascaded.length),
            record,
            span,
            updates
        })
    }

    /**
     * @summary Binds listener cleanup for an assignment or resource store while skipping mid-batch row writes.
     * @param {Neo.data.Store|null} value
     * @param {Function[]}          cleanups
     * @protected
     */
    observeAssignedStore(value, cleanups) {
        let me = this;

        cleanups.forEach(fn => fn());
        cleanups.length = 0;
        if (value) {
            let changed = () => {
                    if (value.isUpdatingRows) return;
                    me.refreshAssignedResourceCells()
                },
                listeners = {mutate: changed, recordChange: changed, rowsChange: changed, filter: changed, load: changed};
            value.on(listeners);
            cleanups.push(() => value.un(listeners))
        }
        me.syncEditorResourceVisibility();
        me.refreshAssignedResourceCells()
    }

    /**
     * @summary Routes link keys and delegates ordinary task editing keys.
     * @param {Object} [data={}] The keydown event data
     * @returns {Neo.timeline.EventEditor|Object|null|undefined} A link result, or what the scheduler's handler returns
     * @protected
     */
    onBarKeyDown(data={}) {
        let me = this;

        if (data.key === 'Escape') me.keyboardLinkSource = null;
        if (me.onTaskContextMenuKeyDown(data)) return;
        if (!me.dependencyCreation || data.altKey || data.ctrlKey || data.metaKey || data.key?.toLowerCase() !== 'l') {
            return super.onBarKeyDown(data)
        }
        let {barNode} = me.extractBarTarget(data.path || data.targetPath || []),
            target    = me.resolveTaskRecord(barNode?.data?.eventId),
            source    = me.keyboardLinkSource;
        if (source) {
            me.keyboardLinkSource = null;
            if (target) return me.linkTasks({fromId: source.record, toId: target})
        }
        else if (me.canLinkTasks(target)) me.keyboardLinkSource = {barId: barNode.id, record: target}
    }

    /**
     * @summary Selects the link under a click, or clears the selection for a click anywhere else in the chart.
     * @param {Object} [data={}] The click event data
     * @protected
     */
    onDependencyClick(data={}) {
        let hit = (data.path || []).find(node => node.cls?.includes('neo-gantt-dependency-hit')),
            // The hit path writes its key with the key's type (`number:7`), so the store finds the clicked record
            key = DependencyLayer.parseTypedKey(hit?.data?.dependencyHit),
            ids = key === undefined ? [] : [key];

        if (!Neo.isEqual(this.selectedDependencyIds, ids)) this.selectedDependencyIds = ids
    }

    /**
    /**
     * @summary With links selected, Escape clears the selection and Delete or Backspace removes the links through
     * {@link #unlinkTasks}. A key typed into a field is left to the field.
     * @param {Object} [data={}] The keydown event data
     * @protected
     */
    onSchedulerKeyDown(data={}) {
        let me       = this,
            selected = me.selectedDependencyIds,
            target   = data.path?.[0];

        if (selected?.length && !target?.isContentEditable && !['input', 'select', 'textarea'].includes(target?.tagName)) {
            if (data.key === 'Escape') {
                me.selectedDependencyIds = []
            } else if (data.key === 'Delete' || data.key === 'Backspace') {
                // Only the records selected are removed or stay selected: a record put under a selected key since,
                // by a service while it removes another one too, is neither
                let records    = me.#selectedRecords,
                    isSelected = id => {
                        let record = me.dependencyStore?.get(id);
                        return Boolean(record) && record === records.get(id)
                    };

                selected.forEach(id => isSelected(id) && me.unlinkTasks(id));
                me.selectedDependencyIds = selected.filter(isSelected)
            }
        }

        super.onSchedulerKeyDown(data)
    }

    /**
     * @summary Opens the shared editor for a task record.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord The task or its key
     * @param {String|null}                  [barId=null]   The id of the bar the editor opens from
     * @returns {Neo.timeline.EventEditor|null}
     */
    openTaskEditor(taskIdOrRecord, barId=null) {
        return this.openEventEditor(taskIdOrRecord, barId)
    }

    /**
     * @summary Drops the selected keys that no longer name the record they named when selected: the link was
     * removed, replaced, or the dependency store swapped.
     * @protected
     */
    pruneDependencySelection() {
        let me       = this,
            selected = me.selectedDependencyIds || [],
            kept     = selected.filter(id => {
                let record = me.dependencyStore?.get(id);
                return record && record === me.#selectedRecords.get(id)
            });

        if (kept.length !== selected.length) me.selectedDependencyIds = kept
    }

    /**
     * @summary Publishes a service's committed receipt without repeating its writes. A receipt committed within
     * the edit moves its tasks (`animate`); one settled later lands in one update.
     * @param {Object}                                   data
     * @param {Boolean}                                  [data.animate=false] True moves the changed tasks when {@link #animateCascade} is on
     * @param {Object}                                   data.meta            The edit's gesture source and resize edge
     * @param {Neo.data.Model}                           data.record          The edited task
     * @param {Neo.gantt.Container.GanttScheduleReceipt} data.result          The service's committed receipt
     * @returns {Object} The published `{updates, cascaded, cycles}`
     * @protected
     */
    publishServiceResult({animate=false, meta, record, result}) {
        let me      = this,
            convert = (row, fields={}) => Object.fromEntries(Object.entries(fields).map(([key, value]) =>
                [key, row?.[key] instanceof Date && value != null ? new Date(value) : value])),
            updates  = convert(record, result.updates),
            previous = convert(record, result.previous),
            cascaded = (result.cascaded || []).map(item => {
                let row = me.resolveTaskRecord(item.taskId);
                return {record: row, changes: convert(row, item.changes), previous: convert(row, item.previous)}
            });
        if (animate) me.moveCascade({cascaded, meta, previous, record});
        if (!me.#serviceCleanup) { me.#analysis?.invalidateSchedule(); me.syncDependencyLayer() }
        return me.publishTaskChange({
            cascaded,
            cycles: result.cycles || [],
            meta,
            previous,
            record,
            span  : [record[me.startDateField], record[me.endDateField]],
            updates
        })
    }

    /**
     * @summary Emits the settled task edit.
     * @param {Object}         data          The edit to publish
     * @param {Object[]}       data.cascaded The changed successors with their `record`, `changes` and `previous`
     * @param {String[]}       data.cycles   Dependency identifiers found in cycles during the edit
     * @param {Object}         data.meta     The edit's action, source and resize edge
     * @param {Object}         data.previous The previous values of the changed fields
     * @param {Neo.data.Model} data.record   The edited task
     * @param {Array}          data.span     The edited task's resulting `[start, end]`, as times or dates
     * @param {Object}         data.updates  Its changed fields
     * @returns {Object} `{updates, cascaded, cycles}`
     * @protected
     */
    publishTaskChange({cascaded, cycles, meta, previous, record, span, updates}) {
        let me           = this,
            key          = me.store.getKey(record),
            changesById  = {[key]: updates},
            previousById = {[key]: previous};

        for (let item of cascaded) {
            changesById[me.store.getKey(item.record)]  = item.changes;
            previousById[me.store.getKey(item.record)] = item.previous
        }

        me.fire('taskChange', {
            ...me.describeEdit({meta, previous, record, span, updates}),
            cascaded,
            changesById,
            cycles,
            previousById
        });

        return {updates, cascaded, cycles}
    }

    /**
     * @summary Publishes the chart's own written edit: a moved edit invalidates the analysis and moves the
     * changed tasks, the overlay redraws, cycles are reported, and the change is published.
     * @param {Object}         data          The written edit
     * @param {Object[]}       data.cascaded The changed successors with their `record`, `changes` and `previous`
     * @param {String[]}       data.cycles   Dependency identifiers found in cycles during the edit
     * @param {Object}         data.meta     The edit's action, source and resize edge
     * @param {Boolean}        data.moved    True when the edit changed dates
     * @param {Object}         data.previous The previous values of the changed fields
     * @param {Neo.data.Model} data.record   The edited task
     * @param {Number[]}       data.span     The edited task's resulting `[startMs, endMs]`
     * @param {Object}         data.updates  Its changed fields
     * @returns {Object} `{updates, cascaded, cycles}`
     * @protected
     */
    publishTaskEdit({cascaded, cycles, meta, moved, previous, record, span, updates}) {
        let me = this;

        if (moved) {
            me.#analysis?.invalidateSchedule();
            me.moveCascade({cascaded, meta, previous, record})
        }

        me.syncDependencyLayer();

        if (cycles.length > 0) me.fire('dependencyCycle', {cycles, record});

        return me.publishTaskChange({cascaded, cycles, meta, previous, record, span, updates})
    }

    /**
     * @summary Re-renders mounted rows when an `assignedResources` column is active after assignment or resource store updates.
     * @protected
     */
    refreshAssignedResourceCells() {
        let me = this;

        if (me.isConstructed && me.columns?.items.some(col => col instanceof AssignedResources)) {
            me.repaintCells()
        }
    }

    /**
     * @summary Refuses an edit the chart cannot take: a derived phase's dates or progress, or an edit while the
     * schedule service describes other stores.
     * @param {Neo.gantt.Container.GanttTaskEdit}            edit         The edit, with its changed fields
     * @param {Neo.gantt.Container.GanttScheduleService|null} edit.service The service {@link #moveTask} read once for the edit
     * @param {Object}                                       edit.updates The changed fields {@link #buildTaskUpdates} returned
     * @returns {Object|null} A refusal receipt, or null
     * @protected
     */
    refuseTaskEdit({endField, pctField, record, service, startField, updates}) {
        let me = this;

        if (me.store?.isDerivedParent(record) && [startField, endField, pctField, 'duration'].some(key => key in updates)) {
            return {status: 'refused', message: me.labels.refusedDerivedPhase}
        }
        if (service && !me.usesService(service)) return {status: 'refused', message: me.labels.refusedStoreMismatch};

        return null
    }

    /**
     * @summary Registers an optional analysis exposed via {@link #scheduleAnalysis} and returns a fenced release function.
     * @param {Object} analysis Object providing `invalidateSchedule` and `getHighlights`.
     * @returns {Function} Releases this registration only while it remains current.
     */
    registerScheduleAnalysis(analysis) {
        let me = this;

        if (!me.#analysis) me.#analysisPrevious = {
            tasks: [...(me.timelineColumn?.highlightedRecordIds || [])],
            edges: [...(me.dependencyLayer?.highlightedDependencyIds || [])]
        };
        me.#analysis = analysis;
        return () => {
            if (me.#analysis !== analysis) return false;
            me.#analysis = null;
            if (me.timelineColumn) me.timelineColumn.highlightedRecordIds = me.#analysisPrevious?.tasks || [];
            if (me.dependencyLayer) me.dependencyLayer.highlightedDependencyIds = me.#analysisPrevious?.edges || [];
            me.#analysisPrevious = null;
            return true
        }
    }

    /**
     * @summary Relays a chart config as the scheduler does, then to the dependency layer where
     * {@link Neo.gantt.Container.timelineRelays} names a `layer` config for it.
     * @description The layer takes the value in one write with the registered analysis' highlights, so an input
     * that changes them is projected once. A hook that invalidates the analysis does so before it relays.
     * @param {String} configName The chart config that changed
     * @param {*}      value      Its new value
     * @param {*}      oldValue   Its previous value
     * @protected
     */
    relayTimelineConfig(configName, value, oldValue) {
        super.relayTimelineConfig(configName, value, oldValue);

        let key = this.constructor.timelineRelays[configName]?.layer;

        if (key) {
            this.syncScheduleHighlights({[key]: value})
        }
    }

    /**
     * @summary Recomputes task spans and reachable dependencies when {@link #useWorkingTime} changes, publishing through the writer.
     * @param {Boolean} [useWorking=Boolean(this.useWorkingTime)] Target working-calendar mode.
     * @param {Boolean} [wasWorking=!useWorking]                  Prior working-calendar mode.
     * @returns {Object|null} Published task-change summary, service receipt, or `null` when no dates changed.
     */
    rescheduleWorkingTime(useWorking=Boolean(this.useWorkingTime), wasWorking=!useWorking) {
        let me            = this,
            hasCalendar   = Boolean(me.timeAxis?.hasWorkingCalendar()),
            effectiveNext = Boolean(useWorking && hasCalendar),
            effectivePrev = Boolean(wasWorking && hasCalendar),
            service       = me.schedule,
            cycles        = [],
            meta          = {action: 'workingTime', source: 'workingTime'};

        if (service && !me.usesService(service)) {
            let result = {status: 'refused', message: me.labels.refusedStoreMismatch};
            me.fire('scheduleResult', {record: null, result});
            return result
        }

        let entries = effectiveNext !== effectivePrev
            ? me.cascade.planWorkingTimeSchedule({cyclesOut: cycles, useWorking: effectiveNext, wasWorking: effectivePrev})
            : [];

        if (!entries.length) {
            me.#analysis?.invalidateSchedule();
            if (me.isConstructed) me.syncDependencyLayer();
            if (cycles.length) me.fire('dependencyCycle', {cycles, record: null});
            return null
        }

        if (service?.moveTask) {
            let nativeEntries     = [],
                lastServiceResult = null;

            for (let entry of entries) {
                if (me.isServiceTask(entry.record, service)) {
                    let result = me.asTaskWrite(() => service.moveTask(me.store.getKey(entry.record), {...entry.changes}));

                    if (result?.status === 'committed') {
                        let native = me.publishServiceResult({animate: true, meta, record: entry.record, result});
                        lastServiceResult = {...native, status: 'committed', notificationErrors: result.notificationErrors}
                    } else {
                        if (result?.status && result.status !== 'committed') me.fire('scheduleResult', {record: entry.record, result});
                        lastServiceResult = result
                    }
                } else {
                    nativeEntries.push(entry)
                }
            }

            if (!nativeEntries.length) return lastServiceResult;
            entries.splice(0, entries.length, ...nativeEntries)
        }

        me.writeTaskChanges(entries, Boolean(me.store.rollupParents && !service));

        let [first, ...rest] = entries,
            cascaded         = rest.map(({changes, dependencyId, endDate, previous, record, startDate}) => ({
                changes,
                dependencyId,
                endDate,
                previous,
                record,
                startDate
            }));

        return me.publishTaskEdit({
            cascaded,
            cycles,
            meta,
            moved   : true,
            previous: first.previous,
            record  : first.record,
            span    : [first.startMs, first.endMs],
            updates : first.changes
        })
    }

    /**
     * @summary Resolves the span an edit asks for: parses the requested dates, keeps a milestone a point, then
     * applies {@link #fitTaskToWorkingTime} with working time and {@link #clampTaskToAxis} on an axis, unless
     * `meta.clamp` is false. Both receive the minimum {@link #getMinimumTaskDuration} returns. A resized milestone
     * keeps its dates.
     * @param {Neo.gantt.Container.GanttTaskEdit} edit The edit {@link #moveTask} builds
     * @returns {Number[]|null} `[startMs, endMs]`, or null when a requested date is not a date
     * @protected
     */
    resolveTaskDates({axis, changes, endField, meta, prevSpan, record, startField, useWorking}) {
        let me            = this,
            rawStartInput = changes.startDate !== undefined ? changes.startDate : changes[startField],
            rawEndInput   = changes.endDate   !== undefined ? changes.endDate   : changes[endField],
            hasStartInput = rawStartInput !== undefined && rawStartInput !== null,
            hasEndInput   = rawEndInput   !== undefined && rawEndInput   !== null,
            toMs          = val => {
                if (val instanceof Date) return val.getTime();
                if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return (axis || TimeAxis).parseDayKey(val.trim()).getTime();
                return new Date(val).getTime()
            },
            startMs       = hasStartInput ? toMs(rawStartInput) : prevSpan[0],
            endMs         = hasEndInput   ? toMs(rawEndInput)   : prevSpan[1];

        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;

        let targetMilestone = changes.fields?.milestone !== undefined
                ? Boolean(changes.fields.milestone)
                : changes.milestone !== undefined
                    ? Boolean(changes.milestone)
                    : Boolean(record.milestone),
            milestoneFlip   = targetMilestone !== Boolean(record.milestone),
            isMilestone     = targetMilestone,
            request         = {
                axis,
                hasEndInput,
                hasStartInput,
                isEndResize  : meta.resizeEdge === 'end'   || (!hasStartInput && hasEndInput),
                isMilestone,
                isStartResize: meta.resizeEdge === 'start' || (hasStartInput && !hasEndInput && meta.source === 'resize'),
                meta,
                minMs        : me.getMinimumTaskDuration({axis, isMilestone, record}),
                prevSpan,
                record,
                useWorking
            },
            span            = [startMs, endMs];

        if (isMilestone && !milestoneFlip && (meta.resizeEdge === 'start' || meta.resizeEdge === 'end' || meta.source === 'resize')) {
            return [...prevSpan]
        }

        if (milestoneFlip) {
            if (isMilestone && !hasEndInput) {
                endMs = startMs;
                span  = [startMs, startMs]
            } else if (!isMilestone && !hasEndInput && endMs === startMs) {
                let defaultMs = Math.max(request.minMs, useWorking ? 8 * msPerHour : msPerDay);
                endMs = useWorking ? axis.addWorkingMs(startMs, defaultMs).getTime() : (startMs + defaultMs);
                span  = [startMs, endMs];
                request.hasEndInput = true;
                request.isEndResize = false
            }
        }

        if (hasStartInput || hasEndInput || milestoneFlip) {
            if (isMilestone && (hasStartInput !== hasEndInput || !hasEndInput)) {
                span = hasStartInput || !hasEndInput ? [startMs, startMs] : [endMs, endMs]
            }

            if (useWorking) span = me.fitTaskToWorkingTime(span, request);

            if (axis && meta.clamp !== false) {
                span = me.clampTaskToAxis(span, request)
            } else if (!useWorking) {
                let [start, end] = span;

                if (meta.source === 'resize' && end < start + request.minMs) {
                    span = [start, start + request.minMs]
                } else if (end < start) {
                    span = [start, start]
                }
            }
        }

        return span
    }

    /**
     * @summary Resolves a task key or verifies a record belongs to the task store.
     * @param {Neo.data.Model|String|Number} taskIdOrRecord The task or its key
     * @returns {Neo.data.Model|null}
     */
    resolveTaskRecord(taskIdOrRecord) {
        return this.resolveEventRecord(taskIdOrRecord)
    }

    /**
     * @summary The active schedule analysis registered via {@link #registerScheduleAnalysis}, or `null` when none is active.
     * Read-only for subclasses so fenced release and prior-highlight restore stay single-writer.
     * @returns {Object|null}
     * @protected
     */
    get scheduleAnalysis() {
        return this.#analysis
    }

    /**
     * @summary Replaces a task's explicit assignments in {@link #assignmentStore} for the supplied resource ids,
     * preserving existing assignment records (and their `units`) for kept resources and syncing `record.resourceId`.
     * @param {Neo.data.Model|Object|String|Number} taskIdOrRecord Task record or key
     * @param {Array<String|Number>}                [resourceIds=[]] Target resource keys
     * @returns {Neo.gantt.AssignmentModel[]} Resulting explicit assignments for the task
     */
    setTaskAssignments(taskIdOrRecord, resourceIds=[]) {
        let me = this;

        let record  = me.resolveTaskRecord(taskIdOrRecord),
            taskKey = record ? me.store.getKey(record) : taskIdOrRecord;

        return me.assignmentStore?.setTaskAssignments(taskKey, {record, resourceIds}) || []
    }

    /**
     * @summary Draws the dependency layer after the data in the chart's stores or on its axis changed: sends the
     * current geometry and highlights, then projects once.
     * @param {Object}  [options={}]
     * @param {Boolean} [options.viewportOnly=false] True to reuse compiled routes when the layer allows it
     * @returns {Object[]} The projected arrow descriptors
     */
    syncDependencyLayer({viewportOnly=false}={}) {
        let me    = this,
            layer = me.ensureDependencyLayer();

        if (!viewportOnly) {
            me.#publishedRoutesDirty  = false;
            me.#publishedSawTaskEvent = false;
            layer.invalidateCompiledRoutes()
        }

        me.syncDependencyLayerGeometry();

        if (me.syncScheduleHighlights()) {
            return layer.arrows
        }

        return !viewportOnly && layer.hasCompiledRoutes
            ? layer.arrows
            : layer.project({viewportOnly})
    }

    /**
     * @summary Sends the timeline column's geometry to the dependency layer: where the axis starts in its
     * scrolling region, how far that region has scrolled, and the width the column shows. The one writer of
     * those three inputs.
     * @protected
     */
    syncDependencyLayerGeometry() {
        let me     = this,
            column = me.timelineColumn;

        me.dependencyLayer?.set({
            axisLeft     : column?.axisLeft || 0,
            scrollLeft   : me.headerToolbar?.scrollLeft || 0,
            viewportWidth: column?.effectiveViewportWidth || me.viewportWidth
        })
    }

    /**
     * @summary Keeps an already-created task editor's resource field visibility aligned with active stores.
     * @protected
     */
    syncEditorResourceVisibility() {
        let me = this;

        let editor = me.eventEditor;

        if (editor && !editor.isDestroyed && !Object.hasOwn(me.editorConfig || {}, 'showResourceField')) {
            editor.showResourceField = Boolean(me.resourceStore || me.assignmentStore)
        }
    }

    /**
     * @summary Applies the registered analysis' highlights to the timeline column and the dependency layer.
     * @param {Object} [layerInputs={}] Layer configs to write with the highlights: one write, one projection
     * @returns {Boolean} True when the layer's highlights changed, which re-projects it
     * @protected
     */
    syncScheduleHighlights(layerInputs={}) {
        let me       = this,
            analysis = me.#analysis,
            column   = me.timelineColumn,
            layer    = me.dependencyLayer,
            changed  = false;

        if (analysis) {
            let highlights    = analysis.getHighlights() || {},
                dependencyIds = highlights.dependencyIds || [],
                taskIds       = highlights.taskIds || [];

            if (column && !Neo.isEqual(column.highlightedRecordIds, taskIds)) {
                column.highlightedRecordIds = [...taskIds]
            }

            if (layer && !Neo.isEqual(layer.highlightedDependencyIds, dependencyIds)) {
                layerInputs = {...layerInputs, highlightedDependencyIds: [...dependencyIds]};
                changed     = true
            }
        }

        if (layer && Object.keys(layerInputs).length) {
            layer.set(layerInputs)
        }

        return changed
    }

    /**
     * @summary Removes a link: the counterpart of {@link #linkTasks}, refusing where {@link #canLinkTasks} refuses
     * the link's endpoints.
     * @param {Neo.gantt.DependencyModel|Object|String|Number} edge The link record, an object with the dependency store's
     * key property (`id` by default), or its key. A record must still be the store's: one removed or replaced is refused
     * @returns {Object} `{status: 'committed', edge}`, a refusal, or the service's result
     */
    unlinkTasks(edge) {
        let me     = this,
            store  = me.dependencyStore,
            record = store?.get(edge !== null && typeof edge === 'object' ? store.getKey(edge) : edge),
            to     = record && me.resolveTaskRecord(record.toId);

        // A record no longer in the store names a link that is gone, not the record now under its key
        if (!record || edge?.isRecord && edge !== record) return {status: 'refused', reason: 'unknown-link'};

        if (!to || !me.canLinkTasks(me.resolveTaskRecord(record.fromId), to)) {
            return {status: 'refused', reason: 'invalid-endpoints'}
        }

        if (me.schedule?.unlinkTasks) {
            return me.usesService(me.schedule) ? me.schedule.unlinkTasks(record) :
                {status: 'refused', message: me.labels.refusedStoreMismatch}
        }

        me.dependencyStore.remove(record);
        return {status: 'committed', edge: record}
    }

    /**
     * @summary Checks that an external service still describes the chart's current stores.
     * @param {Neo.gantt.Container.GanttScheduleService|null} service The service to check
     * @returns {Boolean}
     * @protected
     */
    usesService(service) {
        let me = this;

        return Boolean(service && service === me.schedule && !service.isDestroyed &&
            (!('store' in service) || service.store === me.store) &&
            (!('dependencyStore' in service) || service.dependencyStore === me.dependencyStore))
    }

    /**
     * @summary Writes `{record, changes}` entries as the chart's own write: in one store batch (`updateRows()`), or
     * record by record.
     * @param {Object[]} entries       `{record, changes}` per task
     * @param {Boolean}  [batch=false] True writes one store batch
     * @protected
     */
    writeTaskChanges(entries, batch=false) {
        let store = this.store;

        this.asTaskWrite(() => {
            if (batch) {
                store.updateRows(entries.map(({changes, record}) => ({key: store.getKey(record), values: changes})))
            } else {
                entries.forEach(({changes, record}) => record.set(changes))
            }
        })
    }

    /**
     * @summary Writes the chart's own edit and its cascade. With store-owned phase dates, the cascade or the phase
     * rollups are planned first and land in one store batch with the edit; otherwise the edit lands, then the
     * cascade follows it.
     * @param {Neo.gantt.Container.GanttTaskEdit} edit         The edit, with its changed fields
     * @param {Object}                            edit.updates The changed fields {@link #buildTaskUpdates} returned
     * @returns {Object} `{cascaded, cycles, previous}`: the changed successors, the cycle edges, the previous values
     * @protected
     */
    writeTaskEdit({endField, meta, record, startField, updates}) {
        let me       = this,
            store    = me.store,
            cascade  = me.cascadeDependencies && meta.cascade !== false && me.dependencyStore && (updates[startField] || updates[endField]),
            cascaded = [],
            cycles   = [],
            previous = {},
            entry    = {changes: updates, record};

        for (let key of Object.keys(updates)) {
            let val = record[key];
            previous[key] = val instanceof Date ? new Date(val.getTime()) : val
        }

        me.asTaskWrite(() => {
            if (store.rollupParents) {
                let pending = new Map([[record, updates]]);
                cascaded = cascade ? me.cascade.runDependencyCascade({cyclesOut: cycles, pending, rootRecord: record}) : store.planParentRollups(pending, [record]);
                me.writeTaskChanges([entry, ...cascaded], true)
            } else {
                me.writeTaskChanges([entry]);
                if (cascade) cascaded = me.cascade.runDependencyCascade({cyclesOut: cycles, rootRecord: record})
            }
        });

        return {cascaded, cycles, previous}
    }

    /**
     * @summary Lands a running cascade move, then updates the axis scale and dependency projection.
     * @param {String|Object} presetOrConfig A named zoom preset or a `timeAxis` config
     * @returns {Neo.timeline.TimeAxis|null}
     */
    zoomTo(presetOrConfig) {
        this.#cascadeMotion?.end();
        let axis = super.zoomTo(presetOrConfig);
        this.syncDependencyLayer();
        return axis
    }
}

/**
 * Optional commit summary passed to a {@link Neo.gantt.Container.GanttScheduleService} `onCommit` listener so
 * attached charts can reuse compiled dependency routes when only non-bar task fields changed.
 * @typedef {Object} GanttScheduleCommit
 * @memberof Neo.gantt.Container
 * @property {String[]} changedTaskFields   Task field names written during the committed batch.
 * @property {Boolean}  dependenciesChanged True when any dependency link was added, removed, reordered, or modified.
 * @property {Boolean}  structureChanged    True when task membership, order, hierarchy, or visibility changed.
 */

/**
 * @typedef {Object} GanttScheduleService
 * @memberof Neo.gantt.Container
 * @property {Neo.gantt.TaskStore} [store] When supplied, must be the identical instance bound to the chart.
 * @property {Neo.gantt.DependencyStore} [dependencyStore] When supplied, must also match by identity.
 * @property {Function} [handlesTask] `handlesTask(key) => Boolean`. Return false to use the ordinary cascade.
 * @property {Function} [moveTask] `moveTask(key, changes) => GanttScheduleReceipt`. Receives the store key
 * and a normalized field patch. Apply accepted writes before returning a committed receipt.
 * @property {Function} [linkTasks] `linkTasks(edge) => Object`. Admits or refuses a link between the
 * resolved `fromId` and `toId`. The chart returns the service's result to the caller.
 * @property {Function} [unlinkTasks] `unlinkTasks(edge) => Object`. Removes the link record, or refuses to.
 * The chart returns the service's result to the caller.
 * @property {Function} [onCommit] `onCommit(listener) => unsubscribe`. Notify after a batch of writes
 * is committed, optionally passing a {@link Neo.gantt.Container.GanttScheduleCommit} descriptor, so every
 * attached chart refreshes its analysis and dependency overlay.
 * @property {Boolean} [isPublishing] Set while publishing such a batch to defer intermediate redraws
 * in charts subscribed through `onCommit`.
 * @property {Function} [onDecisionSettled] `onDecisionSettled(id, listener) => unsubscribe | null`.
 * Deliver the terminal receipt for that decision once. The originating chart publishes a committed
 * task change if the same service, stores and record still apply.
 */

/**
 * @typedef {Object} GanttScheduleReceipt
 * @memberof Neo.gantt.Container
 * @property {'committed'|'pending'|'refused'|'unchanged'} status Outcome of the proposed edit.
 * @property {Object} [updates] Committed fields of the edited task, keyed by model field.
 * @property {Object} [previous] Previous values for the fields in `updates`.
 * @property {Object[]} [cascaded] Changed successors as `{taskId, changes, previous}`.
 * @property {String[]} [cycles] Dependency identifiers reported by the service.
 * @property {Object} [pending] Deferred decision. Its `id` is passed to `onDecisionSettled`.
 * @property {String|Number} [pending.id] Token for this pending decision.
 * @property {String|Number} [taskId] Originating task key on a settled receipt, if supplied.
 * @property {String} [action] Originating command on a settled receipt, e.g. `moveTask`.
 * @property {String} [message] Explanation the task editor can display after a refusal.
 * @property {Array<Error|String>} [notificationErrors] Observer errors reported after a committed service edit.
 */

/**
 * What {@link Neo.gantt.Container#resolveTaskDates} read from an edit, for {@link Neo.gantt.Container#fitTaskToWorkingTime}
 * and {@link Neo.gantt.Container#clampTaskToAxis}.
 * @typedef {Object} GanttSpanRequest
 * @memberof Neo.gantt.Container
 * @property {Neo.timeline.TimeAxis|null} axis          The chart's time axis
 * @property {Boolean}                    hasEndInput   True when the edit asks for an end
 * @property {Boolean}                    hasStartInput True when the edit asks for a start
 * @property {Boolean}                    isEndResize   True when a working-time edit moves the end alone
 * @property {Boolean}                    isMilestone   True for a milestone
 * @property {Boolean}                    isStartResize True when a working-time edit moves the start alone
 * @property {Object}                     meta          The edit's gesture source, resize edge and switches
 * @property {Number}                     minMs         The task's minimum duration
 * @property {Number[]}                   prevSpan      The task's `[startMs, endMs]` before the edit
 * @property {Neo.data.Model}             record        The edited task, for a policy that differs per task
 * @property {Boolean}                    useWorking    True when durations count working time
 */

/**
 * The edit {@link Neo.gantt.Container#moveTask} builds once and hands to each of its steps.
 * @typedef {Object} GanttTaskEdit
 * @memberof Neo.gantt.Container
 * @property {Neo.timeline.TimeAxis|null} axis       The chart's time axis
 * @property {Object}                     changes    The requested changes, with further fields under `fields`
 * @property {String}                     endField   The task's end date field
 * @property {String}                     keyProp    The task store's key property
 * @property {Object}                     meta       The edit's gesture source, resize edge, and clamp and cascade switches
 * @property {String}                     pctField   The task's completion field
 * @property {Number[]}                   prevSpan   The task's `[startMs, endMs]` before the edit
 * @property {Neo.data.Model}             record     The edited task
 * @property {String}                     startField The task's start date field
 * @property {String}                     titleField The task's title field
 * @property {Boolean}                    useWorking True when durations count working time
 */

/**
 * Fires once after a task edit and its dependent changes have been applied.
 * @event taskChange
 * @memberof Neo.gantt.Container
 * @instance
 * @param {Object}             data
 * @param {Neo.data.Model}     data.record       Edited task.
 * @param {Object}             data.changes      Changed primary fields. `updates` is an alias for this object.
 * @param {Object}             data.updates      Changed primary fields.
 * @param {Object}             data.previous     Previous values of those fields.
 * @param {Object[]}           data.cascaded     Successors with their `record`, `changes` and `previous` fields.
 * @param {Object}             data.changesById  All changed fields indexed by task store key.
 * @param {Object}             data.previousById Previous values indexed by the same keys.
 * @param {String[]}           data.cycles       Dependency identifiers encountered in cycles during this edit.
 * @param {Date}               data.startDate    Resulting start of the edited task.
 * @param {Date}               data.endDate      Resulting end of the edited task.
 * @param {String}             data.action       Edit action, e.g. `move` or `resize`.
 * @param {String}             data.changeSource Origin of the edit, e.g. `api`, `editor` or `keyboard`.
 * @param {String}             data.source       The sender's component id.
 * @param {'start'|'end'|null} data.resizeEdge   The edge moved for a resize.
 * @param {String|Number}      data.resourceId   The task's `resourceId` after the edit, if its model has one.
 */

/**
 * Fires when the ordinary cascade encounters a cycle reachable from the edited task.
 * @event dependencyCycle
 * @memberof Neo.gantt.Container
 * @instance
 * @param {Object}         data
 * @param {Neo.data.Model} data.record The task whose edit started the cascade.
 * @param {String[]}       data.cycles Identifiers of the dependency edges reported by the cascade.
 */

/**
 * Fires when a pointer or keyboard edit receives a service outcome other than a commit.
 * The task editor instead receives the receipt directly from `commitTimelineEdit`.
 * @event scheduleResult
 * @memberof Neo.gantt.Container
 * @instance
 * @param {Object}                                   data
 * @param {Neo.data.Model}                           data.record The task whose edit was attempted.
 * @param {Neo.gantt.Container.GanttScheduleReceipt} data.result The service outcome.
 */

export default Neo.setupClass(Container);
