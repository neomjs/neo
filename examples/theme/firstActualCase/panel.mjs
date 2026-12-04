/**
 * @module examples/theme/firstActualCase/panel
 * @summary Panel F of the Harvard Mark II as the Multi Adder Test left it on 9 September 1947, the spare relays in
 * stock, and the logbook page up to that hour. Relay 70 reads open where the test needs it closed: a moth sits between
 * its contacts. The times and the logbook's words are the page's; the other relays' readings are illustrative.
 */

/**
 * The state the test needs from each relay of panel F, in relay order from 61.
 * @type {String[]}
 */
const expectedStates = Object.freeze([
    'closed', 'open', 'closed', 'closed', 'open', 'closed', 'open', 'open', 'closed', 'closed',
    'open', 'closed', 'closed', 'open', 'closed', 'open', 'closed', 'open', 'closed', 'closed'
]);

/**
 * The relays of panel F in the test's circuit: the state the test needs, and the state the panel read at 15:25.
 * @type {Object[]}
 */
export const relays = Object.freeze(expectedStates.map((expected, index) => {
    const relay = 61 + index;

    return {expected, id: relay, measured: relay === 70 ? 'open' : expected, relay}
}));

/**
 * The spare relays in stock. The technician's slip names S-12, which went into panel C that morning.
 * @type {String[]}
 */
export const spares = Object.freeze(['S-21', 'S-27', 'S-33']);

/**
 * The logbook page up to the find.
 * @type {Object[]}
 */
export const logbook = Object.freeze([
    {text: 'Arctan started.',                   time: '0800'},
    {text: 'Stopped. Arctan ✓',                 time: '1000'},
    {text: 'Started Cosine Tape (Sine check).', time: '1100'},
    {text: 'Started Multi Adder Test.',         time: '1525'}
]);

/**
 * The entries the repair adds, the second with the moth taped beside it.
 * @type {Object[]}
 */
export const find = Object.freeze([
    {text: 'Relay #70 Panel F (moth) in relay.',     time: '1545'},
    {moth: true, text: 'First actual case of bug being found.', time: ''}
]);
