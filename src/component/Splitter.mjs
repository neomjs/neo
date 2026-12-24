import Component from './Base.mjs';
import DragZone  from '../draggable/DragZone.mjs';
import NeoArray  from '../util/Array.mjs';

/**
 * @summary Splitters can get put into containers to make siblings resizable via drag & drop.
 *
 * The divider is a native WAI-ARIA separator: keyboard users focus it with Tab and resize the
 * selected sibling with the arrow keys along its movement axis (left/right for a vertical divider,
 * up/down for a horizontal one), with the same bounds and final geometry an equivalent pointer
 * drag produces. Subclasses which commit through a different semantic model —
 * {@link Neo.dashboard.dock.interaction.DockSplitter} — opt out via {@link #canKeyboardResize} and
 * keep a static, non-adjustable separator.
 *
 * @class Neo.component.Splitter
 * @extends Neo.component.Base
 */
class Splitter extends Component {
    /**
     * Valid values for direction
     * @member {String[]} directions=['horizontal','vertical']
     * @protected
     * @static
     */
    static directions = ['horizontal', 'vertical']
    /**
     * Valid values for resizeTarget
     * @member {String[]} resizeTargets=['next','previous']
     * @protected
     * @static
     */
    static resizeTargets = ['next', 'previous']
    /**
     * Keys whose browser scroll default is suppressed while a keyboard-resizable separator holds focus.
     * @member {String[]} preventDefaultKeys
     * @protected
     * @static
     */
    static preventDefaultKeys = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']

    static config = {
        /**
         * @member {String} className='Neo.component.Splitter'
         * @protected
         */
        className: 'Neo.component.Splitter',
        /**
         * @member {String} ntype='splitter'
         * @protected
         */
        ntype: 'splitter',
        /**
         * @member {String[]} baseCls=['neo-splitter','neo-draggable']
         */
        baseCls: ['neo-splitter', 'neo-draggable'],
        /**
         * Either 'horizontal' or 'vertical'
         * @member {String} direction_='vertical'
         * @reactive
         */
        direction_: 'vertical',
        /**
         * @member {Neo.draggable.DragZone|null} dragZone=null
         * @protected
         */
        dragZone: null,
        /**
         * @member {Object|null} dragZoneConfig=null
         */
        dragZoneConfig: null,
        /**
         * True resizes the selected sibling throughout the pointer gesture. False preserves the
         * proxy-first interaction and applies the resolved size on drag:end.
         * @member {Boolean} liveResize_=false
         * @reactive
         */
        liveResize_: false,
        /**
         * Choose which sibling to resize
         * Valid values: 'next' or 'previous'
         * @member {String} resizeTarget_='next'
         * @reactive
         */
        resizeTarget_: 'next',
        /**
         * Bounded sibling extent along the resize axis, projected onto `aria-valuemax`. NaN until measured.
         * @member {Number} separatorMax=NaN
         * @protected
         */
        separatorMax: Number.NaN,
        /**
         * Effective pixel floor of the selected sibling, projected onto `aria-valuemin`. NaN until measured.
         * @member {Number} separatorMin=NaN
         * @protected
         */
        separatorMin: Number.NaN,
        /**
         * Committed extent of the selected sibling along the resize axis, projected onto `aria-valuenow`.
         * NaN until the first measurement or commit.
         * @member {Number} separatorValue=NaN
         * @protected
         */
        separatorValue: Number.NaN,
        /**
         * Either height or with, depending on the direction.
         * Defaults to px
         * @member {Number} size_=10
         * @reactive
         */
        size_: 10
    }

    /**
     * Monotonic token which invalidates an asynchronous DragZone start after end, cancel, or destroy.
     * @member {Number} dragGeneration=0
     * @protected
     */
    dragGeneration = 0

    /**
     * @summary Serializes discrete keyboard resizes and layout measurements so overlapping key
     * repeats measure and commit in order instead of racing one stale geometry snapshot.
     * @member {Promise<void>} keyboardChain
     * @protected
     */
    keyboardChain = Promise.resolve()

