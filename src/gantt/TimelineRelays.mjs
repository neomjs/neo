/**
 * @summary Extends Scheduler timeline relays with the Gantt dependency-layer inputs.
 * @param {Object} schedulerRelays Scheduler relay descriptors to clone before extending.
 * @returns {Object} Gantt timeline relay descriptors.
 */
export function createTimelineRelays(schedulerRelays) {
    return Neo.merge(Neo.clone(schedulerRelays, true), {
        appName              : {layer: 'appName'},
        barMarginPct         : {layer: 'barMarginPct'},
        bufferPx             : {layer: 'bufferPx'},
        dependencyCreation   : {layer: 'dependencyCreation'},
        dependencyStore      : {layer: 'dependencyStore'},
        endDateField         : {layer: 'endDateField'},
        labels               : {layer: 'labels'},
        minBarWidthPx        : {layer: 'minBarWidthPx'},
        rowHeight            : {layer: 'rowHeight'},
        selectedDependencyIds: {layer: 'selectedDependencyIds'},
        startDateField       : {layer: 'startDateField'},
        store                : {layer: 'taskStore'},
        timeAxis             : {layer: 'timeAxis'},
        titleField           : {layer: 'titleField'},
        windowId             : {layer: 'windowId'}
    })
}
