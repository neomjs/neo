/**
 * @module examples/theme/middleWatch/logbook
 * @summary The fixed record of one middle watch, 00:00 to 04:00, on an invented vessel: four areas and their
 * threads as they stand at 03:12, and the lines the watch writes from there to the relief. Times are `HH:MM` on the
 * ship's clock; an hour from 20 on belongs to the evening before. A thread's readings are the log entries that carry
 * a value.
 */
export const now = '03:12';

export const relief = '04:00';

export const vessel = 'MV Mneme';

export const position = '54°11′ N 007°53′ E';

export const areas = [
    {id: 'nav',   title: 'Navigation',         lane: 'Nav',   quiet: 'Nothing open. The sea room is clear.'},
    {id: 'eng',   title: 'Engine room',        lane: 'Eng',   quiet: 'Nothing open. The plant runs steady.'},
    {id: 'deck',  title: 'Deck and cargo',     lane: 'Deck',  quiet: 'Nothing open. The deck is secure.'},
    {id: 'radio', title: 'Radio and messages', lane: 'Radio', quiet: 'Nothing open. The channel is quiet.'}
];

export const threads = [{
    id       : 'nav-1',
    parentId : 'nav',
    title    : 'Crossing traffic, starboard bow',
    state    : 'open',
    since    : '02:51',
    nextCheck: '03:25',
    heldBy   : 'Lookout',
    planned  : 'Give way to starboard',
    opened   : 'Opened 02:51. A coaster on the starboard bow, crossing ahead. Call the master below 0.5 nm.',
    note     : 'She is on our starboard side: we give way. Her bearing opens since 02:58. If it steadies, alter to starboard and pass astern.',
    unit     : 'nm',
    limit    : 0.5,
    limitKind: 'min',
    reading  : 0.8,
    log      : [
        {time: '02:51', text: 'Closest point of approach, first plot', value: 1.6},
        {time: '03:00', text: 'Closest point of approach',             value: 1.1},
        {time: '03:08', text: 'Closest point of approach',             value: 0.8}
    ]
}, {
    id       : 'nav-2',
    parentId : 'nav',
    title    : 'Fog bank ahead',
    state    : 'open',
    since    : '02:30',
    nextCheck: '03:30',
    heldBy   : 'Lookout',
    planned  : 'Fog signal and a second radar at 1 nm',
    opened   : 'Opened 02:30 on radar. Slow to 10 knots and sound signals below 1 nm.',
    note     : 'It lies across the track and drifts north-east. The master wants a call before we enter it.',
    unit     : 'nm',
    limit    : 1,
    limitKind: 'min',
    reading  : 2,
    log      : [
        {time: '02:30', text: 'Range to the bank', value: 4.5},
        {time: '02:50', text: 'Range to the bank', value: 3.2},
        {time: '03:10', text: 'Range to the bank', value: 2}
    ]
}, {
    id      : 'nav-3',
    parentId: 'nav',
    title   : 'Course altered to 214°',
    state   : 'tied',
    since   : '01:12',
    tiedAt  : '01:12',
    keptAs  : 'Course altered to 214° at waypoint 7',
    heldBy  : 'Officer of the watch',
    opened  : 'Altered at waypoint 7, as planned.',
    log     : [
        {time: '01:12', text: 'Altered to 214° at waypoint 7. Steady on the new course.'}
    ]
}, {
    id      : 'nav-4',
    parentId: 'nav',
    title   : 'Position fix',
    state   : 'tied',
    since   : '02:00',
    tiedAt  : '02:00',
    keptAs  : 'Position fix',
    heldBy  : 'Officer of the watch',
    opened  : 'The hourly fix.',
    log     : [
        {time: '02:00', text: 'Satellite and radar agree within 0.1 nm.'}
    ]
}, {
    id       : 'eng-1',
    parentId : 'eng',
    title    : 'Port generator: oil pressure',
    state    : 'carried',
    since    : '23:40',
    nextCheck: '04:10',
    heldBy   : 'Second engineer',
    planned  : 'Filter change, 08:00',
    opened   : 'Opened 23:40 by the first watch. Read hourly. Call the second engineer below 3.0 bar.',
    note     : 'Fell a tenth an hour until 02:10 and holds since. The starboard generator is ready to take the load. If it reaches 2.6, change over first and call after.',
    unit     : 'bar',
    limit    : 3,
    limitKind: 'min',
    reading  : 2.9,
    log      : [
        {time: '23:40', text: 'Opened by the first watch', value: 3.2},
        {time: '00:10', text: 'Reading',                   value: 3.1},
        {time: '01:10', text: 'Reading',                   value: 3},
        {time: '02:10', text: 'Reading',                   value: 2.9},
        {time: '02:15', text: 'Second engineer called. Filter change planned for 08:00.'},
        {time: '03:10', text: 'Reading',                   value: 2.9}
    ]
}, {
    id       : 'eng-2',
    parentId : 'eng',
    title    : 'Fuel transfer to the day tank',
    state    : 'open',
    since    : '02:05',
    nextCheck: '03:20',
    heldBy   : 'Motorman',
    planned  : 'Stop at 90 %, about 03:45',
    opened   : 'Opened 02:05. Transfer pump 1 from the settling tank. Stop at 90 %.',
    note     : 'Rises nine points in twenty minutes. The high-level alarm was tested on the last transfer.',
    unit     : '%',
    limit    : 90,
    limitKind: 'max',
    reading  : 71,
    log      : [
        {time: '02:05', text: 'Day tank level, pump started', value: 44},
        {time: '02:25', text: 'Day tank level',               value: 53},
        {time: '02:45', text: 'Day tank level',               value: 62},
        {time: '03:05', text: 'Day tank level',               value: 71}
    ]
}, {
    id       : 'eng-3',
    parentId : 'eng',
    title    : 'Purifier 2 back in service',
    state    : 'open',
    since    : '01:40',
    nextCheck: '03:45',
    heldBy   : 'Motorman',
    planned  : 'Look at the bowl seal at 03:45',
    opened   : 'Opened 01:40 after the bowl was cleaned. Watch the outlet temperature for two hours.',
    note     : 'Runs quietly. No water in the oil at the last sample.',
    unit     : '°C',
    limit    : 95,
    limitKind: 'max',
    reading  : 88,
    log      : [
        {time: '01:40', text: 'Oil outlet, started', value: 82},
        {time: '02:10', text: 'Oil outlet',          value: 86},
        {time: '02:40', text: 'Oil outlet',          value: 88},
        {time: '03:10', text: 'Oil outlet',          value: 88}
    ]
}, {
    id      : 'eng-4',
    parentId: 'eng',
    title   : 'Bilge alarm aft: the sensor',
    state   : 'tied',
    since   : '00:41',
    tiedAt  : '00:48',
    keptAs  : 'Bilge alarm aft: the sensor, not water',
    heldBy  : 'Motorman',
    opened  : 'Alarm at 00:41 from the aft bilge well.',
    log     : [
        {time: '00:41', text: 'Alarm, aft bilge well.'},
        {time: '00:48', text: 'The well is dry. Float sensor cleaned and tested.'}
    ]
}, {
    id       : 'deck-1',
    parentId : 'deck',
    title    : 'Pilot ladder, starboard, 06:30',
    state    : 'carried',
    since    : '22:15',
    nextCheck: '05:45',
    heldBy   : 'Bosun',
    planned  : 'Rig 1 m above the water at 05:45',
    opened   : 'Opened 22:15 by the first watch. The pilot boards at 06:30 on the starboard side.',
    note     : 'Ladder, manropes and lifebuoy were checked at 22:30. Call the bosun at 05:30.',
    log      : [
        {time: '22:15', text: 'Pilot confirmed for 06:30, starboard side.'},
        {time: '22:30', text: 'Ladder, manropes and lifebuoy checked.'}
    ]
}, {
    id       : 'deck-2',
    parentId : 'deck',
    title    : 'Reefer 14: supply air',
    state    : 'open',
    since    : '02:40',
    nextCheck: '03:40',
    heldBy   : 'Able seaman',
    planned  : 'Call the electrician above −15 °C',
    opened   : 'Opened 02:40 on the round. Set point −20 °C. Call the electrician above −15 °C.',
    note     : 'It read −19 at midnight. The compressor runs; a defrost may be due.',
    unit     : '°C',
    limit    : -15,
    limitKind: 'max',
    reading  : -17,
    log      : [
        {time: '02:40', text: 'Supply air', value: -18},
        {time: '03:05', text: 'Supply air', value: -17}
    ]
}, {
    id       : 'deck-3',
    parentId : 'deck',
    title    : 'Deck light 3 out, port side',
    state    : 'open',
    since    : '01:05',
    nextCheck: '08:00',
    heldBy   : 'Electrician',
    planned  : 'Replace at daylight',
    opened   : 'Opened 01:05 on the round. Lights 2 and 4 cover the walkway.',
    note     : 'No work aloft at night. It is on the day list.',
    log      : [
        {time: '01:05', text: 'Found out on the round.'}
    ]
}, {
    id      : 'deck-4',
    parentId: 'deck',
    title   : 'Lashing round, hold 2',
    state   : 'tied',
    since   : '01:10',
    tiedAt  : '01:30',
    keptAs  : 'Lashing round, hold 2',
    heldBy  : 'Able seaman',
    opened  : 'The round after the course change.',
    log     : [
        {time: '01:30', text: 'All lashings tight. Nothing moved.'}
    ]
}, {
    id      : 'deck-5',
    parentId: 'deck',
    title   : 'Fire round, accommodation',
    state   : 'tied',
    since   : '01:55',
    tiedAt  : '02:10',
    keptAs  : 'Fire round, accommodation',
    heldBy  : 'Able seaman',
    opened  : 'The two-hourly round.',
    log     : [
        {time: '02:10', text: 'All decks walked. Nothing found.'}
    ]
}];

