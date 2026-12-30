import ComponentStore from './ComponentStore.mjs';
import LinkStore      from './LinkStore.mjs';
import Provider       from '../../../src/state/Provider.mjs';

/**
 * @summary The shared state of the watched app and the watcher window: what is marked, what is selected, and the
 * counters both windows read.
 *
 * One provider instance lives in the App Worker and both apps bind to it: the watcher writes `marked` and
 * `selected`, and every watched window's outline follows `marked`.
 * @class Neo.examples.worker.insideNeo.WatcherState
 * @extends Neo.state.Provider
 */
class WatcherState extends Provider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatcherState'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatcherState',
        /**
         * @member {Object} data
         */
        data: {
            componentCount: 0,
            domUpdates    : 0,
            excludedCount : 0,
            marked        : null,
            messageCount  : 0,
            selected      : {className: '', id: null, windowId: null},
            windowCount   : 0
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {Object} stores
         */
        stores: {
            components: {module: ComponentStore},
            links     : {module: LinkStore}
        }
    }
}

export default Neo.setupClass(WatcherState);
