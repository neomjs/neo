/**
 * @module examples/theme/proofDesk/bookmark
 * @summary Dog-ear's four-shaft draft, read from the foot of the bookmark upwards.
 */
export const initialDraft = '1100011000111001';
export const pickCount    = 144;
export const warpYarns    = {Indigo: '#5c5fd0', Graphite: '#494656'};

const defaultPosition = 'neo.examples.proofDesk.dog-ear.completed.v1';

/**
 * @summary Encodes the four tie-up rows in weaving order. Version 1 fixes the tracer ends,
 * weft and treadling. The face is a way of viewing the same piece.
 * @param {String} draft
 * @param {String} yarn
 * @returns {String}
 */
export function designCode(draft, yarn) {
    return '1-' + parseInt(draft, 2).toString(16).padStart(4, '0') + '-' + (yarn === 'Indigo' ? 'i' : 'g')
}

/**
 * @summary Restores a printed design and its device-local position key. A plain loom URL
 * and a printed copy of the original draft both reopen the historical counter.
 * @param {String|null} code
 * @returns {Object|null}
 */
export function readDesign(code) {
    let original = designCode(initialDraft, 'Indigo'),
        token    = code ?? original;
    if (!/^1-[0-9a-f]{4}-[ig]$/.test(token) || token.length !== 8) return null;
    return {
        draft      : parseInt(token.slice(2, 6), 16).toString(2).padStart(16, '0'),
        yarn       : token.endsWith('i') ? 'Indigo' : 'Graphite',
        positionKey: token === original ? defaultPosition : defaultPosition + '.' + token
    }
}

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
    let shafts = [1, 2, 3, 4].filter(shaft => draft[4 * (treadle - 1) + shaft - 1] === '1');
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
    let definitions = [],
        strips      = [],
        warp        = warpYarns[yarn] || warpYarns.Indigo,
        svg;

    for (let top of [0, 72]) {
        let band = [];
        for (let left of [0, 8]) {
            let id    = 'tile-' + top + '-' + left,
                marks = [];
            for (let y = 0; y < 4; y++) {
                let treadle = treadleAt(pickCount - top - y);
                for (let x = 0; x < 4; x++) {
                    if ((draft[4 * (treadle - 1) + x] === '1') === (face !== 'Reverse')) {
                        let pigment = left === 0 && x === 3 ? '#966400' : warp;
                        marks.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${pigment}"/>`)
                    }
                }
            }
            definitions.push(`<g id="${id}">${marks.join('')}</g>`);
            for (let x = left; x < (left === 0 ? 8 : 32); x += 4) {
                band.push(`<use href="#${id}" x="${x}"/>`)
            }
        }
        definitions.push(`<g id="band-${top}">${band.join('')}</g>`);
        for (let y = top; y < top + 72; y += 4) {
            strips.push(`<use href="#band-${top}" y="${y}"/>`)
        }
    }
    svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="144" viewBox="0 0 32 144" shape-rendering="crispEdges"><defs>${definitions.join('')}</defs><rect width="32" height="144" fill="#fbfaf4"/>${strips.join('')}</svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
