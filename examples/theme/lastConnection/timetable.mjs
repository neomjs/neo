/**
 * @module examples/theme/lastConnection/timetable
 * @summary Platform occupancy for a fictional 23:40–00:20 service window. Passengers leave an
 * arriving train at the beginning of its dwell and board a departing train until its end.
 */
const epoch = Date.UTC(2026, 11, 2, 23);
export const walkMinutes = 5;
export const calls = [
    {id: '22', direction: 'From', place: 'Wrenford', resourceId: '4', begin: 56, end: 62},
    {id: '17', direction: 'From', place: 'Port Vale', resourceId: '1', begin: 59, end: 66},
    {id: '41', direction: 'To',   place: 'Alder Bay', resourceId: '2', begin: 52, end: 64}
];

/**
 * @summary Maps service minutes since 23:00 onto the two UTC dates.
 * @param {Number} minutes
 * @returns {Date}
 */
export const at = minutes => new Date(epoch + minutes * 60000);

/**
 * @summary Formats a time on the station's UTC clock.
 * @param {Date} date
 * @returns {String}
 */
export const clock = date => date.toISOString().slice(11, 16);

/**
 * @summary Fresh event data for each desk's scheduler.
 * @returns {Object[]}
 */
export const events = () => calls.map(({id, place, resourceId, begin, end}) => ({
    id, resourceId, title: place, startDate: at(begin), endDate: at(end)
}));

/**
 * @summary Describes a signed gap between arrival and departure in minutes.
 * @param {Number} gap
 * @returns {String}
 */
export const verdict = gap => gap >= walkMinutes ? gap + ' minutes to change' : 'Connection missed';

/**
 * @summary Names the walking allowance or shortfall.
 * @param {Number} gap
 * @returns {String}
 */
export const detail = gap => {
    let short = walkMinutes - gap;
    return short > 0 ? short + (short === 1 ? ' minute short' : ' minutes short') : '5-minute platform walk'
};
