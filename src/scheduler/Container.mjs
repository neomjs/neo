import Catalog                from '../localization/Catalog.mjs';
import ClassSystemUtil        from '../util/ClassSystem.mjs';
import EventEditor            from '../timeline/EventEditor.mjs';
import EventSelection         from './EventSelection.mjs';
import EventStore             from '../timeline/store/Events.mjs';
import GridContainer          from '../grid/Container.mjs';
import KeyboardNavigation     from '../timeline/KeyboardNavigation.mjs';
import SchedulerEventDragZone from './EventDragZone.mjs';
import TimeAxis               from '../timeline/TimeAxis.mjs';
import TimelineColumn         from '../timeline/Column.mjs';

const MS_PER_MINUTE = 60_000;

/**
 * @summary Resource-by-time scheduler (`Neo.scheduler.Container`) built on the multi-body `Neo.grid.Container` and shared timeline track.
 * @description Combines locked-start resource columns (`resourceColumns`) with a single `center`-region
 * {@link Neo.timeline.Column} (`ntype: 'timeline-header'`) spanning `timeAxis.totalSize`:
 *
 * 1. **Records as the truth:** Resources live in `store` (`Neo.data.Store`) and events live in `eventStore`
 *    ({@link Neo.timeline.store.Events}). Every event mutation — pointer drag move, start/end handle resize,
 *    explicit keyboard rescheduling (`Ctrl+ArrowLeft/Right`, `Ctrl+Shift+ArrowLeft/Right`), or programmatic /
 *    Neural Link invocation — commits through the single writer {@link #moveEvent}, which validates and clamps
 *    `[startDate, endDate]`, applies one reactive `record.set(updates)` + `eventStore.doSort()`, and fires
 *    `eventChange`.
 * 2. **Cancel-safe pointer drag & resize:** Wires a single {@link Neo.scheduler.EventDragZone} (`barDraggable`)
 *    over `.neo-timeline-bar` and `.neo-resizable-start` / `.neo-resizable-end` handles. The zone owns its
 *    gesture end to end (`DragZone#dragStart` handshake via `getMainThreadConfigs()`, `DomEvent` routing by
 *    `dragZoneId`, cross-resource row hit-testing via {@link Neo.scheduler.EventDragZone#resolveTarget}, and
 *    drop commit through {@link #moveEvent}), aborting without mutating `eventRecord` on `Escape` (`drag:cancel`).
 * 3. **Buffered 2D virtualization:** Vertical row recycling comes from `Neo.grid.Body` and horizontal bar/tick
 *    windowing comes from {@link Neo.timeline.Column} and {@link Neo.timeline.TimeAxisHeader}
 *    (`[scrollLeft - bufferPx, scrollLeft + effectiveViewportWidth + bufferPx]`).
 *
 * @class Neo.scheduler.Container
 * @extends Neo.grid.Container
 * @see Neo.timeline.Column
 * @see Neo.timeline.TimeAxis
 * @see Neo.timeline.TimeAxisHeader
 * @see Neo.scheduler.EventDragZone
 * @see Neo.timeline.store.Events
 */
class Container extends GridContainer {
    static i18n = {
        'neo.scheduler.keyboard.entry': {
            context: 'Keyboard instructions for entering a timeline from grid row selection',
            default: 'Use arrow keys to select a row, Enter to enter its timeline. Escape returns here.'
        },
        'neo.scheduler.keyboard.bar': {
            context: 'Keyboard instructions for a non-editable timeline bar',
            default: 'Arrow keys navigate bookings. Escape returns to row navigation.'
        },
        'neo.scheduler.keyboard.move': {
            context: 'Keyboard instructions for explicitly moving a timeline bar without a dialog',
            default: 'If available, Control+Left or Right moves immediately.'
        },
        'neo.scheduler.keyboard.resize': {
            context: 'Keyboard instruction for explicitly resizing a timeline bar',
            default: 'If available, Control+Shift+Left or Right resizes immediately.'
        },
        'neo.scheduler.keyboard.edit': {
            context: 'Keyboard instructions for explicitly editing and moving a timeline bar',
            default: 'Enter or Space opens the editor.'
        },
        'neo.scheduler.keyboard.menu': {
            context: 'Keyboard instruction for the snap edit command menu',
            default: 'Enter or Space opens scheduling commands.'
        }
    }

    /**
     * Built-in zoom scale presets consumed by {@link #zoomTo}.
     * @member {Object} zoomPresets
     * @static
     */
    static zoomPresets = {
        hour: {
            majorTickStep: 1,
            majorTickUnit: 'day',
            pxPerMinute  : 1.5,
            snapMinutes  : 15,
            tickStep     : 2,
            tickUnit     : 'hour'
        },
        day: {
            majorTickStep: 1,
            majorTickUnit: 'day',
            pxPerMinute  : 0.5,
            snapMinutes  : 30,
            tickStep     : 6,
            tickUnit     : 'hour'
        },
        week: {
            majorTickStep: 1,
            majorTickUnit: 'week',
            pxPerMinute  : 0.15,
            snapMinutes  : 60,
            tickStep     : 1,
            tickUnit     : 'day'
        }
    }

    /**
     * Declarative relay descriptors for container-level timeline configs forwarded to
     * {@link #timelineColumn}, its {@link Neo.timeline.TimeAxisHeader}, and/or {@link #eventDragZone}.
     * The base class installs hooks for its own keys at module load. Subclasses can override those
     * descriptors and supply their own `afterSet<Config>` hook for additional keys.
     * @member {Object} timelineRelays
     * @static
     */
    static timelineRelays = {
        barCls                          : {column: 'barCls',           refreshRows: true},
        barMarginPct                    : {column: 'barMarginPct',     refreshRows: true},
        barRenderer                     : {column: 'barRenderer',      refreshRows: true},
        bufferPx                        : {column: 'bufferPx'},
        enableResizingAcrossOppositeEdge: {always: true,               dragZone: 'enableResizingAcrossOppositeEdge'},
        endDateField                    : {column: 'endDateField',     refreshRows: true},
        eventStore                      : {always: true,               column: 'eventStore', dragZone: 'store'},
        majorFormatter                  : {column: 'majorFormatter',   header: 'majorFormatter'},
        majorTickStep                   : {column: 'majorTickStep',    header: 'majorTickStep'},
        majorTickUnit                   : {column: 'majorTickUnit',    header: 'majorTickUnit'},
        minBarWidthPx                   : {column: 'minBarWidthPx',    refreshRows: true},
        minimumDuration                 : {always: true,               dragZone: 'minimumDuration'},
        minorFormatter                  : {column: 'minorFormatter',   header: 'minorFormatter'},
        percentDoneField                : {column: 'percentDoneField', refreshRows: true},
        resizableBars                   : {column: 'resizableBars',    refreshRows: true},
        resourceIdField                 : {column: 'resourceIdField',  refreshRows: true},
        showNonWorkingTime              : {always: true,               column: 'showNonWorkingTime', header: 'showNonWorkingTime', refreshRows: true},
        startDateField                  : {column: 'startDateField',   refreshRows: true},
        timeAxis                        : {always: true,               column: 'timeAxis',   dragZone: 'axis'},
        timelineDataField               : {column: 'dataField'},
        timelineText                    : {column: 'text',             header: 'text'},
        titleField                      : {column: 'titleField',       refreshRows: true},
        viewportWidth                   : {column: 'viewportWidth'}
    }