    /**
     * The px one arrow key press resizes the selected sibling by.
     * @member {Number} keyboardStepSize=10
     * @protected
     */
    keyboardStepSize = 10

    /**
     * @summary Registers the splitter's own drag listeners, which do not bubble: the splitter owns its gesture,
     * so an ancestor's `.neo-draggable` delegate (a dashboard's SortZone) never opens a session for it.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {'drag:end'  : me.onDragEnd,   bubble: false, scope: me},
            {'drag:start': me.onDragStart, bubble: false, scope: me},
            {keydown     : me.onKeyDown,   scope: me}
        ]);

        me.createDragZone();
        me.syncSeparatorVdom()
    }

    /**
     * @summary Applies one discrete keyboard resize from the live layout geometry.
     *
     * Each press measures the sibling, the parent and the opposite sibling transform-immune at
     * execution time, so a fast key repeat never commits against a stale snapshot, and the keyboard
     * result matches what an equivalent pointer drag of the same sign would have produced. One press
     * is one bounded commit — no hidden drag session, in either `liveResize` mode.
     * @param {String} key
     * @returns {Promise<Boolean>}
     * @protected
     */
    async applyKeyboardResize(key) {
        let me = this;

        if (me.isDestroyed || !me.canKeyboardResize()) return false;

        let geometry = await me.resolveSeparatorGeometry();

        if (!geometry || me.isDestroyed || !Number.isFinite(geometry.current) || geometry.current <= 0) {
            return false
        }

        let {axis, current, maxSize, minSize, targetId} = geometry,
            // Only the pair along the movement axis drives the divider: a vertical splitter answers
            // left/right, a horizontal one up/down — the perpendicular pair stays inert.
            positive                                    = axis === 'width' ? key === 'ArrowRight' : key === 'ArrowDown',
            onAxis                                      = axis === 'width'
                ? key === 'ArrowLeft' || key === 'ArrowRight'
                : key === 'ArrowDown' || key === 'ArrowUp';

        if (!onAxis) return false;

        let delta = positive ? me.keyboardStepSize : -me.keyboardStepSize,
            // Pointer parity: the DragZone applies `startSize + (resizeNext ? -delta : delta)`, so the
            // arrow that moves the divider along its axis moves the selected sibling exactly like a
            // pointer frame of the same direction would.
            next                                        = Math.min(
                Math.max(current + (me.resizeTarget === 'next' ? -delta : delta), minSize),
                maxSize
            ),
            applied                                     = me.applyResize(next, axis, targetId);

        if (applied === false) return false;

        me.set({
            separatorMax  : maxSize,
            separatorMin  : minSize,
            separatorValue: applied
        });

        me.syncSeparatorVdom();

        return true
    }

    /**
     * Commits one main-thread-resolved size to the layout-owned sibling wrapper.
     * @param {Number} value
     * @param {String} axis
     * @param {String} targetId
     * @returns {Number|Boolean} The applied px value, or `false` when the commit was refused.
     * @protected
     */
    applyResize(value, axis, targetId) {
        let me      = this,
            sibling = targetId
                ? me.parent?.items.find(item => me.getLayoutElementId(item) === targetId)
                : me.getResizeSibling();

        if (!sibling || !Number.isFinite(value) || !['height', 'width'].includes(axis)) {
            return false
        }

        let minSize = me.getSiblingMinSize(sibling, axis);

        if (Number.isFinite(minSize)) {
            value = Math.max(value, minSize)
        }

        sibling.wrapperStyle = {
            ...(sibling.wrapperStyle || {}),
            flex  : 'none',
            [axis]: `${value}px`
        };

        return value
    }

    /**
     * @summary Whether the generic keyboard resize path is active on this instance.
     *
     * Subclasses owning a different semantic commit ({@link Neo.dashboard.dock.interaction.DockSplitter}
     * persists every resize as a `resizeSplit`/`resizeEdgeZone` document operation) opt out: a
     * focusable separator promising bounded value changes would advertise a control the persisted
     * model does not have, and a generic `wrapperStyle` write would bypass its reducer.
     * @returns {Boolean}
     * @protected
     */
    canKeyboardResize() {
        return true
    }

