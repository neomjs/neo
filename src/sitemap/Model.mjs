import BaseModel from '../data/Model.mjs';

/**
 * @summary One link of a sitemap: its name, action, column and indentation level.
 *
 * `actionType` is `route` by default and can be `url` or `handler`. `hidden` takes a link out of view, and `disabled`
 * dims it and blocks clicks.
 * @class Neo.sitemap.Model
 * @extends Neo.data.Model
 */
class Model extends BaseModel {
    static config = {
        /*
         * @member {String} className='Neo.sitemap.Model'
         * @protected
         */
        className: 'Neo.sitemap.Model',
        /*
         * @member {Object[]} fields
         */
        fields: [{
            name: 'action',
            type: 'String'
        }, {
            name        : 'actionType', // handler, route, url
            defaultValue: 'route',
            type        : 'String'
        }, {
            name: 'column',
            type: 'Number' // zero based
        }, {
            name        : 'disabled',
            defaultValue: false,
            type        : 'Boolean'
        }, {
            name        : 'hidden',
            defaultValue: false,
            type        : 'Boolean'
        }, {
            name: 'id',
            type: 'Number'
        }, {
            name        : 'level', // indentation
            defaultValue: 0,
            type        : 'Number'
        }, {
            name: 'name',
            type: 'Html'
        }]
    }
}

export default Neo.setupClass(Model);
