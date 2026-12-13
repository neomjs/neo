import Model from '../../../src/data/Model.mjs';

/**
 * @summary Resource model for the eight print shop presses.
 * @class Neo.examples.scheduler.barRenderer.PressModel
 * @extends Neo.data.Model
 */
class PressModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.barRenderer.PressModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.barRenderer.PressModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',        type: 'String'},
            {name: 'name',      type: 'String'},
            {name: 'shortName', type: 'String'}
        ]
    }
}

export default Neo.setupClass(PressModel);
