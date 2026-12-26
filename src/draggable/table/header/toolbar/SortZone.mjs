import BaseSortZone from '../../../container/SortZone.mjs';
import NeoArray     from  '../../../../util/Array.mjs';

/**
 * @summary Reorders the columns of a table when a header button is dragged sideways.
 *
 * {@link Neo.table.header.Toolbar} creates it, as its `dragResortable` is `true` by default. The table body rebuilds
 * its view data when the drag ends.
 * @class Neo.draggable.table.header.toolbar.SortZone
 * @extends Neo.draggable.container.SortZone
 */
class SortZone extends BaseSortZone {
    static config = {
        /**
         * @member {String} className='Neo.draggable.table.header.toolbar.SortZone'
         * @protected
         */
        className: 'Neo.draggable.table.header.toolbar.SortZone',
        /**
         * @member {String} ntype='table-header-toolbar-sortzone'
         * @protected
         */
        ntype: 'table-header-toolbar-sortzone',
        /**
         * @member {String|null} itemMargin=null
         * @protected
         */
        itemMargin: '-2px 1px 1px 1px',
        /**
         * @member {Boolean} moveVertical=false
         */
        moveVertical: false,
        /**
         * @member {Number} offsetY=0
         */
        offsetY: 5
    }

    /**
     * @param {Neo.util.Rectangle} rect
     * @param {Neo.util.Rectangle} parentRect
     */
    adjustProxyRectToParent(rect, parentRect) {
        rect.x = rect.x - parentRect.x - 1;
        rect.y = rect.y - parentRect.y
    }

    /**
     * @summary Prevents header column resorting while a sibling header resize gesture is active.
     * @returns {Boolean}
     */
    isResortable() {
        return super.isResortable() && !this.owner.cls?.includes('neo-is-resizing')
    }

    /**
     * @param {Number} fromIndex
     * @param {Number} toIndex
     */
    moveTo(fromIndex, toIndex) {
        super.moveTo(fromIndex, toIndex);

        // It is crucial to use _columns to not get a shallow copy
        NeoArray.move(this.owner.parent._columns, fromIndex, toIndex);
    }

    /**
     * Completes a table header drag under the base drag-end latch.
     * @param {Object} data
     */
    async processDragEnd(data) {
        await super.processDragEnd(data);

        let {owner} = this;

        owner.updateDepth = 2;
        owner.update();

        owner.parent.body.createViewData()
    }
}

export default Neo.setupClass(SortZone);
