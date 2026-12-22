import WatchroomBase           from '../../../../src/core/Base.mjs';
import Scenario, {crews}       from '../../shift/Scenario.mjs';
import {stormPaths, stormSpan} from '../../shift/StormModel.mjs';

/** @summary Storm Room Logic for the Tidewatch Watchroom. */
class StormRoomLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.StormRoomLogic'
    };

    /**
     * @param {*} t
     */
    static percent(t) {return (Math.max(0,Math.min(100,(t-stormSpan.start)/(stormSpan.end-stormSpan.start)*100)))}

    /**
     * @param {String} id Stable item identifier.
     */
    static nameOf(id) {return (stormPaths.find(path=>path.id===id)?.label)}

    /**
     * @param {*} b
     */
    static bookingText(b) {return (b?Scenario.fmtTime(b.start)+'–'+Scenario.fmtTime(b.end)+' · '+crews.find(c=>c.id===b.crew)?.name:'Not booked')}
}
Neo.setupClass(StormRoomLogic);

export default StormRoomLogic;