    /**
     * Creates and registers the shared gesture controller before the first pointer interaction.
     * @returns {Neo.draggable.DragZone}
     * @protected
     */
    createDragZone() {
        let me       = this,
            vertical = me.direction === 'vertical';

        me.dragZone = Neo.create({
            module: DragZone,
            ...me.dragZoneConfig,
            appName            : me.appName,
            bodyCursorStyle    : me.getCursorStyle(),
            boundaryContainerId: me.parentId,
            dragElement        : me.vdom,
            moveHorizontal     : vertical,
            moveVertical       : !vertical,
            owner              : me,
            resizeConfig       : me.getResizeConfig(),
            useProxy           : !me.liveResize,
            useProxyWrapper    : false,
            windowId           : me.windowId
        });

        me.dragZone.on('dragCancel', me.onDragCancel, me);

        return me.dragZone
    }

    /**
     * Clears App-Worker presentation state. Transient target geometry is main-thread-owned.
     * @protected
     */
    cleanupResize() {
        let me = this;

        if (me.parent) {
            me.parent.disabled = false
        }

        me.style = {...(me.style || {}), opacity: 1}
    }

    /**
     * Destroys the owned DragZone so its main-thread registration cannot outlive the Splitter.
     * @param {...*} args
     */
    destroy(...args) {
        let me         = this,
            {dragZone} = me;

        me.dragGeneration++;
        me.cleanupResize();
        me.registerSeparatorKeys(false);

        if (dragZone && !dragZone.isDestroyed) {
            dragZone.dragProxy && dragZone.dragEnd({cancelled: true});
            dragZone.destroy()
        }

        me.dragZone = null;

        super.destroy(...args)
    }

    /**
     * @summary Infers the layout mode of a container for minimum-size aggregation.
     * @param {Neo.component.Base|Object|null} component
     * @returns {String|null} `'width'`, `'height'`, `'card'`, `'fit'`, or `null`
     * @protected
     */
    getContainerLayoutAxis(component) {
        if (!component) return null;

        let layout    = component.layout,
            ntype     = (typeof layout === 'string' ? layout : layout?.ntype) || '',
            direction = layout?.direction || '';

        if (ntype.endsWith('card')) {
            return 'card'
        }

        if (ntype.endsWith('fit')) {
            return 'fit'
        }

        if (ntype.endsWith('hbox') || direction.startsWith('row')) {
            return 'width'
        }

        if (ntype.endsWith('vbox') || direction.startsWith('column')) {
            return 'height'
        }

        return null
    }

    /**
     * Returns the cursor matching the current resize axis.
     * @returns {String}
     * @protected
     */
    getCursorStyle() {
        return this.direction === 'vertical' ? 'ew-resize !important' : 'ns-resize !important'
    }

    /**
     * Returns the outer DOM node which participates in the parent layout. Components with a custom
     * VDOM root keep their public id on an inner node and use the top-level VDOM node as a wrapper.
     * @param {Neo.component.Base} component
     * @returns {String}
     * @protected
     */
    getLayoutElementId(component) {
        return component.vdom?.id || component.id
    }

    /**
     * @summary Returns the sibling opposite to the configured resizeTarget, if one exists.
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getOppositeSibling() {
        let me     = this,
            parent = me.parent,
            index  = parent?.indexOf(me);

        return Number.isInteger(index) ? parent.items[me.resizeTarget === 'next' ? index - 1 : index + 1] || null : null
    }

    /**
     * Builds the main-thread-only descriptor for the current target and resize axis.
     * @returns {Object|null}
     * @protected
     */
    getResizeConfig() {
        let me      = this,
            parent  = me.parent,
            sibling = me.getResizeSibling();

        if (!parent || !sibling) return null;

        let axis            = me.direction === 'vertical' ? 'width' : 'height',
            minSize         = me.getSiblingMinSize(sibling, axis),
            oppositeSibling = me.getOppositeSibling(),
            oppositeMinSize = me.getSiblingMinSize(oppositeSibling, axis),
            config          = {
                axis,
                parentId    : me.getLayoutElementId(parent),
                preview     : me.liveResize,
                resizeNext  : me.resizeTarget === 'next',
                splitterSize: me.size,
                targetId    : me.getLayoutElementId(sibling)
            };

        if (Number.isFinite(minSize)) {
            config.minSize = minSize
        }

        if (oppositeSibling && me.hasSiblingMinSize(oppositeSibling, axis)) {
            config.oppositeId = me.getLayoutElementId(oppositeSibling)
        }

        if (Number.isFinite(oppositeMinSize)) {
            config.oppositeMinSize = oppositeMinSize
        }

        return config
    }

