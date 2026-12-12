import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'GravityDeskWindowsTest'}});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import CanvasBase      from '../../../../src/canvas/Base.mjs';
import DeskCoordinator from '../../../../examples/worker/gravityDesk/DeskCoordinator.mjs';
import DeskRenderer    from '../../../../examples/worker/gravityDesk/canvas/DeskRenderer.mjs';
import DeskWorld       from '../../../../examples/worker/gravityDesk/canvas/DeskWorld.mjs';

const star = {role: 'star', windowId: 'a', rect: {x: -500, y: 50, width: 400, height: 300}},
      hole = {role: 'blackHole', windowId: 'b', rect: {x: 300, y: 0, width: 400, height: 400}},
      near = {...hole, rect: {...hole.rect, x: -180}};

test.describe('Gravity Desk across windows', () => {
    let world;

    test.beforeEach(() => {
        world = Neo.create(DeskWorld)
    });

    test.afterEach(() => {
        world.destroy()
    });

    test('coordinates include the canvas offset inside the inner window rect', () => {
        expect(DeskCoordinator.viewRect({x: -240, y: 68}, {left: 12, top: 20, width: 420, height: 350}))
            .toEqual({x: -228, y: 88, width: 420, height: 350})
    });

    test('a popup covers its desktop rect while the overview fits both windows', () => {
        let camera = DeskRenderer.cameraFor(star, [star, hole]);

        expect(camera).toEqual({x: -300, y: 200, pixel: 1});
        let overview = DeskRenderer.cameraFor({...star, role: 'overview'}, [star, hole]);

        expect(overview.x).toBe(100);
        expect(overview.y).toBe(200);
        expect(overview.pixel).toBeGreaterThanOrEqual(3);

        let scope = {...star, role: 'telescope', windowId: 'c'};

        expect(DeskRenderer.cameraFor({...star, role: 'overview'}, [scope, hole]).telescope).toEqual(star.rect);
        expect(DeskRenderer.cameraFor(scope, [scope, hole])).toEqual(camera)
    });

    test('anchor centers stay fixed even for overlapping windows and negative screen coordinates', () => {
        world.sync([star, hole]);
        world.advance(.5);

        expect(world.bodies.find(b => b.type === 'star')).toMatchObject({x: -300, y: 200});
        expect(world.bodies.find(b => b.type === 'blackHole')).toMatchObject({x: 500, y: 200});

        world.sync([star, {...hole, rect: star.rect}]);
        world.advance(.2);
        expect(world.bodies.filter(b => b.pinned)).toHaveLength(2);
        expect(world.particles.every(Number.isFinite)).toBe(true)
    });

    test('moving a well changes the force on the same stellar disk and free probe', () => {
        let control = Neo.create(DeskWorld);

        try {
            world.sync([star, hole]);
            control.sync([star, hole]);
            let disk   = world.particles,
                before = disk.slice();

            world.sync([star, near]);
            expect(world.particles).toBe(disk);
            expect(disk).toEqual(before);
            expect(world.measure()).toMatchObject({separation: 320, deflection: 25});
            expect(world.snapshot().rows.find(r => r.type === 'star').eccentricity).toBeNull();
            world.advance(.75);
            control.advance(.75);
            expect(disk[2]).toBeGreaterThan(control.particles[2]);
            expect(world.bodies.find(b => !b.pinned).x).toBeGreaterThan(control.bodies.find(b => !b.pinned).x);
            expect(world.measure().transferred).toBeGreaterThan(control.measure().transferred)
        } finally {
            control.destroy()
        }
    });

    test('stellar tracers cross a 50 px gap under gravity with both windows held still', () => {
        let rect = {x: 0, y: 0, width: 330, height: 330};

        world.sync([{...star, rect}, {...hole, rect: {...rect, x: 380}}]);
        expect(world.measure()).toMatchObject({captured: 0, particles: 10000, separation: 380, transferred: 0});
        world.advance(1.5);

        let {captured, separation, transferred} = world.measure();

        expect(separation).toBe(380);
        expect(captured).toBeGreaterThan(0);
        expect(transferred).toBeGreaterThan(captured)
    });

    test('a black hole opened first keeps its disk when the star joins or leaves', () => {
        world.sync([hole]);
        world.advance(.1);
        let original = world.particles.slice();

        world.sync([hole, star]);
        expect(world.particles.slice(original.length)).toEqual(original);
        world.sync([hole]);
        expect(world.particles).toEqual(original);
        expect(world.measure()).toMatchObject({deflection: null, particles: 5000, separation: null, transferred: 0})
    });

    test('a native close drops the right surface, rejects stale geometry and ends the last clock', () => {
        let renderer = DeskRenderer,
            worker   = Neo.currentWorker,
            previous = worker.canvasWindowMap,
            views    = [{...star, canvasId: 'star-canvas'}, {...hole, canvasId: 'hole-canvas'}],
            size     = CanvasBase.instances.size;

        try {
            worker.canvasWindowMap = {};

            for (let {canvasId, windowId} of views) {
                let canvas = {width: 400, height: 300, getContext: type => type === '2d' ? {canvas} : null};

                worker.canvasWindowMap[canvasId] = {[windowId]: canvas};
                renderer.initGraph({canvasId, windowId})
            }

            renderer.setDeskState({views});
            expect(renderer.animationId).not.toBeNull();
            expect(renderer.getDeskStatus().particles).toBe(10000);
            renderer.clearGraph({canvasId: 'star-canvas', windowId: 'stale'});
            expect(renderer.surfaces.size).toBe(2);
            CanvasBase.releaseWindow('b');
            renderer.setDeskState({views});
            expect(renderer.surfaces.size).toBe(1);
            expect(renderer.views).toEqual([views[0]]);
            expect(renderer.getDeskStatus().particles).toBe(5000);
            CanvasBase.releaseCanvas('star-canvas', null, 'a');
            renderer.setDeskState({views});
            expect(renderer.surfaces.size).toBe(0);
            expect(renderer.engine).toBeNull();
            expect(renderer.animationId).toBeNull();
            expect(CanvasBase.instances.size).toBe(size)
        } finally {
            for (let view of views) {
                renderer.clearGraph(view)
            }

            worker.canvasWindowMap = previous
        }
    });

    test('observers add no forces and closing a source retains the other disk and clock', () => {
        world.sync([star]);
        world.advance(.25);
        let before = world.particles.slice();

        expect(before).toHaveLength(5000 * 4);
        world.sync([star, hole, {...star, role: 'telescope', windowId: 'c'}]);
        expect(world.particles).toHaveLength(10000 * 4);
        expect(world.particles.slice(0, before.length)).toEqual(before);
        expect(world.bodies.filter(b => b.pinned)).toHaveLength(2);
        world.advance(.25);

        let surviving = world.particles.slice(before.length);

        world.sync([hole]);
        expect(world.particles).toEqual(surviving);
        expect(world.bodies.map(b => b.type)).toEqual(['blackHole']);
        expect(world.ticks).toBe(120);
        world.sync([]);
        expect(world.bodies).toHaveLength(0);
        expect(world.particles).toBeNull()
    })
});
