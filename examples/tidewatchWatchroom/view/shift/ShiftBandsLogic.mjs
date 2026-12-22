import WatchroomBase from '../../../../src/core/Base.mjs';
import Views         from '../Views.mjs';
import {start}       from './ShiftBands.mjs';
import {end}         from './ShiftBands.mjs';

/** @summary Shift Bands Logic for the Tidewatch Watchroom. */
class ShiftBandsLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.ShiftBandsLogic'
    };

    /**
     * @param {*} v
     */
    static track(v) {return (Math.min(100,(v-start)/(end-start)*100)+'%')}

    /**
     * @param {Object} options
     */
    static band({from, to, cls, attrs={}}) {
        return Views.e({tag: 'span',cls,content: '',attrs: {style:{left:ShiftBandsLogic.track(from),width:(to-from)/(end-start)*100+'%'},...attrs}});
    }
}
Neo.setupClass(ShiftBandsLogic);

export default ShiftBandsLogic;
