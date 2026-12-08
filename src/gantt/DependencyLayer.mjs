import ClassSystemUtil from '../util/ClassSystem.mjs';
import Component       from '../component/Base.mjs';
import DependencyStore from './DependencyStore.mjs';
import Events          from '../timeline/store/Events.mjs';
import RecordFactory   from '../data/RecordFactory.mjs';
import StringUtil      from '../util/String.mjs';
import TaskStore       from './TaskStore.mjs';
import TimeAxis        from '../timeline/TimeAxis.mjs';
import {isDescriptor}  from '../core/ConfigSymbols.mjs';

const ARROW_STUB_PX = 12,
      // Corner radius for orthogonal turns, clamped dynamically to half the shorter adjacent segment
      CORNER_RADIUS_PX         = 4,
      // Space between a lag label and the arrowhead of a link that drops onto or rises to its target
      LAG_GAP_PX               = 4,
      // Vertical step between the lag labels of links that arrive at the same point
      LAG_STACK_PX             = 12,
      // Least distance of a bar edge departure from either end of its source bar
      DEPART_INSET_PX          = 4,
      // Half the width of a link's hit band
      HIT_HALF_PX              = 4,
      // Clearance outside intermediate bar edges when picking an unobstructed vertical drop lane
      OBSTACLE_PAD_PX          = 2,
      // Maximum extra horizontal detour tolerated to avoid crossing a summary bracket (soft obstacle)
      SOFT_BYPASS_MAX_EXTRA_PX = 120,
      // Width of the stretches of the axis the finish terminals are indexed by
      TERMINAL_BUCKET_PX       = 64,
      // A bar's finish dot, hovered (scaled 1.3): 1.5 px before the finish to 11.5 px beyond, 6.5 px above and below
      // its centre. Hit bands stay off it; they may overlap the transparent padding around it, so a link squeezed
      // beside a dot keeps a stretch of band
      TERMINAL_DOT             = {after: 11.5, before: 1.5, half: 6.5};

