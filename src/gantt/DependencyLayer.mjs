import ClassSystemUtil  from '../util/ClassSystem.mjs';
import Component        from '../component/Base.mjs';
import DependencyRouter from './DependencyRouter.mjs';
import DependencyStore  from './DependencyStore.mjs';
import Events           from '../timeline/store/Events.mjs';
import RecordFactory    from '../data/RecordFactory.mjs';
import StringUtil       from '../util/String.mjs';
import TaskStore        from './TaskStore.mjs';
import TimeAxis         from '../timeline/TimeAxis.mjs';
import {isDescriptor}   from '../core/ConfigSymbols.mjs';

const ARROW_STUB_PX = DependencyRouter.ARROW_STUB_PX,
      // Space between a lag label and the arrowhead of a link that drops onto or rises to its target
      LAG_GAP_PX         = 4,
      // Vertical step between the lag labels of links that arrive at the same point
      LAG_STACK_PX       = 12,
      // Least distance of a bar edge departure from either end of its source bar
      DEPART_INSET_PX    = 4,
      // Half the width of a link's hit band
      HIT_HALF_PX        = 4,
      // RecordFactory's Soft Hydration own-values marker so plain cold rows skip cloning
      OWN_VALUES_SYMBOL  = Symbol.for('ownValues'),
      // Width of the stretches of the axis the finish terminals are indexed by
      TERMINAL_BUCKET_PX = 64,
      // A bar's finish dot, hovered (scaled 1.3): 1.5 px before the finish to 11.5 px beyond, 6.5 px above and below
      // its centre. Hit bands stay off it; they may overlap the transparent padding around it, so a link squeezed
      // beside a dot keeps a stretch of band
      TERMINAL_DOT       = {after: 11.5, before: 1.5, half: 6.5};

/**
 * @summary Single SVG dependency-arrow overlay (`Neo.gantt.DependencyLayer`) for `Neo.gantt.Container`.
 * @description Renders directed task dependencies (`FS`, `SS`, `FF`, `SF`) inside a single `<svg>` element layered over
 * the center timeline track, from `axisLeft`, where the timeline starts in its scrolling region. Only dependencies
 * whose source and target tasks are currently expanded in `taskStore` and whose horizontal span intersects the axis
 * window `[left - bufferPx, left + viewportWidth + bufferPx]`, `left` being `max(0, scrollLeft - axisLeft)`, are
 * projected into `<path class="neo-gantt-dependency-arrow">` descriptors.
 *
 * The layer replaces the visible arrows and their marker definitions together as one SVG fragment. Each arrow lies
 * above a dedicated visual halo (`.neo-gantt-dependency-halo`) tracing its full rounded route and a wider invisible
 * hit path (`.neo-gantt-dependency-hit`) clipped off finish terminals to take the pointer and name the link for
 * assistive technology. Links with a non-zero `lag` get an HTML label (`.neo-gantt-dependency-lag`) before their
 * arrowhead (outside the SVG so text reads cleanly when the SVG mirrors in RTL), and selected links render in a top
 * overlay `<svg>` (`.neo-gantt-dependency-svg-selected`) above both resting arrows and lag labels.
 * It escapes record-derived attributes and skips the DOM update when the fragment and its bounds are unchanged.
 *
 * An input that changes re-projects the arrows at once; a `set()` of several inputs projects once, after the last
 * of them.
 * @class Neo.gantt.DependencyLayer
 * @extends Neo.component.Base
 * @see Neo.gantt.Container
 * @see Neo.gantt.DependencyStore
 */
