/**
 * @module examples/theme/proofDesk/bookmark
 * @summary Dog-ear's four-shaft draft, read from the foot of the bookmark upwards.
 */
export const initialDraft = '1100011000111001';
export const pickCount    = 144;
export const warpYarns    = {Indigo: '#5c5fd0', Graphite: '#494656'};

/**
 * @summary Returns the treadle for a one-based pick. At the fold, treadle 4 steps back to 3.
 * @param {Number} pick
 * @returns {Number}
 */
export function treadleAt(pick) {
    return pick <= 72 ? 1 + (pick - 1) % 4 : [3, 2, 1, 4][(pick - 73) % 4]
}

/**
 * @summary Lists the raised shafts on a treadle, including a deliberate empty shed.
 * @param {String} draft
 * @param {Number} treadle
 * @returns {String}
 */
export function shaftsAt(draft, treadle) {
    const shafts = [1, 2, 3, 4].filter(shaft => draft[4 * (treadle - 1) + shaft - 1] === '1');
    return shafts.join(' + ') || 'None'
}

/**
 * @summary Renders both halves as repeating four-by-four tiles. Only the leftmost eight ends use
 * the tracer tile. Ink belongs to the yarns, so choosing another desk skin cannot recolor a print.
 * @param {String} draft
 * @param {String} yarn
 * @param {String} face
 * @returns {String} Printable image URL
 */
export function drawdown(draft, yarn, face) {
    const tiles = [], panels = [], warp = warpYarns[yarn] || warpYarns.Indigo;
    for (const top of [0, 72]) {
        for (const left of [0, 8]) {
            const id = 'tile-' + top + '-' + left, marks = [];
            for (let y = 0; y < 4; y++) {
                const treadle = treadleAt(pickCount - top - y);
                for (let x = 0; x < 4; x++) {
                    if ((draft[4 * (treadle - 1) + x] === '1') === (face !== 'Reverse')) {
                        const pigment = left === 0 && x === 3 ? '#966400' : warp;
                        marks.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${pigment}"/>`)
                    }
                }
            }
            tiles.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="4" height="4">${marks.join('')}</pattern>`);
            panels.push(`<rect x="${left}" y="${top}" width="${left ? 24 : 8}" height="72" fill="url(#${id})"/>`)
        }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="144" viewBox="0 0 32 144" shape-rendering="crispEdges"><defs>${tiles.join('')}</defs><rect width="32" height="144" fill="#fbfaf4"/>${panels.join('')}</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
