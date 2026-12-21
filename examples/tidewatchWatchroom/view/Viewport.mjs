import BaseViewport    from '../../../src/container/Viewport.mjs';
import ShellController from './ShellController.mjs';
import ShiftDesk       from './shift/ShiftDesk.mjs';
import WatchDesk       from './WatchDesk.mjs';

/**
 * @summary Hosts the Watchroom routes in a single card layout.
 * @class Neo.examples.tidewatchWatchroom.view.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className :'Neo.examples.tidewatchWatchroom.view.Viewport',
        /**
         * @member {*} controller Configures controller for viewport.
         */
        controller:ShellController,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items     :[{module:WatchDesk},{module:ShiftDesk,reference:'shift-desk'},{module:()=>import('./office/Workspace.mjs'),reference:'office-workspace'},{module:()=>import('./dock/WatchDock.mjs'),reference:'watch-dock'}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout    :{ntype:'card',index:0}
    }
}
export default Neo.setupClass(Viewport);
