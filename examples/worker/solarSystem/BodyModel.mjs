import Model from '../../../src/data/Model.mjs';

/**
 * @summary One of the eight planets: its six Keplerian elements from JPL's Table 1 and their change per century.
 * @class Neo.examples.worker.solarSystem.BodyModel
 * @extends Neo.data.Model
 */
class BodyModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.BodyModel'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.BodyModel',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [
            {name: 'a',        type: 'Float'},
            {name: 'aRate',    type: 'Float'},
            {name: 'e',        type: 'Float'},
            {name: 'eRate',    type: 'Float'},
            {name: 'i',        type: 'Float'},
            {name: 'iRate',    type: 'Float'},
            {name: 'id',       type: 'String'},
            {name: 'L',        type: 'Float'},
            {name: 'LRate',    type: 'Float'},
            {name: 'name',     type: 'String'},
            {name: 'node',     type: 'Float'},
            {name: 'nodeRate', type: 'Float'},
            {name: 'peri',     type: 'Float'},
            {name: 'periRate', type: 'Float'}
        ]
    }
}

export default Neo.setupClass(BodyModel);
