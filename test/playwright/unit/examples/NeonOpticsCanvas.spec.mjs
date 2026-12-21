/**
 * @file test/playwright/unit/examples/NeonOpticsCanvas.spec.mjs
 * @summary Verifies Neon Optics Canvas Worker architecture: `FrameClock` coalescing and teardown,
 * construction-order safety with non-empty initial reactive configs, reactive `afterSet*` redraw hooks,
 * `DeskSurface` / `BenchRenderer` WebGL2 context-loss and restore recovery, listener cleanup, and
 * `Neo.canvas.Base` departed-window eviction.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'NeonOpticsCanvasTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import CanvasBase     from '../../../../src/canvas/Base.mjs';
import BenchRenderer  from '../../../../examples/worker/neonOptics/canvas/BenchRenderer.mjs';
import DeskRenderer   from '../../../../examples/worker/neonOptics/canvas/DeskRenderer.mjs';
import DeskSurface    from '../../../../examples/worker/neonOptics/canvas/DeskSurface.mjs';
import FrameClock     from '../../../../examples/worker/FrameClock.mjs';

const sampleEmitter = {
    active    : true,
    angle     : 0,
    curvature : 0,
    dispersion: 0,
    id        : 'emitter-1',
    kind      : 'emitter',
    mode      : 'white',
    n0        : 1.0,
    rays      : 3,
    size      : 28,
    spread    : 0,
    strength  : 1,
    wavelength: 550,
    x         : 120,
    y         : 180
};

/**
 * @summary Builds an `EventTarget`-backed canvas stub and WebGL2 context proxy that tracks GPU handle
 * allocation/deletion and supports context-loss and compile/link failure simulation.
 * @param {Object}  [options={}]
 * @param {Boolean} [options.compiles=true]
 * @param {Number}  [options.failLinkOnPass=0] 1-based pass index whose link check fails when > 0
 * @param {Boolean} [options.links=true]
 * @param {Number}  [options.width=400]
 * @param {Number}  [options.height=300]
 * @returns {{calls: String[], canvas: EventTarget, gl: Object, setLost: Function}}
 */
function createGlCanvas({compiles=true, failLinkOnPass=0, height=300, links=true, width=400}={}) {
    let calls     = [],
        linkCount = 0,
        lost      = false,
        nextId    = 0,
        canvas    = new EventTarget(),
        gl        = new Proxy({
            COMPILE_STATUS : 0x8B81,
            FRAGMENT_SHADER: 0x8B30,
            LINK_STATUS    : 0x8B82,
            VERTEX_SHADER  : 0x8B31,
            canvas
        }, {
            get(target, key) {
                if (key in target) {
                    return target[key]
                }

                if (key === 'isContextLost') {
                    return () => lost
                }

                if (key === 'getShaderParameter') {
                    return () => compiles
                }

                if (key === 'getProgramParameter') {
                    return () => {
                        linkCount++;
                        return links && (!failLinkOnPass || linkCount !== failLinkOnPass)
                    }
                }

                if (key === 'getShaderInfoLog' || key === 'getProgramInfoLog') {
                    return () => 'mock gl error'
                }

                if (key === 'getUniformLocation') {
                    return (program, name) => name
                }

                if (key === 'createBuffer' || key === 'createProgram' || key === 'createShader' || key === 'createVertexArray') {
                    return () => ({id: ++nextId, kind: key})
                }

                if (key === 'deleteBuffer' || key === 'deleteProgram' || key === 'deleteShader' || key === 'deleteVertexArray') {
                    return () => calls.push(key)
                }

                if (key === 'drawArrays' || key === 'drawArraysInstanced') {
                    return () => calls.push(key)
                }

                return () => ({})
            }
        });

    canvas.width      = width;
    canvas.height     = height;
    canvas.getContext = type => type === 'webgl2' ? gl : null;

    return {
        calls,
        canvas,
        gl,
        setLost: value => {
            lost = Boolean(value)
        }
    }
}

