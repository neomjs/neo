import PhysicsEngine from './PhysicsEngine.mjs';

const maxSteps = 8;

/** @summary Worst-case point count for a full history plus the two endpoints. */
export const trailCapacity = PhysicsEngine.trailLength * maxSteps + 2;

/**
 * @summary Rounds a body's sampled path with quadratic curves between successive midpoints.
 * A stationary window can report the same position many times. Keep the elapsed time for
 * fading, but skip zero-length edges. Only tight turns need extra points.
 * @param {Object} body
 * @param {Float32Array} path Reusable x, y, relative time triples in drawing order
 * @returns {Number} Number of points written, or zero if the body stayed still
 */
export function traceOrbit({cursor, samples, trail, x, y}, path) {
    if (!samples) {
        return 0
    }

    let index = (cursor + trail.length - samples * 2) % trail.length,
        cx    = trail[index],
        cy    = trail[index + 1],
        count = 1;

    path[0] = cx;
    path[1] = cy;
    path[2] = 0;

    for (let i = 1; i <= samples; i++) {
        index = (index + 2) % trail.length;

        let nx = i === samples ? Math.fround(x) : trail[index],
            ny = i === samples ? Math.fround(y) : trail[index + 1];

        if (nx === cx && ny === cy) {
            continue
        }

        let start = (count - 1) * 3,
            ax    = path[start],
            ay    = path[start + 1],
            time  = path[start + 2],
            bx    = (cx + nx) / 2,
            by    = (cy + ny) / 2,
            end   = (i - .5) / samples,
            bend  = Math.hypot(ax + bx - 2 * cx, ay + by - 2 * cy),
            steps = count === 1 ? 1 : Math.min(maxSteps, Math.max(1, Math.ceil(Math.sqrt(bend))));

        // A drag that doubles back has a real turning point. Rounding through it
        // would shorten both passes and make the tangent vanish at the tip.
        let dot = (cx - ax) * (bx - cx) + (cy - ay) * (by - cy);

        if (dot < 0 && dot < -.95 * Math.hypot(cx - ax, cy - ay) * Math.hypot(bx - cx, by - cy)) {
            path[count * 3]     = cx;
            path[count * 3 + 1] = cy;
            path[count * 3 + 2] = (i - 1) / samples;
            count++;
            steps = 1
        }

        for (let k = 1; k <= steps; k++) {
            let t   = k / steps,
                u   = 1 - t,
                pos = count * 3;

            path[pos]     = u * u * ax + 2 * u * t * cx + t * t * bx;
            path[pos + 1] = u * u * ay + 2 * u * t * cy + t * t * by;
            path[pos + 2] = time + t * (end - time);

            if (path[pos] !== path[pos - 3] || path[pos + 1] !== path[pos - 2]) {
                count++
            }
        }

        cx = nx;
        cy = ny
    }

    if (count === 1) {
        return 0
    }

    path[count * 3]     = cx;
    path[count * 3 + 1] = cy;
    path[count * 3 + 2] = 1;
    return count + 1
}
