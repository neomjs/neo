/**
 * @file test/playwright/unit/examples/KleinianPearls.spec.mjs
 * @summary Mathematical falsifier and renderer integration suite for Indra's Pearls:
 * verifies Grandma & Maskit SL(2, C) algebraic identities, exact Farey Maskit boundary cusps & mirror
 * symmetry, Schottky 4-circle & Hermitian circle/line/isometric transforms, commutator fixed-point
 * invariance & cyclic shift, closed NaN-free limit sets across all 6 presets + Fuchsian circularity &
 * monotonic winding, Apollonian gasket 0-overlap / >=50 tangencies / integer Soddy–Descartes curvatures /
 * smallest-pearl hit-testing, and Renderer / Viewport / StateProvider behavior.
 */

import {setup} from '../../setup.mjs';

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
import Neo                   from '../../../../src/Neo.mjs';
import * as core             from '../../../../src/core/_export.mjs';
import KleinianMath          from '../../../../examples/component/kleinianPearls/KleinianMath.mjs';
import Mobius                from '../../../../examples/component/kleinianPearls/Mobius.mjs';
import ParamPlateDraw        from '../../../../examples/component/kleinianPearls/canvas/ParamPlateDraw.mjs';
import Renderer              from '../../../../examples/component/kleinianPearls/canvas/Renderer.mjs';
import RiemannPlateDraw      from '../../../../examples/component/kleinianPearls/canvas/RiemannPlateDraw.mjs';
import Viewport              from '../../../../examples/component/kleinianPearls/Viewport.mjs';
import ViewportStateProvider from '../../../../examples/component/kleinianPearls/ViewportStateProvider.mjs';