test.describe('Neon Optics FrameClock', () => {
    test('coalesces repeated requests into one granted frame and allows onFrame to request the next', async () => {
        let stamps = [],
            clock  = Neo.create(FrameClock, {
                onFrame: now => {
                    stamps.push(now);

                    if (stamps.length < 2) {
                        clock.request()
                    }
                }
            });

        try {
            clock.request();
            let pending = clock.animationId;

            clock.request();
            expect(clock.animationId).toBe(pending);

            await expect.poll(() => stamps.length, {timeout: 1000}).toBe(2);
            expect(stamps.every(value => typeof value === 'number' && Number.isFinite(value))).toBe(true);
            expect(clock.animationId).toBeNull()
        } finally {
            clock.destroy()
        }
    });

    test('cancel and destroy drop pending frames before they run', async () => {
        let calls = 0,
            clock = Neo.create(FrameClock, {onFrame: () => calls++});

        clock.request();
        expect(clock.animationId).not.toBeNull();
        clock.cancel();
        expect(clock.animationId).toBeNull();

        clock.request();
        clock.destroy();
        await new Promise(resolve => setTimeout(resolve, 60));
        expect(calls).toBe(0)
    })
});

test.describe('Neon Optics reactive configs and construction-order safety', () => {
    let classSeq = 0;

    test('DeskRenderer subclass constructs safely with non-empty initial worldElements and coalesces reactive updates', async () => {
        let rendered = [];

        class TestDeskRenderer extends DeskRenderer.constructor {
            static config = {
                className: `Test.Unit.NeonOpticsCanvas.DeskRenderer${++classSeq}`,
                singleton: false
            }

            /** @summary Records the worldElements painted on each granted FrameClock tick. */
            renderAll() {
                rendered.push(this.worldElements)
            }
        }

        let DeskClass = Neo.setupClass(TestDeskRenderer),
            empty     = Neo.create(DeskClass),
            initial   = [sampleEmitter],
            updated   = [{...sampleEmitter, x: 240}],
            populated;

        try {
            expect(empty.clock.animationId).toBeNull();
            empty.worldElements = initial;
            expect(empty.clock.animationId).not.toBeNull();
            empty.destroy();

            populated = Neo.create(DeskClass, {worldElements: initial});
            let firstHandle = populated.clock.animationId;

            expect(populated.worldElements).toEqual(initial);
            expect(firstHandle).not.toBeNull();

            // A second reactive update before the frame runs coalesces onto the same pending clock handle.
            populated.worldElements = updated;
            expect(populated.clock.animationId).toBe(firstHandle);

            await expect.poll(() => rendered, {timeout: 1000}).toEqual([updated]);
            expect(populated.clock.animationId).toBeNull()
        } finally {
            empty.destroy();
            populated?.destroy()
        }
    });

    test('BenchRenderer subclass constructs safely with non-empty initial configs and drives redraws from reactive hooks', () => {
        class TestBenchRenderer extends BenchRenderer.constructor {
            static config = {
                className: `Test.Unit.NeonOpticsCanvas.BenchRenderer${++classSeq}`,
                singleton: false
            }
        }

        let BenchClass = Neo.setupClass(TestBenchRenderer),
            renderer   = Neo.create(BenchClass, {
                autoSweep : false,
                elements  : [sampleEmitter],
                selectedId: sampleEmitter.id
            }),
            stub       = createGlCanvas();

        try {
            expect(renderer.autoSweep).toBe(false);
            expect(renderer.elements).toEqual([sampleEmitter]);
            expect(renderer.selectedId).toBe(sampleEmitter.id);
            expect(renderer.frameClock).toBeTruthy();

            renderer.canvas  = stub.canvas;
            renderer.context = stub.gl;
            renderer.onGraphMounted();
            expect(renderer.canRender).toBe(true);

            // Each reactive config change schedules on frameClock; unchanged writes schedule nothing.
            for (let [key, value] of [
                ['selectedId', 'prism-1'],
                ['autoSweep', true],
                ['elements', [{...sampleEmitter, angle: 12}]]
            ]) {
                renderer.frameClock.cancel();
                renderer.set({[key]: value});
                expect(renderer.frameClock.animationId, `changing ${key} requests a frame`).not.toBeNull();

                renderer.frameClock.cancel();
                renderer.set({[key]: value});
                expect(renderer.frameClock.animationId, `unchanged ${key} does not schedule`).toBeNull()
            }

            // Reactive theme switch repaints through Neo.canvas.Base#afterSetTheme -> updateResources -> requestDraw.
            renderer.canvasSize = {height: 300, width: 400};
            renderer.frameClock.cancel();
            renderer.setTheme('light');
            expect(renderer.frameClock.animationId, 'theme switch requests a frame').not.toBeNull()
        } finally {
            renderer.destroy()
        }
    });

    test('DeskSurface extends Neo.canvas.Base and triggers desk redraws on reactive config and theme changes', () => {
        let requests = 0,
            desk     = {requestDraw: () => requests++},
            surface  = Neo.create(DeskSurface, {desk});

        try {
            expect(surface instanceof CanvasBase).toBe(true);
            expect(CanvasBase.instances.has(surface)).toBe(true);
            expect(requests).toBe(0);

            surface.viewRect = {height: 360, width: 420, x: 50, y: 80};
            expect(requests).toBe(1);

            surface.receiverId = 'rec-1';
            expect(requests).toBe(2);

            surface.selectedId = 'prism-1';
            expect(requests).toBe(3);

            // Unchanged value triggers no extra redraw request.
            surface.selectedId = 'prism-1';
            expect(requests).toBe(3);

            surface.canvasSize = {height: 360, width: 420};
            surface.setTheme({theme: 'light'});
            expect(requests).toBe(4)
        } finally {
            surface.destroy()
        }
    })
});

