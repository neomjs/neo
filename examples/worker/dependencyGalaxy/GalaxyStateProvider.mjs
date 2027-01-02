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
            graphFocus     : null,
            search         : '',
            duplicatesOnly : false,
            selected       : null,
            packageCount   : null,
            dependencyCount: 0,
            errorMessage   : '',
            pathLines      : []
        },

        /**
         * @member {Object} stores
         */
        formulas: {
            status: data => data.errorMessage || (
                data.packageCount === null
                    ? 'Loading dependencies...'
                    : `${data.packageCount} packages · ${data.dependencyCount} dependencies`
            ),
            pathText: data => data.pathLines.length
                ? data.pathLines.join('\\n')
                : 'Select a package to explore its dependencies.'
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
