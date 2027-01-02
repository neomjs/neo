/**
 * @file test/playwright/unit/examples/worker/northStar/Sky.spec.mjs
 * @summary Holds the sky of the north star example against numbers from elsewhere: the reference value of the ERFA library for the
 * pole, the published closest approach of Polaris, places and motions as Hipparcos measured them, and arcs worked out a second way.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'NorthStarSkyTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Sky            from '../../../../../../examples/worker/northStar/Sky.mjs';
import Stars          from '../../../../../../examples/worker/northStar/Stars.mjs';

const
    {stars} = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/stars.json', import.meta.url), 'utf8')),
    star    = name => stars.find(row => row.name === name),
    degrees = (hours, minutes, seconds) => hours + minutes / 60 + seconds / 3600;

/**
 * @summary Turns a direction around an axis by the full matrix of the rotation, not by the shortcut the sky takes.
 * @param {Number[]} direction
 * @param {Number[]} axis
 * @param {Number}   angle
 * @returns {Number[]}
 */
function turned([x, y, z], [a, b, c], angle) {
    const cos = Math.cos(angle), sin = Math.sin(angle), rest = 1 - cos;

    return [
        (cos + a * a * rest) * x     + (a * b * rest - c * sin) * y + (a * c * rest + b * sin) * z,
        (b * a * rest + c * sin) * x + (cos + b * b * rest) * y     + (b * c * rest - a * sin) * z,
        (c * a * rest - b * sin) * x + (c * b * rest + a * sin) * y + (cos + c * c * rest) * z
    ]
}