/**
 * What the watch writes from 03:12 to the relief, in order. A check falls due at its time and is written a minute
 * later. `value` is a reading and `text` its log line, `nextCheck` the check planned next, `note` what the relief
 * must know now that the line is written (it replaces a note the visitor has not edited), `tie` closes the thread
 * with `keptAs` as its line in the kept list, and `look` turns the desk to the thread while the visitor has picked
 * none. At 04:00 three threads are open, two are carried over, eight are tied, and two checks are due.
 */
export const script = [
    {at: '03:21', id: 'eng-2',  text: 'Day tank level',            value: 78,  nextCheck: '03:40'},
    {at: '03:26', id: 'nav-1',  text: 'Closest point of approach', value: 0.6, nextCheck: '03:32', look: true},
    {at: '03:31', id: 'eng-1',  text: 'Reading',                   value: 2.8, nextCheck: '04:00',
        note: 'Held from 02:10, fell again at 03:31. The starboard generator is ready to take the load. If it reaches 2.6, change over first and call after.'},
    {at: '03:31', id: 'nav-2',  text: 'Range to the bank',         value: 1.2, nextCheck: '03:40'},
    {at: '03:33', id: 'nav-1',  text: 'Closest point of approach', value: 0.4, nextCheck: '03:36'},
    {at: '03:33', id: 'nav-1',  text: 'Bearing steady again. Master called.'},
    {at: '03:34', id: 'nav-1',  text: 'Altered 20° to starboard to pass astern of her.'},
    {at: '03:37', id: 'nav-1',  text: 'Closest point of approach', value: 0.9, nextCheck: '03:42'},
    {at: '03:41', id: 'eng-2',  text: 'Day tank level',            value: 87,  nextCheck: '03:46'},
    {at: '03:41', id: 'nav-2',  text: 'Range to the bank',         value: 0.8, look: true},
    {at: '03:41', id: 'nav-2',  text: 'Speed 10 knots. Fog signal on, second radar on.', nextCheck: '03:50',
        note: 'Under 1 nm since 03:41: 10 knots, fog signal on, second radar on. The master is on the bridge.'},
    {at: '03:41', id: 'deck-2', text: 'Supply air',                value: -16, nextCheck: '04:10'},
    {at: '03:43', id: 'nav-1',  text: 'Past and clear. Back on 214°.', tie: true, keptAs: 'Crossing traffic: passed astern of her'},
    {at: '03:46', id: 'eng-3',  text: 'Oil outlet',                value: 88},
    {at: '03:46', id: 'eng-3',  text: 'Bowl seal dry. Two hours steady.', tie: true, keptAs: 'Purifier 2 back in service'},
    {at: '03:47', id: 'eng-2',  text: 'Day tank level',            value: 89},
    {at: '03:47', id: 'eng-2',  text: 'Pump stopped.', tie: true, keptAs: 'Fuel transfer to the day tank: 89 %'},
    {at: '03:51', id: 'nav-2',  text: 'Range to the bank',         value: 0.4, nextCheck: '04:00'}
];
