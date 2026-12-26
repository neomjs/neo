import EventModel from '../../../src/timeline/model/Event.mjs';

/**
 * @summary Event model extending `Neo.timeline.model.Event` with delivery stop category (`kind`).
 * @class Neo.examples.scheduler.dragAndResize.StopModel
 * @extends Neo.timeline.model.Event
 */
class StopModel extends EventModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.scheduler.dragAndResize.StopModel'
         * @protected
         */
        className: 'Neo.examples.scheduler.dragAndResize.StopModel',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'kind', type: 'String', defaultValue: 'parcel'}
        ]
    }
}

export default Neo.setupClass(StopModel);
