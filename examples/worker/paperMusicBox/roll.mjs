/**
 * @module examples/worker/paperMusicBox/roll
 * @summary One byte per column of punched paper. The clock, comb, score editor and MIDI writer read the same holes.
 */
export const
    columns      = 24,
    pitches      = [60, 64, 67, 69, 72, 74, 76, 79],
    pitchNames   = ['C4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5', 'G5'],
    bpm          = 104,
    stepsPerTurn = 8;

/**
 * @summary The original four-bar waltz, including rests and simultaneous bass and treble notes.
 * @returns {Number[]}
 */
export function openingRoll() {
    return [17, 0, 4, 64, 0, 32, 10, 0, 16, 8, 0, 4, 65, 0, 128, 64, 32, 0, 20, 8, 2, 17, 0, 4]
}

/**
 * @summary Wraps a signed tooth index onto a valid column index in `[0, columns - 1]`.
 * @param {Number} step Signed tooth number on a repeating strip.
 * @returns {Number} Column on the paper.
 */
export function columnAt(step) {
    return ((step % columns) + columns) % columns
}

/**
 * @summary A crossing owns its arrival boundary: reversing from an exact tooth never plucks it twice.
 * @param {Number[]} roll The current punched columns.
 * @param {Number} from Starting position in teeth.
 * @param {Number} to Ending position in teeth.
 * @returns {Object[]} Sounding chords in traversal order with their fractional positions in the movement.
 */
export function strikesBetween(roll, from, to) {
    let events    = [],
        forward   = to > from,
        direction = forward ? 1 : -1,
        first     = forward ? Math.floor(from) + 1 : Math.ceil(from) - 1,
        last      = forward ? Math.floor(to) : Math.ceil(to);

    if (from === to || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || Math.abs(to - from) > columns) {
        return events
    }
    for (let tooth = first; forward ? tooth <= last : tooth >= last; tooth += direction) {
        let column = columnAt(tooth),
            mask   = roll[column];

        if (mask) {
            events.push({column, mask, fraction: (tooth - from) / (to - from)})
        }
    }
    return events
}

/**
 * @summary Encodes a 24-column roll into a URL-safe base64 string.
 * @param {Number[]} roll Twenty-four punched columns.
 * @returns {String} Portable URL-safe score.
 */
export function encodeRoll(roll) {
    return btoa(String.fromCharCode(...roll))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
}

/**
 * @summary Decodes a shared URL roll string or falls back to the opening waltz.
 * @param {String|null} code Shared edition from the URL.
 * @returns {Number[]} Independent, editable roll.
 */
export function decodeRoll(code) {
    return typeof code === 'string' && /^[A-Za-z0-9_-]{32}$/.test(code)
        ? Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
        : openingRoll()
}

/**
 * @summary Encodes a nonnegative delta in MIDI's big-endian seven-bit groups.
 * @param {Number} ticks Time since the preceding event.
 * @returns {Number[]}
 */
function delta(ticks) {
    let bytes = [ticks & 127];

    while ((ticks = Math.floor(ticks / 128))) {
        bytes.unshift((ticks & 127) | 128)
    }
    return bytes
}

/**
 * @summary Writes one General MIDI music-box track at 96 ticks per quarter. Closing the track at bar four
 * preserves the trailing silence, including the duration of a completely blank strip.
 * @param {Number[]} roll Twenty-four eighth-note columns, lowest tine in the low bit.
 * @returns {Uint8Array} Standard MIDI file, format zero.
 */
export function midiFile(roll) {
    let tempo = Math.round(60000000 / bpm),
        track = [
            0,
            255,
            81,
            3,
            tempo >> 16,
            (tempo >> 8) & 255,
            tempo & 255,
            0,
            255,
            88,
            4,
            3,
            2,
            24,
            8,
            0,
            192,
            10
        ],
        last = 0,
        length;

    roll.forEach((mask, step) => {
        for (let [offset, status, velocity] of [
            [0, 144, 84],
            [38, 128, 0]
        ]) {
            pitches.forEach((note, row) => {
                if (mask & (1 << row)) {
                    let tick = step * 48 + offset;
                    track.push(...delta(tick - last), status, note, velocity);
                    last = tick;
                }
            });
        }
    });
    track.push(...delta(columns * 48 - last), 255, 47, 0);
    length = track.length;
    return Uint8Array.from([
        77,
        84,
        104,
        100,
        0,
        0,
        0,
        6,
        0,
        0,
        0,
        1,
        0,
        96,
        77,
        84,
        114,
        107,
        length >>> 24,
        (length >>> 16) & 255,
        (length >>> 8) & 255,
        length & 255,
        ...track
    ]);
}
