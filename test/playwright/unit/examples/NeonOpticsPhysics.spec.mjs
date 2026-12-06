import {expect, test} from '@playwright/test';
import {
    SPECTRAL_BANDS,
    cauchyIndex,
    evalGrinField,
    getRotateHandle,
    hitTestElement,
    traceBench
} from '../../../../examples/worker/neonOptics/physics.mjs';
import {PRESETS, createElementTemplate, getPreset} from '../../../../examples/worker/neonOptics/presets.mjs';
import {decodeBenchHash, encodeBenchHash}          from '../../../../examples/worker/neonOptics/urlCodec.mjs';

test.describe('Neon Optics deterministic optical physics and URL codec', () => {
    test('Snell\'s law refracts a monochromatic ray to exact theoretical interior and exit angles', () => {
        const
            nGlass = 1.50,
            res    = traceBench([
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
            violet = cauchyIndex(1.66, 0.036, 0.410),
            green  = cauchyIndex(1.66, 0.036, 0.550),
            red    = cauchyIndex(1.66, 0.036, 0.670);

        expect(green).toBeCloseTo(1.66, 6);
        expect(violet).toBeGreaterThan(green);
        expect(green).toBeGreaterThan(red);

        // Single white ray through a tilted prism must exit at strictly distinct angles for 410 nm vs 670 nm
        const single = traceBench([
            {id: 'b', kind: 'emitter', x: 80, y: 310, angle: 0, size: 10, rays: 1, spread: 0, mode: 'white', active: true},
            {id: 'p', kind: 'prism',   x: 360, y: 310, angle: 24, size: 160, apexAngle: 60, n0: 1.66, dispersion: 0.042, active: true}
        ]);

        expect(single.stats.refractions).toBeGreaterThanOrEqual(2 * SPECTRAL_BANDS.length);

        // Extract final exit segment angles for violet (band 0) and red (band 10)
        const
            violetRgb = SPECTRAL_BANDS[0].rgb,
            redRgb    = SPECTRAL_BANDS[SPECTRAL_BANDS.length - 1].rgb;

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
        const res = traceBench([
            {id: 'b', kind: 'emitter', x: 100, y: 310, angle: 12, size: 12, rays: 3, spread: 0, mode: 'laser', wavelength: 510, active: true},
            {id: 'p', kind: 'prism',   x: 340, y: 310, angle: -24, size: 170, apexAngle: 60, n0: 2.42, dispersion: 0.06, active: true}
        ]);

        expect(res.stats.refractions).toBeGreaterThan(0);
        expect(res.stats.tirEvents).toBeGreaterThan(0)
    });

    test('Concave mirror reflects parallel rays inward toward a focal caustic', () => {
        const res = traceBench([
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
            centerField = evalGrinField(well, 450, 310, 0.55),
            outerField  = evalGrinField(well, 650, 310, 0.55);

        expect(centerField.inside).toBe(true);
        expect(centerField.n).toBeCloseTo(2.1, 4);
        expect(outerField.inside).toBe(false);
        expect(outerField.n).toBe(1);

        // An upper off-axis horizontal ray (y = 240 < 310) must deflect downward (+y) toward the well center
        const res = traceBench([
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
        expect(PRESETS.length).toBe(6);

        for (const preset of PRESETS) {
            const
                loaded = getPreset(preset.id),
                res    = traceBench(loaded.elements),
                totalP = res.spectrum.reduce((sum, b) => sum + b.power, 0);

            expect(res.segmentCount, `preset ${preset.id}`).toBeGreaterThan(30);
            expect(totalP, `preset ${preset.id} spectral power`).toBeGreaterThan(0.5);
            expect(res.stats.reflections + res.stats.refractions + res.stats.geodesicSteps, `preset ${preset.id} interactions`).toBeGreaterThan(10)
        }
    });

    test('hitTestElement detects bodies and selected element rotation handle accurately', () => {
        const
            preset = getPreset('chromatic-prism'),
            prism  = preset.elements.find(e => e.kind === 'prism'),
            handle = getRotateHandle(prism);

        expect(hitTestElement(preset.elements, prism.x, prism.y, prism.id)).toEqual({id: prism.id, part: 'body'});
        expect(hitTestElement(preset.elements, handle.x, handle.y, prism.id)).toEqual({id: prism.id, part: 'rotate'});
        expect(hitTestElement(preset.elements, 15, 15, prism.id)).toBeNull()
    });

    test('URL hash codec round-trips edited circuits and rejects malformed hashes cleanly', () => {
        const
            preset = getPreset('geodesic-well'),
            added  = createElementTemplate('prism', 7),
            list   = [...preset.elements, added],
            hash   = encodeBenchHash({presetId: 'geodesic-well', elements: list});

        expect(hash.startsWith('#bench=')).toBe(true);

        const decoded = decodeBenchHash(hash);
        expect(decoded).not.toBeNull();
        expect(decoded.presetId).toBe('geodesic-well');
        expect(decoded.elements.length).toBe(list.length);
        expect(decoded.elements[decoded.elements.length - 1]).toMatchObject({
            id  : added.id,
            kind: 'prism',
            n0  : added.n0
        });

        expect(decodeBenchHash('')).toBeNull();
        expect(decodeBenchHash('#other=123')).toBeNull();
        expect(decodeBenchHash('#bench=!!!not-valid-base64!!!')).toBeNull()
    })
});
