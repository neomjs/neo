import WatchroomBase from '../../../../src/core/Base.mjs';
import {crews}       from '../../shift/Scenario.mjs';

/** @summary Relay Scheduler Logic for the Tidewatch Watchroom. */
class RelaySchedulerLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.RelaySchedulerLogic'
    };

    /**
     * @summary crew Name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static crewName(id) {return (crews.find(person=>person.id===id)?.name)}

    /**
     * @summary read Time for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static readTime(value) {return (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):null)}

    /**
     * @summary decision for this Watchroom module.
     * @param {*} draft The draft used by this operation.
     */
    static decision(draft) {return ({type:'rebook-manual',id:draft.id,crew:draft.crew,start:draft.start,expectedRevision:draft.revision})}
}
Neo.setupClass(RelaySchedulerLogic);

export default RelaySchedulerLogic;
