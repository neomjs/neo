import WatchroomBase              from '../../../../src/core/Base.mjs';
import {crews, fmtTime}           from '../../shift/Scenario.mjs';
import {forecastSpan, tideHeight} from '../../shift/TideModel.mjs';

/** @summary Breakwater Room Logic for the Tidewatch Watchroom. */
class BreakwaterRoomLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.BreakwaterRoomLogic'
    };

    /**
     * @summary crew for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static crew(id) {return (crews.find(person=>person.id===id)?.name??id)}

    /**
     * @summary booking Text for this Watchroom module.
     * @param {*} b The b used by this operation.
     */
    static bookingText(b) {return (b?fmtTime(b.start)+'–'+fmtTime(b.end)+' · '+BreakwaterRoomLogic.crew(b.crew):'Next watch')}

    /**
     * @summary pos for this Watchroom module.
     * @param {*} t The t used by this operation.
     */
    static pos(t) {return (Math.max(0,Math.min(100,(t-forecastSpan.start)/(forecastSpan.end-forecastSpan.start)*100)))}

    /**
     * @summary fallback for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.crest The crest used by this operation.
     * @param {*} options.baseline The baseline used by this operation.
     * @param {*} options.closure The closure used by this operation.
     */
    static fallback({crest, baseline, closure}) {
        let x        = t=>(t-forecastSpan.start)/(forecastSpan.end-forecastSpan.start)*600,
              y      = h=>125-h*46,
              coords = t=>Array.from({length:146},(_,i)=>
                  x(forecastSpan.start+i).toFixed(1)+','+y(tideHeight(forecastSpan.start+i,t)).toFixed(1)).join(' ');
        return 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 145" preserveAspectRatio="none"><path fill="#0b222a" d="M0 0H600V145H0z"/><line stroke="#ffb270" stroke-dasharray="4 5" x1="0" x2="600" y1="'+y(1.75)+'" y2="'+y(1.75)+'"/><polyline fill="none" stroke="#bfd0d3" stroke-dasharray="6 5" points="'+coords(baseline)+'"/><polyline fill="none" stroke="#68eed3" stroke-width="2" points="'+coords(crest)+'"/><circle fill="#ffb270" r="3" cx="'+x(closure)+'" cy="'+y(1.75)+'"/></svg>');
    }
}
Neo.setupClass(BreakwaterRoomLogic);

export default BreakwaterRoomLogic;
