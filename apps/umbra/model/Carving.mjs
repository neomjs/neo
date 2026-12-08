import sections from './stock.mjs';

/**
 * @module Umbra.model.Carving
 * @summary Carving operates on solid horizontal prisms. The brief and its protected plate are
 * measured from a pair of orthogonal projections of those same prisms.
 */
export const briefs = [
    {
        id     : 'cats-ear',
        title  : 'The clipped ear',
        working: 'Cat',
        pinned : 'Teapot',
        axis   : 0,
        brief  : 'Trim the outside of the left ear to the marked profile. Keep the teapot silhouette intact.',
        start  : 1,
        height : 7,
        stop   : -22
    },
    {
        id     : 'short-spout',
        title  : 'The shorter spout',
        working: 'Teapot',
        pinned : 'Cat',
        axis   : 1,
        brief  : 'Shorten the tip of the spout to the marked profile. Preserve the sitting cat, including its tail.',
        start  : 8,
        height : 7,
        stop   : -42
    }
];

export const stock = sections.flatMap(([xs, zs], row) => {
    let prisms = [];

    for (let x = 0; x < xs.length; x += 2) {
        for (let z = 0; z < zs.length; z += 2) prisms.push([xs[x], xs[x + 1], row, zs[z], zs[z + 1]]);
    }

    return prisms
});

/**
 * @summary Subtracts a rectangular blade entering from the front of the active plate.
 * The two returned strips tile the remaining material without overlap.
 * @param {Number[][]} solid
 * @param {Object}     brief
 * @param {Object}     cut
 * @returns {Number[][]}
 */
export function carve(solid, brief, {start, stop, depth}) {
    if (!depth) return solid;

    let edge = Math.round(brief.axis ? -26 + (52 * depth) / 100 : -50 + (100 * depth) / 100);

    return solid.flatMap(box => {
        let [x0, x1, row, z0, z1] = box;

        if (row < start || row >= start + brief.height) return [box];

        let x = Math.min(x1, brief.axis ? edge : stop),
            z = Math.min(z1, brief.axis ? stop : edge);

        if (x <= x0 || z <= z0) return [box];

        let strips = [];

        if (x < x1) strips.push([x, x1, row, z0, z1]);
        if (z < z1) strips.push([x0, x, row, z, z1]);

        return strips
    })
}

/**
 * @summary Rasterizes a parallel-light projection on a 104 by 64 unit screen.
 * @param {Number[][]} solid
 * @param {Number}     axis Zero looks along Z, one along X.
 * @returns {Uint8Array}
 */
export function plate(solid, axis) {
    let cells = new Uint8Array(64 * 104);

    for (let [x0, x1, row, z0, z1] of solid) {
        let origin = row * 104 + 52;

        cells.fill(1, origin + (axis ? z0 : x0), origin + (axis ? z1 : x1))
    }

    return cells
}

/**
 * @summary Counts disagreeing cells in two plates.
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {Number}
 */
export function difference(a, b) {
    let count = 0;

    for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) count++;

    return count
}

/**
 * @summary Measures the solid in cubic stock units.
 * @param {Number[][]} solid
 * @returns {Number}
 */
export const volume = solid => solid.reduce((sum, [x0, x1, , z0, z1]) => sum + (x1 - x0) * (z1 - z0), 0);

/**
 * @summary Builds the target from a through-cut while deriving the protected plate from the blank.
 * @param {Object} brief
 * @returns {Object}
 */
export function targets(brief) {
    return {
        working: plate(carve(stock, brief, {...brief, depth: 100}), brief.axis),
        pinned : plate(stock, 1 - brief.axis)
    }
}

/**
 * @summary Validates and replays an archived cut sequence before admitting its proof.
 * @param {Object}   brief
 * @param {Object[]} cuts
 * @returns {Number[][]|null}
 */
export function restore(brief, cuts) {
    let goal  = targets(brief),
        solid = stock,
        error = difference(plate(stock, brief.axis), goal.working);

    if (!Array.isArray(cuts) || !cuts.length || cuts.length > error) return null;

    for (let cut of cuts) {
        if (
            !cut ||
            !Number.isInteger(cut.start) ||
            cut.start < 0 ||
            cut.start > 64 - brief.height ||
            !Number.isInteger(cut.stop) ||
            cut.stop < -52 ||
            cut.stop > 52 ||
            !Number.isInteger(cut.depth) ||
            cut.depth <= 0 ||
            cut.depth > 100
        ) {
            return null
        }

        solid = carve(solid, brief, cut);

        let next = difference(plate(solid, brief.axis), goal.working);

        if (next >= error || difference(plate(solid, 1 - brief.axis), goal.pinned)) return null;

        error = next
    }

    return error === 0 ? solid : null
}
