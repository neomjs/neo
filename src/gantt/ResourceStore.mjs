import ResourceModel from './ResourceModel.mjs';
import Store         from '../data/Store.mjs';

/**
 * @summary Store of assignable resources (`Neo.gantt.ResourceStore`) for `Neo.gantt.Container`.
 * @description Holds {@link Neo.gantt.ResourceModel} records (`id`, `name`) for task assignment lookups,
 * the assigned-resources column, and the task editor's resource picker.
 * @class Neo.gantt.ResourceStore
 * @extends Neo.data.Store
 * @see Neo.gantt.ResourceModel
 * @see Neo.gantt.AssignmentStore
 */
class ResourceStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.gantt.ResourceStore'
         * @protected
         */
        className: 'Neo.gantt.ResourceStore',
        /**
         * @member {String} ntype='gantt-resource-store'
         * @protected
         */
        ntype: 'gantt-resource-store',
        /**
         * @member {Neo.data.Model} model=ResourceModel
         * @reactive
         */
        model: ResourceModel
    }
}

export default Neo.setupClass(ResourceStore);
