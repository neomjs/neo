import Model from '../../../src/data/Model.mjs';

/**
 * @summary Record schema for a single optical element on the `1000 × 620` mm Neon Optics bench.
 * @class Neo.examples.worker.neonOptics.Model
 * @extends Neo.data.Model
 */
class ElementModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Model'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Model',
        /**
         * @member {Object[]} fields
         * @protected
         */
        fields: [{
            name: 'id',
            type: 'String'
        }, {
            name: 'kind',
            type: 'String'
        }, {
            name: 'label',
            type: 'String'
        }, {
            name        : 'x',
            type        : 'Float',
            defaultValue: 500
        }, {
            name        : 'y',
            type        : 'Float',
            defaultValue: 310
        }, {
            name        : 'angle',
            type        : 'Float',
            defaultValue: 0
        }, {
            name        : 'size',
            type        : 'Float',
            defaultValue: 140
        }, {
            name        : 'n0',
            type        : 'Float',
            defaultValue: 1.52
        }, {
            name        : 'dispersion',
            type        : 'Float',
            defaultValue: 0.014
        }, {
            name        : 'curvature',
            type        : 'Float',
            defaultValue: 0
        }, {
            name        : 'strength',
            type        : 'Float',
            defaultValue: 1
        }, {
            name        : 'rays',
            type        : 'Integer',
            defaultValue: 0
        }, {
            name        : 'spread',
            type        : 'Float',
            defaultValue: 0
        }, {
            name        : 'apexAngle',
            type        : 'Float',
            defaultValue: 60
        }, {
            name        : 'mode',
            type        : 'String',
            defaultValue: 'white'
        }, {
            name        : 'wavelength',
            type        : 'Integer',
            defaultValue: 550
        }, {
            name        : 'active',
            type        : 'Boolean',
            defaultValue: true
        }, {
            name     : 'materialLabel',
            type     : 'String',
            depends  : ['kind', 'n0', 'dispersion', 'strength', 'curvature'],
            calculate: data => {
                if (data.kind === 'prism' || data.kind === 'lens') {
                    return `n=${Number(data.n0 || 1.52).toFixed(2)} · B=${Number(data.dispersion || 0).toFixed(3)}`
                }
                if (data.kind === 'well') {
                    return `GRIN Δn=${Number(data.strength || 0.95).toFixed(2)}`
                }
                if (data.kind === 'mirror') {
                    return Math.abs(data.curvature || 0) < 1e-4 ? 'Flat mirror' : `Arc k=${Number(data.curvature).toFixed(4)}`
                }
                if (data.kind === 'splitter') {
                    return `${Math.round((data.strength || 0.5) * 100)}% split`
                }
                return `${data.rays || 7} rays`
            }
        }]
    }
}

export default Neo.setupClass(ElementModel);
