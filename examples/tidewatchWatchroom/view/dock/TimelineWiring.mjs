import WatchroomBase from '../../../../src/core/Base.mjs';
import ShiftLedger   from '../../shift/ShiftLedger.mjs';
import Projection    from './Projection.mjs';

/** @summary Owns the operations for TimelineWiring. */
class TimelineWiring extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.TimelineWiring'
    };

    /**
     * @param {Number} pxPerMinute Timeline scale in CSS pixels per simulated minute.
     */
    static axis(pxPerMinute = 4) {return ({start:Projection.utc(455),end:Projection.utc(625),timeZone:'UTC',tickUnit:'minute',tickStep:30,pxPerMinute,snapMinutes:5})}

    /**
     * @summary Makes the native timeline reflect only committed bookings from the shared ledger.
     * @param {Neo.component.Base} pane Native timeline pane.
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
     * @param {Neo.component.Base} pane Native timeline pane.
     * @param {*} data
     */
    static hit(pane, data) {
        let {barNode} = pane.extractBarTarget(data.path||data.targetPath||[]);
        let id        = barNode?.data?.eventId??data.target?.data?.eventId;
        if(id) pane.fire('visitPick',{id});
    }
}
export default Neo.setupClass(TimelineWiring);
