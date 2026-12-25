/**
 * @file test/playwright/unit/examples/component/kleinianPearls/KleinianPearls.spec.mjs
 * @summary Mathematical falsifier and integrated Viewport/Controller/Canvas/Renderer suite for Indra's Pearls:
 * verifies Grandma & Maskit SL(2, C) algebraic identities, exact Farey Maskit boundary cusps & mirror
 * symmetry, Hermitian circle/line/inversion/isometric transforms, commutator fixed-point invariance &
 * cyclic shift, closed NaN-free limit sets across all 6 presets + Fuchsian circularity & monotonic winding,
 * Apollonian gasket 0-overlap / >=50 tangencies / integer Soddy–Descartes curvatures / off-cusp Maskit
 * limit-vs-pearl separation, smooth orbit ease-in, responsive 390px label clearance, and end-to-end
 * ViewportController + KleinianCanvas + Renderer state synchronization with zero worker write-back.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'KleinianPearlsUnitTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import KleinianMath          from '../../../../../../examples/component/kleinianPearls/KleinianMath.mjs';
import Mobius                from '../../../../../../examples/component/kleinianPearls/Mobius.mjs';
import ParamPlateDraw        from '../../../../../../examples/component/kleinianPearls/canvas/ParamPlateDraw.mjs';
import Renderer              from '../../../../../../examples/component/kleinianPearls/canvas/Renderer.mjs';
import RiemannPlateDraw      from '../../../../../../examples/component/kleinianPearls/canvas/RiemannPlateDraw.mjs';
import Viewport              from '../../../../../../examples/component/kleinianPearls/Viewport.mjs';
import ViewportStateProvider from '../../../../../../examples/component/kleinianPearls/ViewportStateProvider.mjs';

const c = (re, im=0) => ({im, re});

const expectComplexClose = (actual, expected, digits=10) => {
    expect(actual.re).toBeCloseTo(expected.re, digits);
    expect(actual.im).toBeCloseTo(expected.im, digits)
};

const flushMicrotasks = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0))
};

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
        roundRect   : noop,
        save        : noop,
        setLineDash : noop,
        setTransform: noop,
        stroke      : noop,
        strokeRect  : noop,
        strokeText  : noop
    };

    return {arcs, ctx, texts}
};

const resetRenderer = (width=1200, height=800, preset='quasiFuchsian') => {
    Renderer.clearGraph();
    Renderer.setTheme('dark');
    Renderer.setPalette({palette: null});
    Renderer.setOptions({isometric: false, limit: true, pearls: true});
    Renderer.setPreset({preset});
    Renderer.setPlaying({playing: false});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.kleinianPearls', () => {
    test('1. Grandma & Maskit algebraic identities hold in SL(2, C) with parabolic commutator trace -2', () => {
        const grandmaCases = [
            {ta: c(3.0,  0.0),  tb: c(3.0,  0.0)},
            {ta: c(2.35, 0.45), tb: c(2.35, -0.45)},
            {ta: c(1.90, 0.14), tb: c(1.90, -0.14)},
            {ta: c(2.02, 0.05), tb: c(2.02, -0.05)},
            {ta: c(2.60, 0.30), tb: c(2.15, -0.25)}
        ];

        for (const {ta, tb} of grandmaCases) {
            const g = KleinianMath.grandmaGenerators({ta, tb});

            expect(g).not.toBeNull();
            expectComplexClose(Mobius.matDet(g.a), c(1, 0), 11);
            expectComplexClose(Mobius.matDet(g.b), c(1, 0), 11);
            expectComplexClose(Mobius.matTrace(g.a), ta, 11);
            expectComplexClose(Mobius.matTrace(g.b), tb, 11);
            expectComplexClose(Mobius.matTrace(Mobius.matMul(g.a, g.b)), g.tab, 11);

            const aA = Mobius.matMul(g.a, g.A);
            const bB = Mobius.matMul(g.b, g.B);
            expectComplexClose(aA.a, c(1, 0), 11);
            expectComplexClose(aA.b, c(0, 0), 11);
            expectComplexClose(aA.c, c(0, 0), 11);
            expectComplexClose(aA.d, c(1, 0), 11);
            expectComplexClose(bB.a, c(1, 0), 11);
            expectComplexClose(bB.d, c(1, 0), 11);

            // Markov identity: ta^2 + tb^2 + tab^2 = ta * tb * tab (< 1e-11)
            const lhs = Mobius.add(Mobius.add(Mobius.mul(ta, ta), Mobius.mul(tb, tb)), Mobius.mul(g.tab, g.tab));
            const rhs = Mobius.mul(Mobius.mul(ta, tb), g.tab);
            expect(Mobius.abs(Mobius.sub(lhs, rhs))).toBeLessThan(1e-11);

            // Parabolic commutator trace tr(a b A B) = -2 (< 1e-11)
            const comm = Mobius.matMul(Mobius.matMul(g.a, g.b), Mobius.matMul(g.A, g.B));
            expect(Mobius.abs(Mobius.sub(Mobius.matTrace(comm), c(-2, 0)))).toBeLessThan(1e-11)
        }

        expect(KleinianMath.grandmaGenerators({ta: c(2, 0), tb: c(0, 0)})).toBeNull();

        // Maskit slice & Cayley unit-disk framing
        const T = KleinianMath.cayleyMatrix();
        expectComplexClose(Mobius.matDet(T), c(1, 0), 12);
        expectComplexClose(Mobius.mobius(T, c(1, 2)), c(0, 0), 12);

        for (const x of [-3.5, -1, 0, 1, 2.75, 12]) {
            expect(Mobius.abs(Mobius.mobius(T, c(x, 0)))).toBeCloseTo(1, 12)
        }

        const maskitCases = [c(0.0, 2.0), c(1.0, Math.sqrt(3)), c(0.6, 2.15), c(1.75, 2.25)];

        for (const mu of maskitCases) {
            const native = KleinianMath.maskitNativeGenerators(mu);
            const framed = KleinianMath.maskitGenerators(mu);
            const comm   = Mobius.matMul(Mobius.matMul(framed.a, framed.b), Mobius.matMul(framed.A, framed.B));

            expectComplexClose(Mobius.matDet(native.a), c(1, 0), 12);
            expectComplexClose(Mobius.matDet(native.b), c(1, 0), 12);
            expectComplexClose(Mobius.matDet(framed.a), c(1, 0), 11);
            expectComplexClose(Mobius.matDet(framed.b), c(1, 0), 11);
            expectComplexClose(Mobius.matTrace(framed.a), Mobius.mul(c(0, -1), mu), 11);
            expectComplexClose(Mobius.matTrace(framed.b), c(2, 0), 11);
            expectComplexClose(Mobius.matTrace(comm), c(-2, 0), 10)
        }
    });

    test('2. Exact Farey Maskit boundary resolves canonical cusps, root residuals < 1e-11, and mirror symmetry', () => {
        const boundary = KleinianMath.computeMaskitBoundary({maxQ: 15});
        const cached   = KleinianMath.computeMaskitBoundary({maxQ: 15});

        expect(cached).toBe(boundary);
        expect(boundary.length).toBeGreaterThan(60);

        const find = (p, q) => boundary.find(item => item.p === p && item.q === q);

        expectComplexClose(find(0, 1).mu, c(0, 2), 12);
        expectComplexClose(find(1, 2).mu, c(1, Math.sqrt(3)), 12);
        expectComplexClose(find(1, 1).mu, c(2, 2), 12);

        for (let i = 0; i < boundary.length; i++) {
            const item = boundary[i];

            if (i > 0) {
                expect(item.p / item.q).toBeGreaterThan(boundary[i - 1].p / boundary[i - 1].q)
            }

            const {val} = KleinianMath.evalFareyTrace({mu: item.mu, p: item.p, q: item.q});
            expect(Mobius.abs(Mobius.sub(val, c(2, 0)))).toBeLessThan(1e-11);

            const mirror = find(item.q - item.p, item.q);
            expect(mirror).toBeDefined();
            expect(mirror.mu.re).toBeCloseTo(2 - item.mu.re, 10);
            expect(mirror.mu.im).toBeCloseTo(item.mu.im, 10)
        }
    });

    test('3. Hermitian circle/line/inversion and isometric circle transforms are exact', () => {
        const g     = KleinianMath.grandmaGenerators({ta: c(3, 0), tb: c(3, 0)});
        const isoA  = Mobius.isometricCircle(g.a);
        const isoAi = Mobius.isometricCircle(g.A);
        const isoB  = Mobius.isometricCircle(g.b);
        const isoBi = Mobius.isometricCircle(g.B);

        const mappedA = Mobius.hermitianToGeometry(Mobius.transformHermitian(g.a, Mobius.circleToHermitian(isoA)));
        const mappedB = Mobius.hermitianToGeometry(Mobius.transformHermitian(g.b, Mobius.circleToHermitian(isoB)));

        expect(mappedA.kind).toBe('circle');
        expect(mappedA.cx).toBeCloseTo(isoAi.cx, 11);
        expect(mappedA.cy).toBeCloseTo(isoAi.cy, 11);
        expect(mappedA.r).toBeCloseTo(isoAi.r, 11);
        expect(mappedB.kind).toBe('circle');
        expect(mappedB.cx).toBeCloseTo(isoBi.cx, 11);
        expect(mappedB.cy).toBeCloseTo(isoBi.cy, 11);
        expect(mappedB.r).toBeCloseTo(isoBi.r, 11);

        // Hermitian inversion 1/z: circle -> circle, orientation inversion, circle through origin -> line
        const invMat = {a: c(0, 0), b: c(0, 1), c: c(0, 1), d: c(0, 0)};
        const hOuter = Mobius.circleToHermitian({cx: 2, cy: 0, r: 1});
        const hTrans = Mobius.transformHermitian(invMat, hOuter);
        const det0   = hOuter.A * hOuter.D - Mobius.abs2(hOuter.bBar);
        const det1   = hTrans.A * hTrans.D - Mobius.abs2(hTrans.bBar);
        expect(det1).toBeCloseTo(det0, 12);

        const gOuter = Mobius.hermitianToGeometry(hTrans);
        expect(gOuter.kind).toBe('circle');
        expect(gOuter.cx).toBeCloseTo(2 / 3, 12);
        expect(gOuter.cy).toBeCloseTo(0, 12);
        expect(gOuter.r).toBeCloseTo(1 / 3, 12);
        expect(gOuter.inverted).toBe(false);

        const gInverted = Mobius.hermitianToGeometry(Mobius.transformHermitian(invMat, Mobius.circleToHermitian({cx: 0, cy: 0, r: 2})));
        expect(gInverted.kind).toBe('circle');
        expect(gInverted.cx).toBeCloseTo(0, 12);
        expect(gInverted.r).toBeCloseTo(0.5, 12);
        expect(gInverted.inverted).toBe(true);

        const gLine = Mobius.hermitianToGeometry(Mobius.transformHermitian(invMat, Mobius.circleToHermitian({cx: 1, cy: 0, r: 1})));
        expect(gLine.kind).toBe('line');
        expect(gLine.px).toBeCloseTo(0.5, 12);
        expect(gLine.py).toBeCloseTo(0, 12);
        expect(Math.abs(gLine.nx)).toBeCloseTo(1, 12);
        expect(Math.abs(gLine.ty)).toBeCloseTo(1, 12)
    });

    test('4. Commutator fixed points satisfy invariance and exact cyclic generator shifts across all 6 presets', () => {
        for (const preset of KleinianMath.presets) {
            const group        = KleinianMath.buildSliceGroup({im: preset.paramIm, mode: preset.mode, re: preset.paramRe});
            const [a, b, A, B] = group.gens;
            const comms        = [
                Mobius.matMul(Mobius.matMul(a, b), Mobius.matMul(A, B)),
                Mobius.matMul(Mobius.matMul(b, A), Mobius.matMul(B, a)),
                Mobius.matMul(Mobius.matMul(A, B), Mobius.matMul(a, b)),
                Mobius.matMul(Mobius.matMul(B, a), Mobius.matMul(b, A))
            ];
            const P = comms.map(cm => Mobius.fixedPoints(cm)[0]);

            for (let k = 0; k < 4; k++) {
                expect(Mobius.fixedPoints(comms[k])).toHaveLength(1);
                expect(Mobius.abs(Mobius.sub(Mobius.mobius(comms[k], P[k]), P[k]))).toBeLessThan(1e-11);
                expect(Mobius.abs(Mobius.sub(Mobius.mobius(group.gens[k], P[(k + 1) & 3]), P[k]))).toBeLessThan(1e-11);
                expect(Mobius.abs(Mobius.sub(Mobius.mobius(group.gens[k], P[(k + 2) & 3]), P[(k + 3) & 3]))).toBeLessThan(1e-11)
            }
        }
    });

    test('5. All 6 presets yield closed NaN-free limit sets, and Fuchsian matches |z| = 1 to < 1e-6 with monotonic winding', () => {
        for (const preset of KleinianMath.presets) {
            const group = KleinianMath.buildSliceGroup({im: preset.paramIm, mode: preset.mode, re: preset.paramRe});
            const limit = KleinianMath.computeLimitSet({epsWorld: 0.01, gens: group.gens, maxDepth: 36, maxPts: 6000});

            expect(limit.points.length).toBeGreaterThanOrEqual(200);

            for (const pt of limit.points) {
                expect(Number.isFinite(pt.re)).toBe(true);
                expect(Number.isFinite(pt.im)).toBe(true)
            }

            expectComplexClose(limit.points[0], limit.commutators[3], 9);
            expectComplexClose(limit.points[limit.points.length - 1], limit.commutators[3], 9)
        }

        const fuchs = KleinianMath.buildSliceGroup({im: 0, mode: 'grandma', re: 3.0});
        const limit = KleinianMath.computeLimitSet({epsWorld: 0.008, gens: fuchs.gens, maxDepth: 36, maxPts: 6000});
        const pts   = limit.points;

        let maxRadErr = 0;
        let totalTurn = 0;
        let sign      = 0;

        for (let i = 0; i < pts.length; i++) {
            const err = Math.abs(Math.hypot(pts[i].re, pts[i].im) - 1);
            if (err > maxRadErr) maxRadErr = err;

            if (i > 0) {
                let dTheta = Math.atan2(pts[i].im, pts[i].re) - Math.atan2(pts[i - 1].im, pts[i - 1].re);
                if (dTheta >  Math.PI) dTheta -= Math.PI * 2;
                if (dTheta < -Math.PI) dTheta += Math.PI * 2;

                if (Math.abs(dTheta) > 1e-12) {
                    if (sign === 0) sign = Math.sign(dTheta);
                    expect(Math.sign(dTheta)).toBe(sign);
                    totalTurn += dTheta
                }
            }
        }

        expect(maxRadErr).toBeLessThan(1e-6);
        expect(Math.abs(totalTurn)).toBeCloseTo(Math.PI * 2, 6)
    });

    test('6. Apollonian gasket invariants hold at 2i and no limit point lies inside any Maskit pearl near 2i', () => {
        const mu     = c(0, 2);
        const group  = KleinianMath.maskitGenerators(mu);
        const pearls = KleinianMath.computePearls({
            gens     : group.gens,
            maxDepth : 9,
            maxPearls: 260,
            minR     : 0.015,
            mode     : 'maskit',
            mu
        });

        expect(pearls.length).toBeGreaterThanOrEqual(80);

        const curvatures = new Map();

        for (const p of pearls) {
            expect(Math.hypot(p.cx, p.cy) + p.r).toBeLessThanOrEqual(1 + 1e-5);

            const k       = 1 / p.r;
            const rounded = Math.round(k);
            expect(Math.abs(k - rounded)).toBeLessThan(1e-4);
            curvatures.set(rounded, (curvatures.get(rounded) || 0) + 1)
        }

        expect(curvatures.get(2)).toBe(2);
        expect(curvatures.get(3)).toBe(2);
        expect(curvatures.get(6)).toBe(4);
        expect(curvatures.get(11)).toBe(4);

        let overlaps   = 0;
        let tangencies = 0;

        for (let i = 0; i < pearls.length; i++) {
            for (let j = i + 1; j < pearls.length; j++) {
                const dist = Math.hypot(pearls[i].cx - pearls[j].cx, pearls[i].cy - pearls[j].cy);
                const sumR = pearls[i].r + pearls[j].r;

                if (dist < sumR - 1e-4) overlaps++;
                if (Math.abs(dist - sumR) < 1e-4) tangencies++
            }
        }

        expect(overlaps).toBe(0);
        expect(tangencies).toBeGreaterThanOrEqual(50);

        // At and immediately around mu = 2i (e.g. one ArrowRight to 0.015 + 2i), zero limit points lie inside a Maskit pearl
        for (const probeMu of [c(0, 2), c(0.015, 2), c(0.03, 2), c(0.06, 2)]) {
            const gProbe = KleinianMath.maskitGenerators(probeMu);
            const pProbe = KleinianMath.computePearls({
                gens     : gProbe.gens,
                maxDepth : 9,
                maxPearls: 260,
                minR     : 0.015,
                mode     : 'maskit',
                mu       : probeMu
            });
            const lProbe = KleinianMath.computeLimitSet({epsWorld: 0.01, gens: gProbe.gens, maxDepth: 36, maxPts: 5000});

            let insideCount = 0;

            for (const p of pProbe) {
                expect(Math.hypot(p.cx, p.cy) + p.r).toBeLessThanOrEqual(1 + 1e-4)
            }

            for (const pt of lProbe.points) {
                for (const p of pProbe) {
                    if (Math.hypot(pt.re - p.cx, pt.im - p.cy) < p.r - 1e-3) {
                        insideCount++;
                        break
                    }
                }
            }

            expect(insideCount).toBe(0)
        }

        const hitLeft = KleinianMath.hitTestPearl({pearls, zx: -0.5, zy: 0});
        expect(hitLeft).not.toBeNull();
        expect(hitLeft.r).toBeCloseTo(0.5, 6);
        expect(KleinianMath.hitTestPearl({pearls, zx: 3.0, zy: 3.0})).toBeNull();

        const nested = [
            {cx: 0, cy: 0, depth: 1, r: 0.80, word: 'a'},
            {cx: 0.1, cy: 0, depth: 2, r: 0.30, word: 'ab'},
            {cx: 0.12, cy: 0, depth: 3, r: 0.08, word: 'aba'}
        ];
        expect(KleinianMath.hitTestPearl({pearls: nested, zx: 0.12, zy: 0}).word).toBe('aba')
    });

    test('7. Renderer drag rebuild, smooth orbit ease, 390px Maskit label clearance, and 0-reset zoom badge work cleanly', () => {
        resetRenderer(1200, 800, 'quasiFuchsian');

        const before = Renderer.getTelemetry();
        expect(before.mode).toBe('grandma');
        expect(before.limitPoints).toBeGreaterThan(200);

        // Outside-plate press leaves parameter state untouched
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 2, y: 2});
        expect(Renderer.dragState).toBeNull();
        expect(Renderer.getTelemetry().paramRe).toBeCloseTo(before.paramRe, 12);

        // Left-plate drag followed by release rebuilds full-detail pearls (identical to fresh setParam)
        const paramPlate = Renderer.plates.param;
        const targetPt   = ParamPlateDraw.paramToScreen({
            bounds: ParamPlateDraw.paramBounds('grandma'),
            im    : 0.32,
            plot  : ParamPlateDraw.plotRect(paramPlate),
            re    : 2.55
        });
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: targetPt.x, y: targetPt.y});
        const coarseCount = Renderer.pearls.length;
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: targetPt.x, y: targetPt.y});
        const releaseCount = Renderer.pearls.length;
        const releaseRe    = Renderer.paramRe;
        const releaseIm    = Renderer.paramIm;
        expect(Renderer.playing).toBe(false);
        expect(releaseRe).toBeCloseTo(2.55, 2);
        expect(releaseIm).toBeCloseTo(0.32, 2);

        resetRenderer(1200, 800, 'quasiFuchsian');
        Renderer.setParam({mode: 'grandma', paramIm: releaseIm, paramRe: releaseRe});
        expect(releaseCount).toBe(Renderer.pearls.length);
        expect(releaseCount).toBeGreaterThanOrEqual(coarseCount);

        // Pressing directly on the handle while it rests on its preset dot and moving drags at all six presets
        for (const preset of KleinianMath.presets) {
            resetRenderer(1200, 800, preset.id);
            const dot = ParamPlateDraw.paramToScreen({
                bounds: ParamPlateDraw.paramBounds(preset.mode),
                im    : preset.paramIm,
                plot  : ParamPlateDraw.plotRect(Renderer.plates.param),
                re    : preset.paramRe
            });

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: dot.x, y: dot.y});
            expect(Renderer.dragState?.kind).toBe('preset-pending');

            Renderer.updateMouseState({buttons: 1, x: dot.x + 60, y: dot.y + 40});
            expect(Renderer.dragState?.kind).toBe('param');
            expect(Math.hypot(Renderer.paramRe - preset.paramRe, Renderer.paramIm - preset.paramIm)).toBeGreaterThan(0.02);

            const draggedRe = Renderer.paramRe;
            const draggedIm = Renderer.paramIm;
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: dot.x + 60, y: dot.y + 40});
            expect(Renderer.dragState).toBeNull();
            expect(Renderer.paramRe).toBeCloseTo(draggedRe, 10);
            expect(Renderer.paramIm).toBeCloseTo(draggedIm, 10)
        }

        // Smooth orbit playback eases from current parameter without frame-1 teleport on Apollonian & Double Spiral
        for (const presetId of ['apollonianGasket', 'doubleSpiral']) {
            resetRenderer(1200, 800, presetId);
            const startRe = Renderer.paramRe;
            const startIm = Renderer.paramIm;

            Renderer.setPlaying({playing: true});
            Renderer.advanceOrbit(0.016);
            Renderer.advanceOrbit(0.104); // 120 ms total
            expect(Math.hypot(Renderer.paramRe - startRe, Renderer.paramIm - startIm)).toBeLessThan(0.05);

            Renderer.advanceOrbit(1.6);
            expect(Renderer.orbitBlend).toBe(1);
            const onLoop = KleinianMath.orbitParam({mode: Renderer.mode, t: Renderer.orbitPhase});
            expect(Math.hypot(Renderer.paramRe - onLoop.re, Renderer.paramIm - onLoop.im)).toBeLessThan(1e-9)
        }

        // Switch to Apollonian gasket, hover curvature-2 pearl, wheel-zoom, and verify '0 reset' badge
        resetRenderer(1200, 800, 'apollonianGasket');
        const view  = RiemannPlateDraw.riemannView({halfSpan: Renderer.halfSpan, plate: Renderer.plates.riemann, viewCenter: Renderer.viewCenter});
        const pearl = RiemannPlateDraw.worldToScreen(c(0.5, 0), view);
        Renderer.updateMouseState({buttons: 0, x: pearl.x, y: pearl.y});
        expect(Renderer.hoveredPearl).not.toBeNull();
        expect(Renderer.hoveredPearl.r).toBeCloseTo(0.5, 4);

        const spanBefore = Renderer.halfSpan;
        Renderer.updateMouseState({wheel: {deltaX: 0, deltaY: -140}, x: pearl.x, y: pearl.y});
        expect(Renderer.halfSpan).toBeLessThan(spanBefore);

        Renderer.updateMouseState({leave: true});
        expect(Renderer.hoveredPearl).toBeNull();
        expect(Renderer.hoverPlate).toBeNull();

        Renderer.setOptions({isometric: true, limit: false, pearls: true});
        expect(Renderer.options).toEqual({isometric: true, limit: false, pearls: true});
        Renderer.setOptions({isometric: false, limit: true, pearls: true});

        Renderer.setTheme('light');
        Renderer.setPalette({palette: {background: '#faf8f2', limitStroke: '#0055aa'}});
        expect(Renderer.getColors().limitStroke).toBe('#0055aa');

        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;

        try {
            const desktop = createStubContext(1200, 800);
            Renderer.context = desktop.ctx;
            Renderer.render();
            expect(desktop.texts.some(t => t.text.includes('Maskit'))).toBe(true);
            expect(desktop.texts.some(t => t.text.includes('Riemann Sphere'))).toBe(true);
            expect(desktop.texts.some(t => /\d+\.\d+× · 0 reset/.test(t.text))).toBe(true);
            expect(desktop.texts.some(t => /\d+\.\d+× · R reset/.test(t.text))).toBe(false);

            // Narrow portrait 390x844: truthful tap legend and >= 12 px vertical separation between cusp rail and bottom label
            Renderer.updateSize({devicePixelRatio: 2, height: 844, width: 390});
            expect(Renderer.plates.stacked).toBe(true);
            const portraitLegend = Renderer.getLegendLines(390);
            expect(portraitLegend).toHaveLength(2);
            expect(portraitLegend[0]).not.toMatch(/Drag|Pinch/i);

            const portrait = createStubContext(390, 844);
            Renderer.context = portrait.ctx;
            Renderer.render();
            expect(portrait.texts.map(t => t.text)).toContain(portraitLegend[0]);

            const indiscreteLbl = portrait.texts.find(t => t.text.includes('indiscrete'));
            const cuspHalfLbl   = portrait.texts.find(t => t.text === '1/2');
            expect(indiscreteLbl).toBeDefined();
            expect(cuspHalfLbl).toBeDefined();
            expect(indiscreteLbl.y - cuspHalfLbl.y).toBeGreaterThanOrEqual(12)
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('8. Integrated ViewportController + KleinianCanvas + Renderer syncs playing, preset dot clicks, and zero write-back', async () => {
        resetRenderer(1200, 800, 'quasiFuchsian');

        const calls          = {setParam: 0, setPlaying: 0, setPreset: 0};
        const origSetParam   = Renderer.setParam.bind(Renderer);
        const origSetPlaying = Renderer.setPlaying.bind(Renderer);
        const origSetPreset  = Renderer.setPreset.bind(Renderer);

        Renderer.setParam   = data => { calls.setParam++;   return origSetParam(data) };
        Renderer.setPlaying = data => { calls.setPlaying++; return origSetPlaying(data) };
        Renderer.setPreset  = data => { calls.setPreset++;  return origSetPreset(data) };

        const viewport = Neo.create(Viewport, {
            canvasConfig: {
                loadRenderer: async function() {
                    this.rendererAdmitted = true
                }
            },
            parentId: 'test-viewport-host'
        });

        try {
            const canvas   = viewport.getReference('canvas');
            const playBtn  = viewport.getReference('toggle-play');
            const switcher = viewport.getReference('preset-switcher');
            const sliderRe = viewport.getReference('slider-re');
            const sliderIm = viewport.getReference('slider-im');
            const sp       = viewport.getStateProvider();

            // Controls sanity: fixed-width play button class, no clipped 'active' slider tooltip sliver
            expect(playBtn.cls).toContain('neo-kleinian-pearls-play-btn');
            expect(sliderRe.tooltipMode).not.toBe('active');
            expect(sliderIm.tooltipMode).not.toBe('active');

            // Wait for SharedCanvas admission, then connect host to live Renderer singleton in-process
            await canvas.ready();
            canvas.canvasRect    = {height: 800, left: 0, top: 0, width: 1200};
            canvas.isCanvasReady = true;
            await flushMicrotasks();

            // Reset counters after initial mount sync
            calls.setParam = calls.setPlaying = calls.setPreset = 0;

            // 1) Space starts orbit, then ArrowRight nudges in worker and syncs playing: false back to provider & button
            await canvas.onSurfaceKeyDown({key: ' '});
            await flushMicrotasks();
            expect(Renderer.playing).toBe(true);
            expect(sp.getData('playing')).toBe(true);
            expect(playBtn.text).toBe('Pause');
            expect(playBtn.pressed).toBe(true);

            calls.setParam = 0;
            await canvas.onSurfaceKeyDown({key: 'ArrowRight'});
            await flushMicrotasks();
            expect(Renderer.playing).toBe(false);
            expect(sp.getData('playing')).toBe(false);
            expect(playBtn.text).toBe('Play');
            expect(playBtn.pressed).toBe(false);
            expect(calls.setParam).toBe(0);

            // 2) Clicking the "Double Spiral" preset dot on Left Plate selects it identically to key '3'
            const dsPreset = KleinianMath.getPreset('doubleSpiral');
            const dsDot    = ParamPlateDraw.paramToScreen({
                bounds: ParamPlateDraw.paramBounds('grandma'),
                im    : dsPreset.paramIm,
                plot  : ParamPlateDraw.plotRect(Renderer.plates.param),
                re    : dsPreset.paramRe
            });

            calls.setParam = calls.setPreset = 0;
            await canvas.onSurfaceDown({button: 0, buttons: 1, clientX: dsDot.x, clientY: dsDot.y});
            await canvas.onSurfaceUp({button: 0, buttons: 0, clientX: dsDot.x, clientY: dsDot.y});
            await flushMicrotasks();

            expect(sp.getData('preset')).toBe('doubleSpiral');
            expect(switcher.value).toBe('doubleSpiral');
            expect(sp.getData('paramRe')).toBeCloseTo(dsPreset.paramRe, 3);
            expect(sp.getData('paramIm')).toBeCloseTo(dsPreset.paramIm, 3);
            expect(Renderer.halfSpan).toBeCloseTo(dsPreset.halfSpan, 6);
            expect(sp.getData('presetSummary')).toBe(dsPreset.summary);
            expect(sp.getData('presetSummary')).not.toContain('Custom');
            expect(calls.setParam).toBe(0);
            expect(calls.setPreset).toBe(0);

            // Compare directly against key '3' framing & header
            const summaryAfterClick = sp.getData('presetSummary');
            const spanAfterClick    = Renderer.halfSpan;
            await canvas.onSurfaceKeyDown({key: '1'});
            await flushMicrotasks();
            await canvas.onSurfaceKeyDown({key: '3'});
            await flushMicrotasks();
            expect(sp.getData('presetSummary')).toBe(summaryAfterClick);
            expect(Renderer.halfSpan).toBeCloseTo(spanAfterClick, 6);

            // 3) Pressing directly on the active preset's handle and dragging moves it cleanly with zero write-back
            calls.setParam = calls.setPreset = 0;
            const activeDot = ParamPlateDraw.paramToScreen({
                bounds: ParamPlateDraw.paramBounds('grandma'),
                im    : dsPreset.paramIm,
                plot  : ParamPlateDraw.plotRect(Renderer.plates.param),
                re    : dsPreset.paramRe
            });
            await canvas.onSurfaceDown({button: 0, buttons: 1, clientX: activeDot.x, clientY: activeDot.y});
            canvas.onSurfaceMove({buttons: 1, clientX: activeDot.x + 60, clientY: activeDot.y + 40});
            await canvas.publishTelemetry();
            expect(Renderer.dragState?.kind).toBe('param');
            expect(Math.hypot(sp.getData('paramRe') - dsPreset.paramRe, sp.getData('paramIm') - dsPreset.paramIm)).toBeGreaterThan(0.02);
            expect(sp.getData('presetSummary')).toContain('Custom');
            await canvas.onSurfaceUp({button: 0, buttons: 0, clientX: activeDot.x + 60, clientY: activeDot.y + 40});
            await flushMicrotasks();
            expect(calls.setParam).toBe(0);
            expect(calls.setPreset).toBe(0);

            // ViewportStateProvider reactive formulas & Viewport declarative [isDescriptor] / a11y hooks
            const formulaProvider = Neo.create(ViewportStateProvider);
            expect(formulaProvider.getData('reLabel')).toBe('u 2.35');
            expect(formulaProvider.getData('imLabel')).toBe('v 0.45');
            formulaProvider.setData({mode: 'maskit', paramIm: 2.0, paramRe: 0.0, preset: 'apollonianGasket'});
            expect(formulaProvider.getData('reLabel')).toBe('Re μ 0.00');
            expect(formulaProvider.getData('imLabel')).toBe('Im μ 2.00');
            formulaProvider.setData('paramRe', 0.42);
            expect(formulaProvider.getData('presetSummary')).toContain('Custom Maskit slice');
            formulaProvider.destroy();

            const cfg = Viewport.config;
            expect(cfg.items.telemetry.role).toBeUndefined();
            expect(cfg.items.announcer.role).toBe('status');
            expect(Object.hasOwn(cfg, 'canvasConfig')).toBe(true);
            expect(Object.hasOwn(cfg, 'controlsConfig')).toBe(true);
            expect(Object.hasOwn(cfg, 'headerConfig')).toBe(true);
            expect(Object.hasOwn(cfg, 'telemetryConfig')).toBe(true)
        } finally {
            Renderer.setParam   = origSetParam;
            Renderer.setPlaying = origSetPlaying;
            Renderer.setPreset  = origSetPreset;
            viewport.destroy();
            Renderer.clearGraph()
        }
    })
});
