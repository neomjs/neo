/**
 * @module Neo.examples.worker.neonOptics.physics
 * @summary Pure 2D spectral ray and graded-index (GRIN) geodesic tracer for the Neon Optics bench.
 *
 * All coordinates live on a canonical `1000 × 620` mm optical breadboard so focal points, dispersion fans,
 * and saved URLs stay invariant across window resizes and multi-window layouts.
 */

export const BENCH_WIDTH  = 1000;
export const BENCH_HEIGHT = 620;

const
    DEG_TO_RAD     = Math.PI / 180,
    EPS            = 1e-4,
    MAX_BOUNCES    = 10,
    MIN_INTENSITY  = 0.03,
    REF_LAMBDA_SQ  = 0.55 * 0.55,
    GRIN_STEP_MM   = 7.5,
    GRIN_MAX_STEPS = 110;

/**
 * Eleven visible-spectrum bands (410–670 nm) with smooth perceptual RGB weights normalized so an
 * equal-power superposition sums cleanly to crisp neutral white `(1, 1, 1)`.
 * @type {Array<{wavelength: Number, lambdaUm: Number, rgb: Number[]}>}
 */
export const SPECTRAL_BANDS = Object.freeze([
    {wavelength: 410, lambdaUm: 0.410, rgb: [0.42, 0.14, 1.00]},
    {wavelength: 435, lambdaUm: 0.435, rgb: [0.22, 0.28, 1.00]},
    {wavelength: 460, lambdaUm: 0.460, rgb: [0.06, 0.52, 1.00]},
    {wavelength: 485, lambdaUm: 0.485, rgb: [0.04, 0.82, 0.96]},
    {wavelength: 510, lambdaUm: 0.510, rgb: [0.10, 0.98, 0.58]},
    {wavelength: 535, lambdaUm: 0.535, rgb: [0.40, 1.00, 0.22]},
    {wavelength: 560, lambdaUm: 0.560, rgb: [0.78, 0.96, 0.08]},
    {wavelength: 585, lambdaUm: 0.585, rgb: [1.00, 0.78, 0.05]},
    {wavelength: 610, lambdaUm: 0.610, rgb: [1.00, 0.48, 0.06]},
    {wavelength: 640, lambdaUm: 0.640, rgb: [1.00, 0.22, 0.08]},
    {wavelength: 670, lambdaUm: 0.670, rgb: [0.92, 0.08, 0.14]}
]);

/**
 * Optical material presets used by prisms and lenses (`n0` at 550 nm, Cauchy dispersion coefficient `B`).
 * @type {Object<String, {label: String, n0: Number, dispersion: Number}>}
 */
export const MATERIALS = Object.freeze({
    crown     : {label: 'Crown Glass', n0: 1.52, dispersion: 0.014},
    flint     : {label: 'Flint Glass', n0: 1.66, dispersion: 0.032},
    sapphire  : {label: 'Sapphire',    n0: 1.77, dispersion: 0.024},
    diamond   : {label: 'Diamond',     n0: 2.42, dispersion: 0.060},
    achromatic: {label: 'Achromatic',  n0: 1.52, dispersion: 0.000}
});

/**
 * @summary Computes Cauchy wavelength-dependent refractive index referenced to 550 nm.
 * Shorter wavelengths (violet) yield a strictly higher refractive index whenever `dispersion > 0`.
 * @param {Number} n0 Base refractive index at 550 nm
 * @param {Number} dispersion Cauchy dispersion strength
 * @param {Number} lambdaUm Wavelength in micrometers
 * @returns {Number}
 */
export function cauchyIndex(n0, dispersion, lambdaUm) {
    let invSq = 1 / (lambdaUm * lambdaUm);
    return Math.max(1.01, n0 + dispersion * (invSq - 1 / REF_LAMBDA_SQ))
}

/**
 * @summary Converts a wavelength in nanometers to its closest perceptual spectral RGB triplet.
 * @param {Number} wavelength
 * @returns {Number[]}
 */
export function wavelengthToRgb(wavelength) {
    let best = SPECTRAL_BANDS[0],
        dist = Math.abs(wavelength - best.wavelength);

    for (let i = 1; i < SPECTRAL_BANDS.length; i++) {
        let d = Math.abs(wavelength - SPECTRAL_BANDS[i].wavelength);
        if (d < dist) {
            dist = d;
            best = SPECTRAL_BANDS[i]
        }
    }

    return best.rgb
}

/**
 * @summary Builds the three vertices (counter-clockwise in bench coordinates) of a triangular prism.
 * @param {Object} el
 * @returns {Array<{x: Number, y: Number}>}
 */
export function getPrismVertices(el) {
    let size  = el.size || 130,
        apex  = ((el.apexAngle || 60) * DEG_TO_RAD) / 2,
        rad   = (el.angle || 0) * DEG_TO_RAD,
        cos   = Math.cos(rad),
        sin   = Math.sin(rad),
        h     = size * 0.56,
        halfB = Math.tan(apex) * size * 0.86,
        local = [
            {x: 0,      y: -h},
            {x: halfB,  y: size * 0.86 - h},
            {x: -halfB, y: size * 0.86 - h}
        ];

    return local.map(p => ({
        x: el.x + p.x * cos - p.y * sin,
        y: el.y + p.x * sin + p.y * cos
    }))
}

/**
 * @summary Builds a sampled polyline and circle-arc geometry for a mirror or beam splitter.
 * @param {Object} el
 * @returns {Object}
 */
