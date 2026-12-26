/**
 * @summary Playable aerodynamic presets for Aether Tunnel.
 *
 * Each preset captures a complete wind tunnel configuration spanning attached cruise flight,
 * high-lift camber loading, deep post-stall vortex separation, cylinder vortex shedding, and
 * Venturi throat acceleration.
 */
export const PRESETS = {
    cruise: {
        angle    : 4,
        label    : 'Cruise 4°',
        mode     : 'smoke',
        obstacle : 'airfoil',
        profile  : '2412',
        viscosity: 0.35,
        vorticity: 18,
        wind     : 1.15
    },
    'high-lift': {
        angle    : 12,
        label    : 'High-Lift 12°',
        mode     : 'smoke',
        obstacle : 'airfoil',
        profile  : '2412',
        viscosity: 0.30,
        vorticity: 22,
        wind     : 1.45
    },
    'deep-stall': {
        angle    : 22,
        label    : 'Deep Stall 22°',
        mode     : 'vorticity',
        obstacle : 'airfoil',
        profile  : '2412',
        viscosity: 0.22,
        vorticity: 28,
        wind     : 1.60
    },
    karman: {
        angle    : 0,
        label    : 'Von Kármán Cylinder',
        mode     : 'vorticity',
        obstacle : 'cylinder',
        profile  : '2412',
        viscosity: 0.18,
        vorticity: 30,
        wind     : 1.35
    },
    venturi: {
        angle    : 0,
        label    : 'Venturi Nozzle',
        mode     : 'velocity',
        obstacle : 'venturi',
        profile  : '2412',
        viscosity: 0.25,
        vorticity: 14,
        wind     : 1.40
    }
};

/**
 * @summary Ordered preset descriptors for toolbar and button builders.
 */
export const PRESET_LIST = Object.entries(PRESETS).map(([id, preset]) => ({
    id,
    ...preset
}));

/**
 * @summary Returns the matching preset id for a settings snapshot, or null for custom configurations.
 * @param {Object} settings Active tunnel settings
 * @returns {String|null}
 */
export function matchPresetId(settings) {
    if (!settings) {
        return null
    }

    for (const [id, preset] of Object.entries(PRESETS)) {
        if (
            preset.obstacle  === settings.obstacle &&
            preset.profile   === settings.profile &&
            preset.mode      === settings.mode &&
            preset.angle     === settings.angle &&
            preset.vorticity === settings.vorticity &&
            Math.abs(preset.wind      - settings.wind)      < 0.005 &&
            Math.abs(preset.viscosity - settings.viscosity) < 0.005
        ) {
            return id
        }
    }

    return null
}
