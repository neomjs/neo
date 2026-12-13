import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'NeonOpticsPhysicsTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import BenchCodec     from '../../../../examples/worker/neonOptics/BenchCodec.mjs';
import OpticsPhysics  from '../../../../examples/worker/neonOptics/OpticsPhysics.mjs';
import Presets        from '../../../../examples/worker/neonOptics/Presets.mjs';

test.describe('Neon Optics deterministic optical physics and URL codec', () => {
    test('Snell\'s law refracts a monochromatic ray to exact theoretical interior and exit angles', () => {
        const
            nGlass = 1.50,
            res    = OpticsPhysics.traceBench([
                {id: 'b', kind: 'emitter', x: 100, y: 310, angle: 0, size: 0, rays: 1, spread: 0, mode: 'laser', wavelength: 550, active: true},
                {id: 'p', kind: 'prism',   x: 360, y: 310, angle: 0, size: 180, apexAngle: 60, n0: nGlass, dispersion: 0, active: true}
            ]);

        // Horizontal ray meets left face of an upright 60° prism at exact θ1 = 30° (π/6)
        const
            theta1         = Math.PI / 6,
            theta2         = Math.asin(Math.sin(theta1) / nGlass),
            expectedInside = theta1 - theta2,
            theta3         = Math.PI / 3 - theta2,
            theta4         = Math.asin(nGlass * Math.sin(theta3)),
            expectedExit   = -Math.PI / 6 + theta4;

        expect(res.stats.refractions).toBeGreaterThanOrEqual(2);

        // Segment 0: air to left face (horizontal); Segment 1: refracted interior; brightest forward boundary segment: exit
        const
            inAng   = Math.atan2(res.segments[8 + 3] - res.segments[8 + 1], res.segments[8 + 2] - res.segments[8]);

        let exitBest = null;
        for (let i = 2; i < res.segmentCount; i++) {
            const
                off   = i * 8,
                x1    = res.segments[off],
                y1    = res.segments[off + 1],
                x2    = res.segments[off + 2],
                y2    = res.segments[off + 3],
                inten = res.segments[off + 7];

            if (x2 > x1 && (x2 >= 999 || y2 >= 619 || y2 <= 1)) {
                if (!exitBest || inten > exitBest.inten) {
                    exitBest = {ang: Math.atan2(y2 - y1, x2 - x1), inten}
                }
            }
        }

        expect(inAng).toBeCloseTo(expectedInside, 4);
        expect(exitBest).not.toBeNull();
        expect(exitBest.ang).toBeCloseTo(expectedExit, 4)
    });

    test('Cauchy dispersion bends violet strictly more than red whenever dispersion > 0', () => {
        const
            violet = OpticsPhysics.cauchyIndex({n0: 1.66, dispersion: 0.036, lambdaUm: 0.410}),
            green  = OpticsPhysics.cauchyIndex({n0: 1.66, dispersion: 0.036, lambdaUm: 0.550}),
            red    = OpticsPhysics.cauchyIndex({n0: 1.66, dispersion: 0.036, lambdaUm: 0.670});

        expect(green).toBeCloseTo(1.66, 6);
        expect(violet).toBeGreaterThan(green);
        expect(green).toBeGreaterThan(red);

        // Single white ray through a tilted prism must exit at strictly distinct angles for 410 nm vs 670 nm
        const single = OpticsPhysics.traceBench([
            {id: 'b', kind: 'emitter', x: 80, y: 310, angle: 0, size: 10, rays: 1, spread: 0, mode: 'white', active: true},
            {id: 'p', kind: 'prism',   x: 360, y: 310, angle: 24, size: 160, apexAngle: 60, n0: 1.66, dispersion: 0.042, active: true}
        ]);

        expect(single.stats.refractions).toBeGreaterThanOrEqual(2 * OpticsPhysics.SPECTRAL_BANDS.length);

        // Extract final exit segment angles for violet (band 0) and red (band 10)
        const
            violetRgb = OpticsPhysics.SPECTRAL_BANDS[0].rgb,
            redRgb    = OpticsPhysics.SPECTRAL_BANDS[OpticsPhysics.SPECTRAL_BANDS.length - 1].rgb;

        let violetBest = null,
            redBest    = null;

        for (let i = 0; i < single.segmentCount; i++) {
            const
                off   = i * 8,
                x1    = single.segments[off],
                y1    = single.segments[off + 1],
                x2    = single.segments[off + 2],
                y2    = single.segments[off + 3],
                r     = single.segments[off + 4],
                g     = single.segments[off + 5],
                b     = single.segments[off + 6],
                inten = single.segments[off + 7];

            // Forward-transmitted rays exiting past the prism (x2 > x1)
            if (x2 > x1 && (x2 >= 999 || y2 >= 619 || y2 <= 1)) {
                const ang = Math.atan2(y2 - y1, x2 - x1);
                if (Math.abs(r - violetRgb[0]) < 0.01 && Math.abs(g - violetRgb[1]) < 0.01 && Math.abs(b - violetRgb[2]) < 0.01) {
                    if (!violetBest || inten > violetBest.inten) violetBest = {ang, inten}
                }
                if (Math.abs(r - redRgb[0]) < 0.01 && Math.abs(g - redRgb[1]) < 0.01 && Math.abs(b - redRgb[2]) < 0.01) {
                    if (!redBest || inten > redBest.inten) redBest = {ang, inten}
                }
            }
        }

        expect(violetBest).not.toBeNull();
        expect(redBest).not.toBeNull();
        // Downward deflection in screen Y (+y down): violet deviates strictly more than red
        expect(Math.abs(violetBest.ang)).toBeGreaterThan(Math.abs(redBest.ang) + 0.03)
    });

    test('Total Internal Reflection fires inside a high-index prism at steep incidence', () => {
        const res = OpticsPhysics.traceBench([
            {id: 'b', kind: 'emitter', x: 100, y: 310, angle: 12, size: 12, rays: 3, spread: 0, mode: 'laser', wavelength: 510, active: true},
            {id: 'p', kind: 'prism',   x: 340, y: 310, angle: -24, size: 170, apexAngle: 60, n0: 2.42, dispersion: 0.06, active: true}
        ]);

        expect(res.stats.refractions).toBeGreaterThan(0);
        expect(res.stats.tirEvents).toBeGreaterThan(0)
    });

    test('Concave mirror reflects parallel rays inward toward a focal caustic', () => {
        const res = OpticsPhysics.traceBench([
            {id: 'b', kind: 'emitter', x: 80, y: 310, angle: 0, size: 220, rays: 9, spread: 0, mode: 'laser', wavelength: 485, active: true},
            {id: 'm', kind: 'mirror',  x: 800, y: 310, angle: 180, size: 360, curvature: 0.0038, active: true}
        ]);

        expect(res.stats.reflections).toBeGreaterThanOrEqual(9);
        expect(res.segmentCount).toBeGreaterThanOrEqual(18);

        // Verify reflected rays bend toward center y = 310 (crossing the optical axis)
        let crossedCenter = 0;
        for (let i = 0; i < res.segmentCount; i++) {
            const
                off = i * 8,
                x1  = res.segments[off],
                y1  = res.segments[off + 1],
                x2  = res.segments[off + 2],
                y2  = res.segments[off + 3];

            if (x2 < x1 && ((y1 < 310 && y2 > 310) || (y1 > 310 && y2 < 310))) {
                crossedCenter++
            }
        }
        expect(crossedCenter).toBeGreaterThanOrEqual(6)
    });

    test('GRIN Geodesic Well curves rays smoothly via RK4 toward the higher-index center', () => {
        const well = {id: 'w', kind: 'well', x: 450, y: 310, size: 160, strength: 1.1, dispersion: 0.02, active: true};

        const
            centerField = OpticsPhysics.evalGrinField({well, x: 450, y: 310, lambdaUm: 0.55}),
            outerField  = OpticsPhysics.evalGrinField({well, x: 650, y: 310, lambdaUm: 0.55});

        expect(centerField.inside).toBe(true);
        expect(centerField.n).toBeCloseTo(2.1, 4);
        expect(outerField.inside).toBe(false);
        expect(outerField.n).toBe(1);

        // An upper off-axis horizontal ray (y = 240 < 310) must deflect downward (+y) toward the well center
        const res = OpticsPhysics.traceBench([
            {id: 'b', kind: 'emitter', x: 80, y: 240, angle: 0, size: 0, rays: 1, spread: 0, mode: 'laser', wavelength: 535, active: true},
            well
        ]);

        expect(res.stats.geodesicSteps).toBeGreaterThan(20);
        const
            lastOff = (res.segmentCount - 1) * 8,
            y1      = res.segments[lastOff + 1],
            y2      = res.segments[lastOff + 3];

        expect(y2).toBeGreaterThan(y1 + 20)
    });

    test('all six curated presets trace cleanly with positive spectral power and non-empty geometry', () => {
        expect(Presets.presets.length).toBe(6);

        for (const preset of Presets.presets) {
            const
                loaded = Presets.getPreset(preset.id),
                res    = OpticsPhysics.traceBench(loaded.elements),
                totalP = res.spectrum.reduce((sum, b) => sum + b.power, 0);

            expect(res.segmentCount, `preset ${preset.id}`).toBeGreaterThan(30);
            expect(totalP, `preset ${preset.id} spectral power`).toBeGreaterThan(0.5);
            expect(res.stats.reflections + res.stats.refractions + res.stats.geodesicSteps, `preset ${preset.id} interactions`).toBeGreaterThan(10)
        }
    });

    test('hitTestElement detects bodies and selected element rotation handle accurately', () => {
        const
            preset = Presets.getPreset('chromatic-prism'),
            prism  = preset.elements.find(e => e.kind === 'prism'),
            handle = OpticsPhysics.getRotateHandle(prism);

        expect(OpticsPhysics.hitTestElement({elements: preset.elements, x: prism.x, y: prism.y, selectedId: prism.id})).toEqual({id: prism.id, part: 'body'});
        expect(OpticsPhysics.hitTestElement({elements: preset.elements, x: handle.x, y: handle.y, selectedId: prism.id})).toEqual({id: prism.id, part: 'rotate'});
        expect(OpticsPhysics.hitTestElement({elements: preset.elements, x: 15, y: 15, selectedId: prism.id})).toBeNull()
    });

    test('URL hash codec round-trips edited circuits and rejects malformed hashes cleanly', () => {
        const
            preset = Presets.getPreset('geodesic-well'),
            added  = Presets.createElementTemplate('prism', 7),
            list   = [...preset.elements, added],
            hash   = BenchCodec.encode({presetId: 'geodesic-well', elements: list});

        expect(hash.startsWith('#bench=')).toBe(true);

        const decoded = BenchCodec.decode(hash);
        expect(decoded).not.toBeNull();
        expect(decoded.presetId).toBe('geodesic-well');
        expect(decoded.elements.length).toBe(list.length);
        expect(decoded.elements[decoded.elements.length - 1]).toMatchObject({
            id  : added.id,
            kind: 'prism',
            n0  : added.n0
        });

        expect(BenchCodec.decode('')).toBeNull();
        expect(BenchCodec.decode('#other=123')).toBeNull();
        expect(BenchCodec.decode('#bench=!!!not-valid-base64!!!')).toBeNull()
    });

    test('Across the Desk custom bounds and receiver detect full 11-band capture and go dark when prism moves away', () => {
        const
            bounds = {minX: -200, minY: -200, maxX: 2000, maxY: 1400},
            lamp   = {id: 'lamp', kind: 'emitter', x: 160, y: 400, angle: 0, size: 28, rays: 7, spread: 0, mode: 'white', active: true},
            prism  = {id: 'prism', kind: 'prism', x: 600, y: 400, angle: 8, apexAngle: 34, size: 152, n0: 1.62, dispersion: 0.052, active: true},
            rec    = {id: 'rec', kind: 'receiver', x: 1060, y: 605, angle: 0, size: 220, active: true};

        // Aligned 3-window chain across wide desktop gaps catches all 11 bands on Receiver
        const aligned = OpticsPhysics.traceBench([lamp, prism, rec], {bounds});
        expect(aligned.receivers.rec.capturedBands).toBe(11);
        expect(aligned.receivers.rec.totalPower).toBeGreaterThan(1);

        // Exact pixel entry at Prism window's left bezel matches horizontal Lamp height (y = 400)
        const prismCap = OpticsPhysics.measureWindowCapture({traced: aligned, viewRect: {x: 440, y: 220, width: 360, height: 360}});
        expect(prismCap.beamsInWindow).toBeGreaterThan(0);
        const leftEntries = prismCap.entryPoints.filter(p => p.edge === 'left');
        expect(leftEntries.length).toBeGreaterThanOrEqual(7);
        for (const pt of leftEntries) {
            expect(Math.abs(pt.y - 400)).toBeLessThanOrEqual(15)
        }

        // Pull Prism up out of the white beam: Receiver (placed in the dispersed fan) goes completely dark
        const missed = OpticsPhysics.traceBench([lamp, {...prism, y: 80}, rec], {bounds});
        expect(missed.receivers.rec.capturedBands).toBe(0);
        expect(missed.receivers.rec.totalPower).toBe(0)
    });

    test('unified desktop-space trace reflects beams back from a remote Mirror window into the Lamp window', () => {
        const
            bounds  = {minX: -200, minY: -200, maxX: 2000, maxY: 1400},
            lampWin = {x: 60, y: 220, width: 380, height: 360},
            lamp    = {id: 'lamp', kind: 'emitter', x: 166, y: 400, angle: 0, size: 24, rays: 5, spread: 0, mode: 'white', active: true},
            mirror  = {id: 'mir', kind: 'mirror', x: 640, y: 400, angle: 180, size: 200, curvature: 0.0012, active: true},
            traced  = OpticsPhysics.traceBench([lamp, mirror], {bounds}),
            lampCap = OpticsPhysics.measureWindowCapture({traced, viewRect: lampWin});

        expect(traced.stats.reflections).toBeGreaterThanOrEqual(5);
        expect(lampCap.leftwardBeams, 'reflected rays re-enter Window 1 across the desktop gap').toBeGreaterThan(0)
    });

    test('traceBench preserves exact default 1000x620 bounds, clips custom minX/minY walls, and pins exact receiver telemetry through maxBounces', () => {
        // 1. Default traceBench(els) deep-equals explicit {bounds: {0, 0, 1000, 620}}
        const
            preset    = Presets.getPreset('chromatic-prism').elements,
            implicitB = OpticsPhysics.traceBench(preset),
            explicitB = OpticsPhysics.traceBench(preset, {bounds: {minX: 0, minY: 0, maxX: 1000, maxY: 620}});

        expect(implicitB.segmentCount).toBe(explicitB.segmentCount);
        expect([...implicitB.segments]).toEqual([...explicitB.segments]);
        expect(implicitB.stats).toEqual(explicitB.stats);
        expect(implicitB.spectrum).toEqual(explicitB.spectrum);

        // 2. Left-going and upward lasers terminate cleanly at custom minX and minY boundaries
        const
            customBounds = {minX: -350, minY: -250, maxX: 900, maxY: 800},
            leftTrace    = OpticsPhysics.traceBench([{id: 'l', kind: 'emitter', x: 100, y: 200, angle: 180, size: 0, rays: 1, spread: 0, mode: 'laser', wavelength: 550, active: true}], {bounds: customBounds}),
            upTrace      = OpticsPhysics.traceBench([{id: 'u', kind: 'emitter', x: 100, y: 200, angle: -90, size: 0, rays: 1, spread: 0, mode: 'laser', wavelength: 550, active: true}], {bounds: customBounds});

        expect(leftTrace.segmentCount).toBe(1);
        expect(leftTrace.segments[2]).toBeCloseTo(-350, 4);
        expect(leftTrace.segments[3]).toBeCloseTo(200, 4);

        expect(upTrace.segmentCount).toBe(1);
        expect(upTrace.segments[2]).toBeCloseTo(100, 4);
        expect(upTrace.segments[3]).toBeCloseTo(-250, 4);

        // 3. Single monochromatic laser into a perpendicular receiver reports exact power, hitCount, band, and impact position
        const
            bandIdx       = OpticsPhysics.SPECTRAL_BANDS.findIndex(b => b.wavelength === 535),
            expectedPower = 0.92 * (6 / 4),
            direct        = OpticsPhysics.traceBench([
                {id: 'l', kind: 'emitter',  x: 100, y: 310, angle: 0, size: 0,   rays: 1, spread: 0, mode: 'laser', wavelength: 535, active: true},
                {id: 'r', kind: 'receiver', x: 500, y: 310, angle: 0, size: 200, active: true}
            ]);

        expect(bandIdx).toBe(5);
        expect(direct.receivers.r.hitCount).toBe(1);
        expect(direct.receivers.r.capturedBands).toBe(1);
        expect(direct.receivers.r.totalPower).toBeCloseTo(expectedPower, 6);
        expect(direct.receivers.r.bands[bandIdx]).toBeCloseTo(expectedPower, 6);
        expect(direct.receivers.r.hits[0].x).toBeCloseTo(500, 3);
        expect(direct.receivers.r.hits[0].y).toBeCloseTo(310, 3);
        expect(direct.receivers.r.hits[0].u).toBeCloseTo(0.5, 3);

        // 4. Receiver absorbs and counts a ray arriving on its final allowed bounce (depth === maxBounces)
        const finalBounce = OpticsPhysics.traceBench([
            {id: 'l', kind: 'emitter',  x: 100, y: 310, angle: 0,   size: 0,   rays: 1, spread: 0, mode: 'laser', wavelength: 535, active: true},
            {id: 'm', kind: 'mirror',   x: 400, y: 310, angle: 135, size: 160, curvature: 0, active: true},
            {id: 'r', kind: 'receiver', x: 400, y: 500, angle: 90,  size: 200, active: true}
        ], {maxBounces: 1});

        expect(finalBounce.receivers.r.hitCount).toBe(1);
        expect(finalBounce.receivers.r.totalPower).toBeCloseTo(expectedPower * 0.94, 6);
        expect(finalBounce.receivers.r.hits[0].x).toBeCloseTo(400, 3);
        expect(finalBounce.receivers.r.hits[0].y).toBeCloseTo(500, 3)
    });

    test('Neo.setupClass subclasses of OpticsPhysics, Presets, and BenchCodec customize behavior through static dispatch', () => {
        class HighIndexPhysics extends OpticsPhysics {
            static config = {
                className: 'Neo.test.HighIndexPhysics'
            }

            static cauchyIndex() {
                return 2.8
            }
        }

        const CustomPhysics = Neo.setupClass(HighIndexPhysics);
        const scene         = [
            {id: 'b', kind: 'emitter', x: 100, y: 310, angle: 0, size: 0, rays: 1, spread: 0, mode: 'laser', wavelength: 550, active: true},
            {id: 'p', kind: 'prism',   x: 360, y: 310, angle: 0, size: 180, apexAngle: 60, n0: 1.50, dispersion: 0, active: true}
        ];

        const baseTrace   = OpticsPhysics.traceBench(scene);
        const customTrace = CustomPhysics.traceBench(scene);

        expect(baseTrace.stats.tirEvents).toBe(0);
        expect(customTrace.stats.tirEvents).toBeGreaterThan(0);

        class CustomCodec extends BenchCodec {
            static prefix = 'custom='

            static config = {
                className: 'Neo.test.CustomCodec'
            }
        }

        const AltCodec = Neo.setupClass(CustomCodec);
        const encoded  = AltCodec.encode({presetId: 'chromatic-prism', elements: Presets.getPreset('chromatic-prism').elements});

        expect(encoded.startsWith('#custom=')).toBe(true);
        expect(AltCodec.decode(encoded)?.presetId).toBe('chromatic-prism');
        expect(BenchCodec.decode(encoded)).toBeNull()
    })
});