    /**
     * Returns the configured sibling target, if the Splitter still has one.
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getResizeSibling() {
        let me     = this,
            parent = me.parent,
            index  = parent?.indexOf(me);

        return Number.isInteger(index) ? parent.items[me.resizeTarget === 'next' ? index + 1 : index - 1] || null : null
    }

    /**
     * @summary Resolves the effective pixel floor (minWidth or minHeight) from a sibling component or nested container tree.
     *
     * Across perpendicular split/container layouts (e.g. a vertical splitter touching 2+ stacked
     * children in a `vbox`), the effective floor is `Math.max` across the children. Across parallel
     * layouts (`hbox` for `'width'`, `vbox` for `'height'`), the effective floor is the sum of child
     * floors plus intervening splitters when at least one child declares a floor. Zero-valued
     * flex-shrink resets (`minWidth: 0`, `'0px'`) do not mask descendant floors, and percentage
     * bounds are left to main-thread CSS resolution against the measured parent box.
     * @param {Neo.component.Base|Object|null} component
     * @param {String} axis 'width' or 'height'
     * @returns {Number} Pixel floor, or NaN when none is configured.
     * @protected
     */
    getSiblingMinSize(component, axis) {
        if (!component || !['height', 'width'].includes(axis)) {
            return Number.NaN
        }

        let me          = this,
            key         = axis === 'width' ? 'minWidth' : 'minHeight',
            raw         = component[key] ?? component.wrapperStyle?.[key] ?? component.style?.[key],
            source      = String(raw ?? '').trim(),
            ownMin      = Number.NaN,
            childrenMin = Number.NaN;

        if (source && !source.endsWith('%')) {
            let parsed = Number.parseFloat(source);

            if (Number.isFinite(parsed) && parsed > 0) {
                ownMin = parsed
            }
        }

        if (typeof component.getActiveCard === 'function') {
            childrenMin = me.getSiblingMinSize(component.getActiveCard(), axis)
        } else if (Array.isArray(component.items) && component.items.length > 0) {
            let layoutAxis = me.getContainerLayoutAxis(component);

            if (layoutAxis === 'card') {
                let activeIndex = Number(component.layout?.activeIndex ?? component.activeIndex ?? 0);

                childrenMin = me.getSiblingMinSize(component.items[activeIndex], axis)
            } else if (layoutAxis === axis) {
                let childTotal    = 0,
                    hasChildMin   = false,
                    splitterTotal = 0;

                for (const item of component.items) {
                    if (!item || item.hidden) continue;

                    if (me.isSplitterItem(item)) {
                        splitterTotal += Number(item.size ?? item[axis]) || 0
                    } else {
                        let childMin = me.getSiblingMinSize(item, axis);

                        if (Number.isFinite(childMin)) {
                            hasChildMin = true;
                            childTotal += childMin
                        }
                    }
                }

                if (hasChildMin) {
                    childrenMin = childTotal + splitterTotal
                }
            } else if (layoutAxis) {
                for (const item of component.items) {
                    if (!item || item.hidden || me.isSplitterItem(item)) continue;

                    let childMin = me.getSiblingMinSize(item, axis);

                    if (Number.isFinite(childMin)) {
                        childrenMin = Number.isFinite(childrenMin) ? Math.max(childrenMin, childMin) : childMin
                    }
                }
            }
        }

        if (Number.isFinite(ownMin) && Number.isFinite(childrenMin)) {
            return Math.max(ownMin, childrenMin)
        }

        return Number.isFinite(ownMin) ? ownMin : childrenMin
    }

