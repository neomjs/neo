/**
 * @file test/playwright/unit/examples/worker/livingTree/TreeLayout.spec.mjs
 * @summary Holds the tree of the Living Tree example to its history: the same history gives the same tree, every row has one light born
 * in its turn, each day of a bough has one strand down to the roots, and on the trunk height is time.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeLayoutTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import TreeLayout     from '../../../../../../examples/worker/livingTree/canvas/TreeLayout.mjs';
import {history}      from './fixtures/history.mjs';

// `bytes` is every number of a scene in one run. `openedOf` and `forkOf` count days from the first one, and `changed` tells where two
// arrays of numbers differ
const
    file    = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/livingTree.json', import.meta.url), 'utf8')),
    {kinds} = TreeLayout,
    sum     = values => values.reduce((total, value) => total + value, 0),
    grow    = (columns, config) => Neo.create(TreeLayout, config).grow(columns),
    bytes   = ({colors, edges, positions, sizes, strands}) => Buffer.concat([colors, edges, positions, sizes, strands.of, strands.starts]
        .map(array => Buffer.from(array.buffer, array.byteOffset, array.byteLength))),
    openedOf = ({days}) => days.reduce((list, gap) => [...list, (list.at(-1) ?? 0) + gap], []),
    forkOf   = ({first, fork}) => (Date.parse(fork) - Date.parse(first)) / 864e5,
    changed  = (a, b) => Array.from(a.keys()).filter(index => a[index] !== b[index]);

/**
 * @summary How many rows there were at the end of a day.
 * @param {Number[]} opened The day of each row, in order
 * @param {Number}   day
 * @returns {Number}
 */
function rowsBy(opened, day) {
    let high = opened.length,
        low  = 0,
        middle;

    while (low < high) {
        middle = (low + high) >> 1;
        opened[middle] <= day ? low = middle + 1 : high = middle
    }

    return low
}

