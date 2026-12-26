import WatchroomBase from '../../../../src/core/Base.mjs';
import {crews}       from '../../shift/Scenario.mjs';

/** @summary Relay Scheduler Logic for the Tidewatch Watchroom. */
class RelaySchedulerLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.RelaySchedulerLogic'
    };

    /**
     * @param {String} id Stable item identifier.
     */
    static crewName(id) {return (crews.find(person=>person.id===id)?.name)}

    /**
     * @param {*} value
     */
    static readTime(value) {return (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):null)}

    /**
     * @param {Object} draft Proposed change pinned to a watch and revision.
     */
    static decision(draft) {return ({type:'rebook-manual',id:draft.id,crew:draft.crew,start:draft.start,expectedRevision:draft.revision})}
}
Neo.setupClass(RelaySchedulerLogic);

export default RelaySchedulerLogic;
