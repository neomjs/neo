/**
 * @module Neo.examples.worker.gravityDesk.presets
 * @summary Initial conditions in Gravity Desk world units. Each scene starts from new body
 * records, so experiments cannot change the next reset.
 */

/** @summary Limits and units shared by the inspector, solver and snapshot reader. */
export const BODY_LIMIT = 32,
             GRAVITY    = 1000,
             MAX_MASS   = 100000;

/**
 * @summary Simó's initial conditions from Figure 1 of Chenciner and Montgomery,
 * https://perso.imcce.fr/alain-chenciner/huit.pdf. One length unit spans 320 world units,
 * one time unit spans two seconds. Kepler scaling gives m = L³ / (G T²).
 */
const length = 320,
      time   = 2,
      mass   = length ** 3 / (GRAVITY * time ** 2),
      x      = .97000436 * length,
      y      = -.24308753 * length,
      vx     = .466203685 * length / time,
      vy     = .43236573 * length / time;

/**
 * @summary Named scenes available to both the App Worker and the Canvas Worker.
 * @type {Object}
 */
export const presets = {
    bridge: {
        label : 'Galactic Tidal Bridge',
        disks : true,
        bodies: [
            {name: 'Andromeda', type: 'star', mass: 3600, x: -215, y:  62, vx:  4, vy: -49},
            {name: 'Milky Way', type: 'star', mass: 3600, x:  215, y: -62, vx: -4, vy:  49}
        ]
    },
    binary: {
        label : 'Binary Black Hole Merger',
        disks : true,
        bodies: [
            {name: 'Primary',   type: 'blackHole', mass: 1500, x: -245, y:  40, vx: -1, vy: -6},
            {name: 'Secondary', type: 'blackHole', mass: 1500, x:  245, y: -40, vx:  1, vy:  6}
        ]
    },
    eight: {
        label : 'Figure-8 Three-Body',
        bodies: [
            {name: 'Alpha', type: 'star', mass, x, y, vx, vy},
            {name: 'Beta',  type: 'star', mass, x: -x, y: -y, vx, vy},
            {name: 'Gamma', type: 'star', mass, x: 0, y: 0, vx: -2 * vx, vy: -2 * vy}
        ]
    },
    assist: {
        label : 'Slingshot Gravity Assist',
        bodies: [
            {name: 'Giant', type: 'planet', mass: 2400, x: 0, y: 110, vx: 0, vy: -55},
            {name: 'Probe', type: 'planet', mass: 1, x: -410, y: 75, vx: 180, vy: 0}
        ]
    },
    original: {label: 'Original orbits'}
};

/** @summary Scalar keys for the native preset picker. */
export const presetOptions = Object.entries(presets).map(([id, preset]) => ({id, name: preset.label}));
