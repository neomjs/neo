import Model from '../../../src/data/Model.mjs';

/**
 * @summary Resource model representing one of the eight construction site crews.
 * @class Neo.examples.scheduler.nonWorkingTime.CrewModel
 * @extends Neo.data.Model
 */
class CrewModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.nonWorkingTime.CrewModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.nonWorkingTime.CrewModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',    type: 'String'},
            {name: 'name',  type: 'String'},
            {name: 'trade', type: 'String'}
        ]
    }
}

export default Neo.setupClass(CrewModel);
