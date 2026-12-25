/**
 * @file test/playwright/unit/examples/component/juliaAtlas/Renderer.spec.mjs
 * @summary Verifies the multi-surface Dual Mandelbrot–Julia CanvasWorker `Renderer` and `AtlasSurface`:
 * dual-pane hit-testing and round-trip projection, Mandelbrot caching across `c` scrubs, progressive
 * `coarse -> 1x1` Julia refinement, pointer-invariant wheel zoom, live multi-surface `'mandelbrot'` +
 * `'julia'` lockstep, `hoverScrub`, mode switches preserving zoom/pan, `sessionId` multi-tab isolation,
 * `Neo.canvas.Base.releaseWindow` cleanup, and pause/resume frame lifecycle.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasRendererTest'}});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import CanvasBase      from '../../../../../../src/canvas/Base.mjs';
import ComplexDynamics from '../../../../../../examples/component/juliaAtlas/ComplexDynamics.mjs';
import Renderer        from '../../../../../../examples/component/juliaAtlas/canvas/Renderer.mjs';

/**
 * @summary Creates a deterministic lightweight 2D canvas and context stub for headless unit testing.
 * @param {Number} [width=320]
 * @param {Number} [height=160]
 * @returns {{canvas: Object, ctx: Object, putCalls: Array}}
 */
function createMockCanvas(width=320, height=160) {
    const putCalls = [];

    const canvas = {
        height,
        width,
        getContext(type) {
            return type === '2d' ? ctx : null
        }
    };

    const ctx = {
        canvas,
        fillStyle   : '',
        font        : '',
        globalAlpha : 1,
        lineWidth   : 1,
        strokeStyle : '',
        textBaseline: '',
        arc() {},
        beginPath() {},
        clip() {},
        createImageData(w, h) {
            return {data: new Uint8ClampedArray(w * h * 4), height: h, width: w}
        },
        fill() {},
        fillRect() {},
        fillText() {},
        lineTo() {},
        moveTo() {},
        putImageData(imageData, x, y) {
            putCalls.push({height: imageData.height, width: imageData.width, x, y})
        },
        rect() {},
        restore() {},
        save() {},
        setLineDash() {},
        stroke() {},
        strokeRect() {}
    };

    return {canvas, ctx, putCalls}
}

/**
 * @summary Registers a mock OffscreenCanvas in `Neo.currentWorker.canvasWindowMap` and initializes a surface via `Renderer.initGraph`.
 * @param {Object} [opts={}]
 * @returns {{canvas: Object, ctx: Object, putCalls: Array, surface: Object}}
 */
function mountMockSurface(opts={}) {
    const
        canvasId                = opts.canvasId || 'atlas-main',
        windowId                = opts.windowId || 'win-1',
        sessionId               = opts.sessionId || windowId,
        mode                    = opts.mode || 'split',
        width                   = opts.width ?? 320,
        height                  = opts.height ?? 160,
        {canvas, ctx, putCalls} = createMockCanvas(width, height);

    Neo.currentWorker ??= {};
    Neo.currentWorker.canvasWindowMap ??= {};
    Neo.currentWorker.canvasWindowMap[canvasId] = {[windowId]: canvas};

    Renderer.initGraph({canvasId, mode, sessionId, windowId});

    const surface = Renderer.surfaces.get(canvasId);
    return {canvas, ctx, putCalls, surface}
}

