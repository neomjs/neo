import Base           from '../../plugin/Base.mjs';
import CssUtil        from '../../util/Css.mjs';
import {isDescriptor} from '../../core/ConfigSymbols.mjs';

/**
 * @summary Animates list layout, filtering and membership while retaining synchronous record ownership.
 * @class Neo.list.plugin.Animate
 * @extends Neo.plugin.Base
 */
class Animate extends Base {
    /**
     * Valid values for transitionEasing
     * @member {String[]} transitionEasings=['ease','ease-in','ease-out','ease-in-out','linear']
     * @protected
     * @static
     */
    static transitionEasings = ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear']

    /**
     * True when the owner declared a fixed itemHeight at plugin construction — the measured mode is
     * the opt-in for an owner that declared none.
     * @member {Boolean} hasFixedItemHeight=false
     * @protected
     */
    hasFixedItemHeight = false
    /**
     * True when the owner declared a fixed itemWidth at plugin construction — fluid geometry
     * passes must never mistake the width they wrote themselves for a fixed one.
     * @member {Boolean} hasFixedItemWidth=false
     * @protected
     */
    hasFixedItemWidth = false
    /**
     * The measurement in flight: every rect read takes the next token, a mode switch takes one too,
     * and an answer publishes only while its token is still the current one — a read that a newer
     * read or a switch has overtaken is stale, however late it lands.
     * @member {Number} measureToken=0
     * @protected
     */
    measureToken = 0
    /** @summary Fences delayed filter and settlement work against the latest presentation intent. */
    motionSerial = 0
    /** @summary Associates each rendered descriptor with the record it actually presents. */
    renderedRecords = new WeakMap()
    /** @summary A filter retains leaving descriptors until its settlement rebuild. */
    pendingFilter = false
    /** @summary Index-pooled components retain their rendered addresses until settlement. */
    indexedMotion = null
    /** @summary Native presentation owner and the owner's metadata hook preserved during installation. */
    motionAddon = null
    motionToken = null
    motionGeneration = 0
    motionWindowId = null
    ownerGetVdomUpdateMeta = null
    motionMetaHandler = null
    /** @member {Object|null} resizeListener The exact DOM listener this plugin installs on the owner. */
    resizeListener = null

