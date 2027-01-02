import PackageModel from './PackageModel.mjs';
import Store        from '../../../src/data/Store.mjs';

/**
 * @summary Holds the installed packages displayed in the galaxy.
 * @class Neo.examples.worker.dependencyGalaxy.PackageStore
 * @extends Neo.data.Store
 */
class PackageStore extends Store {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.worker.dependencyGalaxy.PackageStore',

        /**
         * @member {Neo.data.Model} model
         */
        model: PackageModel
    }
}

export default Neo.setupClass(PackageStore);
