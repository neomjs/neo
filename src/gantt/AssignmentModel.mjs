import Model from '../data/Model.mjs';

/**
 * @summary Task-to-resource assignment record schema (`Neo.gantt.AssignmentModel`) for `Neo.gantt.Container`.
 * @description Connects a task (`taskId`) to a resource (`resourceId`) with an allocation percentage (`units`,
 * defaulting to `100`).
 * @class Neo.gantt.AssignmentModel
 * @extends Neo.data.Model
 * @see Neo.gantt.AssignmentStore
 * @see Neo.gantt.ResourceModel
 */
class AssignmentModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.gantt.AssignmentModel'
         * @protected
         */
        className: 'Neo.gantt.AssignmentModel',
        /**
         * @member {String} ntype='gantt-assignment-model'
         * @protected
         */
        ntype: 'gantt-assignment-model',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [{
            name: 'id'
        }, {
            name        : 'taskId',
            defaultValue: null,
            nullable    : true
        }, {
            name        : 'resourceId',
            defaultValue: null,
            nullable    : true
        }, {
            name        : 'units',
            type        : 'Number',
            defaultValue: 100
        }]
    }
}

export default Neo.setupClass(AssignmentModel);
