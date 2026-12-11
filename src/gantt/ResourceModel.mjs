import Model from '../data/Model.mjs';

/**
 * @summary Assignable resource record schema (`Neo.gantt.ResourceModel`) for `Neo.gantt.Container`.
 * @description Defines a minimal assignable resource (`id`, `name`) so Gantt resource stores and task editors
 * can resolve assignees consistently without reusing the task tree store.
 * @class Neo.gantt.ResourceModel
 * @extends Neo.data.Model
 * @see Neo.gantt.ResourceStore
 * @see Neo.gantt.AssignmentModel
 */
class ResourceModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.gantt.ResourceModel'
         * @protected
         */
        className: 'Neo.gantt.ResourceModel',
        /**
         * @member {String} ntype='gantt-resource-model'
         * @protected
         */
        ntype: 'gantt-resource-model',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [{
            name: 'id'
        }, {
            name        : 'name',
            type        : 'String',
            defaultValue: ''
        }]
    }
}

export default Neo.setupClass(ResourceModel);
