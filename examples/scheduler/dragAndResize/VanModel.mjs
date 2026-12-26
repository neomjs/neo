import Model from '../../../src/data/Model.mjs';

/**
 * @summary Resource model for the ten delivery vans.
 * @class Neo.examples.scheduler.dragAndResize.VanModel
 * @extends Neo.data.Model
 */
class VanModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.dragAndResize.VanModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.dragAndResize.VanModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'id',    type: 'String'},
            {name: 'name',  type: 'String'},
            {name: 'zone',  type: 'String'},
            {name: 'label', type: 'String'}
        ]
    }
}

export default Neo.setupClass(VanModel);
