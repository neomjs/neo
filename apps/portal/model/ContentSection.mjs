import Model from '../../../src/data/Model.mjs';

/**
 * @summary Model for one section of a learn or release content page.
 * @class Portal.model.ContentSection
 * @extends Neo.data.Model
 */
class ContentSection extends Model {
    static config = {
        /**
         * @member {String} className='Portal.model.ContentSection'
         * @protected
         */
        className: 'Portal.model.ContentSection',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name: 'anchor',
            type: 'String'
        }, {
            name: 'id',
            type: 'String'
        }, {
            name: 'name',
            type: 'String'
        }, {
            name: 'sourceId',
            type: 'String'
        }, {
            name: 'tag',
            type: 'String'
        }]
    }
}

export default Neo.setupClass(ContentSection);
