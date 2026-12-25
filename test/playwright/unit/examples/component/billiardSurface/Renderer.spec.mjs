/**
 * @file test/playwright/unit/examples/component/billiardSurface/Renderer.spec.mjs
 * @summary Verifies pointer drag isolation outside both plates, aim and `SL(2, R)` Teichmüller drags,
 * periodic vs. ergodic slope snapping, host theme palette overrides, responsive phone legend layout,
 * and live telemetry without requiring a browser.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'BilliardSurfaceExampleRendererTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
import Renderer           from '../../../../../../examples/component/billiardSurface/canvas/Renderer.mjs';
import TranslationSurface from '../../../../../../examples/component/billiardSurface/TranslationSurface.mjs';

/**
 * @summary Builds a minimal 2D rendering context stub that records drawn text calls for layout assertions.
 * @param {Number} width
 * @param {Number} height
 * @returns {{ctx: Object, texts: Array<{text: String, x: Number, y: Number}>}}
 */
const createStubContext = (width, height) => {
    const texts = [];
    const noop  = () => {};

    const ctx = {
        arc             : noop,
        beginPath       : noop,
        canvas          : {height, width},
        clip            : noop,
        closePath       : noop,
        fill            : noop,
        fillRect        : noop,
        fillText        : (text, x, y) => texts.push({text, x, y}),
        lineTo          : noop,
        moveTo          : noop,
        quadraticCurveTo: noop,
        restore         : noop,
        save            : noop,
        setLineDash     : noop,
        setTransform    : noop,
        stroke          : noop
    };

    return {ctx, texts}
};

/**
 * @summary Resets the singleton renderer to a deterministic `'golden-l'` baseline at requested CSS size.
 * @param {Number} [width=1200]
 * @param {Number} [height=800]
 */