export function getMirrorGeometry(el) {
    let len  = el.size || 160,
        half = len / 2,
        curv = el.curvature || 0,
        rad  = (el.angle || 0) * DEG_TO_RAD,
        cos  = Math.cos(rad),
        sin  = Math.sin(rad),
        toW  = (lx, ly) => ({x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos});

    if (Math.abs(curv) < 1e-4) {
        return {
            curved: false,
            points: [toW(0, -half), toW(0, half)]
        }
    }

    // Circular arc passing through local (0, 0) with sagitta controlled by curvature
    let R      = Math.max(half + 6, 1 / Math.abs(curv)),
        sign   = Math.sign(curv), // +1 curves center to +x (concave facing +x)
        maxPhi = Math.asin(Math.min(0.96, half / R)),
        steps  = 24,
        points = [];

    for (let i = 0; i <= steps; i++) {
        let phi = -maxPhi + (2 * maxPhi * i) / steps,
            lx  = sign * (R - R * Math.cos(phi)),
            ly  = R * Math.sin(phi);

        points.push(toW(lx, ly))
    }

    return {
        curved: true,
        points,
        R,
        sign,
        maxPhi
    }
}

/**
 * @summary Builds the closed convex/concave lens boundary polygon from two spherical arcs so intersection
 * and rendering share the exact same glass outline.
 * @param {Object} el
 * @returns {Array<{x: Number, y: Number}>}
 */
export function getLensPolygon(el) {
    let halfH = (el.size || 150) / 2,
        curv  = el.curvature ?? 0.0045,
        thick = Math.max(18, (el.size || 150) * 0.24),
        rad   = (el.angle || 0) * DEG_TO_RAD,
        cos   = Math.cos(rad),
        sin   = Math.sin(rad),
        toW   = (lx, ly) => ({x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos}),
        steps = 16,
        pts   = [],
        // Positive curvature = biconvex lens; negative curvature = biconcave lens
        sagMax = Math.max(-thick * 0.34, Math.min(halfH * 0.55, curv * halfH * halfH * 0.9));

    // Right face (top to bottom)
    for (let i = 0; i <= steps; i++) {
        let t  = -1 + (2 * i) / steps,
            ly = t * halfH,
            lx = (thick * 0.5) + sagMax * (1 - t * t);

        pts.push(toW(lx, ly))
    }

    // Left face (bottom to top)
    for (let i = steps; i >= 0; i--) {
        let t  = -1 + (2 * i) / steps,
            ly = t * halfH,
            lx = -(thick * 0.5) - sagMax * (1 - t * t);

        pts.push(toW(lx, ly))
    }

    return pts
}

/**
 * @summary Evaluates the radial refractive index `n` and its gradient `(dn/dx, dn/dy)` for a GRIN Geodesic Well.
 * @param {Object} well
 * @param {Number} x
 * @param {Number} y
 * @param {Number} lambdaUm
 * @returns {{n: Number, gx: Number, gy: Number, inside: Boolean}}
 */
export function evalGrinField(well, x, y, lambdaUm) {
    let R  = well.size || 135,
        dx = x - well.x,
        dy = y - well.y,
        r2 = dx * dx + dy * dy,
        R2 = R * R;

    if (r2 >= R2 * 1.15) {
        return {n: 1, gx: 0, gy: 0, inside: false}
    }

    let dispShift = (well.dispersion || 0) * (1 / (lambdaUm * lambdaUm) - 1 / REF_LAMBDA_SQ),
        strength  = Math.max(0.05, (well.strength ?? 0.95) + dispShift * 1.4),
        u         = r2 / R2,
        k         = 3.2,
        bump      = Math.exp(-k * u),
        // Smooth C1 taper to 0 at boundary r = R
        edge      = u >= 1 ? 0 : (1 - u) * (1 - u),
        dEdgeDu   = u >= 1 ? 0 : -2 * (1 - u),
        n         = 1 + strength * bump * edge,
        dNdu      = strength * bump * (dEdgeDu - k * edge),
        factor    = (2 / R2) * dNdu;

    return {
        n,
        gx    : factor * dx,
        gy    : factor * dy,
        inside: u < 1
    }
}

/**
 * @summary Intersects a ray `(ox, oy) + t*(dx, dy)` (`t > EPS`) with segment `a -> b`.
 * @param {Number} ox
 * @param {Number} oy
 * @param {Number} dx
 * @param {Number} dy
 * @param {{x: Number, y: Number}} a
 * @param {{x: Number, y: Number}} b
 * @returns {{t: Number, x: Number, y: Number, nx: Number, ny: Number}|null}
 */
function intersectSegment(ox, oy, dx, dy, a, b) {
    let sx    = b.x - a.x,
        sy    = b.y - a.y,
        denom = dx * sy - dy * sx;

    if (Math.abs(denom) < 1e-9) {
        return null
    }

    let qpx = a.x - ox,
        qpy = a.y - oy,
        t   = (qpx * sy - qpy * sx) / denom,
        u   = (qpx * dy - qpy * dx) / denom;

    if (t <= EPS || u < -1e-6 || u > 1 + 1e-6) {
        return null
    }

    let segLen = Math.hypot(sx, sy) || 1,
        nx     = -sy / segLen,
        ny     = sx / segLen;

    return {
        t,
        x: ox + t * dx,
        y: oy + t * dy,
        nx,
        ny
    }
}

