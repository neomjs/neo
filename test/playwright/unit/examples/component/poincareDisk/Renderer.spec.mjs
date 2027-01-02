/**
 * @file test/playwright/unit/examples/component/poincareDisk/Renderer.spec.mjs
 * @summary Verifies pointer drag lifecycle, exact Klein-polygon hit testing, bulk interior curvature reporting,
 * responsive legend rendering, host theme palette overrides, and live hover telemetry on the Poincaré–Klein
 * CanvasWorker renderer without requiring a browser.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'PoincareDiskExampleRendererTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import HyperbolicAtlas from '../../../../../../examples/component/poincareDisk/HyperbolicAtlas.mjs';
import Renderer        from '../../../../../../examples/component/poincareDisk/canvas/Renderer.mjs';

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
 * @summary Resets the singleton renderer to a deterministic `{7, 3}` baseline at the requested CSS dimensions.
 * @param {Number} [width=1200]
 * @param {Number} [height=800]
 */
const resetRenderer = (width = 1200, height = 800) => {
    Renderer.clearGraph();
    Renderer.setTheme('light');
    Renderer.setPalette({palette: null});
    Renderer.setInteractionMode({mode: 'explore'});
    Renderer.setOverlays({curvature: true, dualGraph: true, geodesics: true});
    Renderer.setTiling({tiling: '7-3'});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.poincareDisk.Renderer', () => {
    test('a press outside both disks after a drag leaves the hyperbolic view untouched', () => {
        resetRenderer(1200, 800);

        const {ctx}   = createStubContext(1200, 800);
        const plate   = Renderer.plates.poincare;
        const origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context = ctx;

        try {
            // Drag inside the Poincaré disk to move the plane away from the origin
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: plate.cx, y: plate.cy});
            Renderer.updateMouseState({buttons: 1, x: plate.cx + plate.r * 0.35, y: plate.cy - plate.r * 0.2});
            Renderer.render();
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: plate.cx + plate.r * 0.35, y: plate.cy - plate.r * 0.2});

            const afterDrag = {a: {...Renderer.view.a}, theta: Renderer.view.theta};
            expect(Math.hypot(afterDrag.a.x, afterDrag.a.y)).toBeGreaterThan(0.1);

            // Press primary button outside both disks and move while held, then render a frame
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 10, y: 10});
            Renderer.updateMouseState({buttons: 1, x: 40, y: 20});
            Renderer.render();

            expect(Renderer.dragState).toBeNull();
            expect(Renderer.view.a.x).toBeCloseTo(afterDrag.a.x, 12);
            expect(Renderer.view.a.y).toBeCloseTo(afterDrag.a.y, 12);
            expect(Renderer.view.theta).toBeCloseTo(afterDrag.theta, 12);

            // Leaving the canvas mid-drag clears both dragState and hoverTile
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: plate.cx, y: plate.cy});
            expect(Renderer.dragState?.active).toBe(true);
            Renderer.updateMouseState({leave: true});
            expect(Renderer.dragState).toBeNull();
            expect(Renderer.hoverTile).toBe(-1)
        } finally {
            Renderer.context = null;
            Renderer.animationId = null;
            globalThis.requestAnimationFrame = origRaf
        }
    });

    test('empty space inside the disk rim is no tile: cuts nothing and leaves S/T unchanged', () => {
        resetRenderer(1200, 800);

        const plate = Renderer.plates.poincare;

        // Locate a point inside the Poincaré disk (rSq < 0.985) outside every finite-patch tile
        let emptyPt = null;

        for (let i = 0; i < 36; i++) {
            const
                angle = (2 * Math.PI * i) / 36,
                x     = plate.cx + plate.r * 0.98 * Math.cos(angle),
                y     = plate.cy - plate.r * 0.98 * Math.sin(angle),
                hit   = Renderer.hitTestDisk(x, y);

            if (hit && Renderer.hitTestTile(hit.z) === -1) {
                emptyPt = {x, y};
                break
            }
        }

        expect(emptyPt).not.toBeNull();

        // Hover over empty space yields hoverTile = -1
        Renderer.updateMouseState({buttons: 0, x: emptyPt.x, y: emptyPt.y});
        expect(Renderer.hoverTile).toBe(-1);

        // Clicking empty space in 'cut' mode cuts nothing
        Renderer.setInteractionMode({mode: 'cut'});
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: emptyPt.x, y: emptyPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: emptyPt.x, y: emptyPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: emptyPt.x, y: emptyPt.y});
        expect(Renderer.blockedTiles.size).toBe(0);

        // Clicking empty space in 'explore' mode leaves sourceTile and targetTile untouched
        const
            origSource = Renderer.sourceTile,
            origTarget = Renderer.targetTile;

        Renderer.setInteractionMode({mode: 'explore'});
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: emptyPt.x, y: emptyPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: emptyPt.x, y: emptyPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: emptyPt.x, y: emptyPt.y});
        expect(Renderer.sourceTile).toBe(origSource);
        expect(Renderer.targetTile).toBe(origTarget);

        // Clicking the actual center tile (#0) in 'cut' mode DOES cut tile #0 (S/T are ring-2 tiles)
        Renderer.setInteractionMode({mode: 'cut'});
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: plate.cx, y: plate.cy});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: plate.cx, y: plate.cy});
        Renderer.updateMouseState({button: 0, buttons: 0, click: true, x: plate.cx, y: plate.cy});
        expect(Renderer.blockedTiles.has(0)).toBe(true)
    });

    test('uncut presets report exact bulk Ric_B, rim hover omits curvature, and dead modes/telemetry stay absent', () => {
        resetRenderer(1200, 800);

        const expectedRic = {
            '4-5': -1,
            '5-4': -2 / 5,
            '5-5': -6 / 5,
            '6-4': -2 / 3,
            '7-3': -4 / 7
        };

        for (const preset of HyperbolicAtlas.presets) {
            Renderer.setTiling({tiling: preset.id});
            const telemetry = Renderer.getTelemetry();

            expect(telemetry.meanRic).toBeCloseTo(expectedRic[preset.id], 11);
            expect(telemetry.minRic).toBeCloseTo(expectedRic[preset.id], 11)
        }

        // Back to {7, 3}: verify dead 'route' mode is rejected
        Renderer.setTiling({tiling: '7-3'});
        Renderer.setInteractionMode({mode: 'cut'});
        Renderer.setInteractionMode({mode: 'route'});
        expect(Renderer.interactionMode).toBe('cut');

        // Hover central tile #0: live hover telemetry reports tile 0, d_H = 0, Ric_B = -4/7, and no unused keys
        const plate = Renderer.plates.poincare;
        Renderer.updateMouseState({buttons: 0, x: plate.cx, y: plate.cy});
        const onCenter = Renderer.getTelemetry();

        expect(onCenter.hoverTile).toBe(0);
        expect(onCenter.hoverDist).toBeCloseTo(0, 10);
        expect(onCenter.hoverRic).toBeCloseTo(-4 / 7, 11);
        expect('frames' in onCenter).toBe(false);
        expect('mode' in onCenter).toBe(false);
        expect('sourceTile' in onCenter).toBe(false);
        expect('targetTile' in onCenter).toBe(false);

        // Hover a rim tile: hoverTile resolves, hoverRic is null (neutral rim)
        const rimTile = Renderer.atlas.tiles.find(tile => !Renderer.atlas.interiorTiles.has(tile.id));
        expect(rimTile).toBeDefined();

        const rimX = plate.cx + rimTile.center.x * plate.r;
        const rimY = plate.cy - rimTile.center.y * plate.r;
        Renderer.updateMouseState({buttons: 0, x: rimX, y: rimY});
        const onRim = Renderer.getTelemetry();

        expect(onRim.hoverTile).toBe(rimTile.id);
        expect(onRim.hoverRic).toBeNull();

        // Pointer leave clears hover readout immediately
        Renderer.updateMouseState({leave: true});
        const afterLeave = Renderer.getTelemetry();
        expect(afterLeave.hoverTile).toBe(-1);
        expect(afterLeave.hoverDist).toBeNull();
        expect(afterLeave.hoverRic).toBeNull()
    });

    test('host theme palette overrides merge over static defaults and narrow viewports wrap the legend cleanly', () => {
        resetRenderer(390, 844);

        Renderer.setPalette({
            palette: {
                background: 'rgb(245, 245, 240)',
                diskFill  : 'rgb(255, 255, 255)'
            }
        });

        const merged = Renderer.getColors();
        expect(merged.background).toBe('rgb(245, 245, 240)');
        expect(merged.diskFill).toBe('rgb(255, 255, 255)');
        expect(merged.p1Color).toBe(Renderer.constructor.colors.light.p1Color);

        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;

        try {
            const narrow = createStubContext(390, 844);
            Renderer.context = narrow.ctx;
            Renderer.render();

            const narrowLegend = narrow.texts.filter(entry => entry.y > 800);
            expect(narrowLegend.length).toBe(2);
            for (const line of narrowLegend) {
                expect(line.text.length).toBeLessThanOrEqual(45);
                expect(line.text.toLowerCase()).not.toContain('shortest')
            }

            const wide = createStubContext(1200, 800);
            Renderer.context = wide.ctx;
            Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
            Renderer.render();

            const wideLegend = wide.texts.filter(entry => entry.y > 760);
            expect(wideLegend.length).toBe(1);
            expect(wideLegend[0].text.toLowerCase()).not.toContain('shortest')
        } finally {
            Renderer.context = null;
            Renderer.animationId = null;
            globalThis.requestAnimationFrame = origRaf;
            Renderer.setPalette({palette: null})
        }
    })
});
