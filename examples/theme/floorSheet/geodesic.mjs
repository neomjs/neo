/**
 * @module examples/theme/floorSheet/geodesic
 * @summary Pure hyperbolic geometry and standalone SVG serialization for the Floor Sheet Poincaré disk workbench.
 * Computes exact orthogonal circular arcs (and diameters at 180°), hyperbolic distances from the origin,
 * alternating-endpoint crossings with conformal intersection angles, and self-contained theme-colored SVG output.
 */

export const DISK_CENTER = 280;
export const DISK_RADIUS = 224;
export const VIEWBOX_SIZE = 560;
export const DISTANCE_RINGS = [1, 2, 3];

export const PRESETS = {
    pants: {
        name     : 'Pants study',
        note     : 'Three pairwise-disjoint geodesics divide the disk into simply connected regions with zero crossings, inspired by pair-of-pants seams.',
        geodesics: [
            {id: 'g1', label: 'γ₁', start: 15,  end: 105, pinned: true},
            {id: 'g2', label: 'γ₂', start: 135, end: 225, pinned: false},
            {id: 'g3', label: 'γ₃', start: 255, end: 345, pinned: false}
        ]
    },
    ideal: {
        name     : 'Ideal triangle',
        note     : 'Three mutually asymptotic geodesics meet on the boundary at 90°, 210°, and 330° with area π and zero interior crossings.',
        geodesics: [
            {id: 'g1', label: 'γ₁', start: 90,  end: 210, pinned: false},
            {id: 'g2', label: 'γ₂', start: 210, end: 330, pinned: true},
            {id: 'g3', label: 'γ₃', start: 330, end: 90,  pinned: false}
        ]
    },
    web: {
        name     : 'Geodesic web',
        note     : 'Two orthogonal diameters meet at the origin at 90°, while two peripheral arcs cross γ₂ for three interior crossings.',
        geodesics: [
            {id: 'g1', label: 'γ₁', start: 20,  end: 200, pinned: true},
            {id: 'g2', label: 'γ₂', start: 110, end: 290, pinned: false},
            {id: 'g3', label: 'γ₃', start: 50,  end: 165, pinned: false},
            {id: 'g4', label: 'γ₄', start: 230, end: 350, pinned: false}
        ]
    }
};

const DEG_TO_RAD = Math.PI / 180;
const EPSILON    = 1e-6;

/**
 * @summary Normalizes an angle in degrees to `[0, 360)`.
 * @param {Number} deg
 * @returns {Number}
 */
export function normalizeDeg(deg) {
    return ((deg % 360) + 360) % 360
}

/**
 * @summary Formats a coordinate to 2 decimal places for compact SVG paths.
 * @param {Number} value
 * @returns {String}
 */
function fmt(value) {
    return Number(value.toFixed(2)).toString()
}

/**
 * @summary Converts unit-disk coordinates (`+y` up) to SVG screen coordinates (`+y` down).
 * @param {Number} ux
 * @param {Number} uy
 * @param {Number} [center=DISK_CENTER]
 * @param {Number} [radius=DISK_RADIUS]
 * @returns {{x: Number, y: Number}}
 */
export function toSvgPoint(ux, uy, center = DISK_CENTER, radius = DISK_RADIUS) {
    return {
        x: center + radius * ux,
        y: center - radius * uy
    }
}

/**
 * @summary Computes exact Poincaré disk geometry for a boundary-anchored geodesic.
 * @param {Object} curve
 * @param {String} curve.id
 * @param {String} curve.label
 * @param {Number} curve.start Start boundary angle in degrees.
 * @param {Number} curve.end End boundary angle in degrees.
 * @param {Boolean} [curve.pinned=false]
 * @returns {Object|null} Geometry descriptor, or `null` when endpoints coincide.
 */