    /**
     * @summary Checks whether a sibling component or its nested descendants declare a positive or CSS-computed minWidth/minHeight bound.
     * @param {Neo.component.Base|Object|null} component
     * @param {String} axis 'width' or 'height'
     * @returns {Boolean}
     * @protected
     */
    hasSiblingMinSize(component, axis) {
        if (!component || !['height', 'width'].includes(axis)) {
            return false
        }

        if (Number.isFinite(this.getSiblingMinSize(component, axis))) {
            return true
        }

        let key    = axis === 'width' ? 'minWidth' : 'minHeight',
            raw    = component[key] ?? component.wrapperStyle?.[key] ?? component.style?.[key],
            source = String(raw ?? '').trim();

        if (source && !['auto', 'initial', 'none', 'unset'].includes(source)) {
            let parsed = Number.parseFloat(source);

            if (!Number.isFinite(parsed) || parsed > 0) {
                return true
            }
        }

        if (typeof component.getActiveCard === 'function') {
            return this.hasSiblingMinSize(component.getActiveCard(), axis)
        }

        if (Array.isArray(component.items) && component.items.length > 0) {
            let layoutAxis = this.getContainerLayoutAxis(component);

            if (layoutAxis === 'card') {
                let activeIndex = Number(component.layout?.activeIndex ?? component.activeIndex ?? 0);

                return this.hasSiblingMinSize(component.items[activeIndex], axis)
            }

            if (layoutAxis) {
                return component.items.some(item =>
                    item && !item.hidden && !this.isSplitterItem(item) && this.hasSiblingMinSize(item, axis)
                )
            }
        }

        return false
    }

    /**
     * @summary Checks whether an item in a container's items array is a splitter affordance.
     * @param {Neo.component.Base|Object|null} item
     * @returns {Boolean}
     * @protected
     */
    isSplitterItem(item) {
        return Boolean(
            item && (
                item instanceof Splitter ||
                (typeof item.ntype === 'string' && item.ntype.endsWith('splitter'))
            )
        )
    }

    /**
     * Refreshes per-gesture facts while preserving the eagerly registered DragZone identity.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshDragZone() {
        let me       = this,
            vertical = me.direction === 'vertical';

        if (!me.dragZone || me.dragZone.isDestroyed) return;

        me.dragZone.set({
            bodyCursorStyle    : me.getCursorStyle(),
            boundaryContainerId: me.parentId,
            dragElement        : me.vdom,
            moveHorizontal     : vertical,
            moveVertical       : !vertical,
            resizeConfig       : me.getResizeConfig(),
            useProxy           : !me.liveResize,
            windowId           : me.windowId
        });

        await me.dragZone.registerZone()
    }

    /**
     * @summary Measures the selected sibling, parent and opposite sibling to resolve the current
     * keyboard resize geometry.
     *
     * All reads are transform-immune layout boxes ({@link Neo.component.Base#getLayoutRect}), the
     * same identity the main-thread resize preview speaks. The returned bounds fold in the worker
     * sibling floor, the parent axis minus the splitter extent, and the opposite sibling's floor
     * under the conserved pair total — mirroring {@link Neo.main.draggable.Resize#createState}.
     * @returns {Promise<Object|null>} `{axis, current, maxSize, minSize, sibling, targetId}`, or
     * `null` when the splitter cannot resize right now.
     * @protected
     */
    async resolveSeparatorGeometry() {
        let me = this;

        if (me.isDestroyed || !me.parent) return null;

        let axis    = me.direction === 'vertical' ? 'width' : 'height',
            sibling = me.getResizeSibling();

        if (!sibling) return null;

        let rects = await Promise.all([
            me.getLayoutRect(me.getLayoutElementId(sibling)),
            me.getLayoutRect(me.getLayoutElementId(me.parent))
        ]).catch(() => [null, null]);

        if (me.isDestroyed) return null;

        let current    = Number(rects[0]?.[axis]),
            parentSize = Number(rects[1]?.[axis]),
            minSize    = me.getSiblingMinSize(sibling, axis),
            maxSize    = Math.max(0, (Number.isFinite(parentSize) ? parentSize : 0) - me.size),
            opposite   = me.getOppositeSibling();

        minSize = Math.max(0, Number.isFinite(minSize) ? minSize : 0);

        if (opposite) {
            let oppositeMin = me.getSiblingMinSize(opposite, axis);

            if (Number.isFinite(oppositeMin) && oppositeMin > 0) {
                let oppositeRect = await me.getLayoutRect(me.getLayoutElementId(opposite)).catch(() => null),
                    oppositeSize = Number(oppositeRect?.[axis]);

                if (me.isDestroyed) return null;

                Number.isFinite(oppositeSize) && (maxSize = Math.min(maxSize, current + oppositeSize - oppositeMin))
            }
        }

        return {axis, current, maxSize: Math.max(minSize, maxSize), minSize, sibling, targetId: me.getLayoutElementId(sibling)}
    }

