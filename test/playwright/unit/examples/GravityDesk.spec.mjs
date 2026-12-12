import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'GravityDeskTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import PhysicsEngine  from '../../../../examples/worker/gravityDesk/canvas/PhysicsEngine.mjs';
import SpaceRenderer  from '../../../../examples/worker/gravityDesk/canvas/SpaceRenderer.mjs';

/**
 * @summary Independent kinetic + Plummer potential energy in the example's units.
 * @param {Object[]} bodies
 * @returns {Number}
 */
function energy(bodies) {
    let total = 0;

    for (let [i, a] of bodies.entries()) {
        total += a.mass * (a.vx ** 2 + a.vy ** 2) / 2;

        for (let b of bodies.slice(i + 1)) {
            total -= 1000 * a.mass * b.mass / Math.hypot(a.x - b.x, a.y - b.y, 12)
        }
    }

    return total
}

test.describe('Gravity Desk orbital dynamics', () => {
    let engine;

    test.beforeEach(() => {
        engine = Neo.create(PhysicsEngine)
    });

    test.afterEach(() => {
        engine.destroy()
    });

    test('an eccentric binary retains energy and momentum over hundreds of orbits', () => {
        engine.addBody({type: 'star', mass: 2000, x: -60, y: 0, vx: 0, vy: -72});
        engine.addBody({type: 'star', mass: 2000, x:  60, y: 0, vx: 0, vy:  72});

        let initial = energy(engine.bodies),
            worst   = 0;

        for (let i = 0; i < 3600; i++) {
            engine.advance(0.25);
            worst = Math.max(worst, Math.abs(energy(engine.bodies) / initial - 1))
        }

        let [a, b] = engine.bodies;

        expect(worst).toBeLessThan(0.0001);
        expect(a.vx + b.vx).toBeCloseTo(0, 9);
        expect(a.vy + b.vy).toBeCloseTo(0, 9);
        expect(Math.abs(a.y)).toBeGreaterThan(1)
    });

    test('the opening orbits stay bound and repeat across frame rates and trail wraparound', () => {
        engine.reset();
        let initial = energy(engine.bodies),
            count   = engine.bodies.length,
            trail   = engine.bodies[1].trail,
            start   = trail.slice();

        for (let i = 0; i < 3600; i++) {
            engine.advance(1 / 30)
        }

        expect(engine.bodies).toHaveLength(count);
        expect(Math.abs(energy(engine.bodies) / initial - 1)).toBeLessThan(0.0001);
        expect(engine.bodies[1].trail).toBe(trail);
        expect(trail).not.toEqual(start);

        let result = engine.bodies.map(({x, y}) => [x, y]);

        engine.reset();
        for (let i = 0; i < 7200; i++) {
            engine.advance(1 / 60)
        }
        expect(engine.bodies.map(({x, y}) => [x, y])).toEqual(result)
    });

    test('coincident bodies merge without a singularity and carry their combined momentum', () => {
        engine.addBody({type: 'planet', mass: 2, x: 1, y: 5, vx: 20, vy: -8});
        engine.addBody({type: 'star', mass: 6, x: 1, y: 5, vx: 4, vy: 4});
        engine.advance(0.25);

        expect(engine.bodies).toHaveLength(1);
        expect(engine.bodies[0]).toMatchObject({type: 'star', mass: 8, vx: 8, vy: 1});
        expect(engine.bodies[0].x).toBeCloseTo(3);
        expect(engine.bodies[0].y).toBeCloseTo(5.25)
    });

    test('the field never accepts more bodies than the renderer can display', () => {
        for (let i = 0; i < PhysicsEngine.capacity; i++) {
            engine.addBody({type: 'planet', x: i * 30, y: 0, vx: 0, vy: 0, mass: 1})
        }

        expect(engine.addBody({type: 'star', x: -100, y: 0, vx: 1, vy: 0, mass: 5})).toBeNull();
        expect(engine.bodies).toHaveLength(PhysicsEngine.capacity);
        engine.reset();
        expect(engine.bodies.length).toBeLessThan(PhysicsEngine.capacity)
    })
});

