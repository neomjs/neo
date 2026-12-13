import Model from '../../../src/data/Model.mjs';

/**
 * @summary One massive body in a Canvas Worker ephemeris snapshot.
 * @class Neo.examples.worker.gravityDesk.Model
 * @extends Neo.data.Model
 */
class BodyModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.Model'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.Model',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [
            {name: 'distance',     type: 'Float'},
            {name: 'eccentricity', type: 'Float', nullable: true},
            {name: 'id',           type: 'Integer'},
            {name: 'kinetic',      type: 'Float'},
            {name: 'mass',         type: 'Float'},
            {name: 'name',         type: 'String'},
            {name: 'potential',    type: 'Float'},
            {name: 'speed',        type: 'Float'},
            {name: 'type',         type: 'String'}
        ]
    }
}

export default Neo.setupClass(BodyModel);