const resetRenderer = (width = 1200, height = 800) => {
    Renderer.clearGraph();
    Renderer.setTheme('light');
    Renderer.setPalette({palette: null});
    Renderer.setPreset({preset: 'golden-l'});
    Renderer.setOptions({bounces: 110, heatmap: true, portals: true, unfoldingGrid: true});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.billiardSurface.Renderer', () => {
    test('a press outside both plates after an SL(2, R) drag leaves flow and aim untouched', () => {
        resetRenderer(1200, 800);

        const
            {ctx}   = createStubContext(1200, 800),
            sPlate  = Renderer.plates.surface,
            origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context                 = ctx;

        try {
            // Drag inside the unfolded surface plate to apply SL(2, R) stretch and shear
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sPlate.cx, y: sPlate.cy});
            Renderer.updateMouseState({buttons: 1, x: sPlate.cx + 70, y: sPlate.cy - 45});
            Renderer.render();
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sPlate.cx + 70, y: sPlate.cy - 45});

            const
                savedAngle   = Renderer.angle,
                savedShear   = Renderer.shear,
                savedStretch = Renderer.stretch;

            expect(Math.abs(savedStretch)).toBeGreaterThan(0.1);
            expect(Math.abs(savedShear)).toBeGreaterThan(0.1);

            // Press primary button outside both plates, move while held, and render
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 8, y: 8});
            Renderer.updateMouseState({buttons: 1, x: 90, y: 12});
            Renderer.render();

            expect(Renderer.dragState).toBeNull();
            expect(Renderer.angle).toBeCloseTo(savedAngle, 12);
            expect(Renderer.stretch).toBeCloseTo(savedStretch, 12);
            expect(Renderer.shear).toBeCloseTo(savedShear, 12);

            // Leave mid-drag clears both dragState and hoverPlate
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sPlate.cx, y: sPlate.cy});
            expect(Renderer.dragState?.active).toBe(true);
            Renderer.updateMouseState({leave: true});
            expect(Renderer.dragState).toBeNull();
            expect(Renderer.hoverPlate).toBeNull()
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('clicking empty background or excised L-notch changes nothing while interior clicks aim the ray', () => {
        resetRenderer(1200, 800);

        const
            bPlate    = Renderer.plates.billiard,
            origAngle = Renderer.angle,
            notchPt   = Renderer.worldToScreen({x: 1.35, y: 1.35}, bPlate);

        // Clicking inside the excised L-table notch is outside P
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: notchPt.x, y: notchPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: notchPt.x, y: notchPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: notchPt.x, y: notchPt.y});
        expect(Renderer.angle).toBeCloseTo(origAngle, 12);

        // Clicking inside P aims ray from origin toward the clicked point
        const targetPt = Renderer.worldToScreen({x: 1.25, y: 0.25}, bPlate);
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: targetPt.x, y: targetPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: targetPt.x, y: targetPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: targetPt.x, y: targetPt.y});

        const expected = Math.atan2(0.25 - Renderer.origin.y, 1.25 - Renderer.origin.x);
        expect(Renderer.angle).toBeCloseTo(expected, 5)
    });

    test('periodic vs. ergodic slope snap and hover telemetry report accurate state', () => {
        resetRenderer(1200, 800);

        Renderer.snapSlope({kind: 'periodic'});
        const perTel = Renderer.getTelemetry();
        expect(perTel.periodic).toBe(true);
        expect(perTel.det).toBeCloseTo(1, 12);
        expect(perTel.genus).toBe(2);

        Renderer.snapSlope({kind: 'ergodic'});
        const ergTel = Renderer.getTelemetry();
        expect(ergTel.periodic).toBe(false);
        expect(ergTel.l2Error).toBeLessThan(perTel.l2Error);

        // Hover on surface plate reports 'surface', then clears on leave
        const sPlate = Renderer.plates.surface;
        Renderer.updateMouseState({buttons: 0, x: sPlate.cx, y: sPlate.cy});
        expect(Renderer.getTelemetry().hoverPlate).toBe('surface');

        Renderer.updateMouseState({leave: true});
        expect(Renderer.getTelemetry().hoverPlate).toBeNull()
    });

    test('host theme palette overrides merge over static fallback and narrow phone viewports wrap legend', () => {
        resetRenderer(390, 844);

        Renderer.setPalette({
            palette: {
                background: 'rgb(244, 238, 226)',
                plateFill : 'rgb(253, 249, 239)'
            }
        });

        const merged = Renderer.getColors();
        expect(merged.background).toBe('rgb(244, 238, 226)');
        expect(merged.plateFill).toBe('rgb(253, 249, 239)');
        expect(merged.rayColor).toBe(Renderer.constructor.colors.light.rayColor);

        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;

        try {
            const narrow = createStubContext(390, 844);
            Renderer.context = narrow.ctx;
            Renderer.render();

            const narrowLegend = narrow.texts.filter(entry => entry.y > 800);
            expect(narrowLegend.length).toBe(2);
            for (const line of narrowLegend) {
                expect(line.text.length).toBeLessThanOrEqual(48)
            }

            const wide = createStubContext(1200, 800);
            Renderer.context = wide.ctx;
            Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
            Renderer.render();

            const wideLegend = wide.texts.filter(entry => entry.y > 760);
            expect(wideLegend.length).toBe(1)
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf;
            Renderer.setPalette({palette: null})
        }
    });

    test('dragging origin onto a boundary or reflex corner keeps every rendered segment inside P', () => {
        resetRenderer(1440, 756);

        const
            {ctx}   = createStubContext(1440, 756),
            origRaf = globalThis.requestAnimationFrame,
            bPlate  = Renderer.plates.billiard,
            verts   = Renderer.geometry.billiardVerts;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context                 = ctx;

        try {
            // Aim at (0.22, 0.57) from default (0.42, 0.37) -> 135 deg
            const aimPt = Renderer.worldToScreen({x: 0.22, y: 0.57}, bPlate);
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: aimPt.x, y: aimPt.y});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: aimPt.x, y: aimPt.y});
            Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: aimPt.x, y: aimPt.y});

            // Drag origin handle directly onto top-right boundary edge (1.4, 1)
            const
                origStart = Renderer.worldToScreen(Renderer.origin, bPlate),
                edgePt    = Renderer.worldToScreen({x: 1.4, y: 1}, bPlate);

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: origStart.x, y: origStart.y});
            Renderer.updateMouseState({buttons: 1, x: edgePt.x, y: edgePt.y});
            Renderer.render();
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: edgePt.x, y: edgePt.y});

            const segs = Renderer.trajectory.billiardSegments;
            expect(segs.length).toBeGreaterThan(0);

            for (const seg of segs) {
                for (const f of [0.1, 0.5, 0.9]) {
                    const pt = {x: seg.x1 + (seg.x2 - seg.x1) * f, y: seg.y1 + (seg.y2 - seg.y1) * f};
                    expect(TranslationSurface.pointInPolygon(pt, verts)).toBe(true)
                }
            }

            // Reset, aim toward excised notch (45 deg via interior click) and drag origin onto reflex corner (1, 1)
            resetRenderer(1440, 756);
            Renderer.context = ctx;
            const
                bPlate2  = Renderer.plates.billiard,
                aim45    = Renderer.worldToScreen({x: 0.92, y: 0.87}, bPlate2),
                orig45   = Renderer.worldToScreen(Renderer.origin, bPlate2),
                cornerPt = Renderer.worldToScreen({x: 1, y: 1}, bPlate2);

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: aim45.x, y: aim45.y});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: aim45.x, y: aim45.y});
            Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: aim45.x, y: aim45.y});

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: orig45.x, y: orig45.y});
            Renderer.updateMouseState({buttons: 1, x: cornerPt.x, y: cornerPt.y});
            Renderer.render();
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: cornerPt.x, y: cornerPt.y});

            expect(Renderer.trajectory.hitCorner).toBe(true);
            expect(Renderer.trajectory.periodic).toBe(false);
            expect(Renderer.trajectory.billiardSegments.length).toBe(0);

            // From reflex corner (1, 1), aim strictly into P interior (225 deg via interior click) -> valid ray
            const aim225 = Renderer.worldToScreen({x: 0.4, y: 0.4}, bPlate2);
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: aim225.x, y: aim225.y});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: aim225.x, y: aim225.y});
            Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: aim225.x, y: aim225.y});

            expect(Renderer.trajectory.billiardSegments.length).toBeGreaterThan(0);
            for (const seg of Renderer.trajectory.billiardSegments) {
                const mid = {x: (seg.x1 + seg.x2) / 2, y: (seg.y1 + seg.y2) / 2};
                expect(TranslationSurface.pointInPolygon(mid, verts)).toBe(true)
            }
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('SL(2, R) deformed M plate and all portals fit strictly inside desktop and phone viewports across full extrema', () => {
        const
            origRaf = globalThis.requestAnimationFrame,
            extrema = [
                {shear:  0,     stretch:  0.75},
                {shear:  0,     stretch: -0.75},
                {shear:  1.25,  stretch:  0.75},
                {shear: -1.25,  stretch:  0.75},
                {shear:  1.25,  stretch: -0.75},
                {shear: -1.25,  stretch: -0.75}
            ];

        globalThis.requestAnimationFrame = () => 1;

        try {
            // 1. Real desktop drag witness: press M center and drag horizontally to x = 1438 on 1440x756
            resetRenderer(1440, 756);
            const {ctx} = createStubContext(1440, 756);
            Renderer.context = ctx;

            const sPlate0 = Renderer.plates.surface;
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sPlate0.cx, y: sPlate0.cy});
            Renderer.updateMouseState({buttons: 1, x: 1438, y: sPlate0.cy});
            Renderer.render();
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 1438, y: sPlate0.cy});

            const tel = Renderer.getTelemetry();
            expect(tel.stretch).toBeCloseTo(0.75, 4);
            expect(tel.shear).toBeCloseTo(0, 4);
            expect(tel.det).toBeCloseTo(1, 12);

            const
                matMax = TranslationSurface.sl2Matrix({shear: Renderer.shear, stretch: Renderer.stretch}),
                sPlate = Renderer.plates.surface;

            for (const v of Renderer.geometry.surfaceVerts) {
                const pt = Renderer.worldToScreen(TranslationSurface.applySl2(v, matMax), sPlate);
                expect(pt.x).toBeGreaterThanOrEqual(sPlate.cx - sPlate.halfW + 10);
                expect(pt.x).toBeLessThanOrEqual(1440 - 16);
                expect(pt.y).toBeGreaterThanOrEqual(sPlate.cy - sPlate.halfH + 10);
                expect(pt.y).toBeLessThanOrEqual(756 - 24)
            }

            // Hit-testing on deformed center remains coherent with live fitted scale
            expect(Renderer.hitTestPlate(sPlate.cx, sPlate.cy)?.plate).toBe('surface');

            // 2. Full extrema sweep across desktop (1440x756) and phone (390x700) for every preset
            for (const {height, width} of [{height: 756, width: 1440}, {height: 700, width: 390}]) {
                for (const preset of TranslationSurface.presets) {
                    resetRenderer(width, height);
                    Renderer.setPreset({preset: preset.id});

                    for (const {shear, stretch} of extrema) {
                        Renderer.stretch = stretch;
                        Renderer.shear   = shear;
                        Renderer.plates  = Renderer.computePlates(width, height);

                        const
                            mat    = TranslationSurface.sl2Matrix({shear, stretch}),
                            plate  = Renderer.plates.surface,
                            bPlate = Renderer.plates.billiard;

                        expect(TranslationSurface.sl2Determinant(mat)).toBeCloseTo(1, 12);

                        for (const v of Renderer.geometry.surfaceVerts) {
                            const pt = Renderer.worldToScreen(TranslationSurface.applySl2(v, mat), plate);

                            expect(pt.x).toBeGreaterThanOrEqual(10);
                            expect(pt.x).toBeLessThanOrEqual(width - 10);
                            expect(pt.y).toBeGreaterThanOrEqual(plate.cy - plate.halfH + 8);
                            expect(pt.y).toBeLessThanOrEqual(plate.cy + plate.halfH - 8);

                            if (!Renderer.plates.stacked) {
                                expect(pt.x).toBeGreaterThan(bPlate.cx + bPlate.halfW)
                            } else {
                                expect(pt.y).toBeGreaterThan(bPlate.cy + bPlate.halfH)
                            }
                        }

                        for (const pair of Renderer.geometry.portalPairs) {
                            for (const end of [pair.a1, pair.a2, pair.b1, pair.b2]) {
                                const pt = Renderer.worldToScreen(TranslationSurface.applySl2(end, mat), plate);
                                expect(pt.x).toBeGreaterThanOrEqual(10);
                                expect(pt.x).toBeLessThanOrEqual(width - 10)
                            }
                        }
                    }
                }
            }
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('resetFlow waits until easing reaches identity and yields if a drag or clear interrupts it', async () => {
        resetRenderer(1200, 800);

        const
            {ctx}   = createStubContext(1200, 800),
            origRaf = globalThis.requestAnimationFrame,
            sPlate  = Renderer.plates.surface;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context                 = ctx;

        try {
            Renderer.stretch = 0.75;
            Renderer.shear   = 0.4;

            const completed = Renderer.resetFlow();

            expect(Renderer.targetFlow).toEqual({shear: 0, stretch: 0});
            expect(Renderer.getTelemetry().stretch).toBeCloseTo(0.75, 4);

            for (let i = 0; i < 80 && Renderer.targetFlow; i++) {
                Renderer.render()
            }

            expect(await completed).toBe(true);
            expect(Renderer.targetFlow).toBeNull();
            expect(Renderer.getTelemetry().stretch).toBe(0);
            expect(Renderer.getTelemetry().shear).toBe(0);
            expect(Renderer.getTelemetry().det).toBeCloseTo(1, 12);

            Renderer.stretch = 0.5;
            Renderer.shear   = -0.3;

            const interrupted = Renderer.resetFlow();
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sPlate.cx, y: sPlate.cy});

            expect(await interrupted).toBe(false);
            expect(Renderer.targetFlow).toBeNull();
            expect(Renderer.stretch).toBeCloseTo(0.5, 4);

            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sPlate.cx, y: sPlate.cy});

            const cleared = Renderer.resetFlow();
            Renderer.clearGraph();

            expect(await cleared).toBe(false);
            expect(Renderer.resetWaiters.length).toBe(0)
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('resetFlow snaps without a canvas, a later reset replaces the first waiter, and a stale clearGraph keeps the live ease', async () => {
        resetRenderer(1200, 800);

        const
            {ctx}   = createStubContext(1200, 800),
            origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context                 = null;
        Renderer.stretch                 = 0.6;
        Renderer.shear                   = -0.2;

        try {
            expect(await Renderer.resetFlow()).toBe(true);
            expect(Renderer.targetFlow).toBeNull();
            expect(Renderer.getTelemetry().stretch).toBe(0);
            expect(Renderer.getTelemetry().shear).toBe(0);
            expect(Renderer.resetWaiters.length).toBe(0);

            Renderer.context = ctx;
            Renderer.stretch = 0.55;
            Renderer.shear   = 0.25;

            const first  = Renderer.resetFlow(),
                  second = Renderer.resetFlow();

            expect(await first).toBe(false);
            expect(Renderer.targetFlow).toEqual({shear: 0, stretch: 0});
            expect(Renderer.resetWaiters.length).toBe(1);

            Renderer.canvasId = 'live-canvas';
            Renderer.windowId = 'live-window';
            Renderer.clearGraph({canvasId: 'stale-canvas', windowId: 'live-window'});
            Renderer.clearGraph({canvasId: 'live-canvas', windowId: 'stale-window'});

            expect(Renderer.targetFlow).toEqual({shear: 0, stretch: 0});
            expect(Renderer.resetWaiters.length).toBe(1);
            expect(Renderer.context).toBe(ctx);

            for (let i = 0; i < 80 && Renderer.targetFlow; i++) {
                Renderer.render()
            }

            expect(await second).toBe(true);
            expect(Renderer.getTelemetry().stretch).toBe(0);
            expect(Renderer.getTelemetry().shear).toBe(0)
        } finally {
            Renderer.canvasId                = null;
            Renderer.windowId                = null;
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('destroy settles a pending resetFlow waiter', async () => {
        resetRenderer(1200, 800);

        const
            {ctx}   = createStubContext(1200, 800),
            origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context                 = ctx;
        Renderer.stretch                 = 0.4;
        Renderer.shear                   = 0.2;

        try {
            const pending = Renderer.resetFlow();

            expect(Renderer.resetWaiters.length).toBe(1);
            Renderer.destroy();

            expect(await pending).toBe(false)
        } finally {
            Renderer.context                 = null;
            Renderer.animationId             = null;
            globalThis.requestAnimationFrame = origRaf
        }
    })
});