test.describe('Neo.examples.worker.livingTree.canvas.TreeLayout', () => {
    let opened, real;

    test.beforeAll(() => {
        opened = openedOf(file);
        real   = grow(file)
    });

    test('grows the same tree from the same history, and another one from another seed', () => {
        const layout = Neo.create(TreeLayout),
              first  = bytes(layout.grow(file));

        expect(bytes(layout.grow(file)).equals(first)).toBe(true);
        expect(bytes(grow(file, {seed: 1})).equals(first)).toBe(false)
    });

    test('has one light per row, and light i belongs to row i, born in the middle of its turn', () => {
        const rows   = file.days.length,
              births = Array.from({length: rows}, (value, i) => real.colors[i * 3 + 2]),
              since  = file.by.slice(rowsBy(opened, forkOf(file) - 1)),
              names  = new Set(since.map(by => file.team[file.authors[by]] ?? (file.trunk.includes(file.authors[by]) ? '' : 'Community')));

        names.delete('');

        expect(real.lights).toBe(rows + sum(Object.values(file.files)) + names.size);
        expect(births.findIndex((birth, i) => birth !== Math.fround((i + .5) / rows))).toBe(-1);
        expect(births.findIndex((birth, i) => i && birth <= births[i - 1])).toBe(-1)
    });

    test('packs what a light is and when it is done into its first colour value', () => {
        const rows  = file.days.length,
              wrong = opened.flatMap((day, i) => {
                  const kind    = 'iI'.includes(file.marks[i]) ? kinds.ticket : kinds.pull,
                        closing = file.open[i] < 0 ? .99999 : Math.min(.999, rowsBy(opened, day + file.open[i]) / rows);

                  return real.colors[i * 3] === Math.fround(kind + closing) ? [] : [i]
              });

        expect(wrong.slice(0, 5)).toEqual([])
    });

    test('keeps an open row open, and closes a row closed on its day at the end of that day', () => {
        const {colors, lights, sizes} = grow(history),
              // The last row is closed on the last day, and the closing stops short of 1
              closing = [2 / 12, 3 / 12, .99999, .99999, 8 / 12, 8 / 12, 8 / 12, 8 / 12, 9 / 12, 11 / 12, .99999, .999],
              kind    = [1, 2, 1, 2, 2, 1, 2, 2, 2, 2, 1, 2];

        expect(closing.map((value, i) => colors[i * 3])).toEqual(closing.map((value, i) => Math.fround(kind[i] + value)));
        // After the rows come the four files, and then the three names, which have no light of their own
        expect([12, 13, 14, 15].map(i => colors[i * 3])).toEqual(Array(4).fill(kinds.file));
        expect([16, 17, 18].map(i => [sizes[i], colors[i * 3 + 1]])).toEqual(Array(3).fill([0, 0]));
        expect(lights).toBe(19)
    });

    test('has no number that is none, and every edge joins two joints of the strands', () => {
        const {colors, edges, lights, positions, sizes} = real,
              nodes                                     = colors.length / 3;

        expect([colors, positions, sizes].map(array => array.findIndex(Number.isNaN))).toEqual([-1, -1, -1]);
        expect(edges.length % 2).toBe(0);
        expect(edges.findIndex(node => node < lights || node >= nodes)).toBe(-1)
    });

    test('gives the rows of one bough and day one strand, and follows the lights with its joints', () => {
        const {colors, lights, strands} = grow(history),
              {of, starts}              = strands,
              days                      = [
                  'early 0', 'early 0', 'early 365', 'early 800', 'Ada 1207', 'Community 1207', 'Community 1207', 'trunk 1207', 'Emmy 1260',
                  'Ada 1320', 'Ada 1320', 'trunk 1440'
              ];

        // The first row of the same strand is the first row of the same bough and day
        expect(Array.from(of, strand => of.indexOf(strand))).toEqual(days.map(day => days.indexOf(day)));
        expect(starts).toHaveLength(new Set(days).size + 1);
        expect(starts.findIndex((start, i) => i && start <= starts[i - 1])).toBe(-1);
        expect([starts[0], starts.at(-1)]).toEqual([lights, colors.length / 3])
    });

    test('lets a later day of the trunk sit higher than an earlier one', () => {
        const early   = rowsBy(opened, forkOf(file) - 1),
              heights = [0, 1, 2, 3].map(quarter => {
                  const from = Math.floor(early * quarter / 4),
                        to   = Math.floor(early * (quarter + 1) / 4);

                  return sum(Array.from({length: to - from}, (value, i) => real.positions[(from + i) * 3 + 1])) / (to - from)
              });

        expect(heights.findIndex((height, i) => i && height <= heights[i - 1])).toBe(-1);
        expect(heights[3] - heights[0]).toBeGreaterThan(.3)
    });

    test('changes only the size and the strength of a row that gets one more sub', () => {
        const [three, four, five] = [3, 4, 5].map(subs => grow({...history, subs: {...history.subs, 4: subs}}));

        expect(changed(four.positions, three.positions)).toEqual([]);
        expect(changed(five.positions, three.positions)).toEqual([]);
        // From three subs on to four, a row is large
        expect(changed(four.sizes, three.sizes)).toEqual([4]);
        expect(changed(four.colors, three.colors)).toEqual([4 * 3 + 1]);
        expect(changed(five.sizes, four.sizes)).toEqual([4]);
        expect(changed(five.colors, four.colors)).toEqual([])
    });

    test('names the Community first, and counts everybody who is neither of the team nor of the trunk to it', () => {
        const {labels, lights} = grow(history);

        expect(labels.texts).toEqual(['Community', 'Ada', 'Emmy']);
        expect(labels.nodes).toEqual([lights - 3, lights - 2, lights - 1]);
        expect(grow({...history, trunk: [...history.trunk, 'alice', 'bob']}).labels.texts).toEqual(['Ada', 'Emmy'])
    })
});