test.describe('Neo.examples.component.juliaAtlas.Renderer', () => {
    test.afterEach(() => {
        Renderer.clearGraph();
        if (Neo.currentWorker?.canvasWindowMap) {
            Neo.currentWorker.canvasWindowMap = {}
        }
    });

    test('splits canvas cleanly and round-trips screenToComplex / complexToScreen on both panes', () => {
        const {surface} = mountMockSurface({canvasId: 'c-split', height: 200, width: 400, windowId: 'w-split'});

        const mRect = surface.getPaneRect('mandelbrot');
        const jRect = surface.getPaneRect('julia');

        expect(mRect.x).toBe(0);
        expect(jRect.x).toBe(mRect.width + 2);
        expect(mRect.width + 2 + jRect.width).toBe(400);
        expect(surface.hitTestPane(50)).toBe('mandelbrot');
        expect(surface.hitTestPane(320)).toBe('julia');

        for (const pane of ['mandelbrot', 'julia']) {
            const sample = surface.complexToScreen({im: 0.42, pane, re: -0.37});
            const back   = surface.screenToComplex({pane, x: sample.x, y: sample.y});

            expect(back.re).toBeCloseTo(-0.37, 10);
            expect(back.im).toBeCloseTo(0.42, 10);
        }
    });

    test('caches Mandelbrot buffer across c-scrubs and refines Julia progressively to completion', () => {
        const {putCalls, surface} = mountMockSurface({canvasId: 'c-cache', height: 120, width: 240, windowId: 'w-cache'});
        surface.cancelScheduledFrame();

        // Initial render computes coarse Mandelbrot and coarse Julia, then refines both progressively
        surface.renderFrame();
        expect(surface.mandelbrotRenders).toBe(1);
        expect(surface.mandelbrotRefining).toBe(true);
        expect(surface.juliaRefining).toBe(true);
        expect(putCalls.length).toBe(2);

        // Step progressive refinement until settled
        let guard = 0;
        while ((surface.mandelbrotRefining || surface.juliaRefining) && guard++ < 20) {
            surface.renderFrame();
        }
        expect(surface.mandelbrotRefining).toBe(false);
        expect(surface.juliaRefining).toBe(false);
        expect(surface.mandelbrotRenders).toBe(1);

        // Scrubbing c via setAtlasState MUST NOT recompute Mandelbrot buffer
        Renderer.setAtlasState({canvasId: 'c-cache', ci: 0.355, cr: 0.355});
        surface.renderFrame();
        expect(surface.mandelbrotRenders).toBe(1);

        const snap = Renderer.getSnapshot({canvasId: 'c-cache'});
        expect(snap.connected).toBe(false);
        expect(snap.cr).toBeCloseTo(0.355, 8);
        expect(snap.ci).toBeCloseTo(0.355, 8);
        expect(snap.drawn).toBe(true);
        expect(snap.mode).toBe('split');
        expect(snap.surfaceCount).toBe(1);
    });

    test('writes accurate Mandelbrot interior vs exterior pixels with expected axis polarity', () => {
        const {surface} = mountMockSurface({canvasId: 'c-px', height: 120, width: 240, windowId: 'w-px'});
        surface.cancelScheduledFrame();

        let guard = 0;
        while ((surface.mandelbrotDirty || surface.mandelbrotRefining || surface.juliaDirty || surface.juliaRefining) && guard++ < 20) {
            surface.renderFrame();
        }

        const readMandelbrotPixel = (re, im) => {
            const pt  = surface.complexToScreen({im, pane: 'mandelbrot', re});
            const px  = Math.round(pt.x);
            const py  = Math.round(pt.y);
            const idx = (py * surface.mandelbrotBuffer.width + px) * 4;
            const d   = surface.mandelbrotBuffer.data;
            return [d[idx], d[idx + 1], d[idx + 2], d[idx + 3]];
        };

        const interiorRgb = ComplexDynamics.sampleColor({
            escaped: false, palette: surface.getSession().paletteName, theme: surface.theme
        });

        expect(readMandelbrotPixel(-0.5, 0)).toEqual([...interiorRgb, 255]);
        expect(readMandelbrotPixel(-1.1, 0)).toEqual([...interiorRgb, 255]);

        const posReal = readMandelbrotPixel(0.6, 0);
        const outer   = readMandelbrotPixel(0.8, 0.8);
        expect(posReal[3]).toBe(255);
        expect(outer[3]).toBe(255);
        expect(posReal.slice(0, 3)).not.toEqual(interiorRgb);
        expect(outer.slice(0, 3)).not.toEqual(interiorRgb);
    });

    test('pointer click picks c on left pane, pins z0 on right pane, and wheel zoom preserves cursor complex anchor', () => {
        const {surface} = mountMockSurface({canvasId: 'c-ptr', height: 160, width: 320, windowId: 'w-ptr'});
        const session   = surface.getSession();

        // Click on left pane (Mandelbrot) picks c
        const targetC = surface.screenToComplex({pane: 'mandelbrot', x: 70, y: 60});
        Renderer.updateMouseState({button: 0, buttons: 1, canvasId: 'c-ptr', down: true, x: 70, y: 60});
        expect(session.cr).toBeCloseTo(targetC.re, 10);
        expect(session.ci).toBeCloseTo(targetC.im, 10);
        Renderer.updateMouseState({button: 0, buttons: 0, canvasId: 'c-ptr', up: true, x: 70, y: 60});

        // Click on right pane (Julia) pins probe z0 without moving c
        const targetZ = surface.screenToComplex({pane: 'julia', x: 250, y: 90});
        Renderer.updateMouseState({button: 0, buttons: 1, canvasId: 'c-ptr', down: true, x: 250, y: 90});
        expect(session.probeZr).toBeCloseTo(targetZ.re, 10);
        expect(session.probeZi).toBeCloseTo(targetZ.im, 10);
        expect(session.cr).toBeCloseTo(targetC.re, 10);
        Renderer.updateMouseState({button: 0, buttons: 0, canvasId: 'c-ptr', up: true, x: 250, y: 90});

        // Wheel zoom on Julia pane holds complex anchor under (240, 75) invariant
        const before      = surface.screenToComplex({pane: 'julia', x: 240, y: 75});
        const scaleBefore = surface.juliaView.scale;

        Renderer.updateMouseState({
            canvasId: 'c-ptr',
            wheel   : {deltaMode: 0, deltaX: 0, deltaY: -100, deltaZ: 0},
            x       : 240,
            y       : 75
        });

        const after = surface.screenToComplex({pane: 'julia', x: 240, y: 75});
        expect(surface.juliaView.scale).toBeLessThan(scaleBefore);
        expect(after.re).toBeCloseTo(before.re, 9);
        expect(after.im).toBeCloseTo(before.im, 9);
    });

    test('couples Mandelbrot surface and detached Julia surface in same session with 60fps drag & hoverScrub lockstep', () => {
        const scheduled = [];
        let   nextRaf   = 1;
        const origRaf   = globalThis.requestAnimationFrame;
        const origCanc  = globalThis.cancelAnimationFrame;

        globalThis.requestAnimationFrame = fn => {
            const id = nextRaf++;
            scheduled.push({fn, id});
            return id
        };
        globalThis.cancelAnimationFrame = () => {};

        try {
            const {surface: mSurf} = mountMockSurface({
                canvasId : 'c-win-a',
                height   : 200,
                mode     : 'mandelbrot',
                sessionId: 'win-a',
                width    : 300,
                windowId : 'win-a'
            });
            const {surface: jSurf} = mountMockSurface({
                canvasId : 'c-win-b',
                height   : 200,
                mode     : 'julia',
                sessionId: 'win-a',
                width    : 280,
                windowId : 'win-b'
            });

            expect(mSurf.getPaneRect('mandelbrot')).toEqual({height: 200, width: 300, x: 0, y: 0});
            expect(mSurf.getPaneRect('julia')).toBeNull();
            expect(mSurf.juliaBuffer).toBeNull();
            expect(jSurf.getPaneRect('julia')).toEqual({height: 200, width: 280, x: 0, y: 0});
            expect(jSurf.getPaneRect('mandelbrot')).toBeNull();
            expect(jSurf.mandelbrotBuffer).toBeNull();

            // Settle both surfaces and clear scheduled rAF ids
            let guard = 0;
            while ((mSurf.mandelbrotDirty || mSurf.mandelbrotRefining || jSurf.juliaDirty || jSurf.juliaRefining) && guard++ < 20) {
                mSurf.renderFrame();
                jSurf.renderFrame();
            }
            mSurf.animationId = null;
            jSurf.animationId = null;
            scheduled.length  = 0;

            const mRendersBefore = mSurf.mandelbrotRenders;

            // Drag c on Window A -> Window B immediately marked dirty & frame scheduled in SAME updateMouseState call
            const dragPt = mSurf.screenToComplex({pane: 'mandelbrot', x: 180, y: 70});
            Renderer.updateMouseState({button: 0, buttons: 1, canvasId: 'c-win-a', down: true, x: 180, y: 70});
            expect(jSurf.juliaDirty).toBe(true);
            expect(jSurf.juliaInteractive).toBe(true);
            expect(jSurf.animationId).not.toBeNull();
            expect(mSurf.mandelbrotDirty).toBe(false);
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).cr).toBeCloseTo(dragPt.re, 10);
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).surfaceCount).toBe(2);

            // Release drag -> triggers crisp 1x1 refinement on Window B without recomputing Mandelbrot
            jSurf.renderFrame();
            expect(jSurf.juliaRefining).toBe(false); // still held during drag
            Renderer.updateMouseState({button: 0, buttons: 0, canvasId: 'c-win-a', up: true, x: 180, y: 70});
            expect(jSurf.juliaRefining).toBe(true);
            expect(mSurf.mandelbrotRenders).toBe(mRendersBefore);

            // Hover move WITHOUT hoverScrub does NOT move c
            const beforeHover = Renderer.getSnapshot({canvasId: 'c-win-a'});
            Renderer.updateMouseState({buttons: 0, canvasId: 'c-win-a', x: 90, y: 40});
            expect(Renderer.getSnapshot({canvasId: 'c-win-a'}).cr).toBeCloseTo(beforeHover.cr, 10);

            // Enable hoverScrub -> unpressed pointer move on M immediately updates c and marks Window B dirty
            Renderer.setAtlasState({canvasId: 'c-win-a', hoverScrub: true});
            jSurf.juliaDirty  = false;
            jSurf.animationId = null;

            const hoverPt = mSurf.screenToComplex({pane: 'mandelbrot', x: 110, y: 55});
            Renderer.updateMouseState({buttons: 0, canvasId: 'c-win-a', x: 110, y: 55});
            expect(jSurf.juliaDirty).toBe(true);
            expect(jSurf.animationId).not.toBeNull();
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).cr).toBeCloseTo(hoverPt.re, 10);
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).ci).toBeCloseTo(hoverPt.im, 10);
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).hoverScrub).toBe(true);

            // Shift-held hover does NOT scrub c
            Renderer.updateMouseState({buttons: 0, canvasId: 'c-win-a', shiftKey: true, x: 240, y: 120});
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).cr).toBeCloseTo(hoverPt.re, 10);

            // Clicking Mandelbrot while hoverScrub is on pins c and turns hoverScrub off
            const pinPt = mSurf.screenToComplex({pane: 'mandelbrot', x: 180, y: 110});
            Renderer.updateMouseState({button: 0, buttons: 1, canvasId: 'c-win-a', down: true, x: 180, y: 110});
            Renderer.updateMouseState({button: 0, buttons: 0, canvasId: 'c-win-a', up: true, x: 180, y: 110});
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).cr).toBeCloseTo(pinPt.re, 10);
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).hoverScrub).toBe(false);
            Renderer.updateMouseState({buttons: 0, canvasId: 'c-win-a', x: 100, y: 80});
            expect(Renderer.getSnapshot({canvasId: 'c-win-b'}).cr).toBeCloseTo(pinPt.re, 10);
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            globalThis.cancelAnimationFrame  = origCanc
        }
    });

    test('mode switching preserves zoom/pan views and reallocates buffers cleanly', () => {
        const {surface} = mountMockSurface({canvasId: 'c-mode', height: 160, mode: 'split', width: 320, windowId: 'w-mode'});

        // Zoom Mandelbrot and Julia first
        Renderer.updateMouseState({canvasId: 'c-mode', wheel: {deltaMode: 0, deltaX: 0, deltaY: -120, deltaZ: 0}, x: 60, y: 80});
        Renderer.updateMouseState({canvasId: 'c-mode', wheel: {deltaMode: 0, deltaX: 0, deltaY: -80, deltaZ: 0}, x: 250, y: 80});

        const savedMView = {...surface.mandelbrotView};
        const savedJView = {...surface.juliaView};

        // Switch to 'mandelbrot' full-bleed -> Mandelbrot buffer expands to full width, Julia buffer released, views preserved
        Renderer.setAtlasState({canvasId: 'c-mode', mode: 'mandelbrot'});
        expect(surface.mode).toBe('mandelbrot');
        expect(surface.mandelbrotBuffer.width).toBe(320);
        expect(surface.juliaBuffer).toBeNull();
        expect(surface.mandelbrotView).toEqual(savedMView);
        expect(surface.juliaView).toEqual(savedJView);

        // Switch back to 'split' -> both buffers reallocated, views STILL preserved
        Renderer.setAtlasState({canvasId: 'c-mode', mode: 'split'});
        expect(surface.mode).toBe('split');
        expect(surface.mandelbrotBuffer.width).toBe(159);
        expect(surface.juliaBuffer.width).toBe(159);
        expect(surface.mandelbrotView).toEqual(savedMView);
        expect(surface.juliaView).toEqual(savedJView);
    });

    test('isolates multiple independent sessions and cleans up departing windows via CanvasBase.releaseWindow', () => {
        const {surface: tab1A} = mountMockSurface({canvasId: 'c-t1a', mode: 'mandelbrot', sessionId: 'tab-1', windowId: 'win-t1a'});
        const {surface: tab1B} = mountMockSurface({canvasId: 'c-t1b', mode: 'julia',      sessionId: 'tab-1', windowId: 'win-t1b'});
        const {surface: tab2A} = mountMockSurface({canvasId: 'c-t2a', mode: 'split',      sessionId: 'tab-2', windowId: 'win-t2a'});

        Renderer.setAtlasState({canvasId: 'c-t1a', ci: 0.355, cr: 0.355, palette: 'blueprint'});
        Renderer.setAtlasState({canvasId: 'c-t2a', ci: 0, cr: -1, palette: 'ink'});

        expect(Renderer.getSnapshot({canvasId: 'c-t1b'}).cr).toBeCloseTo(0.355, 8);
        expect(Renderer.getSnapshot({canvasId: 'c-t1b'}).palette).toBe('blueprint');
        expect(Renderer.getSnapshot({canvasId: 'c-t2a'}).cr).toBeCloseTo(-1, 8);
        expect(Renderer.getSnapshot({canvasId: 'c-t2a'}).palette).toBe('ink');

        // Foreign clearGraph on tab1A does NOT disturb it
        tab1A.clearGraph({canvasId: 'foreign'});
        tab1A.clearGraph({windowId: 'foreign-win'});
        expect(tab1A.isDestroyed).toBeFalsy();
        expect(Renderer.surfaces.has('c-t1a')).toBe(true);

        // Abrupt close of Window B via Neo.canvas.Base.releaseWindow cleans ONLY tab1B
        CanvasBase.releaseWindow('win-t1b');
        expect(tab1B.isDestroyed).toBe(true);
        expect(CanvasBase.instances.has(tab1B)).toBe(false);
        expect(Renderer.surfaces.has('c-t1b')).toBe(false);
        expect(Renderer.surfaces.has('c-t1a')).toBe(true);
        expect(Renderer.sessions.has('tab-1')).toBe(true);
        expect(Renderer.getSnapshot({canvasId: 'c-t1a'}).surfaceCount).toBe(1);

        // Closing Window A deletes empty session 'tab-1', leaving 'tab-2' untouched
        CanvasBase.releaseWindow('win-t1a');
        expect(tab1A.isDestroyed).toBe(true);
        expect(Renderer.sessions.has('tab-1')).toBe(false);
        expect(Renderer.sessions.has('tab-2')).toBe(true);
        expect(tab2A.isDestroyed).toBeFalsy();
    });

    test('pause cancels any queued animation frame (rAF or SharedWorker timer) and resume schedules at most one loop', () => {
        const canceled   = [];
        let   nextRafId  = 1;
        const origRaf    = globalThis.requestAnimationFrame;
        const origCancel = globalThis.cancelAnimationFrame;

        globalThis.requestAnimationFrame = () => nextRafId++;
        globalThis.cancelAnimationFrame  = id => canceled.push(id);

        try {
            const {surface} = mountMockSurface({canvasId: 'c-pause', height: 80, width: 160, windowId: 'w-pause'});

            surface.cancelScheduledFrame();
            nextRafId       = 1;
            canceled.length = 0;

            surface.updateResources(160, 80);

            const firstId = surface.animationId;
            expect(firstId).toBe(1);

            Renderer.pause({canvasId: 'c-pause'});
            expect(canceled).toEqual([firstId]);
            expect(surface.animationId).toBeNull();
            expect(surface.isPaused).toBe(true);

            Renderer.resume({canvasId: 'c-pause'});
            Renderer.resume({canvasId: 'c-pause'});
            expect(surface.isPaused).toBe(false);
            expect(surface.animationId).toBe(2);
            expect(nextRafId).toBe(3);
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            globalThis.cancelAnimationFrame  = origCancel
        }

        // Verify SharedWorker 60 Hz setTimeout fallback when requestAnimationFrame is absent
        const {surface: swSurface} = mountMockSurface({canvasId: 'c-sw', height: 80, width: 160, windowId: 'w-sw'});
        expect(swSurface.animationUsesTimeout).toBe(true);
        expect(swSurface.animationId).not.toBeNull();
        Renderer.pause({canvasId: 'c-sw'});
        expect(swSurface.animationId).toBeNull();
    });
});