test.describe('Neon Optics WebGL2 context loss, restore, and departed-window cleanup', () => {
    let classSeq = 0,
        prevMap;

    test.beforeEach(() => {
        prevMap = Neo.currentWorker.canvasWindowMap;
        Neo.currentWorker.canvasWindowMap = {}
    });

    test.afterEach(() => {
        DeskRenderer.clearGraph();
        DeskRenderer.clock.cancel();
        Neo.currentWorker.canvasWindowMap = prevMap
    });

    test('DeskSurface handles webglcontextlost, skips draws while lost, rebuilds on restore, and detaches listeners on destroy', async () => {
        let requests = 0,
            stub     = createGlCanvas(),
            surface  = Neo.create(DeskSurface, {desk: {requestDraw: () => requests++}}),
            lostEv   = new Event('webglcontextlost', {cancelable: true}),
            lateEv   = new Event('webglcontextlost', {cancelable: true});

        Neo.currentWorker.canvasWindowMap = {'desk-ctx': {'win-ctx': stub.canvas}};

        try {
            await surface.initGraph({canvasId: 'desk-ctx', windowId: 'win-ctx'});

            let initialPrograms = surface.glPrograms;

            expect(initialPrograms).toBeTruthy();
            expect(surface.canRender).toBe(true);

            // Losing context calls preventDefault(), drops GPU program handles, and blocks drawing.
            stub.setLost(true);
            stub.canvas.dispatchEvent(lostEv);

            expect(lostEv.defaultPrevented).toBe(true);
            expect(surface.isContextLost).toBe(true);
            expect(surface.glPrograms).toBeNull();
            expect(surface.canRender).toBe(false);

            stub.calls.length = 0;
            surface.draw([sampleEmitter], {segmentCount: 1, segments: new Float32Array(8)});
            expect(stub.calls).toEqual([]);
            expect(surface.frames).toBe(0);

            // Restoring context rebuilds fresh GPU programs and requests a desk repaint.
            let requestsBefore = requests;

            stub.setLost(false);
            stub.canvas.dispatchEvent(new Event('webglcontextrestored'));

            expect(surface.isContextLost).toBe(false);
            expect(surface.glPrograms).toBeTruthy();
            expect(surface.glPrograms).not.toBe(initialPrograms);
            expect(surface.canRender).toBe(true);
            expect(requests).toBe(requestsBefore + 1);

            // Non-matching canvasId/windowId clearGraph leaves GPU handles and listeners intact via Base guard.
            stub.calls.length = 0;
            surface.clearGraph({canvasId: 'other-canvas'});
            surface.clearGraph({windowId: 'other-window'});
            expect(surface.glPrograms).toBeTruthy();
            expect(surface.canvasId).toBe('desk-ctx');
            expect(stub.calls).toEqual([]);

            // Destroying the surface releases GPU objects and detaches context listeners cleanly.
            stub.calls.length = 0;
            surface.destroy();

            expect(stub.calls).toContain('deleteProgram');
            expect(stub.calls).toContain('deleteVertexArray');
            expect(stub.calls).toContain('deleteBuffer');

            stub.canvas.dispatchEvent(lateEv);
            expect(lateEv.defaultPrevented, 'destroyed surface must not handle late context-loss events').toBe(false)
        } finally {
            !surface.isDestroyed && surface.destroy()
        }
    });

    test('BenchRenderer handles webglcontextlost/restored, pauses FrameClock while lost, and cleans up on clearGraph', async () => {
        class TestBenchContext extends BenchRenderer.constructor {
            static config = {
                className: `Test.Unit.NeonOpticsCanvas.BenchContext${++classSeq}`,
                singleton: false
            }
        }

        let BenchClass = Neo.setupClass(TestBenchContext),
            renderer   = Neo.create(BenchClass, {autoSweep: true, elements: [sampleEmitter]}),
            stub       = createGlCanvas(),
            lostEv     = new Event('webglcontextlost', {cancelable: true}),
            lateEv     = new Event('webglcontextlost', {cancelable: true});

        Neo.currentWorker.canvasWindowMap = {'bench-ctx': {'win-bench': stub.canvas}};

        try {
            await renderer.initGraph({canvasId: 'bench-ctx', windowId: 'win-bench'});

            let initialPrograms = renderer.glPrograms;

            expect(renderer.canRender).toBe(true);
            expect(renderer.frameClock.animationId).not.toBeNull();

            // Context loss prevents default, cancels FrameClock, clears GPU handles, and skips renderFrame().
            stub.setLost(true);
            stub.canvas.dispatchEvent(lostEv);

            expect(lostEv.defaultPrevented).toBe(true);
            expect(renderer.isContextLost).toBe(true);
            expect(renderer.glPrograms).toBeNull();
            expect(renderer.canRender).toBe(false);
            expect(renderer.frameClock.animationId).toBeNull();

            stub.calls.length = 0;
            renderer.renderFrame(100);
            expect(stub.calls).toEqual([]);
            expect(renderer.frames).toBe(0);

            // Context restore rebuilds programs, marks trace dirty, and re-arms FrameClock.
            renderer.traceDirty = false;
            stub.setLost(false);
            stub.canvas.dispatchEvent(new Event('webglcontextrestored'));

            expect(renderer.isContextLost).toBe(false);
            expect(renderer.glPrograms).toBeTruthy();
            expect(renderer.glPrograms).not.toBe(initialPrograms);
            expect(renderer.traceDirty).toBe(true);
            expect(renderer.canRender).toBe(true);
            expect(renderer.frameClock.animationId).not.toBeNull();

            // Non-matching canvasId/windowId clearGraph leaves clock, GPU handles, and listeners untouched.
            stub.calls.length = 0;
            renderer.clearGraph({canvasId: 'other-bench'});
            renderer.clearGraph({windowId: 'other-window'});
            expect(renderer.frameClock.animationId).not.toBeNull();
            expect(renderer.glPrograms).toBeTruthy();
            expect(stub.calls).toEqual([]);

            // clearGraph deletes GPU objects, cancels FrameClock, and detaches context listeners.
            stub.calls.length = 0;
            renderer.clearGraph();

            expect(renderer.frameClock.animationId).toBeNull();
            expect(renderer.glPrograms).toBeNull();
            expect(stub.calls).toContain('deleteProgram');
            expect(stub.calls).toContain('deleteVertexArray');
            expect(stub.calls).toContain('deleteBuffer');

            stub.canvas.dispatchEvent(lateEv);
            expect(lateEv.defaultPrevented, 'cleared BenchRenderer must not handle late context-loss events').toBe(false)
        } finally {
            renderer.destroy()
        }
    });

    test('DeskRenderer uses Neo.canvas.Base departed-window cleanup and carrier-routed clearGraph cleanly', () => {
        let baseCount = CanvasBase.instances.size,
            lampStub  = createGlCanvas(),
            prismStub = createGlCanvas(),
            lateEv    = new Event('webglcontextlost', {cancelable: true});

        Neo.currentWorker.canvasWindowMap = {
            'desk-lamp' : {'win-lamp': lampStub.canvas},
            'desk-prism': {'win-prism': prismStub.canvas}
        };

        DeskRenderer.initGraph({canvasId: 'desk-lamp',  windowId: 'win-lamp'});
        DeskRenderer.initGraph({canvasId: 'desk-prism', windowId: 'win-prism'});

        let lampSurface  = DeskRenderer.surfaces.get('desk-lamp'),
            prismSurface = DeskRenderer.surfaces.get('desk-prism');

        expect(DeskRenderer.surfaces.size).toBe(2);
        expect(lampSurface.canRender).toBe(true);
        expect(prismSurface.canRender).toBe(true);

        // Native departed-window release evicts only the closed popup's surface and detaches its listeners.
        CanvasBase.releaseWindow('win-prism');
        expect(DeskRenderer.surfaces.size).toBe(1);
        expect(prismSurface.isDestroyed).toBe(true);
        expect(Boolean(lampSurface.isDestroyed)).toBe(false);

        prismStub.canvas.dispatchEvent(lateEv);
        expect(lateEv.defaultPrevented).toBe(false);

        // Carrier-routed clearGraph carrying a different windowId still evicts the named canvasId cleanly.
        DeskRenderer.clearGraph({canvasId: 'desk-lamp', windowId: 'carrier-other-window'});
        expect(DeskRenderer.surfaces.size).toBe(0);
        expect(lampSurface.isDestroyed).toBe(true);
        expect(DeskRenderer.clock.animationId).toBeNull();
        expect(CanvasBase.instances.size).toBe(baseCount)
    });

    test('createGlResources cleans up already-built passes on later-pass link failure and leaves canRender false', async () => {
        let failing = createGlCanvas({failLinkOnPass: 2}),
            surface = Neo.create(DeskSurface, {desk: {requestDraw() {}}}),
            errors  = [],
            origErr = console.error;

        Neo.currentWorker.canvasWindowMap = {'desk-fail': {'win-fail': failing.canvas}};
        console.error = msg => errors.push(msg);

        try {
            await surface.initGraph({canvasId: 'desk-fail', windowId: 'win-fail'});

            expect(surface.glPrograms).toBeNull();
            expect(surface.canRender).toBe(false);
            expect(failing.calls).toContain('deleteShader');
            expect(failing.calls.filter(c => c === 'deleteProgram').length).toBe(2);
            expect(failing.calls).toContain('deleteVertexArray');
            expect(failing.calls).toContain('deleteBuffer');
            expect(errors.length).toBe(1)
        } finally {
            console.error = origErr;
            surface.destroy()
        }
    })
});
