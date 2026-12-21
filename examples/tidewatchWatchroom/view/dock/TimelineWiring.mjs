import WatchroomBase from '../../../../src/core/Base.mjs';
import ShiftLedger   from '../../shift/ShiftLedger.mjs';
import {utc}         from './Projection.mjs';

/** @summary Owns the operations for TimelineWiring. */
class TimelineWiring extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.TimelineWiring'
    };

    /**
     * @summary axis for this Watchroom module.
     */
    static axis() {return ({start:utc(455),end:utc(625),timeZone:'UTC',tickUnit:'minute',tickStep:30,pxPerMinute:4,snapMinutes:5})}

    /**
     * @summary mount Timeline for this Watchroom module.
     * @param {*} pane The pane used by this operation.
     */
    static mountTimeline(pane) {
        pane.addDomListeners([
            {delegate:'.neo-timeline-bar',click:data=>pane.selectVisitFromBar(data)},
            {delegate:'.neo-timeline-bar',keydown:data=>{
                if(data.key==='Enter'||data.key===' ')pane.selectVisitFromBar(data)
            }}
        ]);
        pane.observeConfig(ShiftLedger,'snapshot',state=>pane.syncLedger(state));
        pane.syncLedger(ShiftLedger.snapshot);
        pane.afterSetVisitId(pane.visitId);
    }

    /**
     * @summary hit for this Watchroom module.
     * @param {*} pane The pane used by this operation.
     * @param {*} data The data used by this operation.
     */
    static hit(pane, data) {
        let {barNode} = pane.extractBarTarget(data.path||data.targetPath||[]);
        let id        = barNode?.data?.eventId??data.target?.data?.eventId;
        if(id) pane.fire('visitPick',{id});
    }
}
Neo.setupClass(TimelineWiring);

export const {axis, mountTimeline, hit} = TimelineWiring;