export function computeGeodesic(curve) {
    const startDeg = normalizeDeg(curve.start),
          endDeg   = normalizeDeg(curve.end),
          startRad = startDeg * DEG_TO_RAD,
          endRad   = endDeg * DEG_TO_RAD;

    let signedDelta = endRad - startRad;
    while (signedDelta <= -Math.PI) signedDelta += 2 * Math.PI;
    while (signedDelta > Math.PI)   signedDelta -= 2 * Math.PI;

    const absDelta = Math.abs(signedDelta);

    if (absDelta < EPSILON) {
        return null
    }

    const p1         = {x: Math.cos(startRad), y: Math.sin(startRad)},
          p2         = {x: Math.cos(endRad),   y: Math.sin(endRad)},
          svgStart   = toSvgPoint(p1.x, p1.y),
          svgEnd     = toSvgPoint(p2.x, p2.y),
          spanDeg    = Math.round(absDelta / DEG_TO_RAD),
          isDiameter = Math.abs(Math.PI - absDelta) < 1e-4;

    if (isDiameter) {
        const labelRadius = DISK_RADIUS + 20,
              labelPos    = toSvgPoint(Math.cos(startRad), Math.sin(startRad), DISK_CENTER, labelRadius);

        return {
            ...curve,
            startDeg,
            endDeg,
            spanDeg,
            isDiameter        : true,
            p1,
            p2,
            svgStart,
            svgEnd,
            midpoint          : {x: 0, y: 0},
            svgMidpoint       : {x: DISK_CENTER, y: DISK_CENTER},
            labelPos,
            distanceFromOrigin: 0,
            circleCenter      : null,
            circleRadius      : Infinity,
            dirAngle          : startRad,
            path              : `M ${fmt(svgStart.x)} ${fmt(svgStart.y)} L ${fmt(svgEnd.x)} ${fmt(svgEnd.y)}`
        }
    }

    const halfDelta    = absDelta / 2,
          midAngle     = startRad + signedDelta / 2,
          centerDist   = 1 / Math.cos(halfDelta),
          arcRadius    = Math.tan(halfDelta),
          circleCenter = {x: centerDist * Math.cos(midAngle), y: centerDist * Math.sin(midAngle)},
          rMin         = centerDist - arcRadius,
          midpoint     = {x: rMin * Math.cos(midAngle), y: rMin * Math.sin(midAngle)},
          svgMidpoint  = toSvgPoint(midpoint.x, midpoint.y),
          svgRadius    = arcRadius * DISK_RADIUS,
          sweepFlag    = signedDelta > 0 ? 1 : 0,
          labelPos     = toSvgPoint(Math.cos(midAngle), Math.sin(midAngle), DISK_CENTER, DISK_RADIUS + 20);

    return {
        ...curve,
        startDeg,
        endDeg,
        spanDeg,
        isDiameter        : false,
        p1,
        p2,
        svgStart,
        svgEnd,
        midpoint,
        svgMidpoint,
        labelPos,
        distanceFromOrigin: Math.asinh(1 / Math.tan(halfDelta)),
        circleCenter,
        circleRadius      : arcRadius,
        dirAngle          : midAngle,
        path              : `M ${fmt(svgStart.x)} ${fmt(svgStart.y)} A ${fmt(svgRadius)} ${fmt(svgRadius)} 0 0 ${sweepFlag} ${fmt(svgEnd.x)} ${fmt(svgEnd.y)}`
    }
}

/**
 * @summary Computes the unique interior crossing point and conformal angle for two geodesics, if they intersect in ℍ².
 * @param {Object} a Output of {@link computeGeodesic}.
 * @param {Object} b Output of {@link computeGeodesic}.
 * @returns {Object|null}
 */
export function intersectGeodesics(a, b) {
    const aMin = Math.min(a.startDeg, a.endDeg),
          aMax = Math.max(a.startDeg, a.endDeg),
          b1   = b.startDeg,
          b2   = b.endDeg;

    if (Math.abs(b1 - aMin) < EPSILON || Math.abs(b1 - aMax) < EPSILON ||
        Math.abs(b2 - aMin) < EPSILON || Math.abs(b2 - aMax) < EPSILON) {
        return null
    }

    const b1Inside = b1 > aMin && b1 < aMax,
          b2Inside = b2 > aMin && b2 < aMax;

    if (b1Inside === b2Inside) {
        return null
    }

    let point;

    if (a.isDiameter && b.isDiameter) {
        point = {x: 0, y: 0}
    } else if (a.isDiameter || b.isDiameter) {
        const line   = a.isDiameter ? a : b,
              circle = a.isDiameter ? b : a,
              cosT   = Math.cos(line.dirAngle),
              sinT   = Math.sin(line.dirAngle),
              proj   = circle.circleCenter.x * cosT + circle.circleCenter.y * sinT,
              disc   = Math.sqrt(Math.max(0, proj * proj - 1)),
              t      = proj - Math.sign(proj || 1) * disc;

        point = {x: t * cosT, y: t * sinT}
    } else {
        const c1 = a.circleCenter,
              c2 = b.circleCenter,
              dx = c2.x - c1.x,
              dy = c2.y - c1.y,
              d  = Math.hypot(dx, dy);

        if (d < EPSILON) {
            return null
        }

        const r1   = a.circleRadius,
              r2   = b.circleRadius,
              dist = (r1 * r1 - r2 * r2 + d * d) / (2 * d),
              h    = Math.sqrt(Math.max(0, r1 * r1 - dist * dist)),
              px   = c1.x + (dist * dx) / d,
              py   = c1.y + (dist * dy) / d,
              rx   = (-dy * h) / d,
              ry   = (dx * h) / d,
              pA   = {x: px + rx, y: py + ry},
              pB   = {x: px - rx, y: py - ry};

        point = (pA.x * pA.x + pA.y * pA.y) <= (pB.x * pB.x + pB.y * pB.y) ? pA : pB
    }

    const nA = a.isDiameter
        ? {x: -Math.sin(a.dirAngle), y: Math.cos(a.dirAngle)}
        : {x: (point.x - a.circleCenter.x) / a.circleRadius, y: (point.y - a.circleCenter.y) / a.circleRadius};
    const nB = b.isDiameter
        ? {x: -Math.sin(b.dirAngle), y: Math.cos(b.dirAngle)}
        : {x: (point.x - b.circleCenter.x) / b.circleRadius, y: (point.y - b.circleCenter.y) / b.circleRadius};

    const cosPsi   = Math.min(1, Math.abs(nA.x * nB.x + nA.y * nB.y)),
          angleDeg = Math.round(Math.acos(cosPsi) / DEG_TO_RAD);

    return {
        id  : `${a.id}x${b.id}`,
        aId : a.id,
        bId : b.id,
        unit: point,
        svg : toSvgPoint(point.x, point.y),
        angleDeg
    }
}

