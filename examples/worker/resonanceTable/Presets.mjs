import Base from '../../../src/core/Base.mjs';

const
    DEG_TO_RAD  = Math.PI / 180,
    TANK_HEIGHT = 620,
    TANK_WIDTH  = 1000;

/**
 * @summary Canonical tank geometry, 5 curated wave-physics presets, and hit-testing helpers for Resonance Table.
 *
 * All coordinates live in a canonical `1000 × 620` millimeter wave-tank frame shared across the App Worker
 * UI and `Neo.worker.Canvas` PDE solver so presets, drag gestures, and future multi-window slices stay exact.
 *
 * @class Neo.examples.worker.resonanceTable.Presets
 * @extends Neo.core.Base
 * @singleton
 */
class Presets extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.Presets'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.Presets',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Canonical wave-tank height in millimeters.
     * @member {Number} TANK_HEIGHT=620
     */
    TANK_HEIGHT = TANK_HEIGHT
    /**
     * Canonical wave-tank width in millimeters.
     * @member {Number} TANK_WIDTH=1000
     */
    TANK_WIDTH = TANK_WIDTH

    /**
     * @summary Builds a deep-cloned scene payload for the requested preset id.
     * @param {String} presetId
     * @returns {{damping: Number, elements: Object[], id: String, selectedId: String, summary: String, vizMode: String}}
     */
    buildPreset(presetId) {
        let entry = this.getList().find(item => item.id === presetId) || this.getList()[0];

        if (entry.id === 'parabolic-focus') {
            return {
                damping : 0.0022,
                elements: [{
                    amplitude: 1.25,
                    angle    : 0,
                    frequency: 0.36,
                    id       : 'emitter-1',
                    kind     : 'emitter',
                    label    : 'Source A',
                    phase    : 0,
                    radius   : 18,
                    x        : 740,
                    y        : 310
                }, {
                    angle    : 0,
                    aperture : 360,
                    depth    : 96,
                    id       : 'mirror-1',
                    kind     : 'mirror',
                    label    : 'Parabolic Dish',
                    thickness: 14,
                    x        : 240,
                    y        : 310
                }, {
                    angle  : 0,
                    channel: 'A',
                    id     : 'probe-a',
                    kind   : 'probe',
                    label  : 'Probe A',
                    radius : 14,
                    x      : 345,
                    y      : 310
                }, {
                    angle  : 0,
                    channel: 'B',
                    id     : 'probe-b',
                    kind   : 'probe',
                    label  : 'Probe B',
                    radius : 14,
                    x      : 560,
                    y      : 170
                }],
                id        : entry.id,
                selectedId: 'mirror-1',
                summary   : entry.summary,
                vizMode   : 'wave'
            }
        }

        if (entry.id === 'phased-array') {
            let elements = [],
                ys       = [220, 280, 340, 400];

            for (let i = 0; i < ys.length; i++) {
                elements.push({
                    amplitude: 0.95,
                    angle    : 0,
                    frequency: 0.36,
                    id       : `emitter-${i + 1}`,
                    kind     : 'emitter',
                    label    : `Array #${i + 1}`,
                    phase    : i * 0.92,
                    radius   : 14,
                    x        : 155,
                    y        : ys[i]
                })
            }

            elements.push({
                angle  : 0,
                channel: 'A',
                id     : 'probe-a',
                kind   : 'probe',
                label  : 'Probe A',
                radius : 14,
                x      : 680,
                y      : 405
            }, {
                angle  : 0,
                channel: 'B',
                id     : 'probe-b',
                kind   : 'probe',
                label  : 'Probe B',
                radius : 14,
                x      : 680,
                y      : 175
            });

            return {
                damping   : 0.0028,
                elements,
                id        : entry.id,
                selectedId: 'emitter-1',
                summary   : entry.summary,
                vizMode   : 'energy'
            }
        }

        if (entry.id === 'whispering-gallery') {
            return {
                damping : 0.0022,
                elements: [{
                    amplitude: 1.15,
                    angle    : 0,
                    frequency: 0.36,
                    id       : 'emitter-1',
                    kind     : 'emitter',
                    label    : 'Focus Emitter',
                    phase    : 0,
                    radius   : 16,
                    x        : 272,
                    y        : 310
                }, {
                    angle    : 0,
                    id       : 'dome-1',
                    kind     : 'dome',
                    label    : 'Elliptical Gallery',
                    rx       : 335,
                    ry       : 245,
                    thickness: 14,
                    x        : 500,
                    y        : 310
                }, {
                    angle  : 0,
                    channel: 'A',
                    id     : 'probe-a',
                    kind   : 'probe',
                    label  : 'Probe A',
                    radius : 14,
                    x      : 728,
                    y      : 310
                }, {
                    angle  : 0,
                    channel: 'B',
                    id     : 'probe-b',
                    kind   : 'probe',
                    label  : 'Probe B',
                    radius : 14,
                    x      : 500,
                    y      : 205
                }],
                id        : entry.id,
                selectedId: 'emitter-1',
                summary   : entry.summary,
                vizMode   : 'wave'
            }
        }

        if (entry.id === 'refractive-lens') {
            return {
                damping : 0.0022,
                elements: [{
                    amplitude: 1.20,
                    angle    : 0,
                    frequency: 0.36,
                    id       : 'emitter-1',
                    kind     : 'emitter',
                    label    : 'Wave Source',
                    phase    : 0,
                    radius   : 17,
                    x        : 135,
                    y        : 310
                }, {
                    angle          : 0,
                    height         : 340,
                    id             : 'lens-1',
                    kind           : 'lens',
                    label          : 'Biconvex Lens',
                    refractiveIndex: 1.75,
                    width          : 118,
                    x              : 430,
                    y              : 310
                }, {
                    angle  : 0,
                    channel: 'A',
                    id     : 'probe-a',
                    kind   : 'probe',
                    label  : 'Probe A',
                    radius : 14,
                    x      : 735,
                    y      : 310
                }, {
                    angle  : 0,
                    channel: 'B',
                    id     : 'probe-b',
                    kind   : 'probe',
                    label  : 'Probe B',
                    radius : 14,
                    x      : 735,
                    y      : 175
                }],
                id        : entry.id,
                selectedId: 'lens-1',
                summary   : entry.summary,
                vizMode   : 'wave'
            }
        }

        // Default: Double-Slit Interference
        return {
            damping : 0.0022,
            elements: [{
                amplitude: 1.25,
                angle    : 0,
                frequency: 0.38,
                id       : 'emitter-1',
                kind     : 'emitter',
                label    : 'Coherent Source',
                phase    : 0,
                radius   : 18,
                x        : 150,
                y        : 310
            }, {
                angle    : 0,
                id       : 'baffle-1',
                kind     : 'baffle',
                label    : 'Double-Slit Baffle',
                length   : 500,
                slitCount: 2,
                slitGap  : 120,
                slitWidth: 44,
                thickness: 16,
                x        : 390,
                y        : 310
            }, {
                angle  : 0,
                channel: 'A',
                id     : 'probe-a',
                kind   : 'probe',
                label  : 'Probe A',
                radius : 14,
                x      : 650,
                y      : 310
            }, {
                angle  : 0,
                channel: 'B',
                id     : 'probe-b',
                kind   : 'probe',
                label  : 'Probe B',
                radius : 14,
                x      : 650,
                y      : 259
            }],
            id        : 'double-slit',
            selectedId: 'baffle-1',
            summary   : entry.summary,
            vizMode   : 'wave'
        }
    }

    /**
     * @summary Returns metadata for the 5 curated wave-physics experiments.
     * @returns {Object[]}
     */
    getList() {
        return [{
            id     : 'double-slit',
            label  : 'Double-Slit',
            summary: 'Coherent waves diffract through twin apertures into crisp constructive and destructive fringes.'
        }, {
            id     : 'parabolic-focus',
            label  : 'Parabolic Focus',
            summary: 'A curved acoustic reflector collimates ripples into a sharp glowing caustic focal point.'
        }, {
            id     : 'phased-array',
            label  : 'Phased Array',
            summary: 'Four phase-shifted transducers steer a directional interference beam without moving parts.'
        }, {
            id     : 'whispering-gallery',
            label  : 'Whispering Dome',
            summary: 'An elliptical cavity concentrates waves emitted at one focus cleanly onto the opposite focus.'
        }, {
            id     : 'refractive-lens',
            label  : 'Wave Lens',
            summary: 'A slow-index biconvex glass lens (n = 1.75) bends incoming wavefronts into a tight focus.'
        }]
    }

    /**
     * @summary Computes the tank-space coordinates of an element's rotation handle (when rotatable).
     * @param {Object} el Tank element descriptor
     * @returns {{x: Number, y: Number}|null}
     */
    getRotateHandle(el) {
        if (!el || el.kind === 'emitter' || el.kind === 'probe') {
            return null
        }

        let rad  = (el.angle || 0) * DEG_TO_RAD,
            dist = el.kind === 'dome' ? (el.rx || 240) * 0.52 : 95;

        return {
            x: el.x + Math.cos(rad) * dist,
            y: el.y + Math.sin(rad) * dist
        }
    }

    /**
     * @summary Hit-tests a canonical tank coordinate `{x, y}` against elements and the selected rotation handle.
     * @param {Object} data
     * @param {Object[]} data.elements
     * @param {String|null} data.selectedId
     * @param {Number} data.x
     * @param {Number} data.y
     * @returns {{id: String, part: 'body'|'rotate'}|null}
     */
    hitTest({elements, selectedId, x, y}) {
        let selected = elements.find(item => item.id === selectedId);

        if (selected) {
            let handle = this.getRotateHandle(selected);

            if (handle && Math.hypot(x - handle.x, y - handle.y) <= 22) {
                return {id: selected.id, part: 'rotate'}
            }
        }

        for (let i = elements.length - 1; i >= 0; i--) {
            let el  = elements[i],
                dx  = x - el.x,
                dy  = y - el.y,
                rad = -(el.angle || 0) * DEG_TO_RAD,
                cos = Math.cos(rad),
                sin = Math.sin(rad),
                lx  = dx * cos - dy * sin,
                ly  = dx * sin + dy * cos;

            if (el.kind === 'emitter' || el.kind === 'probe') {
                if (Math.hypot(dx, dy) <= (el.radius || 16) + 18) {
                    return {id: el.id, part: 'body'}
                }
            } else if (el.kind === 'baffle') {
                if (Math.abs(lx) <= (el.thickness || 16) * 0.5 + 18 && Math.abs(ly) <= (el.length || 440) * 0.5 + 10) {
                    return {id: el.id, part: 'body'}
                }
            } else if (el.kind === 'lens') {
                let rx = (el.width || 110) * 0.5 + 10,
                    ry = (el.height || 320) * 0.5 + 10;

                if ((lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1.0) {
                    return {id: el.id, part: 'body'}
                }
            } else if (el.kind === 'mirror') {
                let halfH  = (el.aperture || 340) * 0.5,
                    depth  = el.depth || 90,
                    normY  = ly / Math.max(halfH, 1),
                    curveX = depth * (normY * normY) - depth * 0.5;

                if (Math.abs(ly) <= halfH + 14 && Math.abs(lx - curveX) <= 26) {
                    return {id: el.id, part: 'body'}
                }
            } else if (el.kind === 'dome') {
                let rx   = el.rx || 320,
                    ry   = el.ry || 240,
                    norm = Math.hypot(lx / rx, ly / ry);

                if (Math.abs(norm - 1.0) <= 0.12) {
                    return {id: el.id, part: 'body'}
                }
            }
        }

        return null
    }
}

export default Neo.setupClass(Presets);