    static config = {
        /**
         * @member {String} className='Neo.list.plugin.Animate'
         * @protected
         */
        className: 'Neo.list.plugin.Animate',
        /**
         * @member {String} ntype='plugin-list-animate'
         * @protected
         */
        ntype: 'plugin-list-animate',
        /**
         * Read only
         * @member {Number|null} columns={[isDescriptor]: true, blueprint: false, value: null}
         */
        columns: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Value in px
         * @member {Number} itemMargin=10
         */
        itemMargin: 10,
        /**
         * Read only: the tallest measured item in px while the measured mode is on — `null` before the
         * first measurement, and in fixed mode. {@link #rowHeight} is the one row height every
         * geometry consumer reads.
         * @member {Number|null} measuredRowHeight={[isDescriptor]: true, blueprint: false, value: null}
         */
        measuredRowHeight: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Opt-in measured-height mode, the height twin of {@link #minItemWidth_}: with the owner's
         * `itemHeight` null, the plugin measures the rendered items once they are in the DOM and takes
         * the tallest as the uniform row height ({@link #rowHeight}) — measured again after a record
         * change, a resize and every settle pass. Every item then takes that height, exactly like a
         * fixed-mode item, so a grid of cards is a grid of equal cards. The measurement reads the items
         * with their inline height released ({@link Neo.component.Base#getNaturalRect}) — a plain rect
         * read would answer the height the plugin wrote, and the row would never change again.
         * Leave false (with a fixed owner `itemHeight`) for the shipped fixed-row behavior.
         * @member {Boolean} measureItemHeight_=false
         * @reactive
         */
        measureItemHeight_: false,
        /**
         * Opt-in fluid-width mode: a minimum item width in px. When set while the owner's
         * `itemWidth` is null, the plugin derives the column count from the owner's measured
         * width and writes the fluid per-item width back onto the owner — re-derived on every
         * owner resize delivery. Leave null (with a fixed owner `itemWidth`) for the shipped
         * fixed-grid behavior.
         * @member {Number|null} minItemWidth_=null
         * @reactive
         */
        minItemWidth_: null,
        /**
         * True orders items horizontally across each row first (left-to-right, then top-to-bottom);
         * false orders items vertically down each column first (top-to-bottom, then left-to-right),
         * matching {@link Neo.component.Gallery#orderByRow_}.
         * @member {Boolean} orderByRow_=true
         * @reactive
         */
        orderByRow_: true,
        /**
         * Opt-in outer edge margin in px (left, right, and top). Leave `null` to inherit
         * {@link #itemMargin} for both internal gutters and outer edges (shipped behavior). Set to `0`
         * (or a small non-negative number for focus-ring clearance) when the owner sits inside a
         * padded container whose sibling headers/toolbars own the outer rail while `itemMargin`
         * continues to control internal gutters between items.
         * @member {Number|null} outerMargin_=null
         * @reactive
         */
        outerMargin_: null,
        /**
         * The wrapper this plugin installs as the owner's `onStoreLoad()`.
         * @member {Function|null} ownerLoadHandler={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        ownerLoadHandler: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The owner's own `onStoreLoad()`, bound to the owner.
         * @member {Function|null} ownerOnStoreLoad={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        ownerOnStoreLoad: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The owner's own `onStoreRecordChange()`, bound to the owner.
         * @member {Function|null} ownerOnStoreRecordChange={[isDescriptor]: true, blueprint: false, value: null}
         * @protected
         */
        ownerOnStoreRecordChange: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {DOMRect|null} ownerRect={[isDescriptor]: true, blueprint: false, value: null}
         */
        ownerRect: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Read only
         * @member {Number|null} rows={[isDescriptor]: true, blueprint: false, value: null}
         */
        rows: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Time in ms. Please ensure to match the CSS based value, in case you change the default.
         * @member {Number} transitionDuration_=500
         * @reactive
         */
        transitionDuration_: 500,
        /**
         * The easing used for fadeIn, fadeOut and position changes.
         * Valid values: 'ease','ease-in','ease-out','ease-in-out','linear'
         * @member {String} transitionEasing_='ease-in-out'
         * @reactive
         */
        transitionEasing_: 'ease-in-out',
        /**
         * The id of the setTimeout() call which gets triggered after a transition is done.
         * @member {Number|null} transitionTimeoutId={[isDescriptor]: true, blueprint: false, value: null}
         */
        transitionTimeoutId: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The owner's shipped stylesheet supplies the containing block and item transitions.
         * It can read --neo-list-animate-duration and --neo-list-animate-easing to share the plugin's timing.
         * Avoids inserting a runtime style element in windows with a strict style policy.
         * @member {Boolean} useOwnerStyles=false
         */
        useOwnerStyles: false
    }

    /**
     * The measured mode is on: the plugin, not the owner, decides the row height.
     * @returns {Boolean}
     */
    get measuresItemHeight() {
        return this.measureItemHeight && !this.hasFixedItemHeight
    }

    /**
     * The uniform row height in px: the owner's LIVE `itemHeight` in fixed mode — a consumer that
     * changes it keeps its row geometry — and the tallest measured item in measured mode (`null`
     * until the first measurement).
     * @returns {Number|null}
     */
    get rowHeight() {
        let me = this;
        return me.measuresItemHeight ? me.measuredRowHeight : (me.owner.itemHeight || null)
    }

    /**
     * @summary Selects this owner in either supported DOM addressing mode.
     * @returns {String}
     */
    get ownerSelector() {
        let id = this.owner.id;
        return Neo.config.useDomIds === false ? `[data-neo-id="${id}"]` : `#${id}`
    }

    /**
     * @summary Installs geometry hooks and window-scoped native membership presentation on the owner.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me;

        // fluid mode writes the derived width onto owner.itemWidth — remember the mode BEFORE
        // the first write lands
        me.hasFixedItemWidth  = !!owner.itemWidth;
        me.hasFixedItemHeight = !!owner.itemHeight;

        if ((!owner.itemHeight && !me.measureItemHeight) || (!owner.itemWidth && !me.minItemWidth)) {
            console.error('list.plugin.Animate requires a fixed itemHeight or the plugin-level measureItemHeight, and either a fixed itemWidth or the plugin-level minItemWidth', owner)
        }

        me.adjustCreateItem();

        me.set({
            ownerLoadHandler        : me.onStoreLoad           .bind(me),
            ownerOnStoreLoad        : owner.onStoreLoad        .bind(owner),
            ownerOnStoreRecordChange: owner.onStoreRecordChange.bind(owner)
        });

        owner.onStoreFilter       = me.onStoreFilter      .bind(me);
        owner.onStoreLoad         = me.ownerLoadHandler;
        owner.onStoreRecordChange = me.onStoreRecordChange.bind(me);
        owner.onStoreSort         = me.onStoreSort        .bind(me);

        me.ownerGetVdomUpdateMeta = owner.getVdomUpdateMeta;
        owner.getVdomUpdateMeta   = me.motionMetaHandler = me.getOwnerVdomUpdateMeta.bind(me, owner, owner.getVdomUpdateMeta);
        me.observeConfig(owner, 'mounted', () => me.syncMotionOwner());
        me.observeConfig(owner, 'windowId', () => me.syncMotionOwner());
        owner.mounted && me.syncMotionOwner();

        owner.on('createItems', me.onOwnerCreateItems, me);

        // the absolute items anchor to the owner root: mark it and guarantee the containing block
        // (the owner-scoped position:relative rule rides getOwnerRules())
        owner.addCls('neo-animated-list');

        me.resizeListener = {resize: me.onOwnerResize, scope: me, local: true};
        owner.addDomListeners(me.resizeListener);

        this.updateTransitionDetails()
    }

    /**
     * Register or unregister the owner with the main-thread ResizeObserver addon (the
     * `Neo.component.Helix#addResizeObserver` pattern). Guarded: an environment without the
     * addon keeps mount-time geometry — today's shipped behavior.
     * @param {Boolean} mounted
     * @protected
     */
    async addResizeObserver(mounted) {
        let {owner} = this, {id, windowId} = owner,
            ResizeObserver;

        try {
            ResizeObserver = await Neo.currentWorker.getAddon('ResizeObserver', windowId)
        } catch (e) {
            return
        }

        if (mounted && (this.isDestroyed || owner.isDestroyed || !owner.mounted || owner.windowId !== windowId)) return;
        if (!mounted && !owner.isDestroyed && owner.domListeners.some(listener => listener.resize)) return;

        // The native observer routes an initial or early resize only to registered component IDs.
        ResizeObserver?.[mounted ? 'register' : 'unregister']({id, componentId: id, windowId})
    }

    /**
     *
     */
    adjustCreateItem() {
        let me      = this,
            {owner} = me;

        me.ownerCreateItem = owner.createItem.bind(owner);
        owner.createItem   = me.createItem.bind(owner, me)
    }

    /**
     * Triggered after the measureItemHeight config got changed — a runtime switch re-reads the owner's
     * `itemHeight` (write that first) and re-renders; the settle pass measures.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMeasureItemHeight(value, oldValue) {
        let me      = this,
            {owner} = me;

        if (me.isConstructed) {
            me.hasFixedItemHeight = !!owner.itemHeight;
            me.measuredRowHeight  = null;
            me.measureToken++;                              // a read still in flight answers for the old mode

            me.ownerRect && me.applyGeometry(me.ownerRect);
            owner.createItems()
        }
    }

    /**
     * Triggered after the minItemWidth config got changed — re-derives the geometry from the
     * last measured rect and reflows. No-op before the first measurement (mount owns that pass).
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetMinItemWidth(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.ownerRect) {
            me.applyGeometry(me.ownerRect);
            me.repositionItems()
        }
    }

    /**
     * Triggered after the orderByRow config got changed — repositions rendered items
     * along the new major axis without rebuilding the DOM.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetOrderByRow(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.ownerRect) {
            me.repositionItems()
        }
    }

    /**
     * Triggered after the outerMargin config got changed — re-derives the geometry from the last
     * measured rect, repositions rendered items, and refreshes measured rows when active.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetOuterMargin(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.ownerRect) {
            me.applyGeometry(me.ownerRect);
            me.repositionItems();
            me.measureAfterUpdate()
        }
    }

    /**
     * Triggered after the transitionDuration config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetTransitionDuration(value, oldValue) {
        this.isConstructed && this.updateTransitionDetails(Neo.isNumber(oldValue))
    }

    /**
     * Triggered after the transitionEasing config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTransitionEasing(value, oldValue) {
        this.isConstructed && this.updateTransitionDetails(!!oldValue)
    }

    /**
     * @summary Migrates owner-scoped transition CSS rules when the owner moves across windows.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        if (oldValue !== undefined && me.isConstructed && me.owner) {
            if (oldValue && !me.useOwnerStyles) {
                CssUtil.deleteRules(oldValue, [me.ownerSelector, `${me.ownerSelector} .neo-list-item`])
            }

            if (value) {
                me.updateTransitionDetails()
            }
        }
    }

    /**
     * Derive the grid geometry from an owner rect. Fixed mode divides the width by the owner's
     * `itemWidth`; fluid mode (`minItemWidth` set while the owner declared no fixed width)
     * derives the column count and writes the fluid per-item width back onto the owner, so every
     * existing width consumer (`createItem`, `getItemPosition`) keeps reading one source.
     * `outerMargin` (falling back to `itemMargin` when `null`) governs the outer left/right edges
     * independently of the internal `itemMargin` gutter.
     * @param {DOMRect|Object} rect The owner's measured content rect.
     * @protected
     */
    applyGeometry(rect) {
        let me                                             = this,
            {itemMargin, minItemWidth, outerMargin, owner} = me,
            outer                                          = outerMargin ?? itemMargin,
            {width}                                        = rect;

        me.ownerRect = rect;

        // Both modes clamp to ONE column and a 1px width floor: a pane narrower than an item (or
        // than its own outer margins) must degrade to a single squeezed column — never to
        // `columns: 0`, whose position math (`index % 0`) is NaN, and never to a non-positive
        // width style.
        if (minItemWidth && !me.hasFixedItemWidth) {
            me.columns      = Math.max(1, Math.floor((width - 2 * outer + itemMargin) / (minItemWidth + itemMargin)));
            owner.itemWidth = Math.max(1, Math.floor((width - 2 * outer - (me.columns - 1) * itemMargin) / me.columns))
        } else {
            me.columns = Math.max(1, Math.floor(width / owner.itemWidth))
        }

        me.rows = me.rowHeight ? Math.max(1, Math.floor(rect.height / me.rowHeight)) : null
    }

    /**
     * Triggered before the minItemWidth config gets changed — the fluid-mode domain gate:
     * `null` (fixed mode) or a positive finite number of px. Anything else is refused with a
     * console error and the previous value survives, so invalid input can never poison the
     * geometry derivation.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @returns {Number|null}
     * @protected
     */
    beforeSetMinItemWidth(value, oldValue) {
        if (value === null || (Number.isFinite(value) && value > 0)) {
            return value
        }

        console.error('list.plugin.Animate: minItemWidth must be null or a positive finite px number', value, this.owner);

        return oldValue ?? null
    }

    /**
     * Triggered before the outerMargin config gets changed: accepts `null` (inherit `itemMargin`)
     * or a non-negative finite number of px (`0` aligns edge items flush with the owner's box).
     * Invalid values are refused with a console error and the previous value survives.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @returns {Number|null}
     * @protected
     */
    beforeSetOuterMargin(value, oldValue) {
        if (value === null || (Number.isFinite(value) && value >= 0)) {
            return value
        }

        console.error('list.plugin.Animate: outerMargin must be null or a non-negative finite px number', value, this.owner);

        return oldValue ?? null
    }

    /**
     * Triggered before the transitionEasing config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetTransitionEasing(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'transitionEasing')
    }

    /**
     * @summary Keeps released index-pooled addresses bound to the displayed records during motion.
     * @param {Map} nodes Record keys to their displayed descriptors.
     * @param {Array} released Component/id pairs released by sortItems.
     */
    beginIndexedMotion(nodes, released) {
        let me      = this,
            {owner} = me;

        if (!me.indexedMotion) {
            me.indexedMotion = {
                getComponentId : owner.getComponentId,
                getItemId      : owner.getItemId,
                getItemRecordId: owner.getItemRecordId,
                nodes
            };
            owner.getComponentId  = me.getIndexedComponentId.bind(me);
            owner.getItemId       = me.getIndexedItemId.bind(me);
            owner.getItemRecordId = me.getIndexedItemRecordId.bind(me)
        }

        me.indexedMotion.nodes = nodes;
        released.forEach(([item, id]) => item.setSilent({id}))
    }

    /**
     * @summary Lazily installs the native motion owner for this mounted window.
     * @protected
     */
    async connectMotion() {
        let me = this;
        if (Neo.config.unitTestMode) return;
        me.disconnectMotion();
        let {owner} = me, windowId = owner.windowId,
            token   = me.motionToken = `${me.id}:${++me.motionGeneration}`,
            current = () => !me.isDestroyed && !owner.isDestroyed && owner.mounted && owner.windowId === windowId && me.motionToken === token;
        try {
            let addon = await Neo.currentWorker.getAddon('ListMotion', windowId);
            if (!current()) return;
            await addon.register({id: owner.id, token, windowId});
            if (!current()) {
                await addon.unregister({id: owner.id, token, windowId});
                return
            }
            me.motionAddon = addon;
            me.motionWindowId = windowId;
            owner.update()
        } catch (error) {
            if (error !== Neo.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) {
                console.error('Unable to initialize list motion', error)
            }
        }
    }

    /**
     * @summary Adds slot geometry and rendered record identity to the owner's item descriptor.
     * @param {Neo.list.plugin.Animate} me
     * @param {Object} record
     * @param {Number} index
     * @returns {Object}
     */
    createItem(me, record, index) {
        let item     = me.ownerCreateItem(record, index),
            {owner}  = me,
            position = me.getItemPosition(record, index),
            style    = item.style || {};

        if (!me.ownerRect) {
            return null
        }

        // an item fills its row; a measured list has none before its first measurement, so the item
        // renders hidden and as tall as its content — which is what that measurement reads
        if (me.rowHeight) {
            style.height = `${me.rowHeight}px`
        } else {
            style.visibility = 'hidden'
        }

        Object.assign(style, {
            position : 'absolute',
            transform: `translate(${position.x}px, ${position.y}px)`,
            width    : `${owner.itemWidth}px`
        });

        item.style = style;
        item['data-neo-list-record'] = owner.store.getInternalKey(record) ?? JSON.stringify([typeof owner.store.getKey(record), owner.store.getKey(record)]);
        me.renderedRecords.set(item, record);

        return item
    }

    /**
     * @summary Takes the settle timer along: left armed, it rebuilds the items of an owner that is gone.
     * @param {Object} args
     */
    destroy(...args) {
        let me      = this,
            ownerId = me.owner?.id;

        me.disconnectMotion();
        if (me.owner.getVdomUpdateMeta === me.motionMetaHandler) {
            if (me.ownerGetVdomUpdateMeta) me.owner.getVdomUpdateMeta = me.ownerGetVdomUpdateMeta;
            else delete me.owner.getVdomUpdateMeta
        }
        clearTimeout(me.transitionTimeoutId);
        me.motionSerial++;
        if (me.ownerOnStoreLoad && me.owner?.onStoreLoad === me.ownerLoadHandler) {
            me.owner.onStoreLoad = me.ownerOnStoreLoad
        }
        me.endIndexedMotion();

        me.owner?.un({createItems: me.onOwnerCreateItems, scope: me});
        me.owner.removeDomListeners(me.resizeListener);
        me.addResizeObserver(false);
        ownerId && !me.useOwnerStyles && CssUtil.deleteRules(me.windowId, [me.ownerSelector, `${me.ownerSelector} .neo-list-item`]);

        super.destroy(...args)
    }

    /**
     * @summary Releases only this registration, including when a remount overtakes an old remote call.
     * A closed target window settles retirement; other remote failures remain visible after owner destruction.
     * @returns {Promise<void>}
     */
    async disconnectMotion() {
        let me = this, {motionAddon, motionToken, motionWindowId} = me, worker = Neo.currentWorker;
        me.motionToken = me.motionAddon = null;
        try {
            await motionAddon?.unregister({id: me.owner.id, token: motionToken, windowId: motionWindowId})
        } catch (error) {
            if (error !== Neo.isDestroyed && !worker.isDeparture(error, motionWindowId)) {
                console.error('Unable to release list motion', error)
            }
        }
    }

    /**
     * @summary Restores index addressing and releases ids before the owner's normal rebuild.
     * @protected
     */
    endIndexedMotion() {
        let me    = this,
            state = me.indexedMotion,
            owner = me.owner;

        if (state) {
            owner.getComponentId = state.getComponentId;
            owner.getItemId = state.getItemId;
            owner.getItemRecordId = state.getItemRecordId;
            owner.items.forEach(item => { if (!item.isDestroyed) item.setSilent({id: null}) });
            me.indexedMotion = null
        }
    }

    /**
     * @summary Resolves component IDs while index-pooled motion owns the items pool.
     * @param {Number} index
     * @returns {String|undefined}
     * @protected
     */
    getIndexedComponentId(index) {
        let me      = this,
            {owner} = me;

        return owner.items[index]?.id || me.indexedMotion.getComponentId.call(owner, index)
    }

    /**
     * @summary Resolves item DOM IDs from the displayed descriptor map during index-pooled motion.
     * @param {Neo.data.Model|String|Number} recordOrId
     * @returns {String|undefined}
     * @protected
     */
    getIndexedItemId(recordOrId) {
        let me      = this,
            {owner} = me,
            state   = me.indexedMotion,
            key     = recordOrId?.isRecord ? owner.getRecordId(recordOrId) : recordOrId;

        return state.nodes.get(key)?.id || state.getItemId.call(owner, recordOrId)
    }

    /**
     * @summary Resolves record IDs from displayed descriptors during index-pooled motion.
     * @param {String} id
     * @returns {String|Number|undefined}
     * @protected
     */
    getIndexedItemRecordId(id) {
        let me      = this,
            {owner} = me,
            state   = me.indexedMotion,
            node    = [...state.nodes.values()].find(item => item.id === id),
            record  = me.renderedRecords.get(node);

        return record ? owner.store.getKey(record) : state.getItemRecordId.call(owner, id)
    }

    /**
     * @summary The vdom index of a record's item: positional, or looked up by item id in `map`.
     *
     * Positional is only right for an insertion — before it the vdom and the store agree. Once added
     * rows sit in the vdom next to rows that are leaving, a store index names a different row, so every
     * read after that resolves by id and answers `-1` for a row that is gone.
     * @param {Object} obj `{index, record}`
     * @param {String[]} map The item ids of the owner's vdom children, in order
     * @param {Boolean} byId
     * @returns {Number}
     */
    getItemIndex(obj, map, byId) {
        if (!byId) {
            return obj.index
        }

        let {owner} = this;

        return map.indexOf(owner.getItemId(owner.getRecordId(obj.record)))
    }

    /**
     * @param {Object} record
     * @param {Number} index
     * @returns {{x: Number, y: Number}}
     */
    getItemPosition(record, index) {
        let me     = this,
            margin = me.itemMargin,
            outer  = me.outerMargin ?? margin,
            owner  = me.owner,
            column, row, rows, x, y;

        if (me.orderByRow) {
            column = index % me.columns;
            row    = Math.floor(index / me.columns)
        } else {
            rows   = Math.max(1, me.rows || 1);
            column = Math.floor(index / rows);
            row    = index % rows
        }

        x = outer + column * (margin + owner.itemWidth);
        y = outer + row    * (margin + (me.rowHeight || 0));

        return {x, y}
    }

    /**
     * @summary Supplies native presentation options; rendered markers carry record identity.
     * The getter is repeatable: an absorbed payload or failed render consumes no mutable state.
     * @returns {Object}
     */
    getMotionMeta() {
        let me = this, {owner} = me;
        return {
            token   : me.motionToken,
            duration: me.transitionDuration,
            easing  : me.transitionEasing,
            rootId  : owner.getVdomRoot().id || owner.id
        }
    }

    /**
     * @summary Supplies containing-block and transition rules in the owner's DOM addressing mode.
     * The per-owner dynamic rules: the containing-block guarantee on the root and the item
     * transition — pure, so specs can witness the exact inserted payload. The reduced-motion
     * override is intentionally NOT here: it lives as ONE static rule in the list stylesheet
     * (`resources/css/src/list/Base.css`), because `@media` rules cannot be deleted by
     * selectorText and a per-owner copy would leak on every destroy.
     * @returns {String[]}
     */
    getOwnerRules() {
        let me       = this,
            duration = me.transitionDuration,
            easing   = me.transitionEasing,
            selector = me.ownerSelector;

        return [
            `${selector} {position:relative}`,
            `${selector} .neo-list-item {transition: opacity ${duration}ms ${easing}, transform ${duration}ms ${easing}}`
        ]
    }

    /**
     * @summary Appends live motion metadata to owner VDOM updates while the plugin is active.
     * @param {Neo.component.Base} owner
     * @param {Function} [originalMeta]
     * @returns {Object}
     * @protected
     */
    getOwnerVdomUpdateMeta(owner, originalMeta) {
        let me   = this,
            meta = originalMeta?.call(owner);

        return me.isDestroying || me.isDestroyed ? meta : {...meta, listMotion: me.getMotionMeta()}
    }

    /**
     * Measures once the owner's pending update has landed — a fluid width write or a record change can
     * change how an item wraps. No-op in fixed mode; a destroyed owner ends it quietly.
     * @protected
     */
    async measureAfterUpdate() {
        let me = this;

        if (me.measuresItemHeight) {
            try {
                await me.owner.promiseUpdate()
            } catch (e) {
                return
            }

            await me.measureRows()
        }
    }

    /**
     * ONE batched read over the rendered items, their inline height released for it; the tallest
     * becomes {@link #measuredRowHeight}, whether the row grows or shrinks by it.
     * An equal measurement changes nothing; a new one re-derives the rows and repositions — a reflow,
     * never a rebuild. Runs after the items are in the DOM (the settle pass), never inside
     * `createItem`, which would read 0. The answer is a result for the request and the mode that asked:
     * overtaken by a newer read or a mode switch, it publishes nothing.
     * @protected
     */
    async measureRows() {
        let me      = this,
            {owner} = me,
            token   = ++me.measureToken,
            ids, rects, rowHeight;

        if (!me.measuresItemHeight) {
            return
        }

        ids = owner.store.items.map(record => owner.getItemId(owner.getRecordId(record)));

        if (ids.length < 1) {
            return
        }

        try {
            rects = await owner.getNaturalRect(ids)
        } catch (e) {
            return
        }

        if (me.isDestroyed || token !== me.measureToken || !me.measuresItemHeight) {
            return
        }

        rowHeight = Math.ceil(Math.max(0, ...rects.map(rect => rect?.height || 0)));

        if (rowHeight > 0 && rowHeight !== me.measuredRowHeight) {
            me.measuredRowHeight = rowHeight;

            me.ownerRect && me.applyGeometry(me.ownerRect);
            me.repositionItems()
        }
    }

    /**
     * The owner's settle pass fired: its items are in the DOM, so a measured list reads them.
     * @protected
     */
    onOwnerCreateItems() {
        this.measuresItemHeight && this.measureRows()
    }

    /**
     *
     */
    onOwnerMounted() {
        let me    = this,
            owner = me.owner, previousRect = me.ownerRect, windowId = owner.windowId;

        me.addResizeObserver(true);

        owner.getDomRect().then(rect => {
            if (me.isDestroyed || owner.isDestroyed || !owner.mounted || owner.windowId !== windowId) return;
            if (me.ownerRect === previousRect && rect?.width) me.applyGeometry(rect);

            // if the store got loaded before this plugin is ready, create the items now
            owner.store.getCount() > 0 && owner.createItems()
        })
    }

    /**
     * The owner resized: re-derive the geometry and move every rendered item to the position its
     * current store index dictates — an animated reflow (translate + fluid width), never a rebuild.
     * @param {Object} data The delivered resize event; `data.rect` carries the content rect.
     * @protected
     */
    onOwnerResize(data) {
        let me     = this,
            {rect} = data || {};

        if (!rect?.width) {
            return
        }

        me.applyGeometry(rect);
        me.repositionItems();

        // a width change can change how an item wraps — measure once the widths have landed
        me.measureAfterUpdate()
    }

    /**
     * @param {Object} data
     * @param {Boolean} [data.isFiltered]
     * @param {Object[]} data.items
     * @param {Object[]} [data.oldItems]
     * @param {Object[]} [data.previousItems]
     * @param {Neo.data.Store} data.scope
     */
    onStoreFilter(data) {
        // Indexed filter addressing is out of scope, noted in https://github.com/neomjs/neo/issues/2797#issuecomment-6670451195.
        let me                  = this,
            owner               = me.owner,
            hasAddedItems       = false,
            addedItems          = [],
            movedItems          = [],
            removedItems        = [],
            oldItems            = data.oldItems || data.previousItems || [],
            transitionTimeoutId = me.transitionTimeoutId,
            intercept           = Boolean(transitionTimeoutId || me.pendingFilter),
            vdom                = owner.vdom,
            index, item, map, position;

        let serial = ++me.motionSerial;
        me.pendingFilter = true;

        if (transitionTimeoutId) {
            clearTimeout(transitionTimeoutId);
            me.transitionTimeoutId = null;
        }

        map = intercept ? vdom.cn.map(e => e.id) : [];

        data.items.forEach((record, index) => {
            item = {index, record};

            if (!oldItems.includes(record)) {
                // flag items which are still inside the DOM (running remove OP)
                if (intercept && map.includes(owner.getItemId(owner.getRecordId(record)))) {
                    item.reAdded = true;
                }

                addedItems.push(item)
            } else {
                movedItems.push(item)
            }
        });

        oldItems.forEach((record, index) => {
            if (!data.items.includes(record)) {
                removedItems.push({index, record})
            }
        });

        if (intercept) {
            vdom.cn.forEach((node, index) => {
                let record = me.renderedRecords.get(node);

                if (record && !data.items.includes(record) && !removedItems.some(obj => obj.record === record)) {
                    removedItems.push({index, record})
                }
            })
        }

        addedItems.forEach(obj => {
            if (!obj.reAdded) {
                index = me.getItemIndex(obj, map, intercept);

                if (index > -1) {
                    hasAddedItems = true;

                    vdom.cn.splice(index, 0, me.createItem(me, obj.record, obj.index));

                    obj.item = vdom.cn[index];
                    obj.item.style.opacity = 0
                }
            }
        });

        hasAddedItems && owner.update();

        // ensure to get into the next animation frame
        me.timeout(50).then(() => {
            if (serial !== me.motionSerial) return;
            // new items are already added into the vdom, while old items are not yet removed — and the
            // owner may have rebuilt its items since. A store index names the wrong row in both cases,
            // so every read in this frame resolves by id.
            map = vdom.cn.map(e => e.id);

            addedItems.forEach(obj => {
                index = me.getItemIndex(obj, map, true);

                if (index > -1) {
                    position = me.getItemPosition(obj.record, obj.index);

                    // we can change the opacity for re-added items too => the vdom engine will ignore this
                    Object.assign(vdom.cn[index].style, {
                        opacity  : 1,
                        transform: `translate(${position.x}px, ${position.y}px)`
                    })
                }
            });

            movedItems.forEach(obj => {
                index = me.getItemIndex(obj, map, true);

                if (index > -1) {
                    position = me.getItemPosition(obj.record, obj.index);

                    Object.assign(vdom.cn[index].style, {
                        opacity  : 1,
                        transform: `translate(${position.x}px, ${position.y}px)`
                    })
                }
            });

            removedItems.forEach(obj => {
                index = me.getItemIndex(obj, map, true);

                if (index > -1) {
                    obj.item = vdom.cn[index];
                    obj.item.style.opacity = 0
                }
            });

            owner.update();
            me.triggerTransitionCallback()
        })
    }

    /**
     * @summary Leaves an identified coarse sort notification to its fine sort handler.
     * Membership is rebuilt synchronously; metadata lets the native owner animate the painted change.
     * Only identified, unchanged mutations skip work; unmarked loads still repaint the owner.
     * @param {Object} data
     * @param {Boolean} [data.isSort] The coarse notification emitted by Store.onCollectionSort.
     * @param {Boolean} [data.isMutation] The coarse notification emitted by Store.onCollectionMutate.
     */
    onStoreLoad(data) {
        let me = this, {owner} = me;
        if (me.isDestroyed || data?.isSort === true) return;

        let nodes = owner.getVdomRoot().cn || [], items = data?.items;
        if (data?.isMutation && !me.pendingFilter && !me.indexedMotion &&
            nodes.length === items?.length && items.every((record, index) => me.renderedRecords.get(nodes[index]) === record)) {
            return
        }

        me.motionSerial++;
        me.pendingFilter = false;
        me.endIndexedMotion();
        clearTimeout(me.transitionTimeoutId);
        me.transitionTimeoutId = null;

        return me.ownerOnStoreLoad(data)
    }

    /**
     * The owner re-renders one item for a record change; a measured list reads it again once the
     * update has landed — a longer text can wrap.
     * @param {Object} data
     */
    onStoreRecordChange(data) {
        this.ownerOnStoreRecordChange(data);
        this.measureAfterUpdate()
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    onStoreSort(data) {
        let me = this;

        if (Neo.list.Component && me.owner instanceof Neo.list.Component) {
            me.motionSerial++;
            clearTimeout(me.transitionTimeoutId);
            me.transitionTimeoutId = null;

            me.sortComponentList(data);
        } else {
            me.sortBaseList(data);
        }
    }

    /**
     * One translate + width pass over the existing item nodes, mapped by item id so it stays
     * correct for base and component lists alike — the reflow twin of `sortComponentList`.
     * @param {Boolean} silent=false True skips the owner update (batching callers).
     * @protected
     */
    repositionItems(silent=false) {
        let me      = this,
            {owner} = me,
            map     = new Map(owner.getVdomRoot().cn.map(node => [node?.id, node])),
            node, position;

        owner.store.items.forEach((record, index) => {
            // resolve through the SAME two-step path createItem stamps ids with
            // (getRecordId → getItemId): getRecordId handles raw/Turbo rows (no isRecord flag)
            // exactly like real records, so a reflow can never silently skip the whole set
            node = map.get(owner.getItemId(owner.getRecordId(record)));

            if (node) {
                position = me.getItemPosition(record, index);

                Object.assign(node.style, {
                    transform: `translate(${position.x}px, ${position.y}px)`,
                    width    : `${owner.itemWidth}px`
                });

                // the measured first pass rendered its items hidden and height-less — the first row
                // height sizes and reveals them, and every later one re-sizes them
                if (me.rowHeight) {
                    node.style.height = `${me.rowHeight}px`;
                    delete node.style.visibility
                }
            }
        });

        !silent && owner.update()
    }

    /**
     * Returns early when no filter transition is in flight and the sorted record order matches
     * `previousItems` record-for-record; otherwise delegates to `onStoreFilter(data)`.
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    sortBaseList(data) {
        let me            = this,
            previousItems = data.previousItems;

        if (
            !me.transitionTimeoutId &&
            !me.pendingFilter &&
            previousItems?.length === data.items.length &&
            data.items.every((record, index) => previousItems[index] === record)
        ) {
            return
        }

        me.onStoreFilter(data)
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.items
     * @param {Object[]} data.previousItems
     * @param {Neo.data.Store} data.scope
     */
    sortComponentList(data) {
        let me      = this,
            owner   = me.owner,
            key     = owner.getKeyProperty(),
            vdom    = owner.getVdomRoot(),
            nodes   = new Map(vdom.cn.map(node => [me.renderedRecords.get(node)?.[key], node])),
            rebuild = me.pendingFilter || vdom.cn.length !== data.items.length ||
                data.items.some(record => me.renderedRecords.get(nodes.get(record[key])) !== record),
            node, position;

        me.pendingFilter = false;
        if (rebuild) {
            // A membership/replacement load or interrupted filter needs current content, not an
            // old pool permutation. Its keyed survivors still reuse their physical nodes.
            me.endIndexedMotion();
            me.ownerOnStoreLoad(data);
            nodes = new Map(vdom.cn.map(node => [me.renderedRecords.get(node)?.[key], node]))
        } else {
            let ids = owner.items.map(item => [item, item.id]);
            owner.sortItems(data);
            let released = ids.filter(([item, id]) => id && !item.id);
            if (released.length) me.beginIndexedMotion(nodes, released)
        }

        if (vdom.cn.length > 0) {
            data.items.forEach((record, index) => {
                node = nodes.get(record[key]);

                if (node) {
                    position = me.getItemPosition(record, index);

                    node.style.transform = `translate(${position.x}px, ${position.y}px)`
                }
            });

            // Logical descriptor order follows Store order; physical addresses stay stable.
            vdom.cn = data.items.map(record => nodes.get(record[key]));

            owner.update();

            me.triggerTransitionCallback()
        }
    }

    /**
     * @summary Follows the owner's live render realm, including plugins installed after initial mount.
     * @protected
     */
    syncMotionOwner() {
        let me      = this,
            {owner} = me;

        if (owner.mounted && !owner.isDestroying && !owner.isDestroyed) me.connectMotion();
        else me.disconnectMotion()
    }

    /**
     *
     */
    triggerTransitionCallback() {
        let me = this, serial = me.motionSerial;

        clearTimeout(me.transitionTimeoutId);

        me.transitionTimeoutId = setTimeout(() => {
            me.transitionTimeoutId = null;
            if (serial !== me.motionSerial) return;
            me.pendingFilter = false;
            me.endIndexedMotion();
            me.owner.createItems()
        }, me.transitionDuration)
    }

    /**
     * @summary Replaces owner-scoped CSS transition rules when their duration or easing changes.
     * @param {Boolean} deleteRule=false
     * @protected
     */
    async updateTransitionDetails(deleteRule=false) {
        let me = this,
            selector;

        if (me.useOwnerStyles) {
            me.owner.addStyle({
                '--neo-list-animate-duration': me.transitionDuration + 'ms',
                '--neo-list-animate-easing'  : me.transitionEasing
            });
            return
        }

        selector = me.ownerSelector;

        if (deleteRule) {
            await CssUtil.deleteRules(me.windowId, [selector, `${selector} .neo-list-item`])
        }

        CssUtil.insertRules(me.windowId, me.getOwnerRules())
    }
}

export default Neo.setupClass(Animate);
