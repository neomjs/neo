/**
 * @file test/playwright/unit/examples/worker/solarSystem/SolarGeometry.spec.mjs
 * @summary Holds the solar-system layout to its contract: true distances are linear, visible distances fit one
 * window, a body crossing a window border lands in both windows and never twice.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'SolarSystemGeometryTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Orbit          from '../../../../../../examples/worker/solarSystem/Orbit.mjs';
import SolarGeometry  from '../../../../../../examples/worker/solarSystem/SolarGeometry.mjs';

test.describe('Neo.examples.worker.solarSystem.SolarGeometry', () => {
    test('keeps true distances linear and fits Neptune in the visible mode', () => {
        expect(SolarGeometry.distancePixels(1, 'true')).toBe(SolarGeometry.trueScale);
        expect(SolarGeometry.distancePixels(30, 'true')).toBe(SolarGeometry.trueScale * 30);

        const scale = SolarGeometry.visibleScaleFor({height: 700, width: 1000}),
            neptune = SolarGeometry.distancePixels(30.07, 'visible', scale);

        expect(scale).toBeGreaterThan(0);
        expect(neptune).toBeLessThanOrEqual(Math.min(700, 1000) / 2);
        expect(SolarGeometry.distancePixels(1, 'visible', scale)).toBeLessThan(neptune)
    });

    test('places the Sun first and every planet at its orbital radius around it', () => {
        const sun     = {x: 520, y: 360},
            positions = SolarGeometry.positions(Orbit.bodies, 2459204.5, {scaleMode: 'visible', sun, visibleScale: 40}),
            byId      = new Map(positions.map(body => [body.id, body])),
            earth     = Orbit.position(Orbit.bodies.find(body => body.id === 'earth'), 2459204.5),
            earthDesk = byId.get('earth');

        expect(positions).toHaveLength(9);
        expect(positions[0]).toMatchObject({id: 'sun', name: 'Sun', x: sun.x, y: sun.y});
        expect(positions.map(body => body.id)).toEqual(['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);

        const expected = SolarGeometry.screenPoint(earth, {scaleMode: 'visible', sun, visibleScale: 40});

        expect(earthDesk.x).toBeCloseTo(expected.x, 10);
        expect(earthDesk.y).toBeCloseTo(expected.y, 10)
    });

    test('draws Jupiter\'s four large moons as circles around Jupiter', () => {
        const center = {x: 500, y: 300},
            moons    = SolarGeometry.moons(2459204.5, center);

        expect(moons.map(moon => moon.name)).toEqual(['Io', 'Europa', 'Ganymede', 'Callisto']);

        moons.forEach(moon => {
            expect(Math.hypot(moon.x - center.x, moon.y - center.y)).toBeCloseTo(moon.orbitRadius, 10)
        })
    });

    test('a body crossing a border between two windows is in both, in one window once, and in none off the desk', () => {
        const left  = {canvasId: 'left',  viewRect: {height: 400, width: 500, x: 0,   y: 0}, windowId: 'a'},
            right   = {canvasId: 'right', viewRect: {height: 400, width: 500, x: 500, y: 0}, windowId: 'b'},
            overlap = {canvasId: 'overlap', viewRect: {height: 400, width: 500, x: 300, y: 0}, windowId: 'c'},
            views   = [left, right, overlap];

        // A planet of radius 10 centred on the seam x=500: its circle is in the left and right windows, and overlap.
        const crossing = SolarGeometry.bodyRect({x: 500, y: 200}, 10);

        expect(SolarGeometry.windowsForBody(crossing, views).map(view => view.canvasId)).toEqual(['left', 'right', 'overlap']);

        // Inside only the left half: one window.
        const inside = SolarGeometry.bodyRect({x: 480, y: 200}, 10);

        expect(SolarGeometry.windowsForBody(inside, [left, right]).map(view => view.canvasId)).toEqual(['left']);

        const rightOnly = SolarGeometry.bodyRect({x: 520, y: 200}, 10);

        expect(SolarGeometry.windowsForBody(rightOnly, [left, right]).map(view => view.canvasId)).toEqual(['right']);

        // Beyond the desk: no window.
        expect(SolarGeometry.windowsForBody(SolarGeometry.bodyRect({x: 1500, y: 200}, 10), views)).toEqual([]);

        // A duplicate registration of the same canvas is never returned twice.
        expect(SolarGeometry.windowsForBody(crossing, [left, left]).map(view => view.canvasId)).toEqual(['left'])
    });

    test('picks the nearest body under a desk position, ignoring empty ground', () => {
        const positions = [
            {id: 'sun', x: 0, y: 0, radius: 16},
            {id: 'mercury', x: 60, y: 0, radius: 4},
            {id: 'venus', x: 100, y: 0, radius: 6}
        ];

        expect(SolarGeometry.pick({positions, x: 61, y: 2})).toBe('mercury');
        expect(SolarGeometry.pick({positions, x: 500, y: 500})).toBeNull();
        expect(SolarGeometry.pick({positions, x: 0, y: 0})).toBe('sun')
    })
});
