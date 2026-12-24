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

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Renderer       from '../../../../../../examples/component/billiardSurface/canvas/Renderer.mjs';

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
    })
});
