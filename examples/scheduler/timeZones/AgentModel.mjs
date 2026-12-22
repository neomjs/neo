import Model from '../../../src/data/Model.mjs';

/**
 * @summary A support agent and the city whose clock they keep.
 * @class Neo.examples.scheduler.timeZones.AgentModel
 * @extends Neo.data.Model
 */
class AgentModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.timeZones.AgentModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.timeZones.AgentModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'city', type: 'String'},
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'},
            {name: 'zone', type: 'String'}
        ]
    }
}

export default Neo.setupClass(AgentModel);
