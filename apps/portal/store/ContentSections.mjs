import ContentSectionModel from '../model/ContentSection.mjs';
import Store               from '../../../src/data/Store.mjs';

/**
 * @summary Store of the sections shared by learn and release content pages.
 * @class Portal.store.ContentSections
 * @extends Neo.data.Store
 */
class ContentSections extends Store {
    static config = {
        /**
         * @member {String} className='Portal.store.ContentSections'
         * @protected
         */
        className: 'Portal.store.ContentSections',
        /**
         * @member {Neo.data.Model} model=ContentSectionModel
         * @reactive
         */
        model: ContentSectionModel
    }
}

export default Neo.setupClass(ContentSections);