    /**
     * Registers only after the complete sibling set exists, closing the first-gesture handshake gap.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();

        let me = this;

        if (me.isDestroyed) return;

        await me.refreshDragZone();

        if (me.isDestroyed) return;

        me.registerSeparatorKeys(true);

        // Geometry only exists once the mount round trip confirmed the DOM node, so measure on the
        // same confirmation the rest of the framework relies on (cf. Base's `mounted` idiom).
        me.mounted ? me.measureSeparatorBounds()
                   : me.on('mounted', me.measureSeparatorBounds, me, {once: true})
    }

    /**
     * @summary Refreshes the separator's accessible bounds and position from the live layout.
     *
     * Queued onto {@link #keyboardChain}, so a measurement can never interleave with an in-flight
     * keyboard commit and write a stale value over it.
     * @returns {Promise<void>}
     * @protected
     */
    measureSeparatorBounds() {
        let me = this;

        me.keyboardChain = me.keyboardChain
            .catch(() => {})
            .then(async () => {
                if (me.isDestroyed || !me.canKeyboardResize()) return;

                let geometry = await me.resolveSeparatorGeometry();

                if (!geometry || me.isDestroyed) return;

                me.separatorMax = geometry.maxSize;
                me.separatorMin = geometry.minSize;

                Number.isFinite(geometry.current) && geometry.current > 0 && (me.separatorValue = geometry.current);

                me.syncSeparatorVdom()
            });

        return me.keyboardChain
    }

    /**
     * Triggered after the direction config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDirection(value, oldValue) {
        let me          = this,
            {cls, size} = me,
            height      = value === 'vertical' ? null : size,
            width       = value !== 'vertical' ? null : size;

        NeoArray.add(cls, `neo-${value}`);

        if (oldValue) {
            NeoArray.remove(cls, `neo-${oldValue}`)
        }

        me.set({
            cls,
            height,
            minHeight: height,
            minWidth : width,
            width
        });

        me.dragZone && me.refreshDragZone();
        me.syncSeparatorVdom();
        oldValue && me.measureSeparatorBounds()
    }

    /**
     * Keeps the DragZone embodiment mode aligned with the public interaction mode.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLiveResize(value, oldValue) {
        if (this.dragZone) {
            this.refreshDragZone()
        }
    }

    /**
     * Refreshes the main-thread target descriptor after the selected sibling changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetResizeTarget(value, oldValue) {
        let me = this;

        me.dragZone && me.refreshDragZone();
        oldValue && (me.syncSeparatorVdom(), me.measureSeparatorBounds())
    }

    /**
     * Triggered after the size config got changed
     * @param {Boolean|null} value
     * @param {Boolean|null} oldValue
     * @protected
     */
    afterSetSize(value, oldValue) {
        this[this.direction === 'vertical' ? 'width' : 'height'] = value;
        this.dragZone && this.refreshDragZone()
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let {dragZone} = this;

        if (dragZone) {
            dragZone.windowId = value;
            this.refreshDragZone()
        }
    }

