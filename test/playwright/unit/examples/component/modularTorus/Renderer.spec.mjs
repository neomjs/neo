/**
 * @file test/playwright/unit/examples/component/modularTorus/Renderer.spec.mjs
 * @summary Verifies pointer hit-testing and outside-plate press safety, SL(2, Z) T/S action systole invariance,
 * out-of-domain drag reduction, host theme palette overrides, and responsive layout/legend wrapping on the
 * Flat Torus <-> Moduli Space CanvasWorker renderer without requiring a browser.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'ModularTorusRendererTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Renderer       from '../../../../../../examples/component/modularTorus/canvas/Renderer.mjs';
import Viewport       from '../../../../../../examples/component/modularTorus/Viewport.mjs';

/**
 * @summary Builds a minimal 2D rendering context stub that records drawn text and arc calls for layout assertions.
 * @param {Number} width
 * @param {Number} height
 * @returns {{arcs: Array<{r: Number, x: Number, y: Number}>, ctx: Object, texts: Array<{text: String, x: Number, y: Number}>}}
 */
const createStubContext = (width, height) => {
    const arcs  = [];
    const texts = [];
    const noop  = () => {};

    const ctx = {
        arc             : (x, y, r) => arcs.push({r, x, y}),
        beginPath       : noop,
        canvas          : {height, width},
        clip            : noop,
        closePath       : noop,
        ellipse         : noop,
        fill            : noop,
        fillRect        : noop,
        fillText        : (text, x, y) => texts.push({text, x, y}),
        lineTo          : noop,
        moveTo          : noop,
        quadraticCurveTo: noop,
        rect            : noop,
        restore         : noop,
        save            : noop,
        setLineDash     : noop,
        setTransform    : noop,
        stroke          : noop,
        strokeRect      : noop
    };

    return {arcs, ctx, texts}
};

/**
 * @summary Resets the singleton renderer to a deterministic paused baseline at the requested CSS dimensions.
 * @param {Number} [width=1200]
 * @param {Number} [height=800]
 * @param {String} [preset='square']
 */
