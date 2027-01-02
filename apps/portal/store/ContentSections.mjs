import ContentSectionModel from '../model/ContentSection.mjs';
import Store               from '../../../src/data/Store.mjs';

/**
 * @summary Store of the sections of the current page in the learn, release and blog views.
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