/**
 * @summary Single SVG dependency-arrow overlay (`Neo.gantt.DependencyLayer`) for `Neo.gantt.Container`.
 * @description Renders directed task dependencies (`FS`, `SS`, `FF`, `SF`) inside a single `<svg>` element layered over
 * the center timeline track, from `axisLeft`, where the timeline starts in its scrolling region. Only dependencies
 * whose source and target tasks are currently expanded in `taskStore` and whose horizontal span intersects the axis
 * window `[left - bufferPx, left + viewportWidth + bufferPx]`, `left` being `max(0, scrollLeft - axisLeft)`, are
 * projected into `<path class="neo-gantt-dependency-arrow">` descriptors.
 *
 * The layer replaces the visible arrows and their marker definitions together as one SVG fragment. Each arrow lies
 * on a wider transparent hit path (`.neo-gantt-dependency-hit`) that takes the pointer and names the link for
 * assistive technology, and a link with a non-zero `lag` gets an HTML label (`.neo-gantt-dependency-lag`) before its
 * arrowhead. The label stays outside the SVG, so it still reads correctly where the SVG mirrors in RTL.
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
     * In-flight spans by task id that links attach to instead of their tasks' dates. The owning chart shares its
     * {@link Neo.gantt.Container#drawnSpans}, so a link follows a moving bar.
     * @member {Map<String, Number[]>|null} drawnSpans=null
     */
    drawnSpans = null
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
     * True when an input changed inside a running batch, which projects once when it ends.
     * @member {Boolean} #needsProjection=false
     * @private
     */
    #needsProjection = false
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
     * The finish terminals of the last projection, from {@link #indexTerminals}; null without link creation.
     * @member {Object|null} #terminals=null
     * @private
     */
    #terminals = null
    /**
     * Typed keys of `selectedDependencyIds` (see {@link #typedKey}) for $O(1)$ lookup during SVG arrow projection.
     * @member {Set<String>} #selectedDependencySet
     * @private
     */
    #selectedDependencySet = new Set()

    /**
     * @summary Constructs the layer and projects its first arrows.
     * @param {Object} config The instance config
     */
    construct(config) {
        super.construct(config);
        this.project()
    }

    /**
     * @summary Moves the layer and its window to the new start of the time axis.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAxisLeft(value, oldValue) {
        this.onInputChange(oldValue)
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
        this.onInputChange(oldValue)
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
     * @summary Re-projects the hit paths around the finish terminals of bars drawn at the new minimum width.
     * @param {Number} value    The narrowest bar in pixels
     * @param {Number} oldValue The previous minimum
     * @protected
     */
    afterSetMinBarWidthPx(value, oldValue) {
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
     * @summary Updates `#highlightedDependencySet` and re-projects arrows when `highlightedDependencyIds` changes.
     * @param {Array<String|Number>|null} value
     * @param {Array<String|Number>|null} oldValue
     * @protected
     */
    afterSetHighlightedDependencyIds(value, oldValue) {
        this.#highlightedDependencySet = new Set(
            Array.isArray(value) ? value.map(id => String(id)) : []
        );

        this.onInputChange(oldValue)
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
        if (oldValue !== undefined && this.isConstructed && this.needsReprojection(value, this.viewportWidth)) {
            this.onInputChange(oldValue)
        }
    }

    /**
     * @summary Updates `#selectedDependencySet` and re-projects arrows when `selectedDependencyIds` changes.
     * @param {Array<String|Number>|null} value    The keys of the links to draw as selected
     * @param {Array<String|Number>|null} oldValue The keys drawn as selected before
     * @protected
     */
    afterSetSelectedDependencyIds(value, oldValue) {
        this.#selectedDependencySet = new Set(
            Array.isArray(value) ? value.map(id => DependencyLayer.typedKey(id)) : []
        );

        this.onInputChange(oldValue)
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
        if (oldValue !== undefined && this.isConstructed && this.needsReprojection(this.scrollLeft, value)) {
            this.onInputChange(oldValue)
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
     * @summary Connects dependency anchors with a rounded orthogonal SVG path.
     * @description Every interior turn rounds via {@link #formatRoundedPath} so adjacent elbows, overlapping returns,
     * forks, and obstacle-clear bypasses share one visual grammar. When `dropX` is supplied by {@link #chooseDropX},
     * multi-row links drop through that unobstructed vertical lane instead of slicing across intervening bars.
     * @param {Number}  x1                    The link's start x in pixels
     * @param {Number}  y1                    The link's start y in pixels
     * @param {Number}  x2                    The link's end x in pixels
     * @param {Number}  y2                    The link's end y in pixels
     * @param {String}  [type='FS']           `'FS' | 'SS' | 'FF' | 'SF'`
     * @param {Boolean} [fromMilestone=false] True when the source is a milestone, whose label stands right of its diamond
     * @param {Number}  [startOffsetY=0]      Vertical offset from the source row center for an SF departure
     * @param {Object}  [entry=null]          Optional top/bottom entry, with axis x and signed offset from target row center
     * @param {Object}  [fork=null]           Optional shared stem, as `{stemX, outX}`
     * @param {Object}  [depart=null]         Optional bar edge departure, with axis x and signed offset from source row center
     * @param {Number}  [dropX=null]          Optional obstacle-clear vertical drop lane in axis pixels
     * @returns {String}
     */
    buildPathD(x1, y1, x2, y2, type='FS', fromMilestone=false, startOffsetY=0, entry=null, fork=null, depart=null, dropX=null) {
        let normType = String(type || 'FS').toUpperCase(),
            round    = value => Math.round(value * 100) / 100,
            r1       = round(x1),
            ry1      = round(y1),
            r2       = round(x2),
            ry2      = round(y2),
            half     = Math.max(1, this.rowHeight) / 2,
            dir      = ry2 < ry1 ? -1 : 1;

        if (fork) {
            let stemX = round(fork.stemX);
            if (fork.outX !== undefined) {
                let outX = round(fork.outX),
                    jogY = round(ry1 + dir * half);
                return DependencyLayer.formatRoundedPath([[r1, ry1], [outX, ry1], [outX, jogY], [stemX, jogY], [stemX, ry2], [r2, ry2]])
            }
            return DependencyLayer.formatRoundedPath([[r1, ry1], [stemX, ry1], [stemX, ry2], [r2, ry2]])
        }

        if (entry) {
            let turnX = round(entry.x),
                edgeY = round(y2 + entry.offsetY);
            return DependencyLayer.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, edgeY]])
        }

        if (depart) {
            let departX = round(depart.x),
                edgeY   = round(y1 + depart.offsetY),
                inX     = round(x2 - ARROW_STUB_PX),
                laneX   = dropX !== null ? round(dropX) : inX,
                turnY   = round(y1 + Math.sign(depart.offsetY) * half);

            if (laneX <= inX) {
                let pts = departX === laneX
                    ? [[departX, edgeY], [laneX, ry2], [r2, ry2]]
                    : [[departX, edgeY], [departX, turnY], [laneX, turnY], [laneX, ry2], [r2, ry2]];
                return DependencyLayer.formatRoundedPath(pts)
            }
            let tgtY = round(ry2 - dir * half);
            return DependencyLayer.formatRoundedPath([[departX, edgeY], [departX, turnY], [laneX, turnY], [laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2]])
        }

        if (normType === 'SS') {
            let turnX = dropX !== null ? round(dropX) : round(Math.min(r1, r2) - ARROW_STUB_PX);
            return DependencyLayer.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, ry2], [r2, ry2]])
        }

        if (normType === 'FF') {
            let turnX = dropX !== null ? round(dropX) : round(Math.max(r1, r2) + ARROW_STUB_PX);
            return DependencyLayer.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, ry2], [r2, ry2]])
        }

        if (normType === 'SF') {
            let outX   = round(r1 - ARROW_STUB_PX),
                inX    = round(r2 + ARROW_STUB_PX),
                laneX  = dropX !== null ? round(dropX) : inX,
                startY = round(y1 + startOffsetY),
                srcY   = round(ry1 + dir * half);

            if (laneX >= inX) {
                return DependencyLayer.formatRoundedPath([[r1, startY], [outX, startY], [outX, srcY], [laneX, srcY], [laneX, ry2], [r2, ry2]])
            }
            let tgtY = round(ry2 - dir * half);
            return DependencyLayer.formatRoundedPath([[r1, startY], [outX, startY], [outX, srcY], [laneX, srcY], [laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2]])
        }

        let outX  = round(r1 + ARROW_STUB_PX),
            inX   = round(r2 - ARROW_STUB_PX),
            laneX = dropX !== null
                ? round(dropX)
                : (!fromMilestone && r2 >= r1 + ARROW_STUB_PX * 2 ? round((r1 + r2) / 2) : inX),
            srcY  = round(ry1 + dir * half),
            tgtY  = round(ry2 - dir * half),
            pts   = !fromMilestone && laneX >= outX
                ? [[r1, ry1], [laneX, ry1]]
                : [[r1, ry1], [outX, ry1], [outX, srcY], [laneX, srcY]];

        if (laneX <= inX) {
            pts.push([laneX, ry2], [r2, ry2])
        } else {
            pts.push([laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2])
        }

        return DependencyLayer.formatRoundedPath(pts)
    }

    /**
     * @summary Picks the shortest unobstructed vertical drop lane for a multi-row link.
     * @description Prefers `preferredX` or an open forward corridor when clear of intermediate leaf bars and summary
     * brackets, then tries `fallbackX` (typically `inX`), and otherwise bypasses the blocking bar cluster left or right
     * by minimum detour cost. Avoids summary brackets (`soft`) whenever doing so costs no more than
     * `SOFT_BYPASS_MAX_EXTRA_PX` beyond the leaf-only bypass.
     * @param {Number}   preferredX  Default vertical drop coordinate in axis pixels
     * @param {Number}   x1          Source anchor x in pixels
     * @param {Number}   x2          Target anchor x in pixels
     * @param {Object[]} hard        Intermediate leaf-bar and milestone intervals `{left, right}`
     * @param {Object[]} soft        Intermediate summary-bracket intervals `{left, right}`
     * @param {Number}   [corridorMin=null] Optional forward corridor lower x bound
     * @param {Number}   [corridorMax=null] Optional forward corridor upper x bound
     * @param {Number}   [fallbackX=null]   Optional secondary preferred lane (e.g. target entry stub)
     * @returns {Number} Chosen drop x coordinate in axis pixels
     * @protected
     */
    chooseDropX(preferredX, x1, x2, hard, soft, corridorMin=null, corridorMax=null, fallbackX=null) {
        if (!hard.length && !soft.length) {
            return preferredX
        }

        let all     = [...hard, ...soft],
            isClear = (x, boxes) => !boxes.some(box => x > box.left - OBSTACLE_PAD_PX && x < box.right + OBSTACLE_PAD_PX),
            cost    = x => Math.abs(x - x1) + Math.abs(x - x2),
            bypass  = (seedX, boxes) => {
                if (isClear(seedX, boxes)) return seedX;

                let leftX  = seedX,
                    rightX = seedX;

                for (let step = 0; step < boxes.length + 1; step++) {
                    let hit = boxes.find(box => leftX > box.left - OBSTACLE_PAD_PX && leftX < box.right + OBSTACLE_PAD_PX);
                    if (!hit) break;
                    leftX = hit.left - ARROW_STUB_PX
                }

                for (let step = 0; step < boxes.length + 1; step++) {
                    let hit = boxes.find(box => rightX > box.left - OBSTACLE_PAD_PX && rightX < box.right + OBSTACLE_PAD_PX);
                    if (!hit) break;
                    rightX = hit.right + ARROW_STUB_PX
                }

                if (leftX < 2) return rightX;

                let leftCost  = cost(leftX),
                    rightCost = cost(rightX);

                return leftCost <= rightCost ? leftX : rightX
            };

        if (isClear(preferredX, all)) {
            return preferredX
        }

        if (corridorMin !== null && corridorMax !== null && corridorMax >= corridorMin) {
            let candidates = [preferredX];

            for (let box of all) {
                if (box.right >= corridorMin - OBSTACLE_PAD_PX && box.left <= corridorMax + OBSTACLE_PAD_PX) {
                    if (box.left - ARROW_STUB_PX >= corridorMin && box.left - ARROW_STUB_PX <= corridorMax) candidates.push(box.left - ARROW_STUB_PX);
                    if (box.right + ARROW_STUB_PX >= corridorMin && box.right + ARROW_STUB_PX <= corridorMax) candidates.push(box.right + ARROW_STUB_PX)
                }
            }

            let bestAll = candidates.filter(x => isClear(x, all)).sort((a, b) => Math.abs(a - preferredX) - Math.abs(b - preferredX))[0];
            if (bestAll !== undefined) return bestAll
        }

        if (fallbackX !== null && isClear(fallbackX, all)) {
            return fallbackX
        }

        let hardCandidate = bypass(preferredX, hard),
            allCandidate  = bypass(preferredX, all);

        if (fallbackX !== null && isClear(fallbackX, hard) && cost(fallbackX) < cost(hardCandidate)) {
            hardCandidate = fallbackX
        }

        if (cost(allCandidate) <= cost(hardCandidate) + SOFT_BYPASS_MAX_EXTRA_PX) {
            return allCandidate
        }

        return hardCandidate
    }

    /**
     * @summary Collects intermediate row bar intervals strictly between `fromRow` and `toRow` without hydrating raw rows.
     * @param {Number}   fromRow     Source visible row index
     * @param {Number}   toRow       Target visible row index
     * @param {String[]} idByIndex   Projected task ids indexed by visible row
     * @param {Object}   axis        Active {@link Neo.timeline.TimeAxis}
     * @param {Number}   half        Half-diagonal in pixels of a milestone diamond
     * @param {Map}      plainFields Shared per-model plain-field cache for {@link #projectedTerminalFields}
     * @returns {{hard: Object[], soft: Object[]}} Leaf/milestone (`hard`) and summary (`soft`) bar intervals
     * @protected
     */
    collectObstacles(fromRow, toRow, idByIndex, axis, half, plainFields) {
        let me         = this,
            hard       = [],
            soft       = [],
            start      = Math.min(fromRow, toRow) + 1,
            end        = Math.max(fromRow, toRow) - 1,
            startField = me.startDateField,
            endField   = me.endDateField,
            minWidth   = Math.max(1, Number(me.minBarWidthPx) || 4);

        for (let rowIdx = start; rowIdx <= end; rowIdx++) {
            let task = me.constructor.projectedTerminalFields(me.taskStore, rowIdx, startField, endField, plainFields);
            if (!task) continue;

            let rowId   = idByIndex[rowIdx],
                rowSpan = me.drawnSpans?.get(rowId),
                rStart  = rowSpan?.[0] ?? task[startField],
                rEnd    = rowSpan?.[1] ?? task[endField];

            if (rStart == null || rEnd == null) continue;

            let isMile = Boolean(task.milestone),
                left   = axis.dateToOffset(rStart) - (isMile ? half + 4 : 0),
                right  = isMile
                    ? axis.dateToOffset(rEnd) + half + 84
                    : Math.max(left + minWidth, axis.dateToOffset(rEnd));

            if (task.isLeaf === false && !isMile) {
                soft.push({left, right})
            } else {
                hard.push({left, right})
            }
        }

        return {hard, soft}
    }

    /**
     * @summary Releases only inputs constructed by this layer.
     * @param {...*} args Passed on to the component
     */
    destroy(...args) {
        let inputs = [this.dependencyStore, this.taskStore, this.timeAxis];
        super.destroy(...args);
        for (let input of new Set(inputs)) {
            if (input && this.#ownedInputs.has(input) && !input.isDestroyed) input.destroy()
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
     * @summary Formats an orthogonal polyline as an SVG `M`/`L`/`Q` path with dynamically clamped corner rounding.
     * @param {Number[][]} points                    Ordered `[x, y]` vertices
     * @param {Number}     [radius=CORNER_RADIUS_PX] Maximum corner radius in pixels
     * @returns {String}
     * @protected
     */
    static formatRoundedPath(points, radius=CORNER_RADIUS_PX) {
        let round = value => Math.round(value * 100) / 100,
            dedup = [];

        for (let pt of points) {
            if (!dedup.length || Math.hypot(pt[0] - dedup[dedup.length - 1][0], pt[1] - dedup[dedup.length - 1][1]) > 0.05) {
                dedup.push(pt)
            }
        }

        if (dedup.length < 2) {
            return dedup.length ? `M ${round(dedup[0][0])} ${round(dedup[0][1])}` : ''
        }

        let clean = [dedup[0]];
        for (let i = 1; i < dedup.length - 1; i++) {
            let a    = clean[clean.length - 1],
                b    = dedup[i],
                c    = dedup[i + 1],
                colX = Math.abs(a[0] - b[0]) < 0.05 && Math.abs(b[0] - c[0]) < 0.05,
                colY = Math.abs(a[1] - b[1]) < 0.05 && Math.abs(b[1] - c[1]) < 0.05;
            if (!colX && !colY) clean.push(b)
        }
        clean.push(dedup[dedup.length - 1]);

        let out = [`M ${round(clean[0][0])} ${round(clean[0][1])}`];

        for (let i = 1; i < clean.length - 1; i++) {
            let p0   = clean[i - 1],
                p1   = clean[i],
                p2   = clean[i + 1],
                dx1  = p1[0] - p0[0],
                dy1  = p1[1] - p0[1],
                len1 = Math.hypot(dx1, dy1),
                dx2  = p2[0] - p1[0],
                dy2  = p2[1] - p1[1],
                len2 = Math.hypot(dx2, dy2),
                r    = Math.min(radius, len1 / 2, len2 / 2);

            if (r < 0.5) {
                out.push(`L ${round(p1[0])} ${round(p1[1])}`)
            } else {
                let ax = round(p1[0] - (dx1 / len1) * r),
                    ay = round(p1[1] - (dy1 / len1) * r),
                    bx = round(p1[0] + (dx2 / len2) * r),
                    by = round(p1[1] + (dy2 / len2) * r);
                out.push(`L ${ax} ${ay} Q ${round(p1[0])} ${round(p1[1])} ${bx} ${by}`)
            }
        }

        let last = clean[clean.length - 1];
        out.push(`L ${round(last[0])} ${round(last[1])}`);
        return out.join(' ')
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
     * @summary Returns `true` when `[scrollLeft, scrollLeft + viewportWidth]` steps outside the last projected
     * `[#projectedMinPx, #projectedMaxPx]` buffer window.
     * @description Delegates to {@link Neo.timeline.TimeAxis.needsReprojection}.
     * @param {Number} [scrollLeft=this.scrollLeft]       Center-content pixels, from which {@link #axisLeft} is subtracted
     * @param {Number} [viewportWidth=this.viewportWidth] The visible width in pixels
     * @returns {Boolean}
     */
    needsReprojection(scrollLeft=this.scrollLeft, viewportWidth=this.viewportWidth) {
        return TimeAxis.needsReprojection({
            bufferPx          : this.bufferPx,
            hasProjectedWindow: this.#hasProjectedWindow,
            projectedMaxPx    : this.#projectedMaxPx,
            projectedMinPx    : this.#projectedMinPx,
            scrollLeft        : Math.abs(Number(scrollLeft) || 0) - (this.axisLeft || 0),
            timeAxis          : this.timeAxis,
            viewportWidth     : viewportWidth || 1200
        })
    }

    /**
     * @summary Re-projects the arrows after one of the layer's inputs changed. The first assignment of an input
     * and a write before the layer is constructed draw nothing: {@link #construct} projects once. An input
     * written by {@link #setSilent} leaves the projection to the end of that batch.
     * @param {*} oldValue The input's previous value; `undefined` marks its first assignment
     * @protected
     */
    onInputChange(oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            if (me.#batchDepth) {
                me.#needsProjection = true
            } else {
                me.project()
            }
        }
    }

    /**
     * @summary Projects all visible dependency arrows intersecting the buffered horizontal window into `this.vdom.html`
     * (escaped with `StringUtil.escapeHtml`) and triggers `this.update()` when the layer output changes.
     * @returns {Object[]} The projected `<path>` VDOM descriptors; each carries `hit` (its hit band's `d`, typed key
     * and accessible name) and `lagLabel` (the lag text and its inset and top, or null without lag)
     */
    project() {
        let me        = this,
            axis      = me.timeAxis,
            taskStore = me.taskStore,
            depStore  = me.dependencyStore,
            vdom      = me.vdom;

        if (!vdom) {
            return []
        }

        if (!axis || !taskStore || !depStore) {
            let hadHtml = Boolean(vdom.html);

            me.#routes             = [];
            me.arrows              = [];
            me.#hasProjectedWindow = false;
            me.#projectedMinPx     = 0;
            me.#projectedMaxPx     = 0;
            vdom.html              = '';
            delete vdom.style.height;
            delete vdom.style.width;
            delete vdom.style.overflowY;

            if (hadHtml && me.isConstructed) {
                me.update()
            }

            return []
        }

        let depCount   = depStore.getCount(),
            rowHeight  = Math.max(1, me.rowHeight),
            marginPct  = Math.min(45, Math.max(0, Number(me.barMarginPct) || 0)),
            halfBar    = rowHeight * (50 - marginPct) / 100,
            totalWidth = Math.max(1, axis.totalSize || 1),
            // Clamped as the scroll guard clamps it, so both read the same visible axis
            axisScroll = Math.max(0, Math.abs(me.scrollLeft || 0) - (me.axisLeft || 0)),
            minPx      = Math.max(0, axisScroll - (me.bufferPx || 0)),
            maxPx      = Math.min(totalWidth, axisScroll + Math.max(1, me.viewportWidth || 1200) + (me.bufferPx || 0)),
            indexById  = new Map(),
            idByIndex  = [],
            candidates = [],
            paths      = [];

        const startArrivals = new Set();

        me.#hasProjectedWindow = true;
        me.#projectedMinPx     = minPx;
        me.#projectedMaxPx     = maxPx;

        if (depCount) {
            let rows     = taskStore.items,
                plainIds = new Map();
            for (let i = 0; i < rows.length; i++) {
                let row = rows[i];
                if (row) {
                    let id = String(me.constructor.projectedTaskId(taskStore, row, i, plainIds));
                    indexById.set(id, i);
                    idByIndex[i] = id
                }
            }
        }

        let half = me.constructor.milestoneHalfSize(rowHeight);

        me.#terminals = me.dependencyCreation && depCount ? me.indexTerminals(idByIndex, rowHeight, half) : null;

        for (let i = 0; i < depCount; i++) {
            let edge = depStore.getAt(i);
            if (!edge) {
                continue
            }

            let fromId    = String(edge.fromId ?? ''),
                toId      = String(edge.toId   ?? ''),
                fromIndex = indexById.get(fromId),
                toIndex   = indexById.get(toId);

            if (fromIndex === undefined || toIndex === undefined) {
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

            // Count arrivals before horizontal culling so a departure does not jump as the window scrolls.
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
        // compact link's target. Decided before horizontal culling, so scrolling does not change a route
        let compact             = new Set(candidates.filter(r => r.entry).map(r => `${Math.sign(r.toIndex - r.fromIndex)}|${r.fromId}`)),
            obstaclePlainFields = new Map(),
            obstacleCache       = new Map(),
            getObstacles        = (a, b) => {
                let lo  = Math.min(a, b),
                    hi  = Math.max(a, b),
                    key = `${lo}|${hi}`;
                if (!obstacleCache.has(key)) {
                    obstacleCache.set(key, me.collectObstacles(lo, hi, idByIndex, axis, half, obstaclePlainFields))
                }
                return obstacleCache.get(key)
            };

        for (let route of candidates) {
            let {fromId, fromIndex, fromLeft, toIndex, x1, x2} = route,
                direction = Math.sign(toIndex - fromIndex),
                departX   = Math.min(x2 - ARROW_STUB_PX, x1 - DEPART_INSET_PX);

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

            let {hard, soft}   = getObstacles(route.fromIndex, route.toIndex),
                {type, x1, x2} = route;

            if (type === 'FS') {
                let wide      = !route.fromMilestone && !route.depart && x2 >= x1 + ARROW_STUB_PX * 2,
                    preferred = wide ? (x1 + x2) / 2 : x2 - ARROW_STUB_PX;
                route.dropX = me.chooseDropX(
                    preferred, x1, x2, hard, soft,
                    wide ? x1 + ARROW_STUB_PX : null,
                    wide ? x2 - ARROW_STUB_PX : null,
                    x2 - ARROW_STUB_PX
                )
            } else if (type === 'SS') {
                let preferred = Math.min(x1, x2) - ARROW_STUB_PX;
                route.dropX = me.chooseDropX(preferred, x1, x2, hard, soft)
            } else if (type === 'FF') {
                let preferred = Math.max(x1, x2) + ARROW_STUB_PX;
                route.dropX = me.chooseDropX(preferred, x1, x2, hard, soft)
            } else if (type === 'SF') {
                let preferred = x2 + ARROW_STUB_PX;
                route.dropX = me.chooseDropX(preferred, x1, x2, hard, soft)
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

            let spanMin = Math.round(minX * 100) / 100,
                spanMax = Math.round(maxX * 100) / 100;

            if (spanMax >= minPx && spanMin <= maxPx) {
                paths.push(route)
            }
        }

        // At most a quarter of the bar's height, with enough room for the center arrowhead on ordinary rows.
        let startOffset = Math.min(8, halfBar / 2);

        for (let path of paths) {
            if (path.type === 'SF' && !path.fromMilestone && startArrivals.has(path.fromId)) {
                path.startOffsetY = path.y2 < path.y1 ? -startOffset : startOffset
            }
        }

        me.#routes = paths;
        return me.renderRoutes()
    }

    /**
     * @summary Gets the same endpoint id as a native Record without materializing a plain-id task.
     * Other fields on a raw row may already have been derived by its Store.
     * @param {Neo.gantt.TaskStore} store    The task store that holds the row
     * @param {Object}              row      A record, or a raw row of the store
     * @param {Number}              index    Visible row index
     * @param {Map}                 plainIds Per-projection cache by row model
     * @returns {*} Native projected task id
     */
    static projectedTaskId(store, row, index, plainIds) {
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
     * @param {Neo.gantt.TaskStore} store       The task store that holds the row
     * @param {Number}              index       Visible row index
     * @param {String}              startField  Name of the task start-date field
     * @param {String}              endField    Name of the task end-date field
     * @param {Map}                 plainFields Per-projection cache by row model
     * @returns {Object|null} Hydrated record or plain field view `{[startField], [endField], milestone, isLeaf}`
     * @protected
     */
    static projectedTerminalFields(store, index, startField, endField, plainFields) {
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
     * @summary The corners of a route, as straight runs: a rounded corner becomes the two runs through its control
     * point, at most a pixel off the curve.
     * @param {String} d An `M`, `L` and `Q` path from {@link #buildPathD}
     * @returns {Number[][]} The points as `[x, y]`
     * @protected
     */
    static pathPoints(d) {
        let tokens = d.trim().split(/\s+/),
            points = [],
            i      = 0;

        while (i < tokens.length) {
            let count = tokens[i] === 'Q' ? 2 : 1;
            for (let n = 0; n < count; n++) points.push([Number(tokens[i + 1 + n * 2]), Number(tokens[i + 2 + n * 2])]);
            i += 1 + count * 2
        }

        return points
    }

    /**
     * @summary Leaves the parts of a route out where a band of `pad` pixels on each side of it would enter one of
     * the boxes, as straight runs (see {@link #pathPoints}). A run grows the boxes across its course only: a butt-capped
     * band does not reach beyond the ends of its run.
     * @param {String}   d       An `M`, `L` and `Q` path from {@link #buildPathD}
     * @param {Object[]} boxes   Boxes as `{x0, y0, x1, y1}`
     * @param {Number}   [pad=0] Half the band's width
     * @returns {String|null} The remaining runs, one subpath per stretch, or `null` when the boxes cover the route
     * @protected
     */
    static clipPathD(d, boxes, pad=0) {
        let points = DependencyLayer.pathPoints(d),
            parts  = [],
            round  = value => Math.round(value * 100) / 100,
            last   = null;

        for (let n = 1; n < points.length; n++) {
            let [ax, ay] = points[n - 1],
                [bx, by] = points[n],
                dx       = bx - ax,
                dy       = by - ay,
                padX     = dx === 0 || dy !== 0 ? pad : 0,
                padY     = dy === 0 || dx !== 0 ? pad : 0,
                // The stretch of this run inside each box, as fractions of the run (Liang-Barsky)
                inside   = boxes.map(box => {
                    let x0 = box.x0 - padX, x1 = box.x1 + padX, y0 = box.y0 - padY, y1 = box.y1 + padY,
                        t0 = 0, t1 = 1;
                    for (let [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
                        if (p === 0) { if (q < 0) return null; continue }
                        if (p < 0) t0 = Math.max(t0, q / p);
                        else       t1 = Math.min(t1, q / p)
                    }
                    return t0 < t1 ? [t0, t1] : null
                }).filter(Boolean).sort((a, b) => a[0] - b[0]),
                from     = 0;

            for (let [t0, t1] of [...inside, [1, 1]]) {
                if (t0 > from) {
                    let start = [round(ax + dx * from), round(ay + dy * from)],
                        end   = [round(ax + dx * t0),   round(ay + dy * t0)];

                    if (!last || last[0] !== start[0] || last[1] !== start[1]) parts.push(`M ${start[0]} ${start[1]}`);
                    parts.push(`L ${end[0]} ${end[1]}`);
                    last = end
                }
                from = Math.max(from, t1)
            }
        }

        return parts.length ? parts.join(' ') : null
    }

    /**
     * @summary Indexes the finish terminals the chart draws, by row and by stretch of the axis, for
     * {@link #terminalBoxes}. A terminal sits at its bar's drawn finish: the span clamped to the axis and widened to
     * `minBarWidthPx`, as `Neo.timeline.Column` draws the bar, or a milestone diamond's far point; a bar off the axis is
     * not drawn and has none. Reads plain fields via {@link #projectedTerminalFields} so lazy stores stay unmaterialized;
     * function predicates on `dependencyCreation` are evaluated lazily per candidate row in {@link #terminalBoxes}.
     * @param {String[]} idByIndex The projected task id of each row
     * @param {Number}   rowHeight Row height in pixels
     * @param {Number}   half      Half the milestone diamond's diagonal
     * @returns {Object} `{allowed: Map<Number, Boolean>, byRow: Map<Number, Number[]>, byBucket: Map<Number, Number[]>}`
     * @protected
     */
    indexTerminals(idByIndex, rowHeight, half) {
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
            let task  = me.constructor.projectedTerminalFields(me.taskStore, index, startField, endField, plainFields),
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
            highlightMarkerId = `${me.id}__arrowhead-highlighted`,
            esc               = val => StringUtil.escapeHtml(String(val)),
            round             = value => Math.round(value * 100) / 100,
            // Labels of links arriving at the same point, counted to stack them instead of drawing one over another
            lagAnchors        = new Map(),
            paths             = me.#routes.map(({depart, dropX, edge, entry, fork, fromId, fromMilestone, fromTask, hitMode, index, startOffsetY, toId, toTask, type, x1, y1, x2, y2}) => {
                let id          = edge.id ?? `${fromId}-${toId}-${index}`,
                    key         = String(id),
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
                    d           = me.buildPathD(x1, y1 - me.#pageOffset, x2, y2 - me.#pageOffset, type, fromMilestone, startOffsetY, entry, fork, depart, dropX),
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
                hitD = DependencyLayer.clipPathD(hitSourceD, me.terminalBoxes(hitSourceD), HIT_HALF_PX);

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
            escHighlightMarkerId = esc(highlightMarkerId),
            escCompId            = esc(me.id),
            // The transparent hit path below each arrow takes the pointer; the arrow itself does not. Only the arrow
            // carries `data-dependency-id`, so that attribute still finds one node per link. Paint selected and
            // highlighted links last so active routes sit cleanly above shared stems without changing `me.arrows` order.
            paintOrder           = [
                ...paths.filter(p => !p.data.selected && !p.data.highlighted),
                ...paths.filter(p => p.data.highlighted && !p.data.selected),
                ...paths.filter(p => p.data.selected)
            ],
            pathHtml             = paintOrder.map(p => (p.hit.d === null ? '' :
                `<path id="${escCompId}__hit__${esc(p.hit.key)}" class="neo-gantt-dependency-hit${p.data.selected ? ' neo-selected' : ''}" d="${esc(p.hit.d)}"` +
                ` role="img" aria-label="${esc(p.hit.name)}" data-dependency-hit="${esc(p.hit.key)}"></path>`) +
                `<path id="${esc(p.id)}" class="${esc(p.cls.join(' '))}" d="${esc(p.d)}" marker-end="${esc(p['marker-end'])}"` +
                ` data-dependency-id="${esc(p.data.dependencyId)}" data-from-id="${esc(p.data.fromId)}"` +
                ` data-to-id="${esc(p.data.toId)}" data-type="${esc(p.data.type)}"` +
                `${p.data.highlighted ? ' data-highlighted="true"' : ''}${p.data.selected ? ' data-selected="true"' : ''}></path>`
            ).join(''),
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
                ` width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">` +
                `<defs id="${escCompId}__defs">` +
                `<marker id="${escMarkerId}" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" refX="6.2" refY="3" orient="auto" viewBox="0 0 7 6">` +
                `<path id="${escMarkerId}__path" class="neo-gantt-dependency-arrowhead" d="M 1 0.5 L 7 3 L 1 5.5 z"></path>` +
                `</marker>` +
                `<marker id="${escHighlightMarkerId}" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" refX="6.5" refY="3" orient="auto" viewBox="0 0 7 6">` +
                `<path id="${escHighlightMarkerId}__path" class="neo-gantt-dependency-arrowhead neo-gantt-dependency-arrowhead-highlighted" d="M 1 0.5 L 7 3 L 1 5.5 z"></path>` +
                `</marker>` +
                `</defs>${pathHtml}</svg>${lagHtml}`,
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

        if (!me.#batchDepth && me.#needsProjection) {
            me.#needsProjection = false;

            // Silent like the batch: `set()` sends the update this projection asks for
            me.silentVdomUpdate = true;
            me.project();
            me.silentVdomUpdate = false
        }
    }

    /**
     * @summary Repositions the existing horizontal routes when the grid selects a different physical page.
     * @param {Neo.grid.Body} body Center body whose fixed rows share this overlay.
     */
    syncScrollPage(body) {
        let view   = body.gridContainer.view,
            height = view?.paged ? view.rowScroll.physicalExtent : Infinity,
            offset = body.pageOffset;

        if (height !== this.#pageHeight || offset !== this.#pageOffset) {
            this.#pageHeight = height;
            this.#pageOffset = offset;
            if (this.#hasProjectedWindow) this.renderRoutes()
        }
    }
}

export default Neo.setupClass(DependencyLayer);
