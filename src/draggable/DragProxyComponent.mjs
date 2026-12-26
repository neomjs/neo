import Base from '../component/Base.mjs';

/**
 * @summary The element which follows the pointer during a drag and shows a clone of the dragged element.
 *
 * {@link Neo.draggable.DragZone} creates it unless `dragProxyConfig.module` names another class. With
 * `moveInMainThread`, the default, the `DragDrop` main thread addon moves it.
 * @class Neo.draggable.DragProxyComponent
 * @extends Neo.component.Base
 */
class DragProxyComponent extends Base {
    static config = {
        /**
         * @member {String} className='Neo.draggable.DragProxyComponent'
         * @protected
         */
        className: 'Neo.draggable.DragProxyComponent',
        /**
         * @member {String} ntype='dragproxy'
         * @protected
         */
        ntype: 'dragproxy',
        /**
         * @member {Boolean} autoInitVnode=true
         */
        autoInitVnode: true,
        /**
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {String[]} baseCls=['neo-dragproxy']
         */
        baseCls: ['neo-dragproxy'],
        /** @member {Number|null} boundaryGestureId=null Source gesture for a popup-capable proxy. */
        boundaryGestureId: null,
        /**
         * @member {Boolean} moveInMainThread=true
         */
        moveInMainThread: true
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value && this.moveInMainThread) {
            let {appName, boundaryGestureId, id, windowId} = this;

            Neo.main.addon.DragDrop.setDragProxyElement({appName, id, windowId, gestureId: boundaryGestureId})
        }
    }
}

export default Neo.setupClass(DragProxyComponent);
