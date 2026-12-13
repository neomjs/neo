/**
 * @module Neo.examples.worker.gravityDesk.deskRoles
 * @summary Popup roles shared by the App and Canvas workers. Observers carry no mass.
 */
export const deskRoles = {
    star     : {label: 'Star',         slot: -1,  mass: 3600},
    blackHole: {label: 'Black Hole',   slot:  0,  mass: 8000},
    planet   : {label: 'Rogue Planet', slot:  1,  mass: 420},
    telescope: {label: 'Telescope',    slot: -.5},
    ephemeris: {label: 'Ephemeris',    slot:  0}
};
