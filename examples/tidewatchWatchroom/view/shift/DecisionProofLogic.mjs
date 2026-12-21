import WatchroomBase from '../../../../src/core/Base.mjs';
import {fmtTime}     from '../../shift/Scenario.mjs';

/** @summary Decision Proof Logic for the Tidewatch Watchroom. */
class DecisionProofLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.DecisionProofLogic'
    };

    /**
     * @summary time for this Watchroom module.
     * @param {*} visit The visit used by this operation.
     */
    static time(visit) {return (visit?fmtTime(visit.start)+'–'+fmtTime(visit.end)+' · '+visit.crew:'Carry to next watch')}
}
Neo.setupClass(DecisionProofLogic);

export default DecisionProofLogic;
