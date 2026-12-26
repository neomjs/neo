import EventModel from '../../../src/timeline/model/Event.mjs';

/**
 * @summary A session, extending `Neo.timeline.model.Event` with its kind: talk, keynote, workshop and so on.
 * @class Neo.examples.scheduler.zoom.SessionModel
 * @extends Neo.timeline.model.Event
 */
class SessionModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.zoom.SessionModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.zoom.SessionModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'kind', type: 'String'}
        ]
    }
}

export default Neo.setupClass(SessionModel);
