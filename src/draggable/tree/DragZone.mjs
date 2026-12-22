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
     * Triggered after the leafNodesOnly config got changed
     * We only need to adjust folder (non leaf) nodes
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLeafNodesOnly(value, oldValue) {
        if (oldValue !== undefined) { // we only need to react to dynamic changes
            let {owner} = this,
                {store} = owner,
                node;

            store.forEach(record => {
                if (!record.isLeaf) {
                    node = owner.getVdomChild(owner.getItemId(record.id), owner.vdom);
                    node.cls = node.cls || [];
                    NeoArray[value ? 'remove' : 'add'](node.cls, 'neo-draggable')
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
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|null} vdom
     */
    getItemVdom(record, index) {
        let {owner} = this;

        if (this.isItemDraggable(record)) {
            return owner.getVdomChild(owner.getItemId(record[owner.getKeyProperty()]), owner.vdom)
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
