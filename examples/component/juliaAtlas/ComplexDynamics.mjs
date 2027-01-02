import Base from '../../../src/core/Base.mjs';

const
    LN2 = Math.LN2,

    LANDMARKS = Object.freeze([
        Object.freeze({
            ci  : 0.7448617666197442,
            cr  : -0.1225611668766536,
            id  : 'rabbit',
            name: 'Douady Rabbit',
            note: 'Period-3 superattracting cycle inside the upper bulb of M.'
        }),
        Object.freeze({
            ci  : 0,
            cr  : -1,
            id  : 'basilica',
            name: 'Basilica',
            note: 'Period-2 superattracting cycle (0 -> -1 -> 0) in the period-2 bulb.'
        }),
        Object.freeze({
            ci  : 1,
            cr  : 0,
            id  : 'dendrite',
            name: 'Dendrite',
            note: 'Misiurewicz boundary point (c = i): connected tree with empty interior.'
        }),
        Object.freeze({
            ci  : -0.586787907346969,
            cr  : -0.3905408702184,
            id  : 'siegel',
            name: 'Siegel Disk',
            note: 'Golden-mean irrational rotation on the main cardioid boundary.'
        }),
        Object.freeze({
            ci  : 0,
            cr  : -1.7548776662466927,
            id  : 'airplane',
            name: 'Airplane',
            note: 'Real-axis period-3 mini-Mandelbrot center (twin to Douady Rabbit).'
        }),
        Object.freeze({
            ci  : 0.56277,
            cr  : -0.50434,
            id  : 'star5',
            name: 'Period-5 Star',
            note: 'Five-fold swirling satellite bulb along the northern cardioid.'
        }),
        Object.freeze({
            ci  : 0,
            cr  : 0.25,
            id  : 'cusp',
            name: 'Cardioid Cusp',
            note: 'Parabolic cauliflower cusp at c = 1/4, the eastern stability edge.'
        }),
        Object.freeze({
            ci  : 0.355,
            cr  : 0.355,
            id  : 'dust',
            name: 'Cantor Dust',
            note: 'Outside M: the critical orbit escapes and J_c shatters into spiral dust.'
        })
    ]),

    PALETTES = Object.freeze({
        blueprint: Object.freeze({
            dark: Object.freeze({
                filament: Object.freeze([247, 198, 128]),
                interior: Object.freeze([8, 19, 30]),
                stops   : Object.freeze([
                    Object.freeze([10, 27, 44]),
                    Object.freeze([16, 74, 114]),
                    Object.freeze([59, 174, 226]),
                    Object.freeze([196, 232, 248]),
                    Object.freeze([227, 135, 76]),
                    Object.freeze([15, 42, 66])
                ])
            }),
            light: Object.freeze({
                filament: Object.freeze([155, 75, 5]),
                interior: Object.freeze([18, 43, 66]),
                stops   : Object.freeze([
                    Object.freeze([243, 248, 252]),
                    Object.freeze([179, 223, 245]),
                    Object.freeze([42, 132, 178]),
                    Object.freeze([24, 68, 108]),
                    Object.freeze([184, 97, 32]),
                    Object.freeze([216, 234, 244])
                ])
            })
        }),
        campanile: Object.freeze({
            dark: Object.freeze({
                filament: Object.freeze([255, 224, 172]),
                interior: Object.freeze([14, 11, 9]),
                stops   : Object.freeze([
                    Object.freeze([20, 16, 19]),
                    Object.freeze([38, 25, 48]),
                    Object.freeze([88, 52, 128]),
                    Object.freeze([196, 108, 54]),
                    Object.freeze([248, 214, 168]),
                    Object.freeze([42, 28, 36])
                ])
            }),
            light: Object.freeze({
                filament: Object.freeze([84, 46, 128]),
                interior: Object.freeze([28, 24, 20]),
                stops   : Object.freeze([
                    Object.freeze([251, 247, 242]),
                    Object.freeze([242, 233, 222]),
                    Object.freeze([218, 178, 146]),
                    Object.freeze([166, 94, 52]),
                    Object.freeze([104, 60, 158]),
                    Object.freeze([228, 212, 198])
                ])
            })
        }),
        ink: Object.freeze({
            dark: Object.freeze({
                filament: Object.freeze([248, 242, 234]),
                interior: Object.freeze([12, 11, 10]),
                stops   : Object.freeze([
                    Object.freeze([18, 17, 16]),
                    Object.freeze([72, 68, 64]),
                    Object.freeze([154, 146, 138]),
                    Object.freeze([236, 228, 218]),
                    Object.freeze([116, 108, 100]),
                    Object.freeze([32, 30, 28])
                ])
            }),
            light: Object.freeze({
                filament: Object.freeze([16, 13, 10]),
                interior: Object.freeze([24, 21, 18]),
                stops   : Object.freeze([
                    Object.freeze([253, 249, 246]),
                    Object.freeze([224, 216, 208]),
                    Object.freeze([148, 140, 132]),
                    Object.freeze([68, 62, 56]),
                    Object.freeze([184, 176, 168]),
                    Object.freeze([240, 234, 228])
                ])
            })
        })
    });

