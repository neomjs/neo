import CanvasBase from '../../../src/canvas/Base.mjs';

/** @summary Estuary Lease for the Tidewatch Watchroom. */
class EstuaryLease extends CanvasBase {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.canvas.EstuaryLease'
    };
    /**
     * @summary Release the captured lease after the base clears this canvas graph.
     * @param {*} data Canvas graph selection passed to the base class.
     */
    clearGraph(data) {
        let release = this.release;
        super.clearGraph(data);
        release?.();
    }
}

export default Neo.setupClass(EstuaryLease);
