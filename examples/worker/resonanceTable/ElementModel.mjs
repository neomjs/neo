import Model from '../../../src/data/Model.mjs';

/**
 * @summary Data record schema for Resonance Table apparatus & hydrophone telemetry rows.
 *
 * Bound by {@link Neo.examples.worker.resonanceTable.ElementStore} and displayed live inside
 * {@link Neo.examples.worker.resonanceTable.TelemetryGrid}.
 *
 * @class Neo.examples.worker.resonanceTable.ElementModel
 * @extends Neo.data.Model
 */
class ElementModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.ElementModel'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.ElementModel',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [{
            name        : 'angle',
            type        : 'Integer',
            defaultValue: 0
        }, {
            name        : 'channel',
            type        : 'String',
            defaultValue: ''
        }, {
            name: 'id',
            type: 'String'
        }, {
            name        : 'kind',
            type        : 'String',
            defaultValue: 'emitter'
        }, {
            name        : 'label',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'paramText',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'phase',
            type        : 'Float',
            defaultValue: 0
        }, {
            name        : 'phaseDeg',
            type        : 'Integer',
            defaultValue: 0
        }, {
            name        : 'phaseText',
            type        : 'String',
            defaultValue: '—'
        }, {
            name        : 'posText',
            type        : 'String',
            defaultValue: ''
        }, {
            name        : 'rms',
            type        : 'Float',
            defaultValue: 0
        }, {
            name        : 'rmsDb',
            type        : 'Float',
            defaultValue: -60
        }, {
            name        : 'x',
            type        : 'Integer',
            defaultValue: 0
        }, {
            name        : 'y',
            type        : 'Integer',
            defaultValue: 0
        }]
    }
}

export default Neo.setupClass(ElementModel);
