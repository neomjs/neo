/**
 * @file test/playwright/unit/canvas/MultiWindowGraphScene.spec.mjs
 * @summary One graph scene behind the canvases of several windows, without a GPU: which part each window copies and
 * when, what a pointer report from a window means, who may close, and how the registry routes a call that names a
 * window's canvas. That the pixels match is `test/playwright/e2e/rendering/MultiWindowGraphScene.spec.mjs`.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasMultiWindowGraphSceneTest'}});

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../src/Neo.mjs';
import * as core             from '../../../../src/core/_export.mjs';
import CanvasBase            from '../../../../src/canvas/Base.mjs';
import GraphScene            from '../../../../src/canvas/GraphScene.mjs';
import GraphSceneRegistry    from '../../../../src/canvas/GraphSceneRegistry.mjs';
import MultiWindowGraphScene from '../../../../src/canvas/MultiWindowGraphScene.mjs';

const
    gpuLimit = 16384,
    SCENE    = {edges: [0, 1], positions: [-1, 0, 0, 1, 0, 0, 0, 1, 0]},
    WORLD    = {height: 400, width: 700, x: 100, y: 50},
    A        = {canvasId: 'canvas-a', height: 300, width: 400, windowId: 'window-a', x: 100, y: 50},
    B        = {canvasId: 'canvas-b', height: 300, width: 400, windowId: 'window-b', x: 400, y: 150};

/**
 * A canvas stand-in. Like a real one it stays with its first context type and answers `null` to another. The WebGL
 * context accepts every call; the 2D one records its copies.
 */
class FakeCanvas extends EventTarget {
    constructor(width, height) {
        super();
        Object.assign(this, {height, width})
    }

    getContext(type, attributes) {
        this.attributes ??= attributes;
        this.type       ??= type;

        if (this.type !== type) {
            return null
        }

        return this.context ??= type === '2d' ? {
            canvas   : this,
            clearRect: () => {},
            copies   : [],
            drawImage(source, ...numbers) {
                this.copies.push({numbers, smooth: this.imageSmoothingEnabled, source})
            }
        } : new Proxy({
            canvas             : this,
            getExtension       : () => null,
            getParameter       : name => name === 'viewport' ? [gpuLimit, gpuLimit] : gpuLimit,
            'MAX_VIEWPORT_DIMS': 'viewport'
        }, {
            get: (target, key) => key in target ? target[key] : () => ({})
        })
    }
}

let originals, scene;

/**
 * @param {Object} window
 * @returns {FakeCanvas} The window's canvas, handed over to this worker
 */
const arrive = ({canvasId, windowId}) => {
    const canvas = new FakeCanvas(300, 150);

    (Neo.currentWorker.canvasWindowMap[canvasId] ??= {})[windowId] = canvas;

    return canvas
};

/**
 * @param {Object} [config]
 * @returns {Promise<Object>} The canvases of the windows A and B, both showing the scene
 */
const open = async config => {
    const a = arrive(A), b = arrive(B);

    scene.setWindows({canvasId: 'desk', pixelRatio: 2, windows: [A, B], world: WORLD, ...config});
    scene.setScene(SCENE);

    expect(await scene.whenDrawn({canvasId: A.canvasId})).toBe(true);
    expect(await scene.whenDrawn({canvasId: B.canvasId})).toBe(true);

    return {a, b}
};

