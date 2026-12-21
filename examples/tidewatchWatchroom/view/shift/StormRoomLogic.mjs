import WatchroomBase           from '../../../../src/core/Base.mjs';
import {crews, fmtTime}        from '../../shift/Scenario.mjs';
import {stormPaths, stormSpan} from '../../shift/StormModel.mjs';

/** @summary Storm Room Logic for the Tidewatch Watchroom. */
class StormRoomLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.StormRoomLogic'
    };

    /**
     * @summary percent for this Watchroom module.
     * @param {*} t The t used by this operation.
     */
    static percent(t) {return (Math.max(0,Math.min(100,(t-stormSpan.start)/(stormSpan.end-stormSpan.start)*100)))}

    /**
     * @summary name Of for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static nameOf(id) {return (stormPaths.find(path=>path.id===id)?.label)}

    /**
     * @summary booking Text for this Watchroom module.
     * @param {*} b The b used by this operation.
     */
    static bookingText(b) {return (b?fmtTime(b.start)+'–'+fmtTime(b.end)+' · '+crews.find(c=>c.id===b.crew)?.name:'Not booked')}
}
Neo.setupClass(StormRoomLogic);

export default StormRoomLogic;