/**
 * @summary Computes all valid geodesic arcs and their pairwise interior crossings for a sheet.
 * @param {Object[]} geodesics
 * @returns {{curves: Object[], crossings: Object[]}}
 */
export function analyzeSheet(geodesics = []) {
    const curves    = geodesics.map(computeGeodesic).filter(Boolean),
          crossings = [];

    for (let i = 0; i < curves.length; i++) {
        for (let j = i + 1; j < curves.length; j++) {
            const hit = intersectGeodesics(curves[i], curves[j]);
            if (hit) {
                crossings.push(hit)
            }
        }
    }

    return {curves, crossings}
}

/**
 * @summary Escapes text content for XML/SVG attribute and node safety.
 * @param {String} value
 * @returns {String}
 */
function escapeXml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
}

/**
 * @summary Serializes the current Floor Sheet Poincaré disk into a standalone, theme-colored SVG drawing.
 * @param {Object} data
 * @param {Object[]} data.geodesics Active curve descriptors.
 * @param {Boolean} data.showRings Whether to include hyperbolic distance rings `d = 1, 2, 3`.
 * @param {String} data.title Sheet title metadata.
 * @param {String} [data.note=''] Optional margin note stored as SVG metadata.
 * @param {Object} data.palette Live computed theme CSS colors (`canvas`, `surface`, `ink`, `muted`, `rule`, `accent`, `brand`, `warning`).
 * @returns {String}
 */
export function createSheetSvg({geodesics, note = '', palette, showRings, title}) {
    const {curves, crossings} = analyzeSheet(geodesics),
          ringElements        = showRings
              ? DISTANCE_RINGS.map(d => {
                  const r = fmt(Math.tanh(d / 2) * DISK_RADIUS);
                  return `    <circle cx="${DISK_CENTER}" cy="${DISK_CENTER}" r="${r}" fill="none" stroke="${palette.rule}" stroke-width="1" stroke-dasharray="4 4"/>`
              }).join('\n')
              : '',
          curveElements       = curves.map(curve => {
              const stroke = curve.pinned ? palette.brand : palette.accent;
              return [
                  `    <path data-geodesic="${escapeXml(curve.id)}" d="${curve.path}" fill="none" stroke="${stroke}" stroke-width="${curve.pinned ? '3' : '2.4'}" stroke-linecap="round"/>`,
                  `    <circle cx="${fmt(curve.svgStart.x)}" cy="${fmt(curve.svgStart.y)}" r="4" fill="${stroke}"/>`,
                  `    <circle cx="${fmt(curve.svgEnd.x)}" cy="${fmt(curve.svgEnd.y)}" r="4" fill="${stroke}"/>`
              ].join('\n')
          }).join('\n'),
          crossingElements    = crossings.map(hit =>
              `    <circle data-crossing="${escapeXml(hit.id)}" cx="${fmt(hit.svg.x)}" cy="${fmt(hit.svg.y)}" r="5" fill="${palette.warning}" stroke="${palette.surface}" stroke-width="2"/>`
          ).join('\n');

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}" width="${VIEWBOX_SIZE}" height="${VIEWBOX_SIZE}">`,
        `  <title>${escapeXml(title)}</title>`,
        note ? `  <desc>${escapeXml(note)}</desc>` : null,
        `  <rect width="${VIEWBOX_SIZE}" height="${VIEWBOX_SIZE}" fill="${palette.canvas}"/>`,
        `  <circle cx="${DISK_CENTER}" cy="${DISK_CENTER}" r="${DISK_RADIUS}" fill="${palette.surface}" stroke="${palette.ink}" stroke-width="1.5"/>`,
        ringElements || null,
        `  <g class="geodesics">`,
        curveElements,
        `  </g>`,
        crossings.length ? `  <g class="crossings">\n${crossingElements}\n  </g>` : null,
        `</svg>`,
        ''
    ].filter(Boolean).join('\n')
}
