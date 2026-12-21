import WatchroomBase from '../../../../src/core/Base.mjs';
import {fmtTime}     from '../../shift/Scenario.mjs';

/** @summary Signals Desk Logic for the Tidewatch Watchroom. */
class SignalsDeskLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.SignalsDeskLogic'
    };

    /**
     * @summary tick for this Watchroom module.
     * @param {*} minute The minute used by this operation.
     */
    static tick(minute) {return (fmtTime(Math.floor(minute))+(Number.isInteger(minute)?'':':30'))}
}
Neo.setupClass(SignalsDeskLogic);

export default SignalsDeskLogic;