const copiesOf = canvasId => scene.getStats().windows.find(item => item.canvasId === canvasId)?.copies;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test.describe('Neo.canvas.MultiWindowGraphScene', () => {
    test.beforeEach(() => {
        originals = {currentWorker: Neo.currentWorker, OffscreenCanvas: globalThis.OffscreenCanvas};

        Neo.currentWorker          = {canvasWindowMap: {}, isWindowDeparted: () => false};
        globalThis.OffscreenCanvas = FakeCanvas;
        scene                      = Neo.create(MultiWindowGraphScene)
    });

    test.afterEach(() => {
        scene.isDestroyed || scene.destroy();

        Neo.currentWorker          = originals.currentWorker;
        globalThis.OffscreenCanvas = originals.OffscreenCanvas
    });

    test('every window copies what lies behind it, pixel for pixel, from one picture', async () => {
        const {a, b} = await open();

        expect([scene.canvas.width, scene.canvas.height]).toEqual([1400, 800]);
        expect([a.width, a.height]).toEqual([800, 600]);

        expect(a.context.copies.at(-1)).toEqual({numbers: [0,     0, 800, 600, 0, 0, 800, 600], smooth: false, source: scene.canvas});
        expect(b.context.copies.at(-1)).toEqual({numbers: [600, 200, 800, 600, 0, 0, 800, 600], smooth: false, source: scene.canvas});
        expect(scene.getStats().uploads).toBe(1);

        // a copy outside the frame's task needs the last frame, and the host's ground still shows through
        expect(scene.canvas.attributes).toEqual({...GraphScene.config.contextAttributes, preserveDrawingBuffer: true});
        expect(scene.canvas.attributes.alpha).toBe(true);
        expect(scene.remote.app).toEqual(expect.arrayContaining(['setScene', 'setWindows', 'updateMouseState']))
    });

    test('a window that moves owes one copy, no frame and no upload; the same place again owes nothing', async () => {
        const {b}                = await open(),
              before             = scene.getStats(),
              [copiesA, copiesB] = [copiesOf(A.canvasId), copiesOf(B.canvasId)];

        scene.setWindows({pixelRatio: 2, windows: [A, {...B, x: 350}], world: WORLD});
        scene.setWindows({pixelRatio: 2, windows: [A, {...B, x: 350}], world: WORLD});
        await wait(40);

        const after = scene.getStats();

        expect(b.context.copies.at(-1).numbers.slice(0, 2)).toEqual([500, 200]);
        expect([copiesOf(A.canvasId), copiesOf(B.canvasId)]).toEqual([copiesA, copiesB + 1]);
        expect([after.frames, after.uploads, after.owed]).toEqual([before.frames, before.uploads, false])
    });

    test('a new size of the picture owes one frame, and every window copies it', async () => {
        await open();

        const {frames, uploads} = scene.getStats(), copies = [copiesOf(A.canvasId), copiesOf(B.canvasId)];

        // the second window moves as well: the frame it waits for anyway ends with its one copy
        scene.setWindows({pixelRatio: 2, windows: [A, {...B, x: 350}], world: {...WORLD, width: 900}});
        await scene.whenDrawn();

        expect(scene.canvas.width).toBe(1800);
        expect([scene.frames, scene.uploads]).toEqual([frames + 1, uploads]);
        expect([copiesOf(A.canvasId), copiesOf(B.canvasId)]).toEqual(copies.map(count => count + 1))
    });

    test('a desktop the GPU can not hold is drawn smaller, and no canvas gets more pixels than that', async () => {
        const {b} = await open({world: {...WORLD, width: 20000}}), ratio = gpuLimit / 20000;

        expect(scene.canvas.width).toBeLessThanOrEqual(gpuLimit);
        expect(scene.canvas.width).toBeGreaterThan(gpuLimit - 2);
        expect([b.width, b.height]).toEqual([Math.round(400 * ratio), Math.round(300 * ratio)]);
        expect(b.context.copies.at(-1)).toMatchObject({smooth: false});
        expect(b.context.copies.at(-1).numbers.slice(2)).toEqual([b.width, b.height, 0, 0, b.width, b.height])
    });

    for (const [pixelRatio, width, height] of [[1, 400, 300], [1.5, 600, 450]]) {
        test(`the picture is drawn for the sharpest monitor, and a window on one of ${pixelRatio} copies it smaller`, async () => {
            const {a, b} = await open({pixelRatio: undefined, windows: [{...A, pixelRatio: 2}, {...B, pixelRatio}]});

            expect(a.context.copies.at(-1)).toMatchObject({numbers: [0,     0, 800, 600, 0, 0, 800,   600],    smooth: false});
            expect(b.context.copies.at(-1)).toMatchObject({numbers: [600, 200, 800, 600, 0, 0, width, height], smooth: true});
            expect(scene.getStats()).toMatchObject({canvas: [1400, 800], uploads: 1, windows: [{pixelRatio: 2}, {pixelRatio}]})
        })
    }

    test('a window that goes to another monitor says so itself, and only the sharpest one changes the picture', async () => {
        const windows  = [{...A, pixelRatio: 2}, B],
              {a, b}   = await open({pixelRatio: undefined, windows}),
              {frames} = scene,
              report   = ({canvasId, height, width}, devicePixelRatio) => {
                  scene.updateSize({canvasId, devicePixelRatio, height, width});
                  return scene.whenDrawn()
              };

        expect(b.width, 'nobody named a ratio yet').toBe(400);

        await report(B, 1.5);
        expect([b.width, scene.canvas.width, scene.frames]).toEqual([600, 1400, frames]);

        // an app that only says where the windows lie
        scene.setWindows({windows: [windows[0], {...B, x: 350}], world: WORLD});
        expect([b.width, scene.canvas.width, scene.frames]).toEqual([600, 1400, frames]);

        await report(A, 1);
        expect([a.width, b.width, scene.canvas.width]).toEqual([400, 600, 1050]);
        expect([scene.frames, scene.uploads]).toEqual([frames + 1, 1])
    });

    test('the sharpest window closes: the picture gets the ratio of what is left, and keeps it without any', async () => {
        const {b} = await open({pixelRatio: undefined, windows: [{...A, pixelRatio: 2}, {...B, pixelRatio: 1}]});

        CanvasBase.releaseWindow(A.windowId);
        await scene.whenDrawn();

        expect(scene.getStats()).toMatchObject({canvas: [700, 400], uploads: 1, windows: [{canvasId: B.canvasId, pixelRatio: 1}]});
        expect(b.context.copies.at(-1)).toMatchObject({numbers: [300, 100, 400, 300, 0, 0, 400, 300], smooth: false});

        CanvasBase.releaseWindow(B.windowId);
        expect(scene.getStats()).toMatchObject({canvas: [700, 400], owed: false, windows: []})
    });

    test('an app can limit the picture, and no canvas gets more pixels than that', async () => {
        const {a, b} = await open({pixelRatio: 1.25, windows: [{...A, pixelRatio: 2}, {...B, pixelRatio: 1}]});

        expect([scene.canvas.width, scene.canvas.height]).toEqual([875, 500]);
        expect(a.context.copies.at(-1)).toMatchObject({numbers: [0,     0, 500, 375, 0, 0, 500, 375], smooth: false});
        expect(b.context.copies.at(-1)).toMatchObject({numbers: [375, 125, 500, 375, 0, 0, 400, 300], smooth: true})
    });

    test('a pointer report counts where its window lies, and one without a position moves nothing', async () => {
        await open();

        scene.updateMouseState({canvasId: B.canvasId, x: 10, y: 20});
        expect([scene.mouse.x, scene.mouse.y]).toEqual([310, 120]);

        scene.updateMouseState({canvasId: B.canvasId, shiftKey: true});
        expect([scene.mouse.x, scene.mouse.y]).toEqual([310, 120]);

        const [x, y] = GraphScene.project(scene.matrix(false), 1, 0, 0, WORLD.width, WORLD.height);

        expect(scene.pick({canvasId: B.canvasId, x: x - 300, y: y - 100})).toBe(1);
        expect(scene.pick({x, y})).toBe(1);
        expect(scene.pick({canvasId: B.canvasId, x, y})).toBe(-1)
    });

    test('a drag that begins in one window turns the camera for all', async () => {
        await open();

        const {yaw} = scene.camera, copies = copiesOf(A.canvasId);

        scene.updateMouseState({button: 0, buttons: 1, canvasId: B.canvasId, down: true, x: 200, y: 100});
        scene.updateMouseState({buttons: 1, canvasId: B.canvasId, x: 230, y: 100});
        await scene.whenDrawn();

        expect(scene.camera.yaw - yaw).toBeCloseTo(30 * scene.orbitSpeed, 10);
        expect(copiesOf(A.canvasId)).toBe(copies + 1)
    });

    test('any window can close, the first and the last too, and one that opens again shows the current picture at once', async () => {
        await open();

        const {gl} = scene, copies = copiesOf(B.canvasId);

        CanvasBase.releaseWindow(A.windowId);
        expect(scene.getStats().windows.map(item => item.canvasId)).toEqual([B.canvasId]);

        scene.setCamera({touched: true, yaw: 2});
        await scene.whenDrawn();
        expect(copiesOf(B.canvasId)).toBe(copies + 1);

        CanvasBase.releaseWindow(B.windowId);
        expect(scene.getStats()).toMatchObject({camera: {yaw: 2}, uploads: 1, windows: []});

        const again = arrive(A), {frames} = scene;

        scene.setWindows({pixelRatio: 2, windows: [A], world: WORLD});
        await scene.whenDrawn({canvasId: A.canvasId});

        expect(again.context.copies).toHaveLength(1);
        expect([scene.frames, scene.uploads]).toEqual([frames, 1]);
        expect(scene.gl).toBe(gl)
    });

    test('a canvas that arrives late joins with one copy, and one that never does answers false when it leaves', async () => {
        arrive(A);
        scene.setWindows({pixelRatio: 1, windows: [A, B], world: WORLD});
        scene.setScene(SCENE);
        await scene.whenDrawn({canvasId: A.canvasId});

        const {frames} = scene, late = scene.whenDrawn({canvasId: B.canvasId});

        arrive(B);
        expect(await late).toBe(true);
        expect([scene.frames, copiesOf(B.canvasId)]).toEqual([frames, 1]);

        const C = {...B, canvasId: 'canvas-c', windowId: 'window-c'};

        scene.setWindows({pixelRatio: 1, windows: [A, B, C], world: WORLD});

        const never = scene.whenDrawn({canvasId: C.canvasId});

        scene.clearGraph({canvasId: C.canvasId, windowId: C.windowId});
        expect(await never).toBe(false);
        expect(scene.getStats().windows).toHaveLength(2)
    });

    test('a component that moved to another window keeps its canvas id: the old window can not take the new one out', async () => {
        await open();

        const moved = {...B, windowId: 'window-c'};

        arrive(moved);
        scene.setWindows({pixelRatio: 2, windows: [A, moved], world: WORLD});
        await scene.whenDrawn({canvasId: B.canvasId});

        scene.clearGraph({canvasId: B.canvasId, windowId: B.windowId});
        expect(scene.getStats().windows.map(item => item.windowId)).toEqual([A.windowId, 'window-c'])
    });

    test('a lost context restores once for all windows, which keep their last copy until then', async () => {
        await open();

        const {frames} = scene, copies = copiesOf(A.canvasId);

        scene.canvas.dispatchEvent(new Event('webglcontextlost'));
        scene.setWindows({pixelRatio: 2, windows: [A, {...B, x: 350}], world: WORLD});
        expect([copiesOf(A.canvasId), copiesOf(B.canvasId)]).toEqual([copies, copies]);

        scene.canvas.dispatchEvent(new Event('webglcontextrestored'));
        await scene.whenDrawn();

        expect([scene.restores, scene.uploads, scene.frames]).toEqual([1, 2, frames + 1]);
        expect([copiesOf(A.canvasId), copiesOf(B.canvasId)]).toEqual([copies + 1, copies + 1])
    });

    test('a window\'s own 2D context that got lost copies again', async () => {
        const {a} = await open(), {frames} = scene, copies = copiesOf(A.canvasId);

        a.dispatchEvent(new Event('contextrestored'));

        expect([scene.frames, copiesOf(A.canvasId)]).toEqual([frames, copies + 1])
    });

    test('a hidden window rests and catches up; its host sizes only this window', async () => {
        const {a, b} = await open(), copies = copiesOf(A.canvasId);

        scene.pause({canvasId: A.canvasId});
        scene.setTime(1);
        await scene.whenDrawn();
        expect(copiesOf(A.canvasId)).toBe(copies);

        scene.resume({canvasId: A.canvasId});
        expect(copiesOf(A.canvasId)).toBe(copies + 1);

        scene.updateSize({canvasId: A.canvasId, devicePixelRatio: 2, height: 200, width: 250});
        expect([a.width, a.height, b.width, scene.canvas.width]).toEqual([500, 400, 800, 1400])
    });

    test('what can not be drawn is refused, and the windows stay as they were', async () => {
        await open();

        for (const [change, message] of [
            [{windows: [A, {...B, x: undefined}]},          /finite numbers/],
            [{pixelRatio: '2'},                             /finite numbers/],
            [{windows: [A, {...B, pixelRatio: '1'}]},       /finite numbers/],
            [{windows: [A, {...B, pixelRatio: 0}]},         /no area/],
            [{world: {...WORLD, width: 0}},                 /no area/],
            [{windows: [A, {...B, canvasId: A.canvasId}]}, /names a canvas twice/]
        ]) {
            expect(() => scene.setWindows({pixelRatio: 2, windows: [A, B], world: WORLD, ...change})).toThrow(message)
        }

        expect(scene.getStats().windows).toHaveLength(2);

        const bound = Neo.create(MultiWindowGraphScene);

        bound.initGraph({canvasId: 'own', windowId: 'window-a'});
        expect(() => bound.setWindows({pixelRatio: 1, windows: [A], world: WORLD})).toThrow(/bound this scene to the canvas own/);
        bound.clearGraph();
        bound.destroy()
    });

    test('the end of the scene lets go of every window', async () => {
        await open();

        const count = CanvasBase.instances.size;

        scene.clearGraph({canvasId: 'unknown', windowId: A.windowId});
        expect(scene.getStats().windows).toHaveLength(2);

        scene.clearGraph({canvasId: 'desk', windowId: A.windowId});
        expect(scene.getStats()).toMatchObject({counts: null, frames: 0, uploads: 0, windows: null});
        expect(CanvasBase.instances.size).toBe(count - 2)
    });
});