const resetRenderer = (width=1200, height=800, preset='square') => {
    Renderer.clearGraph();
    Renderer.setTheme('light');
    Renderer.setPalette({palette: null});
    Renderer.setOptions({fordCircles: true, saddles: true, tessellation: true, voronoi: true});
    Renderer.setPreset({preset});
    Renderer.setPlaying({playing: false});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.modularTorus.Renderer', () => {
    test('presses outside both plates leave modulus, aim, and flow untouched and leave clears drag/hover state', () => {
        resetRenderer(1200, 800, 'square');

        const {ctx}   = createStubContext(1200, 800);
        const origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context = ctx;

        try {
            const before = Renderer.getTelemetry();

            // Press and drag in the top margin strictly outside both plates
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 10, y: 10});
            Renderer.updateMouseState({buttons: 1, x: 40, y: 18});
            Renderer.render();

            expect(Renderer.dragState).toBeNull();

            const after = Renderer.getTelemetry();
            expect(after.tau.x).toBeCloseTo(before.tau.x, 12);
            expect(after.tau.y).toBeCloseTo(before.tau.y, 12);
            expect(after.alpha).toBeCloseTo(before.alpha, 12);
            expect(after.playing).toBe(false);

            // Hover inside left plate then leave clears both hoverPlate and dragState
            const plate = Renderer.plates.torus;
            Renderer.updateMouseState({buttons: 0, x: plate.x + plate.w * 0.5, y: plate.y + plate.h * 0.5});
            expect(Renderer.hoverPlate).toBe('torus');

            Renderer.updateMouseState({leave: true});
            expect(Renderer.hoverPlate).toBeNull();
            expect(Renderer.dragState).toBeNull()
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('dragging outside F on the moduli plate preserves tauRed in F_strict and unit area', () => {
        resetRenderer(1200, 800, 'square');

        const plate  = Renderer.plates.moduli;
        const target = Renderer.moduliToScreen({x: 1.25, y: 1.4}, plate);

        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: target.x, y: target.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true,   x: target.x, y: target.y});

        const tel = Renderer.getTelemetry();

        expect(tel.tau.x).toBeCloseTo(1.25, 1);
        expect(tel.tau.y).toBeCloseTo(1.4, 1);
        expect(tel.tauRed.x).toBeGreaterThan(-0.5 - 1e-9);
        expect(tel.tauRed.x).toBeLessThanOrEqual(0.5 + 1e-9);
        expect(Math.hypot(tel.tauRed.x, tel.tauRed.y)).toBeGreaterThanOrEqual(1 - 1e-9);
        expect(tel.area).toBeCloseTo(1, 11);

        Renderer.clearGraph()
    });

    test('applyModularAction T and S mutate raw tau while keeping systole strictly invariant', () => {
        resetRenderer(1200, 800, 'hexagonal');

        const base = Renderer.getTelemetry();
        expect(base.tau.x).toBeCloseTo(0.5, 11);
        expect(base.systole).toBeCloseTo(Math.pow(4 / 3, 0.25), 11);

        const afterT = Renderer.applyModularAction({op: 'T'});
        expect(afterT.tau.x).toBeCloseTo(1.5, 11);
        expect(afterT.tau.y).toBeCloseTo(base.tau.y, 11);
        expect(afterT.systole).toBeCloseTo(base.systole, 12);
        expect(afterT.area).toBeCloseTo(1, 11);

        const afterS = Renderer.applyModularAction({op: 'S'});
        // -1 / (1.5 + i sqrt(3)/2) = (-1.5 + i sqrt(3)/2) / 3 = -0.5 + i sqrt(3)/6
        expect(afterS.tau.x).toBeCloseTo(-0.5, 11);
        expect(afterS.tau.y).toBeCloseTo(Math.sqrt(3) / 6, 11);
        expect(afterS.systole).toBeCloseTo(base.systole, 12);
        expect(afterS.area).toBeCloseTo(1, 11);

        Renderer.clearGraph()
    });

    test('host setPalette overrides merge over theme defaults and narrow portrait wraps legend into 2 lines', () => {
        resetRenderer(1200, 800, 'golden');

        Renderer.setTheme('dark');
        Renderer.setPalette({palette: {background: '#101820', geodesicColor: '#00ffd5'}});

        const colors = Renderer.getColors();
        expect(colors.background).toBe('#101820');
        expect(colors.geodesicColor).toBe('#00ffd5');
        expect(colors.voronoiStroke).toBe(Renderer.constructor.colors.dark.voronoiStroke);

        // Desktop 1200x800 uses side-by-side plates and a 1-line legend
        expect(Renderer.plates.stacked).toBe(false);
        const desktopLegend = Renderer.getLegendLines(1200);
        expect(desktopLegend).toHaveLength(1);

        // Portrait 390x844 stacks plates vertically and wraps legend into 2 concise lines (<= 48 chars each)
        Renderer.updateSize({devicePixelRatio: 2, height: 844, width: 390});
        expect(Renderer.plates.stacked).toBe(true);

        const portraitLegend = Renderer.getLegendLines(390);
        expect(portraitLegend).toHaveLength(2);
        expect(portraitLegend[0].length).toBeLessThanOrEqual(48);
        expect(portraitLegend[1].length).toBeLessThanOrEqual(48);

        // Render one frame on portrait stub context to confirm both legend lines are drawn
        const {ctx, texts} = createStubContext(390, 844);
        const origRaf      = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;
        Renderer.context = ctx;

        try {
            Renderer.render();
            const drawn = texts.map(t => t.text);
            expect(drawn).toContain(portraitLegend[0]);
            expect(drawn).toContain(portraitLegend[1])
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('the v2 handle stays under the pointer, and a press on it changes nothing, also after S', () => {
        const press  = (x, y, extra) => Renderer.updateMouseState({button: 0, buttons: 1, x, y, ...extra});
        const handle = () => {
            const marked = Renderer.getMarkedBasis();
            return Renderer.torusToScreen({x: marked.b, y: marked.d}, {markedBasis: marked, plate: Renderer.plates.torus})
        };

        resetRenderer(1200, 800, 'hexagonal');
        Renderer.applyModularAction({op: 'S'});

        const before = Renderer.getTelemetry(), at = handle();
        press(at.x, at.y, {down: true});
        expect(Renderer.getTelemetry().systole).toBeCloseTo(before.systole, 9);
        expect(Renderer.getTelemetry().tau.x).toBeCloseTo(before.tau.x, 9);

        resetRenderer(1200, 800, 'square');

        const {h, w, x, y} = Renderer.plates.torus, start = handle(), cx = x + w / 2, cy = y + h / 2;
        press(start.x, start.y, {down: true});

        for (let q = 1; q > 0.6; q -= 0.03) {
            const px = cx + (start.x - cx) * q, py = cy + (start.y - cy) * q;
            press(px, py);
            expect(Math.hypot(handle().x - px, handle().y - py)).toBeLessThan(1)
        }

        Renderer.clearGraph()
    });

    test('both plates stay filled and tauRed stays inside the moduli plate over 2 minutes of every preset', () => {
        const origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;

        try {
            for (const preset of ['golden', 'square', 'hexagonal', 'cusp']) {
                resetRenderer(1200, 800, preset);

                const stepDt     = 0.05; // ~110 ms wall-clock at flowSpeed = 0.55
                const totalSteps = Math.ceil((120 * Renderer.flowSpeed) / stepDt); // 2 full minutes
                let   peakFrame  = null;
                let   peakY      = 0;

                for (let step = 0; step < totalSteps; step++) {
                    Renderer.advanceFlow(stepDt);

                    const tel  = Renderer.getTelemetry();
                    const pRed = Renderer.moduliToScreen(tel.tauRed, Renderer.plates.moduli);

                    // tau_red must NEVER leave the visible moduli plate
                    expect(pRed.y).toBeGreaterThanOrEqual(Renderer.plates.moduli.y + 8);
                    expect(pRed.y).toBeLessThanOrEqual(Renderer.plates.moduli.y + Renderer.plates.moduli.h - 20);

                    if (tel.tauRed.y > peakY) {
                        peakY     = tel.tauRed.y;
                        peakFrame = {
                            basis: {...Renderer.reducedBasis},
                            mark : {...Renderer.markGamma},
                            yMax : Renderer.yMax
                        }
                    }
                }

                // Render the peak cusp frame and verify lattice points span the torus plate width/height
                Renderer.reducedBasis = peakFrame.basis;
                Renderer.markGamma    = peakFrame.mark;
                Renderer.yMax         = peakFrame.yMax;

                const {arcs, ctx} = createStubContext(1200, 800);
                const torus       = Renderer.plates.torus;

                Renderer.context = ctx;
                Renderer.render();

                const latticeDots = arcs.filter(a =>
                    (a.r === 2.3 || a.r === 3.5) &&
                    a.x >= torus.x - 6 && a.x <= torus.x + torus.w + 6 &&
                    a.y >= torus.y - 6 && a.y <= torus.y + torus.h + 6
                );

                expect(latticeDots.length).toBeGreaterThan(20);

                const xs    = latticeDots.map(d => d.x);
                const ys    = latticeDots.map(d => d.y);
                const spanX = Math.max(...xs) - Math.min(...xs);
                const spanY = Math.max(...ys) - Math.min(...ys);

                // Even at extreme cusp pinch (y > 100), lattice spans edge-to-edge along the pinched axis and fills the plate
                expect(Math.max(spanX / torus.w, spanY / torus.h)).toBeGreaterThan(0.88);
                expect(Math.min(spanX / torus.w, spanY / torus.h)).toBeGreaterThan(0.55);

                if (preset === 'cusp') {
                    // Verify the 294-step cusp run was recorded without 64-symbol truncation
                    expect(peakY).toBeGreaterThan(100);
                    expect(Renderer.geometricRuns.some(r => r.count >= 290)).toBe(true)
                }
            }
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('live ticking telemetry bar omits role=status while discrete action announcer carries role=status', () => {
        const items = Viewport.config.items;

        expect(items.telemetry.role).toBeUndefined();
        expect(items.announcer.role).toBe('status')
    });

    test('wheel over a plate turns the aim from data.wheel.deltaY, scaled by distance', () => {
        resetRenderer(1200, 800, 'square');

        const plate = Renderer.plates.moduli;
        const x     = plate.x + plate.w * 0.5;
        const y     = plate.y + plate.h * 0.5;
        const start = Renderer.getTelemetry().alpha;

        // Engine path: SharedCanvas puts deltas on data.wheel, not on data.deltaY
        Renderer.updateMouseState({wheel: {deltaX: 0, deltaY: 100}, x, y});
        expect(Renderer.getTelemetry().alpha).toBeCloseTo(start + 0.08, 12);

        const afterNotch = Renderer.getTelemetry().alpha;

        Renderer.updateMouseState({wheel: {deltaX: 0, deltaY: 4}, x, y});
        expect(Renderer.getTelemetry().alpha).toBeCloseTo(afterNotch + 0.0032, 12);

        Renderer.clearGraph()
    });

    test('ctrl+wheel zooms the cusp ceiling without turning the aim, and small events add up', () => {
        resetRenderer(1200, 800, 'square');

        const plate     = Renderer.plates.moduli;
        const x         = plate.x + plate.w * 0.5;
        const y         = plate.y + plate.h * 0.5;
        const start     = Renderer.getTelemetry();
        const baseStart = Renderer.baseYMax;

        Renderer.updateMouseState({ctrlKey: true, wheel: {deltaX: 0, deltaY: 100}, x, y});

        const afterOne = Renderer.baseYMax;

        expect(Renderer.getTelemetry().alpha).toBeCloseTo(start.alpha, 12);
        expect(afterOne).toBeGreaterThan(baseStart);

        resetRenderer(1200, 800, 'square');

        for (let i = 0; i < 25; i++) {
            Renderer.updateMouseState({ctrlKey: true, wheel: {deltaX: 0, deltaY: 4}, x, y})
        }

        expect(Renderer.getTelemetry().alpha).toBeCloseTo(start.alpha, 12);
        expect(Renderer.baseYMax).toBeCloseTo(afterOne, 6);

        Renderer.clearGraph()
    })
});
