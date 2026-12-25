import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure rational polygonal billiard, Katok–Zemlyakov flat translation surface unfolding,
 * area-preserving `SL(2, R)` Teichmüller flow, and empirical equidistribution engine.
 *
 * Every routine lives as a static method on a `Neo.core.Base` class so subclasses and `Neo.overwrites`
 * can inspect or specialize individual transforms while keeping the math hermetic for single-thread
 * Playwright unit tests.
 *
 * @class Neo.examples.component.billiardSurface.TranslationSurface
 * @extends Neo.core.Base
 */
class TranslationSurface extends Base {
    /**
     * Golden ratio `(1 + sqrt(5)) / 2` governing the Veech Golden L-table and Golden Rectangle.
     * @member {Number} phi
     * @static
     */
    static phi = (1 + Math.sqrt(5)) * 0.5

    /**
     * Curated rational billiard tables and their exact unfolded flat translation surfaces.
     * @member {Object[]} presets
     * @static
     */
    static presets = [
        {
            ergodicAngle : Math.atan2(Math.SQRT2, 1),
            ergodicLabel : 'slope √2 (ergodic)',
            genus        : 2,
            id           : 'golden-l',
            label        : 'Golden L (g=2)',
            periodicAngle: Math.atan2(1, (1 + Math.sqrt(5)) * 0.5),
            periodicLabel: 'slope 1/φ (Veech periodic)',
            summary      : 'Veech Golden L-table · 4-fold Swiss Cross (genus 2, one 6π cone point)'
        },
        {
            ergodicAngle : Math.atan2((1 + Math.sqrt(5)) * 0.5, 1),
            ergodicLabel : 'slope φ (ergodic)',
            genus        : 2,
            id           : 'square-l',
            label        : 'Origami L (g=2)',
            periodicAngle: Math.atan2(1, 2),
            periodicLabel: 'slope 1/2 (cylinder)',
            summary      : 'Square-tiled Origami L-table · 4-fold genus-2 cross (arithmetic Veech)'
        },
        {
            ergodicAngle : Math.atan2(Math.SQRT2, 1),
            ergodicLabel : 'slope √2 (ergodic)',
            genus        : 1,
            id           : 'equilateral',
            label        : 'Equilateral (g=1)',
            periodicAngle: Math.atan2(Math.sqrt(3), 3),
            periodicLabel: 'slope 1/√3 (hex periodic)',
            summary      : 'Equilateral triangle (π/3) · 6-fold D₃ Regular Hexagon flat torus (genus 1)'
        },
        {
            ergodicAngle : Math.PI * 0.25,
            ergodicLabel : 'slope 1 (ergodic)',
            genus        : 1,
            id           : 'golden-rect',
            label        : 'Golden Rect (g=1)',
            periodicAngle: Math.atan2(2, 3 * ((1 + Math.sqrt(5)) * 0.5)),
            periodicLabel: 'slope 2/(3φ) (periodic)',
            summary      : 'Golden rectangle (1 × φ) · 4-fold flat torus (Weyl equidistribution)'
        }
    ]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.billiardSurface.TranslationSurface'
         * @protected
         */
        className: 'Neo.examples.component.billiardSurface.TranslationSurface'
    }

    /**
     * @summary Applies an `SL(2, R)` matrix `{a, b, c, d}` to a 2D point or vector `{x, y}`.
     * @param {{x: Number, y: Number}}                     pt  Input coordinates.
     * @param {{a: Number, b: Number, c: Number, d: Number}} mat 2x2 matrix.
     * @returns {{x: Number, y: Number}}
     */
    static applySl2(pt, mat) {
        return {
            x: mat.a * pt.x + mat.b * pt.y,
            y: mat.c * pt.x + mat.d * pt.y
        }
    }

    /**
     * @summary Builds the complete billiard polygon `P`, unfolded flat translation surface `M`,
     * reflection-group sheet transforms, color-coded glued edge portals, and cone singularities
     * for the given preset id.
     * @param {String} id Preset id (`'golden-l'`, `'square-l'`, `'equilateral'`, `'golden-rect'`).
     * @returns {Object} Complete preset geometry descriptor.
     */
    static buildPreset(id) {
        let me     = this,
            preset = me.getPreset(id),
            phi    = me.phi;

        if (preset.id === 'golden-l' || preset.id === 'square-l') {
            let arm           = preset.id === 'golden-l' ? phi : 2,
                billiardVerts = [
                    {x: 0,   y: 0},
                    {x: arm, y: 0},
                    {x: arm, y: 1},
                    {x: 1,   y: 1},
                    {x: 1,   y: arm},
                    {x: 0,   y: arm}
                ],
                billiardEdges = [
                    {a: billiardVerts[0], b: billiardVerts[1], fold: true,  id: 0, nx:  0, ny:  1, pairId: -1},
                    {a: billiardVerts[1], b: billiardVerts[2], fold: false, id: 1, nx: -1, ny:  0, pairId:  0},
                    {a: billiardVerts[2], b: billiardVerts[3], fold: false, id: 2, nx:  0, ny: -1, pairId:  2},
                    {a: billiardVerts[3], b: billiardVerts[4], fold: false, id: 3, nx: -1, ny:  0, pairId:  4},
                    {a: billiardVerts[4], b: billiardVerts[5], fold: false, id: 4, nx:  0, ny: -1, pairId:  1},
                    {a: billiardVerts[5], b: billiardVerts[0], fold: true,  id: 5, nx:  1, ny:  0, pairId: -1}
                ],
                surfaceVerts = [
                    {x: -1,   y: -arm},
                    {x:  1,   y: -arm},
                    {x:  1,   y: -1},
                    {x:  arm, y: -1},
                    {x:  arm, y:  1},
                    {x:  1,   y:  1},
                    {x:  1,   y:  arm},
                    {x: -1,   y:  arm},
                    {x: -1,   y:  1},
                    {x: -arm, y:  1},
                    {x: -arm, y: -1},
                    {x: -1,   y: -1}
                ],
                sheets = [
                    {m00:  1, m01: 0, m10: 0, m11:  1},
                    {m00: -1, m01: 0, m10: 0, m11:  1},
                    {m00: -1, m01: 0, m10: 0, m11: -1},
                    {m00:  1, m01: 0, m10: 0, m11: -1}
                ],
                // Wall flip transitions on D2 = {(+,+), (-,+), (-,-), (+,-)}
                flipX = [1, 0, 3, 2],
                flipY = [3, 2, 1, 0],
                portalPairs = [
                    {a1: {x:  arm, y: -1},   a2: {x:  arm, y:  1},   b1: {x: -arm, y: -1},   b2: {x: -arm, y:  1},   colorIdx: 0, label: 'A'},
                    {a1: {x: -1,   y:  arm}, a2: {x:  1,   y:  arm}, b1: {x: -1,   y: -arm}, b2: {x:  1,   y: -arm}, colorIdx: 1, label: 'B'},
                    {a1: {x:  1,   y:  1},   a2: {x:  arm, y:  1},   b1: {x:  1,   y: -1},   b2: {x:  arm, y: -1},   colorIdx: 2, label: 'C'},
                    {a1: {x: -arm, y:  1},   a2: {x: -1,   y:  1},   b1: {x: -arm, y: -1},   b2: {x: -1,   y: -1},   colorIdx: 2, label: 'C′'},
                    {a1: {x:  1,   y:  1},   a2: {x:  1,   y:  arm}, b1: {x: -1,   y:  1},   b2: {x: -1,   y:  arm}, colorIdx: 3, label: 'D'},
                    {a1: {x:  1,   y: -arm}, a2: {x:  1,   y: -1},   b1: {x: -1,   y: -arm}, b2: {x: -1,   y: -1},   colorIdx: 3, label: 'D′'}
                ],
                internalSeams = [
                    {a: {x: -arm, y:  0},   b: {x: arm, y: 0}},
                    {a: {x:  0,   y: -arm}, b: {x: 0,   y: arm}}
                ],
                conePoints = [
                    {x:  1, y:  1},
                    {x: -1, y:  1},
                    {x: -1, y: -1},
                    {x:  1, y: -1}
                ];

            return {
                billiardArea  : me.polygonArea(billiardVerts),
                billiardBounds: {maxX: arm, maxY: arm, minX: 0, minY: 0},
                billiardEdges,
                billiardVerts,
                conePoints,
                defaultOrigin : {x: 0.42, y: 0.37},
                genus         : 2,
                id            : preset.id,
                internalSeams,
                portalPairs,
                preset,
                sheetFlip     : [flipY, flipX, flipY, flipX, flipY, flipX],
                sheets,
                surfaceArea   : me.polygonArea(surfaceVerts),
                surfaceBounds : {maxX: arm, maxY: arm, minX: -arm, minY: -arm},
                surfaceVerts
            }
        }

        if (preset.id === 'equilateral') {
            let s3            = Math.sqrt(3),
                billiardVerts = [
                    {x: 0, y: 0},
                    {x: 2, y: 0},
                    {x: 1, y: s3}
                ],
                billiardEdges = [
                    {a: billiardVerts[0], b: billiardVerts[1], fold: true,  id: 0, nx:  0,        ny:  1,    pairId: -1},
                    {a: billiardVerts[1], b: billiardVerts[2], fold: false, id: 1, nx: -s3 * 0.5, ny: -0.5,  pairId:  0},
                    {a: billiardVerts[2], b: billiardVerts[0], fold: true,  id: 2, nx:  s3 * 0.5, ny: -0.5,  pairId: -1}
                ],
                surfaceVerts = [];

            for (let k = 0; k < 6; k++) {
                let ang = (k * Math.PI) / 3;
                surfaceVerts.push({x: 2 * Math.cos(ang), y: 2 * Math.sin(ang)})
            }

            // 6 exact orthogonal isometries of D3 mapping T0 onto wedges T0..T5 of the regular hexagon:
            // s=0: R(0), s=1: Ref(60°), s=2: R(120°), s=3: Ref(120°), s=4: R(240°), s=5: Ref(0°)
            let c60    = 0.5,
                s60    = s3 * 0.5,
                sheets = [
                    {m00:  1,    m01:  0,    m10:  0,    m11:  1},
                    {m00: -c60,  m01:  s60,  m10:  s60,  m11:  c60},
                    {m00: -c60,  m01: -s60,  m10:  s60,  m11: -c60},
                    {m00: -c60,  m01: -s60,  m10: -s60,  m11:  c60},
                    {m00: -c60,  m01:  s60,  m10: -s60,  m11: -c60},
                    {m00:  1,    m01:  0,    m10:  0,    m11: -1}
                ],
                // Wall transitions: e0 = Ref(0°), e1 = Ref(120°) (opposite portal), e2 = Ref(60°)
                sheetFlip = [
                    [5, 2, 1, 4, 3, 0],
                    [3, 4, 5, 0, 1, 2],
                    [1, 0, 3, 2, 5, 4]
                ],
                portalPairs = [
                    {a1: surfaceVerts[0], a2: surfaceVerts[1], b1: surfaceVerts[4], b2: surfaceVerts[3], colorIdx: 0, label: 'A'},
                    {a1: surfaceVerts[1], a2: surfaceVerts[2], b1: surfaceVerts[5], b2: surfaceVerts[4], colorIdx: 1, label: 'B'},
                    {a1: surfaceVerts[2], a2: surfaceVerts[3], b1: surfaceVerts[0], b2: surfaceVerts[5], colorIdx: 2, label: 'C'}
                ],
                internalSeams = [
                    {a: surfaceVerts[0], b: surfaceVerts[3]},
                    {a: surfaceVerts[1], b: surfaceVerts[4]},
                    {a: surfaceVerts[2], b: surfaceVerts[5]}
                ];

            return {
                billiardArea  : me.polygonArea(billiardVerts),
                billiardBounds: {maxX: 2, maxY: s3, minX: 0, minY: 0},
                billiardEdges,
                billiardVerts,
                conePoints    : [],
                defaultOrigin : {x: 0.96, y: 0.44},
                genus         : 1,
                id            : preset.id,
                internalSeams,
                portalPairs,
                preset,
                sheetFlip,
                sheets,
                surfaceArea   : me.polygonArea(surfaceVerts),
                surfaceBounds : {maxX: 2, maxY: s3, minX: -2, minY: -s3},
                surfaceVerts
            }
        }

        // Default / 'golden-rect': 1 x phi Golden Rectangle <-> 2phi x 2 Flat Torus (genus 1)
        let w             = phi,
            h             = 1,
            billiardVerts = [
                {x: 0, y: 0},
                {x: w, y: 0},
                {x: w, y: h},
                {x: 0, y: h}
            ],
            billiardEdges = [
                {a: billiardVerts[0], b: billiardVerts[1], fold: true,  id: 0, nx:  0, ny:  1, pairId: -1},
                {a: billiardVerts[1], b: billiardVerts[2], fold: false, id: 1, nx: -1, ny:  0, pairId:  0},
                {a: billiardVerts[2], b: billiardVerts[3], fold: false, id: 2, nx:  0, ny: -1, pairId:  1},
                {a: billiardVerts[3], b: billiardVerts[0], fold: true,  id: 3, nx:  1, ny:  0, pairId: -1}
            ],
            surfaceVerts = [
                {x: -w, y: -h},
                {x:  w, y: -h},
                {x:  w, y:  h},
                {x: -w, y:  h}
            ],
            sheets = [
                {m00:  1, m01: 0, m10: 0, m11:  1},
                {m00: -1, m01: 0, m10: 0, m11:  1},
                {m00: -1, m01: 0, m10: 0, m11: -1},
                {m00:  1, m01: 0, m10: 0, m11: -1}
            ],
            flipX       = [1, 0, 3, 2],
            flipY       = [3, 2, 1, 0],
            portalPairs = [
                {a1: {x:  w, y: -h}, a2: {x: w, y:  h}, b1: {x: -w, y: -h}, b2: {x: -w, y:  h}, colorIdx: 0, label: 'A'},
                {a1: {x: -w, y:  h}, a2: {x: w, y:  h}, b1: {x: -w, y: -h}, b2: {x:  w, y: -h}, colorIdx: 1, label: 'B'}
            ],
            internalSeams = [
                {a: {x: -w, y:  0}, b: {x: w, y: 0}},
                {a: {x:  0, y: -h}, b: {x: 0, y: h}}
            ];

        return {
            billiardArea  : me.polygonArea(billiardVerts),
            billiardBounds: {maxX: w, maxY: h, minX: 0, minY: 0},
            billiardEdges,
            billiardVerts,
            conePoints    : [],
            defaultOrigin : {x: 0.48, y: 0.34},
            genus         : 1,
            id            : preset.id,
            internalSeams,
            portalPairs,
            preset,
            sheetFlip     : [flipY, flipX, flipY, flipX],
            sheets,
            surfaceArea   : me.polygonArea(surfaceVerts),
            surfaceBounds : {maxX: w, maxY: h, minX: -w, minY: -h},
            surfaceVerts
        }
    }

    /**
     * @summary Computes the empirical cell-density equidistribution heatmap and normalized `L2` deviation
     * from uniform density across interior cells of polygon `polygon`.
     * @param {Object}   data
     * @param {Object}   data.bounds       `{minX, maxX, minY, maxY}` of `polygon`.
     * @param {Number}   [data.gridCols=14] Horizontal bin count.
     * @param {Number}   [data.gridRows=14] Vertical bin count.
     * @param {Object[]} data.polygon      Polygon vertices `[{x, y}]`.
     * @param {Object[]} data.segments     Billiard segments `[{x1, y1, x2, y2}]`.
     * @returns {Object} `{cells, coveredFraction, l2Error, maxDensity}`.
     */
    static computeEquidistribution({bounds, gridCols = 14, gridRows = 14, polygon, segments}) {
        let me    = this,
            cw    = (bounds.maxX - bounds.minX) / gridCols,
            ch    = (bounds.maxY - bounds.minY) / gridRows,
            cells = [],
            index = new Map();

        for (let r = 0; r < gridRows; r++) {
            for (let c = 0; c < gridCols; c++) {
                let cx = bounds.minX + (c + 0.5) * cw,
                    cy = bounds.minY + (r + 0.5) * ch;

                if (me.pointInPolygon({x: cx, y: cy}, polygon)) {
                    let cell = {col: c, density: 0, h: ch, mass: 0, row: r, w: cw, x: bounds.minX + c * cw, y: bounds.minY + r * ch};
                    index.set(`${c}:${r}`, cells.length);
                    cells.push(cell)
                }
            }
        }

        let totalMass = 0,
            stepSize  = Math.min(cw, ch) * 0.25;

        for (let seg of segments) {
            let dx    = seg.x2 - seg.x1,
                dy    = seg.y2 - seg.y1,
                len   = Math.hypot(dx, dy),
                steps = Math.max(1, Math.ceil(len / stepSize)),
                dt    = len / steps;

            for (let k = 0; k < steps; k++) {
                let frac = (k + 0.5) / steps,
                    px   = seg.x1 + dx * frac,
                    py   = seg.y1 + dy * frac,
                    col  = Math.min(gridCols - 1, Math.max(0, Math.floor((px - bounds.minX) / cw))),
                    row  = Math.min(gridRows - 1, Math.max(0, Math.floor((py - bounds.minY) / ch))),
                    idx  = index.get(`${col}:${row}`);

                if (idx !== undefined) {
                    cells[idx].mass += dt;
                    totalMass       += dt
                }
            }
        }

        let cellCount  = cells.length,
            sqErrSum   = 0,
            covered    = 0,
            maxDensity = 0;

        for (let cell of cells) {
            let rel = totalMass > 0 && cellCount > 0 ? (cell.mass / totalMass) * cellCount : 0;

            cell.density = rel;

            if (rel > 0) {
                covered++
            }

            if (rel > maxDensity) {
                maxDensity = rel
            }

            let diff = rel - 1;
            sqErrSum += diff * diff
        }

        return {
            cells,
            coveredFraction: cellCount > 0 ? covered / cellCount : 0,
            l2Error        : cellCount > 0 ? Math.sqrt(sqErrSum / cellCount) : 0,
            maxDensity
        }
    }

    /**
     * @summary Returns the minimum Euclidean distance from `pt` to the boundary segments of polygon `vertices`.
     * @param {{x: Number, y: Number}}   pt       Query point.
     * @param {{x: Number, y: Number}[]} vertices Ordered polygon vertices.
     * @returns {Number}
     */
    static distanceToBoundary(pt, vertices) {
        let len  = vertices?.length ?? 0,
            best = Infinity;

        for (let i = 0, j = len - 1; i < len; j = i++) {
            let xi = vertices[j].x,
                yi = vertices[j].y,
                dx = vertices[i].x - xi,
                dy = vertices[i].y - yi,
                l2 = dx * dx + dy * dy,
                t  = l2 > 0 ? Math.max(0, Math.min(1, ((pt.x - xi) * dx + (pt.y - yi) * dy) / l2)) : 0,
                d  = Math.hypot(pt.x - (xi + t * dx), pt.y - (yi + t * dy));

            if (d < best) {
                best = d
            }
        }

        return best
    }

    /**
     * @summary Returns the preset metadata object for `id` (defaults to `'golden-l'`).
     * @param {String} id Preset key.
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(item => item.id === id) || this.presets[0]
    }

    /**
     * @summary Tests whether `pt` lies inside or on the boundary of a simple polygon `vertices` (convex or
     * non-convex, such as an L-table or Swiss cross) using exact edge-distance + ray-casting parity.
     * @param {{x: Number, y: Number}}   pt       Query point.
     * @param {{x: Number, y: Number}[]} vertices Ordered polygon vertices.
     * @returns {Boolean}
     */
    static pointInPolygon(pt, vertices) {
        let len    = vertices?.length ?? 0,
            inside = false;

        if (len < 3) {
            return false
        }

        for (let i = 0, j = len - 1; i < len; j = i++) {
            let xi = vertices[i].x,
                yi = vertices[i].y,
                xj = vertices[j].x,
                yj = vertices[j].y,
                dx = xj - xi,
                dy = yj - yi,
                l2 = dx * dx + dy * dy;

            // Boundary tolerance check
            if (l2 > 0) {
                let t  = Math.max(0, Math.min(1, ((pt.x - xi) * dx + (pt.y - yi) * dy) / l2)),
                    px = xi + t * dx,
                    py = yi + t * dy;

                if (Math.hypot(pt.x - px, pt.y - py) < 1e-9) {
                    return true
                }
            }

            let intersect = ((yi > pt.y) !== (yj > pt.y))
                && (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi);

            if (intersect) {
                inside = !inside
            }
        }

        return inside
    }

    /**
     * @summary Computes the exact Euclidean area of a simple polygon via the shoelace formula.
     * @param {{x: Number, y: Number}[]} vertices Ordered polygon vertices.
     * @returns {Number}
     */
    static polygonArea(vertices) {
        let sum = 0,
            len = vertices?.length ?? 0;

        for (let i = 0, j = len - 1; i < len; j = i++) {
            sum += (vertices[j].x + vertices[i].x) * (vertices[j].y - vertices[i].y)
        }

        return Math.abs(sum) * 0.5
    }

    /**
     * @summary Reflects direction vector `v` specularly across unit wall normal `(nx, ny)`.
     * @param {Object}                 data
     * @param {Number}                 data.nx Unit normal X.
     * @param {Number}                 data.ny Unit normal Y.
     * @param {{x: Number, y: Number}} data.v  Incoming direction.
     * @returns {{x: Number, y: Number}}
     */
    static reflectVector({nx, ny, v}) {
        let dot = v.x * nx + v.y * ny;

        return {
            x: v.x - 2 * dot * nx,
            y: v.y - 2 * dot * ny
        }
    }

    /**
     * @summary Returns the determinant `a * d - b * c` of a 2x2 matrix (always `1` for `SL(2, R)`).
     * @param {{a: Number, b: Number, c: Number, d: Number}} mat
     * @returns {Number}
     */
    static sl2Determinant(mat) {
        return mat.a * mat.d - mat.b * mat.c
    }

    /**
     * @summary Builds the exact area-preserving `SL(2, R)` Teichmüller flow matrix `u_s * g_t`,
     * combining geodesic stretch `g_t = diag(e^t, e^-t)` and horocycle shear `u_s = [[1, s], [0, 1]]`.
     * @param {Object} data
     * @param {Number} [data.shear=0]   Horocycle shear parameter `s`.
     * @param {Number} [data.stretch=0] Teichmüller geodesic stretch parameter `t`.
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static sl2Matrix({shear = 0, stretch = 0}) {
        let et   = Math.exp(stretch),
            invE = Math.exp(-stretch);

        return {
            a: et,
            b: shear * invE,
            c: 0,
            d: invE
        }
    }

    /**
     * @summary Traces a rational billiard ray inside `P` for up to `maxBounces` reflections while simultaneously
     * computing its exact Katok–Zemlyakov straight-line unfolding on `M`, detecting exact periodic loop closure
     * and corner saddle connections.
     * @param {Object}                 data
     * @param {Number}                 data.angle          Launch angle in radians.
     * @param {Number}                 [data.maxBounces=96] Maximum reflection count.
     * @param {{x: Number, y: Number}} [data.origin]       Launch point inside `P` (defaults to preset origin).
     * @param {String}                 data.presetId       Preset id.
     * @returns {Object} `{billiardSegments, unfoldedSegments, unfoldedVelocity, periodic, periodBounces, hitCorner, totalLength, bounces, origin, angle}`.
     */
    static traceTrajectory({angle, maxBounces = 96, origin, presetId}) {
        let me            = this,
            geo           = me.buildPreset(presetId),
            start         = origin && me.pointInPolygon(origin, geo.billiardVerts) ? {x: origin.x, y: origin.y} : {...geo.defaultOrigin},
            vx0           = Math.cos(angle),
            vy0           = Math.sin(angle),
            curr          = {x: start.x, y: start.y},
            vel           = {x: vx0, y: vy0},
            sheet         = 0,
            eps           = 1e-8,
            bSegs         = [],
            uSegs         = [],
            totLen        = 0,
            periodic      = false,
            periodBounces = null,
            hitCorner     = false;

        let mapSheet = (pt, s) => {
            let m = geo.sheets[s];
            return {
                x: m.m00 * pt.x + m.m01 * pt.y,
                y: m.m10 * pt.x + m.m11 * pt.y
            }
        };

        // Resolve boundary or corner launch origins physically so rays never leave P
        let incidentEdges = [],
            minEdgeLen    = Infinity;

        for (let edge of geo.billiardEdges) {
            let dx = edge.b.x - edge.a.x,
                dy = edge.b.y - edge.a.y,
                l2 = dx * dx + dy * dy,
                l  = Math.sqrt(l2),
                t  = l2 > 0 ? Math.max(0, Math.min(1, ((curr.x - edge.a.x) * dx + (curr.y - edge.a.y) * dy) / l2)) : 0,
                d  = Math.hypot(curr.x - (edge.a.x + t * dx), curr.y - (edge.a.y + t * dy));

            if (l < minEdgeLen) {
                minEdgeLen = l
            }

            if (d <= 1e-7) {
                incidentEdges.push(edge)
            }
        }

        let probeDelta = Math.min(1e-5, minEdgeLen * 1e-4),
            canLaunch  = true;

        if (incidentEdges.length >= 2) {
            let probe = {x: curr.x + vel.x * probeDelta, y: curr.y + vel.y * probeDelta};

            if (!me.pointInPolygon(probe, geo.billiardVerts) || me.distanceToBoundary(probe, geo.billiardVerts) <= 1e-8) {
                hitCorner = true;
                canLaunch = false
            }
        } else if (incidentEdges.length === 1) {
            let edge0 = incidentEdges[0],
                vn0   = vel.x * edge0.nx + vel.y * edge0.ny;

            if (vn0 < -1e-9) {
                // Outward smooth-wall launch reflects instantaneously at t = 0, preserving M_sheet * vel === (vx0, vy0)
                vel   = me.reflectVector({nx: edge0.nx, ny: edge0.ny, v: vel});
                sheet = geo.sheetFlip[edge0.id][sheet];

                let probe = {x: curr.x + vel.x * probeDelta, y: curr.y + vel.y * probeDelta};

                if (!me.pointInPolygon(probe, geo.billiardVerts) || me.distanceToBoundary(probe, geo.billiardVerts) <= 1e-8) {
                    hitCorner = true;
                    canLaunch = false
                }
            } else if (vn0 <= 1e-9) {
                hitCorner = true;
                canLaunch = false
            }
        }

        let startSheet = sheet,
            startVel   = {x: vel.x, y: vel.y};

        for (let step = 0; canLaunch && step < maxBounces; step++) {
            let bestT     = Infinity,
                bestEdge  = null,
                bestU     = 0,
                nearCount = 0;

            for (let edge of geo.billiardEdges) {
                // Ray must approach wall (dot(vel, inwardNormal) < 0)
                let vn = vel.x * edge.nx + vel.y * edge.ny;

                if (vn >= -1e-11) {
                    continue
                }

                let ex    = edge.b.x - edge.a.x,
                    ey    = edge.b.y - edge.a.y,
                    denom = vel.x * ey - vel.y * ex;

                if (Math.abs(denom) < 1e-12) {
                    continue
                }

                let dx = edge.a.x - curr.x,
                    dy = edge.a.y - curr.y,
                    t  = (dx * ey - dy * ex) / denom,
                    u  = (dx * vel.y - dy * vel.x) / denom;

                if (t > eps && u >= -1e-7 && u <= 1 + 1e-7) {
                    if (Math.abs(t - bestT) < 1e-6) {
                        nearCount++
                    } else if (t < bestT) {
                        bestT     = t;
                        bestEdge  = edge;
                        bestU     = u;
                        nearCount = 1
                    }
                }
            }

            if (!bestEdge || !Number.isFinite(bestT)) {
                break
            }

            let mid = {
                x: curr.x + vel.x * bestT * 0.5,
                y: curr.y + vel.y * bestT * 0.5
            };

            if (!me.pointInPolygon(mid, geo.billiardVerts)) {
                hitCorner = true;
                break
            }

            // Detect exact periodic closure returning through `start` on `startSheet` with matching velocity
            if (step > 0 && sheet === startSheet && (vel.x * startVel.x + vel.y * startVel.y) > 1 - 1e-6) {
                let toStartX = start.x - curr.x,
                    toStartY = start.y - curr.y,
                    proj     = toStartX * vel.x + toStartY * vel.y,
                    perp     = Math.abs(toStartX * vel.y - toStartY * vel.x);

                if (proj > 1e-6 && proj <= bestT + 1e-5 && perp < 1e-4) {
                    let uA = mapSheet(curr, sheet),
                        uB = mapSheet(start, sheet);

                    bSegs.push({length: proj, x1: curr.x, x2: start.x, y1: curr.y, y2: start.y});
                    uSegs.push({fold: false, length: proj, pairId: -1, sheet, x1: uA.x, x2: uB.x, y1: uA.y, y2: uB.y});
                    totLen       += proj;
                    periodic      = true;
                    periodBounces = step;
                    break
                }
            }

            let next = {
                    x: curr.x + vel.x * bestT,
                    y: curr.y + vel.y * bestT
                },
                u1   = mapSheet(curr, sheet),
                u2   = mapSheet(next, sheet);

            bSegs.push({length: bestT, x1: curr.x, x2: next.x, y1: curr.y, y2: next.y});
            uSegs.push({
                fold  : bestEdge.fold,
                length: bestT,
                pairId: bestEdge.pairId,
                sheet,
                x1    : u1.x,
                x2    : u2.x,
                y1    : u1.y,
                y2    : u2.y
            });
            totLen += bestT;

            // Terminate cleanly on a corner singularity / saddle connection
            if (nearCount > 1 || bestU < 1e-5 || bestU > 1 - 1e-5) {
                hitCorner = true;
                break
            }

            let nextVel   = me.reflectVector({nx: bestEdge.nx, ny: bestEdge.ny, v: vel}),
                nextSheet = geo.sheetFlip[bestEdge.id][sheet];

            // Detect exact periodic closure landing back on a boundary launch origin
            if (incidentEdges.length === 1 && Math.hypot(next.x - start.x, next.y - start.y) < 1e-4
                && nextSheet === startSheet && (nextVel.x * startVel.x + nextVel.y * startVel.y) > 1 - 1e-6) {
                periodic      = true;
                periodBounces = step + 1;
                break
            }

            vel   = nextVel;
            sheet = nextSheet;
            curr  = next
        }

        return {
            angle,
            billiardSegments: bSegs,
            bounces         : Math.max(0, bSegs.length - (periodic ? 0 : 1)),
            hitCorner,
            origin          : start,
            periodBounces,
            periodic,
            totalLength     : totLen,
            unfoldedSegments: uSegs,
            unfoldedVelocity: {x: vx0, y: vy0}
        }
    }
}

export default Neo.setupClass(TranslationSurface);