/**
 * @summary Pure double-precision quadratic holomorphic dynamics solver for the Dual Mandelbrot–Julia Atlas.
 *
 * Implements the quadratic map `f_c(z) = z^2 + c` in IEEE-754 double precision with analytic cardioid and
 * period-2 bulb interior checks, smooth normalized escape times, Milnor–Hubbard–Douady exterior distance
 * estimation, forward orbit tracing with cycle-period detection, Fatou–Julia connectivity classification,
 * curated landmarks, and architectural color ramps.
 *
 * @class Neo.examples.component.juliaAtlas.ComplexDynamics
 * @extends Neo.core.Base
 */
class ComplexDynamics extends Base {
    /**
     * Squared escape radius (`R = 16`, `R^2 = 256`) for artifact-free smooth iteration counts.
     * @member {Number} bailoutSq=256
     * @static
     */
    static bailoutSq = 256
    /**
     * Curated mathematical landmarks across the Mandelbrot set and its boundary.
     * @member {Object[]} landmarks
     * @static
     */
    static landmarks = LANDMARKS
    /**
     * Architectural palette stops keyed by palette slug and light/dark scheme.
     * @member {Object} palettes
     * @static
     */
    static palettes = PALETTES

    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.ComplexDynamics'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.ComplexDynamics'
    }

    /**
     * @summary Evaluates a closed tour along the main cardioid boundary `c(theta) = 0.5 e^(i theta) - 0.25 e^(2i theta)`.
     * @param {Object} [data={}]          Tour options
     * @param {Number} [data.angle=0]     Angle in radians
     * @param {Number} [data.offset=0.01] Gentle radial breathing modulation across the boundary
     * @returns {{ci: Number, cr: Number}}
     * @static
     */
    static boundaryPoint(data={}) {
        let angle  = data.angle ?? 0,
            offset = data.offset ?? 0.01,
            cos1   = Math.cos(angle),
            sin1   = Math.sin(angle),
            cos2   = Math.cos(2 * angle),
            sin2   = Math.sin(2 * angle),
            nudge  = offset * Math.sin(3 * angle);

        return {
            ci: 0.5 * sin1 - 0.25 * sin2 + nudge * sin1,
            cr: 0.5 * cos1 - 0.25 * cos2 + nudge * cos1
        }
    }

    /**
     * @summary Classifies parameter `c` under the Fatou–Julia Dichotomy without overclaiming beyond finite-orbit proof.
     *
     * Analytic interior tests prove connectivity for the main cardioid (including its exact cusp `c = 1/4`) and the
     * period-2 bulb. Outside those regions, an escaping critical orbit proves Cantor dust (`connected: false`), and
     * a Newton-verified strictly attracting periodic cycle (`|(f_c^p)'(w*)| < 1`) proves connectivity by Fatou's
     * theorem (`connected: true`, `region: 'hyperbolic-component'`). When an orbit neither escapes nor converges to
     * a verified attracting cycle within `maxIter` (such as slow-escaping exterior points near `c = 1/4`, repelling
     * Misiurewicz points like `c = i` or `c = -2`, or Siegel boundary points), `connected` is `null` and the summary
     * reports only non-escape within `maxIter`.
     *
     * @param {Object} [data={}]          Classification inputs
     * @param {Number} [data.ci=0]        Imaginary component of `c`
     * @param {Number} [data.cr=0]        Real component of `c`
     * @param {Number} [data.maxIter=256] Maximum critical-orbit iterations
     * @returns {{connected: Boolean|null, escapeStep: Number|null, period: Number|null, region: String, summary: String}}
     * @static
     */
    static classifyParameter(data={}) {
        let ci      = data.ci ?? 0,
            cr      = data.cr ?? 0,
            maxIter = data.maxIter ?? 256,
            dx      = cr - 0.25,
            q       = dx * dx + ci * ci,
            orbit;

        if (q * (q + dx) <= 0.25 * ci * ci) {
            if (Math.abs(dx) < 1e-9 && Math.abs(ci) < 1e-9) {
                return {
                    connected : true,
                    escapeStep: null,
                    period    : 1,
                    region    : 'cardioid-cusp',
                    summary   : 'Connected · Cardioid cusp (parabolic fixed point)'
                }
            }

            return {
                connected : true,
                escapeStep: null,
                period    : 1,
                region    : 'main-cardioid',
                summary   : 'Connected · Main cardioid (period-1 attractor)'
            }
        }

        if ((cr + 1) * (cr + 1) + ci * ci <= 0.0625) {
            return {
                connected : true,
                escapeStep: null,
                period    : 2,
                region    : 'period-2-bulb',
                summary   : 'Connected · Period-2 bulb (2-cycle attractor)'
            }
        }

        orbit = ComplexDynamics.traceOrbit({ci, cr, maxSteps: maxIter, zi: 0, zr: 0});

        if (!orbit.bounded) {
            return {
                connected : false,
                escapeStep: orbit.escapeStep,
                period    : null,
                region    : 'exterior',
                summary   : `Cantor dust · Critical orbit escapes at n = ${orbit.escapeStep}`
            }
        }

        if (orbit.period) {
            return {
                connected : true,
                escapeStep: null,
                period    : orbit.period,
                region    : 'hyperbolic-component',
                summary   : `Connected · Period-${orbit.period} attracting cycle`
            }
        }

        return {
            connected : null,
            escapeStep: null,
            period    : null,
            region    : 'undetermined',
            summary   : `No escape within ${maxIter} iterations`
        }
    }

    /**
     * @summary Detects the smallest strictly attracting periodic cycle (`|(f_c^p)'(w*)| < 1`) approached by a bounded orbit tail.
     *
     * Screens candidate periods `p` in ascending order using shrinking tail separation, then polishes the periodic
     * root `f_c^p(w) = w` via complex Newton iteration to verify exact closure, locality to the orbit tail, strict
     * attraction (`|multiplier| < 1`), and minimality (no proper divisor fixes `w*`). Repelling Misiurewicz cycles
     * (`c = i`, `c = -2`) and slow parabolic transit points (`c = 0.2501`) fail the multiplier test and return `null`.
     *
     * @param {Object} data               Detection inputs
     * @param {Number} data.ci            Imaginary component of `c`
     * @param {Number} data.cr            Real component of `c`
     * @param {Number} [data.maxPeriod=16] Highest cycle period to test
     * @param {Array}  data.points        Recorded orbit points `{r, i}`
     * @returns {{multiplier: Number, period: Number}|null}
     * @static
     */
    static detectAttractingPeriod(data={}) {
        let ci        = data.ci ?? 0,
            cr        = data.cr ?? 0,
            maxPeriod = data.maxPeriod ?? 16,
            points    = data.points || [],
            n         = points.length - 1,
            last, p, dNow, dPrev, wr, wi, iter, zr, zi, dr, di, k, ndr, ndi, nzr, nzi,
            fr, fi, gdr, gdi, denom, mult, minimal, q, qr, qi;

        if (n < 24) {
            return null
        }

        last = points[n];

        for (p = 1; p <= maxPeriod; p++) {
            if (n < 2 * p + 1) {
                continue
            }

            dNow  = Math.hypot(last.r - points[n - p].r, last.i - points[n - p].i);
            dPrev = Math.hypot(points[n - p].r - points[n - 2 * p].r, points[n - p].i - points[n - 2 * p].i);

            if (dNow > 1e-12 && !(dNow < 0.05 && dNow < dPrev)) {
                continue
            }

            wr = last.r;
            wi = last.i;

            for (iter = 0; iter < 12; iter++) {
                zr = wr;
                zi = wi;
                dr = 1;
                di = 0;

                for (k = 0; k < p; k++) {
                    ndr = 2 * (zr * dr - zi * di);
                    ndi = 2 * (zr * di + zi * dr);
                    nzr = zr * zr - zi * zi + cr;
                    nzi = 2 * zr * zi + ci;
                    dr  = ndr;
                    di  = ndi;
                    zr  = nzr;
                    zi  = nzi;

                    if (zr * zr + zi * zi > 1e6) {
                        break
                    }
                }

                if (zr * zr + zi * zi > 1e6) {
                    break
                }

                fr = zr - wr;
                fi = zi - wi;

                if (Math.hypot(fr, fi) < 1e-11) {
                    mult = Math.hypot(dr, di);

                    if (mult < 1 - 1e-6 && Math.hypot(last.r - wr, last.i - wi) < 0.05) {
                        minimal = true;

                        for (q = 1; q < p; q++) {
                            if (p % q !== 0) {
                                continue
                            }

                            qr = wr;
                            qi = wi;

                            for (k = 0; k < q; k++) {
                                nzr = qr * qr - qi * qi + cr;
                                nzi = 2 * qr * qi + ci;
                                qr  = nzr;
                                qi  = nzi
                            }

                            if (Math.hypot(qr - wr, qi - wi) < 1e-6) {
                                minimal = false;
                                break
                            }
                        }

                        if (minimal) {
                            return {multiplier: mult, period: p}
                        }
                    }

                    break
                }

                gdr   = dr - 1;
                gdi   = di;
                denom = gdr * gdr + gdi * gdi;

                if (denom < 1e-24) {
                    break
                }

                wr -= (fr * gdr + fi * gdi) / denom;
                wi -= (fi * gdr - fr * gdi) / denom
            }
        }

        return null
    }

    /**
     * @summary Matches a parameter `(cr, ci)` to a curated landmark within `tolerance`, or returns `null`.
     * @param {Object} [data={}]            Match inputs
     * @param {Number} [data.ci=0]          Imaginary component of `c`
     * @param {Number} [data.cr=0]          Real component of `c`
     * @param {Number} [data.tolerance=1e-6] Euclidean matching tolerance in parameter space
     * @returns {Object|null}
     * @static
     */
    static findLandmark(data={}) {
        let ci        = data.ci ?? 0,
            cr        = data.cr ?? 0,
            tolerance = data.tolerance ?? 1e-6;

        return LANDMARKS.find(item => Math.hypot(cr - item.cr, ci - item.ci) <= tolerance) || null
    }

    /**
     * @summary Formats a complex coordinate `re + im·i` with consistent sign glyphs and fixed decimals.
     * @param {Object} [data={}]         Formatting inputs
     * @param {Number} [data.decimals=4] Fractional digits
     * @param {Number} [data.im=0]       Imaginary component
     * @param {String} [data.prefix='c'] Symbol prefix
     * @param {Number} [data.re=0]       Real component
     * @returns {String}
     * @static
     */
    static formatComplex(data={}) {
        let decimals = data.decimals ?? 4,
            im       = data.im ?? 0,
            prefix   = data.prefix ?? 'c',
            re       = data.re ?? 0,
            reSign   = re < 0 ? '−' : '',
            imSign   = im < 0 ? '−' : '+';

        return `${prefix} = ${reSign}${Math.abs(re).toFixed(decimals)} ${imSign} ${Math.abs(im).toFixed(decimals)}i`
    }

    /**
     * @summary Looks up a curated landmark by id, falling back to Douady's Rabbit.
     * @param {String} id Landmark identifier
     * @returns {Object}
     * @static
     */
    static getLandmark(id) {
        return LANDMARKS.find(item => item.id === id) || LANDMARKS[0]
    }

    /**
     * @summary Analytic interior test for the main cardioid and period-2 bulb of the Mandelbrot set.
     * @param {Object} [data={}]   Parameter coordinates
     * @param {Number} [data.ci=0] Imaginary component
     * @param {Number} [data.cr=0] Real component
     * @returns {Boolean}
     * @static
     */
    static isInsideCardioidOrBulb(data={}) {
        let ci = data.ci ?? 0,
            cr = data.cr ?? 0,
            dx = cr - 0.25,
            q  = dx * dx + ci * ci;

        return q * (q + dx) <= 0.25 * ci * ci || (cr + 1) * (cr + 1) + ci * ci <= 0.0625
    }

    /**
     * @summary Evaluates smooth normalized escape time and exterior distance estimate for `z_{n+1} = z_n^2 + c`.
     * @param {Object}  [data={}]                  Iteration inputs
     * @param {Number}  [data.ci=0]                Imaginary part of parameter `c`
     * @param {Number}  [data.cr=0]                Real part of parameter `c`
     * @param {Boolean} [data.isMandelbrot=false]  True for parameter-plane derivative (`dc = 1`)
     * @param {Number}  [data.maxIter=180]         Maximum iteration ceiling
     * @param {Number}  [data.zi=0]                Initial imaginary `z_0`
     * @param {Number}  [data.zr=0]                Initial real `z_0`
     * @returns {{dist: Number, escaped: Boolean, iterations: Number, smooth: Number}}
     * @static
     */
    static iterateQuadratic(data={}) {
        let bailoutSq    = ComplexDynamics.bailoutSq,
            ci           = data.ci ?? 0,
            cr           = data.cr ?? 0,
            isMandelbrot = Boolean(data.isMandelbrot),
            maxIter      = data.maxIter ?? 180,
            zi           = data.zi ?? 0,
            zr           = data.zr ?? 0,
            dzr          = isMandelbrot ? 0 : 1,
            dzi          = 0,
            dAdd         = isMandelbrot ? 1 : 0,
            n            = 0,
            magSq        = zr * zr + zi * zi,
            nextDzr, nextDzi, nextZr, nextZi, mag, dzMag, smooth, dist;

        if (isMandelbrot && ComplexDynamics.isInsideCardioidOrBulb({ci, cr})) {
            return {dist: 0, escaped: false, iterations: maxIter, smooth: 0}
        }

        while (n < maxIter && magSq <= bailoutSq) {
            nextDzr = 2 * (zr * dzr - zi * dzi) + dAdd;
            nextDzi = 2 * (zr * dzi + zi * dzr);
            nextZr  = zr * zr - zi * zi + cr;
            nextZi  = 2 * zr * zi + ci;
            dzr     = nextDzr;
            dzi     = nextDzi;
            zr      = nextZr;
            zi      = nextZi;
            magSq   = zr * zr + zi * zi;
            n++
        }

        if (magSq <= bailoutSq) {
            return {dist: 0, escaped: false, iterations: maxIter, smooth: 0}
        }

        mag    = Math.sqrt(magSq);
        dzMag  = Math.sqrt(dzr * dzr + dzi * dzi);
        smooth = Math.max(0, n + 1 - Math.log(Math.log(mag)) / LN2);
        dist   = dzMag > 0 ? (mag * Math.log(mag)) / dzMag : 0;

        return {dist, escaped: true, iterations: n, smooth}
    }

    /**
     * @summary Maps an iteration outcome to an RGB triple, optionally blending crisp exterior distance filaments.
     * @param {Object}  [data={}]                  Colorization inputs
     * @param {Number}  [data.dist=0]              Exterior distance estimate
     * @param {Boolean} [data.escaped=false]       Whether the orbit escaped
     * @param {String}  [data.palette='campanile'] Palette key (`campanile`, `blueprint`, `ink`)
     * @param {Number}  [data.pixelScale=0.005]    Complex units per pixel for scale-adaptive filaments
     * @param {Boolean} [data.showDistance=true]   Blend distance-estimated filaments near the boundary
     * @param {Number}  [data.smooth=0]            Smooth normalized iteration count
     * @param {String}  [data.theme='dark']        Active color scheme (`dark` or `light`)
     * @returns {Number[]}
     * @static
     */
    static sampleColor(data={}) {
        let dist         = data.dist ?? 0,
            escaped      = Boolean(data.escaped),
            paletteName  = data.palette || 'campanile',
            pixelScale   = data.pixelScale || 0.005,
            showDistance = data.showDistance !== false,
            smooth       = data.smooth ?? 0,
            theme        = data.theme === 'light' ? 'light' : 'dark',
            group        = PALETTES[paletteName] || PALETTES.campanile,
            scheme       = group[theme],
            stops        = scheme.stops,
            count        = stops.length,
            phase, idx, frac, c0, c1, r, g, b, filament;

        if (!escaped) {
            return [scheme.interior[0], scheme.interior[1], scheme.interior[2]]
        }

        phase = (Math.log(smooth + 1) * 1.45) % count;
        idx   = Math.floor(phase);
        frac  = phase - idx;
        c0    = stops[idx];
        c1    = stops[(idx + 1) % count];
        r     = c0[0] + (c1[0] - c0[0]) * frac;
        g     = c0[1] + (c1[1] - c0[1]) * frac;
        b     = c0[2] + (c1[2] - c0[2]) * frac;

        if (showDistance && dist > 0) {
            filament = Math.exp(-dist / Math.max(pixelScale * 1.35, 1e-12));
            r        = r + (scheme.filament[0] - r) * filament * 0.85;
            g        = g + (scheme.filament[1] - g) * filament * 0.85;
            b        = b + (scheme.filament[2] - b) * filament * 0.85
        }

        return [Math.round(r), Math.round(g), Math.round(b)]
    }

    /**
     * @summary Traces a forward orbit `z_0 -> f_c(z_0) -> ...` and detects periodic attractors on bounded tails.
     * @param {Object} [data={}]          Orbit inputs
     * @param {Number} [data.ci=0]        Imaginary part of `c`
     * @param {Number} [data.cr=0]        Real part of `c`
     * @param {Number} [data.maxSteps=64] Maximum orbit steps to record
     * @param {Number} [data.zi=0]        Initial imaginary `z_0`
     * @param {Number} [data.zr=0]        Initial real `z_0`
     * @returns {{bounded: Boolean, escapeStep: Number|null, period: Number|null, points: Array<{i: Number, r: Number}>}}
     * @static
     */
    static traceOrbit(data={}) {
        let bailoutSq  = ComplexDynamics.bailoutSq,
            ci         = data.ci ?? 0,
            cr         = data.cr ?? 0,
            maxSteps   = data.maxSteps ?? 64,
            zi         = data.zi ?? 0,
            zr         = data.zr ?? 0,
            points     = [{i: zi, r: zr}],
            escapeStep = null,
            period     = null,
            step       = 0,
            nextZr, nextZi, detected;

        while (step < maxSteps) {
            nextZr = zr * zr - zi * zi + cr;
            nextZi = 2 * zr * zi + ci;
            zr     = nextZr;
            zi     = nextZi;
            step++;
            points.push({i: zi, r: zr});

            if (zr * zr + zi * zi > bailoutSq) {
                escapeStep = step;
                break
            }
        }

        if (escapeStep === null) {
            detected = ComplexDynamics.detectAttractingPeriod({ci, cr, points});
            period   = detected ? detected.period : null
        }

        return {
            bounded: escapeStep === null,
            escapeStep,
            period,
            points
        }
    }
}

export default Neo.setupClass(ComplexDynamics);
