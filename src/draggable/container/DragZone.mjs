import BaseDragZone from '../../draggable/DragZone.mjs';
import NeoArray     from '../../util/Array.mjs';
import VDomUtil     from '../../util/VDom.mjs';

/**
 * @summary Base class for dragging the items of a container: it marks them as drag targets.
 *
 * Use {@link Neo.draggable.container.SortZone}, which extends it with sorting. A container creates that one for
 * `dragResortable`.
 * @class Neo.draggable.container.DragZone
 * @extends Neo.draggable.DragZone
 */
class DragZone extends BaseDragZone {
    static config = {
        /**
         * @member {String} className='Neo.draggable.container.DragZone'
         * @protected
         */
        className: 'Neo.draggable.container.DragZone',
        /**
         * @member {String} ntype='container-dragzone'
         * @protected
         */
        ntype: 'container-dragzone'
    }

    /**
     * True from {@link #startDrag} until its queued start has built the drag
     * @member {Boolean} dragStartPending=false
     * @protected
     */
    dragStartPending = false

    /**
     * The start {@link #startDrag} queued, until it settles
     * @member {Promise<void>|null} dragStarting=null
     * @protected
     */
    dragStarting = null
    /** @member {Object[]|null} #ownerDomListeners=null */
    #ownerDomListeners = null

    /**
     * @summary Runs once a queued start has built its drag, before any end queued behind it.
     * @returns {Promise<void>|void}
     * @protected
     */
    afterDragStart() {}

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me,
            opts    = {delegate: '.neo-draggable', scope: me};

        me.#ownerDomListeners = [
            {'drag:end'  : me.onDragEnd,  ...opts},
            ...(me.onDragMove ? [{'drag:move': me.onDragMove, ...opts}] : []),
            {'drag:start': me.startDrag,  ...opts}
        ];
        owner.addDomListeners(me.#ownerDomListeners);
        owner.on({insert: me.onItemInsert, itemsCreated: me.onItemsCreated, scope: me});

        // The container items can already be created
        me.adjustItemCls(me.isDragEnabled())
    }

    /**
     * @param {Boolean} draggable
     */
    adjustItemCls(draggable) {
        let me      = this,
            {owner} = me,
            wrapperCls;

        owner.items.forEach(item => {
            if (typeof item === 'string' || !item) {
                return;
            }

            wrapperCls = item.wrapperCls || [];

            NeoArray.toggle(wrapperCls, 'neo-draggable', draggable && me.isItemRootDragTarget(item));
            item.wrapperCls = wrapperCls;
        });
    }

    /**
     * @summary Detaches DOM and container lifecycle listeners from a live owner before tearing down the zone.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me;

        if (owner && !owner.isDestroying && !owner.isDestroyed) {
            me.#ownerDomListeners && owner.removeDomListeners(me.#ownerDomListeners);
            owner.un({insert: me.onItemInsert, itemsCreated: me.onItemsCreated, scope: me})
        }
        me.#ownerDomListeners = null;
        super.destroy(...args)
    }

    /**
     * Returns the owner items admitted to this drag zone.
     * @param {Object[]} [items=this.owner.items]
     * @returns {Neo.component.Base[]}
     */
    getDraggableItems(items=this.owner.items) {
        return (items || []).filter(item => this.isDraggableItem(item))
    }

    /**
     * @summary Reports whether the owner currently admits dragging its items via `draggable`.
     * Subclasses whose owner enables dragging through another switch (such as {@link Neo.draggable.container.SortZone}) override this.
     * @returns {Boolean}
     * @protected
     */
    isDragEnabled() {
        return Boolean(this.owner?.draggable)
    }

    /**
     * The generic container contract admits every component item. Specialised drag zones override
     * this one predicate so initial marking and dynamic insertion cannot drift.
     * @param {*} item
     * @returns {Boolean}
     */
    isDraggableItem(item) {
        return Boolean(item) && typeof item !== 'string'
    }

    /**
     * @summary Decides whether the item's wrapper should be a native drag target.
     * Sortable membership can be broader than the region allowed to begin a gesture.
     * @param {*} item
     * @returns {Boolean}
     * @protected
     */
    isItemRootDragTarget(item) {
        return this.isDraggableItem(item)
    }

    /**
     * @param {Object} data
     */
    onDragEnd(data) {
        if (this.owner.draggable) {
            let me           = this,
                proxy        = me.dragProxy,
                cls          = proxy.cls || {},
                rect         = me.dragElementRect,
                wrapperStyle = proxy.wrapperStyle || {};

            NeoArray.add(cls, 'neo-animate');
            proxy.cls = cls;

            // ensure to get into the next animation frame
            me.timeout(30).then(() => {
                wrapperStyle.left = `${rect.left}px`;
                wrapperStyle.top  = `${rect.top}px`;

                proxy.wrapperStyle = wrapperStyle;

                me.timeout(100).then(() => {
                    me.dragEnd();
                });
            });
        }
    }

    /**
     * @summary The drag start entry. It queues {@link #onDragStart} with every override, and records that start until
     * it settles, so the drag's moves wait for it.
     * @param {Object}   data
     * @param {Function} [prepare] Sets the drag up once the zone is free, right before its start runs
     * @returns {Promise<void>}
     */
    async startDrag(data, prepare) {
        let me = this,
            start;

        me.dragStartPending = true;

        start = me.queueDragStep(async () => {
            prepare?.();

            try {
                await me.onDragStart(data)
            } finally {
                me.isDestroyed || (me.dragStartPending = false)
            }

            await me.afterDragStart()
        });

        me.dragStarting = start;

        try {
            await start
        } finally {
            me.dragStarting === start && (me.dragStarting = null)
        }
    }

    /**
     * @param {Object} data
     */
    async onDragStart(data) {
        let me = this;

        if (!me.isDestroyed && me.isDragEnabled()) {
            me.dragElement = VDomUtil.find(me.owner.vdom, data.path[0].id).vdom;
            await me.dragStart(data);
        }
    }

    /**
     * @summary Syncs `.neo-draggable` on newly inserted items based on the owner's active drag state.
     * @param {Object}             data
     * @param {Number}             data.index
     * @param {Neo.component.Base} data.item
     */
    onItemInsert(data) {
        let me        = this,
            draggable = me.isDragEnabled(),
            items     = Array.isArray(data.item) ? data.item : [data.item];

        items.forEach(item => {
            if (!item || typeof item === 'string') return;

            let wrapperCls = item.wrapperCls || [];
            NeoArray.toggle(wrapperCls, 'neo-draggable', draggable && me.isItemRootDragTarget(item));
            item.wrapperCls = wrapperCls
        })
    }

    /**
     * @summary Syncs `.neo-draggable` on container items after creation based on the owner's active drag state.
     * @param {Object}               data
     * @param {String}               data.id
     * @param {Neo.component.Base[]} data.items
     */
    onItemsCreated(data) {
        this.adjustItemCls(this.isDragEnabled())
    }
}

export default Neo.setupClass(DragZone);
