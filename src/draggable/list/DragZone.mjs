import BaseDragZone from '../../draggable/DragZone.mjs';
import NeoArray     from '../../util/Array.mjs';
import VDomUtil     from '../../util/VDom.mjs';

/**
 * @summary Lets the items of a list be dragged, with the item's `record` in the drag data.
 *
 * {@link Neo.list.Base} creates it when `draggable` is `true`. {@link Neo.draggable.list.SortZone} and
 * {@link Neo.draggable.tree.DragZone} extend it.
 * @class Neo.draggable.list.DragZone
 * @extends Neo.draggable.DragZone
 */
class DragZone extends BaseDragZone {
    static config = {
        /**
         * @member {String} className='Neo.draggable.list.DragZone'
         * @protected
         */
        className: 'Neo.draggable.list.DragZone',
        /**
         * @member {String} ntype='list-dragzone'
         * @protected
         */
        ntype: 'list-dragzone',
        /**
         * @member {Object|null} dragProxyConfig
         */
        dragProxyConfig: {
            cls: ['neo-list']
        }
    }

    /**
     * True from {@link #onDragStart} until its queued {@link #processDragStart} begins
     * @member {Boolean} dragStartPending=false
     * @protected
     */
    dragStartPending = false
    /** @member {Object[]|null} #ownerDomListeners=null */
    #ownerDomListeners = null
    /** @member {Neo.data.Store|Neo.collection.Base|null} #store=null */
    #store = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me,
            opts    = {delegate: '.neo-draggable', scope: me},
            {store} = owner;

        me.#ownerDomListeners = [
            {'drag:end'  : me.onDragEnd,   ...opts},
            {'drag:start': me.onDragStart, ...opts}
        ];
        me.#store = store;

        owner.addDomListeners(me.#ownerDomListeners);
        store?.on({load: me.onStoreLoad, scope: me});

        // check if the store is already loaded
        store?.getCount() > 0 && me.onStoreLoad()
    }

    /**
     * @param {Boolean} draggable
     */
    adjustListItemCls(draggable) {
        let me      = this,
            {owner} = me,
            {store} = owner,
            node;

        store.forEach((record, index) => {
            node = me.getItemVdom(record, index);

            if (node) {
                node.cls = node.cls || [];
                NeoArray[draggable ? 'add' : 'remove'](node.cls, 'neo-draggable')
            }
        });

        owner.update()
    }

    /**
     * Re-registers the list root when the zone's `windowId` changes.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        value && this.registerZone()
    }

    /**
     * @summary Detaches DOM listeners from a live owner and always unsubscribes from the bound store's load event.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me,
            store   = me.#store || owner?.store;

        owner && !owner.isDestroying && !owner.isDestroyed && me.#ownerDomListeners && owner.removeDomListeners?.(me.#ownerDomListeners);
        store && !store.isDestroyed && store.un?.({load: me.onStoreLoad, scope: me});
        me.#ownerDomListeners = me.#store = null;
        super.destroy(...args)
    }

    /**
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|null} vdom
     */
    getItemVdom(record, index) {
        return this.owner.vdom.cn[index]
    }

    /**
     * Registers the whole list so the main thread resolves any item's first drag move to this zone
     * before `dragStart()` completes its round-trip.
     * @returns {String|null}
     * @protected
     */
    getRegistrationRootId() {
        return this.owner?.id ?? null
    }

    /**
     * Whether the owner's items start a drag: its `draggable` config. A zone its owner enables through another
     * config overrides this, as `Neo.draggable.tree.SortZone` does for `Neo.tree.List#dragResortable`.
     * @returns {Boolean}
     * @protected
     */
    isDragEnabled() {
        return this.owner.draggable
    }

    /**
     * Opens the page again before the drop is worked out: a running drag locks it (`DragProxyComponent.css`), and the
     * next press need not wait until the proxy has landed.
     * @param {Object} data
     * @returns {Promise<void>}
     */
    onDragEnd(data) {
        let me = this;

        return me.queueDragStep(() => {
            me.isDestroyed || me.owner.removeCls('neo-is-dragging');

            return me.processDragEnd(data)
        })
    }

    /**
     * @param {Object} data
     * @returns {Promise<void>}
     */
    onDragStart(data) {
        let me = this;

        if (me.isDragEnabled()) {
            me.dragStartPending = true
        }

        return me.queueDragStep(async () => {
            try {
                await me.processDragStart(data)
            } finally {
                me.dragStartPending = false
            }
        })
    }

    /**
     * @summary Syncs `.neo-draggable` on list items after store load based on the owner's active drag state.
     */
    onStoreLoad() {
        this.adjustListItemCls(Boolean(this.isDragEnabled()))
    }

    /**
     * @param {Object} data
     * @returns {Promise<void>}
     * @protected
     */
    async processDragEnd(data) {
        let me    = this,
            proxy = me.dragProxy;

        if (me.isDragEnabled() && proxy) {
            let cls          = proxy.cls || [],
                rect         = me.dragElementRect,
                wrapperStyle = proxy.wrapperStyle || {};

            NeoArray.add(cls, 'neo-animate');
            proxy.cls = cls;

            // ensure to get into the next animation frame
            await me.timeout(30);

            if (me.isDestroyed || me.dragProxy !== proxy) {
                return
            }

            wrapperStyle.left = `${rect.left}px`;
            wrapperStyle.top  = `${rect.top}px`;

            proxy.wrapperStyle = wrapperStyle;

            await me.timeout(300);

            if (!me.isDestroyed && me.dragProxy === proxy) {
                me.dragEnd()
            }
        }
    }

    /**
     * @param {Object} data
     * @returns {Promise<void>}
     * @protected
     */
    async processDragStart(data) {
        let me = this;

        if (me.isDragEnabled()) {
            me.dragElement = VDomUtil.find(me.owner.vdom, data.path[0].id).vdom;
            await me.dragStart(data)
        }
    }

    /**
     * @param {Object} data={}
     */
    setData(data={}) {
        let me       = this,
            {owner}  = me,
            {store}  = owner,
            recordId = owner.getItemRecordId(me.getDragElementRoot().id),
            record   = store.get(recordId);

        data.record = record;

        super.setData(data)
    }
}

export default Neo.setupClass(DragZone);
