import EventModel from '../../../src/timeline/model/Event.mjs';

/**
 * @summary Event model extending `Neo.timeline.model.Event` with construction `trade` classification.
 * @class Neo.examples.scheduler.nonWorkingTime.WorkPackageModel
 * @extends Neo.timeline.model.Event
 */
class WorkPackageModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.nonWorkingTime.WorkPackageModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.nonWorkingTime.WorkPackageModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'trade', type: 'String', defaultValue: 'civil'}
        ]
    }
}

export default Neo.setupClass(WorkPackageModel);
