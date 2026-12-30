/**
 * @file test/playwright/unit/examples/worker/solarSystem/Orbit.spec.mjs
 * @summary Holds the solar-system ephemeris to NASA JPL's approximate orbital elements: heliocentric longitudes of all
 * eight planets on five dates within the errors JPL states for the method, and the Jupiter-Saturn conjunction of
 * 21 December 2020.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'SolarSystemOrbitTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Orbit          from '../../../../../../examples/worker/solarSystem/Orbit.mjs';

// JPL Horizons (Sun-centred, 500@10, J2000 ecliptic, geometric, no aberrations) heliocentric ecliptic longitude in
// degrees at 1901-01-01, 1933-01-01, 1985-01-01, 2013-07-01 and 2029-01-01 00:00 TDB.
const reference = {
    mercury: [242.318605, 206.818976, 176.259234, 262.638583, 22.950873],
    venus  : [210.559469, 216.269215, 43.981689, 160.037696, 233.346569],
    earth  : [101.291948, 101.079588, 100.733089, 279.149037, 100.447468],
    mars   : [131.366843, 135.534518, 10.239130, 69.365316, 147.931913],
    jupiter: [264.769212, 164.116750, 293.753587, 89.320112, 194.480033],
    saturn : [278.873080, 307.272320, 230.868512, 220.024108, 39.649144],
    uranus : [254.415505,  23.172945, 254.328536,  9.315105, 72.126549],
    neptune: [ 89.297797, 159.399232, 271.412821, 333.423744,  7.630999]
};

// Nominal error in heliocentric longitude, in arc seconds, from JPL's accuracy table for 1800 AD - 2050 AD:
// Mercury 15, Venus 20, EM Bary 20, Mars 40, Jupiter 400, Saturn 600, Uranus 50, Neptune 10.
const errorArcSeconds = {
    earth: 20, jupiter: 400, mars: 40, mercury: 15, neptune: 10, saturn: 600, uranus: 50, venus: 20
};

const dates = [[1901, 1, 1], [1933, 1, 1], [1985, 1, 1], [2013, 7, 1], [2029, 1, 1]];

/**
 * @param {Number} a
 * @param {Number} b
 * @returns {Number} Signed shortest angle from b to a, in degrees
 */
function deltaDegrees(a, b) {
    return (a - b + 540) % 360 - 180
}

/**
 * @param {Object} body Row from Orbit.bodies
 * @param {Number} jd Julian Day
 * @returns {Number} Heliocentric ecliptic longitude in degrees, 0..360
 */
function longitude(body, jd) {
    const [x, y] = Orbit.position(body, jd);

    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
}

test.describe('Neo.examples.worker.solarSystem.Orbit', () => {
    test('all eight planets match JPL Horizons longitudes on five dates within the method error', () => {
        const jds = dates.map(([year, month, day]) => Orbit.julianDay(new Date(Date.UTC(year, month - 1, day))));

        Orbit.bodies.forEach(body => {
            const expectedList = reference[body.id];

            expect(expectedList, body.id).toBeTruthy();

            jds.forEach((jd, index) => {
                const arcSeconds = Math.abs(deltaDegrees(longitude(body, jd), expectedList[index])) * 3600;

                expect(arcSeconds, `${body.id} ${dates[index].join('-')}`).toBeLessThanOrEqual(errorArcSeconds[body.id])
            })
        })
    });

    test('finds the Jupiter-Saturn great conjunction on 21 December 2020 within half a degree', () => {
        const jd       = Orbit.julianDay(new Date(Date.UTC(2020, 11, 21))),
            jupiter    = Orbit.bodies.find(body => body.id === 'jupiter'),
            saturn     = Orbit.bodies.find(body => body.id === 'saturn'),
            earth      = Orbit.bodies.find(body => body.id === 'earth'),
            separation = Orbit.separation(
                Orbit.vectorBetween(Orbit.position(jupiter, jd), Orbit.position(earth, jd)),
                Orbit.vectorBetween(Orbit.position(saturn, jd), Orbit.position(earth, jd))
            );

        // In truth about a tenth of a degree; the method's own error for the two explains the rest.
        expect(separation).toBeLessThan(0.5);
        expect(separation).toBeGreaterThan(0.05)
    });

    test('solves Kepler\'s equation and returns heliocentric positions in AU', () => {
        const jd = 2459204.5;

        Orbit.bodies.forEach(body => {
            const position = Orbit.position(body, jd),
                {a}        = body;

            expect(position).toHaveLength(3);
            expect(Orbit.distance(position), body.id).toBeGreaterThan(a * (1 - body.e) - 0.5);
            expect(Orbit.distance(position), body.id).toBeLessThan(a * (1 + body.e) + 0.5)
        });

        // Eccentric anomaly is the solution of E - e sin E = M.
        const E = Orbit.eccentricAnomaly(1.2, 0.4);

        expect(E - 0.4 * Math.sin(E)).toBeCloseTo(1.2, 12)
    });

    test('samples a closed orbit and measures distances and light time', () => {
        const body = Orbit.bodies.find(item => item.id === 'jupiter'),
            path   = Orbit.orbitPath(body, 2451545);

        expect(path).toHaveLength(181);
        path[0].forEach((value, index) => expect(path.at(-1)[index]).toBeCloseTo(value, 10));

        // One AU of light takes 499.004783836 seconds (IAU 2012 definition and the speed of light).
        expect(Orbit.lightSeconds(1)).toBeCloseTo(499.0048, 3);

        // The Sun's light to Earth is about 8.3 minutes.
        expect(Orbit.formatDuration(Orbit.lightSeconds(1))).toBe('8.3 minutes')
    });

    test('converts between JavaScript dates and Julian Days, and adds calendar steps across month/year edges', () => {
        const epoch = new Date(Date.UTC(2000, 0, 1, 12));

        expect(Orbit.julianDay(epoch)).toBe(2451545.0);
        expect(Orbit.dateFromJulianDay(2451545.0).toISOString()).toBe('2000-01-01T12:00:00.000Z');

        const endOfJanuary = Orbit.julianDay(new Date(Date.UTC(2020, 0, 31, 12)));

        expect(Orbit.formatJulianDay(Orbit.addMonths(endOfJanuary, 1))).toBe('29 February 2020');
        expect(Orbit.formatJulianDay(Orbit.addMonths(endOfJanuary, 1 + 12))).toBe('28 February 2021');
        expect(Orbit.formatJulianDay(Orbit.addYears(endOfJanuary, 1))).toBe('31 January 2021')
    })
});
