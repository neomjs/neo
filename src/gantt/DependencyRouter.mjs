import Base from '../core/Base.mjs';

/**
 * @summary Pure orthogonal SVG path-routing and obstacle-clearance geometry for {@link Neo.gantt.DependencyLayer}.
 * @description Computes rounded orthogonal `M`/`L`/`Q` paths across `FS`, `SS`, `FF`, and `SF` dependency types,
 * picks unobstructed vertical drop lanes around intervening leaf bars and summary brackets, decomposes rounded paths
 * into straight runs, and clips hit-band paths around finish terminal boxes without touching DOM or store state.
 * @class Neo.gantt.DependencyRouter
 * @extends Neo.core.Base
 * @see Neo.gantt.DependencyLayer
 */
class DependencyRouter extends Base {
    /**
     * Horizontal exit/entry stub length in pixels.
     * @member {Number} ARROW_STUB_PX=12
     * @static
     */
    static ARROW_STUB_PX = 12
    /**
     * Maximum corner radius for orthogonal turns in pixels, clamped dynamically to half the shorter adjacent segment.
     * @member {Number} CORNER_RADIUS_PX=4
     * @static
     */
    static CORNER_RADIUS_PX = 4
    /**
     * Clearance outside intermediate bar edges when evaluating candidate vertical drop lanes.
     * @member {Number} OBSTACLE_PAD_PX=2
     * @static
     */
    static OBSTACLE_PAD_PX = 2
    /**
     * Maximum extra horizontal detour tolerated to avoid crossing a summary bracket (soft obstacle).
     * @member {Number} SOFT_BYPASS_MAX_EXTRA_PX=120
     * @static
     */
    static SOFT_BYPASS_MAX_EXTRA_PX = 120

    static config = {
        /**
         * @member {String} className='Neo.gantt.DependencyRouter'
         * @protected
         */
        className: 'Neo.gantt.DependencyRouter'
    }

