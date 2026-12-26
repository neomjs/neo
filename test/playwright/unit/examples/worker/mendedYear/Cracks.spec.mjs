/**
 * @file test/playwright/unit/examples/worker/mendedYear/Cracks.spec.mjs
 * @summary Holds the crack net of the Mended Year example to what the page says about it, with all the bugs of the year: each one is a
 * crack of its own, it passes its day, it ends on another crack or on an edge, and a place on it leads back to its bug.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'MendedYearCracksTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Bowl           from '../../../../../../examples/worker/mendedYear/Bowl.mjs';
import Bugs           from '../../../../../../examples/worker/mendedYear/Bugs.mjs';
import Cracks         from '../../../../../../examples/worker/mendedYear/Cracks.mjs';

const
    fullTurn     = Math.PI * 2,
    {asOf, bugs} = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/mendedYear.json', import.meta.url), 'utf8')),
    {cuts}       = Bugs.createCuts(bugs, asOf),
    /**
     * @summary The distance between two angles.
     */
    apart        = (a, b) => Math.abs(((a - b + Math.PI) % fullTurn + fullTurn) % fullTurn - Math.PI);

test.describe('Neo.examples.worker.mendedYear.Cracks', () => {
    let cracks;

    test.beforeAll(() => {
        cracks = Neo.create(Cracks, {bugs: cuts})
    });

    test.afterAll(() => {
        cracks?.destroy()
    });

    test('gives every bug its own crack, and loses nothing of the wall', () => {
        const areas = cracks.shards().map(Cracks.areaOf);

        // The first crack opens the ring, and every other one makes two shards of one
        expect(cracks.lines).toHaveLength(cuts.length);
        expect(areas).toHaveLength(cuts.length);
        expect(areas.reduce((sum, area) => sum + area, 0)).toBeCloseTo(fullTurn, 9);
        expect(Math.min(...areas)).toBeGreaterThan(0)
    });

    test('breaks every piece of the wall alike, so there are fewer cracks where there is less of it', () => {
        const ups  = cracks.lines.map(({day}) => day[1]),
              part = (from, to) => ups.filter(up => up >= from && up < to).length / (to - from);

        expect(part(.04, .24) / part(.76, .96)).toBeGreaterThan(.45);
        expect(part(.04, .24) / part(.76, .96)).toBeLessThan(.8)
    });

    test('lets the bugs that were open longest crack the wall up and down rather than along the year, close to their day', () => {
        const {length} = Bowl.trace('outside'),
              longest  = cracks.lines.slice(0, 200),
              days     = longest.map(({a, b}) => Math.abs(b[0] - a[0]) / fullTurn * 365).sort((a, b) => a - b),
              steep    = longest.filter(({a, b}) => Math.abs(b[1] - a[1]) * length > Math.abs(b[0] - a[0]) * Bowl.sample('outside', (a[1] + b[1]) / 2).radius);

        expect(steep.length).toBeGreaterThan(140);
        expect(days[100]).toBeLessThan(7)
    });

    test('lets every crack pass the day of its bug', () => {
        const off = cracks.lines.map(({day}, index) => apart(Cracks.crumple(day)[0], cuts[index].turn));

        // A ten-thousandth of a day
        expect(Math.max(...off)).toBeLessThan(fullTurn / 365 / 1e4)
    });

    test('ends every crack on an older one or on an edge, and names it', () => {
        const [first, ...others] = cracks.lines,
              loose              = [];

        expect([first.a[1], first.b[1], first.on]).toEqual([0, 1, [-1, -2]]);

        others.forEach(({a, b, on}, i) => [a, b].forEach(([turn, up], end) => {
            const name = on[end];

            // The foot, or the rim
            if (name < 0) {
                Math.abs(up - (name === -1 ? 0 : 1)) < 1e-9 || loose.push([i + 1, name])
            } else {
                const {a: from, b: to} = cracks.lines[name],
                      isOn             = [0, fullTurn].some(lap => {
                          const [x, y] = [to[0] - from[0], to[1] - from[1]],
                                [u, v] = [turn - from[0] - lap, up - from[1]],
                                size   = Math.hypot(x, y),
                                part   = (u * x + v * y) / size ** 2;

                          return part > -1e-6 && part < 1 + 1e-6 && Math.abs(u * y - v * x) / size < 1e-7
                      });

                name <= i && isOn || loose.push([i + 1, name])
            }
        }));

        expect(loose).toEqual([])
    });

    test('finds the bug under any place on its crack, at both ends of the year as well', () => {
        const missed = cuts.filter((cut, index) => {
            const {a, b} = cracks.lines[index];

            return [.3, .5, .7].some(part => {
                const [turn, up] = Cracks.crumple(a.map((value, axis) => value + (b[axis] - value) * part)),
                      found      = cracks.nearest({turn, up});

                // Where the net is dense, another seam may run within a hair of this one
                return found.index !== index && found.distance > 1e-6
            })
        });

        expect(missed).toEqual([])
    });

    test('leaves out the cracks that are not there yet', () => {
        const [turn, up] = Cracks.crumple(cracks.lines[900].day),
              found      = cracks.nearest({turn, up}, index => index < 900);

        expect(found.index).toBeLessThan(900);
        expect(cracks.nearest({turn, up}, () => false)).toBeNull()
    });

    test('crumples the wall without folding it, and smooths it again', () => {
        const random = Cracks.randomOf(7);

        for (let i = 0; i < 300; i++) {
            const place = [random() * fullTurn, random()],
                  back  = Cracks.crumple(Cracks.smooth(place));

            expect(Math.hypot(back[0] - place[0], back[1] - place[1])).toBeLessThan(1e-7);

            // Nothing leaves the wall, and one turn further on it's the same wall
            expect(Cracks.crumple([place[0], 0])[1]).toBe(0);
            expect(Cracks.crumple([place[0], 1])[1]).toBeCloseTo(1, 12);
            expect(Cracks.crumple([place[0] + fullTurn, place[1]])[0] - fullTurn).toBeCloseTo(Cracks.crumple(place)[0], 9)
        }
    });

    test('breaks the same bowl in the same way for everybody', () => {
        const again = Neo.create(Cracks, {bugs: cuts.slice(0, 400)});

        expect(again.lines).toEqual(cracks.lines.slice(0, 400));
        again.destroy()
    });

    test('walks along a crack from end to end in short steps', () => {
        for (const index of [0, 5, 60, 1500]) {
            const {a, b} = cracks.lines[index],
                  path   = cracks.pathOf(index);

            expect(path[0]).toEqual(Cracks.crumple(a));
            expect(path.at(-1)[0]).toBeCloseTo(Cracks.crumple(b)[0], 9);
            expect(Math.max(...path.slice(1).map(([turn, up], i) => Math.hypot(turn - path[i][0], up - path[i][1])))).toBeLessThan(.04)
        }
    });

    test('has no crack before it has bugs', () => {
        const whole = Neo.create(Cracks);

        expect([whole.lines, whole.shards(), whole.nearest({turn: 1, up: .5})]).toEqual([[], [], null]);
        whole.destroy()
    });
});
