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

    test('moving a popup cannot pan or zoom the main window out of desktop coordinates', () => {
        let renderer = DeskRenderer,
            main     = {...star, role: 'overview', canvasId: 'desk'},
            popup    = {...hole, canvasId: 'popup'},
            surface  = {windowId: main.windowId};

        try {
            renderer.engine = world;
            renderer.surfaces.set(main.canvasId, surface);
            renderer.surfaces.set(popup.canvasId, {windowId: popup.windowId});

            for (let views of [[main, popup], [main, {...popup, rect: near.rect}], [main]]) {
                renderer.setDeskState({views});
                expect(surface.camera).toEqual({x: -300, y: 200, pixel: 1})
            }
        } finally {
            renderer.stop();
            renderer.surfaces.clear();
            renderer.set({engine: null, views: []})
        }
    });

    test('a covered popup reuses the matching pixels until it leaves the main view', () => {
        let renderer = DeskRenderer,
            original = renderer.surfaces,
            calls    = [],
            canvas   = {width: 1000, height: 600},
            main     = {canRender: true, canvas, draw: () => calls.push('main')},
            popup    = {
                canRender: true,
                canvas   : {width: 400, height: 300},
                context  : {globalAlpha: .4, setTransform() {}, drawImage: (...args) => calls.push(args)},
                draw     : () => calls.push('popup')
            };

        try {
            renderer.surfaces = new Map([['main', main], ['popup', popup]]);
            renderer.views = [
                {...star, canvasId: 'popup'},
                {role: 'overview', canvasId: 'main', rect: {x: -600, y: 25, width: 1000, height: 600}}
            ];
            renderer.drawViews();
            expect(calls).toEqual(['main', [canvas, 100, 25, 400, 300, 0, 0, 400, 300]]);
            expect(popup.context.globalAlpha).toBe(1);

            calls.length = 0;
            renderer.views[0] = {...hole, canvasId: 'popup'};
            renderer.drawViews();
            expect(calls).toEqual(['main', 'popup']);

            calls.length = 0;
            main.canRender = false;
            renderer.views[0] = {...star, canvasId: 'popup'};
            renderer.drawViews();
            expect(calls).toEqual(['popup'])
        } finally {
            renderer.set({surfaces: original, views: []})
        }
    });

    test('a launcher click raises only this desk and never reloads a live window when focus is denied', async () => {
        let {windows}                                = DeskCoordinator,
            {getWindowData, windowFocus, windowOpen} = Neo.Main,
            calls                                    = [],
            owner                                    = {
                id      : 'root',
                deskRole: 'overview',
                getTheme: () => 'dark',
                names   : new Set(['root-star', 'root-planet']),
                ownerId : 'own',
                windowId: 'own'
            };

        try {
            windows.set('own', owner);
            windows.set('a', {ownerId: 'own', deskRole: 'star'});
            windows.set('b', {ownerId: 'own', deskRole: 'planet'});
            windows.set('c', {ownerId: 'another', deskRole: 'telescope'});
            Neo.Main.getWindowData = async () => ({screen: {availWidth: 1400, availHeight: 900, availLeft: 0, availTop: 0}});
            Neo.Main.windowFocus = async ({windowName}) => {
                calls.push('focus ' + windowName);
                return false
            };
            Neo.Main.windowOpen = async ({windowName}) => {
                calls.push('open ' + windowName);
                return true
            };

            await DeskCoordinator.open(owner, 'blackHole');
            expect(calls).toEqual(['focus root-star', 'focus root-planet', 'open root-blackHole']);

            calls.length = 0;
            await DeskCoordinator.open(owner, 'star');
            expect(calls).toEqual(['focus root-planet', 'focus root-star'])
        } finally {
            windows.clear();
            Object.assign(Neo.Main, {getWindowData, windowFocus, windowOpen})
        }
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
        let probe = world.bodies.find(body => !body.pinned);

        expect(probe).toBeDefined();
        world.advance(.1);
        expect(probe.y).toBeGreaterThan(200);
        let original = world.particles.slice();

        world.sync([hole, star]);
        expect(world.bodies.filter(body => !body.pinned)).toEqual([probe]);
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
