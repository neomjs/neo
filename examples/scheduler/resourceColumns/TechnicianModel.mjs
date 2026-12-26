import Model from '../../../src/data/Model.mjs';

/**
 * @summary A field technician with the skill, region and hours a dispatcher reads before taking a call.
 * @class Neo.examples.scheduler.resourceColumns.TechnicianModel
 * @extends Neo.data.Model
 */
class TechnicianModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.resourceColumns.TechnicianModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.resourceColumns.TechnicianModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',     type: 'String'},
            {name: 'hours',  type: 'Number'},
            {name: 'name',   type: 'String'},
            {name: 'region', type: 'String'},
            {name: 'skill',  type: 'String'}
        ]
    }
}

export default Neo.setupClass(TechnicianModel);
