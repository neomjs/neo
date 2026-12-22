import EventModel from '../../../src/timeline/model/Event.mjs';

/**
 * @summary A booked job, extending `Neo.timeline.model.Event` with the skill that colours its bar.
 * @class Neo.examples.scheduler.resourceColumns.JobModel
 * @extends Neo.timeline.model.Event
 */
class JobModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.resourceColumns.JobModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.resourceColumns.JobModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'skill', type: 'String'}
        ]
    }
}

export default Neo.setupClass(JobModel);
