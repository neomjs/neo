import ReleaseModel from '../model/Release.mjs';
import Store        from '../../../src/data/Store.mjs';

/**
 * @summary Store of neo.mjs releases rendered by the release news view.
 * @class Portal.store.Releases
 * @extends Neo.data.Store
 */
class Releases extends Store {
    static config = {
        /**
         * @member {String} className='Portal.store.Releases'
         * @protected
         */
        className: 'Portal.store.Releases',
        /**
         * @member {Neo.data.Model} model=ReleaseModel
         * @reactive
         */
        model: ReleaseModel,
        /**
         * @member {String} url='../../apps/portal/resources/data/releases.json'
         */
        url: '../../apps/portal/resources/data/releases.json'
    }
}

export default Neo.setupClass(Releases);
