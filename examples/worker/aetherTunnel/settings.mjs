/**
 * @summary Single source for the Aether Tunnel default settings.
 *
 * The App Worker viewport and the canvas worker renderer both start from these values,
 * so the controls and the solver can never disagree about the initial state.
 */
export const DEFAULT_SETTINGS = {
    angle    : 4,
    mode     : 'smoke',
    obstacle : 'airfoil',
    playing  : true,
    profile  : '2412',
    viscosity: 0.35,
    vorticity: 18,
    wind     : 1.15
};
