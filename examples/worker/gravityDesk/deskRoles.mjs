/**
 * @module Neo.examples.worker.gravityDesk.deskRoles
 * @summary Popup roles shared by the App and Canvas workers. Observers carry no mass.
 */
export const deskRoles = {
    star     : {label: 'Star',         mass: 3600},
    blackHole: {label: 'Black Hole',   mass: 8000},
    planet   : {label: 'Rogue Planet', mass: 420},
    telescope: {label: 'Telescope'},
    ephemeris: {label: 'Ephemeris'}
};
