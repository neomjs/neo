import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Starts the watcher singleton once the watcher page exists.
 * @class Neo.examples.worker.insideNeo.WatcherController
 * @extends Neo.controller.Component
 */
class WatcherController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatcherController'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatcherController'
    }

    /**
     * @summary Imports the watcher singleton, which starts watching in this App Worker when constructed.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        import('./Watcher.mjs')
    }
}

export default Neo.setupClass(WatcherController);
