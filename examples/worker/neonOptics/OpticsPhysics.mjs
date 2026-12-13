import Base from '../../../src/core/Base.mjs';

const
    DEG_TO_RAD     = Math.PI / 180,
    EPS            = 1e-4,
    GRIN_MAX_STEPS = 110,
    GRIN_STEP_MM   = 7.5,
    MAX_BOUNCES    = 10,
    MIN_INTENSITY  = 0.03,
    REF_LAMBDA_SQ  = 0.55 * 0.55;

/**
 * @summary Pure 2D spectral ray and graded-index (GRIN) geodesic tracer for the Neon Optics bench.
 *
 * All coordinates live on a canonical `1000 × 620` mm optical breadboard so focal points, dispersion fans,
 * and saved URLs stay invariant across window resizes and multi-window layouts.
 *
 * @class Neo.examples.worker.neonOptics.OpticsPhysics
 * @extends Neo.core.Base
 */
class OpticsPhysics extends Base {
    /**
     * Canonical optical bench height in millimeters.
     * @member {Number} BENCH_HEIGHT=620
     * @static
     */
    static BENCH_HEIGHT = 620
    /**
     * Canonical optical bench width in millimeters.
     * @member {Number} BENCH_WIDTH=1000
     * @static
     */
    static BENCH_WIDTH = 1000
    /**
     * Optical material presets used by prisms and lenses (`n0` at 550 nm, Cauchy dispersion coefficient `B`).
     * @member {Object<String, {label: String, n0: Number, dispersion: Number}>} MATERIALS
     * @static
     */
    static MATERIALS = Object.freeze({
        crown     : {label: 'Crown Glass', n0: 1.52, dispersion: 0.014},
        flint     : {label: 'Flint Glass', n0: 1.66, dispersion: 0.032},
        sapphire  : {label: 'Sapphire',    n0: 1.77, dispersion: 0.024},
        diamond   : {label: 'Diamond',     n0: 2.42, dispersion: 0.060},
        achromatic: {label: 'Achromatic',  n0: 1.52, dispersion: 0.000}
    })
    /**
     * Eleven visible-spectrum bands (410–670 nm) with smooth perceptual RGB weights normalized so an
     * equal-power superposition sums cleanly to crisp neutral white `(1, 1, 1)`.
     * @member {Array<{wavelength: Number, lambdaUm: Number, rgb: Number[]}>} SPECTRAL_BANDS
     * @static
     */
    static SPECTRAL_BANDS = Object.freeze([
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
    ])

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.OpticsPhysics'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.OpticsPhysics'
    }

    /**
     * @summary Computes Cauchy wavelength-dependent refractive index referenced to 550 nm.
     * Shorter wavelengths (violet) yield a strictly higher refractive index whenever `dispersion > 0`.
     * @param {Object} data            Cauchy inputs
     * @param {Number} data.dispersion Cauchy dispersion strength
     * @param {Number} data.lambdaUm   Wavelength in micrometers
     * @param {Number} data.n0         Base refractive index at 550 nm
     * @returns {Number}
     */
    static cauchyIndex({dispersion, lambdaUm, n0}) {
        let invSq = 1 / (lambdaUm * lambdaUm);
        return Math.max(1.01, n0 + dispersion * (invSq - 1 / REF_LAMBDA_SQ))
    }

    /**
     * @summary Clips segment `(x1, y1) -> (x2, y2)` against an axis-aligned window rectangle using Liang-Barsky.
     * @param {Object}                                               data      Segment and rectangle inputs
     * @param {{x: Number, y: Number, width: Number, height: Number}} data.rect Window rectangle
     * @param {Number}                                               data.x1   Segment start X
     * @param {Number}                                               data.x2   Segment end X
     * @param {Number}                                               data.y1   Segment start Y
     * @param {Number}                                               data.y2   Segment end Y
     * @returns {{t0: Number, t1: Number, ix1: Number, iy1: Number, ix2: Number, iy2: Number}|null}
     */
    static clipSegmentToRect({rect, x1, x2, y1, y2}) {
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
     * @summary Pre-computes world-space polygons and curves for all active optical elements in a scene.
     * @param {Object[]} [elements=[]] Optical element descriptors
     * @returns {Object[]}
     */
    static compileSceneGeometry(elements=[]) {
        let me       = this,
            compiled = [];

        for (let el of elements) {
            if (el.active === false) {
                continue
            }

            if (el.kind === 'prism') {
                compiled.push({el, kind: 'prism', poly: me.getPrismVertices(el)})
            } else if (el.kind === 'lens') {
                compiled.push({el, kind: 'lens', poly: me.getLensPolygon(el)})
            } else if (el.kind === 'mirror' || el.kind === 'splitter' || el.kind === 'receiver') {
                compiled.push({el, kind: el.kind, geom: me.getMirrorGeometry(el)})
            } else if (el.kind === 'well') {
                compiled.push({el, kind: 'well', R: el.size || 135})
            } else if (el.kind === 'emitter') {
                compiled.push({el, kind: 'emitter'})
            }
        }

        return compiled
    }

    /**
     * @summary Evaluates the superposed GRIN refractive index and gradient across all active wells.
     * @param {Object}   data          Evaluation inputs
     * @param {Number}   data.lambdaUm Wavelength in micrometers
     * @param {Object[]} data.wells    Compiled GRIN well records
     * @param {Number}   data.x        World X coordinate
     * @param {Number}   data.y        World Y coordinate
     * @returns {{n: Number, gx: Number, gy: Number, inside: Boolean}}
     * @protected
     */
    static evalCombinedGrin({lambdaUm, wells, x, y}) {
        let n      = 1,
            gx     = 0,
            gy     = 0,
            inside = false;

        for (let w of wells) {
            let f = this.evalGrinField({lambdaUm, well: w.el, x, y});

            if (f.inside) {
                inside = true;
                n  += (f.n - 1);
                gx += f.gx;
                gy += f.gy
            }
        }

        return {n, gx, gy, inside}
    }

    /**
     * @summary Evaluates the radial refractive index `n` and its gradient `(dn/dx, dn/dy)` for a GRIN Geodesic Well.
     * @param {Object} data          Field evaluation inputs
     * @param {Number} data.lambdaUm Wavelength in micrometers
     * @param {Object} data.well     Geodesic well element descriptor
     * @param {Number} data.x        World X coordinate
     * @param {Number} data.y        World Y coordinate
     * @returns {{n: Number, gx: Number, gy: Number, inside: Boolean}}
     */
    static evalGrinField({lambdaUm, well, x, y}) {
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
     * @summary Finds the closest optical surface intersection along a ray within `maxT`.
     * @param {Object}   data          Ray and surface inputs
     * @param {Number}   data.dx       Ray direction X
     * @param {Number}   data.dy       Ray direction Y
     * @param {Number}   data.maxT     Maximum ray distance
     * @param {Number}   data.ox       Ray origin X
     * @param {Number}   data.oy       Ray origin Y
     * @param {Object[]} data.surfaces Compiled optical surfaces
     * @returns {Object|null}
     * @protected
     */
    static findNearestSurfaceHit({dx, dy, maxT, ox, oy, surfaces}) {
        let me   = this,
            best = null;

        for (let surf of surfaces) {
            if (surf.kind === 'prism' || surf.kind === 'lens') {
                let poly = surf.poly;

                for (let i = 0; i < poly.length; i++) {
                    let hit = me.intersectSegment({a: poly[i], b: poly[(i + 1) % poly.length], dx, dy, ox, oy});

                    if (hit && hit.t < maxT && (!best || hit.t < best.t)) {
                        best = {...hit, surf}
                    }
                }
            } else {
                let pts = surf.geom.points;

                for (let i = 0; i < pts.length - 1; i++) {
                    let hit = me.intersectSegment({a: pts[i], b: pts[i + 1], dx, dy, ox, oy});

                    if (hit && hit.t < maxT && (!best || hit.t < best.t)) {
                        best = {...hit, surf}
                    }
                }
            }
        }

        return best
    }

    /**
     * @summary Computes Schlick Fresnel reflectance for unpolarized light at an optical interface.
     * @param {Object} data      Interface inputs
     * @param {Number} data.cosI Cosine of angle of incidence
     * @param {Number} data.n1   Incident refractive index
     * @param {Number} data.n2   Transmitted refractive index
     * @returns {Number}
     * @protected
     */
    static fresnelReflectance({cosI, n1, n2}) {
        let r0 = ((n1 - n2) / (n1 + n2)) ** 2,
            m  = Math.max(0, 1 - cosI);

        return r0 + (1 - r0) * (m ** 5)
    }

    /**
     * @summary Builds the closed convex/concave lens boundary polygon from two spherical arcs so intersection
     * and rendering share the exact same glass outline.
     * @param {Object} el Lens element descriptor
     * @returns {Array<{x: Number, y: Number}>}
     */
    static getLensPolygon(el) {
        let halfH  = (el.size || 150) / 2,
            curv   = el.curvature ?? 0.0045,
            thick  = Math.max(18, (el.size || 150) * 0.24),
            rad    = (el.angle || 0) * DEG_TO_RAD,
            cos    = Math.cos(rad),
            sin    = Math.sin(rad),
            steps  = 16,
            pts    = [],
            sagMax = Math.max(-thick * 0.34, Math.min(halfH * 0.55, curv * halfH * halfH * 0.9));

        for (let i = 0; i <= steps; i++) {
            let t  = -1 + (2 * i) / steps,
                ly = t * halfH,
                lx = (thick * 0.5) + sagMax * (1 - t * t);

            pts.push({x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos})
        }

        for (let i = steps; i >= 0; i--) {
            let t  = -1 + (2 * i) / steps,
                ly = t * halfH,
                lx = -(thick * 0.5) - sagMax * (1 - t * t);

            pts.push({x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos})
        }

        return pts
    }

    /**
     * @summary Builds a sampled polyline and circle-arc geometry for a mirror or beam splitter.
     * @param {Object} el Mirror, splitter, or receiver element descriptor
     * @returns {Object}
     */
    static getMirrorGeometry(el) {
        let len  = el.size || 160,
            half = len / 2,
            curv = el.curvature || 0,
            rad  = (el.angle || 0) * DEG_TO_RAD,
            cos  = Math.cos(rad),
            sin  = Math.sin(rad);

        if (Math.abs(curv) < 1e-4) {
            return {
                curved: false,
                points: [
                    {x: el.x + half * sin, y: el.y - half * cos},
                    {x: el.x - half * sin, y: el.y + half * cos}
                ]
            }
        }

        let R      = Math.max(half + 6, 1 / Math.abs(curv)),
            sign   = Math.sign(curv),
            maxPhi = Math.asin(Math.min(0.96, half / R)),
            steps  = 24,
            points = [];

        for (let i = 0; i <= steps; i++) {
            let phi = -maxPhi + (2 * maxPhi * i) / steps,
                lx  = sign * (R - R * Math.cos(phi)),
                ly  = R * Math.sin(phi);

            points.push({x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos})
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
     * @summary Builds the three vertices (counter-clockwise in bench coordinates) of a triangular prism.
     * @param {Object} el Prism element descriptor
     * @returns {Array<{x: Number, y: Number}>}
     */
    static getPrismVertices(el) {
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
     * @summary Computes the world-space position of an optical element's rotation handle.
     * @param {Object} el Optical element descriptor
     * @returns {{x: Number, y: Number}}
     */
    static getRotateHandle(el) {
        let rad  = (el.angle || 0) * DEG_TO_RAD,
            dist = el.kind === 'emitter' ? 44 : Math.max(46, (el.size || 130) * 0.58 + 20);

        return {
            x: el.x + Math.cos(rad) * dist,
            y: el.y + Math.sin(rad) * dist
        }
    }

    /**
     * @summary Dispatches a ray-surface hit to receiver absorption, mirror reflection, splitter branching, or glass refraction.
     * @param {Object} data          Hit handling inputs
     * @param {Object} data.ctx      Active trace context
     * @param {Object} data.hit      Surface intersection record
     * @param {Number} data.lambdaUm Wavelength in micrometers
     * @param {Object} data.ray      Incident ray state
     * @protected
     */
    static handleSurfaceHit({ctx, hit, lambdaUm, ray}) {
        let {maxBounces, queue, receivers, stats} = ctx,
            {surf}                                = hit;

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

            this.recordExit({
                bandIndex: ray.bandIndex,
                ctx,
                dx       : ray.dx,
                dy       : ray.dy,
                initDx   : ray.initDx,
                initDy   : ray.initDy,
                intensity: ray.intensity
            });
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
            this.resolveRefraction({ctx, hit, lambdaUm, ray})
        }
    }

    /**
     * @summary Hit-tests a bench-millimeter coordinate `(x, y)` against element rotation handles and bodies.
     * @param {Object}      data               Hit-test inputs
     * @param {Object[]}    [data.elements=[]] Optical element descriptors
     * @param {String|null} [data.selectedId=null] Currently selected element id
     * @param {Number}      data.x             Bench X coordinate
     * @param {Number}      data.y             Bench Y coordinate
     * @returns {{id: String, part: 'body'|'rotate'}|null}
     */
    static hitTestElement({elements=[], selectedId=null, x, y}) {
        let me = this;

        if (selectedId) {
            let sel = elements.find(e => e.id === selectedId);

            if (sel && sel.kind !== 'well') {
                let h = me.getRotateHandle(sel);

                if (Math.hypot(x - h.x, y - h.y) <= 18) {
                    return {id: sel.id, part: 'rotate'}
                }
            }
        }

        for (let i = elements.length - 1; i >= 0; i--) {
            let el = elements[i];

            if (el.kind === 'prism') {
                if (me.pointInPolygon({poly: me.getPrismVertices(el), x, y})) {
                    return {id: el.id, part: 'body'}
                }
            } else if (el.kind === 'lens') {
                if (me.pointInPolygon({poly: me.getLensPolygon(el), x, y})) {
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
                let pts = me.getMirrorGeometry(el).points;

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

    /**
     * @summary Computes exact distance from ray origin to the nearest axis-aligned bounds box.
     * @param {Object}                                                 data        Ray and bounds inputs
     * @param {{minX: Number, minY: Number, maxX: Number, maxY: Number}} data.bounds World bounds box
     * @param {Number}                                                 data.dx     Ray direction X
     * @param {Number}                                                 data.dy     Ray direction Y
     * @param {Number}                                                 data.ox     Ray origin X
     * @param {Number}                                                 data.oy     Ray origin Y
     * @returns {{t: Number, x: Number, y: Number}}
     * @protected
     */
    static intersectBenchBounds({bounds, dx, dy, ox, oy}) {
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
     * @summary Intersects a ray with a circle of `radius` centered at `(cx, cy)`.
     * @param {Object} data        Ray and circle inputs
     * @param {Number} data.cx     Circle center X
     * @param {Number} data.cy     Circle center Y
     * @param {Number} data.dx     Ray direction X
     * @param {Number} data.dy     Ray direction Y
     * @param {Number} data.ox     Ray origin X
     * @param {Number} data.oy     Ray origin Y
     * @param {Number} data.radius Circle radius
     * @returns {Number|null} Smallest positive `t > EPS`
     * @protected
     */
    static intersectCircleEntry({cx, cy, dx, dy, ox, oy, radius}) {
        let fx   = ox - cx,
            fy   = oy - cy,
            b    = 2 * (fx * dx + fy * dy),
            c    = fx * fx + fy * fy - radius * radius,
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
     * @summary Intersects a ray `(ox, oy) + t*(dx, dy)` (`t > EPS`) with segment `a -> b`.
     * @param {Object}                  data    Ray and segment inputs
     * @param {{x: Number, y: Number}}  data.a  Segment start point
     * @param {{x: Number, y: Number}}  data.b  Segment end point
     * @param {Number}                  data.dx Ray direction X
     * @param {Number}                  data.dy Ray direction Y
     * @param {Number}                  data.ox Ray origin X
     * @param {Number}                  data.oy Ray origin Y
     * @returns {{t: Number, x: Number, y: Number, nx: Number, ny: Number}|null}
     * @protected
     */
    static intersectSegment({a, b, dx, dy, ox, oy}) {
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
     * @summary Computes exact beam entry, back-reflection, and receiver capture telemetry for one desktop window slice.
     * @param {Object}                                               data              Capture measurement inputs
     * @param {String|null}                                          [data.receiverId=null] Optional receiver element id hosted inside this window
     * @param {Object}                                               data.traced       Output of `traceBench`
     * @param {{x: Number, y: Number, width: Number, height: Number}} data.viewRect    Window canvas rectangle in desktop CSS pixels
     * @returns {{beamsInWindow: Number, entryPoints: Array<{edge: String, x: Number, y: Number}>, leftwardBeams: Number, receiver: Object|null}}
     */
    static measureWindowCapture({receiverId=null, traced, viewRect}) {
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
                clip = this.clipSegmentToRect({rect: viewRect, x1, x2, y1, y2});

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
     * @summary Tests if a point `(x, y)` lies inside a closed polygon via ray-casting.
     * @param {Object}                         data      Point and polygon inputs
     * @param {Array<{x: Number, y: Number}>}  data.poly Closed polygon vertices
     * @param {Number}                         data.x    Test point X
     * @param {Number}                         data.y    Test point Y
     * @returns {Boolean}
     * @protected
     */
    static pointInPolygon({poly, x, y}) {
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
     * @summary Appends a non-degenerate ray segment to the active trace context buffer.
     * @param {Object}   data           Segment payload
     * @param {Object}   data.ctx       Active trace context
     * @param {Number}   data.intensity Segment intensity
     * @param {Number[]} data.rgb       Spectral RGB triplet
     * @param {Number}   data.x1        Start X
     * @param {Number}   data.x2        End X
     * @param {Number}   data.y1        Start Y
     * @param {Number}   data.y2        End Y
     * @protected
     */
    static pushSegment({ctx, intensity, rgb, x1, x2, y1, y2}) {
        if (Math.hypot(x2 - x1, y2 - y1) < 0.25) {
            return
        }

        ctx.segFloats.push(x1, y1, x2, y2, rgb[0], rgb[1], rgb[2], intensity);
        ctx.stats.segmentCount++
    }

    /**
     * @summary Accumulates angular exit distribution and spectral deflection telemetry for an exiting ray.
     * @param {Object} data           Exit telemetry inputs
     * @param {Number} data.bandIndex Spectral band index
     * @param {Object} data.ctx       Active trace context
     * @param {Number} data.dx        Exit direction X
     * @param {Number} data.dy        Exit direction Y
     * @param {Number} data.initDx    Initial emitted direction X
     * @param {Number} data.initDy    Initial emitted direction Y
     * @param {Number} data.intensity Exiting ray intensity
     * @protected
     */
    static recordExit({bandIndex, ctx, dx, dy, initDx, initDy, intensity}) {
        let ang = ((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360,
            bin = Math.min(35, Math.floor(ang / 10)),
            dot = Math.max(-1, Math.min(1, dx * initDx + dy * initDy)),
            def = Math.acos(dot) * 180 / Math.PI;

        ctx.angularBins[bin]                  += intensity;
        ctx.spectrum[bandIndex].power         += intensity;
        ctx.spectrum[bandIndex].deflectionSum += def * intensity;
        ctx.spectrum[bandIndex].rays++;
        ctx.stats.exitRays++
    }

    /**
     * @summary Resolves Snell refraction, total internal reflection, and partial Fresnel reflection at a glass interface.
     * @param {Object} data          Refraction inputs
     * @param {Object} data.ctx      Active trace context
     * @param {Object} data.hit      Surface intersection record
     * @param {Number} data.lambdaUm Wavelength in micrometers
     * @param {Object} data.ray      Incident ray state
     * @protected
     */
    static resolveRefraction({ctx, hit, lambdaUm, ray}) {
        let me                         = this,
            {maxBounces, queue, stats} = ctx,
            {surf}                     = hit,
            poly                       = surf.poly,
            midX                       = ray.ox + ray.dx * Math.min(hit.t * 0.5, 0.5),
            midY                       = ray.oy + ray.dy * Math.min(hit.t * 0.5, 0.5),
            inside                     = me.pointInPolygon({poly, x: midX, y: midY}),
            nGlass                     = me.cauchyIndex({dispersion: surf.el.dispersion ?? 0.014, lambdaUm, n0: surf.el.n0 || 1.52}),
            n1                         = inside ? nGlass : 1.0,
            n2                         = inside ? 1.0 : nGlass,
            nx                         = hit.nx,
            ny                         = hit.ny;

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
            R    = me.fresnelReflectance({cosI, n1, n2});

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
    }

    /**
     * @summary Traces all spectral rays across active optical elements and returns flat WebGL2 segment buffers,
     * spectral detector power bins, per-receiver capture metrics, angular exit bins, and physics telemetry.
     * @param {Object[]} [elements=[]]           Optical element descriptors
     * @param {Object}   [options={}]            Trace options
     * @param {Number}   [options.bandStride=1]  Set `2` for fast preview or `1` for full 11-band spectrum
     * @param {{minX: Number, minY: Number, maxX: Number, maxY: Number}} [options.bounds] World bounds (defaults to `1000 × 620` bench)
     * @param {Number}   [options.maxBounces=10] Maximum ray bounce depth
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
    static traceBench(elements=[], options={}) {
        let me          = this,
            bands       = me.SPECTRAL_BANDS,
            maxBounces  = options.maxBounces ?? MAX_BOUNCES,
            bandStride  = options.bandStride ?? 1,
            bounds      = options.bounds || {minX: 0, minY: 0, maxX: me.BENCH_WIDTH, maxY: me.BENCH_HEIGHT},
            compiled    = me.compileSceneGeometry(elements),
            wells       = compiled.filter(c => c.kind === 'well'),
            emitters    = compiled.filter(c => c.kind === 'emitter'),
            surfaces    = compiled.filter(c => c.kind === 'prism' || c.kind === 'lens' || c.kind === 'mirror' || c.kind === 'splitter' || c.kind === 'receiver'),
            receivers   = {},
            segFloats   = [],
            angularBins = new Float32Array(36),
            spectrum    = bands.map(b => ({wavelength: b.wavelength, rgb: b.rgb, power: 0, rays: 0, deflectionSum: 0, meanDeflection: 0})),
            stats       = {
                rayCount     : 0,
                segmentCount : 0,
                reflections  : 0,
                refractions  : 0,
                tirEvents    : 0,
                geodesicSteps: 0,
                exitRays     : 0
            },
            queue       = [],
            ctx         = {angularBins, bounds, maxBounces, queue, receivers, segFloats, spectrum, stats, surfaces, wells},
            maxQueue    = 5500,
            cursor      = 0;

        for (let surf of surfaces) {
            if (surf.kind === 'receiver') {
                receivers[surf.el.id] = {
                    bands        : new Array(bands.length).fill(0),
                    capturedBands: 0,
                    hitCount     : 0,
                    hits         : [],
                    totalPower   : 0,
                    wavelengths  : []
                }
            }
        }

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

                for (let i = 0; i < bands.length; i++) {
                    let d = Math.abs(bands[i].wavelength - target);

                    if (d < best) {
                        best = d;
                        idx  = i
                    }
                }
                bandIds.push(idx)
            } else {
                for (let i = 0; i < bands.length; i += bandStride) {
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

        while (cursor < queue.length && cursor < maxQueue) {
            let ray      = queue[cursor++],
                band     = bands[ray.bandIndex],
                lambdaUm = band.lambdaUm,
                rgb      = band.rgb;

            if (ray.intensity < MIN_INTENSITY || ray.depth > maxBounces) {
                continue
            }

            if (wells.length > 0 && me.evalCombinedGrin({lambdaUm, wells, x: ray.ox, y: ray.oy}).inside) {
                let res = me.traceGrinGeodesic({ctx, lambdaUm, ray, rgb});

                if (res.hit) {
                    me.handleSurfaceHit({ctx, hit: res.hit, lambdaUm, ray: res.ray})
                }
                continue
            }

            let wall    = me.intersectBenchBounds({bounds, dx: ray.dx, dy: ray.dy, ox: ray.ox, oy: ray.oy}),
                surfHit = me.findNearestSurfaceHit({dx: ray.dx, dy: ray.dy, maxT: wall.t, ox: ray.ox, oy: ray.oy, surfaces}),
                wellT   = Infinity;

            for (let w of wells) {
                let t = me.intersectCircleEntry({cx: w.el.x, cy: w.el.y, dx: ray.dx, dy: ray.dy, ox: ray.ox, oy: ray.oy, radius: w.R - 0.5});

                if (t !== null && t < wellT) {
                    wellT = t
                }
            }

            let nearestSurfT = surfHit ? surfHit.t : Infinity;

            if (wellT < nearestSurfT && wellT < wall.t) {
                let ex = ray.ox + ray.dx * (wellT + 0.6),
                    ey = ray.oy + ray.dy * (wellT + 0.6),
                    res;

                me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: ray.ox, x2: ex, y1: ray.oy, y2: ey});
                res = me.traceGrinGeodesic({ctx, lambdaUm, ray: {...ray, ox: ex, oy: ey}, rgb});
                if (res.hit) {
                    me.handleSurfaceHit({ctx, hit: res.hit, lambdaUm, ray: res.ray})
                }
            } else if (surfHit) {
                me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: ray.ox, x2: surfHit.x, y1: ray.oy, y2: surfHit.y});
                me.handleSurfaceHit({ctx, hit: surfHit, lambdaUm, ray})
            } else {
                me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: ray.ox, x2: wall.x, y1: ray.oy, y2: wall.y});
                me.recordExit({bandIndex: ray.bandIndex, ctx, dx: ray.dx, dy: ray.dy, initDx: ray.initDx, initDy: ray.initDy, intensity: ray.intensity})
            }
        }

        for (let bin of spectrum) {
            bin.meanDeflection = bin.power > 0 ? Math.round((bin.deflectionSum / bin.power) * 10) / 10 : 0
        }

        for (let rec of Object.values(receivers)) {
            let wavelengths = [];

            for (let i = 0; i < rec.bands.length; i++) {
                if (rec.bands[i] > 0.01) {
                    wavelengths.push(bands[i].wavelength)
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
     * @summary Integrates a curved ray path through active GRIN wells via 4th-order Runge-Kutta.
     * @param {Object}   data          Geodesic step inputs
     * @param {Object}   data.ctx      Active trace context
     * @param {Number}   data.lambdaUm Wavelength in micrometers
     * @param {Object}   data.ray      Entering ray state
     * @param {Number[]} data.rgb      Spectral RGB triplet
     * @returns {Object}
     * @protected
     */
    static traceGrinGeodesic({ctx, lambdaUm, ray, rgb}) {
        let me                                      = this,
            {bounds, queue, stats, surfaces, wells} = ctx,
            x                                       = ray.ox,
            y                                       = ray.oy,
            dx                                      = ray.dx,
            dy                                      = ray.dy,
            field0                                  = me.evalCombinedGrin({lambdaUm, wells, x, y}),
            px                                      = field0.n * dx,
            py                                      = field0.n * dy;

        for (let step = 0; step < GRIN_MAX_STEPS; step++) {
            let f1   = me.evalCombinedGrin({lambdaUm, wells, x, y}),
                inv1 = 1 / f1.n,
                k1x  = px * inv1,
                k1y  = py * inv1,
                k1px = f1.gx,
                k1py = f1.gy,

                x2    = x + 0.5 * GRIN_STEP_MM * k1x,
                y2    = y + 0.5 * GRIN_STEP_MM * k1y,
                px2   = px + 0.5 * GRIN_STEP_MM * k1px,
                py2   = py + 0.5 * GRIN_STEP_MM * k1py,
                f2    = me.evalCombinedGrin({lambdaUm, wells, x: x2, y: y2}),
                inv2  = 1 / f2.n,
                k2x   = px2 * inv2,
                k2y   = py2 * inv2,
                k2px  = f2.gx,
                k2py  = f2.gy,

                x3    = x + 0.5 * GRIN_STEP_MM * k2x,
                y3    = y + 0.5 * GRIN_STEP_MM * k2y,
                px3   = px + 0.5 * GRIN_STEP_MM * k2px,
                py3   = py + 0.5 * GRIN_STEP_MM * k2py,
                f3    = me.evalCombinedGrin({lambdaUm, wells, x: x3, y: y3}),
                inv3  = 1 / f3.n,
                k3x   = px3 * inv3,
                k3y   = py3 * inv3,
                k3px  = f3.gx,
                k3py  = f3.gy,

                x4    = x + GRIN_STEP_MM * k3x,
                y4    = y + GRIN_STEP_MM * k3y,
                px4   = px + GRIN_STEP_MM * k3px,
                py4   = py + GRIN_STEP_MM * k3py,
                f4    = me.evalCombinedGrin({lambdaUm, wells, x: x4, y: y4}),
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

            let hit = me.findNearestSurfaceHit({dx: udx, dy: udy, maxT: segL + 0.05, ox: x, oy: y, surfaces});

            if (hit) {
                me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: x, x2: hit.x, y1: y, y2: hit.y});
                return {hit, ray: {...ray, ox: x, oy: y, dx: udx, dy: udy}}
            }

            if (nxPos <= bounds.minX || nxPos >= bounds.maxX || nyPos <= bounds.minY || nyPos >= bounds.maxY) {
                let wall = me.intersectBenchBounds({bounds, dx: udx, dy: udy, ox: x, oy: y});

                me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: x, x2: wall.x, y1: y, y2: wall.y});
                me.recordExit({bandIndex: ray.bandIndex, ctx, dx: udx, dy: udy, initDx: ray.initDx, initDy: ray.initDy, intensity: ray.intensity});
                return {exited: true}
            }

            me.pushSegment({ctx, intensity: ray.intensity, rgb, x1: x, x2: nxPos, y1: y, y2: nyPos});
            x  = nxPos;
            y  = nyPos;
            px = npx;
            py = npy;

            let fNext = me.evalCombinedGrin({lambdaUm, wells, x, y}),
                pLen  = Math.hypot(px, py) || 1;

            px = (px / pLen) * fNext.n;
            py = (py / pLen) * fNext.n;
            dx = px / fNext.n;
            dy = py / fNext.n;

            if (!fNext.inside) {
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

        return {exited: true}
    }

    /**
     * @summary Converts a wavelength in nanometers to its closest perceptual spectral RGB triplet.
     * @param {Number} wavelength Wavelength in nanometers
     * @returns {Number[]}
     */
    static wavelengthToRgb(wavelength) {
        let bands = this.SPECTRAL_BANDS,
            best  = bands[0],
            dist  = Math.abs(wavelength - best.wavelength);

        for (let i = 1; i < bands.length; i++) {
            let d = Math.abs(wavelength - bands[i].wavelength);

            if (d < dist) {
                dist = d;
                best = bands[i]
            }
        }

        return best.rgb
    }
}

export default Neo.setupClass(OpticsPhysics);
