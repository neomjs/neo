import Model from '../../../../src/data/Model.mjs';

/**
 * @summary Record model backing A2UI-projected Neo Enterprise grids in The Glass House.
 * @class Neo.examples.dashboard.glassHouse.engine.SurfaceRecord
 * @extends Neo.data.Model
 */
class SurfaceRecord extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.SurfaceRecord'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.SurfaceRecord',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',         type: 'String'},
            {name: 'service',    type: 'String'},
            {name: 'region',     type: 'String'},
            {name: 'latencyMs',  type: 'Number'},
            {name: 'errorRate',  type: 'Number'},
            {name: 'throughput', type: 'Number'},
            {name: 'status',     type: 'String'}
        ]
    }
}

export default Neo.setupClass(SurfaceRecord);
