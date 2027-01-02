import BaseContainer from '../container/Base.mjs';

/**
 * @summary A drag proxy which the dragged component itself moves into, so it keeps its state during the drag.
 *
 * Set it as `dragProxyConfig.module` of a sort zone, as {@link Neo.dashboard.Container} does. Its `destroy()` takes the
 * items out without destroying them, since they are used again.
 * @class Neo.draggable.DragProxyContainer
 * @extends Neo.container.Base
 */
class DragProxyContainer extends BaseContainer {
    static config = {
        /**
         * @member {String} className='Neo.draggable.DragProxyContainer'
         * @protected
         */
        className: 'Neo.draggable.DragProxyContainer',
        /**
         * @member {String} ntype='dragproxycontainer'
         * @protected
         */
        ntype: 'dragproxycontainer',
        /**
         * Both proxies share their baseCls, so this one wears the component's sheet instead of a copy.
         * @member {String[]} additionalThemeFiles=['Neo.draggable.DragProxyComponent']
         */
        additionalThemeFiles: ['Neo.draggable.DragProxyComponent'],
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
         * @member {Object} layout='fit'
         * @reactive
         */
        layout: 'fit',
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

    /**
     * We do NOT want to destroy child items, since they get re-used.
     * @param {...*} args
     */
    destroy(...args) {
        this._items = [];
        super.destroy(...args)
    }
}

export default Neo.setupClass(DragProxyContainer);