test.describe('Neo.examples.worker.northStar.Sky', () => {
    let sky;

    test.beforeEach(() => {
        sky = Neo.create(Sky, {stars})
    });

    test.afterEach(() => {
        sky.destroy()
    });

    test('puts the pole of 2501 BC where the ERFA library has it', () => {
        // t_ltpequ in erfa/src/t_erfa_c.c
        const expected = [-0.3586652560237326659, -0.1996978910771128475, 0.9118552442250819624];

        Sky.poleOfDate(-2500).forEach((value, index) => expect(Math.abs(value - expected[index])).toBeLessThan(1e-12))
    });

    test('knows the stars as Hipparcos measured them', () => {
        [
            ['Arcturus', 5340, degrees(14, 15, 39.7),     degrees(19, 10, 56),        -1.09345, -1.99940],
            ['Deneb',    7924, degrees(20, 41, 25.9),     degrees(45, 16, 49),         .00199,   .00195],
            ['Thuban',   5291, degrees(14,  4, 23.35),    degrees(64, 22, 33.062),    -.05634,   .01721],
            ['Vega',     7001, degrees(18, 36, 56.33635), degrees(38, 47,  1.2802),    .20094,   .28623]
        ].forEach(([name, id, hours, dec, pmRa, pmDec]) => {
            const row = stars.find(entry => entry.id === id);

            expect(Math.abs(row.ra  - hours * 15), name).toBeLessThan(.001);
            expect(Math.abs(row.dec - dec),        name).toBeLessThan(.001);
            expect(Math.abs(row.pmRa  - pmRa),     name).toBeLessThan(.015);
            expect(Math.abs(row.pmDec - pmDec),    name).toBeLessThan(.015)
        });

        expect(star('Vega')).toMatchObject(Sky.vega)
    });

    test('has every star of the figures', () => {
        Object.entries(Stars.figures).forEach(([name, lines]) => lines.flat().forEach(id =>
            expect(stars.some(row => row.id === id), `${name}, HR ${id}`).toBe(true)))
    });

    test('knows the name of every star it can speak of', () => {
        const told = new Map();

        for (let year = -12100; year < 13700; year += 5) {
            sky.year = year;
            told.set(sky.north.star.id, sky.north.star.name)
        }

        expect([...told].filter(([, name]) => !name)).toEqual([]);
        expect(told.size).toBeGreaterThan(15)
    });

    test('stands Vega on top, east clockwise, and the pole of today below', () => {
        const top = Sky.project(Sky.placeOf(Sky.vega, 2000)),
            east  = Sky.project(Sky.placeOf({...Sky.vega, ra: Sky.vega.ra + 15}, 2000)),
            today = Sky.project(Sky.poleAt(2026));

        expect(Math.abs(top.x)).toBeLessThan(1e-12);
        expect(top.y).toBeLessThan(0);
        expect(east.x).toBeGreaterThan(0);
        expect(today.y).toBeGreaterThan(0);

        // Against the clock: from the bottom of the ring to its right side
        expect(Sky.project(Sky.poleAt(7500)).x).toBeGreaterThan(.35);
        expect(Sky.project(Sky.poleAt(-6000)).x).toBeLessThan(-.35)
    });

    test('finds the ages of the north stars', () => {
        const passages = sky.passages({from: -12500, to: 14000}),
            year       = name => passages.filter(entry => entry.star.name === name).map(entry => entry.year),
            distance   = name => passages.find(entry => entry.star.name === name).distance;

        // Its mean place comes to +89° 32' 23" in February 2102
        expect(year('Polaris')).toEqual([2102]);
        expect(distance('Polaris')).toBeCloseTo(.4603, 2);

        expect(Math.abs(year('Thuban')[0] + 2790)).toBeLessThan(30);
        expect(distance('Thuban')).toBeLessThan(.15);

        expect(passages.at(0).star.name).toBe('Vega');
        expect(passages.at(-1).star.name).toBe('Vega');
        expect(year('Vega')).toHaveLength(2);
        expect(passages.map(entry => entry.year)).toEqual(passages.map(entry => entry.year).sort((a, b) => a - b));

        // Kochab never came close enough, and so it has no age
        expect(year('Kochab')).toEqual([])
    });

    test('a passage does not depend on the year the search begins with', () => {
        const years = [-14000, -13977, -13013].map(from => sky.passages({from, to: 15000}).map(entry => entry.year));

        expect(years[1]).toEqual(years[0]);
        expect(years[2]).toEqual(years[0])
    });

    test('says who is north, and that nobody was when Pytheas looked', () => {
        sky.year = 2026;
        expect(sky.north).toMatchObject({isNorth: true, star: {name: 'Polaris'}});

        sky.year = -319;
        expect(sky.north).toMatchObject({isNorth: false, star: {name: 'Kochab'}});
        expect(sky.north.distance).toBeGreaterThan(Sky.reach);

        // Of two close ones the brighter is north
        sky.stars = [{dec: 89, id: 1, mag: 3, ra: 0}, {dec: 86, id: 2, mag: 2, ra: 90}];
        sky.year  = 2000;
        expect(sky.north).toMatchObject({isNorth: true, star: {id: 2}});

        // A star nobody finds is not, however close it stands
        sky.stars = [{dec: 89.9, id: 3, mag: Sky.faintest + .1, ra: 0}, {dec: 80, id: 4, mag: 2, ra: 90}];
        expect(sky.north).toMatchObject({isNorth: false, star: {id: 4}})
    });

    test('lets the stars go their own ways', () => {
        const arcturus = stars.find(row => row.id === 5340),
            way        = Sky.separation(Sky.placeOf(arcturus, 2000), Sky.placeOf(arcturus, 12000));

        // 2.28 arc seconds a year for ten thousand years
        expect(way).toBeGreaterThan(6.2);
        expect(way).toBeLessThan(6.4);

        sky.year = 12000;

        const place = sky.places.subarray(stars.indexOf(arcturus) * 3);

        Sky.placeOf(arcturus, 12000).forEach((value, index) => expect(place[index]).toBeCloseTo(value, 12))
    });

    test('draws arcs on which the stars really were', () => {
        const turn = Math.PI / 3,
            misses = {begin: 0, circle: 0, end: 0, order: 0};

        // Every star at four times, so the misses are gathered and asked for once.
        [-12000, -2796, 2026, 13000].forEach(year => {
            sky.year = year;

            const arcs = sky.trace(turn);

            stars.forEach((row, index) => {
                const [x, y, middleX, middleY, radius, begin, end] = arcs.subarray(index * Sky.stride),
                    place                                          = [...sky.places.subarray(index * 3, index * 3 + 3)];
                let before = 0;

                [0, .25, .5, .75, 1].forEach(part => {
                    const point = Sky.project(turned(place, sky.pole, turn * part)),
                        angle   = Math.atan2(point.y - middleY, point.x - middleX),
                        along   = part && ((angle - begin) / (2 * Math.PI) + 2) % 1 * 2 * Math.PI;

                    misses.circle = Math.max(misses.circle, Math.abs(Math.hypot(point.x - middleX, point.y - middleY) - radius));

                    if (part === 0) {
                        misses.begin = Math.max(misses.begin, Math.hypot(point.x - x, point.y - y))
                    } else if (part === 1) {
                        misses.end = Math.max(misses.end, Math.abs(Math.sin((angle - end) / 2)))
                    }

                    along < before && misses.order++;
                    before = along
                })
            })
        });

        expect(misses.begin).toBeLessThan(1e-9);
        expect(misses.circle).toBeLessThan(1e-9);
        expect(misses.end).toBeLessThan(1e-9);
        expect(misses.order).toBe(0)
    });

    test('finds the year for a side of the picture', () => {
        for (let year = -12000; year <= 13500; year += 1500) {
            expect(Sky.yearToward(Sky.project(Sky.poleAt(year)), year + 4000)).toBeCloseTo(year, 3)
        }

        // The same side, one lap on
        const later = Sky.yearToward(Sky.project(Sky.poleAt(-10000)), 15000);

        expect(later).toBeGreaterThan(15000);
        expect(later).toBeLessThan(16500)
    })
});
