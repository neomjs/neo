import Model from '../../../src/data/Model.mjs';

/**
 * @summary Telemetry snapshot record for recorded Aether Tunnel runs.
 *
 * Captures aerodynamic coefficients, flow regime, and configuration metadata so recorded runs
 * can be compared and sorted inside `Neo.grid.Container`.
 *
 * @class Neo.examples.worker.aetherTunnel.Model
 * @extends Neo.data.Model
 */
class TelemetryModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.Model'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.Model',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [{
            name: 'angle',
            type: 'Number'
        }, {
            name: 'cd',
            type: 'Float'
        }, {
            name: 'cl',
            type: 'Float'
        }, {
            name: 'id',
            type: 'Integer'
        }, {
            name: 'label',
            type: 'String'
        }, {
            name: 'ldRatio',
            type: 'Float'
        }, {
            name: 'mode',
            type: 'String'
        }, {
            name: 'obstacle',
            type: 'String'
        }, {
            name: 'profile',
            type: 'String'
        }, {
            name: 'reynolds',
            type: 'Integer'
        }, {
            name: 'stall',
            type: 'Boolean'
        }, {
            name: 'strouhal',
            type: 'Float'
        }, {
            name: 'viscosity',
            type: 'Float'
        }, {
            name: 'vorticity',
            type: 'Number'
        }, {
            name: 'wind',
            type: 'Float'
        }]
    }
}

export default Neo.setupClass(TelemetryModel);