    static config = {
        /**
         * @member {String} className='Neo.scheduler.Container'
         * @protected
         */
        className: 'Neo.scheduler.Container',
        /**
         * @member {String} ntype='scheduler'
         * @protected
         */
        ntype: 'scheduler',
        /**
         * Optional extra CSS class(es) added to each `.neo-timeline-bar` node.
         * @member {String|String[]|null} barCls_=null
         * @reactive
         */
        barCls_: null,
        /**
         * Enables interactive pointer drag-move and edge-resize of `.neo-timeline-bar` elements via {@link #eventDragZone}.
         * @member {Boolean} barDraggable_=true
         * @reactive
         */
        barDraggable_: true,
        /**
         * Config overrides or a replacement module for the optional snap-edit command menu.
         * @member {Object|null} barEditMenuConfig=null
         */
        barEditMenuConfig: null,
        /**
         * Vertical padding percentage (`0..45`) left above and below packed bars inside a row cell.
         * @member {Number} barMarginPct_=8
         * @reactive
         */
        barMarginPct_: 8,
        /**
         * Optional custom hook `(barDescriptor, context) => Object|String|null` forwarded to {@link Neo.timeline.Column}.
         * @member {Function|null} barRenderer_=null
         * @reactive
         */
        barRenderer_: null,
        /**
         * @member {String[]} baseCls=['neo-scheduler','neo-grid-container']
         * @protected
         */
        baseCls: ['neo-scheduler', 'neo-grid-container'],
        /**
         * Horizontal overscan buffer in pixels on each side of the visible center viewport.
         * @member {Number} bufferPx_=400
         * @reactive
         */
        bufferPx_: 400,
        /**
         * Enables opening the shared {@link Neo.timeline.EventEditor} dialog on bar double-click,
         * focused `Enter`, or {@link #openEventEditor}.
         * @member {Boolean} editable_=true
         * @reactive
         */
        editable_: true,
        /**
         * Optional config overrides passed when creating the shared {@link #eventEditor}.
         * @member {Object|null} editorConfig=null
         */
        editorConfig: null,
        /**
         * Allow resizing past the opposite edge to flip start and end dates while honoring `minimumDuration`.
         * @member {Boolean} enableResizingAcrossOppositeEdge_=true
         * @reactive
         */
        enableResizingAcrossOppositeEdge_: true,
        /**
         * Field name on event records holding the end date.
         * @member {String} endDateField_='endDate'
         * @reactive
         */
        endDateField_: 'endDate',
        /**
         * Config overrides passed when creating {@link #eventDragZone}.
         * @member {Object|null} eventDragZoneConfig=null
         */
        eventDragZoneConfig: null,
        /**
         * The {@link Neo.timeline.store.Events} holding scheduled event records across resources.
         * @member {Neo.timeline.store.Events|Object|null} eventStore_=null
         * @reactive
         */
        eventStore_: null,
        /**
         * Enables explicit keyboard move and resize commands. Null follows editable (the safe default).
         * A pointer-editable application with its own editor may explicitly opt into the keyboard commands.
         * @member {Boolean|null} keyboardEditable_=null
         * @reactive
         */
        keyboardEditable_: null,
        /**
         * Config overrides or a replacement module for the logical timeline navigation owner.
         * @member {Object|null} keyboardNavigationConfig=null
         */
        keyboardNavigationConfig: null,
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * Optional formatter `(tick, timeAxis) => String` forwarded to `TimeAxisHeader`.
         * @member {Function|null} majorFormatter_=null
         * @reactive
         */
        majorFormatter_: null,
        /**
         * Step multiplier for the major header row forwarded to `TimeAxisHeader`.
         * @member {Number} majorTickStep_=1
         * @reactive
         */
        majorTickStep_: 1,
        /**
         * Explicit unit for the major header row forwarded to `TimeAxisHeader`.
         * @member {String|null} majorTickUnit_=null
         * @reactive
         */
        majorTickUnit_: null,
        /**
         * Minimum rendered bar width in pixels so short events remain visible and grabbable.
         * @member {Number} minBarWidthPx_=4
         * @reactive
         */
        minBarWidthPx_: 4,
        /**
         * Minimum allowed event duration in minutes (`>= 1`) during drag-resize, keyboard resize, and {@link #moveEvent},
         * which clamp to it. The editor refuses a range below it ({@link #commitTimelineEdit}).
         * @member {Number} minimumDuration_=15
         * @reactive
         */
        minimumDuration_: 15,
        /**
         * Optional formatter `(tick, timeAxis) => String` forwarded to `TimeAxisHeader`.
         * @member {Function|null} minorFormatter_=null
         * @reactive
         */
        minorFormatter_: null,
        /**
         * @member {Neo.core.Base[]} mixins
         */
        mixins: [EventSelection],
        /**
         * Field name on event records holding completion percentage (`0..100`).
         * @member {String} percentDoneField_='percentDone'
         * @reactive
         */
        percentDoneField_: 'percentDone',
        /**
         * When `true`, renders `.neo-resizable-start` and `.neo-resizable-end` handles inside each bar.
         * @member {Boolean} resizableBars_=true
         * @reactive
         */
        resizableBars_: true,
        /**
         * Column descriptors for the resource table (locked `'start'` by default unless a column specifies `locked`).
         * @member {Object[]} resourceColumns_=[{dataField:'name',text:'Resource',width:200,locked:'start'}]
         * @reactive
         */
        resourceColumns_: [
            {dataField: 'name', text: 'Resource', width: 200, locked: 'start'}
        ],
        /**
         * Field or key property on resource row records used to look up events in `eventStore`.
         * @member {String} resourceIdField_='id'
         * @reactive
         */
        resourceIdField_: 'id',
        /**
         * Default row height in pixels for resource timeline rows.
         * @member {Number} rowHeight=48
         * @reactive
         */
        rowHeight: 48,
        /**
         * When `true`, renders `.neo-timeline-non-working` shading bands in both {@link #timelineColumn}
         * and its {@link Neo.timeline.TimeAxisHeader}.
         * @member {Boolean} showNonWorkingTime_=false
         * @reactive
         */
        showNonWorkingTime_: false,
        /**
         * Field name on event records holding the start date.
         * @member {String} startDateField_='startDate'
         * @reactive
         */
        startDateField_: 'startDate',
        /**
         * The {@link Neo.timeline.TimeAxis} instance driving horizontal bar coordinates, header ticks, and column width.
         * @member {Neo.timeline.TimeAxis|Object|null} timeAxis_=null
         * @reactive
         */
        timeAxis_: null,
        /**
         * Optional config overrides merged into the synthesized center {@link Neo.timeline.Column}.
         * @member {Object|null} timelineColumnConfig=null
         */
        timelineColumnConfig: null,
        /**
         * `dataField` identifier used for the center {@link Neo.timeline.Column}.
         * @member {String} timelineDataField_='timeline'
         * @reactive
         */
        timelineDataField_: 'timeline',
        /**
         * Header fallback label for the center {@link Neo.timeline.Column}.
         * @member {String} timelineText_='Timeline'
         * @reactive
         */
        timelineText_: 'Timeline',
        /**
         * Field name on event records holding the display title.
         * @member {String} titleField_='title'
         * @reactive
         */
        titleField_: 'title',
        /**
         * Initial center viewport width fallback in pixels before live body clip measurement completes.
         * @member {Number} viewportWidth_=1200
         * @reactive
         */
        viewportWidth_: 1200
    }

    /**
     * Active {@link Neo.scheduler.EventDragZone} instance managing bar move and edge resize gestures.
     * @member {Neo.scheduler.EventDragZone|null} eventDragZone=null
     */
    eventDragZone = null

    /**
     * Shared {@link Neo.timeline.EventEditor} dialog instance created lazily on first open and reused across bars.
     * @member {Neo.timeline.EventEditor|null} eventEditor=null
     */
    eventEditor = null

    /**
     * Cached horizontal RTL direction resolved from computed styles on mount, bar focus, drag start, or keyboard edit.
     * @member {Boolean} isRtlDirection=false
     * @protected
     */
    isRtlDirection = false

    /**
     * Serialized promise chain for async direction-checked keyboard bar move/resize steps.
     * @member {Promise|null} keyboardMoveQueue=null
     * @protected
     */
    keyboardMoveQueue = null

    /**
     * Synthesized center {@link Neo.timeline.Column} instance.
     * @member {Neo.timeline.Column|null} timelineColumn=null
     */
    timelineColumn = null

    /** A theme supplied at editor creation takes precedence for that editor's lifetime. */
    #editorInheritsTheme = false

    /** Axis instances constructed from this container's config. */
    #ownedAxes = new WeakSet()

    /** Event stores constructed from this container's config. */
    #ownedStores = new WeakSet()

    /** @member {Neo.timeline.KeyboardNavigation|null} keyboardNavigation=null */
    keyboardNavigation = null

