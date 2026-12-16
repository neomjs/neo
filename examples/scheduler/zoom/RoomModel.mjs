import Model from '../../../src/data/Model.mjs';

/**
 * @summary A room of the venue and how many people it seats.
 * @class Neo.examples.scheduler.zoom.RoomModel
 * @extends Neo.data.Model
 */
class RoomModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.zoom.RoomModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.zoom.RoomModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',    type: 'String'},
            {name: 'name',  type: 'String'},
            {name: 'seats', type: 'Integer'}
        ]
    }
}

export default Neo.setupClass(RoomModel);
