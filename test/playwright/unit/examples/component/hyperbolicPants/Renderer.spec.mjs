/**
 * @file test/playwright/unit/examples/component/hyperbolicPants/Renderer.spec.mjs
 * @summary Verifies pointer hit-testing and outside-plate press safety, interactive Mirzakhani partition bar
 * scrubbing, basepoint & aim-angle dragging on the Universal Cover, cuff-length mutations preserving x / l1,
 * theme palette overrides, responsive desktop/portrait rendering, and Viewport accessibility/descriptor hooks.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'HyperbolicPantsRendererTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import GeometryDraw          from '../../../../../../examples/component/hyperbolicPants/canvas/GeometryDraw.mjs';
import PantsMath             from '../../../../../../examples/component/hyperbolicPants/PantsMath.mjs';
import PlateDraw             from '../../../../../../examples/component/hyperbolicPants/canvas/PlateDraw.mjs';
import Renderer              from '../../../../../../examples/component/hyperbolicPants/canvas/Renderer.mjs';
import Viewport              from '../../../../../../examples/component/hyperbolicPants/Viewport.mjs';
import ViewportStateProvider from '../../../../../../examples/component/hyperbolicPants/ViewportStateProvider.mjs';

const createStubContext = (width, height) => {
    const arcs  = [];
    const texts = [];
    const noop  = () => {};

    const ctx = {
        arc         : (x, y, r) => arcs.push({r, x, y}),
        beginPath   : noop,
        canvas      : {height, width},
        clip        : noop,
        closePath   : noop,
        fill        : noop,
        fillRect    : noop,
        fillText    : (text, x, y) => texts.push({text, x, y}),
        lineTo      : noop,
        moveTo      : noop,
        rect        : noop,
        restore     : noop,
        save        : noop,
        setLineDash : noop,
        setTransform: noop,
        stroke      : noop,
        strokeRect  : noop
    };

    return {arcs, ctx, texts}
};

const resetRenderer = (width=1200, height=800, preset='regular') => {
    Renderer.clearGraph();
    Renderer.setTheme('light');
    Renderer.setPalette({palette: null});
    Renderer.setOptions({altitudes: true, collars: true, tiling: true});
    Renderer.setPreset({preset});
    Renderer.setSweeping({sweeping: false});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.hyperbolicPants.canvas.Renderer', () => {
    test('presses outside all plates leave ray state untouched and leave clears drag/hover state', () => {
        resetRenderer(1200, 800, 'regular');

        const before = Renderer.getTelemetry();

        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 2, y: 2});
        Renderer.updateMouseState({buttons: 1, x: 4, y: 4});
        expect(Renderer.dragState).toBeNull();

        const after = Renderer.getTelemetry();
        expect(after.x).toBeCloseTo(before.x, 12);
        expect(after.theta).toBeCloseTo(before.theta, 12);

        const cover = Renderer.plates.cover;
        Renderer.updateMouseState({buttons: 0, x: cover.x + cover.w * 0.5, y: cover.y + cover.h * 0.5});
        expect(Renderer.hoverPlate).toBe('cover');

        Renderer.updateMouseState({leave: true});
        expect(Renderer.hoverPlate).toBeNull();
        expect(Renderer.dragState).toBeNull();

        Renderer.clearGraph()
    });

    test('clicking and dragging the Mirzakhani partition bar maps x across B_3, simple core, and B_2 and resets theta', () => {
        resetRenderer(1200, 800, 'regular');
        Renderer.setRayParams({theta: 0.4});
        Renderer.setSweeping({sweeping: true});

        const bar  = PlateDraw.partitionBarRect(Renderer.plates.bar);
        const midY = bar.y + bar.h * 0.5;

        // Click near left edge (inside B_3)
        const leftX = bar.x + bar.w * 0.05;
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: leftX, y: midY});
        let tel = Renderer.getTelemetry();
        expect(tel.sweeping).toBe(false);
        expect(tel.theta).toBe(0);
        expect(tel.fate).toBe('cuff3');

        // Drag to center of H+ (uOrtho -> simple return to cuff1)
        const coreX = bar.x + bar.w * 0.25;
        Renderer.updateMouseState({buttons: 1, x: coreX, y: midY});
        tel = Renderer.getTelemetry();
        expect(tel.fate).toBe('cuff1');

        // Drag to midpoint seam (inside B_2)
        const b2X = bar.x + bar.w * 0.48;
        Renderer.updateMouseState({buttons: 1, x: b2X, y: midY});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: b2X, y: midY});
        tel = Renderer.getTelemetry();
        expect(tel.fate).toBe('cuff2');

        Renderer.clearGraph()
    });

    test('dragging the cuff basepoint and aim handle updates x and theta, and setCuffLengths preserves x / l1', () => {
        resetRenderer(1200, 800, 'regular');

        const view  = GeometryDraw.coverView(Renderer.plates.cover);
        const start = GeometryDraw.diskToScreen(Renderer.ray.startDisk, view);
        const x0    = Renderer.getTelemetry().x;

        // Drag cuff basepoint horizontally along beta_1 on the Universal Cover
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: start.x, y: start.y});
        expect(Renderer.dragState?.kind).toBe('basepoint');
        Renderer.updateMouseState({buttons: 1, x: start.x + 36, y: start.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: start.x + 36, y: start.y});
        expect(Math.abs(Renderer.getTelemetry().x - x0)).toBeGreaterThan(0.05);

        const handle = GeometryDraw.aimHandleScreen({ray: Renderer.ray, view});

        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: handle.x, y: handle.y});
        expect(Renderer.dragState?.kind).toBe('aim');

        Renderer.updateMouseState({buttons: 1, x: handle.x + 25, y: handle.y + 4});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: handle.x + 25, y: handle.y + 4});
        expect(Math.abs(Renderer.getTelemetry().theta)).toBeGreaterThan(0.05);

        // setCuffLengths preserves relative x/l1 and clamps out-of-range inputs
        Renderer.setRayParams({x: 1.5});
        const updated = Renderer.setCuffLengths({l1: 4.0, l2: 0.1, l3: 9.0});
        expect(updated.l1).toBe(4.0);
        expect(updated.l2).toBe(0.4);
        expect(updated.l3).toBe(5.0);
        expect(updated.x).toBeCloseTo(3.0, 10);

        Renderer.clearGraph()
    });

    test('wheel reports through updateMouseState rotate theta and shift x over the bar or with Shift', () => {
        resetRenderer(1200, 800, 'regular');

        const {bar, cover} = Renderer.plates;
        const wheel        = (plate, data) => Renderer.updateMouseState({x: plate.x + plate.w * 0.5, y: plate.y + plate.h * 0.5, ...data});

        wheel(cover, {wheel: {deltaX: 0, deltaY: 100}});
        expect(Renderer.theta).toBeCloseTo(0.06, 12);
        wheel(cover, {wheel: {deltaX: 0, deltaY: -5}});
        expect(Renderer.theta).toBeCloseTo(0.057, 12);
        wheel(cover, {wheel: {deltaX: 0, deltaY: 0}});
        expect(Renderer.theta).toBeCloseTo(0.057, 12);

        wheel(bar, {wheel: {deltaX: 0, deltaY: 100}});
        expect(Renderer.rayX).toBeCloseTo(0.55, 12);
        wheel(cover, {shiftKey: true, wheel: {deltaX: -100, deltaY: 0}});
        expect(Renderer.rayX).toBeCloseTo(0.5, 12);
        expect(Renderer.theta).toBeCloseTo(0.057, 12);

        Renderer.clearGraph()
    });

    test('nudges, sweep advancement, overlay flags, and preset reset update state and rendered output', () => {
        resetRenderer(1200, 800, 'regular');

        Renderer.nudgeState({dTheta: 0.2, dx: -0.6});
        expect(Renderer.rayX).toBeCloseTo(1.9, 12);
        expect(Renderer.theta).toBeCloseTo(0.2, 12);

        Renderer.advanceSweep(1);
        expect(Renderer.rayX).toBeCloseTo(0.08, 12);
        expect(Renderer.theta).toBe(0);

        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;

        try {
            const allOn = createStubContext(1200, 800);
            Renderer.context = allOn.ctx;
            Renderer.render();

            Renderer.setOptions({altitudes: false, collars: false, tiling: false});
            expect(Renderer.options).toEqual({altitudes: false, collars: false, tiling: false});

            const allOff = createStubContext(1200, 800);
            Renderer.context = allOff.ctx;
            Renderer.render();
            expect(allOff.arcs.length).toBeLessThan(allOn.arcs.length);
        } finally {
            globalThis.requestAnimationFrame = origRaf
        }

        Renderer.setCuffLengths({l1: 3});
        expect(Renderer.resetPreset()).toMatchObject({l1: 2, theta: 0, x: 0.5});

        Renderer.clearGraph()
    });

    test('ViewportStateProvider presetSummary tracks canonical preset lengths vs custom cuffs', () => {
        const provider  = Neo.create(ViewportStateProvider);
        const {summary} = PantsMath.getPreset('regular');

        expect(provider.getData('presetSummary')).toBe(summary);
        provider.setData('l1', 3.2);
        expect(provider.getData('presetSummary')).toBe('Custom cuffs ℓ=(3.20, 2.00, 2.00) · Reset restores Regular');
        provider.setData('l1', 2);
        expect(provider.getData('presetSummary')).toBe(summary);

        provider.destroy()
    });

    test('host setPalette merges over theme defaults and desktop/portrait layouts render cleanly without clipping', () => {
        resetRenderer(1200, 800, 'asymmetric');

        Renderer.setTheme('dark');
        Renderer.setPalette({palette: {background: '#101820', cuff1: '#00ffd5'}});

        const colors = Renderer.getColors();
        expect(colors.background).toBe('#101820');
        expect(colors.cuff1).toBe('#00ffd5');
        expect(colors.cuff2).toBe(Renderer.constructor.colors.dark.cuff2);

        // Desktop 1200x800 uses side-by-side layout and 1-line legend
        expect(Renderer.plates.stacked).toBe(false);
        expect(Renderer.getLegendLines(1200)).toHaveLength(1);

        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;

        try {
            // Render desktop frame
            const desktop = createStubContext(1200, 800);
            Renderer.context = desktop.ctx;
            Renderer.render();
            expect(desktop.texts.some(t => t.text.includes('Universal Cover'))).toBe(true);
            expect(desktop.texts.some(t => t.text.includes('Quotient Hexagon'))).toBe(true);
            expect(desktop.texts.some(t => t.text.includes('Mirzakhani–McShane Partition'))).toBe(true);

            // Portrait 390x844 stacks plates vertically and wraps legend into 2 concise lines <= 48 chars
            Renderer.updateSize({devicePixelRatio: 2, height: 844, width: 390});
            expect(Renderer.plates.stacked).toBe(true);

            const portraitLegend = Renderer.getLegendLines(390);
            expect(portraitLegend).toHaveLength(2);
            expect(portraitLegend[0]).toContain('Tap');
            expect(portraitLegend[0]).not.toContain('Drag');
            expect(portraitLegend[0].length).toBeLessThanOrEqual(48);
            expect(portraitLegend[1].length).toBeLessThanOrEqual(48);

            const portrait = createStubContext(390, 844);
            Renderer.context = portrait.ctx;
            Renderer.render();
            const drawn = portrait.texts.map(t => t.text);
            expect(drawn).toContain(portraitLegend[0]);
            expect(drawn).toContain(portraitLegend[1]);
            expect(drawn).toContain('Tap x ∈ [0, ℓ₁)')
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('Viewport telemetry omits role=status while announcer carries role=status and exposes child config descriptors', () => {
        const cfg   = Viewport.config;
        const items = cfg.items;

        expect(items.telemetry.role).toBeUndefined();
        expect(items.announcer.role).toBe('status');
        expect(Object.hasOwn(cfg, 'canvasConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'controlsConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'headerConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'telemetryConfig')).toBe(true);
        expect(typeof Viewport.prototype.afterSetCanvasConfig === 'function' || 'canvasConfig' in Viewport.prototype).toBe(true)
    })
});