    /**
     * @summary Connects dependency anchors with a rounded orthogonal SVG path.
     * @description Every interior turn rounds via {@link #formatRoundedPath} so adjacent elbows, overlapping returns,
     * forks, and obstacle-clear bypasses share one visual grammar. When `dropX` is supplied by {@link #chooseDropX},
     * multi-row links drop through that unobstructed vertical lane instead of slicing across intervening bars.
     * @param {Object}  data
     * @param {Object}  [data.depart=null]         Optional bar edge departure, with axis x and signed offset from source row center
     * @param {Number}  [data.dropX=null]          Optional obstacle-clear vertical drop lane in axis pixels
     * @param {Object}  [data.entry=null]          Optional top/bottom entry, with axis x and signed offset from target row center
     * @param {Object}  [data.fork=null]           Optional shared stem, as `{stemX, outX}`
     * @param {Boolean} [data.fromMilestone=false] True when the source is a milestone, whose label stands right of its diamond
     * @param {Number}  data.rowHeight             Row height in pixels
     * @param {Number}  [data.startOffsetY=0]      Vertical offset from the source row center for an SF departure
     * @param {String}  [data.type='FS']           `'FS' | 'SS' | 'FF' | 'SF'`
     * @param {Number}  data.x1                    The link's start x in pixels
     * @param {Number}  data.x2                    The link's end x in pixels
     * @param {Number}  data.y1                    The link's start y in pixels
     * @param {Number}  data.y2                    The link's end y in pixels
     * @returns {String}
     */
    static buildPathD({depart=null, dropX=null, entry=null, fork=null, fromMilestone=false, rowHeight, startOffsetY=0, type='FS', x1, x2, y1, y2}) {
        let stub     = DependencyRouter.ARROW_STUB_PX,
            normType = String(type || 'FS').toUpperCase(),
            round    = value => Math.round(value * 100) / 100,
            r1       = round(x1),
            ry1      = round(y1),
            r2       = round(x2),
            ry2      = round(y2),
            half     = Math.max(1, rowHeight) / 2,
            dir      = ry2 < ry1 ? -1 : 1;

        if (fork) {
            let stemX = round(fork.stemX);
            if (fork.outX !== undefined) {
                let outX = round(fork.outX),
                    jogY = round(ry1 + dir * half);
                return DependencyRouter.formatRoundedPath([[r1, ry1], [outX, ry1], [outX, jogY], [stemX, jogY], [stemX, ry2], [r2, ry2]])
            }
            return DependencyRouter.formatRoundedPath([[r1, ry1], [stemX, ry1], [stemX, ry2], [r2, ry2]])
        }

        if (entry) {
            let turnX = round(entry.x),
                edgeY = round(y2 + entry.offsetY);
            return DependencyRouter.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, edgeY]])
        }

        if (depart) {
            let departX = round(depart.x),
                edgeY   = round(y1 + depart.offsetY),
                inX     = round(x2 - stub),
                laneX   = dropX !== null ? round(dropX) : inX,
                turnY   = round(y1 + Math.sign(depart.offsetY) * half);

            if (laneX <= inX) {
                let pts = departX === laneX
                    ? [[departX, edgeY], [laneX, ry2], [r2, ry2]]
                    : [[departX, edgeY], [departX, turnY], [laneX, turnY], [laneX, ry2], [r2, ry2]];
                return DependencyRouter.formatRoundedPath(pts)
            }
            let tgtY = round(ry2 - dir * half);
            return DependencyRouter.formatRoundedPath([[departX, edgeY], [departX, turnY], [laneX, turnY], [laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2]])
        }

        if (normType === 'SS') {
            let turnX = dropX !== null ? round(dropX) : round(Math.min(r1, r2) - stub);
            return DependencyRouter.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, ry2], [r2, ry2]])
        }

        if (normType === 'FF') {
            let turnX = dropX !== null ? round(dropX) : round(Math.max(r1, r2) + stub);
            return DependencyRouter.formatRoundedPath([[r1, ry1], [turnX, ry1], [turnX, ry2], [r2, ry2]])
        }

        if (normType === 'SF') {
            let outX   = round(r1 - stub),
                inX    = round(r2 + stub),
                laneX  = dropX !== null ? round(dropX) : inX,
                startY = round(y1 + startOffsetY),
                srcY   = round(ry1 + dir * half);

            if (laneX >= inX) {
                return DependencyRouter.formatRoundedPath([[r1, startY], [outX, startY], [outX, srcY], [laneX, srcY], [laneX, ry2], [r2, ry2]])
            }
            let tgtY = round(ry2 - dir * half);
            return DependencyRouter.formatRoundedPath([[r1, startY], [outX, startY], [outX, srcY], [laneX, srcY], [laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2]])
        }

        let outX  = round(r1 + stub),
            inX   = round(r2 - stub),
            laneX = dropX !== null
                ? round(dropX)
                : (!fromMilestone && r2 >= r1 + stub * 2 ? round((r1 + r2) / 2) : inX),
            srcY  = round(ry1 + dir * half),
            tgtY  = round(ry2 - dir * half);

        // When a milestone's target entry stub sits within a couple pixels past `outX`, drop straight down at `outX`
        // instead of emitting a tiny stair-step jog at the row boundary (still clear of the milestone label to the right).
        if (fromMilestone && dropX === null && laneX >= outX && laneX - outX < DependencyRouter.CORNER_RADIUS_PX * 2) {
            laneX = outX
        }

        let pts = laneX === outX || (!fromMilestone && laneX >= outX)
            ? [[r1, ry1], [laneX, ry1]]
            : [[r1, ry1], [outX, ry1], [outX, srcY], [laneX, srcY]];

        if (laneX <= inX) {
            pts.push([laneX, ry2], [r2, ry2])
        } else {
            pts.push([laneX, tgtY], [inX, tgtY], [inX, ry2], [r2, ry2])
        }

        return DependencyRouter.formatRoundedPath(pts)
    }

    /**
     * @summary Picks the shortest unobstructed vertical drop lane for a multi-row link.
     * @description Prefers `preferredX` or an open forward corridor when clear of intermediate leaf bars and summary
     * brackets, then tries `fallbackX` (typically `inX`), and otherwise bypasses the blocking bar cluster left or right
     * by minimum detour cost. Avoids summary brackets (`soft`) whenever doing so costs no more than
     * {@link #SOFT_BYPASS_MAX_EXTRA_PX} beyond the leaf-only bypass.
     * @param {Object}   data
     * @param {Number}   [data.corridorMax=null] Optional forward corridor upper x bound
     * @param {Number}   [data.corridorMin=null] Optional forward corridor lower x bound
     * @param {Number}   [data.fallbackX=null]   Optional secondary preferred lane (e.g. target entry stub)
     * @param {Object[]} data.hard               Intermediate leaf-bar and milestone intervals `{left, right}`
     * @param {Number}   data.preferredX         Default vertical drop coordinate in axis pixels
     * @param {Object[]} data.soft               Intermediate summary-bracket intervals `{left, right}`
     * @param {Number}   data.x1                 Source anchor x in pixels
     * @param {Number}   data.x2                 Target anchor x in pixels
     * @returns {Number} Chosen drop x coordinate in axis pixels
     */
    static chooseDropX({corridorMax=null, corridorMin=null, fallbackX=null, hard, preferredX, soft, x1, x2}) {
        if (!hard.length && !soft.length) {
            return preferredX
        }

        let stub    = DependencyRouter.ARROW_STUB_PX,
            pad     = DependencyRouter.OBSTACLE_PAD_PX,
            all     = [...hard, ...soft],
            isClear = (x, boxes) => !boxes.some(box => x > box.left - pad && x < box.right + pad),
            cost    = x => Math.abs(x - x1) + Math.abs(x - x2),
            bypass  = (seedX, boxes) => {
                if (isClear(seedX, boxes)) return seedX;

                let leftX  = seedX,
                    rightX = seedX;

                for (let step = 0; step < boxes.length + 1; step++) {
                    let hit = boxes.find(box => leftX > box.left - pad && leftX < box.right + pad);
                    if (!hit) break;
                    leftX = hit.left - stub
                }

                for (let step = 0; step < boxes.length + 1; step++) {
                    let hit = boxes.find(box => rightX > box.left - pad && rightX < box.right + pad);
                    if (!hit) break;
                    rightX = hit.right + stub
                }

                if (leftX < 2) return rightX;

                return cost(leftX) <= cost(rightX) ? leftX : rightX
            };

        if (isClear(preferredX, all)) {
            return preferredX
        }

        if (corridorMin !== null && corridorMax !== null && corridorMax >= corridorMin) {
            let candidates = [preferredX];

            for (let box of all) {
                if (box.right >= corridorMin - pad && box.left <= corridorMax + pad) {
                    if (box.left - stub >= corridorMin && box.left - stub <= corridorMax) candidates.push(box.left - stub);
                    if (box.right + stub >= corridorMin && box.right + stub <= corridorMax) candidates.push(box.right + stub)
                }
            }

            let bestAll = candidates.filter(x => isClear(x, all)).sort((a, b) => Math.abs(a - preferredX) - Math.abs(b - preferredX))[0];
            if (bestAll !== undefined) return bestAll
        }

        if (fallbackX !== null && isClear(fallbackX, all)) {
            return fallbackX
        }

        let hardCandidate = bypass(preferredX, hard),
            allCandidate  = bypass(preferredX, all);

        if (fallbackX !== null && isClear(fallbackX, hard) && cost(fallbackX) < cost(hardCandidate)) {
            hardCandidate = fallbackX
        }

        if (cost(allCandidate) <= cost(hardCandidate) + DependencyRouter.SOFT_BYPASS_MAX_EXTRA_PX) {
            return allCandidate
        }

        return hardCandidate
    }

    /**
     * @summary Leaves the parts of a route out where a band of `pad` pixels on each side of it would enter one of
     * the boxes, as straight runs (see {@link #pathPoints}). A run grows the boxes across its course only: a butt-capped
     * band does not reach beyond the ends of its run.
     * @param {Object}   data
     * @param {Object[]} data.boxes   Boxes as `{x0, y0, x1, y1}`
     * @param {String}   data.d       An `M`, `L` and `Q` path from {@link #buildPathD}
     * @param {Number}   [data.pad=0] Half the band's width
     * @returns {String|null} The remaining runs, one subpath per stretch, or `null` when the boxes cover the route
     */
    static clipPathD({boxes, d, pad=0}) {
        let points = DependencyRouter.pathPoints(d),
            parts  = [],
            round  = value => Math.round(value * 100) / 100,
            last   = null;

        for (let n = 1; n < points.length; n++) {
            let [ax, ay] = points[n - 1],
                [bx, by] = points[n],
                dx       = bx - ax,
                dy       = by - ay,
                padX     = dx === 0 || dy !== 0 ? pad : 0,
                padY     = dy === 0 || dx !== 0 ? pad : 0,
                // The stretch of this run inside each box, as fractions of the run (Liang-Barsky)
                inside   = boxes.map(box => {
                    let x0 = box.x0 - padX, x1 = box.x1 + padX, y0 = box.y0 - padY, y1 = box.y1 + padY,
                        t0 = 0, t1 = 1;
                    for (let [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
                        if (p === 0) { if (q < 0) return null; continue }
                        if (p < 0) t0 = Math.max(t0, q / p);
                        else       t1 = Math.min(t1, q / p)
                    }
                    return t0 < t1 ? [t0, t1] : null
                }).filter(Boolean).sort((a, b) => a[0] - b[0]),
                from     = 0;

            for (let [t0, t1] of [...inside, [1, 1]]) {
                if (t0 > from) {
                    let start = [round(ax + dx * from), round(ay + dy * from)],
                        end   = [round(ax + dx * t0),   round(ay + dy * t0)];

                    if (!last || last[0] !== start[0] || last[1] !== start[1]) parts.push(`M ${start[0]} ${start[1]}`);
                    parts.push(`L ${end[0]} ${end[1]}`);
                    last = end
                }
                from = Math.max(from, t1)
            }
        }

        return parts.length ? parts.join(' ') : null
    }

    /**
     * @summary Formats an orthogonal polyline as an SVG `M`/`L`/`Q` path with dynamically clamped corner rounding.
     * @param {Number[][]} points                                      Ordered `[x, y]` vertices
     * @param {Number}     [radius=DependencyRouter.CORNER_RADIUS_PX]  Maximum corner radius in pixels
     * @returns {String}
     */
    static formatRoundedPath(points, radius=DependencyRouter.CORNER_RADIUS_PX) {
        let round = value => Math.round(value * 100) / 100,
            dedup = [];

        for (let pt of points) {
            if (!dedup.length || Math.hypot(pt[0] - dedup[dedup.length - 1][0], pt[1] - dedup[dedup.length - 1][1]) > 0.05) {
                dedup.push(pt)
            }
        }

        if (dedup.length < 2) {
            return dedup.length ? `M ${round(dedup[0][0])} ${round(dedup[0][1])}` : ''
        }

        let clean = [dedup[0]];
        for (let i = 1; i < dedup.length - 1; i++) {
            let a    = clean[clean.length - 1],
                b    = dedup[i],
                c    = dedup[i + 1],
                colX = Math.abs(a[0] - b[0]) < 0.05 && Math.abs(b[0] - c[0]) < 0.05,
                colY = Math.abs(a[1] - b[1]) < 0.05 && Math.abs(b[1] - c[1]) < 0.05;
            if (!colX && !colY) clean.push(b)
        }
        clean.push(dedup[dedup.length - 1]);

        let out = [`M ${round(clean[0][0])} ${round(clean[0][1])}`];

        for (let i = 1; i < clean.length - 1; i++) {
            let p0   = clean[i - 1],
                p1   = clean[i],
                p2   = clean[i + 1],
                dx1  = p1[0] - p0[0],
                dy1  = p1[1] - p0[1],
                len1 = Math.hypot(dx1, dy1),
                dx2  = p2[0] - p1[0],
                dy2  = p2[1] - p1[1],
                len2 = Math.hypot(dx2, dy2),
                r    = Math.min(radius, len1 / 2, len2 / 2);

            if (r < 0.5) {
                out.push(`L ${round(p1[0])} ${round(p1[1])}`)
            } else {
                let ax = round(p1[0] - (dx1 / len1) * r),
                    ay = round(p1[1] - (dy1 / len1) * r),
                    bx = round(p1[0] + (dx2 / len2) * r),
                    by = round(p1[1] + (dy2 / len2) * r);
                out.push(`L ${ax} ${ay} Q ${round(p1[0])} ${round(p1[1])} ${bx} ${by}`)
            }
        }

        let last = clean[clean.length - 1];
        out.push(`L ${round(last[0])} ${round(last[1])}`);
        return out.join(' ')
    }

    /**
     * @summary The corners of a route, as straight runs: a rounded corner becomes the two runs through its control
     * point, at most a pixel off the curve.
     * @param {String} d An `M`, `L` and `Q` path from {@link #buildPathD}
     * @returns {Number[][]} The points as `[x, y]`
     */
    static pathPoints(d) {
        let tokens = d.trim().split(/\s+/),
            points = [],
            i      = 0;

        while (i < tokens.length) {
            let count = tokens[i] === 'Q' ? 2 : 1;
            for (let n = 0; n < count; n++) points.push([Number(tokens[i + 1 + n * 2]), Number(tokens[i + 2 + n * 2])]);
            i += 1 + count * 2
        }

        return points
    }
}

export default Neo.setupClass(DependencyRouter);
