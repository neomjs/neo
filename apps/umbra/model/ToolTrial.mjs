import {carve, difference, plate, stock, volume} from './Carving.mjs';

/**
 * @module Umbra.model.ToolTrial
 * @summary A bounded calibration experiment. The candidate cutter sees the marked band,
 * target and protected plate. Only the evaluator uses the target recipe to make its reference.
 */
const jobs = [
    {name: 'Upper cheek', axis: 0, start: 13, height: 5, stop: -12, referenceDepth: 100},
    {name: 'Spout shoulder', axis: 1, start: 23, height: 5, stop: -20, referenceDepth: 50},
    {name: 'Lower bowl', axis: 1, start: 34, height: 6, stop: -24, referenceDepth: 75}
];

/**
 * @summary Tries each depth on a fresh blank. Stops at the first exact two-plate match;
 * otherwise reports exhaustion of the same four-preview budget.
 * @param {Object}     band
 * @param {Uint8Array} target
 * @param {Number[]}   order
 * @returns {Object}
 */
function run(band, target, order) {
    let pinned   = plate(stock, 1 - band.axis),
        attempts = [];

    for (let depth of order) {
        let candidate = carve(stock, band, {...band, depth});

        attempts.push(depth);

        if (!difference(target, plate(candidate, band.axis)) && !difference(pinned, plate(candidate, 1 - band.axis))) {
            return {attempts, matched: true, removed: volume(stock) - volume(candidate)}
        }
    }

    return {attempts, matched: false, removed: null}
}

/**
 * @summary Uses the demonstration's most frequent accepted depth, breaking ties by first use.
 * Both strategies get four fresh blanks per job. A novel depth takes one of the four slots.
 * @param {Object[]} cuts A validated signed proof.
 * @returns {Object}
 */
export function compareTools(cuts) {
    let counts   = new Map(),
        baseline = [25, 50, 75, 100];

    for (let {depth} of cuts) counts.set(depth, (counts.get(depth) || 0) + 1);

    let depth   = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a))[0],
        learned = [...new Set([depth, ...baseline])].slice(0, baseline.length);

    return {
        depth,
        results: jobs.map(({name, referenceDepth, ...band}) => {
            let target = plate(carve(stock, band, {...band, depth: referenceDepth}), band.axis);

            return {name, baseline: run(band, target, baseline), learned: run(band, target, learned)}
        })
    }
}
