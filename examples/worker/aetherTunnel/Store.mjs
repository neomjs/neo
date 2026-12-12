import Store          from '../../../src/data/Store.mjs';
import TelemetryModel from './Model.mjs';

/**
 * @summary Store holding recorded aerodynamic telemetry snapshots for Aether Tunnel.
 *
 * @class Neo.examples.worker.aetherTunnel.Store
 * @extends Neo.data.Store
 */
class TelemetryStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.Store'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.Store',
        /**
         * @member {Neo.data.Model} model=TelemetryModel
         * @reactive
         */
        model: TelemetryModel
    }

    /**
     * @member {Number} nextRunId=1
     * @protected
     */
    nextRunId = 1

    /**
     * @summary Appends a new recorded telemetry snapshot with an auto-incremented run id.
     * @param {Object} snapshot Telemetry and configuration payload
     * @returns {Neo.data.Record}
     */
    recordSnapshot(snapshot) {
        let me = this,
            id = me.nextRunId++;

        me.add({
            ...snapshot,
            id
        });

        return me.get(id)
    }
}

export default Neo.setupClass(TelemetryStore);
