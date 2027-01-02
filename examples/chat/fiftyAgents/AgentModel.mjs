import Model from '../../../src/data/Model.mjs';

/**
 * @summary What the wall knows about one agent of the night shift.
 * @class Neo.examples.chat.fiftyAgents.AgentModel
 * @extends Neo.data.Model
 */
class AgentModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.AgentModel'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.AgentModel',
        /**
         * `question` is what the agent wants to know from a person, and `tail` the end of what it wrote last.
         * @member {Object[]} fields
         */
        fields: [{
            name: 'id',
            type: 'String'
        }, {
            defaultValue: '',
            name        : 'job',
            type        : 'String'
        }, {
            name: 'name',
            type: 'String'
        }, {
            defaultValue: null,
            name        : 'question',
            type        : 'String'
        }, {
            defaultValue: 'idle',
            name        : 'status',
            type        : 'String'
        }, {
            defaultValue: '',
            name        : 'tail',
            type        : 'String'
        }]
    }
}

export default Neo.setupClass(AgentModel);
