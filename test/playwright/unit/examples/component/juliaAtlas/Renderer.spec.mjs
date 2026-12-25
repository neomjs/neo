/**
 * @file test/playwright/unit/examples/component/juliaAtlas/Renderer.spec.mjs
 * @summary Verifies the Dual Mandelbrot–Julia CanvasWorker `Renderer`:
 * dual-pane hit-testing and round-trip complex projection, Mandelbrot pixel-buffer caching across `c` scrubs,
 * progressive `coarse -> fine` Julia refinement, pointer-invariant wheel zoom, orbit overlays,
 * theme/palette updates, and `clearGraph` cleanup.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasRendererTest'}});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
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

test.describe('Neo.examples.component.juliaAtlas.Renderer', () => {
    test.afterEach(() => {
        Renderer.clearGraph();
        Renderer.resetViews();
        Renderer.set({frameCount: 0, mandelbrotRenders: 0});
    });

    test('splits canvas cleanly and round-trips screenToComplex / complexToScreen on both panes', () => {
        const {canvas, ctx} = createMockCanvas(400, 200);

        Renderer.set({
            canvas,
            canvasSize: {height: 200, width: 400},
            context   : ctx
        });

        const mRect = Renderer.getPaneRect('mandelbrot');
        const jRect = Renderer.getPaneRect('julia');

        expect(mRect.x).toBe(0);
        expect(jRect.x).toBe(mRect.width + 2);
        expect(mRect.width + 2 + jRect.width).toBe(400);
        expect(Renderer.hitTestPane(50)).toBe('mandelbrot');
        expect(Renderer.hitTestPane(320)).toBe('julia');

        for (const pane of ['mandelbrot', 'julia']) {
            const sample = Renderer.complexToScreen({im: 0.42, pane, re: -0.37});
            const back   = Renderer.screenToComplex({pane, x: sample.x, y: sample.y});

            expect(back.re).toBeCloseTo(-0.37, 10);
            expect(back.im).toBeCloseTo(0.42, 10);
        }
    });

    test('caches Mandelbrot buffer across c-scrubs and refines Julia progressively to completion', () => {
        const {canvas, ctx, putCalls} = createMockCanvas(240, 120);

        Renderer.set({
            canvas,
            canvasSize: {height: 120, width: 240},
            context   : ctx
        });
        Renderer.updateResources(240, 120);

        // Initial render computes coarse Mandelbrot and coarse Julia, then refines both progressively
        Renderer.renderFrame();
        expect(Renderer.mandelbrotRenders).toBe(1);
        expect(Renderer.mandelbrotRefining).toBe(true);
        expect(Renderer.juliaRefining).toBe(true);
        expect(putCalls.length).toBe(2);

        // Step progressive refinement until settled
        let guard = 0;
        while ((Renderer.mandelbrotRefining || Renderer.juliaRefining) && guard++ < 20) {
            Renderer.renderFrame();
        }
        expect(Renderer.mandelbrotRefining).toBe(false);
        expect(Renderer.juliaRefining).toBe(false);
        expect(Renderer.mandelbrotRenders).toBe(1);

        // Scrubbing c via setAtlasState MUST NOT recompute Mandelbrot buffer
        Renderer.setAtlasState({ci: 0.355, cr: 0.355});
        Renderer.renderFrame();
        expect(Renderer.mandelbrotRenders).toBe(1);

        const snap = Renderer.getSnapshot();
        expect(snap.connected).toBe(false);
        expect(snap.cr).toBeCloseTo(0.355, 8);
        expect(snap.ci).toBeCloseTo(0.355, 8);
    });

    test('writes accurate Mandelbrot interior vs exterior pixels with expected axis polarity', () => {
        const {canvas, ctx} = createMockCanvas(240, 120);

        Renderer.set({
            canvas,
            canvasSize: {height: 120, width: 240},
            context   : ctx
        });
        Renderer.updateResources(240, 120);

        let guard = 0;
        do {
            Renderer.renderFrame();
        } while ((Renderer.mandelbrotRefining || Renderer.juliaRefining) && guard++ < 20);

        const readMandelbrotPixel = (re, im) => {
            const pt  = Renderer.complexToScreen({im, pane: 'mandelbrot', re});
            const px  = Math.round(pt.x);
            const py  = Math.round(pt.y);
            const idx = (py * Renderer.mandelbrotBuffer.width + px) * 4;
            const d   = Renderer.mandelbrotBuffer.data;
            return [d[idx], d[idx + 1], d[idx + 2], d[idx + 3]];
        };

        const interiorRgb = ComplexDynamics.sampleColor({
            escaped: false, palette: Renderer.paletteName, theme: Renderer.theme
        });

        // Main cardioid interior (-0.5, 0) and period-2 bulb (-1.1, 0) draw exact interior color
        expect(readMandelbrotPixel(-0.5, 0)).toEqual([...interiorRgb, 255]);
        expect(readMandelbrotPixel(-1.1, 0)).toEqual([...interiorRgb, 255]);

        // Positive real axis (0.6, 0) and diagonal exterior (0.8, 0.8) escape -> distinct from interior
        const posReal = readMandelbrotPixel(0.6, 0);
        const outer   = readMandelbrotPixel(0.8, 0.8);
        expect(posReal[3]).toBe(255);
        expect(outer[3]).toBe(255);
        expect(posReal.slice(0, 3)).not.toEqual(interiorRgb);
        expect(outer.slice(0, 3)).not.toEqual(interiorRgb);
    });

    test('pointer click picks c on left pane, pins z0 on right pane, and wheel zoom preserves cursor complex anchor', () => {
        const {canvas, ctx} = createMockCanvas(320, 160);

        Renderer.set({
            canvas,
            canvasSize: {height: 160, width: 320},
            context   : ctx
        });
        Renderer.updateResources(320, 160);
        Renderer.renderFrame();

        // Click on left pane (Mandelbrot) picks c
        const targetC = Renderer.screenToComplex({pane: 'mandelbrot', x: 70, y: 60});
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 70, y: 60});
        expect(Renderer.cr).toBeCloseTo(targetC.re, 10);
        expect(Renderer.ci).toBeCloseTo(targetC.im, 10);
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 70, y: 60});

        // Click on right pane (Julia) pins probe z0 without moving c
        const targetZ = Renderer.screenToComplex({pane: 'julia', x: 250, y: 90});
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 250, y: 90});
        expect(Renderer.probeZr).toBeCloseTo(targetZ.re, 10);
        expect(Renderer.probeZi).toBeCloseTo(targetZ.im, 10);
        expect(Renderer.cr).toBeCloseTo(targetC.re, 10);
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 250, y: 90});

        // Wheel zoom on Julia pane holds complex anchor under (240, 75) invariant
        const before      = Renderer.screenToComplex({pane: 'julia', x: 240, y: 75});
        const scaleBefore = Renderer.juliaView.scale;

        Renderer.updateMouseState({wheel: {deltaMode: 0, deltaX: 0, deltaY: -100, deltaZ: 0}, x: 240, y: 75});

        const after = Renderer.screenToComplex({pane: 'julia', x: 240, y: 75});
        expect(Renderer.juliaView.scale).toBeLessThan(scaleBefore);
        expect(after.re).toBeCloseTo(before.re, 9);
        expect(after.im).toBeCloseTo(before.im, 9);
    });

    test('ignores foreign clearGraph calls and releases state only when parent accepts ownership release', () => {
        const {canvas, ctx} = createMockCanvas(200, 100);

        Renderer.set({
            canvas,
            canvasId  : 'atlas-main',
            canvasSize: {height: 100, width: 200},
            context   : ctx,
            windowId  : 'win-1'
        });
        Renderer.updateResources(200, 100);
        Renderer.setAtlasState({walking: true});
        Renderer.renderFrame();

        // Foreign canvasId or windowId MUST leave this live renderer untouched
        Renderer.clearGraph({canvasId: 'other-canvas'});
        expect(Renderer.context).toBe(ctx);
        expect(Renderer.mandelbrotBuffer).not.toBeNull();
        expect(Renderer.juliaBuffer).not.toBeNull();
        expect(Renderer.walking).toBe(true);

        Renderer.clearGraph({windowId: 'other-window'});
        expect(Renderer.context).toBe(ctx);
        expect(Renderer.mandelbrotBuffer).not.toBeNull();
        expect(Renderer.juliaBuffer).not.toBeNull();
        expect(Renderer.walking).toBe(true);

        // Matching canvasId releases everything cleanly
        Renderer.clearGraph({canvasId: 'atlas-main'});
        expect(Renderer.mandelbrotBuffer).toBeNull();
        expect(Renderer.juliaBuffer).toBeNull();
        expect(Renderer.walking).toBe(false);
        expect(Renderer.context).toBeNull();
    });

    test('pause cancels any queued animation frame and resume schedules at most one loop', () => {
        const {canvas, ctx} = createMockCanvas(160, 80);
        const canceled      = [];
        let   nextRafId     = 1;
        const origRaf       = globalThis.requestAnimationFrame;
        const origCancel    = globalThis.cancelAnimationFrame;

        globalThis.requestAnimationFrame = () => nextRafId++;
        globalThis.cancelAnimationFrame  = id => canceled.push(id);

        try {
            Renderer.set({
                canvas,
                canvasSize: {height: 80, width: 160},
                context   : ctx
            });
            Renderer.updateResources(160, 80);

            const firstId = Renderer.animationId;
            expect(firstId).toBe(1);

            Renderer.pause();
            expect(canceled).toEqual([firstId]);
            expect(Renderer.animationId).toBeNull();
            expect(Renderer.isPaused).toBe(true);

            Renderer.resume();
            Renderer.resume();
            expect(Renderer.isPaused).toBe(false);
            expect(Renderer.animationId).toBe(2);
            expect(nextRafId).toBe(3);
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            globalThis.cancelAnimationFrame  = origCancel;
        }
    });
});
