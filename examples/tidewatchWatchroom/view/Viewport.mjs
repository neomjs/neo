import BaseViewport    from '../../../src/container/Viewport.mjs';
import ShellController from './ShellController.mjs';
import ShiftDesk       from './shift/ShiftDesk.mjs';

/**
 * @summary Hosts the Watchroom routes in a single card layout.
 * @class Neo.examples.tidewatchWatchroom.view.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className
         */
        className :'Neo.examples.tidewatchWatchroom.view.Viewport',
        /**
         * @member {*} controller
         */
        controller:ShellController,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items     :[{module:ShiftDesk,reference:'shift-desk'},{module:()=>import('./dock/WatchDock.mjs'),reference:'watch-dock'}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout    :{ntype:'card',activeIndex:1}
    }
}
export default Neo.setupClass(Viewport);