    /**
     * Triggered before the direction config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetDirection(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'direction')
    }

    /**
     * Triggered before the resizeTarget config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     * @returns {String}
     */
    beforeSetResizeTarget(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'resizeTarget')
    }

    /**
     * @param {Object} data
     */
    onDragEnd(data) {
        let me = this;

        me.dragGeneration++;

        if (!data.cancelled) {
            let applied = me.applyResize(Number(data.resizeSize), data.resizeAxis, data.resizeTargetId);

            if (applied !== false) {
                me.separatorValue = applied;
                me.syncSeparatorVdom()
            }
        }

        me.cleanupResize();
        me.dragZone.dragEnd(data)
    }

    /**
     * @summary Handles one keydown on the focused separator and queues its bounded resize.
     *
     * Arrow keys along the divider's movement axis resize the selected sibling: left/right for a
     * vertical divider, up/down for a horizontal one — the same physical direction a pointer drag
     * uses. Every handled press is queued onto {@link #keyboardChain}; unhandled keys pass through.
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me = this;

        if (me.isDestroyed || !me.canKeyboardResize()) return;

        if (!me.constructor.preventDefaultKeys.includes(data.key)) return;

        me.keyboardChain = me.keyboardChain
            .catch(() => {})
            .then(() => me.applyKeyboardResize(data.key))
    }

    /**
     * Registers or unregisters the arrow-key scroll suppression for this separator's root node.
     * @param {Boolean} register
     * @param {Number|null} [windowId=this.windowId]
     * @protected
     */
    registerSeparatorKeys(register, windowId=this.windowId) {
        let me        = this,
            domEvents = Neo.main?.DomEvents;

        if (!domEvents || !windowId || !me.canKeyboardResize()) return;

        register
            ? domEvents.registerPreventDefaultKeys({id: me.id, keys: me.constructor.preventDefaultKeys, windowId})
            : domEvents.unregisterPreventDefaultKeys({id: me.id, windowId})
    }

    /**
     * @summary Projects the separator semantics onto the vdom root.
     *
     * A keyboard-resizable splitter renders a WAI-ARIA variable separator: focusable, oriented,
     * naming the controlled pane and reporting the committed extent with its bounds. Instances which
     * opt out of keyboard resizing keep the honest static `separator` role without the adjustable
     * value triple or a tab stop.
     * @protected
     */
    syncSeparatorVdom() {
        let me   = this,
            vdom = me.vdom;

        if (!vdom || me.isDestroyed) return;

        vdom.role = 'separator';

        if (me.canKeyboardResize()) {
            let sibling = me.getResizeSibling();

            vdom.tabIndex = 0;
            vdom['aria-orientation'] = me.direction;
            sibling && (vdom['aria-controls'] = me.getLayoutElementId(sibling));

            Number.isFinite(me.separatorMax)   && (vdom['aria-valuemax'] = String(Math.round(me.separatorMax)));
            Number.isFinite(me.separatorMin)   && (vdom['aria-valuemin'] = String(Math.round(me.separatorMin)));
            Number.isFinite(me.separatorValue) && (vdom['aria-valuenow']  = String(Math.round(me.separatorValue)))
        } else {
            delete vdom.tabIndex;
            delete vdom['aria-orientation'];
            delete vdom['aria-controls'];
            delete vdom['aria-valuemax'];
            delete vdom['aria-valuemin'];
            delete vdom['aria-valuenow']
        }

        me.update()
    }

    /**
     * Restores owner and target state when Escape terminates the logical gesture before drag:end.
     * @param {Object} data
     * @protected
     */
    onDragCancel(data) {
        this.dragGeneration++;
        this.cleanupResize()
    }

    /**
     * @param data
     */
    async onDragStart(data) {
        let me         = this,
            generation = ++me.dragGeneration;

        await me.refreshDragZone();

        if (me.dragZone.useProxy) {
            me.parent.disabled = true
        }

        await me.dragZone.dragStart(data);

        if (generation !== me.dragGeneration || me.isDestroyed) {
            !me.dragZone.isDestroyed && me.dragZone.dragEnd({cancelled: true});
            return
        }

        if (me.dragZone.useProxy) {
            me.style = {...(me.style || {}), opacity: 0.5}
        }
    }
}

export default Neo.setupClass(Splitter);
