import Base from '../../../src/core/Base.mjs';

/**
 * @summary Curated optical bench circuits calibrated on the `1000 × 620` mm breadboard for immediate
 * chromatic dispersion, caustic cusps, and curved-manifold GRIN geodesic lensing.
 *
 * @class Neo.examples.worker.neonOptics.Presets
 * @extends Neo.core.Base
 */
class Presets extends Base {
    /**
     * Curated bench preset definitions.
     * @member {Object[]} presets
     * @static
     */
    static presets = Object.freeze([{
        id      : 'chromatic-prism',
        name    : 'Chromatic Prism',
        subtitle: 'Dual dispersive prisms and a curved return mirror splitting white light into overlapping rainbow caustics',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'White Collimator',
            x : 72, y: 402, angle: -29, size: 30, rays: 7, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'prism-1', kind: 'prism', label: 'Flint Dispersion Prism',
            x : 310, y: 294, angle: -6, size: 174, apexAngle: 60,
            n0: 1.66, dispersion: 0.044, curvature: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'mirror-1', kind: 'mirror', label: 'Concave Collector Mirror',
            x : 842, y: 422, angle: 206, size: 320, curvature: 0.0024,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'prism-2', kind: 'prism', label: 'Crown Analyzer Prism',
            x : 530, y: 176, angle: 204, size: 138, apexAngle: 56,
            n0: 1.58, dispersion: 0.036, curvature: 0, strength: 1, rays: 0, spread: 0, active: true
        }]
    }, {
        id      : 'geodesic-well',
        name    : 'Geodesic Well',
        subtitle: 'Light following curved null-like geodesics through a graded-index manifold into a dispersive caustic cusp',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'Polychromatic Sheet',
            x : 72, y: 310, angle: 0, size: 280, rays: 15, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'well-1', kind: 'well', label: 'Primary Geodesic Well',
            x : 420, y: 310, angle: 0, size: 175, strength: 1.15, dispersion: 0.024,
            n0: 2.15, curvature: 0, rays: 0, spread: 0, active: true
        }, {
            id: 'well-2', kind: 'well', label: 'Secondary Curvature Well',
            x : 715, y: 215, angle: 0, size: 120, strength: 0.78, dispersion: 0.018,
            n0: 1.78, curvature: 0, rays: 0, spread: 0, active: true
        }, {
            id: 'mirror-1', kind: 'mirror', label: 'Lower Grazing Mirror',
            x : 720, y: 495, angle: -112, size: 220, curvature: 0.0022,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }]
    }, {
        id      : 'whispering-gallery',
        name    : 'Caustic Cardioid',
        subtitle: 'A wide white sheet reflecting inside a deep circular mirror to paint the classic luminous nephroid caustic',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'Broad Parallel Sheet',
            x : 78, y: 310, angle: 0, size: 350, rays: 19, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'mirror-1', kind: 'mirror', label: 'Deep Hemispheric Mirror',
            x : 840, y: 310, angle: 180, size: 460, curvature: 0.0041,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'prism-1', kind: 'prism', label: 'Caustic Dispersion Core',
            x : 525, y: 310, angle: 30, size: 108, apexAngle: 60,
            n0: 1.68, dispersion: 0.036, curvature: 0, strength: 1, rays: 0, spread: 0, active: true
        }]
    }, {
        id      : 'diamond-doublet',
        name    : 'Diamond Doublet',
        subtitle: 'High-index Diamond dispersion (`n = 2.42`) paired with a Sapphire biconvex lens and internal reflections',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'Narrow White Beam',
            x : 78, y: 392, angle: -24, size: 28, rays: 7, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'prism-1', kind: 'prism', label: 'Diamond Crown Prism',
            x : 312, y: 294, angle: 4, size: 164, apexAngle: 44,
            n0: 2.42, dispersion: 0.060, curvature: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'lens-1', kind: 'lens', label: 'Sapphire Biconvex Lens',
            x : 575, y: 382, angle: 16, size: 240, curvature: 0.0052,
            n0: 1.77, dispersion: 0.026, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'mirror-1', kind: 'mirror', label: 'Fold Mirror',
            x : 882, y: 405, angle: 160, size: 260, curvature: 0.0018,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }]
    }, {
        id      : 'interferometer',
        name    : 'Laser Cavity',
        subtitle: 'Dual-path 50/50 beam splitter cavity feeding a central dispersive prism and twin angled fold mirrors',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'White Source',
            x : 78, y: 310, angle: 0, size: 28, rays: 7, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'split-1', kind: 'splitter', label: '50/50 Beam Splitter',
            x : 310, y: 310, angle: 45, size: 155, strength: 0.5,
            n0: 1.0, dispersion: 0, curvature: 0, rays: 0, spread: 0, active: true
        }, {
            id: 'mirror-top', kind: 'mirror', label: 'Upper Cavity Mirror',
            x : 310, y: 112, angle: 45, size: 165, curvature: 0,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'mirror-bot', kind: 'mirror', label: 'Right Return Mirror',
            x : 805, y: 318, angle: 162, size: 240, curvature: 0.0022,
            n0: 1.0, dispersion: 0, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'prism-1', kind: 'prism', label: 'Upper Arm Prism',
            x : 545, y: 156, angle: 204, size: 150, apexAngle: 60,
            n0: 1.66, dispersion: 0.044, curvature: 0, strength: 1, rays: 0, spread: 0, active: true
        }]
    }, {
        id      : 'parabolic-focus',
        name    : 'Chromatic Lens',
        subtitle: 'Thick biconvex lens focusing a parallel white bundle through chromatic aberration into a dispersive exit',
        elements: [{
            id: 'beam-1', kind: 'emitter', label: 'Collimated Array',
            x : 76, y: 310, angle: 0, size: 220, rays: 15, spread: 0, mode: 'white', wavelength: 550,
            n0: 1.0, dispersion: 0, curvature: 0, strength: 1, active: true
        }, {
            id: 'lens-1', kind: 'lens', label: 'Flint Thick Lens',
            x : 325, y: 310, angle: 0, size: 250, curvature: 0.0062,
            n0: 1.72, dispersion: 0.044, strength: 1, rays: 0, spread: 0, active: true
        }, {
            id: 'well-1', kind: 'well', label: 'Focal GRIN Corrector',
            x : 690, y: 310, angle: 0, size: 130, strength: 0.65, dispersion: 0.020,
            n0: 1.65, curvature: 0, rays: 0, spread: 0, active: true
        }]
    }])

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Presets'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Presets'
    }

    /**
     * @summary Creates a sensible default optical element when a visitor adds one from the toolbar.
     * @param {'prism'|'lens'|'mirror'|'well'|'splitter'|'emitter'} kind Element category
     * @param {Number}                                              [seq=1] Monotonic sequence number for unique id and slight offset
     * @returns {Object}
     */
    static createElementTemplate(kind, seq=1) {
        let dx        = ((seq % 5) - 2) * 32,
            dy        = (((seq * 3) % 5) - 2) * 24,
            x         = Math.round(500 + dx),
            y         = Math.round(310 + dy),
            templates = {
                prism   : {kind: 'prism',    label: `Prism ${seq}`,    size: 140, apexAngle: 60, angle: 12,  n0: 1.66, dispersion: 0.034, curvature: 0,      strength: 1,    rays: 0, spread: 0},
                lens    : {kind: 'lens',     label: `Lens ${seq}`,     size: 200, apexAngle: 60, angle: 0,   n0: 1.62, dispersion: 0.026, curvature: 0.0052, strength: 1,    rays: 0, spread: 0},
                mirror  : {kind: 'mirror',   label: `Mirror ${seq}`,   size: 210, apexAngle: 60, angle: 155, n0: 1.00, dispersion: 0,     curvature: 0.0024, strength: 1,    rays: 0, spread: 0},
                well    : {kind: 'well',     label: `Geodesic ${seq}`, size: 135, apexAngle: 60, angle: 0,   n0: 1.95, dispersion: 0.022, curvature: 0,      strength: 0.95, rays: 0, spread: 0},
                splitter: {kind: 'splitter', label: `Splitter ${seq}`, size: 150, apexAngle: 60, angle: 45,  n0: 1.00, dispersion: 0,     curvature: 0,      strength: 0.50, rays: 0, spread: 0},
                emitter : {kind: 'emitter',  label: `Beam ${seq}`,     size: 36,  apexAngle: 60, angle: 0,   n0: 1.00, dispersion: 0,     curvature: 0,      strength: 1,    rays: 7, spread: 0, mode: 'white', wavelength: 550}
            },
            base      = templates[kind] || templates.prism;

        return {
            id    : `${base.kind}-${seq}`,
            x,
            y,
            active: true,
            ...base
        }
    }

    /**
     * @summary Returns a deep-cloned preset by id, falling back to the default `chromatic-prism` preset.
     * @param {String} [presetId='chromatic-prism'] Target preset identifier
     * @returns {{id: String, name: String, subtitle: String, elements: Object[]}}
     */
    static getPreset(presetId='chromatic-prism') {
        let found = this.presets.find(p => p.id === presetId) || this.presets[0];

        return {
            id      : found.id,
            name    : found.name,
            subtitle: found.subtitle,
            elements: found.elements.map(el => ({...el}))
        }
    }
}

export default Neo.setupClass(Presets);
