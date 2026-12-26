import EventModel from '../../../src/timeline/model/Event.mjs';

/**
 * @summary A shift stored in UTC, extending `Neo.timeline.model.Event` with the zone of the agent who works it.
 * @class Neo.examples.scheduler.timeZones.ShiftModel
 * @extends Neo.timeline.model.Event
 */
class ShiftModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.timeZones.ShiftModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.timeZones.ShiftModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'zone', type: 'String'}
        ]
    }
}

export default Neo.setupClass(ShiftModel);
