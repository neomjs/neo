import CanvasBase from '../../../src/canvas/Base.mjs';

/** @summary Estuary Lease for the Tidewatch Watchroom. */
class EstuaryLease extends CanvasBase {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.canvas.EstuaryLease'
    };
    /**
     * @summary Clear graph for this estuary lease.
     * @param {*} data The data used by this operation.
     */
    clearGraph(data) {
        let release = this.release;
        super.clearGraph(data);
        release?.();
    }
}

export default Neo.setupClass(EstuaryLease);
