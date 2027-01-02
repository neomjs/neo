import FileModel from '../model/File.mjs';
import Store     from '../../../src/data/Store.mjs';

/**
 * @summary Store with the entries of the Legit app's file tree.
 *
 * @class Legit.store.Files
 * @extends Neo.data.Store
 */
class Files extends Store {
    static config = {
        /**
         * @member {String} className='Legit.store.Files'
         * @protected
         */
        className: 'Legit.store.Files',
        /**
         * @member {Neo.data.Model} model=FileModel
         * @reactive
         */
        model: FileModel
    }
}

export default Neo.setupClass(Files);
