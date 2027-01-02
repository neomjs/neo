import PackageStore  from './PackageStore.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary Shares package selection, search and graph state.
 * @class Neo.examples.worker.dependencyGalaxy.GalaxyStateProvider
 * @extends Neo.state.Provider
 */
class GalaxyStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.GalaxyStateProvider',

        /**
         * @member {Object} data
         */
        data: {
            scene         : null,
            graphFocus    : null,
            search        : '',
            duplicatesOnly: false,
            selected      : null,
            status        : 'Loading dependencies...',
            pathText      : 'Select a package to explore its dependencies.'
        },

        /**
         * @member {Object} stores
         */
        stores: {
            packages: {
                module: PackageStore
            }
        }
    }
}

export default Neo.setupClass(GalaxyStateProvider);