class DependencyLayer extends Component {
    static config = {
        /**
         * @member {String} className='Neo.gantt.DependencyLayer'
         * @protected
         */
        className: 'Neo.gantt.DependencyLayer',
        /**
         * @member {String} ntype='gantt-dependency-layer'
         * @protected
         */
        ntype: 'gantt-dependency-layer',
        /**
         * Center-content x in pixels where the time axis starts: the width of the columns before the timeline in
         * its scrolling region. The layer is drawn from there, and `scrollLeft` minus this is the axis scroll.
         * @member {Number} axisLeft_=0
         * @reactive
         */
        axisLeft_: 0,
        /**
         * Default task bar's vertical margin on each side, as a percentage of its row height.
         * @member {Number} barMarginPct_=14
         * @reactive
         */
        barMarginPct_: 14,
        /**
         * @member {String[]} baseCls=['neo-gantt-dependency-layer']
         * @protected
         */
        baseCls: ['neo-gantt-dependency-layer'],
        /**
         * Horizontal overscan buffer in pixels on each side of the visible viewport.
         * @member {Number} bufferPx_=400
         * @reactive
         */
        bufferPx_: 400,
        /**
         * The chart's {@link Neo.gantt.Container#dependencyCreation}: the tasks it lets start a link have a finish
         * terminal, which the links' hit paths leave to them.
         * @member {Boolean|Function} dependencyCreation_=false
         * @protected
         * @reactive
         */
        dependencyCreation_: false,
        /**
         * Store of {@link Neo.gantt.DependencyModel} edges (`fromId` → `toId`).
         * @member {Neo.gantt.DependencyStore|Object|null} dependencyStore_=null
         * @reactive
         */
        dependencyStore_: null,
        /**
         * Field name on task records holding the end date.
         * @member {String} endDateField_='endDate'
         * @reactive
         */
        endDateField_: 'endDate',
        /**
         * Array of dependency edge keys highlighted as highlighted arrows (`.neo-gantt-dependency-arrow-highlighted`, `data-highlighted="true"`).
         * @member {Array<String|Number>} highlightedDependencyIds_=[]
         * @reactive
         */
        highlightedDependencyIds_: [],
        /**
         * Link texts, merged shallowly. In the lag texts (`lagDay`, `lagHour`, `lagMinute`) `{lag}` is replaced with
         * the signed lag, for example `+2`; `dependencyLink`, a link's accessible name, replaces `{from}` and `{to}`
         * with the titles of its tasks.
         * @member {Object} labels_
         * @reactive
         */
        labels_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                dependencyLink: 'Link from {from} to {to}',
                lagDay        : '{lag}d',
                lagHour       : '{lag}h',
                lagMinute     : '{lag}m'
            }
        },
        /**
         * The chart's {@link Neo.timeline.Column#minBarWidthPx}: a bar narrower than its span draws its finish
         * terminal at this width.
         * @member {Number} minBarWidthPx_=4
         * @protected
         * @reactive
         */
        minBarWidthPx_: 4,
        /**
         * Row height in pixels matching the owning `Neo.gantt.Container`.
         * @member {Number} rowHeight_=48
         * @reactive
         */
        rowHeight_: 48,
        /**
         * Current horizontal scroll offset in pixels.
         * @member {Number} scrollLeft_=0
         * @reactive
         */
        scrollLeft_: 0,
        /**
         * Array of dependency edge keys drawn as selected (`data-selected="true"` on the arrow, `.neo-selected` on
         * its hit path). A config, so the selection survives every re-projection. Keys match by type: `7` selects
         * the link keyed `7`, not the one keyed `'7'`.
         * @member {Array<String|Number>} selectedDependencyIds_=[]
         * @protected
         * @reactive
         */
        selectedDependencyIds_: [],
        /**
         * Field name on task records holding the start date.
         * @member {String} startDateField_='startDate'
         * @reactive
         */
        startDateField_: 'startDate',
        /**
         * Store of hierarchical {@link Neo.gantt.TaskStore} records.
         * @member {Neo.gantt.TaskStore|Object|null} taskStore_=null
         * @reactive
         */
        taskStore_: null,
        /**
         * Shared {@link Neo.timeline.TimeAxis} instance driving horizontal coordinates.
         * @member {Neo.timeline.TimeAxis|Object|null} timeAxis_=null
         * @reactive
         */
        timeAxis_: null,
        /**
         * Field name on task records holding the title, used in a link's accessible name.
         * @member {String} titleField_='title'
         * @reactive
         */
        titleField_: 'title',
        /**
         * Visible center viewport width in pixels.
         * @member {Number} viewportWidth_=1200
         * @reactive
         */
        viewportWidth_: 1200,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {style: {insetInlineStart: '0px', pointerEvents: 'none', position: 'absolute', top: '0px'}}
    }

    /**
     * Projected arrow path descriptors from the latest {@link #project} pass.
     * @member {Object[]} arrows=[]
     */
    arrows = []
    /**
     * The {@link #setSilent} calls that are running. While one runs, a changed input leaves its projection to
     * the end of the batch.
     * @member {Number} #batchDepth=0
     * @private
     */
    #batchDepth = 0
    /**
     * Scroll-independent route records compiled by the latest {@link #compileRoutes} pass.
     * @member {Object[]} #compiledRoutes=[]
     * @private
     */
    #compiledRoutes = []
    /**
     * In-flight spans by task id that links attach to instead of their tasks' dates. The owning chart shares its
     * {@link Neo.gantt.Container#drawnSpans}, so a link follows a moving bar.
     * @member {Map<String, Number[]>|null} drawnSpans=null
     */
    drawnSpans = null
    /**
     * True once `#compiledRoutes` holds a valid compilation that may be reused on viewport-only projections.
     * @member {Boolean} #hasCompiledRoutes=false
     * @private
     */
    #hasCompiledRoutes = false
    /**
     * True once `#projectedMinPx` and `#projectedMaxPx` hold a valid projected window.
     * @member {Boolean} #hasProjectedWindow=false
     * @private
     */
    #hasProjectedWindow = false
    /**
     * Normalized string set of `highlightedDependencyIds` for $O(1)$ lookup during SVG arrow projection.
     * @member {Set<String>} #highlightedDependencySet
     * @private
     */
    #highlightedDependencySet = new Set()
    /**
     * Instances created from this layer's own configuration.
     * @member {WeakSet} #ownedInputs
     * @private
     */
    #ownedInputs = new WeakSet()
    /**
     * The height in pixels of the grid's physical scroll page, supplied by the center body. Standalone layers
     * use logical coordinates and keep Infinity.
     * @member {Number} #pageHeight=Infinity
     * @private
     */
    #pageHeight = Infinity
    /**
     * The offset in pixels of the grid's current physical page, supplied by the center body.
     * @member {Number} #pageOffset=0
     * @private
     */
    #pageOffset = 0
    /**
     * Pending projection level deferred inside a running {@link #setSilent} batch: `0` none, `1` viewport-only,
     * `2` full compilation.
     * @member {Number} #pendingProjection=0
     * @private
     */
    #pendingProjection = 0
    /**
     * Right boundary in pixels of the last projected buffered window.
     * @member {Number} #projectedMaxPx=0
     * @private
     */
    #projectedMaxPx = 0
    /**
     * Left boundary in pixels of the last projected buffered window.
     * @member {Number} #projectedMinPx=0
     * @private
     */
    #projectedMinPx = 0
    /**
     * Fixed-row route inputs admitted by the last data or horizontal-window change.
     * @member {Object[]} #routes=[]
     * @private
     */
    #routes = []
    /**
     * Logical vertical scroll offset in pixels, supplied by the center body via {@link #syncScrollPage}.
     * @member {Number} #scrollTop=0
     * @private
     */
    #scrollTop = 0
    /**
     * Typed keys of `selectedDependencyIds` (see {@link #typedKey}) for $O(1)$ lookup during SVG arrow projection.
     * @member {Set<String>} #selectedDependencySet
     * @private
     */
    #selectedDependencySet = new Set()
    /**
     * The finish terminals of the last projection, from {@link #indexTerminals}; null without link creation.
     * @member {Object|null} #terminals=null
     * @private
     */
    #terminals = null
    /**
     * Visible center viewport height in pixels, supplied by the center body via {@link #syncScrollPage}.
     * @member {Number} #viewportHeight=0
     * @private
     */
    #viewportHeight = 0

    /**
     * @summary Clips a route's hit band around terminal boxes via {@link Neo.gantt.DependencyRouter.clipPathD}.
     * @param {Object}   data
     * @param {Object[]} data.boxes   Boxes as `{x0, y0, x1, y1}`
     * @param {String}   data.d       An `M`, `L` and `Q` path from {@link #buildPathD}
     * @param {Number}   [data.pad=0] Half the band's width
     * @returns {String|null} The remaining runs, one subpath per stretch, or `null` when the boxes cover the route
     * @protected
     */
    static clipPathD(data) {
        return DependencyRouter.clipPathD(data)
    }

    /**
     * @summary Formats an orthogonal polyline as a rounded SVG path via {@link Neo.gantt.DependencyRouter.formatRoundedPath}.
     * @param {Number[][]} points                                     Ordered `[x, y]` vertices
     * @param {Number}     [radius=DependencyRouter.CORNER_RADIUS_PX] Maximum corner radius in pixels
     * @returns {String}
     * @protected
     */
    static formatRoundedPath(points, radius=DependencyRouter.CORNER_RADIUS_PX) {
        return DependencyRouter.formatRoundedPath(points, radius)
    }

    /**
     * @summary Computes the integer half-diagonal in pixels of a Gantt milestone diamond for a given row height.
     * @param {Number} [rowHeight=48] The row height in pixels
     * @returns {Number}
     */
    static milestoneHalfSize(rowHeight=48) {
        return Math.max(7, Math.round(rowHeight * 0.28))
    }

    /**
     * @summary Reads a key written by {@link #typedKey}.
     * @param {String} token For example `number:7`
     * @returns {String|Number|undefined} The key, `undefined` for a malformed token
     * @protected
     */
    static parseTypedKey(token) {
        let [, type, key] = String(token ?? '').match(/^(\w+):(.*)$/s) || [];

        if (key === undefined) return undefined;
        key = key.replace(/%([0-9a-f]{2})/g, (match, code) => String.fromCharCode(parseInt(code, 16)));
        return type === 'number' ? Number(key) : key
    }

    /**
     * @summary The corners of a route, as straight runs, via {@link Neo.gantt.DependencyRouter.pathPoints}.
     * @param {String} d An `M`, `L` and `Q` path from {@link #buildPathD}
     * @returns {Number[][]} The points as `[x, y]`
     * @protected
     */
    static pathPoints(d) {
        return DependencyRouter.pathPoints(d)
    }

    /**
     * @summary Reads a dependency row's `fromId` and `toId` without materializing a raw row whose model declares
     * plain string or untyped endpoints that require no `RecordFactory` parsing.
     * @param {Object}                    data
     * @param {Number}                    data.index      Visible dependency row index
     * @param {Map}                       data.plainEdges Per-projection cache by dependency row model
     * @param {Object}                    data.row        A record, or a raw row of the dependency store
     * @param {Neo.gantt.DependencyStore} data.store      The dependency store that holds the row
     * @returns {Object|null} Hydrated record or plain endpoint view `{fromId, toId}`
     * @protected
     */
    static projectedEdgeEndpoints({index, plainEdges, row, store}) {
        if (!row || RecordFactory.isRecord(row)) {
            return row || null
        }

        if (typeof store.modelOf !== 'function') {
            return store.getAt(index)
        }

        let model = store.modelOf(row);

        if (!plainEdges.has(model)) {
            let fields = ['fromId', 'toId'].map(name => model?.getField?.(name)),
                plain  = Boolean(model) && fields.every(field => {
                    if (!field) {
                        return true
                    }

                    let type = field.type?.toLowerCase();

                    return !field.calculate &&
                        !field.convert &&
                        !field.mapping &&
                        !field.virtual &&
                        field.maxLength === undefined &&
                        field.minLength === undefined &&
                        field.nullable !== false &&
                        typeof field.defaultValue !== 'function' &&
                        (!type || type === 'string')
                });

            plainEdges.set(model, plain ? fields : null)
        }

        let fields = plainEdges.get(model);

        if (!fields) {
            return store.getAt(index)
        }

        let own    = Object.hasOwn(row, OWN_VALUES_SYMBOL) ? RecordFactory.restoreOwnValues({...row}) : row,
            fromId = own.fromId !== undefined ? own.fromId : fields[0]?.defaultValue,
            toId   = own.toId   !== undefined ? own.toId   : fields[1]?.defaultValue,
            isSafe = (field, value) => {
                if (!field?.type || value == null || typeof value === 'number') {
                    return true
                }

                return typeof value === 'string' && !value.includes('<')
            };

        if (!isSafe(fields[0], fromId) || !isSafe(fields[1], toId)) {
            return store.getAt(index)
        }

        return {fromId, toId}
    }

    /**
     * @summary Gets the same endpoint id as a native Record without materializing a plain-id task.
     * Other fields on a raw row may already have been derived by its Store.
     * @param {Object}              data
     * @param {Number}              data.index    Visible row index
     * @param {Map}                 data.plainIds Per-projection cache by row model
     * @param {Object}              data.row      A record, or a raw row of the store
     * @param {Neo.gantt.TaskStore} data.store    The task store that holds the row
     * @returns {*} Native projected task id
     */
    static projectedTaskId({index, plainIds, row, store}) {
        if (RecordFactory.isRecord(row)) return row.id;
        let model = store.modelOf(row);
        if (!plainIds.has(model)) {
            let idField = model.getField('id');
            plainIds.set(model, idField && Object.keys(idField).length === 1 && idField.name === 'id')
        }
        // Calculated or converted ids can depend on the record itself. Use its ordinary getter.
        return plainIds.get(model) ? RecordFactory.restoreOwnValues({...row}).id : store.getAt(index).id
    }

    /**
     * @summary Reads the fields {@link #indexTerminals} and {@link #collectObstacles} need (`startField`, `endField`,
     * `milestone`, `isLeaf`) without materializing a raw row whose model declares them as plain, non-calculated fields.
     * @param {Object}              data
     * @param {String}              data.endField    Name of the task end-date field
     * @param {Number}              data.index       Visible row index
     * @param {Map}                 data.plainFields Per-projection cache by row model
     * @param {String}              data.startField  Name of the task start-date field
     * @param {Neo.gantt.TaskStore} data.store       The task store that holds the row
     * @returns {Object|null} Hydrated record or plain field view `{[startField], [endField], milestone, isLeaf}`
     * @protected
     */
    static projectedTerminalFields({endField, index, plainFields, startField, store}) {
        let row = store.items[index];

        if (!row || RecordFactory.isRecord(row)) {
            return row || null
        }

        let model = store.modelOf(row);

        if (!plainFields.has(model)) {
            let names  = [startField, endField, 'milestone', 'isLeaf'],
                fields = names.map(name => model.getField(name)),
                plain  = names.every((name, i) => {
                    let field = fields[i];
                    return !name.includes('.') && (!field || (!field.calculate && !field.convert && !field.mapping && typeof field.defaultValue !== 'function'))
                });

            plainFields.set(model, plain ? fields : null)
        }

        let fields = plainFields.get(model);

        if (!fields) {
            return store.getAt(index)
        }

        let own = RecordFactory.restoreOwnValues({...row});

        return {
            [startField]: own[startField] !== undefined ? own[startField] : fields[0]?.defaultValue,
            [endField]  : own[endField]   !== undefined ? own[endField]   : fields[1]?.defaultValue,
            milestone   : own.milestone   !== undefined ? own.milestone   : fields[2]?.defaultValue,
            isLeaf      : own.isLeaf      !== undefined ? own.isLeaf      : fields[3]?.defaultValue
        }
    }

    /**
     * @summary A key with its type, so the link keyed `7` and the one keyed `'7'` stay apart once written to the DOM.
     * HTML parsing turns a `\r` in an attribute into `\n` and a NUL into U+FFFD, so those, and `%` itself, are written
     * as `%XX`; every other character, a lone surrogate included, stays as it is. {@link #parseTypedKey} reverses it.
     * @param {String|Number} id A dependency key
     * @returns {String} For example `number:7` or `string:two%0dparts`
     * @protected
     */
    static typedKey(id) {
        return `${typeof id}:${String(id).replace(/[%\r\0]/g, char => '%' + char.charCodeAt(0).toString(16).padStart(2, '0'))}`
    }

    /**
     * @summary Constructs the layer and projects its first arrows.
     * @param {Object} config The instance config
     */
    construct(config) {
        super.construct(config);
        this.project()
    }

    /**
     * True once {@link #compileRoutes} has produced a retained compiled route set that has not been invalidated or cleared.
     * @member {Boolean} hasCompiledRoutes
     * @protected
     * @readonly
     */
    get hasCompiledRoutes() {
        return this.#hasCompiledRoutes
    }

    /**
     * @summary Moves the layer and its window to the new start of the time axis.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAxisLeft(value, oldValue) {
        this.onViewportChange(oldValue)
    }

    /**
     * @summary Re-projects offset departures within the new task bar height.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetBarMarginPct(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows for the new overscan.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetBufferPx(value, oldValue) {
        this.onViewportChange(oldValue)
    }

    /**
     * @summary Re-projects the hit paths around the finish terminals the new setting draws.
     * @param {Boolean|Function} value    Whether, or for which tasks, the chart offers link creation
     * @param {Boolean|Function} oldValue The previous setting
     * @protected
     */
    afterSetDependencyCreation(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Releases an owned store when its replacement is installed, and draws the new store's links.
     * @param {Neo.gantt.DependencyStore|null} value
     * @param {Neo.gantt.DependencyStore|null} oldValue
     * @protected
     */
    afterSetDependencyStore(value, oldValue) {
        this.releaseOwnedInput(value, oldValue);
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows from the new end-date field.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetEndDateField(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Updates `#highlightedDependencySet` and repaints arrows when `highlightedDependencyIds` changes.
     * @param {Array<String|Number>|null} value
     * @param {Array<String|Number>|null} oldValue
     * @protected
     */
    afterSetHighlightedDependencyIds(value, oldValue) {
        this.#highlightedDependencySet = new Set(
            Array.isArray(value) ? value.map(id => String(id)) : []
        );

        this.onViewportChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows with the new lag label texts and accessible names.
     * @param {Object} value    The merged link texts
     * @param {Object} oldValue The previous link texts
     * @protected
     */
    afterSetLabels(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the hit paths around the finish terminals of bars drawn at the new minimum width.
     * @param {Number} value    The narrowest bar in pixels
     * @param {Number} oldValue The previous minimum
     * @protected
     */
    afterSetMinBarWidthPx(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows at the new row height.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRowHeight(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects dependency arrows only when horizontal scrolling exits the currently projected
     * `[#projectedMinPx, #projectedMaxPx]` buffer window.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetScrollLeft(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed && me.needsReprojection(value, me.viewportWidth)) {
            me.onViewportChange(oldValue)
        }
    }

    /**
     * @summary Updates `#selectedDependencySet` and repaints arrows when `selectedDependencyIds` changes.
     * @param {Array<String|Number>|null} value    The keys of the links to draw as selected
     * @param {Array<String|Number>|null} oldValue The keys drawn as selected before
     * @protected
     */
    afterSetSelectedDependencyIds(value, oldValue) {
        this.#selectedDependencySet = new Set(
            Array.isArray(value) ? value.map(id => DependencyLayer.typedKey(id)) : []
        );

        this.onViewportChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows from the new start-date field.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetStartDateField(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Releases an owned store when its replacement is installed, and draws the new store's tasks.
     * @param {Neo.gantt.TaskStore|null} value
     * @param {Neo.gantt.TaskStore|null} oldValue
     * @protected
     */
    afterSetTaskStore(value, oldValue) {
        this.releaseOwnedInput(value, oldValue);
        this.onInputChange(oldValue)
    }

    /**
     * @summary Releases an owned axis when its replacement is installed, and draws on the new axis.
     * @param {Neo.timeline.TimeAxis|null} value
     * @param {Neo.timeline.TimeAxis|null} oldValue
     * @protected
     */
    afterSetTimeAxis(value, oldValue) {
        this.releaseOwnedInput(value, oldValue);
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows so their accessible names read the new title field.
     * @param {String} value    The task field holding the title
     * @param {String} oldValue The previous title field
     * @protected
     */
    afterSetTitleField(value, oldValue) {
        this.onInputChange(oldValue)
    }

    /**
     * @summary Re-projects the arrows only when the new visible width leaves the projected buffer window, as a
     * scroll does.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetViewportWidth(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed && me.needsReprojection(me.scrollLeft, value)) {
            me.onViewportChange(oldValue)
        }
    }

    /**
     * @summary Coerces `dependencyStore` config objects into a {@link Neo.gantt.DependencyStore} instance.
     * @param {Neo.gantt.DependencyStore|Object|null} value
     * @returns {Neo.gantt.DependencyStore|null}
     * @protected
     */
    beforeSetDependencyStore(value) {
        if (!value) {
            return null
        }
        let store = ClassSystemUtil.beforeSetInstance(value, DependencyStore);
        if (store !== value) this.#ownedInputs.add(store);
        return store
    }

    /**
     * @summary Coerces `taskStore` config objects into a {@link Neo.gantt.TaskStore} instance.
     * @param {Neo.gantt.TaskStore|Object|null} value
     * @returns {Neo.gantt.TaskStore|null}
     * @protected
     */
    beforeSetTaskStore(value) {
        if (!value) {
            return null
        }
        let store = ClassSystemUtil.beforeSetInstance(value, TaskStore);
        if (store !== value) this.#ownedInputs.add(store);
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
        if (axis !== value) this.#ownedInputs.add(axis);
        return axis
    }

    /**
     * @summary Connects dependency anchors with a rounded orthogonal SVG path via {@link Neo.gantt.DependencyRouter.buildPathD}.
     * @param {Object}  data
     * @param {Object}  [data.depart=null]         Optional bar edge departure, with axis x and signed offset from source row center
     * @param {Number}  [data.dropX=null]          Optional obstacle-clear vertical drop lane in axis pixels
     * @param {Object}  [data.entry=null]          Optional top/bottom entry, with axis x and signed offset from target row center
     * @param {Object}  [data.fork=null]           Optional shared stem, as `{stemX, outX}`
     * @param {Boolean} [data.fromMilestone=false] True when the source is a milestone, whose label stands right of its diamond
     * @param {Number}  [data.startOffsetY=0]      Vertical offset from the source row center for an SF departure
     * @param {String}  [data.type='FS']           `'FS' | 'SS' | 'FF' | 'SF'`
     * @param {Number}  data.x1                    The link's start x in pixels
     * @param {Number}  data.x2                    The link's end x in pixels
     * @param {Number}  data.y1                    The link's start y in pixels
     * @param {Number}  data.y2                    The link's end y in pixels
     * @returns {String}
     */
    buildPathD(data) {
        return DependencyRouter.buildPathD({...data, rowHeight: this.rowHeight})
    }

    /**
     * @summary Reports whether viewport-only projections (`project({viewportOnly: true})`) may reuse the routes
     * produced by the last {@link #compileRoutes} pass instead of re-reading the stores.
     * @description Returns `false` on the base layer, which releases compiled routes right after {@link #selectRoutes}
     * so standalone callers that mutate a store directly before scrolling keep full recompilation with zero extra
     * memory retained. Subclasses wired to store/axis invalidation override this (for example returning
     * `this.hasCompiledRoutes`) to retain compiled routes and serve warm scrolls with zero store reads. Silent
     * record writes (for example `record.setSilent({startDate})`) bypass store notifications and stay stale until
     * {@link #invalidateCompiledRoutes} is called.
     * @returns {Boolean}
     * @protected
     */
    canReuseCompiledRoutes() {
        return false
    }

    /**
     * @summary Picks the shortest unobstructed vertical drop lane for a multi-row link via {@link Neo.gantt.DependencyRouter.chooseDropX}.
     * @param {Object}   data
     * @param {Number}   [data.corridorMax=null] Optional forward corridor upper x bound
     * @param {Number}   [data.corridorMin=null] Optional forward corridor lower x bound
     * @param {Number}   [data.fallbackX=null]   Optional secondary preferred lane (e.g. target entry stub)
     * @param {Object[]} data.hard               Intermediate leaf-bar and milestone intervals `{left, right}`
     * @param {Number}   data.preferredX         Default vertical drop coordinate in axis pixels
     * @param {Object[]} data.soft               Intermediate summary-bracket intervals `{left, right}`
     * @param {Number}   data.x1                 Source anchor x in pixels
     * @param {Number}   data.x2                 Target anchor x in pixels
     * @returns {Number} Chosen drop x coordinate in axis pixels
     * @protected
     */
    chooseDropX(data) {
        return DependencyRouter.chooseDropX(data)
    }

    /**
     * @summary Clears projected routes, compiled route cache, terminals, and SVG markup when a required input
     * (`timeAxis`, `taskStore`, or `dependencyStore`) is missing.
     * @returns {Object[]} Always `[]`
     * @protected
     */
    clearProjection() {
        let me      = this,
            vdom    = me.vdom,
            hadHtml = Boolean(vdom?.html);

        me.#compiledRoutes     = [];
        me.#hasCompiledRoutes  = false;
        me.#routes             = [];
        me.#terminals          = null;
        me.arrows              = [];
        me.#hasProjectedWindow = false;
        me.#projectedMinPx     = 0;
        me.#projectedMaxPx     = 0;
        me.onRoutesCompiled([]);

        if (vdom) {
            vdom.html = '';
            delete vdom.style.height;
            delete vdom.style.width;
            delete vdom.style.overflowY;

            if (hadHtml && me.isConstructed) {
                me.update()
            }
        }

        return []
    }

    /**
     * @summary Collects intermediate row bar intervals strictly between `fromRow` and `toRow` without hydrating raw rows.
     * @param {Object}   data
     * @param {Object}   data.axis        Active {@link Neo.timeline.TimeAxis}
     * @param {Number}   data.fromRow     Source visible row index
     * @param {Number}   data.half        Half-diagonal in pixels of a milestone diamond
     * @param {String[]} data.idByIndex   Projected task ids indexed by visible row
     * @param {Map}      data.plainFields Shared per-model plain-field cache for {@link #projectedTerminalFields}
     * @param {Object[]} data.rowBoxes    The bars measured so far in this projection, by visible row. Many links pass the same row
     * @param {Number}   data.toRow       Target visible row index
     * @returns {{hard: Object[], soft: Object[]}} Leaf/milestone (`hard`) and summary (`soft`) bar intervals
     * @protected
     */
    collectObstacles({axis, fromRow, half, idByIndex, plainFields, rowBoxes, toRow}) {
        let hard = [],
            soft = [],
            end  = Math.max(fromRow, toRow),
            box;

        for (let index = Math.min(fromRow, toRow) + 1; index < end; index++) {
            box = rowBoxes[index];

            if (box === undefined) {
                box = rowBoxes[index] = this.getRowBox({axis, half, idByIndex, index, plainFields})
            }

            if (box) {
                (box.isSoft ? soft : hard).push(box)
            }
        }

        return {hard, soft}
    }

    /**
     * @summary Compiles all scroll-independent dependency routes (anchors, forks, departures, obstacle drop lanes,
     * exclusive fan-out/fan-in hit modes, SF start offsets, and horizontal spans) and refreshes finish terminals.
     * @returns {Object[]} Complete compiled route descriptors in dependency store order
     * @protected
     */
    compileRoutes() {
        let me            = this,
            axis          = me.timeAxis,
            taskStore     = me.taskStore,
            depStore      = me.dependencyStore,
            depCount      = depStore.getCount(),
            rowHeight     = Math.max(1, me.rowHeight),
            marginPct     = Math.min(45, Math.max(0, Number(me.barMarginPct) || 0)),
            halfBar       = rowHeight * (50 - marginPct) / 100,
            totalWidth    = Math.max(1, axis.totalSize || 1),
            indexById     = new Map(),
            idByIndex     = [],
            candidates    = [],
            startArrivals = new Set();

        if (depCount) {
            let rows     = taskStore.items,
                plainIds = new Map();
            for (let i = 0; i < rows.length; i++) {
                let row = rows[i];
                if (row) {
                    let id = String(me.constructor.projectedTaskId({index: i, plainIds, row, store: taskStore}));
                    indexById.set(id, i);
                    idByIndex[i] = id
                }
            }
        }

        let half = me.constructor.milestoneHalfSize(rowHeight);

        me.#terminals = me.dependencyCreation && depCount ? me.indexTerminals({half, idByIndex, rowHeight}) : null;

        let rawDepItems = depStore.items,
            depRows     = Array.isArray(rawDepItems) ? rawDepItems : null,
            plainEdges  = depRows ? new Map() : null;

        for (let i = 0; i < depCount; i++) {
            let endpoints = depRows
                ? me.constructor.projectedEdgeEndpoints({index: i, plainEdges, row: depRows[i], store: depStore})
                : depStore.getAt(i);
            if (!endpoints) {
                continue
            }

            let fromId    = String(endpoints.fromId ?? ''),
                toId      = String(endpoints.toId   ?? ''),
                fromIndex = indexById.get(fromId),
                toIndex   = indexById.get(toId);

            if (fromIndex === undefined || toIndex === undefined) {
                continue
            }

            let edge = RecordFactory.isRecord(endpoints) ? endpoints : depStore.getAt(i);
            if (!edge) {
                continue
            }

            let fromTask  = taskStore.getAt(fromIndex),
                toTask    = taskStore.getAt(toIndex),
                fromStart = fromTask?.[me.startDateField],
                fromEnd   = fromTask?.[me.endDateField],
                toStart   = toTask?.[me.startDateField],
                toEnd     = toTask?.[me.endDateField];

            if (!fromStart || !fromEnd || !toStart || !toEnd) {
                continue
            }

            let type          = String(edge.type || 'FS').toUpperCase(),
                fromSpan      = me.drawnSpans?.get(fromId),
                toSpan        = me.drawnSpans?.get(toId),
                fromMilestone = Boolean(fromTask?.milestone),
                toMilestone   = Boolean(toTask?.milestone),
                x1            = (type === 'SS' || type === 'SF')
                    ? axis.dateToOffset(fromSpan?.[0] ?? fromStart) - (fromMilestone ? half : 0)
                    : axis.dateToOffset(fromSpan?.[1] ?? fromEnd)   + (fromMilestone ? half : 0),
                x2            = (type === 'FF' || type === 'SF')
                    ? axis.dateToOffset(toSpan?.[1] ?? toEnd)       + (toMilestone   ? half : 0)
                    : axis.dateToOffset(toSpan?.[0] ?? toStart)     - (toMilestone   ? half : 0);

            // Count arrivals before culling so a departure does not jump as the window scrolls.
            if (type !== 'FF' && type !== 'SF') startArrivals.add(toId);

            let entry = null;
            if (type === 'FS' && Math.abs(fromIndex - toIndex) === 1 && x2 >= x1 && x2 - x1 < 2 * ARROW_STUB_PX &&
                !fromMilestone && !toMilestone && fromTask.isLeaf !== false && toTask.isLeaf !== false) {
                let width = Math.min(totalWidth, axis.dateToOffset(toSpan?.[1] ?? toEnd)) - x2;
                if (width >= ARROW_STUB_PX) {
                    entry = {x: x2 + Math.min(ARROW_STUB_PX, width / 2), offsetY: Math.sign(fromIndex - toIndex) * halfBar}
                }
            }

            candidates.push({
                dropX     : null,
                edge, entry, fork: null, fromId, fromIndex, fromMilestone, fromTask, hitMode: null, index: i,
                fromLeft  : axis.dateToOffset(fromSpan?.[0] ?? fromStart),
                isLeafPair: fromTask.isLeaf !== false && toTask.isLeaf !== false && !fromMilestone && !toMilestone,
                toId, toIndex, toTask, type, x1, x2,
                y1: fromIndex * rowHeight + rowHeight / 2,
                y2: toIndex   * rowHeight + rowHeight / 2
            })
        }

        // Group consecutive, aligned finish-to-start successors into a shared visual stem fork
        let byFrom = new Map();
        for (let route of candidates) {
            if (route.type === 'FS' && route.isLeafPair && route.x2 >= route.x1) {
                let list = byFrom.get(route.fromId);
                if (!list) {
                    list = [];
                    byFrom.set(route.fromId, list)
                }
                list.push(route)
            }
        }

        for (let group of byFrom.values()) {
            if (group.length < 2) {
                continue
            }

            for (let dir of [1, -1]) {
                let run = group
                    .filter(r => Math.sign(r.toIndex - r.fromIndex) === dir)
                    .sort((a, b) => dir * (a.toIndex - b.toIndex));

                if (run.length < 2) {
                    continue
                }

                let aligned = [],
                    baseX2  = run[0].x2;

                for (let k = 0; k < run.length; k++) {
                    let expectedRow = run[0].fromIndex + dir * (k + 1);
                    if (run[k].toIndex !== expectedRow || Math.abs(run[k].x2 - baseX2) > 0.5) {
                        break
                    }
                    aligned.push(run[k])
                }

                if (aligned.length < 2) {
                    continue
                }

                let x1       = aligned[0].x1,
                    x2       = baseX2,
                    gap      = x2 - x1,
                    wideGap  = gap >= ARROW_STUB_PX * 2,
                    stemX    = wideGap ? (x1 + x2) / 2 : x2 - ARROW_STUB_PX,
                    forkSpec = wideGap ? {stemX} : {stemX, outX: x1 + ARROW_STUB_PX},
                    fromRow  = aligned[0].fromIndex,
                    lastRow  = aligned[aligned.length - 1].toIndex,
                    blocked  = false;

                // Scan spanned rows in direction `dir`, excluding `fromRow` (the predecessor's own bar)
                for (let rowIdx = fromRow + dir; rowIdx !== lastRow + dir; rowIdx += dir) {
                    let rowTask = taskStore.getAt(rowIdx);
                    if (!rowTask) {
                        continue
                    }
                    let rowId    = idByIndex[rowIdx],
                        rowSpan  = me.drawnSpans?.get(rowId),
                        rStart   = rowTask[me.startDateField],
                        rEnd     = rowTask[me.endDateField],
                        isMile   = Boolean(rowTask.milestone),
                        barLeft  = rStart ? axis.dateToOffset(rowSpan?.[0] ?? rStart) - (isMile ? half + 4 : 0) : Infinity,
                        barRight = rEnd   ? axis.dateToOffset(rowSpan?.[1] ?? rEnd)   + (isMile ? half + 4 : 0) : -Infinity;

                    if (isMile) {
                        barRight += 80
                    }

                    if (stemX > barLeft - 1 && stemX < barRight + 1) {
                        blocked = true;
                        break
                    }
                }

                if (!blocked) {
                    for (let route of aligned) {
                        route.entry = null;
                        route.fork  = forkSpec
                    }
                }
            }
        }

        // A long link beside a compact one leaves its source bar's edge, so it does not appear to branch off the
        // compact link's target. Decided before culling, so scrolling does not change a route
        let compact     = new Set(candidates.filter(r => r.entry).map(r => `${Math.sign(r.toIndex - r.fromIndex)}|${r.fromId}`)),
            plainFields = new Map(),
            rowBoxes    = [];

        for (let route of candidates) {
            let {fromId, fromIndex, fromLeft, toIndex, x1, x2} = route,
                direction                                      = Math.sign(toIndex - fromIndex),
                departX                                        = Math.min(x2 - ARROW_STUB_PX, x1 - DEPART_INSET_PX);

            if (route.type === 'FS' && !route.fork && !route.fromMilestone && Math.abs(toIndex - fromIndex) > 1 &&
                x2 < x1 + 2 * ARROW_STUB_PX && departX >= fromLeft + DEPART_INSET_PX && compact.has(`${direction}|${fromId}`)) {
                route.depart = {x: departX, offsetY: direction * halfBar}
            }
        }

        // Choose obstacle-clear vertical drop lanes for multi-row routes before culling so scroll never shifts routes
        for (let route of candidates) {
            if (route.fork || route.entry || Math.abs(route.toIndex - route.fromIndex) <= 1) {
                continue
            }

            let {fromIndex, toIndex, type, x1, x2} = route,
                {hard, soft}                       = me.collectObstacles({axis, fromRow: fromIndex, half, idByIndex, plainFields, rowBoxes, toRow: toIndex});

            if (type === 'FS') {
                let wide       = !route.fromMilestone && !route.depart && x2 >= x1 + ARROW_STUB_PX * 2,
                    preferredX = wide ? (x1 + x2) / 2 : x2 - ARROW_STUB_PX;
                route.dropX = me.chooseDropX({
                    corridorMax: wide ? x2 - ARROW_STUB_PX : null,
                    corridorMin: wide ? x1 + ARROW_STUB_PX : null,
                    fallbackX  : x2 - ARROW_STUB_PX,
                    hard,
                    preferredX,
                    soft,
                    x1,
                    x2
                })
            } else if (type === 'SS') {
                route.dropX = me.chooseDropX({hard, preferredX: Math.min(x1, x2) - ARROW_STUB_PX, soft, x1, x2})
            } else if (type === 'FF') {
                route.dropX = me.chooseDropX({hard, preferredX: Math.max(x1, x2) + ARROW_STUB_PX, soft, x1, x2})
            } else if (type === 'SF') {
                route.dropX = me.chooseDropX({hard, preferredX: x2 + ARROW_STUB_PX, soft, x1, x2})
            }
        }

        // Assign exclusive hit segments when multiple FS routes share a fan-out or fan-in vertical bus
        let fanOutGroups = new Map(),
            fanInGroups  = new Map();

        for (let route of candidates) {
            if (route.type !== 'FS' || route.fork || route.entry || route.depart) continue;

            let dir      = route.toIndex < route.fromIndex ? -1 : 1,
                effDropX = route.dropX !== null
                    ? route.dropX
                    : (!route.fromMilestone && route.x2 >= route.x1 + ARROW_STUB_PX * 2 ? (route.x1 + route.x2) / 2 : route.x2 - ARROW_STUB_PX),
                keyDrop  = Math.round(effDropX * 2) / 2;

            if (effDropX <= route.x2 - ARROW_STUB_PX + 0.5) {
                let key  = `${route.fromId}|${dir}|${keyDrop}`,
                    list = fanOutGroups.get(key) || [];
                list.push({effDropX, route});
                fanOutGroups.set(key, list)
            }

            let fanInX = route.dropX !== null
                ? (route.dropX > route.x2 - ARROW_STUB_PX + 0.5 ? route.dropX : null)
                : (route.x2 < route.x1 + ARROW_STUB_PX * 2 ? route.x1 + ARROW_STUB_PX : null);

            if (fanInX !== null) {
                let key  = `${route.toId}|${dir}|${Math.round(fanInX * 2) / 2}`,
                    list = fanInGroups.get(key) || [];
                list.push({effDropX: fanInX, route});
                fanInGroups.set(key, list)
            }
        }

        for (let group of fanOutGroups.values()) {
            if (group.length < 2) continue;
            let dir = group[0].route.toIndex < group[0].route.fromIndex ? -1 : 1;
            group.sort((a, b) => dir * (a.route.toIndex - b.route.toIndex));
            group.forEach(({effDropX, route}, idx) => {
                route.hitMode = {kind: 'fanOut', prevY: idx > 0 ? group[idx - 1].route.y2 : null, stemX: effDropX}
            })
        }

        for (let group of fanInGroups.values()) {
            if (group.length < 2) continue;
            let dir = group[0].route.toIndex < group[0].route.fromIndex ? -1 : 1;
            group.sort((a, b) => dir * (b.route.fromIndex - a.route.fromIndex));
            group.forEach(({effDropX, route}, idx) => {
                route.hitMode = {kind: 'fanIn', nextY: idx > 0 ? group[idx - 1].route.y1 : null, stemX: effDropX}
            })
        }

        // At most a quarter of the bar's height, with enough room for the center arrowhead on ordinary rows.
        let startOffset = Math.min(8, halfBar / 2);

        for (let route of candidates) {
            let minX = Math.min(route.x1, route.x2) - ARROW_STUB_PX,
                maxX = Math.max(route.x1, route.x2) + ARROW_STUB_PX;

            if (route.dropX !== null) {
                minX = Math.min(minX, route.dropX);
                maxX = Math.max(maxX, route.dropX)
            }

            if (route.fork) {
                minX = Math.min(minX, route.fork.stemX, route.fork.outX ?? route.x1);
                maxX = Math.max(maxX, route.fork.stemX, route.fork.outX ?? route.x1)
            }

            route.spanMin = Math.round(minX * 100) / 100;
            route.spanMax = Math.round(maxX * 100) / 100;

            if (route.type === 'SF' && !route.fromMilestone && startArrivals.has(route.fromId)) {
                route.startOffsetY = route.y2 < route.y1 ? -startOffset : startOffset
            }
        }

        return candidates
    }

    /**
     * @summary Releases only inputs constructed by this layer.
     * @param {...*} args Passed on to the component
     */
    destroy(...args) {
        let me     = this,
            inputs = [me.dependencyStore, me.taskStore, me.timeAxis];

        super.destroy(...args);
        for (let input of new Set(inputs)) {
            if (input && me.#ownedInputs.has(input) && !input.isDestroyed) input.destroy()
        }
    }

    /**
     * @summary Formats a link's lag for its label through {@link #labels}, for example `+2d`. Units follow
     * {@link Neo.gantt.Cascade#convertLagToMs}: `day(s)`, `hour(s)`, anything else minutes.
     * The value is shown as stored, unrounded, so the label never reads a delay other than the one scheduled.
     * @param {Number} lag                The signed lag
     * @param {String} [lagUnit='minute'] The lag's unit
     * @returns {String} The label text, empty without lag
     * @protected
     */
    formatLag(lag, lagUnit='minute') {
        let value = Number(lag);

        if (!value || !Number.isFinite(value)) {
            return ''
        }

        let unit = String(lagUnit || 'minute').toLowerCase(),
            key  = unit === 'day' || unit === 'days' ? 'lagDay' : unit === 'hour' || unit === 'hours' ? 'lagHour' : 'lagMinute';

        return String(this.labels?.[key] ?? '{lag}').replace('{lag}', `${value > 0 ? '+' : '-'}${Math.abs(value)}`)
    }

    /**
     * @summary Measures the stretch of the axis that a link avoids when it passes a row: the row's bar as drawn, or a
     * milestone's diamond with its label. Reads a raw row's fields without hydrating it.
     * @param {Object}   data
     * @param {Object}   data.axis        Active {@link Neo.timeline.TimeAxis}
     * @param {Number}   data.half        Half-diagonal in pixels of a milestone diamond
     * @param {String[]} data.idByIndex   Projected task ids indexed by visible row
     * @param {Number}   data.index       Visible row index
     * @param {Map}      data.plainFields Shared per-model plain-field cache for {@link #projectedTerminalFields}
     * @returns {{isSoft: Boolean, left: Number, right: Number}|null} `isSoft` for a summary bracket; null for a row without a bar
     * @protected
     */
    getRowBox({axis, half, idByIndex, index, plainFields}) {
        let me         = this,
            startField = me.startDateField,
            endField   = me.endDateField,
            task       = me.constructor.projectedTerminalFields({endField, index, plainFields, startField, store: me.taskStore}),
            span       = me.drawnSpans?.get(idByIndex[index]),
            start      = span?.[0] ?? task?.[startField],
            end        = span?.[1] ?? task?.[endField];

        if (!task || start == null || end == null) {
            return null
        }

        let isMilestone = Boolean(task.milestone),
            minWidth    = Math.max(1, Number(me.minBarWidthPx) || 4),
            left        = axis.dateToOffset(start) - (isMilestone ? half + 4 : 0),
            right       = axis.dateToOffset(end);

        return {
            isSoft: task.isLeaf === false && !isMilestone,
            left,
            right : isMilestone ? right + half + 84 : Math.max(left + minWidth, right)
        }
    }

    /**
     * @summary Computes the active horizontal and vertical viewport bounds for route selection.
     * @returns {{axisScroll: Number, bufferPx: Number, maxPx: Number, minPx: Number, pageHeight: Number, pageOffset: Number, scrollTop: Number, totalWidth: Number, viewportHeight: Number}}
     * @protected
     */
    getViewportWindow() {
        let me         = this,
            totalWidth = Math.max(1, me.timeAxis?.totalSize || 1),
            // Clamped as the scroll guard clamps it, so both read the same visible axis
            axisScroll = Math.max(0, Math.abs(me.scrollLeft || 0) - (me.axisLeft || 0)),
            bufferPx   = me.bufferPx || 0,
            minPx      = Math.max(0, axisScroll - bufferPx),
            maxPx      = Math.min(totalWidth, axisScroll + Math.max(1, me.viewportWidth || 1200) + bufferPx);

        return {
            axisScroll,
            bufferPx,
            maxPx,
            minPx,
            pageHeight    : me.#pageHeight,
            pageOffset    : me.#pageOffset,
            scrollTop     : me.#scrollTop,
            totalWidth,
            viewportHeight: me.#viewportHeight
        }
    }

    /**
     * @summary Indexes the finish terminals the chart draws, by row and by stretch of the axis, for
     * {@link #terminalBoxes}. A terminal sits at its bar's drawn finish: the span clamped to the axis and widened to
     * `minBarWidthPx`, as `Neo.timeline.Column` draws the bar, or a milestone diamond's far point; a bar off the axis is
     * not drawn and has none. Reads plain fields via {@link #projectedTerminalFields} so lazy stores stay unmaterialized;
     * function predicates on `dependencyCreation` are evaluated lazily per candidate row in {@link #terminalBoxes}.
     * @param {Object}   data
     * @param {Number}   data.half      Half the milestone diamond's diagonal
     * @param {String[]} data.idByIndex The projected task id of each row
     * @param {Number}   data.rowHeight Row height in pixels
     * @returns {Object} `{allowed: Map<Number, Boolean>, byRow: Map<Number, Number[]>, byBucket: Map<Number, Number[]>}`
     * @protected
     */
    indexTerminals({half, idByIndex, rowHeight}) {
        let me          = this,
            axis        = me.timeAxis,
            axisStart   = axis.start.getTime(),
            axisEnd     = axis.end.getTime(),
            minWidth    = Math.max(1, Number(me.minBarWidthPx) || 4),
            startField  = me.startDateField,
            endField    = me.endDateField,
            plainFields = new Map(),
            byRow       = new Map(),
            byBucket    = new Map(),
            time        = value => value instanceof Date ? value.getTime() : new Date(value).getTime();

        idByIndex.forEach((id, index) => {
            let task  = me.constructor.projectedTerminalFields({endField, index, plainFields, startField, store: me.taskStore}),
                span  = me.drawnSpans?.get(id),
                start = span?.[0] ?? task?.[startField],
                end   = span?.[1] ?? task?.[endField];

            if (!task || start == null || end == null) return;

            start = time(start);
            end   = time(end);
            // The column draws no bar off the axis
            if (!Events.intersectsRange(start, end, axisStart, axisEnd)) return;

            let x;
            if (task.milestone) {
                x = axis.dateToOffset(end) + half
            } else {
                let from = Math.max(axisStart, start),
                    left = axis.dateToOffset(from);
                x = left + Math.max(minWidth, axis.dateToOffset(Math.max(from, Math.min(axisEnd, end))) - left)
            }

            let bucket = Math.floor(x / TERMINAL_BUCKET_PX);
            byRow.set(index, [x, index * rowHeight + rowHeight / 2]);
            byBucket.has(bucket) ? byBucket.get(bucket).push(index) : byBucket.set(bucket, [index])
        });

        return {allowed: new Map(), byRow, byBucket}
    }

    /**
     * @summary Marks the cached compiled route set dirty so the next projection recompiles from the stores.
     * @protected
     */
    invalidateCompiledRoutes() {
        this.#hasCompiledRoutes = false
    }

    /**
     * @summary Returns `true` when `[scrollLeft, scrollLeft + viewportWidth]` steps outside the last projected
     * `[#projectedMinPx, #projectedMaxPx]` buffer window.
     * @description Delegates to {@link Neo.timeline.TimeAxis.needsReprojection}.
     * @param {Number} [scrollLeft=this.scrollLeft]       Center-content pixels, from which {@link #axisLeft} is subtracted
     * @param {Number} [viewportWidth=this.viewportWidth] The visible width in pixels
     * @returns {Boolean}
     */
    needsReprojection(scrollLeft, viewportWidth) {
        let me = this;

        return TimeAxis.needsReprojection({
            bufferPx          : me.bufferPx,
            hasProjectedWindow: me.#hasProjectedWindow,
            projectedMaxPx    : me.#projectedMaxPx,
            projectedMinPx    : me.#projectedMinPx,
            scrollLeft        : Math.abs(Number(scrollLeft ?? me.scrollLeft) || 0) - (me.axisLeft || 0),
            timeAxis          : me.timeAxis,
            viewportWidth     : (viewportWidth ?? me.viewportWidth) || 1200
        })
    }

    /**
     * @summary Re-projects the arrows after one of the layer's data or layout inputs changed. The first assignment
     * of an input and a write before the layer is constructed draw nothing: {@link #construct} projects once. An input
     * written by {@link #setSilent} leaves the projection to the end of that batch.
     * @param {*} oldValue The input's previous value; `undefined` marks its first assignment
     * @protected
     */
    onInputChange(oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            if (me.#batchDepth) {
                me.#pendingProjection = 2
            } else {
                me.project()
            }
        }
    }

    /**
     * @summary Lifecycle hook invoked immediately after {@link #compileRoutes} finishes (and with `[]` on
     * {@link #clearProjection}) so subclasses can build or clear a spatial route index.
     * @param {Object[]} routes Scroll-independent compiled route descriptors in dependency store order
     * @protected
     */
    onRoutesCompiled(routes) {}

    /**
     * @summary Re-selects and repaints arrows after a viewport or selection-only input changed, deferring inside
     * {@link #setSilent} without downgrading a pending full compilation.
     * @param {*} oldValue The input's previous value; `undefined` marks its first assignment
     * @protected
     */
    onViewportChange(oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            if (me.#batchDepth) {
                if (me.#pendingProjection < 1) me.#pendingProjection = 1
            } else {
                me.project({viewportOnly: true})
            }
        }
    }

    /**
     * @summary Projects all visible dependency arrows intersecting the active viewport into `this.vdom.html`
     * (escaped with `StringUtil.escapeHtml`) and triggers `this.update()` when the layer output changes.
     * @param {Object}  [options={}]
     * @param {Boolean} [options.viewportOnly=false] True when only viewport or selection inputs changed; skips
     * {@link #compileRoutes} when {@link #hasCompiledRoutes} and {@link #canReuseCompiledRoutes} are both true
     * @returns {Object[]} The projected `<path>` VDOM descriptors; each carries `hit` (its hit band's `d`, typed key
     * and accessible name) and `lagLabel` (the lag text and its inset and top, or null without lag)
     */
    project({viewportOnly=false}={}) {
        let me   = this,
            vdom = me.vdom;

        if (!vdom) {
            return []
        }

        if (!me.timeAxis || !me.taskStore || !me.dependencyStore) {
            return me.clearProjection()
        }

        if (!viewportOnly || !me.#hasCompiledRoutes || !me.canReuseCompiledRoutes()) {
            me.#compiledRoutes    = me.compileRoutes();
            me.#hasCompiledRoutes = true;
            me.onRoutesCompiled(me.#compiledRoutes)
        }

        let viewport = me.getViewportWindow();

        me.#hasProjectedWindow = true;
        me.#projectedMinPx     = viewport.minPx;
        me.#projectedMaxPx     = viewport.maxPx;
        me.#routes             = me.selectRoutes(me.#compiledRoutes, viewport);

        if (!me.canReuseCompiledRoutes()) {
            me.#compiledRoutes    = [];
            me.#hasCompiledRoutes = false
        }

        return me.renderRoutes()
    }

    /**
     * @summary Retires a replaced input created by this layer.
     * @param {*} value    The input being installed
     * @param {*} oldValue The input it replaces
     */
    releaseOwnedInput(value, oldValue) {
        if (oldValue && oldValue !== value && this.#ownedInputs.has(oldValue)) oldValue.destroy()
    }

    /**
     * @summary Paints the buffered routes in the same physical page as the rows without walking either Store.
     * @returns {Object[]} Projected path descriptors.
     * @protected
     */
    renderRoutes() {
        let me                = this,
            {vdom}            = me,
            depStore          = me.dependencyStore,
            rowHeight         = Math.max(1, me.rowHeight),
            totalHeight       = Math.min(me.#pageHeight, Math.max(rowHeight, me.taskStore.getCount() * rowHeight)),
            totalWidth        = Math.max(1, me.timeAxis.totalSize || 1),
            markerId          = `${me.id}__arrowhead`,
            activeMarkerId    = `${me.id}__arrowhead-active`,
            highlightMarkerId = `${me.id}__arrowhead-highlighted`,
            esc               = val => StringUtil.escapeHtml(String(val)),
            round             = value => Math.round(value * 100) / 100,
            // Labels of links arriving at the same point, counted to stack them instead of drawing one over another
            lagAnchors        = new Map(),
            paths             = me.#routes.map(({depart, dropX, edge, entry, fork, fromId, fromMilestone, fromTask, hitMode, index, startOffsetY, toId, toTask, type, x1, y1, x2, y2}) => {
                let id  = edge.id ?? `${fromId}-${toId}-${index}`,
                    key = String(id),
                    // Selection and removal address the record by the store's key, which need not be `id`
                    hitKey      = DependencyLayer.typedKey(depStore?.getKey(edge) ?? id),
                    titles      = {from: fromTask[me.titleField] ?? fromId, to: toTask[me.titleField] ?? toId},
                    // One pass, so a title reading `{to}` stays as written
                    name        = String(me.labels?.dependencyLink ?? '').replace(/\{(from|to)\}/g, (match, end) => String(titles[end])),
                    lag         = me.formatLag(edge.lag, edge.lagUnit),
                    highlighted = me.#highlightedDependencySet.has(key),
                    selected    = me.#selectedDependencySet.has(hitKey),
                    cls         = ['neo-gantt-dependency-arrow', `neo-type-${type.toLowerCase()}`],
                    ry1         = round(y1 - me.#pageOffset),
                    ry2         = round(y2 - me.#pageOffset),
                    d           = me.buildPathD({depart, dropX, entry, fork, fromMilestone, startOffsetY, type, x1, x2, y1: y1 - me.#pageOffset, y2: y2 - me.#pageOffset}),
                    // Keep shared fork/fan-out/fan-in stems purely visual so each link retains an exclusive pointer target
                    hitSourceD  = d,
                    hitD,
                    lagLabel    = null;

                if (fork) {
                    hitSourceD = `M ${round(fork.stemX)} ${ry2} L ${round(x2)} ${ry2}`
                } else if (hitMode?.kind === 'fanOut') {
                    let stemX = round(hitMode.stemX);
                    if (hitMode.prevY !== null) {
                        let startY = round(hitMode.prevY - me.#pageOffset + (y2 > y1 ? HIT_HALF_PX : -HIT_HALF_PX));
                        hitSourceD = `M ${stemX} ${startY} L ${stemX} ${ry2} L ${round(x2)} ${ry2}`
                    } else {
                        hitSourceD = `M ${stemX} ${ry2} L ${round(x2)} ${ry2}`
                    }
                } else if (hitMode?.kind === 'fanIn') {
                    let stemX = round(hitMode.stemX),
                        dir   = y2 < y1 ? -1 : 1;
                    if (hitMode.nextY !== null) {
                        let stopY = round(hitMode.nextY - me.#pageOffset - dir * HIT_HALF_PX);
                        hitSourceD = `M ${round(x1)} ${ry1} L ${stemX} ${ry1} L ${stemX} ${stopY}`
                    } else {
                        let tgtY = round(ry2 - dir * (rowHeight / 2));
                        hitSourceD = `M ${round(x1)} ${ry1} L ${stemX} ${ry1} L ${stemX} ${tgtY}`
                    }
                }

                if (lag) {
                    // Before the arrowhead, on the side the route arrives from: start links enter a start from the
                    // inline start, finish links a finish from the inline end. An adjacent link drops onto the top of
                    // its target or rises to its bottom: its label stands beside that last run, above or below the tip
                    let finish = type === 'FF' || type === 'SF',
                        below  = entry?.offsetY > 0,
                        tipX   = entry ? entry.x : x2,
                        tipY   = entry ? y2 + entry.offsetY : y2,
                        anchor = `${finish}|${round(tipX)}|${round(tipY)}`,
                        stack  = lagAnchors.get(anchor) || 0,
                        top    = round(tipY - me.#pageOffset + (below ? 1 : -1) * stack * LAG_STACK_PX);

                    lagAnchors.set(anchor, stack + 1);

                    lagLabel = finish
                        ? {text: lag, insetInlineStart: round(tipX + ARROW_STUB_PX), top}
                        : {text: lag, insetInlineEnd  : round(totalWidth - tipX + (entry ? LAG_GAP_PX : ARROW_STUB_PX)), top};

                    if (below) lagLabel.below = true
                }

                // The hit path's band stays off the finish dots it passes, so each dot keeps the pointer
                hitD = DependencyLayer.clipPathD({boxes: me.terminalBoxes(hitSourceD), d: hitSourceD, pad: HIT_HALF_PX});

                if (highlighted) cls.push('neo-gantt-dependency-arrow-highlighted');

                return {
                    tag         : 'path',
                    id          : `${me.id}__dep__${key}`,
                    cls,
                    d,
                    hit         : {d: hitD, key: hitKey, name},
                    lagLabel,
                    'marker-end': `url(#${highlighted ? highlightMarkerId : markerId})`,
                    data        : {dependencyId: key, fromId, toId, type, ...(highlighted ? {highlighted: 'true'} : {}), ...(selected ? {selected: 'true'} : {})}
                }
            }),
            escMarkerId          = esc(markerId),
            escActiveMarkerId    = esc(activeMarkerId),
            escHighlightMarkerId = esc(highlightMarkerId),
            escCompId            = esc(me.id),
            // The invisible clipped hit path takes the pointer, the visual halo traces the full rounded route, and only
            // the arrow carries `data-dependency-id`. Highlighted links paint last in the base SVG; selected links
            // paint in a top overlay SVG above both resting arrows and lag labels without changing `me.arrows` order.
            baseOrder            = [
                ...paths.filter(p => !p.data.selected && !p.data.highlighted),
                ...paths.filter(p => p.data.highlighted && !p.data.selected)
            ],
            selectedOrder        = paths.filter(p => p.data.selected),
            renderPaths          = list => list.map(p => (p.hit.d === null ? '' :
                `<path id="${escCompId}__hit__${esc(p.hit.key)}" class="neo-gantt-dependency-hit${p.data.selected ? ' neo-selected' : ''}" d="${esc(p.hit.d)}"` +
                ` role="img" aria-label="${esc(p.hit.name)}" data-dependency-hit="${esc(p.hit.key)}"></path>`) +
                `<path id="${esc(p.id)}__halo" class="neo-gantt-dependency-halo${p.data.selected ? ' neo-selected' : ''}" d="${esc(p.d)}"></path>` +
                `<path id="${esc(p.id)}" class="${esc(p.cls.join(' '))}" d="${esc(p.d)}" marker-end="${esc(p['marker-end'])}"` +
                ` data-dependency-id="${esc(p.data.dependencyId)}" data-from-id="${esc(p.data.fromId)}"` +
                ` data-to-id="${esc(p.data.toId)}" data-type="${esc(p.data.type)}"` +
                `${p.data.highlighted ? ' data-highlighted="true"' : ''}${p.data.selected ? ' data-selected="true"' : ''}></path>`
            ).join(''),
            pathHtml             = renderPaths(baseOrder),
            selectedSvgHtml      = selectedOrder.length
                ? `<svg id="${escCompId}__svg-selected" class="neo-gantt-dependency-svg neo-gantt-dependency-svg-selected" xmlns="http://www.w3.org/2000/svg"` +
                  ` style="--neo-gantt-marker-active:url(#${escActiveMarkerId})"` +
                  ` width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">${renderPaths(selectedOrder)}</svg>`
                : '',
            lagHtml              = paths.filter(p => p.lagLabel).map(({data, id, lagLabel}) => {
                let inset = 'insetInlineEnd' in lagLabel
                    ? `inset-inline-end:${lagLabel.insetInlineEnd}px`
                    : `inset-inline-start:${lagLabel.insetInlineStart}px`;

                return `<div id="${esc(id)}__lag" class="neo-gantt-dependency-lag${lagLabel.below ? ' neo-below' : ''}" style="${inset};top:${lagLabel.top}px"` +
                    ` data-dependency-lag="${esc(data.dependencyId)}">${esc(lagLabel.text)}</div>`
            }).join(''),
            nextStart       = `${me.axisLeft || 0}px`,
            nextWidth       = `${totalWidth}px`,
            nextHeight      = `${totalHeight}px`,
            nextHtml        =
                `<svg id="${escCompId}__svg" class="neo-gantt-dependency-svg" xmlns="http://www.w3.org/2000/svg"` +
                ` style="--neo-gantt-marker-active:url(#${escActiveMarkerId})"` +
                ` width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">` +
                `<defs id="${escCompId}__defs">` +
                `<marker id="${escMarkerId}" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" refX="6.2" refY="3" orient="auto" viewBox="0 0 7 6">` +
                `<path id="${escMarkerId}__path" class="neo-gantt-dependency-arrowhead" d="M 1 0.5 L 7 3 L 1 5.5 z"></path>` +
                `</marker>` +
                `<marker id="${escActiveMarkerId}" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" refX="6.5" refY="3" orient="auto" viewBox="0 0 7 6">` +
                `<path id="${escActiveMarkerId}__path" class="neo-gantt-dependency-arrowhead neo-gantt-dependency-arrowhead-active" d="M 1 0.5 L 7 3 L 1 5.5 z"></path>` +
                `</marker>` +
                `<marker id="${escHighlightMarkerId}" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" refX="6.5" refY="3" orient="auto" viewBox="0 0 7 6">` +
                `<path id="${escHighlightMarkerId}__path" class="neo-gantt-dependency-arrowhead neo-gantt-dependency-arrowhead-highlighted" d="M 1 0.5 L 7 3 L 1 5.5 z"></path>` +
                `</marker>` +
                `</defs>${pathHtml}</svg>${lagHtml}${selectedSvgHtml}`,
            overflowY       = Number.isFinite(me.#pageHeight) ? 'clip' : null,
            changed         = vdom.style.insetInlineStart !== nextStart || vdom.style.width !== nextWidth || vdom.style.height !== nextHeight ||
                vdom.html !== nextHtml || (vdom.style.overflowY ?? null) !== overflowY;

        me.arrows                   = paths;
        vdom.style.insetInlineStart = nextStart;
        vdom.style.width            = nextWidth;
        vdom.style.height           = nextHeight;
        if (overflowY) vdom.style.overflowY = overflowY;
        else delete vdom.style.overflowY;
        vdom.html         = nextHtml;

        if (changed && me.isConstructed) {
            me.update()
        }

        return paths
    }

    /**
     * @summary Selects the subset of compiled routes intersecting the active viewport window.
     * @param {Object[]} routes           Scroll-independent compiled routes from {@link #compileRoutes}
     * @param {Object}   viewport         Viewport descriptor from {@link #getViewportWindow}
     * @param {Number}   viewport.maxPx   Right horizontal buffer edge in axis pixels
     * @param {Number}   viewport.minPx   Left horizontal buffer edge in axis pixels
     * @returns {Object[]} Selected route descriptors in dependency store order
     * @protected
     */
    selectRoutes(routes, {maxPx, minPx}) {
        let paths = [];

        for (let route of routes) {
            if (route.spanMax >= minPx && route.spanMin <= maxPx) {
                paths.push(route)
            }
        }

        return paths
    }

    /**
     * @summary Writes several configs as one change, which `set()` does too: inputs among them project the arrows
     * once, after the last of them, from all the new values.
     * @param {Object} [values={}] The configs to write
     */
    setSilent(values={}) {
        let me = this;

        me.#batchDepth++;

        try {
            super.setSilent(values)
        } finally {
            me.#batchDepth--
        }

        if (!me.#batchDepth && me.#pendingProjection) {
            let pending = me.#pendingProjection;

            me.#pendingProjection = 0;

            // Silent like the batch: `set()` sends the update this projection asks for
            me.silentVdomUpdate = true;
            me.project({viewportOnly: pending === 1});
            me.silentVdomUpdate = false
        }
    }

    /**
     * @summary Keeps the overlay aligned with the center body's physical scroll page and vertical viewport bounds.
     * @param {Neo.grid.Body} body Center body whose fixed rows share this overlay.
     */
    syncScrollPage(body) {
        let me             = this,
            view           = body.gridContainer?.view,
            height         = view?.paged ? view.rowScroll.physicalExtent : Infinity,
            offset         = body.pageOffset || 0,
            scrollTop      = Number.isFinite(view?.scrollTop)       ? view.scrollTop       : me.#scrollTop,
            viewportHeight = Number.isFinite(view?.availableHeight) ? view.availableHeight : me.#viewportHeight,
            pageChanged    = height !== me.#pageHeight || offset !== me.#pageOffset,
            vertChanged    = scrollTop !== me.#scrollTop || viewportHeight !== me.#viewportHeight;

        if (pageChanged || vertChanged) {
            me.#pageHeight     = height;
            me.#pageOffset     = offset;
            me.#scrollTop      = scrollTop;
            me.#viewportHeight = viewportHeight;

            if (me.#hasProjectedWindow) {
                if (me.usesVerticalViewport()) {
                    me.project({viewportOnly: true})
                } else if (pageChanged) {
                    me.renderRoutes()
                }
            }
        }
    }

    /**
     * @summary The finish dots a route passes near, as boxes for {@link #clipPathD}, in the coordinates of its path.
     * Short runs look at the rows they touch; a run across many rows looks only at the terminals in its stretch of
     * the axis, so the work follows the route, not the rows it spans.
     * @param {String} d A route from {@link #buildPathD}
     * @returns {Object[]} Boxes as `{x0, y0, x1, y1}`
     * @protected
     */
    terminalBoxes(d) {
        let me        = this,
            terminals = me.#terminals;

        if (!terminals) return [];

        let rowHeight = Math.max(1, me.rowHeight),
            offset    = me.#pageOffset,
            reach     = TERMINAL_DOT.half + HIT_HALF_PX,
            points    = DependencyLayer.pathPoints(d),
            rows      = new Set();

        for (let n = 1; n < points.length; n++) {
            let [ax, ay] = points[n - 1],
                [bx, by] = points[n],
                top      = Math.floor((Math.min(ay, by) + offset - reach) / rowHeight),
                bottom   = Math.floor((Math.max(ay, by) + offset + reach) / rowHeight);

            if (bottom - top < 3) {
                for (let row = top; row <= bottom; row++) if (terminals.byRow.has(row)) rows.add(row)
            } else {
                let first = Math.floor((Math.min(ax, bx) - TERMINAL_DOT.after - HIT_HALF_PX) / TERMINAL_BUCKET_PX),
                    last  = Math.floor((Math.max(ax, bx) + TERMINAL_DOT.before + HIT_HALF_PX) / TERMINAL_BUCKET_PX);

                for (let bucket = first; bucket <= last; bucket++) {
                    for (let row of terminals.byBucket.get(bucket) || []) if (row >= top && row <= bottom) rows.add(row)
                }
            }
        }

        let allowed   = me.dependencyCreation,
            isAllowed = typeof allowed === 'function' ? row => {
                if (!terminals.allowed.has(row)) {
                    let task = me.taskStore.getAt(row);
                    terminals.allowed.set(row, Boolean(task && allowed(task, null)))
                }
                return terminals.allowed.get(row)
            } : null;

        return [...rows].filter(row => !isAllowed || isAllowed(row)).map(row => {
            let [x, y] = terminals.byRow.get(row);
            return {x0: x - TERMINAL_DOT.before, x1: x + TERMINAL_DOT.after, y0: y - offset - TERMINAL_DOT.half, y1: y - offset + TERMINAL_DOT.half}
        })
    }

    /**
     * @summary Reports whether this layer uses the stock static readers and instance route-geometry methods, with no
     * function predicate on `dependencyCreation`, so non-bar task commits cannot alter its compiled routes.
     * @returns {Boolean}
     * @protected
     */
    usesDefaultRouteGeometry() {
        let me    = this,
            ctor  = me.constructor,
            proto = DependencyLayer.prototype;

        return typeof me.dependencyCreation !== 'function' &&
            ctor.milestoneHalfSize       === DependencyLayer.milestoneHalfSize &&
            ctor.projectedEdgeEndpoints  === DependencyLayer.projectedEdgeEndpoints &&
            ctor.projectedTaskId         === DependencyLayer.projectedTaskId &&
            ctor.projectedTerminalFields === DependencyLayer.projectedTerminalFields &&
            me.buildPathD                === proto.buildPathD &&
            me.chooseDropX               === proto.chooseDropX &&
            me.collectObstacles          === proto.collectObstacles &&
            me.compileRoutes             === proto.compileRoutes &&
            me.getRowBox                 === proto.getRowBox &&
            me.indexTerminals            === proto.indexTerminals &&
            me.terminalBoxes             === proto.terminalBoxes
    }

    /**
     * @summary Reports whether vertical viewport changes delivered through {@link #syncScrollPage} trigger
     * viewport-only route re-selection. Returns `false` on the base layer, which clips horizontally only.
     * @returns {Boolean}
     * @protected
     */
    usesVerticalViewport() {
        return false
    }
}

export default Neo.setupClass(DependencyLayer);
