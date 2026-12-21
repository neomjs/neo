import WatchroomBase from '../../../../src/core/Base.mjs';
import {e}           from '../Views.mjs';
import {start}       from './ShiftBands.mjs';
import {end}         from './ShiftBands.mjs';

/** @summary Shift Bands Logic for the Tidewatch Watchroom. */
class ShiftBandsLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.ShiftBandsLogic'
    };

    /**
     * @summary track for this Watchroom module.
     * @param {*} v The v used by this operation.
     */
    static track(v) {return (Math.min(100,(v-start)/(end-start)*100)+'%')}

    /**
     * @summary band for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.from The from used by this operation.
     * @param {*} options.to The to used by this operation.
     * @param {*} options.cls The cls used by this operation.
     * @param {*} options.attrs The attrs used by this operation.
     */
    static band({from, to, cls, attrs={}}) {
        return e({tag: 'span',cls,content: '',attrs: {style:{left:ShiftBandsLogic.track(from),width:(to-from)/(end-start)*100+'%'},...attrs}});
    }
}
Neo.setupClass(ShiftBandsLogic);

export default ShiftBandsLogic;
