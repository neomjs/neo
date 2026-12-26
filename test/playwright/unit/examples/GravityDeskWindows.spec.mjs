import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'GravityDeskWindowsTest'}});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import CanvasBase      from '../../../../src/canvas/Base.mjs';
import DeskCoordinator from '../../../../examples/worker/gravityDesk/DeskCoordinator.mjs';
import DeskRenderer    from '../../../../examples/worker/gravityDesk/canvas/DeskRenderer.mjs';
import DeskWindow      from '../../../../examples/worker/gravityDesk/DeskWindow.mjs';
import DeskWorld       from '../../../../examples/worker/gravityDesk/canvas/DeskWorld.mjs';
import SpaceSurface    from '../../../../examples/worker/gravityDesk/canvas/SpaceSurface.mjs';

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

    test('a subclass can customize the camera and launcher without replacing the other children', () => {
        class CustomDesk extends DeskWindow {
            static config = {
                className     : 'Test.Unit.GravityDeskWindows.CustomDesk',
                cameraConfig  : {cls: ['custom-camera']},
                launcherConfig: {layout: {align: 'start'}}
            }
        }

        let {register} = DeskCoordinator,
            panel;

        try {
            DeskCoordinator.register = () => {};
            panel = Neo.create(Neo.setupClass(CustomDesk));
            expect(panel.surface.cls).toContain('custom-camera');
            expect(panel.getReference('deskLauncher').layout.align).toBe('start');
            expect(panel.getReference('deskLauncher').items[0].popupRole).toBe('star');
            expect(panel.getReference('deskGrid')).toBeFalsy()
        } finally {
            panel?.destroy();
            DeskCoordinator.register = register
        }
    });

    test('the overview guide clears on admission or Show windows without a renderer sample', async () => {
        let {getWindowData, windowOpen, windowFocus, windowClose} = Neo.Main,
            {observe}                                             = DeskCoordinator,
            panel, name;

        try {
            DeskCoordinator.observe = () => {};
            Neo.Main.getWindowData = async () => ({screen: {availLeft: 0, availTop: 0, availWidth: 1400, availHeight: 900}});
            Neo.Main.windowOpen = async data => {
                name = data.windowName;
                return false
            };
            Neo.Main.windowFocus = async () => true;
            Neo.Main.windowClose = async () => true;
            panel = Neo.create(DeskWindow, {windowId: 'desk-guide'});
            const guide = panel.getReference('deskGuide'),
                  open  = () => panel.onOpen({component: {popupRole: 'star'}});

            await open();
            expect(guide.text).toContain('Allow popups');
            DeskCoordinator.admit(panel.windowId, name);
            expect(guide.text).toBe(panel.guideText);
            await open();
            expect(guide.text).toContain('Allow popups');
            panel.onShowWindows();
            expect(guide.text).toBe(panel.guideText);
            expect(panel.getReference('deskGuide')).toBe(guide);
            panel.set({guideText: 'New instructions'});
            expect(guide.text).toBe('New instructions');
            panel.status = {separation: null, particles: 5000, byWindow: {}, rows: [{type: 'star'}]};
            expect(guide.text).toContain('Open Black Hole');
            panel.stateProvider.setData('hasVirtualViews', true);
            expect(guide.text).toContain('Drag inside');
            expect(panel.getReference('deskStatus').text).toContain('5,000')
        } finally {
            panel?.destroy();
            DeskCoordinator.observe = observe;
            Object.assign(Neo.Main, {getWindowData, windowOpen, windowFocus, windowClose})
        }
    });

    test('a late sample cannot publish into another desk or an overview reusing its id', async () => {
        let {observe, sync} = DeskCoordinator,
            pending         = Promise.withResolvers(),
            requests        = 0,
            create          = windowId => ({
                deskRole: 'overview',
                ownerId : windowId,
                windowId,
                surface : {
                    isCanvasReady: true,
                    renderer     : {getDeskStatus() {requests++; return pending.promise}}
                }
            }),
            first           = create('root'),
            replacement     = create('root'),
            other           = create('another');

        try {
            DeskCoordinator.observe = () => {};
            DeskCoordinator.sync = () => {};
            DeskCoordinator.register(first);
            DeskCoordinator.register(other);
            DeskCoordinator.cameraReady(first);
            DeskCoordinator.cameraReady(first);
            expect(requests).toBe(1);

            DeskCoordinator.register(replacement);
            DeskCoordinator.unregister(first, true);
            pending.resolve({frames: 1});
            await pending.promise;
            expect(replacement.status).toBeUndefined();
            expect(other.status).toBeUndefined();

            DeskCoordinator.publish('root', {frames: 2});
            expect(replacement.status.frames).toBe(2);
            expect(other.status).toBeUndefined()
        } finally {
            DeskCoordinator.unregister(first, true);
            DeskCoordinator.unregister(replacement, true);
            DeskCoordinator.unregister(other, true);
            Object.assign(DeskCoordinator, {observe, sync})
        }
    });

    test('a stationary planet draws on demand and a disk keeps animating after the probe is gone', () => {
        let renderer = DeskRenderer,
            draws    = 0,
            view     = {...star, role: 'planet', canvasId: 'planet'};

        try {
            renderer.engine = world;
            renderer.surfaces.set('planet', {canRender: true, draw: () => draws++});
            renderer.views = [view];
            world.sync([view]);
            renderer.render();
            expect(draws).toBe(1);
            expect(renderer.clock.animationId).toBeNull();

            world.sync([view, hole]);
            world.editBody({id: world.bodies.find(body => !body.pinned).id, remove: true});
            renderer.render();
            expect(renderer.clock.animationId).not.toBeNull()
        } finally {
            renderer.stop();
            renderer.surfaces.clear();
            renderer.set({engine: null, frames: 0, views: []})
        }
    });

    test('a populated desk schedules its first layout only after its clock exists', async () => {
        let draws = [];

        class InitialDesk extends DeskRenderer.constructor {
            static config = {
                className: 'Test.Unit.GravityDeskWindows.InitialDesk',
                singleton: false
            }

            /** @summary Records the layout that reached the granted frame. */
            render() {
                draws.push(this.views)
            }
        }

        let Desk    = Neo.setupClass(InitialDesk),
            empty   = Neo.create(Desk),
            initial = [{...star, canvasId: 'star'}],
            next    = [{...hole, canvasId: 'hole'}],
            active;

        try {
            expect(empty.clock.animationId).toBeNull();
            empty.views = initial;
            expect(empty.clock.animationId).not.toBeNull();
            empty.destroy();

            active = Neo.create(Desk, {views: initial});
            let pending = active.clock.animationId;

            expect(active.views).toEqual(initial);
            expect(pending).not.toBeNull();
            active.views = next;
            expect(active.clock.animationId).toBe(pending);

            await expect.poll(() => draws).toEqual([next]);
            expect(active.clock.animationId).toBeNull()
        } finally {
            empty.destroy();
            active?.destroy()
        }
    });

    test('a new layout reaches every camera and the next frame through the views hook', () => {
        let renderer = DeskRenderer,
            surface  = {windowId: star.windowId};

        try {
            renderer.engine = world;
            renderer.surfaces.set('star', surface);
            renderer.views = [{...star, canvasId: 'star'}];
            expect(surface.camera).toEqual(renderer.cameraFor(star));
            expect(renderer.clock.animationId).not.toBeNull()
        } finally {
            renderer.stop();
            renderer.surfaces.clear();
            renderer.set({engine: null, views: []})
        }
    });

    test('a desk surface repaints on its own theme switch through its hooks', () => {
        let renderer = DeskRenderer,
            surface  = Neo.create(SpaceSurface, {contextType: '2d', desk: renderer, engine: world});

        try {
            renderer.engine = world;
            renderer.surfaces.set('themed', surface);
            renderer.views = [{...star, canvasId: 'themed'}];
            renderer.stop();
            surface.canvasSize = {height: 300, width: 400};
            surface.setTheme({theme: 'dark'});
            expect(renderer.clock.animationId).not.toBeNull()
        } finally {
            renderer.stop();
            renderer.surfaces.clear();
            surface.destroy();
            renderer.set({engine: null, views: []})
        }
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
            renderer.views = [{...hole, canvasId: 'popup'}, renderer.views[1]];
            renderer.drawViews();
            expect(calls).toEqual(['main', 'popup']);

            calls.length = 0;
            main.canRender = false;
            renderer.views = [{...star, canvasId: 'popup'}, renderer.views[1]];
            renderer.drawViews();
            expect(calls).toEqual(['popup'])
        } finally {
            renderer.stop();
            renderer.set({surfaces: original, views: []})
        }
    });

    test('windowed hosts place three distinct bodies below the controls and inside the desk', () => {
        let desk   = {x: 380, y: 247, width: 760, height: 513},
            screen = {availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080},
            views  = ['star', 'blackHole', 'planet'].map(role => DeskCoordinator.placement({number: 1, role}, desk));

        for (let view of views) {
            expect(view.x).toBeGreaterThanOrEqual(desk.x);
            expect(view.x + view.width).toBeLessThanOrEqual(desk.x + desk.width);
            expect(view.y).toBeGreaterThanOrEqual(desk.y + 100);
            expect(view.y + view.height).toBeLessThanOrEqual(desk.y + desk.height);
            expect(view.height).toBeGreaterThanOrEqual(230)
        }

        let small = {x: 1220, y: 475, width: 586, height: 453},
            body  = DeskCoordinator.placement({number: 1, role: 'planet'}, small);

        expect(body.y + body.height + 68).toBeLessThanOrEqual(small.y + small.height);
        expect(views[1].x).toBeGreaterThan(views[0].x + views[0].width);
        expect(views[2].x).toBeGreaterThan(views[1].x + views[1].width);
        expect(DeskCoordinator.windowFeatures(views[2], screen)).toContain('left=' + views[2].x)
    });

    test('masked popup origins get independent positions without displacing real overlaps', () => {
        let main  = {outerRect: {x: 5, y: 8}, innerRect: {x: 7, y: 11, width: 1080, height: 700}},
            panel = {popup: {number: 1, role: 'star'}},
            other = {popup: {number: 1, role: 'blackHole'}},
            rect  = {x: 7, y: 11, width: 320, height: 315},
            a     = DeskWindow.prototype.cameraRect.call(panel, {main, frame: main, rect}),
            b     = DeskWindow.prototype.cameraRect.call(other, {main, frame: main, rect});

        expect(b.x - a.x).toBeGreaterThan(280);
        expect(a.width).toBe(rect.width);
        expect(a.height).toBe(rect.height);

        main.innerRect.width = 720;
        expect(DeskWindow.prototype.cameraRect.call(panel, {main, frame: main, rect})).toEqual(a);
        panel.virtualCenter.x += 36;
        expect(DeskWindow.prototype.cameraRect.call(panel, {main, frame: main, rect}).x).toBe(a.x + 36);

        let frame = {outerRect: {x: 720, y: 320}};

        expect(DeskWindow.prototype.cameraRect.call(panel, {main, frame, rect})).toEqual(rect);
        expect(DeskWindow.prototype.cameraRect.call(panel, {main, frame: main, rect})).toEqual(rect)
    });

    test('in-window gestures use cumulative deltas and cancel only the current virtual move', () => {
        let panel = {virtualCenter: {x: 359, y: 150}},
            drag  = (phase, deltaX, gestureId=1) => DeskWindow.prototype.onCameraPan.call(panel, {phase, gestureId, deltaX, deltaY: 0});

        drag('start', -10);
        drag('move', -50);
        drag('end', -90);
        expect(panel.virtualCenter).toEqual({x: 269, y: 150});
        drag('start', 20, 2);
        drag('end', 100);
        expect(panel.virtualCenter.x).toBe(289);
        drag('cancel', 0, 2);
        expect(panel.virtualCenter.x).toBe(269);

        panel.virtualCenter = null;
        drag('start', 20, 3);
        expect(panel.panStart).toBeNull()
    });

    test('body launches reserve distinct names, while a live observer is focused without a reload', async () => {
        let {windows}                                = DeskCoordinator,
            {getWindowData, windowFocus, windowOpen} = Neo.Main,
            calls                                    = [],
            owner                                    = {
                id           : 'root',
                deskRole     : 'overview',
                getTheme     : () => 'dark',
                stateProvider: {setData() {}},
                ownerId      : 'own',
                windowId     : 'own'
            };

        try {
            DeskCoordinator.desks.set('own', {owner, request: 0, popups: new Map()});
            const desk = DeskCoordinator.desks.get('own');
            windows.set('own', owner);
            windows.set('c', {ownerId: 'another', deskRole: 'telescope'});
            Neo.Main.getWindowData = async () => ({screen: {availWidth: 1400, availHeight: 900, availLeft: 0, availTop: 0}});
            Neo.Main.windowFocus = async ({windowName}) => {
                calls.push('focus ' + windowName);
                return false
            };
            Neo.Main.windowOpen = async ({windowName, useTotalHeight}) => {
                expect(useTotalHeight).toBe(false);
                calls.push('open ' + windowName);
                return true
            };

            await Promise.all([DeskCoordinator.open(owner, 'star'), DeskCoordinator.open(owner, 'star')]);
            expect(calls).toEqual(['open root-star-1', 'open root-star-2']);
            expect(desk.popups.size).toBe(2);

            for (let popup of desk.popups.values()) {
                windows.set(popup.windowName, {ownerId: 'own', deskRole: popup.role, popup})
            }

            await DeskCoordinator.open(owner, 'telescope');
            calls.length = 0;
            await DeskCoordinator.open(owner, 'telescope');
            expect(calls).toEqual(['focus root-star-1', 'focus root-star-2', 'focus root-telescope-1']);

            Neo.Main.windowOpen = async data => {
                expect(data.launchPage).toBe('./resources/popup.html');
                return false
            };
            expect(await DeskCoordinator.open(owner, 'star')).toContain('Allow popups');
            expect(desk.popups.size).toBe(3);
            expect(DeskCoordinator.admit('own', 'root-star-4')).toBeUndefined();
            expect(DeskCoordinator.admit('own', 'root-star-3').label).toBe('Star 3');
            expect(desk.popups.size).toBe(4);
            expect(desk.blockedPopup).toBeNull();

            const slow = Promise.withResolvers();
            Neo.Main.windowOpen = async ({windowName}) => windowName === 'root-star-4' ? slow.promise : false;
            const old = DeskCoordinator.open(owner, 'star');
            await DeskCoordinator.open(owner, 'star');
            slow.resolve(false);
            await old;
            expect(DeskCoordinator.admit('own', 'root-star-4')).toBeUndefined();
            expect(DeskCoordinator.admit('own', 'root-star-5').label).toBe('Star 5')
        } finally {
            windows.clear();
            DeskCoordinator.desks.delete('own');
            Object.assign(Neo.Main, {getWindowData, windowFocus, windowOpen})
        }
    });

    test('leaving the desk closes the opener’s group once, including pending launches', () => {
        let {windowClose}      = Neo.Main,
            {observe, windows} = DeskCoordinator,
            calls              = [],
            owner              = {windowId: 'own', ownerId: 'own', deskRole: 'overview'},
            peer               = {windowId: 'other', ownerId: 'other'};

        try {
            Neo.Main.windowClose = async ({windowId, names}) => calls.push([windowId, names]);
            DeskCoordinator.observe = () => {};
            DeskCoordinator.register(owner);
            const desk = DeskCoordinator.desks.get('own');
            desk.popups.set('pending', {});
            windows.set('other', peer);

            for (let windowId of ['a', 'b', 'table']) {
                windows.set(windowId, {windowId, ownerId: 'own', endSession: () => calls.push(windowId)})
            }

            DeskCoordinator.unregister(owner);
            DeskCoordinator.unregister(owner, true);
            expect(calls).toEqual(['a', 'b', 'table', ['own', ['pending']]]);
            expect([...windows.values()]).toEqual([peer]);
            expect(desk.popups.size).toBe(0)
        } finally {
            windows.clear();
            DeskCoordinator.observe = observe;
            Neo.Main.windowClose = windowClose
        }
    });

    test('a reload retains the handle, while a real close releases only the matching instance', async () => {
        let {windowNativeIsClosed, windowNativeReleaseClosed} = Neo.Main,
            popup                                             = {windowName: 'root-star-1', nativeHandleKey: 'first'},
            desk                                              = {owner: {windowId: 'root'}, popups: new Map([[popup.windowName, popup]])},
            calls                                             = [];

        try {
            Neo.Main.windowNativeIsClosed = async () => false;
            Neo.Main.windowNativeReleaseClosed = async data => calls.push(data);
            await DeskCoordinator.releasePopup(desk, popup);
            expect(desk.popups.size).toBe(1);
            expect(calls).toEqual([]);

            Neo.Main.windowNativeIsClosed = async () => true;
            await DeskCoordinator.releasePopup(desk, popup);
            expect(desk.popups.size).toBe(0);
            expect(calls).toEqual([{windowId: 'root', windowName: 'root-star-1', nativeHandleKey: 'first'}]);

            desk.popups.set(popup.windowName, {...popup, nativeHandleKey: 'second'});
            await DeskCoordinator.releasePopup(desk, popup);
            expect(desk.popups.get(popup.windowName).nativeHandleKey).toBe('second')
        } finally {
            Object.assign(Neo.Main, {windowNativeIsClosed, windowNativeReleaseClosed})
        }
    });

    test('a small desk honors the subclass disk split and prioritizes windows over a probe', () => {
        class SmallDesk extends DeskWorld {
            static capacity      = 2
            static particleCount = 8

            static config = {className: 'Test.Unit.GravityDeskWindows.SmallDesk'}
        }

        let desk = Neo.create(Neo.setupClass(SmallDesk));

        try {
            desk.sync([star]);
            expect(desk.particles).toHaveLength(4 * 4);
            desk.advance(.1);
            expect(desk.energy0).not.toBeNull();
            desk.sync([star, hole]);
            expect(desk.bodies.map(body => body.type)).toEqual(['star', 'blackHole']);
            expect(desk.energy0).toBeNull();
            expect(desk.particles).toHaveLength(8 * 4);
            expect(desk.warmStart).toBe(4);
            desk.sync([]);
            desk.sync([star, hole]);
            expect(desk.bodies).toHaveLength(2)
        } finally {
            desk.destroy()
        }
    });

    test('several stars and holes divide a bounded disk budget and retain the surviving trajectories', () => {
        let twin  = {...star, label: 'Star 2', windowId: 'c', rect: {...star.rect, x: 1200}},
            other = {...hole, label: 'Black Hole 2', windowId: 'd', rect: {...hole.rect, x: 1800}},
            rogue = {...hole, role: 'planet', windowId: 'e'},
            views = [star, hole, twin, other, rogue, {...rogue, label: 'Rogue Planet 2', windowId: 'f'}];

        world.sync(views);
        expect(world.bodies.filter(b => b.pinned)).toHaveLength(6);
        expect(world.disks.map(b => b.host)).toEqual(['a', 'c', 'b', 'd']);
        expect(world.disks.map(b => b.name)).toEqual(['Star', 'Star 2', 'Black Hole', 'Black Hole 2']);
        expect(world.particles).toHaveLength(40000);
        expect(world.warmStart).toBe(5000);

        for (let [i, body] of world.disks.entries()) {
            let start = 10000 * i;

            expect(Math.hypot(world.particles[start] - body.x, world.particles[start + 1] - body.y)).toBeLessThan(210)
        }

        world.advance(.125);
        let buffer   = world.particles,
            survivor = buffer.slice(10000, 10004);

        world.sync([star, near, ...views.slice(2)]);
        expect(world.particles).toBe(buffer);
        world.sync(views.slice(1));
        expect(world.particles).toHaveLength(40000);
        expect(world.disks.map(b => b.host)).toEqual(['c', 'b', 'd']);
        expect(world.particles.slice(0, 4)).toEqual(survivor);
        expect(world.warmStart).toBe(3333);
        expect(world.ticks).toBe(30);
        world.sync([hole, other]);
        expect(world.warmStart).toBe(0);
        world.sync([star, twin]);
        expect(world.warmStart).toBe(10000)
    });

    test('up to 31 disk hosts leave space for the probe and share exactly 10,000 tracers', () => {
        let views = [];

        for (let i = 0; i < 31; i++) {
            views.push({...star, windowId: String(i), rect: {...star.rect, x: i * 800}});
            world.sync(views);
            expect(world.warmStart).toBe(i ? 10000 : 5000)
        }

        expect(world.bodies).toHaveLength(32);
        expect(world.particles).toHaveLength(40000);
        expect(world.particles.every(Number.isFinite)).toBe(true)
    });

    test('each black hole measures its own stellar stream and its nearest star', () => {
        let twin  = {...star, label: 'Star 2', windowId: 'c', rect: {...star.rect, x: 1200}},
            other = {...hole, label: 'Black Hole 2', windowId: 'd', rect: {...hole.rect, x: 1800}};

        world.sync([star, hole, twin, other]);
        world.particles.fill(-5000);
        world.particles.set([500, 200, 0, 0, 2000, 200, 0, 0, 2100, 200, 0, 0]);

        let {byWindow, separation} = world.measure();

        expect(separation).toBe(600);
        expect(byWindow.b).toMatchObject({separation: 800, captured: 1, transferred: 1});
        expect(byWindow.d).toMatchObject({separation: 600, captured: 1, transferred: 2});
        expect(byWindow.c.separation).toBe(600)
    });

    test('the horizon excludes a tracer on its rim and follows changes of mass', () => {
        world.sync([star, hole]);
        let body = world.disks[1];

        world.particles.fill(-5000);
        world.particles.set([body.x + 57, body.y, 0, 0, body.x + 58, body.y, 0, 0]);
        expect(world.measure().captured).toBe(1);
        body.mass *= 4;
        expect(world.measure().captured).toBe(2)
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
            expect(renderer.clock.animationId).not.toBeNull();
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
            expect(renderer.clock.animationId).toBeNull();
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