/**
 * @summary Computes exact distance from ray origin to the nearest axis-aligned bounds box.
 * @param {Number} ox
 * @param {Number} oy
 * @param {Number} dx
 * @param {Number} dy
 * @param {{minX: Number, minY: Number, maxX: Number, maxY: Number}} bounds
 * @returns {{t: Number, x: Number, y: Number}}
 */
function intersectBenchBounds(ox, oy, dx, dy, bounds) {
    let tMin = Infinity;

    if (dx > 1e-9) {
        tMin = Math.min(tMin, (bounds.maxX - ox) / dx)
    } else if (dx < -1e-9) {
        tMin = Math.min(tMin, (bounds.minX - ox) / dx)
    }

    if (dy > 1e-9) {
        tMin = Math.min(tMin, (bounds.maxY - oy) / dy)
    } else if (dy < -1e-9) {
        tMin = Math.min(tMin, (bounds.minY - oy) / dy)
    }

    if (!Number.isFinite(tMin) || tMin < 0) {
        tMin = 0
    }

    return {
        t: tMin,
        x: ox + tMin * dx,
        y: oy + tMin * dy
    }
}

/**
 * @summary Tests if a point `(x, y)` lies inside a closed polygon via ray-casting.
 * @param {Number} x
 * @param {Number} y
 * @param {Array<{x: Number, y: Number}>} poly
 * @returns {Boolean}
 */
function pointInPolygon(x, y, poly) {
    let inside = false;

    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        let xi        = poly[i].x,
            yi        = poly[i].y,
            xj        = poly[j].x,
            yj        = poly[j].y,
            intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);

        if (intersect) {
            inside = !inside
        }
    }

    return inside
}

/**
 * @summary Intersects a ray with a circle of radius `R` centered at `(cx, cy)`.
 * @param {Number} ox
 * @param {Number} oy
 * @param {Number} dx
 * @param {Number} dy
 * @param {Number} cx
 * @param {Number} cy
 * @param {Number} R
 * @returns {Number|null} Smallest positive `t > EPS`
 */
function intersectCircleEntry(ox, oy, dx, dy, cx, cy, R) {
    let fx   = ox - cx,
        fy   = oy - cy,
        b    = 2 * (fx * dx + fy * dy),
        c    = fx * fx + fy * fy - R * R,
        disc = b * b - 4 * c;

    if (disc < 0) {
        return null
    }

    let sq = Math.sqrt(disc),
        t1 = (-b - sq) / 2,
        t2 = (-b + sq) / 2;

    if (t1 > EPS) {
        return t1
    }
    if (t2 > EPS) {
        return t2
    }
    return null
}

/**
 * @summary Computes Schlick Fresnel reflectance for unpolarized light at an optical interface.
 * @param {Number} cosI
 * @param {Number} n1
 * @param {Number} n2
 * @returns {Number}
 */
function fresnelReflectance(cosI, n1, n2) {
    let r0 = ((n1 - n2) / (n1 + n2)) ** 2,
        m  = Math.max(0, 1 - cosI);

    return r0 + (1 - r0) * (m ** 5)
}

/**
 * @summary Pre-computes world-space polygons and curves for all active optical elements in a scene.
 * @param {Object[]} [elements=[]]
 * @returns {Object[]}
 */
export function compileSceneGeometry(elements=[]) {
    let compiled = [];

    for (let el of elements) {
        if (el.active === false) {
            continue
        }

        if (el.kind === 'prism') {
            compiled.push({el, kind: 'prism', poly: getPrismVertices(el)})
        } else if (el.kind === 'lens') {
            compiled.push({el, kind: 'lens', poly: getLensPolygon(el)})
        } else if (el.kind === 'mirror' || el.kind === 'splitter' || el.kind === 'receiver') {
            compiled.push({el, kind: el.kind, geom: getMirrorGeometry(el)})
        } else if (el.kind === 'well') {
            compiled.push({el, kind: 'well', R: el.size || 135})
        } else if (el.kind === 'emitter') {
            compiled.push({el, kind: 'emitter'})
        }
    }

    return compiled
}

/**
 * @summary Traces all spectral rays across active optical elements and returns flat WebGL2 segment buffers,
 * spectral detector power bins, per-receiver capture metrics, angular exit bins, and physics telemetry.
 * @param {Object[]} [elements=[]]
 * @param {Object} [options={}]
 * @param {Number} [options.maxBounces=10]
 * @param {Number} [options.bandStride=1] Set `2` for ultra-fast preview or `1` for full 11-band spectrum
 * @param {{minX: Number, minY: Number, maxX: Number, maxY: Number}} [options.bounds] World bounds (defaults to `1000 × 620` bench)
 * @returns {{
 *     segments: Float32Array,
 *     segmentCount: Number,
 *     spectrum: Array<{wavelength: Number, rgb: Number[], power: Number, rays: Number}>,
 *     receivers: Object.<String, Object>,
 *     angularBins: Float32Array,
 *     stats: {rayCount: Number, segmentCount: Number, reflections: Number, refractions: Number, tirEvents: Number, geodesicSteps: Number, exitRays: Number},
 *     compiled: Object[]
 * }}
 */