test.describe('Gravity Desk launcher', () => {
    test.beforeEach(() => {
        SpaceRenderer.configure({playing: true, speed: 1});
        SpaceRenderer.reset();
        SpaceRenderer.updateSize({height: 500, width: 1000})
    });

    test.afterEach(() => {
        SpaceRenderer.clearGraph()
    });

    test('time scale changes the step count and pause discards elapsed wall time', () => {
        let {engine} = SpaceRenderer,
            start    = engine.ticks;

        SpaceRenderer.configure({speed: 4});
        SpaceRenderer.advanceFrame(100);
        SpaceRenderer.advanceFrame(125);
        expect(engine.ticks - start).toBe(24);

        SpaceRenderer.configure({playing: false});
        SpaceRenderer.advanceFrame(175);
        expect(engine.ticks - start).toBe(24);

        SpaceRenderer.configure({playing: true, speed: 0.25});
        SpaceRenderer.advanceFrame(1000);
        SpaceRenderer.advanceFrame(1050);
        expect(engine.ticks - start).toBe(27)
    });

    test('fractional ticks accumulate and a long worker stall has bounded catch-up', () => {
        let {engine} = SpaceRenderer,
            start    = engine.ticks;

        SpaceRenderer.configure({speed: 0.25});
        for (let i = 0; i <= 100; i++) {
            SpaceRenderer.advanceFrame(i * 5)
        }

        expect(engine.ticks - start).toBe(30);
        SpaceRenderer.advanceFrame(60500);
        expect(engine.ticks - start).toBe(36)
    });

    test('portrait coordinates use the shorter side and reset cancels an active launch', () => {
        SpaceRenderer.updateSize({width: 400, height: 800, devicePixelRatio: 2});
        SpaceRenderer.updateLaunch({phase: 'start', x: 117, y: 461, deltaX: 17, deltaY: 11});
        expect(SpaceRenderer.aim).toMatchObject({x: -250, y: 125});

        SpaceRenderer.reset();
        expect(SpaceRenderer.aim).toBeNull()
    });

    for (let type of ['planet', 'star', 'blackHole']) {
        test(`placing a ${type} starts at rest until gravity acts`, () => {
            let {bodies} = SpaceRenderer.engine,
                count    = bodies.length;

            SpaceRenderer.configure({type, mass: 42, playing: false});
            SpaceRenderer.updateLaunch({phase: 'place', x: 600, y: 150});
            SpaceRenderer.advanceFrame(100);
            SpaceRenderer.advanceFrame(200);

            expect(bodies).toHaveLength(count + 1);
            expect(bodies.at(-1)).toMatchObject({type, mass: 42, x: 200, y: -200, vx: 0, vy: 0});
            expect(SpaceRenderer.aim).toBeNull();

            SpaceRenderer.configure({playing: true});
            SpaceRenderer.advanceFrame(300);
            SpaceRenderer.advanceFrame(400);
            expect(bodies.at(-1).vx).toBeLessThan(0);
            expect(bodies.at(-1).vy).toBeGreaterThan(0)
        });

        test(`preview then release one ${type} with the selected mass and velocity`, () => {
            let {bodies} = SpaceRenderer.engine,
                count    = bodies.length;

            SpaceRenderer.configure({type, mass: 42});
            SpaceRenderer.updateLaunch({phase: 'start', x: 612, y: 150, deltaX: 12, deltaY: 0});
            expect(SpaceRenderer.aim).toMatchObject({x: 200, y: -200, vx: 24, vy: 0});
            SpaceRenderer.updateLaunch({phase: 'move', x: 640, y: 130, deltaX: 40, deltaY: -20});

            expect(bodies).toHaveLength(count);
            expect(SpaceRenderer.aim).toMatchObject({x: 200, y: -200, vx: 80, vy: -40});

            SpaceRenderer.updateLaunch({phase: 'end', x: 650, y: 140, deltaX: 50, deltaY: -10});

            expect(SpaceRenderer.aim).toBeNull();
            expect(bodies).toHaveLength(count + 1);
            expect(bodies.at(-1)).toMatchObject({type, mass: 42, x: 200, y: -200, vx: 100, vy: -20})
        })
    }

    test('a tap at the pan threshold cannot also place a second body', () => {
        let {bodies} = SpaceRenderer.engine,
            count    = bodies.length;

        SpaceRenderer.updateLaunch({phase: 'start', x: 608, y: 150, deltaX: 8, deltaY: 0});
        SpaceRenderer.updateLaunch({phase: 'place', x: 608, y: 150});
        SpaceRenderer.updateLaunch({phase: 'end', x: 608, y: 150, deltaX: 8, deltaY: 0});

        expect(bodies).toHaveLength(count + 1);
        expect(bodies.at(-1)).toMatchObject({x: 200, y: -200, vx: 16, vy: 0})
    });

    test('cancelling a pan discards the preview and a later release cannot launch', () => {
        let {bodies} = SpaceRenderer.engine,
            count    = bodies.length;

        SpaceRenderer.updateLaunch({phase: 'start', x: 620, y: 150, deltaX: 20, deltaY: 0});
        expect(SpaceRenderer.aim).not.toBeNull();
        SpaceRenderer.updateLaunch({phase: 'cancel'});
        SpaceRenderer.updateLaunch({phase: 'end', x: 640, y: 130, deltaX: 40, deltaY: -20});

        expect(SpaceRenderer.aim).toBeNull();
        expect(bodies).toHaveLength(count)
    })
});
