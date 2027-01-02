import Model from '../../../src/data/Model.mjs';

/**
 * @summary Model for one neo.mjs release entry loaded from the local releases.json resource.
 * @class Portal.model.Release
 * @extends Neo.data.Model
 */
class Release extends Model {
    static config = {
        /**
         * @member {String} className='Portal.model.Release'
         * @protected
         */
        className: 'Portal.model.Release',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name        : 'collapsed',
            type        : 'Boolean',
            defaultValue: true
        }, {
            name: 'date', // "2026-01-05T21:00:29Z"
            type: 'String' // Keeping as string for now, could be Date
        }, {
            name: 'path', // "v11.18.0.md", relative to the release-notes base
            type: 'String'
        }, {
            name        : 'isLeaf',
            type        : 'Boolean',
            defaultValue: true
        }, {
            name        : 'parentId',
            type        : 'String',
            defaultValue: null
        }, {
            // Computed field for TreeList display
            name: 'treeNodeName',
            type: 'html',
            /**
             * @param {Object} data
             * @param {String} [data.date]
             * @param {String} data.id
             * @param {Boolean} [data.isLeaf]
             * @returns {String}
             */
            calculate({date, id, isLeaf}) {
                if (date) {
                    return `<b>${id}</b> <span class="release-date">[${new Date(date).toLocaleDateString()}]</span>`
                }

                // A release without a date has not shipped yet. Major-version folders carry no date either,
                // but the index writes them with `isLeaf: false`.
                if (isLeaf !== false) {
                    return `<b>${id}</b> <span class="release-date">[unreleased]</span>`
                }

                return id
            }
        }, {
            // Computed field for TreeList id
            name: 'id',
            type: 'String'
        }]
    }
}

export default Neo.setupClass(Release);