export function traceBench(elements=[], options={}) {
    let maxBounces  = options.maxBounces ?? MAX_BOUNCES,
        bandStride  = options.bandStride ?? 1,
        bounds      = options.bounds || {minX: 0, minY: 0, maxX: BENCH_WIDTH, maxY: BENCH_HEIGHT},
        compiled    = compileSceneGeometry(elements),
        wells       = compiled.filter(c => c.kind === 'well'),
        emitters    = compiled.filter(c => c.kind === 'emitter'),
        surfaces    = compiled.filter(c => c.kind === 'prism' || c.kind === 'lens' || c.kind === 'mirror' || c.kind === 'splitter' || c.kind === 'receiver'),
        receivers   = {},
        segFloats   = [],
        angularBins = new Float32Array(36),
        spectrum    = SPECTRAL_BANDS.map(b => ({wavelength: b.wavelength, rgb: b.rgb, power: 0, rays: 0, deflectionSum: 0, meanDeflection: 0})),
        stats       = {
            rayCount     : 0,
            segmentCount : 0,
            reflections  : 0,
            refractions  : 0,
            tirEvents    : 0,
            geodesicSteps: 0,
            exitRays     : 0
        };

    for (let surf of surfaces) {
        if (surf.kind === 'receiver') {
            receivers[surf.el.id] = {
                bands        : new Array(SPECTRAL_BANDS.length).fill(0),
                capturedBands: 0,
                hitCount     : 0,
                hits         : [],
                totalPower   : 0,
                wavelengths  : []
            }
        }
    }

    let pushSegment = (x1, y1, x2, y2, rgb, intensity) => {
            if (Math.hypot(x2 - x1, y2 - y1) < 0.25) {
                return
            }
            segFloats.push(x1, y1, x2, y2, rgb[0], rgb[1], rgb[2], intensity);
            stats.segmentCount++
        },
        recordExit  = (dx, dy, bandIndex, intensity, initDx, initDy) => {
            let ang = ((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360,
                bin = Math.min(35, Math.floor(ang / 10)),
                dot = Math.max(-1, Math.min(1, dx * initDx + dy * initDy)),
                def = Math.acos(dot) * 180 / Math.PI;

            angularBins[bin] += intensity;
            spectrum[bandIndex].power         += intensity;
            spectrum[bandIndex].deflectionSum += def * intensity;
            spectrum[bandIndex].rays++;
            stats.exitRays++
        },
        queue       = [];

    for (let item of emitters) {
        let el        = item.el,
            rayCount  = Math.max(1, Math.min(25, Math.round(el.rays || 9))),
            spreadDeg = el.spread ?? 0,
            beamWidth = el.size || 56,
            baseRad   = (el.angle || 0) * DEG_TO_RAD,
            fwdX      = Math.cos(baseRad),
            fwdY      = Math.sin(baseRad),
            perpX     = -fwdY,
            perpY     = fwdX,
            isLaser   = el.mode === 'laser',
            bandIds   = [];

        if (isLaser) {
            let target = el.wavelength || 510,
                idx    = 0,
                best   = Infinity;

            for (let i = 0; i < SPECTRAL_BANDS.length; i++) {
                let d = Math.abs(SPECTRAL_BANDS[i].wavelength - target);
                if (d < best) {
                    best = d;
                    idx  = i
                }
            }
            bandIds.push(idx)
        } else {
            for (let i = 0; i < SPECTRAL_BANDS.length; i += bandStride) {
                bandIds.push(i)
            }
        }

        let baseIntensity = (isLaser ? 0.92 : 0.42 / Math.sqrt(bandIds.length / 4)) * (6 / Math.max(4, Math.sqrt(rayCount) * 2.2));

        for (let r = 0; r < rayCount; r++) {
            let u  = rayCount === 1 ? 0 : (r / (rayCount - 1)) - 0.5,
                ox = el.x + fwdX * 14 + (spreadDeg === 0 ? perpX * u * beamWidth : 0),
                oy = el.y + fwdY * 14 + (spreadDeg === 0 ? perpY * u * beamWidth : 0),
                a  = baseRad + u * spreadDeg * DEG_TO_RAD,
                dx = Math.cos(a),
                dy = Math.sin(a);

            for (let bandIndex of bandIds) {
                queue.push({
                    ox, oy, dx, dy,
                    initDx   : dx,
                    initDy   : dy,
                    bandIndex,
                    depth    : 0,
                    intensity: baseIntensity
                });
                stats.rayCount++
            }
        }
    }

    let findNearestSurfaceHit = (ox, oy, dx, dy, maxT) => {
            let best = null;

            for (let surf of surfaces) {
                if (surf.kind === 'prism' || surf.kind === 'lens') {
                    let poly = surf.poly;
                    for (let i = 0; i < poly.length; i++) {
                        let hit = intersectSegment(ox, oy, dx, dy, poly[i], poly[(i + 1) % poly.length]);
                        if (hit && hit.t < maxT && (!best || hit.t < best.t)) {
                            best = {...hit, surf}
                        }
                    }
                } else {
                    let pts = surf.geom.points;
                    for (let i = 0; i < pts.length - 1; i++) {
                        let hit = intersectSegment(ox, oy, dx, dy, pts[i], pts[i + 1]);
                        if (hit && hit.t < maxT && (!best || hit.t < best.t)) {
                            best = {...hit, surf}
                        }
                    }
                }
            }

            return best
        },
        evalCombinedGrin      = (x, y, lambdaUm) => {
            let n      = 1,
                gx     = 0,
                gy     = 0,
                inside = false;

            for (let w of wells) {
                let f = evalGrinField(w.el, x, y, lambdaUm);
                if (f.inside) {
                    inside = true;
                    n  += (f.n - 1);
                    gx += f.gx;
                    gy += f.gy
                }
            }

            return {n, gx, gy, inside}
        },
        resolveRefraction     = (ray, hit, lambdaUm) => {
            let {surf} = hit,
                poly   = surf.poly,
                // Determine whether ray originates inside the glass body
                midX   = ray.ox + ray.dx * Math.min(hit.t * 0.5, 0.5),
                midY   = ray.oy + ray.dy * Math.min(hit.t * 0.5, 0.5),
                inside = pointInPolygon(midX, midY, poly),
                nGlass = cauchyIndex(surf.el.n0 || 1.52, surf.el.dispersion ?? 0.014, lambdaUm),
                n1     = inside ? nGlass : 1.0,
                n2     = inside ? 1.0 : nGlass,
                // Orient normal against incoming ray direction
                nx     = hit.nx,
                ny     = hit.ny;

            if (ray.dx * nx + ray.dy * ny > 0) {
                nx = -nx;
                ny = -ny
            }

            let cosI  = -(ray.dx * nx + ray.dy * ny),
                eta   = n1 / n2,
                sinT2 = eta * eta * Math.max(0, 1 - cosI * cosI),
                rx    = ray.dx + 2 * cosI * nx,
                ry    = ray.dy + 2 * cosI * ny;

            if (sinT2 >= 1.0) {
                // Total internal reflection (TIR)
                stats.tirEvents++;
                stats.reflections++;
                queue.push({
                    ox       : hit.x + rx * 0.08,
                    oy       : hit.y + ry * 0.08,
                    dx       : rx,
                    dy       : ry,
                    initDx   : ray.initDx,
                    initDy   : ray.initDy,
                    bandIndex: ray.bandIndex,
                    depth    : ray.depth + 1,
                    intensity: ray.intensity * 0.94
                });
                return
            }

            let cosT = Math.sqrt(1 - sinT2),
                tx   = eta * ray.dx + (eta * cosI - cosT) * nx,
                ty   = eta * ray.dy + (eta * cosI - cosT) * ny,
                tLen = Math.hypot(tx, ty) || 1,
                R    = fresnelReflectance(cosI, n1, n2);

            stats.refractions++;
            queue.push({
                ox       : hit.x + (tx / tLen) * 0.08,
                oy       : hit.y + (ty / tLen) * 0.08,
                dx       : tx / tLen,
                dy       : ty / tLen,
                initDx   : ray.initDx,
                initDy   : ray.initDy,
                bandIndex: ray.bandIndex,
                depth    : ray.depth + 1,
                intensity: ray.intensity * (1 - R)
            });

            // Emit subtle partial Fresnel reflection when bright enough (creates gem highlights!)
            if (ray.intensity * R >= MIN_INTENSITY * 1.4 && ray.depth < maxBounces - 2) {
                stats.reflections++;
                queue.push({
                    ox       : hit.x + rx * 0.08,
                    oy       : hit.y + ry * 0.08,
                    dx       : rx,
                    dy       : ry,
                    initDx   : ray.initDx,
                    initDy   : ray.initDy,
                    bandIndex: ray.bandIndex,
                    depth    : ray.depth + 1,
                    intensity: ray.intensity * Math.max(R, 0.14)
                })
            }
        },
        traceGrinGeodesic     = (ray, lambdaUm, rgb) => {
            let x      = ray.ox,
                y      = ray.oy,
                dx     = ray.dx,
                dy     = ray.dy,
                field0 = evalCombinedGrin(x, y, lambdaUm),
                // Momentum p = n * d
                px     = field0.n * dx,
                py     = field0.n * dy;

            for (let step = 0; step < GRIN_MAX_STEPS; step++) {
                let f1   = evalCombinedGrin(x, y, lambdaUm),
                    inv1 = 1 / f1.n,
                    k1x  = px * inv1,
                    k1y  = py * inv1,
                    k1px = f1.gx,
                    k1py = f1.gy,

                    x2    = x + 0.5 * GRIN_STEP_MM * k1x,
                    y2    = y + 0.5 * GRIN_STEP_MM * k1y,
                    px2   = px + 0.5 * GRIN_STEP_MM * k1px,
                    py2   = py + 0.5 * GRIN_STEP_MM * k1py,
                    f2    = evalCombinedGrin(x2, y2, lambdaUm),
                    inv2  = 1 / f2.n,
                    k2x   = px2 * inv2,
                    k2y   = py2 * inv2,
                    k2px  = f2.gx,
                    k2py  = f2.gy,

                    x3    = x + 0.5 * GRIN_STEP_MM * k2x,
                    y3    = y + 0.5 * GRIN_STEP_MM * k2y,
                    px3   = px + 0.5 * GRIN_STEP_MM * k2px,
                    py3   = py + 0.5 * GRIN_STEP_MM * k2py,
                    f3    = evalCombinedGrin(x3, y3, lambdaUm),
                    inv3  = 1 / f3.n,
                    k3x   = px3 * inv3,
                    k3y   = py3 * inv3,
                    k3px  = f3.gx,
                    k3py  = f3.gy,

                    x4    = x + GRIN_STEP_MM * k3x,
                    y4    = y + GRIN_STEP_MM * k3y,
                    px4   = px + GRIN_STEP_MM * k3px,
                    py4   = py + GRIN_STEP_MM * k3py,
                    f4    = evalCombinedGrin(x4, y4, lambdaUm),
                    inv4  = 1 / f4.n,
                    k4x   = px4 * inv4,
                    k4y   = py4 * inv4,
                    k4px  = f4.gx,
                    k4py  = f4.gy,

                    nxPos = x + (GRIN_STEP_MM / 6) * (k1x + 2 * k2x + 2 * k3x + k4x),
                    nyPos = y + (GRIN_STEP_MM / 6) * (k1y + 2 * k2y + 2 * k3y + k4y),
                    npx   = px + (GRIN_STEP_MM / 6) * (k1px + 2 * k2px + 2 * k3px + k4px),
                    npy   = py + (GRIN_STEP_MM / 6) * (k1py + 2 * k2py + 2 * k3py + k4py),
                    segDx = nxPos - x,
                    segDy = nyPos - y,
                    segL  = Math.hypot(segDx, segDy) || 1,
                    udx   = segDx / segL,
                    udy   = segDy / segL;

                stats.geodesicSteps++;

                // Check if this micro-step hits a solid optical surface
                let hit = findNearestSurfaceHit(x, y, udx, udy, segL + 0.05);
                if (hit) {
                    pushSegment(x, y, hit.x, hit.y, rgb, ray.intensity);
                    return {hit, ray: {...ray, ox: x, oy: y, dx: udx, dy: udy}}
                }

                // Check bench bounds
                if (nxPos <= bounds.minX || nxPos >= bounds.maxX || nyPos <= bounds.minY || nyPos >= bounds.maxY) {
                    let wall = intersectBenchBounds(x, y, udx, udy, bounds);
                    pushSegment(x, y, wall.x, wall.y, rgb, ray.intensity);
                    recordExit(udx, udy, ray.bandIndex, ray.intensity, ray.initDx, ray.initDy);
                    return {exited: true}
                }

                pushSegment(x, y, nxPos, nyPos, rgb, ray.intensity);
                x  = nxPos;
                y  = nyPos;
                px = npx;
                py = npy;

                // Renormalize momentum magnitude to exact local n(x, y) to prevent RK4 energy drift
                let fNext = evalCombinedGrin(x, y, lambdaUm),
                    pLen  = Math.hypot(px, py) || 1;
                px = (px / pLen) * fNext.n;
                py = (py / pLen) * fNext.n;
                dx = px / fNext.n;
                dy = py / fNext.n;

                if (!fNext.inside) {
                    // Exited the GRIN well — continue straight-line ray tracing cleanly
                    queue.push({
                        ox       : x + dx * 0.2,
                        oy       : y + dy * 0.2,
                        dx,
                        dy,
                        initDx   : ray.initDx,
                        initDy   : ray.initDy,
                        bandIndex: ray.bandIndex,
                        depth    : ray.depth,
                        intensity: ray.intensity
                    });
                    return {continued: true}
                }
            }

            // Max geodesic steps reached (e.g. trapped orbit)
            return {exited: true}
        },
        handleSurfaceHit      = (ray, hit, lambdaUm) => {
            let {surf} = hit;

            if (surf.kind === 'receiver') {
                let rec = receivers[surf.el.id],
                    pts = surf.geom.points,
                    p0  = pts[0],
                    p1  = pts[pts.length - 1],
                    vx  = p1.x - p0.x,
                    vy  = p1.y - p0.y,
                    l2  = vx * vx + vy * vy || 1,
                    u   = Math.max(0, Math.min(1, ((hit.x - p0.x) * vx + (hit.y - p0.y) * vy) / l2));

                if (rec) {
                    rec.bands[ray.bandIndex] += ray.intensity;
                    rec.totalPower           += ray.intensity;
                    rec.hitCount++;
                    rec.hits.push({bandIndex: ray.bandIndex, intensity: ray.intensity, u, x: hit.x, y: hit.y})
                }

                recordExit(ray.dx, ray.dy, ray.bandIndex, ray.intensity, ray.initDx, ray.initDy);
                return
            }

            if (ray.depth >= maxBounces) {
                return
            }

            if (surf.kind === 'mirror') {
                let nx = hit.nx,
                    ny = hit.ny;
                if (ray.dx * nx + ray.dy * ny > 0) {
                    nx = -nx;
                    ny = -ny
                }
                let dot = ray.dx * nx + ray.dy * ny,
                    rx  = ray.dx - 2 * dot * nx,
                    ry  = ray.dy - 2 * dot * ny;

                stats.reflections++;
                queue.push({
                    ox       : hit.x + rx * 0.12,
                    oy       : hit.y + ry * 0.12,
                    dx       : rx,
                    dy       : ry,
                    initDx   : ray.initDx,
                    initDy   : ray.initDy,
                    bandIndex: ray.bandIndex,
                    depth    : ray.depth + 1,
                    intensity: ray.intensity * 0.94
                })
            } else if (surf.kind === 'splitter') {
                let nx = hit.nx,
                    ny = hit.ny;
                if (ray.dx * nx + ray.dy * ny > 0) {
                    nx = -nx;
                    ny = -ny
                }
                let dot  = ray.dx * nx + ray.dy * ny,
                    rx   = ray.dx - 2 * dot * nx,
                    ry   = ray.dy - 2 * dot * ny,
                    refl = Math.max(0.1, Math.min(0.9, surf.el.strength ?? 0.5));

                stats.reflections++;
                stats.refractions++;
                queue.push({
                    ox       : hit.x + rx * 0.12,
                    oy       : hit.y + ry * 0.12,
                    dx       : rx,
                    dy       : ry,
                    initDx   : ray.initDx,
                    initDy   : ray.initDy,
                    bandIndex: ray.bandIndex,
                    depth    : ray.depth + 1,
                    intensity: ray.intensity * refl
                });
                queue.push({
                    ox       : hit.x + ray.dx * 0.12,
                    oy       : hit.y + ray.dy * 0.12,
                    dx       : ray.dx,
                    dy       : ray.dy,
                    initDx   : ray.initDx,
                    initDy   : ray.initDy,
                    bandIndex: ray.bandIndex,
                    depth    : ray.depth + 1,
                    intensity: ray.intensity * (1 - refl)
                })
            } else {
                resolveRefraction(ray, hit, lambdaUm)
            }
        },
        maxQueue              = 5500,
        cursor                = 0;

    while (cursor < queue.length && cursor < maxQueue) {
        let ray      = queue[cursor++],
            band     = SPECTRAL_BANDS[ray.bandIndex],
            lambdaUm = band.lambdaUm,
            rgb      = band.rgb;

        if (ray.intensity < MIN_INTENSITY || ray.depth > maxBounces) {
            continue
        }

        // If currently inside a GRIN well, step along its curved geodesic directly
        if (wells.length > 0 && evalCombinedGrin(ray.ox, ray.oy, lambdaUm).inside) {
            let res = traceGrinGeodesic(ray, lambdaUm, rgb);
            if (res.hit) {
                handleSurfaceHit(res.ray, res.hit, lambdaUm)
            }
            continue
        }

        let wall    = intersectBenchBounds(ray.ox, ray.oy, ray.dx, ray.dy, bounds),
            surfHit = findNearestSurfaceHit(ray.ox, ray.oy, ray.dx, ray.dy, wall.t),
            wellT   = Infinity;

        for (let w of wells) {
            let t = intersectCircleEntry(ray.ox, ray.oy, ray.dx, ray.dy, w.el.x, w.el.y, w.R - 0.5);
            if (t !== null && t < wellT) {
                wellT = t
            }
        }

        let nearestSurfT = surfHit ? surfHit.t : Infinity;

        if (wellT < nearestSurfT && wellT < wall.t) {
            let ex = ray.ox + ray.dx * (wellT + 0.6),
                ey = ray.oy + ray.dy * (wellT + 0.6),
                res;

            pushSegment(ray.ox, ray.oy, ex, ey, rgb, ray.intensity);
            res = traceGrinGeodesic({...ray, ox: ex, oy: ey}, lambdaUm, rgb);
            if (res.hit) {
                handleSurfaceHit(res.ray, res.hit, lambdaUm)
            }
        } else if (surfHit) {
            pushSegment(ray.ox, ray.oy, surfHit.x, surfHit.y, rgb, ray.intensity);
            handleSurfaceHit(ray, surfHit, lambdaUm)
        } else {
            pushSegment(ray.ox, ray.oy, wall.x, wall.y, rgb, ray.intensity);
            recordExit(ray.dx, ray.dy, ray.bandIndex, ray.intensity, ray.initDx, ray.initDy)
        }
    }

    for (let bin of spectrum) {
        bin.meanDeflection = bin.power > 0 ? Math.round((bin.deflectionSum / bin.power) * 10) / 10 : 0
    }

    for (let rec of Object.values(receivers)) {
        let wavelengths = [];
        for (let i = 0; i < rec.bands.length; i++) {
            if (rec.bands[i] > 0.01) {
                wavelengths.push(SPECTRAL_BANDS[i].wavelength)
            }
        }
        rec.capturedBands = wavelengths.length;
        rec.wavelengths   = wavelengths
    }

    return {
        segments    : new Float32Array(segFloats),
        segmentCount: stats.segmentCount,
        spectrum,
        receivers,
        angularBins,
        stats,
        compiled
    }
}

/**
 * @summary Clips segment `(x1, y1) -> (x2, y2)` against an axis-aligned window rectangle using Liang-Barsky.
 * @param {Number} x1
 * @param {Number} y1
 * @param {Number} x2
 * @param {Number} y2
 * @param {{x: Number, y: Number, width: Number, height: Number}} rect
 * @returns {{t0: Number, t1: Number, ix1: Number, iy1: Number, ix2: Number, iy2: Number}|null}
 */
export function clipSegmentToRect(x1, y1, x2, y2, rect) {
    let dx   = x2 - x1,
        dy   = y2 - y1,
        minX = rect.x,
        maxX = rect.x + rect.width,
        minY = rect.y,
        maxY = rect.y + rect.height,
        p    = [-dx, dx, -dy, dy],
        q    = [x1 - minX, maxX - x1, y1 - minY, maxY - y1],
        t0   = 0,
        t1   = 1;

    for (let i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-9) {
            if (q[i] < 0) {
                return null
            }
        } else {
            let t = q[i] / p[i];
            if (p[i] < 0) {
                if (t > t1) {
                    return null
                }
                if (t > t0) {
                    t0 = t
                }
            } else {
                if (t < t0) {
                    return null
                }
                if (t < t1) {
                    t1 = t
                }
            }
        }
    }

    return {
        t0,
        t1,
        ix1: x1 + t0 * dx,
        iy1: y1 + t0 * dy,
        ix2: x1 + t1 * dx,
        iy2: y1 + t1 * dy
    }
}

/**
 * @summary Computes exact beam entry, back-reflection, and receiver capture telemetry for one desktop window slice.
 * @param {Object} traced Output of `traceBench`
 * @param {{x: Number, y: Number, width: Number, height: Number}} viewRect Window canvas rectangle in desktop CSS pixels
 * @param {String|null} [receiverId=null] Optional receiver element id hosted inside this window
 * @returns {{beamsInWindow: Number, entryPoints: Array<{edge: String, x: Number, y: Number}>, leftwardBeams: Number, receiver: Object|null}}
 */
export function measureWindowCapture(traced, viewRect, receiverId=null) {
    let {segmentCount, segments} = traced,
        entryPoints              = [],
        eps                      = 0.75,
        beamsInWindow            = 0,
        leftwardBeams            = 0;

    for (let i = 0; i < segmentCount; i++) {
        let off  = i * 8,
            x1   = segments[off],
            y1   = segments[off + 1],
            x2   = segments[off + 2],
            y2   = segments[off + 3],
            clip = clipSegmentToRect(x1, y1, x2, y2, viewRect);

        if (!clip) {
            continue
        }

        beamsInWindow++;
        if (x2 < x1 - 0.5) {
            leftwardBeams++
        }

        if (clip.t0 > 1e-4) {
            let edge = 'interior';
            if (Math.abs(clip.ix1 - viewRect.x) <= eps) {
                edge = 'left'
            } else if (Math.abs(clip.ix1 - (viewRect.x + viewRect.width)) <= eps) {
                edge = 'right'
            } else if (Math.abs(clip.iy1 - viewRect.y) <= eps) {
                edge = 'top'
            } else if (Math.abs(clip.iy1 - (viewRect.y + viewRect.height)) <= eps) {
                edge = 'bottom'
            }
            entryPoints.push({
                edge,
                x: Math.round(clip.ix1 * 10) / 10,
                y: Math.round(clip.iy1 * 10) / 10
            })
        }
    }

    let rawRec = receiverId ? traced.receivers?.[receiverId] : null;

    return {
        beamsInWindow,
        entryPoints,
        leftwardBeams,
        receiver: rawRec ? {
            bands        : rawRec.bands.map(v => Math.round(v * 1000) / 1000),
            capturedBands: rawRec.capturedBands,
            hitCount     : rawRec.hitCount,
            totalPower   : Math.round(rawRec.totalPower * 1000) / 1000,
            wavelengths  : rawRec.wavelengths
        } : null
    }
}

/**
 * @summary Computes the world-space position of an optical element's rotation handle.
 * @param {Object} el
 * @returns {{x: Number, y: Number}}
 */
export function getRotateHandle(el) {
    let rad  = (el.angle || 0) * DEG_TO_RAD,
        dist = el.kind === 'emitter' ? 44 : Math.max(46, (el.size || 130) * 0.58 + 20);

    return {
        x: el.x + Math.cos(rad) * dist,
        y: el.y + Math.sin(rad) * dist
    }
}

/**
 * @summary Hit-tests a bench-millimeter coordinate `(x, y)` against element rotation handles and bodies.
 * @param {Object[]} [elements=[]]
 * @param {Number} x
 * @param {Number} y
 * @param {String|null} [selectedId=null]
 * @returns {{id: String, part: 'body'|'rotate'}|null}
 */
export function hitTestElement(elements=[], x, y, selectedId=null) {
    // Check selected element's rotation handle first
    if (selectedId) {
        let sel = elements.find(e => e.id === selectedId);
        if (sel && sel.kind !== 'well') {
            let h = getRotateHandle(sel);
            if (Math.hypot(x - h.x, y - h.y) <= 18) {
                return {id: sel.id, part: 'rotate'}
            }
        }
    }

    // Check element bodies in reverse paint order
    for (let i = elements.length - 1; i >= 0; i--) {
        let el = elements[i];

        if (el.kind === 'prism') {
            if (pointInPolygon(x, y, getPrismVertices(el))) {
                return {id: el.id, part: 'body'}
            }
        } else if (el.kind === 'lens') {
            if (pointInPolygon(x, y, getLensPolygon(el))) {
                return {id: el.id, part: 'body'}
            }
        } else if (el.kind === 'well') {
            if (Math.hypot(x - el.x, y - el.y) <= (el.size || 135) * 0.85) {
                return {id: el.id, part: 'body'}
            }
        } else if (el.kind === 'emitter') {
            if (Math.hypot(x - el.x, y - el.y) <= 28) {
                return {id: el.id, part: 'body'}
            }
        } else if (el.kind === 'mirror' || el.kind === 'splitter' || el.kind === 'receiver') {
            let pts = getMirrorGeometry(el).points;
            for (let j = 0; j < pts.length - 1; j++) {
                let ax = pts[j].x,
                    ay = pts[j].y,
                    bx = pts[j + 1].x,
                    by = pts[j + 1].y,
                    vx = bx - ax,
                    vy = by - ay,
                    l2 = vx * vx + vy * vy || 1,
                    t  = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / l2)),
                    px = ax + t * vx,
                    py = ay + t * vy;

                if (Math.hypot(x - px, y - py) <= 16) {
                    return {id: el.id, part: 'body'}
                }
            }
        }
    }

    return null
}