const expectComplexClose = (actual, expected, digits=10) => {
    expect(actual.re).toBeCloseTo(expected.re, digits);
    expect(actual.im).toBeCloseTo(expected.im, digits)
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
            {ta: Mobius.c(3.0,  0.0),  tb: Mobius.c(3.0,  0.0)},
            {ta: Mobius.c(2.35, 0.45), tb: Mobius.c(2.35, -0.45)},
            {ta: Mobius.c(1.90, 0.14), tb: Mobius.c(1.90, -0.14)},
            {ta: Mobius.c(2.02, 0.05), tb: Mobius.c(2.02, -0.05)},
            {ta: Mobius.c(2.60, 0.30), tb: Mobius.c(2.15, -0.25)}
        ];

        for (const {ta, tb} of grandmaCases) {
            const g = KleinianMath.grandmaGenerators({ta, tb});

            expect(g).not.toBeNull();
            expectComplexClose(Mobius.matDet(g.a), {im: 0, re: 1}, 11);
            expectComplexClose(Mobius.matDet(g.b), {im: 0, re: 1}, 11);
            expectComplexClose(Mobius.matTrace(g.a), ta, 11);
            expectComplexClose(Mobius.matTrace(g.b), tb, 11);
            expectComplexClose(Mobius.matTrace(Mobius.matMul(g.a, g.b)), g.tab, 11);

            // Inverse matrix product equals identity
            const aA = Mobius.matMul(g.a, g.A);
            const bB = Mobius.matMul(g.b, g.B);
            expectComplexClose(aA.a, {im: 0, re: 1}, 11);
            expectComplexClose(aA.b, {im: 0, re: 0}, 11);
            expectComplexClose(aA.c, {im: 0, re: 0}, 11);
            expectComplexClose(aA.d, {im: 0, re: 1}, 11);
            expectComplexClose(bB.a, {im: 0, re: 1}, 11);
            expectComplexClose(bB.d, {im: 0, re: 1}, 11);

            // Markov identity: ta^2 + tb^2 + tab^2 = ta * tb * tab (< 1e-11)
            const lhs = Mobius.add(Mobius.add(Mobius.mul(ta, ta), Mobius.mul(tb, tb)), Mobius.mul(g.tab, g.tab));
            const rhs = Mobius.mul(Mobius.mul(ta, tb), g.tab);
            expect(Mobius.abs(Mobius.sub(lhs, rhs))).toBeLessThan(1e-11);

            // Parabolic commutator trace tr(a b A B) = -2 (< 1e-11)
            const comm = Mobius.matMul(Mobius.matMul(g.a, g.b), Mobius.matMul(g.A, g.B));
            expect(Mobius.abs(Mobius.sub(Mobius.matTrace(comm), {im: 0, re: -2}))).toBeLessThan(1e-11)
        }

        // Guard singular trace configurations cleanly
        expect(KleinianMath.grandmaGenerators({ta: Mobius.c(2, 0), tb: Mobius.c(0, 0)})).toBeNull();

        // Maskit slice & Cayley unit-disk framing
        const T = KleinianMath.cayleyMatrix();
        expectComplexClose(Mobius.matDet(T), {im: 0, re: 1}, 12);
        expectComplexClose(Mobius.mobius(T, Mobius.c(1, 2)), {im: 0, re: 0}, 12);

        for (const x of [-3.5, -1, 0, 1, 2.75, 12]) {
            const w = Mobius.mobius(T, Mobius.c(x, 0));
            expect(Mobius.abs(w)).toBeCloseTo(1, 12)
        }

        const maskitCases = [
            Mobius.c(0.0, 2.0),
            Mobius.c(1.0, Math.sqrt(3)),
            Mobius.c(0.6, 2.15),
            Mobius.c(1.75, 2.25)
        ];

        for (const mu of maskitCases) {
            const native = KleinianMath.maskitNativeGenerators(mu);
            const framed = KleinianMath.maskitGenerators(mu);
            const comm   = Mobius.matMul(Mobius.matMul(framed.a, framed.b), Mobius.matMul(framed.A, framed.B));

            expectComplexClose(Mobius.matDet(native.a), {im: 0, re: 1}, 12);
            expectComplexClose(Mobius.matDet(native.b), {im: 0, re: 1}, 12);
            expectComplexClose(Mobius.matDet(framed.a), {im: 0, re: 1}, 11);
            expectComplexClose(Mobius.matDet(framed.b), {im: 0, re: 1}, 11);
            expectComplexClose(Mobius.matTrace(framed.a), Mobius.mul(Mobius.c(0, -1), mu), 11);
            expectComplexClose(Mobius.matTrace(framed.b), {im: 0, re: 2}, 11);
            expectComplexClose(Mobius.matTrace(comm), {im: 0, re: -2}, 10)
        }
    });

    test('2. Exact Farey Maskit boundary resolves canonical cusps, root residuals < 1e-11, and mirror symmetry', () => {
        const boundary = KleinianMath.computeMaskitBoundary({maxQ: 15});
        const cached   = KleinianMath.computeMaskitBoundary({maxQ: 15});

        expect(cached).toBe(boundary);
        expect(boundary.length).toBeGreaterThan(60);

        const find = (p, q) => boundary.find(item => item.p === p && item.q === q);

        // Exact cusps 0/1 = 2i, 1/2 = 1 + i*sqrt(3), 1/1 = 2 + 2i
        expectComplexClose(find(0, 1).mu, {im: 2, re: 0}, 12);
        expectComplexClose(find(1, 2).mu, {im: Math.sqrt(3), re: 1}, 12);
        expectComplexClose(find(1, 1).mu, {im: 2, re: 2}, 12);

        // Strictly ordered Farey sequence, every root solves t_{p/q}(mu) = 2, and exact mirror symmetry across Re(mu) = 1
        for (let i = 0; i < boundary.length; i++) {
            const item = boundary[i];

            if (i > 0) {
                expect(item.p / item.q).toBeGreaterThan(boundary[i - 1].p / boundary[i - 1].q)
            }

            const {val} = KleinianMath.evalFareyTrace({mu: item.mu, p: item.p, q: item.q});
            expect(Mobius.abs(Mobius.sub(val, {im: 0, re: 2}))).toBeLessThan(1e-11);

            const mirror = find(item.q - item.p, item.q);
            expect(mirror).toBeDefined();
            expect(mirror.mu.re).toBeCloseTo(2 - item.mu.re, 10);
            expect(mirror.mu.im).toBeCloseTo(item.mu.im, 10)
        }
    });

    test('3. Schottky 4-circle geometry and Hermitian circle/line/inversion/isometric transforms are exact', () => {
        const tangent  = KleinianMath.schottky4Circle({k: 1.0, theta: Math.PI / 5});
        const disjoint = KleinianMath.schottky4Circle({k: 0.85, theta: Math.PI / 4});

        expectComplexClose(Mobius.matDet(tangent.a), {im: 0, re: 1}, 12);
        expectComplexClose(Mobius.matDet(tangent.b), {im: 0, re: 1}, 12);

        const commT = Mobius.matMul(Mobius.matMul(tangent.a, tangent.b), Mobius.matMul(tangent.A, tangent.B));
        expectComplexClose(Mobius.matTrace(commT), {im: 0, re: -2}, 10);

        // Tangent circles kiss at k = 1 and separate cleanly at k < 1
        const {Ca, CA, Cb, CB} = tangent.circles;
        expect(Math.hypot(Ca.cx - Cb.cx, Ca.cy - Cb.cy)).toBeCloseTo(Ca.r + Cb.r, 12);
        expect(Math.hypot(disjoint.circles.Ca.cx - disjoint.circles.Cb.cx, disjoint.circles.Ca.cy - disjoint.circles.Cb.cy))
            .toBeGreaterThan(disjoint.circles.Ca.r + disjoint.circles.Cb.r + 0.1);

        // Isometric circles match pairing circles and M maps I(M) onto I(M^{-1})
        const isoA  = Mobius.isometricCircle(tangent.a);
        const isoAi = Mobius.isometricCircle(tangent.A);
        const isoB  = Mobius.isometricCircle(tangent.b);
        const isoBi = Mobius.isometricCircle(tangent.B);

        expect(isoA.cx).toBeCloseTo(CA.cx, 12);
        expect(isoA.cy).toBeCloseTo(CA.cy, 12);
        expect(isoA.r).toBeCloseTo(CA.r, 12);
        expect(isoB.cx).toBeCloseTo(CB.cx, 12);
        expect(isoB.cy).toBeCloseTo(CB.cy, 12);
        expect(isoB.r).toBeCloseTo(CB.r, 12);

        const mappedCa = Mobius.transformCircle(tangent.a, isoA);
        const mappedCb = Mobius.transformCircle(tangent.b, isoB);
        expect(mappedCa.kind).toBe('circle');
        expect(mappedCa.cx).toBeCloseTo(isoAi.cx, 11);
        expect(mappedCa.cy).toBeCloseTo(isoAi.cy, 11);
        expect(mappedCa.r).toBeCloseTo(isoAi.r, 11);
        expect(mappedCb.kind).toBe('circle');
        expect(mappedCb.cx).toBeCloseTo(isoBi.cx, 11);
        expect(mappedCb.cy).toBeCloseTo(isoBi.cy, 11);
        expect(mappedCb.r).toBeCloseTo(isoBi.r, 11);

        // Hermitian inversion 1/z: circle -> circle, orientation inversion, circle through origin -> line
        const invMat = {a: Mobius.c(0, 0), b: Mobius.c(0, 1), c: Mobius.c(0, 1), d: Mobius.c(0, 0)};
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

        const gInverted = Mobius.transformCircle(invMat, {cx: 0, cy: 0, r: 2});
        expect(gInverted.kind).toBe('circle');
        expect(gInverted.cx).toBeCloseTo(0, 12);
        expect(gInverted.r).toBeCloseTo(0.5, 12);
        expect(gInverted.inverted).toBe(true);

        const gLine = Mobius.transformCircle(invMat, {cx: 1, cy: 0, r: 1});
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
            const P = comms.map(c => Mobius.fixedPoints(c)[0]);

            for (let k = 0; k < 4; k++) {
                // Parabolic fixed-point invariance: C_k(P_k) = P_k (< 1e-11)
                expect(Mobius.fixedPoints(comms[k])).toHaveLength(1);
                expect(Mobius.abs(Mobius.sub(Mobius.mobius(comms[k], P[k]), P[k]))).toBeLessThan(1e-11);

                // Cyclic shift: g(P_{(g+1)%4}) = P_g and g(P_{(g+2)%4}) = P_{(g+3)%4} (< 1e-11)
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

            // Closed curve starts and ends at commutator fixed point P[3]
            const first = limit.points[0];
            const last  = limit.points[limit.points.length - 1];
            expectComplexClose(first, limit.commutators[3], 9);
            expectComplexClose(last,  limit.commutators[3], 9)
        }

        // Pure Fuchsian (3, 3, 3): exact unit circle |z| = 1 (< 1e-6) and strictly monotonic polar winding = +-2pi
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

    test('6. Apollonian gasket has 0 overlaps, >= 50 tangencies, integer Soddy–Descartes curvatures, and smallest-pearl hit-test', () => {
        const mu     = Mobius.c(0, 2);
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
            // Contained inside unit circle |w| <= 1
            expect(Math.hypot(p.cx, p.cy) + p.r).toBeLessThanOrEqual(1 + 1e-5);

            // Exact integer Soddy–Descartes curvature k = 1 / r
            const k       = 1 / p.r;
            const rounded = Math.round(k);
            expect(Math.abs(k - rounded)).toBeLessThan(1e-4);
            curvatures.set(rounded, (curvatures.get(rounded) || 0) + 1)
        }

        // Canonical (-1, 2, 2, 3, 3, 6, 6, 6, 6, 11, ...) multiplicities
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

        // Hit-test selects the exact inner pearl in Maskit mode and smallest nested pearl in overlapping lists
        const hitLeft = KleinianMath.hitTestPearl({pearls, zx: -0.5, zy: 0});
        expect(hitLeft).not.toBeNull();
        expect(hitLeft.r).toBeCloseTo(0.5, 6);
        expect(KleinianMath.hitTestPearl({pearls, zx: 3.0, zy: 3.0})).toBeNull();

        const nested = [
            {cx: 0, cy: 0, depth: 1, r: 0.80, word: 'a'},
            {cx: 0.1, cy: 0, depth: 2, r: 0.30, word: 'ab'},
            {cx: 0.12, cy: 0, depth: 3, r: 0.08, word: 'aba'}
        ];
        const smallest = KleinianMath.hitTestPearl({pearls: nested, zx: 0.12, zy: 0});
        expect(smallest.word).toBe('aba')
    });

    test('7. Renderer interaction, orbit playback, theme palettes, responsive rendering, and Viewport hooks work cleanly', () => {
        resetRenderer(1200, 800, 'quasiFuchsian');

        const before = Renderer.getTelemetry();
        expect(before.mode).toBe('grandma');
        expect(before.limitPoints).toBeGreaterThan(200);

        // Outside-plate press leaves parameter state untouched
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 2, y: 2});
        expect(Renderer.dragState).toBeNull();
        expect(Renderer.getTelemetry().paramRe).toBeCloseTo(before.paramRe, 12);

        // Left-plate drag deforms parameter and pauses orbit
        Renderer.setPlaying({playing: true});
        const paramPlate = Renderer.plates.param;
        const targetPt   = ParamPlateDraw.paramToScreen({
            bounds: ParamPlateDraw.paramBounds('grandma'),
            im    : 0.25,
            plot  : ParamPlateDraw.plotRect(paramPlate),
            re    : 2.75
        });
        Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: targetPt.x, y: targetPt.y});
        Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: targetPt.x, y: targetPt.y});
        expect(Renderer.playing).toBe(false);
        expect(Renderer.paramRe).toBeCloseTo(2.75, 2);
        expect(Renderer.paramIm).toBeCloseTo(0.25, 2);

        // Switch to Apollonian gasket and hover a curvature-2 pearl at (+0.5, 0)
        Renderer.setPreset({preset: 'apollonianGasket'});
        const view  = RiemannPlateDraw.riemannView({halfSpan: Renderer.halfSpan, plate: Renderer.plates.riemann, viewCenter: Renderer.viewCenter});
        const pearl = RiemannPlateDraw.worldToScreen({im: 0, re: 0.5}, view);
        Renderer.updateMouseState({buttons: 0, x: pearl.x, y: pearl.y});
        expect(Renderer.hoveredPearl).not.toBeNull();
        expect(Renderer.hoveredPearl.r).toBeCloseTo(0.5, 4);

        // Wheel zoom on Right Plate shrinks halfSpan
        const spanBefore = Renderer.halfSpan;
        Renderer.updateMouseState({wheel: {deltaX: 0, deltaY: -140}, x: pearl.x, y: pearl.y});
        expect(Renderer.halfSpan).toBeLessThan(spanBefore);

        // Leave clears hover & drag state
        Renderer.updateMouseState({leave: true});
        expect(Renderer.hoveredPearl).toBeNull();
        expect(Renderer.hoverPlate).toBeNull();

        // Overlay toggles (`pearls`, `limit`, `isometric`) update renderer options cleanly
        Renderer.setOptions({isometric: true, limit: false, pearls: true});
        expect(Renderer.options).toEqual({isometric: true, limit: false, pearls: true});
        Renderer.setOptions({isometric: false, limit: true, pearls: true});

        // Smooth orbit advancement updates parameter coordinates
        Renderer.setPlaying({playing: true});
        Renderer.advanceOrbit(1.0);
        expect(Renderer.orbitPhase).toBeGreaterThan(0);

        // Theme palette override + desktop & portrait renders succeed cleanly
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

            Renderer.updateSize({devicePixelRatio: 2, height: 844, width: 390});
            expect(Renderer.plates.stacked).toBe(true);
            const portraitLegend = Renderer.getLegendLines(390);
            expect(portraitLegend).toHaveLength(2);
            expect(portraitLegend[0].length).toBeLessThanOrEqual(48);
            expect(portraitLegend[1].length).toBeLessThanOrEqual(48);

            const portrait = createStubContext(390, 844);
            Renderer.context = portrait.ctx;
            Renderer.render();
            expect(portrait.texts.map(t => t.text)).toContain(portraitLegend[0])
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }

        // ViewportStateProvider formulas & Viewport declarative [isDescriptor] / a11y hooks
        const provider = Neo.create(ViewportStateProvider);
        expect(provider.getData('reLabel')).toBe('u 2.35');
        expect(provider.getData('imLabel')).toBe('v 0.45');
        provider.setData({mode: 'maskit', paramIm: 2.0, paramRe: 0.0, preset: 'apollonianGasket'});
        expect(provider.getData('reLabel')).toBe('Re μ 0.00');
        expect(provider.getData('imLabel')).toBe('Im μ 2.00');
        provider.setData('paramRe', 0.42);
        expect(provider.getData('presetSummary')).toContain('Custom Maskit slice');
        provider.destroy();

        const cfg = Viewport.config;
        expect(cfg.items.telemetry.role).toBeUndefined();
        expect(cfg.items.announcer.role).toBe('status');
        expect(Object.hasOwn(cfg, 'canvasConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'controlsConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'headerConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'telemetryConfig')).toBe(true)
    })
});
