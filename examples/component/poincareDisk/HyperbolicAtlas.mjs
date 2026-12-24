import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure hyperbolic geometry, `{p, q}` Coxeter tiling, Balanced Forman curvature (`Ric_B`), and exact
 * vertex-disjoint second-road geodesic engine for the dual Poincaré–Klein disk atlas.
 *
 * Every routine lives as a static method on a `Neo.core.Base` class so subclasses and `Neo.overwrites` can
 * extend or instrument individual transforms while keeping the math hermetic for single-thread Playwright tests.
 *
 * @class Neo.examples.component.poincareDisk.HyperbolicAtlas
 * @extends Neo.core.Base
 */
class HyperbolicAtlas extends Base {
    /**
     * Curated hyperbolic Coxeter `{p, q}` tessellation presets covering triangular (`q=3`), square (`q=4`),
     * and girth-5 (`q=5`) dual manifolds.
     * @member {Object[]} presets
     * @static
     */
    static presets = [
        {id: '7-3', label: '{7, 3}', layers: 3, maxTiles: 92,  p: 7, q: 3, summary: 'Heptagonal · triangular dual (Ric_B = -4/7)'},
        {id: '5-4', label: '{5, 4}', layers: 3, maxTiles: 96,  p: 5, q: 4, summary: 'Right-angled pentagons · square dual (Ric_B = -2/5)'},
        {id: '6-4', label: '{6, 4}', layers: 3, maxTiles: 100, p: 6, q: 4, summary: 'Hexagonal hyperbolic · square dual (Ric_B = -2/3)'},
        {id: '4-5', label: '{4, 5}', layers: 4, maxTiles: 104, p: 4, q: 5, summary: 'Order-5 squares · girth-5 dual (Ric_B = -1)'},
        {id: '5-5', label: '{5, 5}', layers: 3, maxTiles: 106, p: 5, q: 5, summary: 'Self-dual pentagons · girth-5 dual (Ric_B = -6/5)'}
    ]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.poincareDisk.HyperbolicAtlas'
         * @protected
         */
        className: 'Neo.examples.component.poincareDisk.HyperbolicAtlas'
    }

    /**
     * @summary Builds an exact hyperbolic `{p, q}` Coxeter tessellation in the Poincaré disk `D` together with
     * its dual adjacency graph via exact hyperbolic circle-inversion reflections.
     * @param {Object} data
     * @param {Number} [data.maxLayers=3] Maximum BFS ring depth around the central tile.
     * @param {Number} [data.maxTiles=96] Hard upper bound on generated tiles.
     * @param {Number} data.p             Number of sides per regular hyperbolic polygon (`>= 3`).
     * @param {Number} data.q             Number of polygons meeting at each vertex (`>= 3`, `(p - 2) * (q - 2) > 4`).
     * @returns {Object} `{p, q, r0, tiles, edges, adj, interiorTiles, defaultSource, defaultTarget}`.
     */
    static buildTiling({maxLayers = 3, maxTiles = 96, p, q}) {
        if (!Number.isInteger(p) || !Number.isInteger(q) || p < 3 || q < 3 || (p - 2) * (q - 2) <= 4) {
            throw new RangeError(`Hyperbolic tiling requires integers p, q >= 3 with (p - 2)(q - 2) > 4; received {${p}, ${q}}`)
        }

        let me       = this,
            piP      = Math.PI / p,
            piQ      = Math.PI / q,
            r0       = Math.sqrt(Math.cos(piP + piQ) / Math.cos(piP - piQ)),
            rootVert = [];

        for (let i = 0; i < p; i++) {
            let angle = (2 * Math.PI * i) / p + piP;
            rootVert.push({x: r0 * Math.cos(angle), y: r0 * Math.sin(angle)})
        }

        let tiles = [{
                center       : {x: 0, y: 0},
                id           : 0,
                kleinVertices: rootVert.map(v => me.poincareToKlein(v)),
                layer        : 0,
                vertices     : rootVert
            }],
            buckets = new Map(),
            edgeSet = new Set(),
            edges   = [],
            adj     = [[]],
            scale   = 2000,
            epsSq   = 1e-6,
            queue   = [0],
            keyOf   = (gx, gy) => `${gx},${gy}`,
            putTile = (center, id) => {
                let key = keyOf(Math.round(center.x * scale), Math.round(center.y * scale));
                if (!buckets.has(key)) {
                    buckets.set(key, [])
                }
                buckets.get(key).push(id)
            },
            findTile = center => {
                let gx = Math.round(center.x * scale),
                    gy = Math.round(center.y * scale);

                for (let dx = -1; dx <= 1; dx++) {
                    for (let dy = -1; dy <= 1; dy++) {
                        let list = buckets.get(keyOf(gx + dx, gy + dy));
                        if (!list) {
                            continue
                        }

                        for (let id of list) {
                            let c   = tiles[id].center,
                                ddx = c.x - center.x,
                                ddy = c.y - center.y;

                            if (ddx * ddx + ddy * ddy < epsSq) {
                                return id
                            }
                        }
                    }
                }

                return -1
            },
            linkEdge = (u, v) => {
                if (u === v) {
                    return
                }

                let a   = u < v ? u : v,
                    b   = u < v ? v : u,
                    key = `${a}:${b}`;

                if (!edgeSet.has(key)) {
                    edgeSet.add(key);
                    edges.push({source: a, target: b});
                    adj[a].push(b);
                    adj[b].push(a)
                }
            };

        putTile(tiles[0].center, 0);

        let head = 0;

        while (head < queue.length) {
            let u    = queue[head++],
                tile = tiles[u];

            for (let i = 0; i < p; i++) {
                let z1     = tile.vertices[i],
                    z2     = tile.vertices[(i + 1) % p],
                    center = me.reflectAcrossGeodesic({z: tile.center, z1, z2}),
                    normSq = center.x * center.x + center.y * center.y;

                if (normSq >= 0.975) {
                    continue
                }

                let neighbor = findTile(center);

                if (neighbor !== -1) {
                    linkEdge(u, neighbor)
                } else if (tile.layer < maxLayers && tiles.length < maxTiles) {
                    let nextVerts = tile.vertices.map(v => me.reflectAcrossGeodesic({z: v, z1, z2})).reverse(),
                        nextId    = tiles.length;

                    tiles.push({
                        center,
                        id           : nextId,
                        kleinVertices: nextVerts.map(v => me.poincareToKlein(v)),
                        layer        : tile.layer + 1,
                        vertices     : nextVerts
                    });
                    adj.push([]);
                    putTile(center, nextId);
                    linkEdge(u, nextId);
                    queue.push(nextId)
                }
            }
        }

        let interiorTiles = new Set();

        for (let id = 0; id < tiles.length; id++) {
            if (adj[id].length === p) {
                interiorTiles.add(id)
            }
        }

        // Choose two diametrically opposite ring-2 tiles as default second-road showcase endpoints
        let defaultSource = 0,
            defaultTarget = Math.min(1, tiles.length - 1),
            ringTwo       = tiles.filter(tile => tile.layer === Math.min(2, maxLayers));

        if (ringTwo.length >= 2) {
            defaultSource = ringTwo[0].id;
            let bestDist = -1;

            for (let candidate of ringTwo) {
                let dist = me.hyperbolicDistance(tiles[defaultSource].center, candidate.center);
                if (dist > bestDist) {
                    bestDist      = dist;
                    defaultTarget = candidate.id
                }
            }
        }

        return {adj, defaultSource, defaultTarget, edges, interiorTiles, p, q, r0, tiles}
    }

    /**
     * @summary Computes exact Topping et al. (2022) Balanced Forman curvature `Ric_B(u, v)` on every active edge
     * of the dual graph and per-tile mean curvature while respecting optional blocked/cut tiles.
     *
     * When `interiorNodes` is supplied (tiles having all `p` neighbours in the uncut atlas), `min`, `max`, `mean`,
     * and `nodeCurvature` aggregate strictly over active edges whose endpoints both belong to `interiorNodes`,
     * leaving boundary/rim tiles as `NaN` so finite-patch truncation never pollutes the hyperbolic plane's
     * bulk curvature while every edge still sees the full active neighborhood (including cuts).
     *
     * @param {Object}           data
     * @param {Set<Number>}      [data.blocked=new Set()] Optional set of cut/removed tile ids.
     * @param {Object[]}         data.edges               Undirected dual edges `{source, target}`.
     * @param {Set<Number>|null} [data.interiorNodes=null] Optional set of full-degree interior tile ids.
     * @param {Number}           data.nodeCount           Total tile count.
     * @returns {Object} `{edgeCurvature: Map<String, Number>, interiorEdgeCount, nodeCurvature: Float64Array, min, max, mean}`.
     */
    static computeBalancedForman({blocked = new Set(), edges, interiorNodes = null, nodeCount}) {
        let activeAdj     = Array.from({length: nodeCount}, () => new Set()),
            activeEdges   = [],
            edgeCurvature = new Map(),
            nodeSums      = new Float64Array(nodeCount),
            nodeCounts    = new Uint32Array(nodeCount),
            nodeCurvature = new Float64Array(nodeCount);

        for (let edge of edges) {
            if (blocked.has(edge.source) || blocked.has(edge.target)) {
                continue
            }

            activeAdj[edge.source].add(edge.target);
            activeAdj[edge.target].add(edge.source);
            activeEdges.push(edge)
        }

        let min   = Infinity,
            max   = -Infinity,
            sum   = 0,
            count = 0;

        for (let {source: i, target: j} of activeEdges) {
            let ni   = activeAdj[i],
                nj   = activeAdj[j],
                di   = ni.size,
                dj   = nj.size,
                dMax = Math.max(di, dj),
                dMin = Math.min(di, dj),
                key  = i < j ? `${i}:${j}` : `${j}:${i}`,
                ric  = 0;

            if (dMin > 1) {
                let triangles = 0,
                    si        = [],
                    sj        = [];

                for (let k of ni) {
                    if (k === j) {
                        continue
                    }

                    if (nj.has(k)) {
                        triangles++
                    } else {
                        si.push(k)
                    }
                }

                for (let w of nj) {
                    if (w !== i && !ni.has(w)) {
                        sj.push(w)
                    }
                }

                let sqI      = 0,
                    sqJ      = 0,
                    gammaMax = 0,
                    sjHits   = new Map();

                for (let k of si) {
                    let nk   = activeAdj[k],
                        hits = 0;

                    for (let w of sj) {
                        if (nk.has(w)) {
                            hits++;
                            sjHits.set(w, (sjHits.get(w) ?? 0) + 1)
                        }
                    }

                    if (hits > 0) {
                        sqI++;
                        if (hits > gammaMax) {
                            gammaMax = hits
                        }
                    }
                }

                for (let hits of sjHits.values()) {
                    sqJ++;
                    if (hits > gammaMax) {
                        gammaMax = hits
                    }
                }

                ric = (2 / di) + (2 / dj) - 2
                    + (2 * triangles) / dMax
                    + triangles / dMin
                    + (gammaMax > 0 ? (sqI + sqJ) / (gammaMax * dMax) : 0)
            }

            edgeCurvature.set(key, ric);

            if (!interiorNodes || (interiorNodes.has(i) && interiorNodes.has(j))) {
                nodeSums[i] += ric;
                nodeSums[j] += ric;
                nodeCounts[i]++;
                nodeCounts[j]++;

                if (ric < min) {
                    min = ric
                }

                if (ric > max) {
                    max = ric
                }

                sum += ric;
                count++
            }
        }

        for (let i = 0; i < nodeCount; i++) {
            nodeCurvature[i] = nodeCounts[i] > 0 ? nodeSums[i] / nodeCounts[i] : interiorNodes ? NaN : 0
        }

        return {
            edgeCurvature,
            interiorEdgeCount: count,
            max              : count > 0 ? max : 0,
            mean             : count > 0 ? sum / count : 0,
            min              : count > 0 ? min : 0,
            nodeCurvature
        }
    }

    /**
     * @summary Computes the globally minimum-total-length pair of internally vertex-disjoint paths `(p1, p2)`
     * between `source` and `target` via exact unit-capacity node-splitting min-cost 2-flow (Suurballe / Menger).
     *
     * The returned pair is ordered so `d1 <= d2` with `stretch = d2 / d1`. Because the pair minimizes combined
     * length `d1 + d2` over all internally vertex-disjoint pairs, `p1` is the shorter member of the optimal
     * pair rather than necessarily a single-path shortest geodesic. When only a single path exists (a topological
     * cut-vertex separates `source` and `target`), returns `p1` with `p2: null` and `stretch: Infinity`.
     *
     * @param {Object}      data
     * @param {Number[][]}  data.adj                 Undirected adjacency list per tile.
     * @param {Set<Number>} [data.blocked=new Set()] Optional set of cut/removed tile ids.
     * @param {Number}      data.nodeCount           Total tile count.
     * @param {Number}      data.source              Start tile id.
     * @param {Number}      data.target              Destination tile id.
     * @returns {Object} `{p1, p2, d1, d2, stretch, reachable}`.
     */
    static findSecondRoad({adj, blocked = new Set(), nodeCount, source, target}) {
        if (source === target || blocked.has(source) || blocked.has(target)) {
            return {
                d1       : 0,
                d2       : null,
                p1       : source === target && !blocked.has(source) ? [source] : null,
                p2       : null,
                reachable: source === target && !blocked.has(source),
                stretch  : null
            }
        }

        // Build unit-capacity vertex-split residual network:
        // in(v) = 2*v, out(v) = 2*v + 1; internal vertex capacity edge in(v) -> out(v) (cap 1, cost 0) for v != s, t.
        let nSplit  = nodeCount * 2,
            graph   = Array.from({length: nSplit}, () => []),
            addEdge = (u, v, cap, cost) => {
                let fwd = {cap, cost, origCap: cap, rev: graph[v].length, to: v},
                    rev = {cap: 0, cost: -cost, origCap: 0, rev: graph[u].length, to: u};

                graph[u].push(fwd);
                graph[v].push(rev)
            };

        for (let v = 0; v < nodeCount; v++) {
            if (blocked.has(v)) {
                continue
            }

            if (v !== source && v !== target) {
                addEdge(2 * v, 2 * v + 1, 1, 0)
            }

            for (let w of adj[v]) {
                if (!blocked.has(w)) {
                    addEdge(2 * v + 1, 2 * w, 1, 1)
                }
            }
        }

        let srcNode = 2 * source + 1,
            dstNode = 2 * target,
            augment = () => {
                let dist    = new Float64Array(nSplit).fill(Infinity),
                    prevV   = new Int32Array(nSplit).fill(-1),
                    prevE   = new Int32Array(nSplit).fill(-1),
                    inQueue = new Uint8Array(nSplit),
                    queue   = [srcNode],
                    head    = 0;

                dist[srcNode]    = 0;
                inQueue[srcNode] = 1;

                while (head < queue.length) {
                    let u = queue[head++];
                    inQueue[u] = 0;

                    for (let idx = 0; idx < graph[u].length; idx++) {
                        let e = graph[u][idx];
                        if (e.cap > 0 && dist[u] + e.cost < dist[e.to]) {
                            dist[e.to]  = dist[u] + e.cost;
                            prevV[e.to] = u;
                            prevE[e.to] = idx;

                            if (!inQueue[e.to]) {
                                inQueue[e.to] = 1;
                                queue.push(e.to)
                            }
                        }
                    }
                }

                if (!Number.isFinite(dist[dstNode])) {
                    return false
                }

                for (let v = dstNode; v !== srcNode; v = prevV[v]) {
                    let u = prevV[v],
                        e = graph[u][prevE[v]];

                    e.cap -= 1;
                    graph[v][e.rev].cap += 1
                }

                return true
            };

        let firstFound = augment();

        if (!firstFound) {
            return {d1: null, d2: null, p1: null, p2: null, reachable: false, stretch: Infinity}
        }

        let secondFound = augment(),
            flowNext    = Array.from({length: nodeCount}, () => []);

        for (let u = 0; u < nodeCount; u++) {
            for (let e of graph[2 * u + 1]) {
                if (e.origCap === 1 && e.cap === 0) {
                    let v = e.to >> 1;
                    flowNext[u].push(v)
                }
            }
        }

        // Cancel opposing 2-cycles (u -> v and v -> u) from residual augmentation
        for (let u = 0; u < nodeCount; u++) {
            for (let i = flowNext[u].length - 1; i >= 0; i--) {
                let v   = flowNext[u][i],
                    rev = flowNext[v].indexOf(u);

                if (rev !== -1) {
                    flowNext[u].splice(i, 1);
                    flowNext[v].splice(rev, 1)
                }
            }
        }

        let paths  = [],
            starts = flowNext[source].slice();

        for (let firstStep of starts) {
            let path  = [source, firstStep],
                curr  = firstStep,
                guard = 0;

            while (curr !== target && guard++ < nodeCount + 2) {
                let next = flowNext[curr].shift();
                if (next === undefined) {
                    break
                }

                path.push(next);
                curr = next
            }

            if (path[path.length - 1] === target) {
                paths.push(path)
            }
        }

        paths.sort((a, b) => a.length - b.length);

        let p1 = paths[0] ?? null,
            p2 = secondFound && paths.length >= 2 ? paths[1] : null,
            d1 = p1 ? p1.length - 1 : null,
            d2 = p2 ? p2.length - 1 : null;

        return {
            d1,
            d2,
            p1,
            p2,
            reachable: Boolean(p1),
            stretch  : p1 && p2 ? d2 / d1 : Infinity
        }
    }

    /**
     * @summary Solves the exact Poincaré-disk geodesic between `z1` and `z2`: either a diameter line segment
     * when collinear with the origin, or the unique circular arc orthogonal to `|z| = 1` (`cx^2 + cy^2 = 1 + r^2`).
     * @param {{x: Number, y: Number}} z1 First point inside the open unit disk.
     * @param {{x: Number, y: Number}} z2 Second point inside the open unit disk.
     * @returns {Object} `{type: 'line', x1, y1, x2, y2}` or `{type: 'arc', cx, cy, r, startAngle, endAngle, ccw}`.
     */
    static geodesicArc(z1, z2) {
        let det = z1.x * z2.y - z1.y * z2.x;

        if (Math.abs(det) < 1e-7) {
            return {type: 'line', x1: z1.x, x2: z2.x, y1: z1.y, y2: z2.y}
        }

        let s1         = (z1.x * z1.x + z1.y * z1.y + 1) * 0.5,
            s2         = (z2.x * z2.x + z2.y * z2.y + 1) * 0.5,
            cx         = (s1 * z2.y - s2 * z1.y) / det,
            cy         = (z1.x * s2 - z2.x * s1) / det,
            r          = Math.sqrt(Math.max(0, cx * cx + cy * cy - 1)),
            startAngle = Math.atan2(z1.y - cy, z1.x - cx),
            endAngle   = Math.atan2(z2.y - cy, z2.x - cx),
            delta      = endAngle - startAngle;

        while (delta > Math.PI) {
            delta -= 2 * Math.PI
        }

        while (delta <= -Math.PI) {
            delta += 2 * Math.PI
        }

        return {ccw: delta < 0, cx, cy, endAngle, r, startAngle, type: 'arc'}
    }

    /**
     * @summary Returns the preset object for a given tiling id (defaults to `'7-3'`).
     * @param {String} id Preset key such as `'7-3'` or `'5-4'`.
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(preset => preset.id === id) || this.presets[0]
    }

    /**
     * @summary Computes the exact hyperbolic distance `d_H(z1, z2) = 2 * artanh(|(z1 - z2) / (1 - conj(z1) * z2)|)`
     * in the Poincaré disk `D`.
     * @param {{x: Number, y: Number}} z1 First point inside `D`.
     * @param {{x: Number, y: Number}} z2 Second point inside `D`.
     * @returns {Number}
     */
    static hyperbolicDistance(z1, z2) {
        let diff   = this.mobiusTranslate(z1, z2),
            radius = Math.min(0.999999999999, Math.hypot(diff.x, diff.y));

        return 2 * Math.atanh(radius)
    }

    /**
     * @summary Maps a point from the Beltrami–Klein disk `K` to the Poincaré disk `D` via
     * `k^-1(w) = w / (1 + sqrt(1 - |w|^2))`.
     * @param {{x: Number, y: Number}} w Point inside `K`.
     * @returns {{x: Number, y: Number}}
     */
    static kleinToPoincare(w) {
        let normSq = Math.min(0.999999999999, w.x * w.x + w.y * w.y),
            denom  = 1 + Math.sqrt(Math.max(0, 1 - normSq));

        return {x: w.x / denom, y: w.y / denom}
    }

    /**
     * @summary Applies an orientation-preserving `PSU(1,1)` isometry `T(z) = exp(i * theta) * (z - a) / (1 - conj(a) * z)`.
     * @param {{x: Number, y: Number}}                     z     Point in `D`.
     * @param {{a: {x: Number, y: Number}, theta: Number}} state Isometry parameters.
     * @returns {{x: Number, y: Number}}
     */
    static mobiusApply(z, state) {
        let translated = this.mobiusTranslate(z, state.a),
            cosT       = Math.cos(state.theta),
            sinT       = Math.sin(state.theta);

        return {
            x: cosT * translated.x - sinT * translated.y,
            y: sinT * translated.x + cosT * translated.y
        }
    }

    /**
     * @summary Applies the exact inverse of {@link #mobiusApply}: `T^-1(w) = (exp(-i * theta) * w + a) / (1 + conj(a) * exp(-i * theta) * w)`.
     * @param {{x: Number, y: Number}}                     w     Transformed point in `D`.
     * @param {{a: {x: Number, y: Number}, theta: Number}} state Isometry parameters.
     * @returns {{x: Number, y: Number}}
     */
    static mobiusApplyInverse(w, state) {
        let cosT = Math.cos(-state.theta),
            sinT = Math.sin(-state.theta),
            rot  = {
                x: cosT * w.x - sinT * w.y,
                y: sinT * w.x + cosT * w.y
            };

        return this.mobiusInverse(rot, state.a)
    }

    /**
     * @summary Composes two `PSU(1,1)` isometries `outer(inner(z))` with exact hyperbolic holonomy rotation.
     * @param {{a: {x: Number, y: Number}, theta: Number}} outer Outer isometry `T_2`.
     * @param {{a: {x: Number, y: Number}, theta: Number}} inner Inner isometry `T_1`.
     * @returns {{a: {x: Number, y: Number}, theta: Number}}
     */
    static mobiusCompose(outer, inner) {
        let c1 = Math.cos(inner.theta),
            s1 = Math.sin(inner.theta),
            a1 = inner.a,
            a2 = outer.a,
            // u = exp(i * theta1) + a2 * conj(a1)
            ux     = c1 + (a2.x * a1.x + a2.y * a1.y),
            uy     = s1 + (a2.y * a1.x - a2.x * a1.y),
            // v = exp(i * theta1) * a1 + a2
            vx     = (c1 * a1.x - s1 * a1.y) + a2.x,
            vy     = (s1 * a1.x + c1 * a1.y) + a2.y,
            uMagSq = ux * ux + uy * uy,
            ax     = (vx * ux + vy * uy) / uMagSq,
            ay     = (vy * ux - vx * uy) / uMagSq,
            norm   = Math.hypot(ax, ay);

        if (norm > 0.995) {
            ax = (ax / norm) * 0.995;
            ay = (ay / norm) * 0.995
        }

        let theta = outer.theta - inner.theta + 2 * Math.atan2(uy, ux);

        while (theta > Math.PI) {
            theta -= 2 * Math.PI
        }

        while (theta <= -Math.PI) {
            theta += 2 * Math.PI
        }

        return {a: {x: ax, y: ay}, theta}
    }

    /**
     * @summary Evaluates the inverse Möbius translation `(w + a) / (1 + conj(a) * w)` sending `0 -> a`.
     * @param {{x: Number, y: Number}} w Point in `D`.
     * @param {{x: Number, y: Number}} a Translation parameter inside `D`.
     * @returns {{x: Number, y: Number}}
     */
    static mobiusInverse(w, a) {
        return this.mobiusTranslate(w, {x: -a.x, y: -a.y})
    }

    /**
     * @summary Evaluates the canonical Möbius translation `(z - a) / (1 - conj(a) * z)` sending `a -> 0`.
     * @param {{x: Number, y: Number}} z Point in `D`.
     * @param {{x: Number, y: Number}} a Translation parameter inside `D`.
     * @returns {{x: Number, y: Number}}
     */
    static mobiusTranslate(z, a) {
        let nx    = z.x - a.x,
            ny    = z.y - a.y,
            dx    = 1 - (a.x * z.x + a.y * z.y),
            dy    = -(a.x * z.y - a.y * z.x),
            denom = dx * dx + dy * dy;

        return {
            x: (nx * dx + ny * dy) / denom,
            y: (ny * dx - nx * dy) / denom
        }
    }

    /**
     * @summary Maps a point from the conformal Poincaré disk `D` to the projective Beltrami–Klein disk `K`
     * via `k(z) = 2z / (1 + |z|^2)`.
     * @param {{x: Number, y: Number}} z Point inside `D`.
     * @returns {{x: Number, y: Number}}
     */
    static poincareToKlein(z) {
        let denom = 1 + z.x * z.x + z.y * z.y;
        return {x: (2 * z.x) / denom, y: (2 * z.y) / denom}
    }

    /**
     * @summary Tests whether a point `pt` lies inside or on the boundary of a convex Beltrami–Klein polygon
     * `vertices` using signed edge cross products (exact because every hyperbolic geodesic is a straight chord in `K`).
     * @param {{x: Number, y: Number}}   pt       Point in Beltrami–Klein coordinates `K`.
     * @param {{x: Number, y: Number}[]} vertices Ordered convex polygon vertices in `K`.
     * @returns {Boolean}
     */
    static pointInKleinPolygon(pt, vertices) {
        let len    = vertices?.length ?? 0,
            hasNeg = false,
            hasPos = false;

        if (len < 3) {
            return false
        }

        for (let i = 0; i < len; i++) {
            let a     = vertices[i],
                b     = vertices[(i + 1) % len],
                cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x);

            if (cross < -1e-12) {
                hasNeg = true
            } else if (cross > 1e-12) {
                hasPos = true
            }

            if (hasNeg && hasPos) {
                return false
            }
        }

        return true
    }

    /**
     * @summary Reflects a point `z` across the hyperbolic geodesic passing through `z1` and `z2` in `D`
     * using exact circle inversion (or line reflection for diameters).
     * @param {Object}                 data
     * @param {{x: Number, y: Number}} data.z  Point to reflect.
     * @param {{x: Number, y: Number}} data.z1 First point on mirror geodesic.
     * @param {{x: Number, y: Number}} data.z2 Second point on mirror geodesic.
     * @returns {{x: Number, y: Number}}
     */
    static reflectAcrossGeodesic({z, z1, z2}) {
        let arc = this.geodesicArc(z1, z2);

        if (arc.type === 'line') {
            let dx  = z2.x - z1.x,
                dy  = z2.y - z1.y,
                len = Math.hypot(dx, dy);

            if (len < 1e-12) {
                return {x: z.x, y: z.y}
            }

            let ux  = dx / len,
                uy  = dy / len,
                dot = z.x * ux + z.y * uy;

            return {x: 2 * dot * ux - z.x, y: 2 * dot * uy - z.y}
        }

        let dx     = z.x - arc.cx,
            dy     = z.y - arc.cy,
            distSq = dx * dx + dy * dy;

        if (distSq < 1e-12) {
            return {x: z.x, y: z.y}
        }

        let scale = (arc.r * arc.r) / distSq;

        return {x: arc.cx + scale * dx, y: arc.cy + scale * dy}
    }
}

export default Neo.setupClass(HyperbolicAtlas);