test.describe('Neo.canvas.GraphSceneRegistry — one scene for several windows', () => {
    const registry = GraphSceneRegistry, desk = {canvasId: 'desk', pixelRatio: 1, windowId: A.windowId, windows: [A, B], world: WORLD};

    test.beforeEach(() => {
        originals = {currentWorker: Neo.currentWorker, OffscreenCanvas: globalThis.OffscreenCanvas};

        Neo.currentWorker          = {canvasWindowMap: {}, isWindowDeparted: () => false};
        globalThis.OffscreenCanvas = FakeCanvas
    });

    test.afterEach(() => {
        registry.instances.forEach((instance, canvasId) => registry.clearGraph({canvasId}));

        Neo.currentWorker          = originals.currentWorker;
        globalThis.OffscreenCanvas = originals.OffscreenCanvas
    });

    test('a call that names a window\'s canvas reaches the shared scene, and its host creates no second one', async () => {
        arrive(A);
        arrive(B);
        registry.setWindows(desk);

        // what `Neo.app.SharedCanvas` does for its canvas
        registry.initGraph({canvasId: A.canvasId, windowId: A.windowId});
        registry.setScene({canvasId: A.canvasId, windowId: A.windowId, ...SCENE});

        expect(registry.instances.size).toBe(1);
        expect(await registry.whenDrawn({canvasId: B.canvasId})).toBe(true);
        expect(registry.getStats({canvasId: B.canvasId})).toMatchObject({counts: {nodes: 3}, uploads: 1});
        expect(registry.getStats({canvasId: 'desk'}).windows).toHaveLength(2)
    });

    test('the window that opened the scene closes, and the scene goes on; its own name ends it', () => {
        arrive(A);
        arrive(B);
        registry.setWindows(desk);

        // the order of `Neo.worker.Canvas#releaseWindowCanvases`
        registry.unregister({canvasId: A.canvasId, windowId: A.windowId});
        registry.unregisterWindow(A.windowId);
        CanvasBase.releaseWindow(A.windowId);

        expect(registry.getStats({canvasId: 'desk'}).windows.map(item => item.canvasId)).toEqual([B.canvasId]);

        registry.clearGraph({canvasId: 'desk', windowId: B.windowId});
        expect(registry.instances.size).toBe(0)
    });

    test('a canvas with a scene of its own is refused by name, and a refused first call leaves nothing behind', () => {
        registry.initGraph({canvasId: A.canvasId, windowId: A.windowId});

        expect(() => registry.setWindows(desk)).toThrow(/can't use canvas-a/);
        expect(() => registry.setWindows({...desk, canvasId: undefined})).toThrow(/needs a canvasId/);
        expect(() => registry.setWindows({...desk, windows: undefined})).toThrow(/a list of windows/);
        expect(() => registry.setWindows({...desk, canvasId: A.canvasId, windows: [B]})).toThrow(/can't use canvas-a/);
        expect(() => registry.setWindows({...desk, windows: [{...B, x: NaN}]})).toThrow(/finite numbers/);
        expect([...registry.instances.keys()]).toEqual([A.canvasId])
    });

    test('two scenes never share a canvas: the second one is refused and leaves nothing behind', () => {
        const count = CanvasBase.instances.size, C = {...B, canvasId: 'canvas-c'};

        arrive(A);
        arrive(B);
        registry.setWindows(desk);

        for (const [change, name] of [
            [{canvasId: 'second', windows: [C, B]},                          'canvas-b'],
            [{canvasId: 'second', windows: [{...C, canvasId: 'desk'}]},      'desk'],
            [{canvasId: A.canvasId, windows: [C]},                           'canvas-a'],
            [{canvasId: 'second', windows: [C, {...C, canvasId: 'second'}]}, 'second']
        ]) {
            expect(() => registry.setWindows({...desk, ...change})).toThrow(`can't use ${name}:`)
        }

        expect([...registry.instances.keys()]).toEqual(['desk']);
        // the scene and its two windows
        expect(CanvasBase.instances.size).toBe(count + 3);

        // given up by the first, the canvas is free for the second
        registry.setWindows({...desk, windows: [A]});
        registry.setWindows({...desk, canvasId: 'second', windows: [B]});
        expect(registry.getStats({canvasId: B.canvasId}).windows).toHaveLength(1);
        expect(registry.getInstance({canvasId: B.canvasId})).toBe(registry.instances.get('second'))
    })
});