    /**
     * @summary Installs the Scheduler's bar editing, drag and keyboard handlers.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.keyboardNavigation = Neo.create({module: KeyboardNavigation, owner: me, ...me.keyboardNavigationConfig});
        let root = me.view.getVdomRoot();
        root.tabIndex = 0;
        root['aria-description'] = me.t('neo.scheduler.keyboard.entry');

        me.addDomListeners([
            {click       : me.onBarClick,       delegate: '.neo-timeline-bar', scope: me},
            {mousedown   : me.onBarMouseDown,   delegate: '.neo-timeline-bar', scope: me},
            {dblclick    : me.onBarDoubleClick, delegate: '.neo-timeline-bar', scope: me},
            {'drag:start': me.onBarDragStart,   delegate: '.neo-timeline-bar', scope: me},
            {'drag:start': me.onBarDragStart,   delegate: '.neo-timeline-track.neo-draggable', scope: me},
            {focusin     : me.onBarFocusIn,     delegate: '.neo-timeline-bar', scope: me},
            {keydown     : me.onBarKeyDown,     delegate: '.neo-timeline-bar', scope: me},
            {keydown     : me.onSchedulerKeyDown, scope: me}
        ]);

        if (me.barDraggable) {
            me.ensureEventDragZone()
        }
    }

    /**
     * @summary Forwards `appName` to {@link #eventDragZone} and {@link #eventEditor}.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);
        let me = this;
        if (value && me.eventDragZone) me.eventDragZone.appName = value;
        if (value && me.eventEditor) me.eventEditor.appName = value
    }

    /**
     * @summary Creates or tears down {@link #eventDragZone} when `barDraggable` changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetBarDraggable(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            if (value) {
                me.ensureEventDragZone()
            } else {
                me.eventDragZone?.destroy();
                me.eventDragZone = null;
                me.keyboardNavigation?.closeEditMenu()
            }

            me.timelineColumn?.refreshMountedRows()
        }
    }

    /**
     * @summary Hides {@link #eventEditor} if open when `editable` is set to `false`.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetEditable(value, oldValue) {
        let me = this;
        me.keyboardNavigation?.closeEditMenu();
        if (!value && me.eventEditor && !me.eventEditor.hidden) me.eventEditor.hide();
        me.timelineColumn?.refreshMountedRows()
    }

    /**
     * @summary Relays a replacement store before releasing the previous owned store.
     * @param {Neo.timeline.store.Events|Object|null} value
     * @param {Neo.timeline.store.Events|Object|null} oldValue
     * @protected
     */
    afterSetEventStore(value, oldValue) {
        let me = this;

        me.bindEventSelection(value, oldValue);
        me.relayTimelineConfig('eventStore', value, oldValue);
        if (oldValue && oldValue !== value && me.#ownedStores.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Refreshes keyboard affordances when the focused bar edit policy changes.
     * @protected
     */
    afterSetKeyboardEditable() {
        this.keyboardNavigation?.closeEditMenu();
        this.timelineColumn?.refreshMountedRows()
    }

    /**
     * @summary Resolves the active writing direction once mounted so keyboard navigation mirrors in RTL.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        value ? this.syncRtlDirection() : this.keyboardNavigation?.closeEditMenu()
    }

    /**
     * @summary Rebuilds the grid columns when `resourceColumns` changes at runtime.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetResourceColumns(value, oldValue) {
        let me = this;
        if (oldValue !== undefined && me.configsApplied && me._columns) me.createColumns(null, me._columns)
    }

    /**
     * @summary Keeps the floating editor in its owner's theme unless the editor declares its own.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        let me = this, editor = me.eventEditor;
        if (me.#editorInheritsTheme && editor && !editor.isDestroyed) editor.theme = me.getTheme()
    }

    /**
     * @summary Relays a replacement axis before releasing the previous owned axis.
     * @param {Neo.timeline.TimeAxis|Object|null} value
     * @param {Neo.timeline.TimeAxis|Object|null} oldValue
     * @protected
     */
    afterSetTimeAxis(value, oldValue) {
        this.relayTimelineConfig('timeAxis', value, oldValue);
        if (oldValue && oldValue !== value && this.#ownedAxes.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Forwards `windowId` to {@link #eventDragZone} and {@link #eventEditor}.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);
        let me = this;
        me.keyboardNavigation?.closeEditMenu(true);
        if (me.eventDragZone) me.eventDragZone.windowId = value;
        if (me.eventEditor) me.eventEditor.windowId = value
    }

    /**
     * @summary Applies one horizontal keyboard move or end-edge resize step using the resolved writing direction.
     * @param {Object}                   data
     * @param {String|Number}            data.eventId  Event record id
     * @param {Boolean}                  data.isRtl    True when horizontal timeline runs right-to-left
     * @param {'ArrowLeft'|'ArrowRight'} data.key      Pressed arrow key
     * @param {Boolean}                  data.shiftKey True to resize `endDate` instead of shifting the event
     * @returns {Object|null}
     * @protected
     */
    applyBarKeyStep({eventId, isRtl, key, shiftKey}) {
        let me     = this,
            axis   = me.timeAxis,
            record = me.resolveEventRecord(eventId),
            deltaMs, direction, endMs, rtlSign, startMs, stepMinutes;

        if (!me.canKeyboardStep(record) || !axis) {
            return null
        }

        rtlSign     = isRtl ? -1 : 1;
        direction   = (key === 'ArrowRight' ? 1 : -1) * rtlSign;
        stepMinutes = Math.max(1, axis.snapMinutes || me.minimumDuration || 15);
        deltaMs     = direction * stepMinutes * MS_PER_MINUTE;
        startMs     = new Date(record[me.startDateField]).getTime();
        endMs       = new Date(record[me.endDateField]).getTime();

        if (shiftKey) {
            if (!me.resizableBars || record.milestone) {
                return null
            }

            return me.moveEvent(record, {
                endDate: new Date(endMs + deltaMs)
            }, {
                resizeEdge: 'end',
                source    : 'keyboard'
            })
        }

        return me.moveEvent(record, {
            endDate  : new Date(endMs + deltaMs),
            startDate: new Date(startMs + deltaMs)
        }, {
            source: 'keyboard'
        })
    }

    /**
     * @summary Coerces `eventStore` config objects into a {@link Neo.timeline.store.Events} instance.
     * @param {Neo.timeline.store.Events|Object|null} value
     * @returns {Neo.timeline.store.Events|null}
     * @protected
     */
    beforeSetEventStore(value) {
        if (!value) {
            return null
        }
        let store = ClassSystemUtil.beforeSetInstance(value, EventStore);
        if (store !== value) this.#ownedStores.add(store);
        return store
    }

    /**
     * @summary Coerces `timeAxis` config objects into a {@link Neo.timeline.TimeAxis} instance.
     * @param {Neo.timeline.TimeAxis|Object|null} value
     * @returns {Neo.timeline.TimeAxis|null}
     * @protected
     */
    beforeSetTimeAxis(value) {
        if (!value) {
            return null
        }
        let axis = ClassSystemUtil.beforeSetInstance(value, TimeAxis);
        if (axis !== value) this.#ownedAxes.add(axis);
        return axis
    }

    /**
     * @summary Assembles the locked and timeline column descriptors.
     * @param {Object[]|null} [extraColumns=null] Additional columns.
     * @returns {Object[]}
     * @protected
     */
    buildSchedulerColumns(extraColumns=null) {
        let
            me              = this,
            lockedColumns   = me.getTimelineLockedColumns(),
            resourceColumns = Array.isArray(lockedColumns) ? lockedColumns : [],
            columnClass     = me.getTimelineColumnClass(),
            built           = [];

        for (const col of resourceColumns) {
            if (col && typeof col === 'object') {
                built.push({
                    locked: 'start',
                    ...col
                })
            }
        }

        if (Array.isArray(extraColumns)) {
            for (const col of extraColumns) {
                if (
                    col &&
                    typeof col === 'object' &&
                    col.dataField !== me.timelineDataField &&
                    col.module !== TimelineColumn &&
                    col.module !== columnClass &&
                    !(col instanceof TimelineColumn) &&
                    !built.some(existing => existing.dataField === col.dataField)
                ) {
                    built.push({...col})
                }
            }
        }

        built.push({
            module            : columnClass,
            ntype             : 'timeline-header',
            barCls            : me.barCls,
            barMarginPct      : me.barMarginPct,
            barRenderer       : me.barRenderer,
            bufferPx          : me.bufferPx,
            dataField         : me.timelineDataField,
            endDateField      : me.endDateField,
            eventStore        : me.getTimelineColumnStore(),
            majorFormatter    : me.majorFormatter,
            majorTickStep     : me.majorTickStep,
            majorTickUnit     : me.majorTickUnit,
            managedKeyboard   : true,
            minBarWidthPx     : me.minBarWidthPx,
            minorFormatter    : me.minorFormatter,
            percentDoneField  : me.percentDoneField,
            resizableBars     : me.resizableBars,
            resourceIdField   : me.resourceIdField,
            showNonWorkingTime: me.showNonWorkingTime,
            startDateField    : me.startDateField,
            text              : me.timelineText,
            timeAxis          : me.timeAxis,
            titleField        : me.titleField,
            viewportWidth     : me.viewportWidth,
            ...me.timelineColumnConfig
        });

        return built
    }

    /**
     * @summary Reports whether the owner permits explicit keyboard move or resize commands.
     * @returns {Boolean}
     */
    canKeyboardEdit() {
        return this.keyboardEditable ?? this.editable
    }

    /**
     * @summary Reports whether an existing record may be moved by an explicit keyboard command.
     * @param {Neo.data.Model|null} record
     * @returns {Boolean}
     */
    canKeyboardStep(record) {
        return Boolean(record && this.barDraggable && this.canKeyboardEdit())
    }

    /**
     * @summary Commits an editor or drag gesture through the scheduler's single writer. The editor holds what the person
     * typed, so its range below {@link #getMinimumDurationMs} is refused where a gesture would be clamped.
     * @param {Neo.data.Model} record Current event record.
     * @param {Object} changes Requested changes.
     * @param {Object} [meta] Gesture metadata.
     * @returns {Object|Boolean} Applied changes, `{status: 'refused', message}` for an editor range below the minimum,
     * or false when the edit was not accepted.
     */
    commitTimelineEdit(record, changes, meta={}) {
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return false;

        let me = this;

        if (meta.source === 'editor') {
            let
                start   = changes[me.startDateField] ?? changes.startDate ?? record[me.startDateField],
                end     = changes[me.endDateField]   ?? changes.endDate   ?? record[me.endDateField],
                minutes = me.getMinimumDurationMs() / MS_PER_MINUTE;

            if (new Date(end) - new Date(start) < minutes * MS_PER_MINUTE) {
                return {status: 'refused', message: `The end must be at least ${minutes} minute${minutes === 1 ? '' : 's'} after the start`}
            }
        }

        return me.moveEvent(record, {...changes, fields: {...changes, ...changes.fields}}, meta) ?? false
    }

    /**
     * @summary Configures the floating preview for a bar gesture.
     * @param {Neo.timeline.draggable.EventDragZone} zone Gesture zone.
     * @param {Object} barNode Dragged bar VDOM.
     * @param {Neo.data.Model} record Dragged record.
     * @protected
     */
    configureEventDragPreview(zone, barNode, record) {
        let barClasses = Array.isArray(barNode.cls) ? barNode.cls : String(barNode.cls || '').split(/\s+/);
        zone.dragProxyConfig = {
            ...zone.dragProxyConfig,
            vdom: {
                cls : ['neo-scheduler-drag-preview', ...barClasses.filter(cls => cls.startsWith('neo-scheduler-bar-'))],
                text: String(record[this.titleField] ?? '')
            }
        }
    }

    /**
     * @summary Builds the combined resource + timeline column collection and caches {@link #timelineColumn}.
     * @param {Object[]|null} columns
     * @param {Neo.collection.Base|Object[]} [oldColumns=this._columns]
     * @returns {Neo.collection.Base}
     */
    createColumns(columns, oldColumns=this._columns) {
        let
            me         = this,
            built      = me.buildSchedulerColumns(columns),
            collection = super.createColumns(built, oldColumns);

        me.timelineColumn = collection?.get(me.timelineDataField) ||
            collection?.items?.find(col => col instanceof TimelineColumn) || null;

        return collection
    }

    /**
     * @summary Destroys {@link #eventEditor} and {@link #eventDragZone} before tearing down the grid container.
     * @param {...any} args
     */
    destroy(...args) {
        let me = this, axis = me.timeAxis, store = me.eventStore;
        me.unbindEventSelection(store);
        me.keyboardNavigation?.destroy();
        me.keyboardNavigation = null;
        me.eventEditor?.destroy();
        me.eventEditor        = null;
        me.eventDragZone?.destroy();
        me.setSilent({eventDragZone: null, keyboardMoveQueue: null, timelineColumn: null});
        super.destroy(...args);
        if (axis && me.#ownedAxes.has(axis)) axis.destroy();
        if (store && me.#ownedStores.has(store)) store.destroy()
    }

    /**
     * @summary Lazily instantiates and configures {@link #eventDragZone} ({@link Neo.scheduler.EventDragZone}).
     * @returns {Neo.scheduler.EventDragZone}
     */
    ensureEventDragZone() {
        let me = this;

        if (!me.eventDragZone || me.eventDragZone.isDestroyed) {
            me.eventDragZone = Neo.create({
                module                          : me.getEventDragZoneClass(),
                appName                         : me.appName,
                axis                            : me.timeAxis,
                dragElement                     : me.vdom,
                enableResizingAcrossOppositeEdge: me.enableResizingAcrossOppositeEdge,
                minimumDuration                 : me.minimumDuration,
                orientation                     : 'horizontal',
                owner                           : me,
                store                           : me.getTimelineRecordStore(),
                windowId                        : me.windowId,
                ...me.getEventDragZoneDefaults(),
                ...me.eventDragZoneConfig
            })
        } else {
            me.eventDragZone.set({
                appName                         : me.appName,
                axis                            : me.timeAxis,
                enableResizingAcrossOppositeEdge: me.enableResizingAcrossOppositeEdge,
                minimumDuration                 : me.minimumDuration,
                store                           : me.getTimelineRecordStore(),
                windowId                        : me.windowId
            })
        }

        return me.eventDragZone
    }

    /**
     * @summary Returns the container's shared {@link Neo.timeline.EventEditor} instance, creating it lazily on first access.
     * @returns {Neo.timeline.EventEditor}
     */
    ensureEventEditor() {
        let me = this;

        if (!me.eventEditor || me.eventEditor.isDestroyed) {
            let config = {...me.getDefaultEditorConfig(), ...me.editorConfig};
            me.eventEditor = Neo.create({
                module  : EventEditor,
                appName : me.appName,
                id      : `${me.id}__event-editor`,
                owner   : me,
                theme   : me.getTheme(),
                windowId: me.windowId,
                ...config
            });
            me.#editorInheritsTheme = !Object.hasOwn(config, 'theme')
        }

        return me.eventEditor
    }

    /**
     * @summary Extracts the `.neo-timeline-bar` node and optional resize handle edge (`'start' | 'end' | null`) from `path`.
     * @param {Object[]} [path=[]]
     * @returns {{barNode: Object|null, resizeEdge: ('start'|'end'|null), trackNode: Object|null}}
     * @protected
     */
    extractBarTarget(path=[]) {
        let barNode    = null,
            resizeEdge = null,
            trackNode  = null;

        for (const node of path) {
            let cls = Array.isArray(node?.cls)
                ? node.cls
                : typeof node?.cls === 'string'
                    ? node.cls.split(/\s+/)
                    : [];

            if (!resizeEdge) {
                if (cls.includes('neo-resizable-start')) {
                    resizeEdge = 'start'
                } else if (cls.includes('neo-resizable-end')) {
                    resizeEdge = 'end'
                }
            }

            if (!barNode && cls.includes('neo-timeline-bar')) {
                barNode = node
            }

            if (!trackNode && cls.includes('neo-timeline-track')) {
                trackNode = node
            }
        }

        return {barNode, resizeEdge, trackNode}
    }

    /**
     * @summary Finds the rendered `.neo-timeline-bar` VDOM node id for `eventId`, if currently mounted in a row.
     * @param {String|Number} eventId
     * @returns {String|null}
     * @protected
     */
    findBarId(eventId) {
        if (eventId === null || eventId === undefined) {
            return null
        }

        let
            column = this.timelineColumn,
            rows   = this.body?.items || [];

        for (const row of rows) {
            let barId = row?.record && column?.getBarNodeId?.(row.vdom, eventId);
            if (barId) {
                return barId
            }
        }

        return null
    }

    /**
     * @summary Returns gesture context when a bar gesture is enabled for this family.
     * @param {Neo.timeline.draggable.EventDragZone} zone Gesture zone.
     * @param {Object[]} path Pointer path.
     * @returns {Object|null}
     * @protected
     */
    getBarDragContext(zone, path) { return this.barDraggable ? {} : null }

    /**
     * @summary Resolves the horizontal track origin in viewport pixels for a timeline bar or empty-track gesture.
     * @param {Object}              [data={}]
     * @param {Object|null}         [data.barNode=null]   Dragged bar VDOM node, if dragging an existing bar
     * @param {Neo.data.Model|null} [data.record=null]    Event or task record associated with the gesture
     * @param {Boolean}             [data.rtl=false]      True when resolving the right-edge origin in RTL mode
     * @param {Object|null}         [data.trackNode=null] Owning track VDOM node
     * @returns {Number}
     * @protected
     */
    getBarTrackOrigin({barNode=null, record=null, rtl=false, trackNode=null}={}) {
        let me = this;

        if (rtl) {
            if (Number.isFinite(trackNode?.rect?.right)) {
                return trackNode.rect.right
            }

            if (Number.isFinite(trackNode?.rect?.left) && Number.isFinite(trackNode?.rect?.width)) {
                return trackNode.rect.left + trackNode.rect.width
            }

            if (Number.isFinite(barNode?.rect?.right)) {
                return barNode.rect.right + me.timeAxis.dateToOffset(record[me.startDateField])
            }

            if (Number.isFinite(barNode?.rect?.left) && Number.isFinite(barNode?.rect?.width)) {
                return barNode.rect.left + barNode.rect.width + me.timeAxis.dateToOffset(record[me.startDateField])
            }

            return 0
        }

        if (Number.isFinite(trackNode?.rect?.left)) {
            return trackNode.rect.left
        }

        if (Number.isFinite(trackNode?.rect?.x)) {
            return trackNode.rect.x
        }

        if (Number.isFinite(barNode?.rect?.left)) {
            return barNode.rect.left - me.timeAxis.dateToOffset(record[me.startDateField])
        }

        return 0
    }

    /**
     * @summary Default config overrides for {@link #eventEditor} per container subclass.
     * @returns {Object}
     * @protected
     */
    getDefaultEditorConfig() {
        return {
            showResourceField: Boolean(this.eventStore)
        }
    }

    /**
     * @summary Returns the gesture zone class used by this family.
     * @returns {Function}
     * @protected
     */
    getEventDragZoneClass() { return SchedulerEventDragZone }

    /**
     * @summary Returns the family defaults used when creating its gesture zone.
     * @returns {Object}
     * @protected
     */
    getEventDragZoneDefaults() { return {useProxy: true, moveInMainThread: false} }

    /**
     * @summary The shortest an event may last: {@link #minimumDuration}, else the axis' `snapMinutes`, else 15 minutes.
     * @returns {Number} Milliseconds
     */
    getMinimumDurationMs() {
        return Math.max(1, this.minimumDuration || this.timeAxis?.snapMinutes || 15) * MS_PER_MINUTE
    }

    /**
     * @summary Returns events for a resource intersecting the given range, or the axis range by default.
     * @param {String|Number} resourceId
     * @param {Date|String|Number|null} [start=null]
     * @param {Date|String|Number|null} [end=null]
     * @returns {Neo.data.Model[]}
     */
    getResourceEvents(resourceId, start=null, end=null) {
        let me                                  = this,
            {eventStore: store, timeAxis: axis} = me;

        if (!store) return [];
        if (typeof store.getResourceEvents === 'function') {
            return store.getResourceEvents(resourceId, start, end)
        }

        let from = start ?? axis?.start,
            to   = end   ?? axis?.end;

        if (from == null || to == null) return [];

        if (resourceId != null && typeof store.getRangeRecords === 'function' &&
            store.getRangeRecords !== EventStore.prototype.getRangeRecords) {
            return store.getRangeRecords(from, to, resourceId)
        }

        if (me.startDateField === 'startDate' && me.endDateField === 'endDate' && resourceId != null) {
            return typeof store.getRangeRecords === 'function'
                ? store.getRangeRecords(from, to, resourceId)
                : EventStore.getRangeRecords(store, from, to, resourceId)
        }

        let fromMs = new Date(from).getTime(),
            toMs   = new Date(to).getTime(),
            result = [];

        for (let i = 0; i < store.getCount(); i++) {
            let record = store.getAt(i);
            if (record && EventStore.sameResourceId(record.resourceId, resourceId) &&
                EventStore.intersectsRange(new Date(record[me.startDateField]).getTime(),
                    new Date(record[me.endDateField]).getTime(), fromMs, toMs)) {
                result.push(record)
            }
        }
        return result
    }

    /**
     * @summary Returns the timeline column class used by this family.
     * @returns {Function}
     * @protected
     */
    getTimelineColumnClass() { return TimelineColumn }

    /**
     * @summary Returns the event store projected by the timeline column.
     * @returns {Neo.data.Store|null}
     * @protected
     */
    getTimelineColumnStore() { return this.eventStore }

    /**
     * @summary Returns the descriptors for the locked resource columns.
     * @returns {Object[]}
     * @protected
     */
    getTimelineLockedColumns() { return this.resourceColumns }

    /**
     * @summary Returns the store whose records the timeline edits.
     * @returns {Neo.data.Store|null}
     * @protected
     */
    getTimelineRecordStore() { return this.eventStore }

    /**
     * @summary Single writer for rescheduling, reassigning, or editing an event record (`drag`, `resize`, `keyboard`,
     * `EventEditor`, or programmatic/NL API). Validates and clamps `[startDate, endDate]` against {@link #timeAxis} and
     * {@link #minimumDuration} (the editor is refused below the minimum first, in {@link #commitTimelineEdit}), merges
     * any extra `fields` into one reactive `record.set(updates)` (running `eventStore.doSort()` only when
     * `eventStore.sorters?.length > 0`), and fires `eventChange`. Returns `null` when nothing changed.
     * @param {Neo.data.Model|Object|String|Number} eventIdOrRecord Record instance, record key, or single-object options `{record|key|eventId, startDate, endDate, resourceId, percentDone, title, fields, meta}`
     * @param {Object} [changes={}] Accepts `startDate` (or `[startDateField]`), `endDate` (or `[endDateField]`),
     * `resourceId`, `percentDone` (or `[percentDoneField]`), `title` (or `[titleField]`), and `fields` (plain object of extra model fields; `keyProperty` is refused)
     * @param {Date|String|Number} [changes.startDate]
     * @param {Date|String|Number} [changes.endDate]
     * @param {String|Number} [changes.resourceId]
     * @param {Number} [changes.percentDone]
     * @param {String} [changes.title]
     * @param {Object} [changes.fields]
     * @param {Object} [meta={}]
     * @param {String} [meta.action]
     * @param {Boolean} [meta.clamp=true]
     * @param {String|null} [meta.resizeEdge=null]
     * @param {String} [meta.source='api'] Edit origin delivered as `eventChange.changeSource`; the event's `source` is the sender id.
     * @returns {Object|null} The applied `updates` object, or `null` if no-op/invalid
     */
    moveEvent(eventIdOrRecord, changes={}, meta={}) {
        ({eventIdOrRecord, changes, meta} = this.normalizeMoveEventArgs(eventIdOrRecord, changes, meta, arguments.length));

        let
            me     = this,
            record = me.resolveEventRecord(eventIdOrRecord);

        if (!record || !changes || typeof changes !== 'object') {
            return null
        }

        let
            axis       = me.timeAxis,
            startField = me.startDateField   || 'startDate',
            endField   = me.endDateField     || 'endDate',
            pctField   = me.percentDoneField || 'percentDone',
            titleField = me.titleField       || 'title',
            keyProp    = me.eventStore?.keyProperty || me.store?.keyProperty || 'id',
            rawFields  = changes.fields && typeof changes.fields === 'object' && !Array.isArray(changes.fields)
                ? changes.fields
                : {},
            rawPrevStart  = record[startField],
            rawPrevEnd    = record[endField],
            prevStartMs   = rawPrevStart instanceof Date ? rawPrevStart.getTime() : new Date(rawPrevStart).getTime(),
            prevEndMs     = rawPrevEnd   instanceof Date ? rawPrevEnd.getTime()   : new Date(rawPrevEnd).getTime(),
            prevResource  = record.resourceId,
            rawStartInput = changes.startDate !== undefined ? changes.startDate : changes[startField],
            rawEndInput   = changes.endDate   !== undefined ? changes.endDate   : changes[endField],
            hasStartInput = rawStartInput !== undefined && rawStartInput !== null,
            hasEndInput   = rawEndInput   !== undefined && rawEndInput   !== null,
            toMs          = val => {
                if (val instanceof Date) {
                    return val.getTime()
                }
                if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
                    return (axis || TimeAxis).parseDayKey(val.trim()).getTime()
                }
                return new Date(val).getTime()
            };

        let startMs = hasStartInput ? toMs(rawStartInput) : prevStartMs,
            endMs   = hasEndInput   ? toMs(rawEndInput)   : prevEndMs;

        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
            return null
        }

        let minMs = me.getMinimumDurationMs();

        if (hasStartInput || hasEndInput) {
            if (axis && meta.clamp !== false) {
                let
                    axisStartMs = axis.start.getTime(),
                    axisEndMs   = axis.end.getTime(),
                    durationMs  = Math.max(minMs, endMs - startMs);

                if (hasStartInput && hasEndInput && meta.source !== 'resize') {
                    startMs = Math.max(axisStartMs, Math.min(startMs, axisEndMs - durationMs));
                    endMs   = Math.min(axisEndMs, startMs + durationMs)
                } else if (hasStartInput && !hasEndInput) {
                    endMs   = Math.min(axisEndMs, prevEndMs);
                    startMs = Math.max(axisStartMs, Math.min(startMs, endMs - minMs))
                } else if (!hasStartInput && hasEndInput) {
                    startMs = Math.max(axisStartMs, prevStartMs);
                    endMs   = Math.min(axisEndMs, Math.max(endMs, startMs + minMs))
                }
            } else if (endMs < startMs + minMs) {
                endMs = startMs + minMs
            }
        }

        let
            nextStart     = new Date(startMs),
            nextEnd       = new Date(endMs),
            nextResource  = changes.resourceId !== undefined ? changes.resourceId : prevResource,
            updates       = {},
            forbiddenKeys = new Set([
                'id', keyProp, 'endDate', 'eventId', 'fields', 'key', 'meta', 'record', 'resourceId', 'startDate', 'taskId',
                startField, endField
            ]);

        if (startMs !== prevStartMs) {
            updates[startField] = nextStart
        }

        if (endMs !== prevEndMs) {
            updates[endField] = nextEnd
        }

        if (nextResource !== undefined && !EventStore.sameResourceId(nextResource, prevResource)) {
            updates.resourceId = nextResource
        }

        let
            rawPctInput   = changes.percentDone !== undefined ? changes.percentDone : changes[pctField] !== undefined ? changes[pctField] : rawFields.percentDone !== undefined ? rawFields.percentDone : rawFields[pctField],
            rawTitleInput = changes.title       !== undefined ? changes.title       : changes[titleField] !== undefined ? changes[titleField] : rawFields.title !== undefined ? rawFields.title : rawFields[titleField];

        if (rawPctInput !== undefined) {
            let
                prevPct    = record[pctField] ?? 0,
                clampedPct = rawPctInput === null ? 0 : Math.min(100, Math.max(0, Number(rawPctInput) || 0));

            if (clampedPct !== prevPct) {
                updates[pctField] = clampedPct
            }
        }

        if (rawTitleInput !== undefined) {
            let prevTitle = record[titleField];
            if (rawTitleInput !== prevTitle) {
                updates[titleField] = rawTitleInput
            }
        }

        for (const [fieldKey, fieldVal] of Object.entries(rawFields)) {
            if (
                forbiddenKeys.has(fieldKey) ||
                fieldKey === pctField ||
                fieldKey === 'percentDone' ||
                fieldKey === titleField ||
                fieldKey === 'title' ||
                fieldVal === undefined
            ) {
                continue
            }

            if (fieldVal !== record[fieldKey]) {
                updates[fieldKey] = fieldVal
            }
        }

        if (Object.keys(updates).length === 0) {
            return null
        }

        let previous = {};
        for (const key of Object.keys(updates)) {
            let val = record[key];
            previous[key] = val instanceof Date ? new Date(val.getTime()) : val
        }

        record.set(updates);

        if (me.eventStore?.sorters?.length > 0) {
            me.eventStore.doSort()
        }

        let action = meta.action || (meta.resizeEdge ? 'resize' : 'move');

        me.fire('eventChange', {
            action,
            changeSource: meta.source || 'api',
            changes     : updates,
            endDate     : nextEnd,
            previous,
            record,
            resizeEdge  : meta.resizeEdge || null,
            resourceId  : nextResource,
            startDate   : nextStart,
            updates
        });

        return updates
    }

    /**
     * @summary Normalizes single-object `{record|key|eventId, ...changes, meta}` arguments into
     * `{eventIdOrRecord, changes, meta}` for {@link #moveEvent} and subclass overrides.
     * @param {Neo.data.Model|Object|String|Number} eventIdOrRecord
     * @param {Object} [changes={}]
     * @param {Object} [meta={}]
     * @param {Number} [argCount=arguments.length]
     * @returns {{eventIdOrRecord: *, changes: Object, meta: Object}}
     * @protected
     */
    normalizeMoveEventArgs(eventIdOrRecord, changes={}, meta={}, argCount=arguments.length, idField='eventId') {
        if (
            argCount === 1 &&
            eventIdOrRecord &&
            typeof eventIdOrRecord === 'object' &&
            !eventIdOrRecord.isModel &&
            (
                eventIdOrRecord.record  !== undefined ||
                eventIdOrRecord.key     !== undefined ||
                eventIdOrRecord[idField] !== undefined
            )
        ) {
            let {record: optRecord, key, [idField]: id, meta: optMeta, ...rest} = eventIdOrRecord;
            eventIdOrRecord = optRecord ?? key ?? id;
            changes         = rest;
            meta            = optMeta || {}
        }

        return {eventIdOrRecord, changes, meta}
    }

    /**
     * @summary Opens the shared {@link #eventEditor} when a `.neo-timeline-bar` is double-clicked and {@link #editable} is `true`.
     * @param {Object} [data={}]
     * @returns {Neo.timeline.EventEditor|null}
     * @protected
     */
    onBarDoubleClick(data={}) {
        let me = this;

        if (!me.editable) {
            return null
        }

        let
            {barNode, resizeEdge} = me.extractBarTarget(data.path || data.targetPath || []),
            eventId               = barNode?.data?.eventId ?? data.target?.data?.eventId;

        if (resizeEdge || (eventId === undefined || eventId === null)) {
            return null
        }

        return me.openEventEditor(eventId, barNode?.id || data.target?.id || null)
    }

    /**
     * @summary Handles delegated drag starts on timeline bars and resize handles.
     * @param {Object} [data={}] Pointer event data.
     * @returns {Promise|undefined}
     * @protected
     */
    onBarDragStart(data={}) {
        let me = this,
            axis, barNode, clientX, endDate, endVal, eventId, gesture, isRtl, left, offset, origin, path, record,
            resizeEdge, rowComp, rowId, seed, startDate, startVal, trackCls, trackNode, width, zone;

        if ((!me.barDraggable && !me.eventDragZone) || !me.timeAxis || !me.getTimelineRecordStore()) {
            return
        }

        me.barDragged = true;
        path                             = data.path || data.targetPath || [];
        ({barNode, resizeEdge, trackNode} = me.extractBarTarget(path));
        eventId                          = barNode?.data?.eventId;
        record                           = me.resolveEventRecord(eventId);

        // Empty neo-draggable track may continue (seed+resize-create follows in later edits)
        if (!barNode) {
            trackCls = Array.isArray(trackNode?.cls) ? trackNode.cls : String(trackNode?.cls || '').split(/\s+/);

            if (!trackNode || !trackCls.includes('neo-draggable')) {
                return
            }
        } else if (!record || (resizeEdge && !me.resizableBars)) {
            return
        }

        // Resolve the unscheduled task from the empty neo-draggable track
        // Seed only after the gesture is confirmed (below), so a missing gesture cannot leave dates.
        if (!barNode && !record) {
            rowId   = typeof trackNode.id === 'string' && trackNode.id.endsWith('__track')
                ? trackNode.id.slice(0, -'__track'.length)
                : null;
            rowComp = rowId && globalThis.Neo?.getComponent?.(rowId);
            record  = me.resolveEventRecord(rowComp?.record ?? rowComp?.data?.record);

            if (!record) {
                return
            }
        }

        // Empty-track drag-create is only for eligible unscheduled Gantt tasks.
        if (!barNode) {
            startVal = record[me.startDateField] ?? record.get?.(me.startDateField);
            endVal   = record[me.endDateField]   ?? record.get?.(me.endDateField);

            if (me.ntype !== 'gantt' || me.store?.isDerivedParent?.(record) || (startVal != null && endVal != null)) {
                return
            }
        }

        zone    = me.ensureEventDragZone();
        gesture = me.getBarDragContext(zone, path, record);

        if (!gesture) {
            return
        }

        isRtl = me.vdom?.dir === 'rtl' || me.isRtlDirection;

        // Seed min-duration provisional dates only after the gesture is confirmed
        if (!barNode) {
            axis                 = me.timeAxis;
            origin               = me.getBarTrackOrigin({rtl: isRtl, trackNode});
            clientX              = data.clientX ?? data.pageX ?? origin;
            offset               = Math.max(0, isRtl ? origin - clientX : clientX - origin);
            startDate            = axis.snap(axis.offsetToDate(offset));
            endDate              = new Date(startDate.getTime() + me.getMinimumDurationMs());
            zone._emptyTrackSeed = {endDate, startDate}
        }

        // Resolve computed RTL direction in parallel with zone.dragStart so synchronous
        // drag:move buffering (#activeStart) opens without yielding first.
        zone._pendingRtl = me.mounted && me.windowId && Neo.main?.DomAccess?.getComputedStyle
            ? me.syncRtlDirection().then(rtl => ({rtl, trackOrigin: me.getBarTrackOrigin({barNode, record, rtl, trackNode})}))
            : null;

        zone.set({
            axis       : me.timeAxis,
            // Empty-track drag uses the track node as the drag element
            dragElement: barNode || trackNode,
            eventRecord: record,
            // Empty-track drag-create resizes from the end edge (createEdge)
            resizeEdge : barNode ? resizeEdge : 'end',
            rtl        : isRtl,
            store      : me.getTimelineRecordStore(),
            trackOrigin: me.getBarTrackOrigin({barNode, record, rtl: isRtl, trackNode})
        });

        if (zone.useProxy) {
            // Empty-track drag-create has no bar yet; keep the snapped range in the preview.
            if (barNode) {
                me.configureEventDragPreview(zone, barNode, record)
            } else if (zone._emptyTrackSeed) {
                seed  = zone._emptyTrackSeed;
                left  = me.timeAxis.dateToOffset(seed.startDate);
                width = Math.max(1, me.timeAxis.dateToOffset(seed.endDate) - left);
                me.configureEventDragPreview(zone, {
                    cls  : ['neo-timeline-bar'],
                    style: {insetInlineStart: `${left}px`, width: `${width}px`}
                }, record)
            }
        }

        return zone.dragStart(data, gesture.terminal)
    }

    /**
     * @summary Refreshes cached writing direction when a timeline bar gains focus.
     * @protected
     */
    onBarFocusIn() {
        this.mounted && this.syncRtlDirection()
    }

    /**
     * @summary Plain arrows navigate; Enter/Space opens the cancellable editor; Escape leaves bar focus.
     * Control+Left/Right immediately moves the focused booking, Control+Shift+Left/Right resizes it.
     * These explicit commit shortcuts remain distinct from the draft editor and never apply to a read-only timeline.
     * @param {Object} data
     * @returns {Neo.timeline.EventEditor|Promise|Object|null|undefined}
     * @protected
     */
    onBarKeyDown(data={}) {
        let me    = this,
            {key} = data;

        if (key === 'Escape' && (me.eventDragZone?.initialSnapshot || me.eventDragZone?.isDragStarting)) {
            me.eventDragZone.onDragCancel(data);
            return
        }

        let path      = data.path || data.targetPath || [],
            {barNode} = me.extractBarTarget(path);

        // A custom bar renderer may contain a native control: its keyboard actions belong to that control,
        // not to the scheduler. Programmatic compatibility calls without a path are handled by their own gates.
        if ((barNode && path[0]?.id !== barNode.id) || data.altKey || data.metaKey) return;

        if (data.ctrlKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
            if (barNode?.data?.keyboardStep !== 'true') return null;

            let eventId  = barNode?.data?.eventId,
                record   = me.resolveEventRecord(eventId),
                shiftKey = Boolean(data.shiftKey),
                run;

            if (!me.canKeyboardStep(record) || !me.timeAxis) return null;

            if (me.mounted && me.windowId && Neo.main?.DomAccess?.getComputedStyle) {
                run = () => !me.isDestroyed && me.syncRtlDirection().then(isRtl => (
                    !me.isDestroyed && me.resolveEventRecord(eventId) === record
                        ? me.applyBarKeyStep({eventId, isRtl, key, shiftKey})
                        : null
                ));

                me.keyboardMoveQueue = (me.keyboardMoveQueue || Promise.resolve()).then(run, run);
                return me.keyboardMoveQueue
            }

            return me.applyBarKeyStep({
                eventId,
                isRtl: me.vdom?.dir ? me.vdom.dir === 'rtl' : me.isRtlDirection,
                key,
                shiftKey
            })
        }

        if (data.ctrlKey || data.shiftKey) return;

        if (key === 'Escape') {
            me.keyboardNavigation.leave();
            return
        }

        if (key === 'Enter' || key === ' ') {
            if (!me.editable) {
                if (me.selectableEvents && barNode?.data?.keyboardEditMenu !== 'true') {
                    return me.selectEvent(barNode?.data?.eventId)
                }
                return me.keyboardNavigation?.openEditMenu(data) ?? null
            }

            let eventId = barNode?.data?.eventId ?? data.target?.data?.eventId;

            return eventId != null ? me.openEventEditor(eventId, barNode?.id || data.target?.id || null) : null
        }

        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) {
            return me.keyboardNavigation.navigate(data)
        }
    }

    /**
     * @summary Refreshes translated timeline keyboard descriptions after a locale change.
     * @param {Object} payload
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.keyboardNavigation && me.view) {
            me.keyboardNavigation.closeEditMenu();
            me.view.getVdomRoot()['aria-description'] = me.t('neo.scheduler.keyboard.entry');
            me.view.update();
            me.timelineColumn?.refreshMountedRows()
        }
    }

    /**
     * @summary Cancels an active bar drag when `Escape` reaches the scheduler container directly.
     * @param {Object} data
     * @protected
     */
    onSchedulerKeyDown(data={}) {
        let me = this;
        if (data.key === 'Escape' && (me.eventDragZone?.initialSnapshot || me.eventDragZone?.isDragStarting)) {
            me.eventDragZone.onDragCancel(data)
        } else if (data.key === 'Enter' && !data.altKey && !data.ctrlKey && !data.metaKey && !data.shiftKey &&
            data.path?.[0]?.id === me.view.id) {
            return me.keyboardNavigation.enter(me.view.id)
        } else if (data.path?.[0]?.id === me.view.id) me.keyboardNavigation.cancelPending()
    }

    /**
     * @summary Alias for {@link #onBarKeyDown} handling timeline bar keyboard events (`Enter`, `Escape`, `ArrowLeft`/`ArrowRight`).
     * @param {Object} [data={}]
     * @returns {Neo.timeline.EventEditor|null|undefined}
     */
    onTimelineKeyDown(data={}) {
        return this.onBarKeyDown(data)
    }

    /**
     * @summary Opens the shared {@link Neo.timeline.EventEditor} bound to `eventIdOrRecord`.
     * Returns `null` when {@link #editable} is `false` or the record cannot be resolved.
     * @param {Neo.data.Model|String|Number} eventIdOrRecord
     * @param {String|null} [barId=null]
     * @returns {Neo.timeline.EventEditor|null}
     */
    openEventEditor(eventIdOrRecord, barId=null) {
        let me = this;

        if (!me.editable) {
            return null
        }

        let record = me.resolveEventRecord(eventIdOrRecord);
        if (!record) {
            return null
        }

        let resolvedBarId = barId || me.findBarId(record.id);

        return me.ensureEventEditor().openForRecord(record, resolvedBarId)
    }

    /**
     * @summary Relays a container-level timeline config change to {@link #timelineColumn}, its header component, and/or {@link #eventDragZone}.
     * @description Consults {@link Neo.scheduler.Container.timelineRelays} for `configName`, forwarding `value` to
     * `timelineColumn`, `timelineColumn.headerComponent`, and `eventDragZone`, and refreshing mounted rows when `refreshRows` is set.
     * @param {String} configName
     * @param {*} value
     * @param {*} oldValue
     * @protected
     */
    relayTimelineConfig(configName, value, oldValue) {
        let me         = this,
            descriptor = me.constructor.timelineRelays?.[configName],
            column     = me.timelineColumn;

        if (!descriptor || (!descriptor.always && oldValue === undefined)) {
            return
        }

        if (descriptor.column && column) {
            let colProp  = typeof descriptor.column === 'string' ? descriptor.column : configName,
                colValue = configName === 'eventStore' ? me.getTimelineColumnStore() : value;
            if (!descriptor.always || column[colProp] !== colValue) {
                column[colProp] = colValue
            }
            if (descriptor.header && column.headerComponent) {
                let headerProp = typeof descriptor.header === 'string' ? descriptor.header : configName;
                column.headerComponent[headerProp] = value
            }
            if (descriptor.refreshRows) {
                column.refreshMountedRows()
            }
        }

        if (descriptor.dragZone && me.eventDragZone) {
            me.eventDragZone[descriptor.dragZone] = configName === 'eventStore' ? me.getTimelineRecordStore() : value
        }
    }

    /**
     * @summary Resolves an event record strictly from {@link #eventStore} by key or verifies that a passed record instance belongs to {@link #eventStore}.
     * @param {Neo.data.Model|String|Number} eventIdOrRecord
     * @returns {Neo.data.Model|null}
     */
    resolveEventRecord(eventIdOrRecord) {
        let store = this.getTimelineRecordStore();
        if (!store || eventIdOrRecord === null || eventIdOrRecord === undefined) {
            return null
        }

        if (typeof eventIdOrRecord === 'object') {
            let key = eventIdOrRecord[store.keyProperty || 'id'];
            if (key === null || key === undefined) {
                return null
            }
            return store.get(key) === eventIdOrRecord ? eventIdOrRecord : null
        }

        let record = store.get(eventIdOrRecord) || null;

        if (!record && typeof eventIdOrRecord === 'string' && /^-?\d+$/.test(eventIdOrRecord)) {
            record = store.get(Number(eventIdOrRecord)) || null
        }

        return record
    }

    /**
     * @summary Delegates row drop-target resolution (`{id, resourceId}`) to {@link #eventDragZone}.
     * @param {Object} [data={}]
     * @returns {{id: String, resourceId: *}|null}
     */
    resolveRowTarget(data={}) {
        return this.ensureEventDragZone().resolveTarget(data)
    }

    /**
     * @summary Scrolls the timeline so `date` sits at its visible left edge, as far as the timeline's end allows.
     * @description Waits for the horizontal scrollbar's update first: after a scale change the scrollbar takes the
     * timeline's new width in that update, and a scroll sent before it lands is clamped to the old width.
     * @param {Date} date
     * @returns {Promise<void>}
     */
    async scrollToDate(date) {
        let me                                    = this,
            {horizontalScrollbar, timelineColumn} = me,
            isRtl, offset, position;

        if (horizontalScrollbar && timelineColumn) {
            isRtl = me.mounted && me.windowId && Neo.main?.DomAccess?.getComputedStyle
                ? await me.syncRtlDirection()
                : (me.vdom?.dir === 'rtl' || me.isRtlDirection);

            if (me.isDestroyed) {
                return
            }

            await horizontalScrollbar.promiseUpdate();

            position = !me.isDestroyed && me.body.columnPositions?.get(timelineColumn.dataField);
            offset   = position ? position.x + me.timeAxis.dateToOffset(date) : 0;

            position && await Neo.main.DomAccess.scrollTo({
                direction: 'left',
                id       : horizontalScrollbar.id,
                value    : isRtl ? -offset : offset,
                windowId : me.windowId
            })
        }
    }

    /**
     * @summary Caches computed horizontal writing direction once mounted.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async syncRtlDirection() {
        let me     = this,
            styles = Neo.main?.DomAccess?.getComputedStyle && me.windowId
                ? await Neo.main.DomAccess.getComputedStyle({id: me.id, style: 'direction', windowId: me.windowId}).catch(() => null)
                : null;

        if (!me.isDestroyed) {
            if (styles?.direction) {
                me.isRtlDirection = styles.direction === 'rtl'
            } else if (me.vdom?.dir) {
                me.isRtlDirection = me.vdom.dir === 'rtl'
            }
        }

        return me.isRtlDirection
    }

    /**
     * @summary Applies a named zoom preset (`'hour' | 'day' | 'week'`) or custom `timeAxis` configuration object,
     * keeping the date at the visible timeline's left edge where it is.
     * @description A new scale changes how many pixels a minute takes, so the old scroll offset would show another
     * date. The date at the visible timeline's left edge is read before the scale changes and scrolled back to the
     * edge after it ({@link #scrollToDate}). While the timeline's start is in view, nothing scrolls.
     * @param {String|Object} presetOrConfig
     * @returns {Neo.timeline.TimeAxis|null}
     */
    zoomTo(presetOrConfig) {
        let
            me     = this,
            axis   = me.timeAxis,
            config = typeof presetOrConfig === 'string'
                ? me.constructor.zoomPresets[presetOrConfig]
                : presetOrConfig;

        if (!axis || !config || typeof config !== 'object') {
            return axis
        }

        let {majorTickStep, majorTickUnit, ...axisConfig} = config;

        let
            {timelineColumn} = me,
            position         = me.mounted && timelineColumn && me.body.columnPositions?.get(timelineColumn.dataField),
            // The visible timeline's start edge on the axis, 0 while the timeline's start is in view
            edgeOffset       = position ? Math.min(axis.totalSize, Math.abs(timelineColumn.scrollLeft || 0) - position.x) : 0,
            edgeDate         = edgeOffset > 0 ? axis.offsetToDate(edgeOffset) : null;

        if (majorTickUnit !== undefined) {
            me.majorTickUnit = majorTickUnit
        }
        if (majorTickStep !== undefined) {
            me.majorTickStep = majorTickStep
        }

        axis.set(axisConfig);

        // The new scale moved that date: bring it back to the edge
        edgeDate && me.scrollToDate(edgeDate);
        return axis
    }
}

for (const configName of Object.keys(Container.timelineRelays)) {
    if (configName === 'eventStore' || configName === 'timeAxis') continue;
    const methodName = `afterSet${configName[0].toUpperCase()}${configName.slice(1)}`;

    Container.prototype[methodName] = function(value, oldValue) {
        this.relayTimelineConfig(configName, value, oldValue)
    }
}

/**
 * Fires after an event got new times, another resource or other field values: by a drag, a resize, a key, the event
 * editor or code.
 * @event eventChange
 * @param {Object}             data
 * @param {String}             data.action       `'move'` or `'resize'`, or the one a `moveEvent()` call names
 * @param {String}             data.changeSource `'drag'`, `'resize'`, `'keyboard'`, `'editor'` or `'api'`
 * @param {Object}             data.changes      The new values by field name
 * @param {Date}               data.endDate
 * @param {Object}             data.previous     The old values of the same fields
 * @param {Neo.data.Record}    data.record       The event's record
 * @param {'start'|'end'|null} data.resizeEdge   The edge a resize moved
 * @param {String|Number}      data.resourceId
 * @param {Date}               data.startDate
 * @param {Object}             data.updates      The same object as `changes`
 */

Catalog.registerDefaults(Container.i18n, 'Neo.scheduler.Container');
export default Neo.setupClass(Container);
