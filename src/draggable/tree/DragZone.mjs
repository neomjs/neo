import BaseDragZone from '../../draggable/list/DragZone.mjs';
import NeoArray     from '../../util/Array.mjs';
import VDomUtil     from '../../util/VDom.mjs';

/**
 * @summary Lets the nodes of a tree list be dragged; `leafNodesOnly` limits this to leaf nodes.
 *
 * {@link Neo.tree.List} creates it when `draggable` is `true`, which cannot be combined with `dragResortable`.
 * @class Neo.draggable.tree.DragZone
 * @extends Neo.draggable.list.DragZone
 */
class DragZone extends BaseDragZone {
    static config = {
        /**
         * @member {String} className='Neo.draggable.tree.DragZone'
         * @protected
         */
        className: 'Neo.draggable.tree.DragZone',
        /**
         * @member {String} ntype='tree-dragzone'
         * @protected
         */
        ntype: 'tree-dragzone',
        /**
         * @member {Object|null} dragProxyConfig
         */
        dragProxyConfig: {
            cls: ['neo-tree-list']
        },
        /**
         * Limit drag&drop to leaf nodes => excluding folders
         * @member {Boolean} leafNodesOnly_=true
         * @reactive
         */
        leafNodesOnly_: false
    }

    /**
     * @summary Updates `.neo-draggable` on rendered folder nodes when `leafNodesOnly` changes dynamically.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLeafNodesOnly(value, oldValue) {
        let me      = this,
            {owner} = me,
            store   = owner?.store,
            draggable, key, node;

        if (oldValue !== undefined && store) { // we only need to react to dynamic changes
            draggable = !value && me.isDragEnabled();

            store.forEach(record => {
                if (!record.isLeaf) {
                    key  = store.getKey?.(record) ?? record[owner.getKeyProperty()];
                    node = owner.getVdomChild(owner.getItemId(key), owner.vdom);

                    if (node) {
                        node.cls = node.cls || [];
                        NeoArray[draggable ? 'add' : 'remove'](node.cls, 'neo-draggable')
                    }
                }
            });

            owner.update()
        }
    }

    /**
     * @returns {Object}
     */
    getDragElementRoot() {
        return this.dragElement.cn[0]
    }

    /**
     * @summary Resolves the rendered VDOM node for a draggable tree record using the store's key.
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|null} vdom
     */
    getItemVdom(record, index) {
        let {owner} = this;

        if (this.isItemDraggable(record)) {
            return owner.getVdomChild(owner.getItemId(owner.store.getKey?.(record) ?? record[owner.getKeyProperty()]), owner.vdom)
        }

        return null
    }

    /**
     * Whether a drag can start on the record's item: every item, or leaves only with `leafNodesOnly`
     * @param {Object} record
     * @returns {Boolean}
     */
    isItemDraggable(record) {
        return !(this.leafNodesOnly && !record.isLeaf)
    }

    /**
     * @param {Object} data
     * @protected
     */
    async processDragStart(data) {
        let me = this;

        if (me.isDragEnabled()) {
            me.dragElement = {
                tag: 'ul',
                cls: ['neo-list-container', 'neo-list'],
                cn : [VDomUtil.find(me.owner.vdom, data.path[0].id).vdom]
            };

            await me.dragStart(data)
        }
    }
}

export default Neo.setupClass(DragZone);
