/**
 * @file test/playwright/unit/examples/worker/mendedYear/Bugs.spec.mjs
 * @summary Holds the data of the Mended Year example to what it claims to be, the real bugs of one year, and the bowl to what the page
 * says about them: the longest wait first, and the longer the wait, the wider the crack.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'MendedYearBugsTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Bugs           from '../../../../../../examples/worker/mendedYear/Bugs.mjs';

const file = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/mendedYear.json', import.meta.url), 'utf8'));

test.describe('Neo.examples.worker.mendedYear.Bugs', () => {
    test('has a file that names its query and its hour, with one whole row per bug', () => {
        const {asOf, bugs, source} = file,
              isTime               = text => /^2026-\d\d-\d\dT\d\d:\d\dZ$/.test(text) && !Number.isNaN(Date.parse(text));

        expect(source).toContain('repo:neomjs/neo is:issue label:bug created:2026-01-01..2026-12-31');
        expect(isTime(asOf)).toBe(true);
        expect(new Set(bugs.map(({id}) => id)).size).toBe(bugs.length);

        expect(bugs.filter(({finder, found, id, mended, title}) => !(
            Number.isInteger(id) && title && finder && isTime(found) && found <= asOf && (mended === null || mended >= found && mended <= asOf)
        ))).toEqual([]);

        // What is still open was mended by nobody
        expect(bugs.filter(({fix, mended, mender}) => mended === null && (fix || mender))).toEqual([]);
        expect(bugs.map(({found}) => found)).toEqual(bugs.map(({found}) => found).sort())
    });

    test('cuts the bowl with the longest wait first, and lets the seams grow with the wait', () => {
        const rows = [
                  {found: '2026-01-01T00:00Z', id: 1, mended: '2026-01-01T00:05Z'},
                  {found: '2026-02-01T00:00Z', id: 2, mended: '2026-03-01T00:00Z'},
                  {found: '2026-07-02T12:00Z', id: 3, mended: '2026-07-03T12:00Z'},
                  {found: '2026-12-01T00:00Z', id: 4, mended: null},
                  {found: '2026-12-30T00:00Z', id: 5, mended: '2026-12-30T06:00Z'}
              ],
              {cuts, days, end, year} = Bugs.createCuts(rows, '2026-12-31T00:00Z'),
              by                      = id => cuts.find(cut => cut.id === id);

        expect([days, end, year]).toEqual([365, 364, 2026]);
        expect(cuts.map(({id}) => id)).toEqual([4, 2, 3, 5, 1]);
        expect([2, 3, 5, 1].map(id => by(id).width)).toEqual([2, 3, 5, 1].map(id => by(id).width).sort((a, b) => b - a));
        expect(new Set(cuts.map(({width}) => width)).size).toBe(5);

        // The middle of the year faces the other side
        expect(by(1).turn).toBe(0);
        expect(by(3).turn).toBeCloseTo(Math.PI, 9);
        expect([by(3).found, by(3).mended, by(4).mended]).toEqual([182.5, 183.5, null])
    });

    test('gives an open bug a crack that can be found, however young it is', () => {
        const at     = '2026-12-25T12:00Z',
              rows   = [{found: at, id: 1, mended: null}, {found: '2026-12-25T11:00Z', id: 2, mended: at}],
              {cuts} = Bugs.createCuts(rows, at),
              [a, b] = [1, 2].map(id => cuts.find(cut => cut.id === id).width);

        expect(a).toBeGreaterThan(b * 2)
    });

    test('knows how long a leap year is', () => {
        expect(Bugs.createCuts([{found: '2028-12-31T00:00Z', id: 1, mended: null}], '2028-12-31T12:00Z')).toMatchObject({days: 366, end: 365.5, year: 2028})
    });

    test('keeps the hour of the count, and finds bugs by every word one types', () => {
        const store = Neo.create(Bugs, {autoLoad: false});

        store.set({data: store.readResponse(file).items, isLoaded: true});

        expect(store.asOf).toBe(file.asOf);
        expect(store.count).toBe(file.bugs.length);

        const {finder, id, title} = file.bugs[1000],
              ids                 = words => store.search(words).map(row => row.id);

        expect(ids(`#${id}`)).toContain(id);
        expect(ids(title.toUpperCase())).toContain(id);
        expect(ids(` ${finder}   ${title.split(' ').at(-1)} `)).toContain(id);
        expect(ids('grid').length).toBeGreaterThan(ids('grid scroll').length);
        expect(ids('grid scroll').length).toBeGreaterThan(0);
        expect(ids('there is no such bug')).toEqual([]);

        // Who isn't named is nobody, and not somebody called null
        expect(ids('null')).toEqual(file.bugs.filter(({title}) => title.toLowerCase().includes('null')).map(row => row.id));

        store.destroy()
    });
});
