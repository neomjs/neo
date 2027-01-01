import Base               from './Base.mjs';
import {exportPosterBlob} from '../util/canvas/PosterExport.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * The one program. A vertex carries its position, colour, size and birth. The size is the point's diameter in
 * drawing-buffer pixels at the camera's target, scaled by the surface, raised to the near look's floor, and
 * shrinking with depth relative to the camera distance, so a far node reads far at any scene scale. Every
 * fragment fades a little with that relative depth. A node's focus pair says whether it was dimmed and whether it
 * is to be: the focus share eases between the two, and a dimmed node keeps `uDim` of its opacity, so focus changes
 * brightness, never hue. A vertex array without the pair reads `0, 0`: never dimmed. A birth after `uTime`
 * makes `vAlive` `0`, which the fragment discards, so the GPU hides a node without an upload and a line with
 * either end unborn; a vertex array without births reads `0` and is always there. The output is premultiplied,
 * which an `alpha: true` canvas composites onto its ground.
 * @type {Object}
 */
const SHADERS = {
    vertex: `#version 300 es
layout(location = 0) in vec3  aPos;
layout(location = 1) in vec3  aCol;
layout(location = 2) in float aSize;
layout(location = 3) in vec2  aFocus;
layout(location = 4) in highp float aBirth;
uniform mat4  uMvp;
uniform float uDim;
uniform float uDist;
uniform float uFloor;
uniform float uFocus;
uniform float uScale;
uniform highp float uTime;
out vec3  vCol;
out float vDepth;
out float vKeep;
out highp float vAlive;
void main() {
    gl_Position  = uMvp * vec4(aPos, 1.0);
    vDepth       = gl_Position.w / uDist;
    gl_PointSize = max(aSize * uScale, uFloor) / max(vDepth, 0.1);
    vCol         = aCol;
    vKeep        = mix(1.0, uDim, mix(aFocus.x, aFocus.y, uFocus));
    // an edge interpolates both ends, so one unborn end drops the whole line
    vAlive       = aBirth <= uTime ? 1.0 : 0.0;
}`,
    fragment: `#version 300 es
precision mediump float;
in vec3  vCol;
in float vDepth;
in float vKeep;
in highp float vAlive;
uniform float uAlpha;
uniform float uRound;
out vec4 outColor;
void main() {
    if (vAlive < 1.0) discard;
    float edge = 1.0;
    if (uRound > 0.5) {
        vec2  d  = gl_PointCoord - 0.5;
        float d2 = dot(d, d);
        if (d2 > 0.25) discard;
        edge = smoothstep(0.25, 0.16, d2);
    }
    float alpha = uAlpha * vKeep * edge * clamp(1.6 - vDepth * 0.7, 0.4, 1.0);
    outColor = vec4(vCol * alpha, alpha);
}`
};

/**
 * The label program: screen-aligned quads that the CPU places in clip space each frame, sampling a label atlas,
 * whose texels are premultiplied, at an opacity.
 * @type {Object}
 */
const labelShaders = {
    vertex: `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv         = aUv;
}`,
    fragment: `#version 300 es
precision mediump float;
in vec2 vUv;
uniform float     uAlpha;
uniform sampler2D uAtlas;
out vec4 outColor;
void main() {
    outColor = texture(uAtlas, vUv) * uAlpha;
}`
};

/**
 * @summary A WebGL2 graph scene on the canvas worker: nodes as round points, edges as lines, and paths as
 * line strips beaded into ribbons (WebGL draws a line one pixel wide). The App Worker sends typed arrays
 * with the colours and sizes already chosen, so the renderer holds no colours of its own; a subclass that
 * derives its scene from product state converts it and calls `setScene`.
 *
 * A frame is owed only to a change — a scene, the surface, the theme, the camera — never to a clock: idle,
 * the worker draws nothing. The orbit camera frames the scene's bounding sphere until the pointer takes it:
 * a primary-button drag orbits, the wheel zooms toward the pointer, and `pick` answers which node lies under a
 * position. The drawing buffer follows the size message's `devicePixelRatio`. A lost context keeps the scene and
 * draws it again once the context is restored.
 *
 * A drag with the secondary or the middle button, or with Shift and the primary one, pans (`panButtons`): what
 * was grabbed, a node, a cluster's centroid or the empty ground, stays under the pointer. The browser's context menu
 * belongs to the main thread, so a host opts in there: `'data-neo-secondary-drag': 'true'` on its canvas node keeps
 * the menu closed after a secondary drag that moved, and leaves it to a click that did not. Where the browser opens
 * the menu on the press, before any movement, the menu wins and the other two gestures pan.
 *
 * A scene that carries `clusters` draws through a foveated level of detail (`lod`): far away, one centroid per
 * cluster and one bundle line per connected cluster pair; closer, every node with the bundles; near, also the
 * own edges of the clusters nearest the camera's target. The edges are uploaded once, grouped by cluster, so a level
 * only chooses draw ranges. A graph of 100k nodes and a million edges stays interactive this way, where drawing
 * every edge is bound by the pixels it fills.
 *
 * A scene can name nodes to label. Each text is drawn once into an atlas texture at the drawing buffer's pixel
 * ratio. Every frame then places the labels in the scene's order and leaves out any that is behind the camera,
 * off the surface or over a label already placed. It draws at most `labelStyle.max` of them above everything
 * else, each just above the point it names, so the label never hides its node: at the far level, that point is
 * its node's cluster centroid, the one the frame draws. `flyTo` eases the camera to a node, and the pointer taking
 * the camera ends the flight.
 *
 * Closer than `lod.near`, the near look (`nearStyle`) draws every node at least `floor` CSS pixels wide at the
 * camera's target, and a scene that carries `names` also names the nodes nearest the target, after its own labels
 * and within the same `labelStyle.max`. A name is drawn into a second atlas of fixed cells when a frame first places
 * it, into the cell drawn longest ago once all are taken. Both arrive across a band of the wheel's travel, so the
 * level comes in as a morph, not a pop.
 *
 * `setFocus` brings nodes forward: the named nodes and their neighbours within a depth, or the shortest path between
 * two nodes, found by a breadth-first search over the scene's edges in this worker. The rest keeps `focusStyle.dim`
 * of its opacity, eased over `focusStyle.duration`, and the names in focus place before the others. The colours stay
 * the scene's own. A new scene keeps the focus and searches it again.
 *
 * A scene that carries `births` knows when each node appeared. `setTime` shows the scene as of a moment in the
 * scene's own birth unit, or `null` for every node, easing there over a duration (`prefers-reduced-motion` jumps):
 * a node born after it is hidden, an edge needs both ends, a path leg appears leg by leg and a cluster appears with
 * its first node. On the GPU the birth is one more vertex attribute and the moment one uniform, so winding through
 * a 100k-node scene uploads nothing. `pick`, labels and the stats read the same moment.
 *
 * Extend it with `singleton: true` and a `className` of your own. The camera math is static, so a test
 * reaches it without a GL context and a subclass can replace it; `normalizeScene` is the seam for a
 * subclass that accepts a scene of its own shape.
 *
 * @class Neo.canvas.GraphScene
 * @extends Neo.canvas.Base
 */
class GraphScene extends Base {
    static config = {
        /**
         * @member {String} className='Neo.canvas.GraphScene'
         * @protected
         */
        className: 'Neo.canvas.GraphScene',
        /**
         * A transparent, premultiplied surface: the host's ground shows through the cleared canvas.
         * @member {Object} contextAttributes={alpha: true, antialias: false, powerPreference: 'high-performance', premultipliedAlpha: true}
         */
        contextAttributes: {alpha: true, antialias: false, powerPreference: 'high-performance', premultipliedAlpha: true},
        /**
         * @member {String} contextType='webgl2'
         */
        contextType: 'webgl2',
        /**
         * The camera's framing: the share of the surface's tighter axis the scene's bounding sphere fills.
         * @member {Number} fill=0.86
         */
        fill: 0.86,
        /**
         * Where `flyTo` takes the camera unless the call says otherwise: `distance` as a multiple of the fitted
         * distance, held within `zoom`, and `duration` in milliseconds.
         * @member {Object} flight={distance: 0.5, duration: 300}
         */
        flight: {distance: 0.5, duration: 300},
        /**
         * The nodes in front: `{depth = 1, nodes}` brings the nodes and everything within `depth` edges of them
         * forward, `{path: [from, to]}` the shortest path between two nodes. `null` draws every node alike. Set it
         * through {@link #setFocus}, which answers the nodes in focus.
         * @member {Object|null} focus_=null
         * @reactive
         */
        focus_: null,
        /**
         * The look of a focus: the share of its opacity a node out of focus keeps, `dim`, and the milliseconds a
         * change of focus eases over, `duration`.
         * @member {Object} focusStyle={dim: 0.15, duration: 200}
         */
        focusStyle: {dim: 0.15, duration: 200},
        /**
         * The vertical field of view in radians.
         * @member {Number} fov=0.9
         */
        fov: 0.9,
        /**
         * The look of a scene's labels, in CSS pixels: the font's `family` and `weight`, the `size` a label
         * without its own takes, the `outline` stroked under each text, the `gap` two placed labels keep, the
         * `lift` between the point a label names and the label's lower edge, so the label never hides that point,
         * and the most labels a frame draws, `max`.
         * @member {Object} labelStyle={family: 'system-ui, sans-serif', gap: 4, lift: 6, max: 30, outline: 3, size: 12, weight: 600}
         */
        labelStyle: {family: 'system-ui, sans-serif', gap: 4, lift: 6, max: 30, outline: 3, size: 12, weight: 600},
        /**
         * The foveated level of detail of a scene that carries `clusters`, by the camera distance as a multiple
         * of the fitted distance. At `far` and beyond: the cluster centroids and one bundle line per connected
         * cluster pair. Below `near`: every node, the bundles, and the own edges of the `nearClusters` clusters
         * nearest the camera's target. Between the two: every node and the bundles. A scene without `clusters` draws every
         * edge at every distance.
         * @member {Object} lod={far: 0.8, near: 0.55, nearClusters: 6}
         */
        lod: {far: 0.8, near: 0.55, nearClusters: 6},
        /**
         * A level that overrides the camera's for a clustered scene: `'full'` draws every edge, `'far'`, `'mid'`
         * and `'near'` as `lod` describes them. `null` follows the camera.
         * @member {String|null} lodLevel_=null
         * @reactive
         */
        lodLevel_: null,
        /**
         * The near look of any scene, by the camera distance as `lod` measures it. Closer than `lod.near`, a node
         * draws at least `floor` CSS pixels wide at the camera's target (`0` keeps the sizes the scene sends), and
         * the scene's `names` name the nodes nearest the target, from the `candidates` nearest, each name at most
         * `width` CSS pixels wide. Both fade in from `fade` times `lod.near` down to `lod.near`.
         * @member {Object} nearStyle={candidates: 120, fade: 1.25, floor: 0, width: 240}
         */
        nearStyle: {candidates: 120, fade: 1.25, floor: 0, width: 240},
        /**
         * Radians the camera turns per CSS pixel of a primary-button drag.
         * @member {Number} orbitSpeed=0.006
         */
        orbitSpeed: 0.006,
        /**
         * @summary Button masks for pan, and whether Shift with the primary button pans. A browser may open its
         * native context menu before a secondary drag moves; Shift-primary and middle-button drags remain available.
         * @member {Object} panButtons={buttons: 6, shiftPrimary: true}
         */
        panButtons: {buttons: 6, shiftPrimary: true},
        /**
         * How far from a node's projected centre `pick` still answers, in CSS pixels.
         * @member {Number} pickRadius=14
         */
        pickRadius: 14,
        /**
         * Remote method access: the base's lifecycle set plus the scene entry, `pick`, `flyTo`, `setFocus`, `setTime`
         * and the stats.
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'flyTo',
                'frameScene',
                'getStats',
                'initGraph',
                'pause',
                'pick',
                'resume',
                'setFocus',
                'setScene',
                'setTheme',
                'setTime',
                'setView',
                'toBlob',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * The look, drawn in this order: edges, path lines, path beads, nodes. The alphas are opacities;
         * `beadSize` is in the unit of the scene's node sizes, and each path leg carries `beadsPerLeg` beads
         * coloured between its two nodes.
         * @member {Object} sceneStyle={beadAlpha: 0.55, beadSize: 24, beadsPerLeg: 18, edgeAlpha: 0.4, nodeAlpha: 0.95, pathAlpha: 0.9}
         */
        sceneStyle: {beadAlpha: 0.55, beadSize: 24, beadsPerLeg: 18, edgeAlpha: 0.4, nodeAlpha: 0.95, pathAlpha: 0.9},
        /**
         * The moment the scene is shown as of, or `null` to show every node. A node whose birth lies after it is
         * hidden, an edge needs both ends, a path leg appears leg by leg and a cluster appears with its first node.
         * Set it through {@link #setTime}, which can ease there.
         * @member {Number|null} time_=null
         * @reactive
         */
        time_: null,
        /**
         * @summary Full picture dimensions and the canvas's top-left offset in CSS pixels, or null to fit the canvas.
         * @member {Object|null} view_=null
         * @reactive
         */
        view_: null,
        /**
         * The wheel's range as multiples of the fitted distance, and the zoom per wheel delta unit.
         * @member {Object} zoom={max: 3.75, min: 0.5, speed: 0.0015}
         */
        zoom: {max: 3.75, min: 0.5, speed: 0.0015},
        /**
         * The wheel zooms toward the pointer: the point of the target's depth plane under it keeps its place on
         * the surface ({@link Neo.canvas.GraphScene.zoomTarget}). `false` zooms toward the target, wherever the
         * pointer is.
         * @member {Boolean} zoomToPointer=true
         */
        zoomToPointer: true
    }

    /**
     * @summary The sphere around the positions' bounding box: its centre and the largest distance from it.
     * An empty scene gets a unit radius, so a camera still has a distance to fit.
     * @param {Float32Array} positions `x, y, z` per node
     * @returns {{center: Number[], radius: Number}}
     */
    static boundingSphere(positions) {
        let count = positions.length / 3;

        if (count === 0) {
            return {center: [0, 0, 0], radius: 1}
        }

        let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];

        for (let i = 0; i < count; i++) {
            for (let axis = 0; axis < 3; axis++) {
                let value = positions[i * 3 + axis];

                min[axis] = Math.min(min[axis], value);
                max[axis] = Math.max(max[axis], value)
            }
        }

        let center = [0, 1, 2].map(axis => (min[axis] + max[axis]) / 2);
        let radius = 0;

        for (let i = 0; i < count; i++) {
            radius = Math.max(radius, Math.hypot(positions[i * 3] - center[0], positions[i * 3 + 1] - center[1], positions[i * 3 + 2] - center[2]))
        }

        return {center, radius: radius || 1}
    }

    /**
     * @summary The level-of-detail geometry of a clustered scene, derived once per scene. Clusters are indexed
     * densely in first-seen order. Each cluster gets one centroid: the mean position and colour of its
     * members, and a size that grows slowly with their number. The edges are re-ordered so each cluster's own
     * edges form one contiguous range, followed by the edges between clusters, which also collapse into one
     * bundle per connected cluster pair. A cluster's birth is its earliest member's.
     * @param {Object} scene
     * @param {Float32Array|null} [scene.births=null] One per node, relative to the scene's earliest birth
     * @param {Uint32Array} scene.clusters One cluster id per node
     * @param {Float32Array} scene.colors `r, g, b` per node
     * @param {Uint32Array} scene.edges Node index pairs
     * @param {Float32Array} scene.positions `x, y, z` per node
     * @param {Float32Array} scene.sizes One per node
     * @returns {Object} `{births, bundles, centroids, clusterOf, colors, count, edges, ids, ranges, sizes, weights}`:
     * `ids` maps a dense index back to its cluster id and `clusterOf` each node to its dense index, `ranges` holds
     * a `start, count` pair of edge indices per cluster, `bundles` holds centroid index pairs and `weights` the
     * number of edges each bundle stands for; `births` is one per cluster, `null` without scene births
     */
    static clusterScene({births = null, clusters, colors, edges, positions, sizes}) {
        let
            nodes     = clusters.length,
            dense     = new Map(),
            clusterOf = new Uint32Array(nodes);

        for (let i = 0; i < nodes; i++) {
            let index = dense.get(clusters[i]);

            if (index === undefined) {
                index = dense.size;
                dense.set(clusters[i], index)
            }

            clusterOf[i] = index
        }

        let
            count        = dense.size,
            members      = new Uint32Array(count),
            centroids    = new Float32Array(count * 3),
            tones        = new Float32Array(count * 3),
            sizeSums     = new Float32Array(count),
            spans        = new Float32Array(count),
            clusterBirth = births ? new Float32Array(count).fill(Infinity) : null,
            own          = new Uint32Array(count),
            bundleOf     = new Map(),
            pairs        = edges.length / 2;

        for (let i = 0; i < nodes; i++) {
            let cluster = clusterOf[i];

            members[cluster]++;
            sizeSums[cluster] += sizes[i];

            if (clusterBirth) {
                clusterBirth[cluster] = Math.min(clusterBirth[cluster], births[i])
            }

            for (let axis = 0; axis < 3; axis++) {
                centroids[cluster * 3 + axis] += positions[i * 3 + axis];
                tones[cluster * 3 + axis]     += colors[i * 3 + axis]
            }
        }

        for (let cluster = 0; cluster < count; cluster++) {
            for (let axis = 0; axis < 3; axis++) {
                centroids[cluster * 3 + axis] /= members[cluster];
                tones[cluster * 3 + axis]     /= members[cluster]
            }

            spans[cluster] = sizeSums[cluster] / members[cluster] * Math.sqrt(1 + Math.log2(members[cluster]))
        }

        for (let pair = 0; pair < pairs; pair++) {
            let a = clusterOf[edges[pair * 2]], b = clusterOf[edges[pair * 2 + 1]];

            if (a === b) {
                own[a]++
            } else {
                let key = a < b ? a * count + b : b * count + a;

                bundleOf.set(key, (bundleOf.get(key) || 0) + 1)
            }
        }

        let
            ranges  = new Uint32Array(count * 2),
            cursors = new Uint32Array(count),
            ordered = new Uint32Array(edges.length),
            bundles = new Uint32Array(bundleOf.size * 2),
            weights = new Uint32Array(bundleOf.size);
        let start = 0, bundle = 0;

        for (let cluster = 0; cluster < count; cluster++) {
            ranges[cluster * 2]     = cursors[cluster] = start;
            ranges[cluster * 2 + 1] = own[cluster] * 2;
            start                  += own[cluster] * 2
        }

        for (let pair = 0; pair < pairs; pair++) {
            let u = edges[pair * 2], v = edges[pair * 2 + 1], a = clusterOf[u], b = clusterOf[v];

            if (a === b) {
                ordered[cursors[a]++] = u;
                ordered[cursors[a]++] = v
            } else {
                ordered[start++] = u;
                ordered[start++] = v
            }
        }

        for (const [key, weight] of bundleOf) {
            bundles[bundle * 2]     = Math.floor(key / count);
            bundles[bundle * 2 + 1] = key % count;
            weights[bundle++]       = weight
        }

        return {births: clusterBirth, bundles, centroids, clusterOf, colors: tones, count, edges: ordered, ids: [...dense.keys()], members, ranges, sizes: spans, weights}
    }

    /**
     * @summary Every node's neighbours in compressed rows, derived once per scene for the focus searches. An edge
     * counts from both ends, so a search follows it either way.
     * @param {Object} options
     * @param {Number} options.count The nodes
     * @param {Uint32Array} options.edges Node index pairs
     * @returns {{offsets: Uint32Array, targets: Uint32Array}} node `i`'s neighbours lie in `targets` from `offsets[i]`
     * up to `offsets[i + 1]`
     */
    static adjacency({count, edges}) {
        let offsets = new Uint32Array(count + 1), targets = new Uint32Array(edges.length);

        for (let i = 0; i < edges.length; i++) {
            offsets[edges[i] + 1]++
        }

        for (let node = 0; node < count; node++) {
            offsets[node + 1] += offsets[node]
        }

        let cursors = offsets.slice(0, count);

        for (let i = 0; i < edges.length; i += 2) {
            let u = edges[i], v = edges[i + 1];

            targets[cursors[u]++] = v;
            targets[cursors[v]++] = u
        }

        return {offsets, targets}
    }

    /**
     * @summary The nodes within `depth` edges of the given ones, found breadth first: the given nodes, then their
     * neighbours, then theirs. An index the graph lacks is left out.
     * @param {Object} options
     * @param {Object} options.adjacency The graph ({@link Neo.canvas.GraphScene.adjacency})
     * @param {Number} [options.depth=1] The most edges between a given node and one in the answer
     * @param {Number[]|Uint32Array} options.nodes
     * @returns {Uint32Array} Node indices, nearer rings first
     */
    static neighbourhood({adjacency: {offsets, targets}, depth = 1, nodes}) {
        let count = offsets.length - 1, seen = new Uint8Array(count), queue = new Uint32Array(count), end = 0;

        for (const node of nodes) {
            if (Number.isInteger(node) && node >= 0 && node < count && !seen[node]) {
                seen[node]   = 1;
                queue[end++] = node
            }
        }

        for (let ring = 0, start = 0; ring < depth && start < end; ring++) {
            for (let stop = end; start < stop; start++) {
                let node = queue[start];

                for (let i = offsets[node]; i < offsets[node + 1]; i++) {
                    let next = targets[i];

                    if (!seen[next]) {
                        seen[next]   = 1;
                        queue[end++] = next
                    }
                }
            }
        }

        return queue.slice(0, end)
    }

    /**
     * @summary Samples a per-node array along every path leg, as the beads sit: `beadsPerLeg` beads a leg, each
     * between the leg's two nodes at the middle of its share of the leg.
     * @param {Object} options
     * @param {Number} options.beadsPerLeg
     * @param {Uint32Array[]} options.paths Node index sequences
     * @param {Float32Array} options.values `width` values per node
     * @param {Number} options.width
     * @returns {Float32Array} `width` values per bead, leg by leg
     */
    static sampleLegs({beadsPerLeg, paths, values, width}) {
        let
            legs    = paths.reduce((sum, path) => sum + Math.max(0, path.length - 1), 0),
            samples = new Float32Array(legs * beadsPerLeg * width),
            at      = 0;

        paths.forEach(path => {
            for (let leg = 0; leg < path.length - 1; leg++) {
                let a = path[leg] * width, b = path[leg + 1] * width;

                for (let k = 0; k < beadsPerLeg; k++) {
                    let t = (k + 0.5) / beadsPerLeg;

                    for (let i = 0; i < width; i++) {
                        samples[at++] = values[a + i] + (values[b + i] - values[a + i]) * t
                    }
                }
            }
        });

        return samples
    }

    /**
     * @summary One birth per path bead, as a leg appears when both its end nodes have: the later of the leg's two
     * births, repeated for each of the leg's beads.
     * @param {Object} options
     * @param {Number} options.beadsPerLeg
     * @param {Float32Array} options.births One per node
     * @param {Uint32Array[]} options.paths Node index sequences
     * @returns {Float32Array} One birth per bead, leg by leg
     */
    static sampleLegBirths({beadsPerLeg, births, paths}) {
        let
            legs    = paths.reduce((sum, path) => sum + Math.max(0, path.length - 1), 0),
            samples = new Float32Array(legs * beadsPerLeg),
            at      = 0;

        paths.forEach(path => {
            for (let leg = 0; leg < path.length - 1; leg++) {
                let birth = Math.max(births[path[leg]], births[path[leg + 1]]);

                for (let k = 0; k < beadsPerLeg; k++) {
                    samples[at++] = birth
                }
            }
        });

        return samples
    }

    /**
     * @summary The shortest path between two nodes by the number of edges, found breadth first. Two nodes without
     * a connection, or an index the graph lacks, answer an empty path.
     * @param {Object} options
     * @param {Object} options.adjacency The graph ({@link Neo.canvas.GraphScene.adjacency})
     * @param {Number} options.from
     * @param {Number} options.to
     * @returns {Uint32Array} Node indices from `from` to `to`
     */
    static shortestPath({adjacency: {offsets, targets}, from, to}) {
        let count = offsets.length - 1, fits = node => Number.isInteger(node) && node >= 0 && node < count;

        if (!fits(from) || !fits(to)) {
            return new Uint32Array(0)
        }

        let parent = new Int32Array(count).fill(-1), queue = new Uint32Array(count), start = 0, end = 1;

        parent[from] = from;
        queue[0]     = from;

        while (start < end && parent[to] < 0) {
            let node = queue[start++];

            for (let i = offsets[node]; i < offsets[node + 1]; i++) {
                let next = targets[i];

                if (parent[next] < 0) {
                    parent[next] = node;
                    queue[end++] = next
                }
            }
        }

        if (parent[to] < 0) {
            return new Uint32Array(0)
        }

        let path = [to];

        while (path[path.length - 1] !== from) {
            path.push(parent[path[path.length - 1]])
        }

        return Uint32Array.from(path.reverse())
    }

    /**
     * @summary The clusters whose centroids lie nearest a point, nearest first.
     * @param {Float32Array} centroids `x, y, z` per cluster
     * @param {Number[]} point `[x, y, z]`
     * @param {Number} limit The most clusters to answer
     * @returns {Number[]} Dense cluster indices
     */
    static nearestClusters(centroids, [x, y, z], limit) {
        let count = centroids.length / 3, distances = new Float32Array(count);

        for (let cluster = 0; cluster < count; cluster++) {
            distances[cluster] = (centroids[cluster * 3] - x) ** 2 + (centroids[cluster * 3 + 1] - y) ** 2 + (centroids[cluster * 3 + 2] - z) ** 2
        }

        return Array.from({length: count}, (item, cluster) => cluster).sort((a, b) => distances[a] - distances[b]).slice(0, limit)
    }

    /**
     * @summary Maintains a bounded sorted top-`limit` selection in one pass where smaller `score` ranks first and
     * ties preserve earlier indices.
     * @param {Object}   data         Insertion parameters
     * @param {Number}   data.index   Candidate index
     * @param {Number[]} data.indices Mutable selected indices array
     * @param {Number}   data.limit   Maximum retained entries
     * @param {Number}   data.score   Sort key (smaller ranks earlier)
     * @param {Number[]} data.scores  Mutable parallel score array
     * @static
     */
    static insertTop({index, indices, limit, score, scores}) {
        if (limit < 1 || (indices.length >= limit && score >= scores[limit - 1])) {
            return
        }

        let low  = 0,
            high = indices.length;

        // after every node as near, so of two at one distance the first seen stays first
        while (low < high) {
            let middle = (low + high) >> 1;

            if (scores[middle] <= score) {
                low = middle + 1
            } else {
                high = middle
            }
        }

        indices.splice(low, 0, index);
        scores.splice(low, 0, score);

        if (indices.length > limit) {
            indices.pop();
            scores.pop()
        }
    }

    /**
     * @summary The nodes nearest a point, nearest first, among those `accept` admits. One pass keeps the best
     * `limit` in order, so a frame can ask it of a whole scene.
     * @param {Object} options
     * @param {Function|null} [options.accept=null] Admits a node by its index; `null` admits every node
     * @param {Number} options.limit The most nodes to answer
     * @param {Float32Array} options.positions `x, y, z` per node
     * @param {Number[]} options.target `[x, y, z]`
     * @returns {Number[]} Node indices
     */
    static nearestNodes({accept = null, limit, positions, target: [x, y, z]}) {
        let nodes = [], distances = [];

        if (limit < 1) {
            return nodes
        }

        for (let node = 0; node < positions.length / 3; node++) {
            let distance = (positions[node * 3] - x) ** 2 + (positions[node * 3 + 1] - y) ** 2 + (positions[node * 3 + 2] - z) ** 2;

            if ((nodes.length < limit || distance < distances[limit - 1]) && (!accept || accept(node))) {
                this.insertTop({index: node, indices: nodes, limit, score: distance, scores: distances})
            }
        }

        return nodes
    }

    /**
     * @summary How far the near look has arrived at a camera distance: `0` from `fade` times `near` out, `1` from
     * `near` in, and between the two evenly in the distance's logarithm, the measure the wheel moves in.
     * @param {Object} options
     * @param {Number} options.fade The band's outer edge as a multiple of `near`; `1` or less switches at `near`
     * @param {Number} options.near The distance the look is whole at, as a multiple of the fitted distance
     * @param {Number} options.ratio The camera distance as a multiple of the fitted distance
     * @returns {Number} `0..1`
     */
    static nearShare({fade, near, ratio}) {
        if (ratio <= near) {
            return 1
        }

        return fade <= 1 || ratio >= near * fade ? 0 : Math.log(near * fade / ratio) / Math.log(fade)
    }

    /**
     * @summary The camera distance at which a sphere fills its share of the surface's tighter axis.
     * @param {Object} options
     * @param {Number} options.aspect The surface's width over its height
     * @param {Number} options.fill The share of the tighter axis, `0..1`
     * @param {Number} options.fov The vertical field of view in radians
     * @param {Number} options.radius The sphere's radius
     * @returns {Number}
     */
    static fitDistance({aspect, fill, fov, radius}) {
        let tan = Math.tan(fov / 2);

        // the horizontal half-angle's tangent is the vertical one's times the aspect
        return radius / (Math.min(tan, tan * aspect) * fill)
    }

    /**
     * @summary The camera of a flight at a share of its time. The target moves on a straight line and the
     * distance by a constant ratio, both eased in and out, so a flight between a far and a near distance keeps
     * one pace on screen.
     * @param {Object} flight `{from, to}`, each `{dist, target}`
     * @param {Number} t The share of the flight's time, held within `0..1`
     * @returns {{dist: Number, target: Number[]}}
     */
    static flightStep({from, to}, t) {
        let share = Math.min(1, Math.max(0, t)), eased = share * share * (3 - 2 * share);

        return {
            dist  : from.dist * (to.dist / from.dist) ** eased,
            target: from.target.map((value, axis) => value + (to.target[axis] - value) * eased)
        }
    }

    /**
     * @summary The orbit target after a wheel step toward a surface position. While the distance moves from
     * `camera.dist` to `dist`, the point of the target's depth plane under the position keeps its place on the
     * surface: closing in, the target moves toward that point; backing off, away from it. At the surface's centre,
     * or with the distance unchanged, the target stays. Yaw and pitch do not change.
     * @param {Object}   options
     * @param {Number}   options.aspect The surface's width over its height, as `orbitMatrix` takes it
     * @param {Object}   options.camera `{dist, pitch, target, yaw}` before the step
     * @param {Number}   options.dist The distance after the step
     * @param {Number}   options.fov The vertical field of view in radians
     * @param {Number}   options.height The surface height, in the unit of `x` and `y`
     * @param {Number}   options.width
     * @param {Number}   options.x From the surface's left
     * @param {Number}   options.y From the surface's top
     * @returns {Number[]} `[x, y, z]`
     */
    static zoomTarget({aspect, camera, dist, fov, height, width, x, y}) {
        let
            {pitch, target, yaw} = camera,
            // on the target's depth plane, half the surface's height spans `distance * tan(fov / 2)`; the target
            // moves by the change of that span times the position's offset from the centre
            span = (camera.dist - dist) * Math.tan(fov / 2),
            u    = (2 * x / width - 1) * aspect * span,
            v    = (1 - 2 * y / height) * span,
            cy   = Math.cos(yaw),
            sy   = Math.sin(yaw),
            cp   = Math.cos(pitch),
            sp   = Math.sin(pitch);

        // the view's right axis is `[cy, 0, sy]` and its up axis `[sy * sp, cp, -cy * sp]`, as `orbitMatrix` turns them
        return [
            target[0] + u * cy + v * sy * sp,
            target[1] + v * cp,
            target[2] + u * sy - v * cy * sp
        ]
    }

    /**
     * @summary A point's depth in front of the camera, in scene units: the camera's distance at its target.
     * @param {Float32Array} M Column-major model-view-projection
     * @param {Number[]} point `[x, y, z]`
     * @returns {Number}
     */
    static clipDepth(M, [x, y, z]) {
        return M[3] * x + M[7] * y + M[11] * z + M[15]
    }

    /**
     * @summary The target after dragging the target's depth plane by CSS pixels.
     * @param {Object} options
     * @param {Number} options.aspect Picture width over height
     * @param {Object} options.camera Orbit camera before the move
     * @param {Number} options.dx Horizontal movement in CSS pixels
     * @param {Number} options.dy Vertical movement in CSS pixels
     * @param {Number} options.fov Vertical field of view in radians
     * @param {Number} options.height Picture height in CSS pixels
     * @param {Number} options.width Picture width in CSS pixels
     * @returns {Number[]} New orbit target
     */
    static panTarget({aspect, camera, dx, dy, fov, height, width}) {
        if (!(width > 0 && height > 0)) return [...camera.target];

        let {pitch, target, yaw} = camera,
            span                 = 2 * camera.dist * Math.tan(fov / 2),
            u                    = -dx / width * aspect * span,
            v                    = dy / height * span,
            cy                   = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);

        return [target[0] + u * cy + v * sy * sp, target[1] + v * cp, target[2] + u * sy - v * cy * sp]
    }

    /**
     * @summary The column-major model-view-projection of an orbit camera: yaw and pitch around a target at
     * a distance, over a perspective with the given vertical field of view.
     * @param {Object}   camera
     * @param {Number}   camera.dist  The distance from the target
     * @param {Number}   camera.pitch Radians, positive looks down on the target
     * @param {Number[]} camera.target `[x, y, z]`, the point the camera orbits
     * @param {Number}   camera.yaw   Radians around the vertical axis
     * @param {Number}   aspect The surface's width over its height
     * @param {Number}   fov The vertical field of view in radians
     * @returns {Float32Array}
     */
    static orbitMatrix({dist, pitch, target, yaw}, aspect, fov) {
        let
            f            = 1 / Math.tan(fov / 2),
            near         = dist / 100,
            far          = dist * 100,
            r            = 1 / (near - far),
            P            = [f / aspect, 0, 0, 0,  0, f, 0, 0,  0, 0, (near + far) * r, -1,  0, 0, 2 * near * far * r, 0],
            cy           = Math.cos(yaw),
            sy           = Math.sin(yaw),
            cp           = Math.cos(pitch),
            sp           = Math.sin(pitch),
            [tx, ty, tz] = target,
            // column-major, one column per line: the rotation, then a translation that moves the target to
            // the view's centre and the camera back by its distance
            V    = [
                cy,      sy * sp,  -sy * cp, 0,
                0,       cp,       sp,       0,
                sy,      -cy * sp, cy * cp,  0,
                -(cy * tx + sy * tz), -(sy * sp * tx + cp * ty - cy * sp * tz), -(-sy * cp * tx + sp * ty + cy * cp * tz) - dist, 1
            ],
            M    = new Float32Array(16);

        for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 4; j++) {
                M[j * 4 + i] = P[i] * V[j * 4] + P[4 + i] * V[j * 4 + 1] + P[8 + i] * V[j * 4 + 2] + P[12 + i] * V[j * 4 + 3]
            }
        }

        return M
    }

    /**
     * @summary Crops a column-major projection to a rectangle measured from the picture's top left.
     * @param {Float32Array} M Full projection
     * @param {Object} options
     * @param {Object} options.full Picture dimensions in pixels
     * @param {Object} options.part Canvas rectangle in the same units
     * @returns {Float32Array}
     */
    static viewMatrix(M, {full, part: {height, width, x = 0, y = 0}}) {
        if (!x && !y && width === full.width && height === full.height) {
            return M
        }

        let
            result = M.slice(),
            sx     = full.width / width,
            sy     = full.height / height,
            dx     = (full.width - width - 2 * x) / width,
            dy     = (height - full.height + 2 * y) / height;

        // Translate by clip w before the perspective divide. Depth and point size stay unchanged.
        for (let i = 0; i < 16; i += 4) {
            result[i]     = sx * M[i]     + dx * M[i + 3];
            result[i + 1] = sy * M[i + 1] + dy * M[i + 3]
        }

        return result
    }

    /**
     * @summary The node nearest a surface position whose projected centre lies within the radius, among the nodes
     * born at `time` when `births` is given.
     * @param {Object} options
     * @param {Float32Array|null} [options.births=null] One birth per node
     * @param {Float32Array} options.M The model-view-projection
     * @param {Number} options.height The surface height, in the unit of `x`, `y` and `radius`
     * @param {Float32Array} options.positions `x, y, z` per node
     * @param {Number} options.radius
     * @param {Number|null} [options.time=null] The shown moment; `null` admits every node
     * @param {Number} options.width
     * @param {Number} options.x
     * @param {Number} options.y
     * @returns {Number} The node's index, or `-1`
     */
    static pickNearest({births = null, M, height, positions, radius, time = null, width, x, y}) {
        let best = -1, bestDistance = radius;

        for (let i = 0; i < positions.length / 3; i++) {
            if (births && time !== null && births[i] > time) {
                continue
            }

            let point = this.project(M, positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], width, height);

            if (point) {
                let distance = Math.hypot(point[0] - x, point[1] - y);

                if (distance <= bestDistance) {
                    bestDistance = distance;
                    best         = i
                }
            }
        }

        return best
    }

    /**
     * @summary A point's drawn diameter in drawing-buffer pixels, as the vertex program draws it: its size on the
     * surface's scale, raised to the floor, over its depth relative to the camera distance (`1` at the target).
     * @param {Object} options
     * @param {Number} options.depth
     * @param {Number} options.floor The near look's floor in drawing-buffer pixels, `0` for none
     * @param {Number} options.scale The surface's scale (see `pointScale`)
     * @param {Number} options.size The node's size as the scene sends it
     * @returns {Number}
     */
    static pointSize({depth, floor, scale, size}) {
        return Math.max(size * scale, floor) / Math.max(depth, 0.1)
    }

    /**
     * @summary Where each label's centre lies on the surface: its lower edge `lift` above the point it names, or the
     * point's drawn radius above it where that is larger, so the label never hides that point. A label without an
     * anchor stays without one.
     * @param {Object} options
     * @param {Array<Number[]|null>} options.anchors The point each label names, `[x, y]`, or `null`
     * @param {Number[][]} options.boxes `[width, height]` per label, in the anchors' unit
     * @param {Number} options.lift The space between a point and its label's lower edge, in the anchors' unit
     * @param {Number[]|null} [options.radii=null] Each point's drawn radius, in the anchors' unit
     * @returns {Array<Number[]|null>}
     */
    static labelCentres({anchors, boxes, lift, radii = null}) {
        return anchors.map((anchor, label) => anchor && [anchor[0], anchor[1] - Math.max(lift, radii?.[label] ?? 0) - boxes[label][1] / 2])
    }

    /**
     * @summary Where each label sits in the scene: at its node, or, while the frame draws cluster centroids
     * instead of nodes, at its node's centroid, so a label never floats where nothing is drawn.
     * @param {Object} options
     * @param {Object|null} [options.lod=null] The {@link Neo.canvas.GraphScene.clusterScene clustered geometry}
     * while the frame draws its centroids, else `null`
     * @param {Uint32Array} options.nodes The labelled nodes
     * @param {Float32Array} options.positions `x, y, z` per node
     * @returns {Float32Array} `x, y, z` per label
     */
    static labelAnchors({lod = null, nodes, positions}) {
        let anchors = new Float32Array(nodes.length * 3);

        nodes.forEach((node, label) => {
            let at = lod ? lod.clusterOf[node] : node, from = lod ? lod.centroids : positions;

            anchors.set(from.subarray(at * 3, at * 3 + 3), label * 3)
        });

        return anchors
    }

    /**
     * @summary Packs the measured labels into the atlas, row by row, each row up to `limit` wide and the rows up to
     * `limit` tall. A label the atlas cannot hold whole where the packing stands (wider or taller than `limit`, or
     * past the last row) gets no place and claims no space: it is neither drawn into the atlas nor placed, and the
     * labels after it keep packing.
     * @param {Object} options
     * @param {Number[][]} options.boxes `[width, height]` per label, measured whole, in drawing-buffer pixels
     * @param {Number} options.limit The atlas's largest side
     * @returns {{height: Number, origins: Array<Number[]|null>, width: Number}} `origins` holds each label's top-left
     * corner in the atlas, `null` for one it does not hold
     */
    static packLabels({boxes, limit}) {
        let origins = [];
        let x       = 0, y = 0, row = 0, width = 1;

        boxes.forEach(([w, h]) => {
            let wraps = x + w > limit, top = wraps ? y + row : y;

            if (w > limit || top + h > limit) {
                origins.push(null);
                return
            }

            if (wraps) {
                x   = 0;
                y   = top;
                row = 0
            }

            origins.push([x, y]);
            x     += w;
            row    = Math.max(row, h);
            width  = Math.max(width, x)
        });

        return {height: Math.max(1, y + row), origins, width}
    }

    /**
     * @summary An empty cell table for the names' atlas: the node each cell holds (`-1` for none), the frame that last
     * drew it, and the cell of each name the atlas holds.
     * @param {Number} count The cells
     * @returns {{cellOf: Map<Number, Number>, clock: Number, evictions: Number, nodeAt: Int32Array, seen: Uint32Array}}
     */
    static nameCells(count) {
        return {cellOf: new Map(), clock: 0, evictions: 0, nodeAt: new Int32Array(count).fill(-1), seen: new Uint32Array(count)}
    }

    /**
     * @summary Gives each name a frame draws a cell of the names' atlas: a name the atlas holds keeps its cell, a new
     * one takes a free cell or else the cell drawn longest ago, never one this frame draws. A name left without a cell
     * is not drawn this frame, so the atlas never holds more names than it has cells.
     * @param {Object} table The {@link Neo.canvas.GraphScene.nameCells cell table}, kept across frames
     * @param {Number[]} nodes The named nodes this frame draws
     * @returns {{cells: Array<Number|null>, fresh: Number[]}} each node's cell, and the cells whose name is to be drawn
     */
    static claimCells(table, nodes) {
        let {cellOf, nodeAt, seen} = table, clock = ++table.clock, cells = [], fresh = [];

        nodes.forEach(node => {
            let cell = cellOf.get(node);

            if (cell === undefined) {
                cell = nodeAt.indexOf(-1);

                if (cell < 0) {
                    // a cell this frame drew carries the clock, so it never counts as older
                    for (let candidate = 0, oldest = clock; candidate < seen.length; candidate++) {
                        if (seen[candidate] < oldest) {
                            oldest = seen[candidate];
                            cell   = candidate
                        }
                    }

                    if (cell < 0) {
                        cells.push(null);
                        return
                    }

                    cellOf.delete(nodeAt[cell]);
                    table.evictions++
                }

                cellOf.set(node, cell);
                nodeAt[cell] = node;
                fresh.push(cell)
            }

            seen[cell] = clock;
            cells.push(cell)
        });

        return {cells, fresh}
    }

    /**
     * @summary Which labels a frame draws. In the given order, each label whose box touches the surface and
     * keeps `gap` from every box already placed is placed, until `max` are. A label without an anchor, its
     * node behind the camera, is left out.
     * @param {Object} options
     * @param {Array<Number[]|null>} options.anchors Each label's centre on the surface, `[x, y]`, or `null`
     * @param {Number[][]} options.boxes `[width, height]` per label, in the anchors' unit
     * @param {Number} options.gap The space two placed labels keep
     * @param {Number} options.height The surface height
     * @param {Number} options.max The most labels placed
     * @param {Number} options.width The surface width
     * @returns {Number[]} The placed labels' indices, in the given order
     */
    static placeLabels({anchors, boxes, gap, height, max, width}) {
        let placed = [];

        for (let label = 0; label < anchors.length && placed.length < max; label++) {
            let anchor = anchors[label];

            if (anchor) {
                let
                    [x, y]    = anchor,
                    [w, h]    = boxes[label],
                    onSurface = x + w / 2 > 0 && x - w / 2 < width && y + h / 2 > 0 && y - h / 2 < height;

                onSurface && placed.every(other => {
                    let [ox, oy] = anchors[other], [ow, oh] = boxes[other];

                    return Math.abs(x - ox) >= (w + ow) / 2 + gap || Math.abs(y - oy) >= (h + oh) / 2 + gap
                }) && placed.push(label)
            }
        }

        return placed
    }

    /**
     * @summary A point's position on the surface, or `null` behind the camera.
     * @param {Float32Array} M The model-view-projection
     * @param {Number} x
     * @param {Number} y
     * @param {Number} z
     * @param {Number} width The surface width, in the unit the result should carry
     * @param {Number} height
     * @returns {Number[]|null} `[x, y]` from the surface's top left
     */
    static project(M, x, y, z, width, height) {
        let
            cx = M[0] * x + M[4] * y + M[8]  * z + M[12],
            cy = M[1] * x + M[5] * y + M[9]  * z + M[13],
            cw = M[3] * x + M[7] * y + M[11] * z + M[15];

        return cw <= 0 ? null : [(cx / cw * 0.5 + 0.5) * width, (0.5 - cy / cw * 0.5) * height]
    }

    /**
     * The orbit camera. An untouched camera re-fits to every new scene and surface; a drag or a wheel
     * takes it, and a taken camera keeps its framing.
     * @member {Object} camera={dist: 3, pitch: 0.32, target: [0, 0, 0], touched: false, yaw: 0.7}
     */
    camera = {dist: 3, pitch: 0.32, target: [0, 0, 0], touched: false, yaw: 0.7}
    /**
     * True between a `webglcontextlost` and its `webglcontextrestored`.
     * @member {Boolean} contextLost=false
     */
    contextLost = false
    /**
     * The labels the last frame drew, the scene's own and then the near names, `{index, text, x, y}` each: the node's
     * index and, in CSS pixels, the point the label names, which the label sits above.
     * @member {Object[]} drawnLabels=[]
     */
    drawnLabels = []
    /**
     * The resolvers of {@link #whenDrawn} calls waiting for an owed frame or a flight to finish.
     * @member {Function[]} drawnWaiters=[]
     * @protected
     */
    drawnWaiters = []
    /**
     * One fence behind every frame the graphics card may still be working on, the oldest first.
     * @member {WebGLSync[]} fences=[]
     * @protected
     */
    fences = []
    /**
     * @member {Function} renderLoop=this.onAnimationSlot.bind(this)
     */
    renderLoop = this.onAnimationSlot.bind(this)
    /**
     * The distance the camera fitted at, the wheel's reference.
     * @member {Number} fittedDistance=3
     */
    fittedDistance = 3
    /**
     * @summary The point of the world the current pan holds under the pointer, `null` without a pan.
     * @member {Number[]|null} panAnchor=null
     * @protected
     */
    panAnchor = null
    /**
     * The flight under way, or `null`: where it starts and ends (`{dist, target}` each), its duration in
     * milliseconds, and when its first frame drew.
     * @member {Object|null} flightPlan=null
     */
    flightPlan = null
    /**
     * Each node's focus pair, `from, to`: `1` where it was or is to be dimmed, `0` where not. The shaders ease
     * between the two by `focusShare`. `null` until a focus first applies.
     * @member {Float32Array|null} focusDims=null
     */
    focusDims = null
    /**
     * The nodes in focus as {@link Neo.canvas.GraphScene.neighbourhood} or {@link Neo.canvas.GraphScene.shortestPath}
     * found them, or `null` without a focus.
     * @member {Uint32Array|null} focused=null
     */
    focused = null
    /**
     * The focus change under way, or `null`: its duration in milliseconds and when its first frame drew.
     * @member {Object|null} focusPlan=null
     */
    focusPlan = null
    /**
     * How far the last focus change has eased, `0..1`.
     * @member {Number} focusShare=1
     */
    focusShare = 1
    /**
     * Frames drawn since the canvas arrived: the witness that idle draws none.
     * @member {Number} frames=0
     */
    frames = 0
    /**
     * The renderer string the context reports, for the stats.
     * @member {String|null} gpu=null
     */
    gpu = null
    /**
     * The compiled label program with its uniform location, or `null` without a live context.
     * @member {Object|null} labelProgram=null
     */
    labelProgram = null
    /**
     * The 2D context the near names are measured with, made by the first measure.
     * @member {OffscreenCanvasRenderingContext2D|null} nameContext=null
     * @protected
     */
    nameContext = null
    /**
     * The compiled program with its uniform locations, or `null` without a live context.
     * @member {Object|null} program=null
     */
    program = null
    /**
     * Context restores since the canvas arrived.
     * @member {Number} restores=0
     */
    restores = 0
    /**
     * The current scene as `normalizeScene` settled it, or `null` for the empty surface.
     * @member {Object|null} scene=null
     */
    scene = null
    /**
     * Monotonic generation incremented whenever uploaded GPU geometry or focus buffers change or dispose,
     * allowing async offscreen exports to detect superseding scene/focus updates across worker yields.
     * @member {Number} sceneGeneration=0
     * @protected
     */
    sceneGeneration = 0
    /**
     * The bounding sphere of the current scene.
     * @member {Object} sphere={center: [0, 0, 0], radius: 1}
     */
    sphere = {center: [0, 0, 0], radius: 1}
    /**
     * The moment shown as it moves toward the target: the shown value in scene-relative units, its destination,
     * the duration in milliseconds and when its first frame drew; `null` while the shown moment stands still.
     * @member {Object|null} timePlan=null
     * @protected
     */
    timePlan = null
    /**
     * The uploaded scene: vertex arrays over the nodes, the beads and a clustered scene's centroids, the edge
     * and bundle buffers, one buffer per path, and the atlases of the scene's labels and of its near names, or
     * `null` when there is nothing to draw.
     * @member {Object|null} surfaces=null
     */
    surfaces = null

    /**
     * The `webglcontextlost` listener, one reference so `clearGraph` can remove it.
     * @member {Function} onContextLostHandler
     * @protected
     */
    onContextLostHandler = event => this.onContextLost(event)
    /**
     * The `webglcontextrestored` listener, one reference so `clearGraph` can remove it.
     * @member {Function} onContextRestoredHandler
     * @protected
     */
    onContextRestoredHandler = event => this.onContextRestored(event)

    /**
     * The WebGL2 context the base class acquired for `contextType`.
     * @member {WebGL2RenderingContext|null} gl
     */
    get gl() {
        return this.context
    }

    /**
     * @summary A context that exists and is not lost; the base's pause still applies.
     * @returns {Boolean}
     */
    get canRender() {
        return super.canRender && !this.contextLost
    }

    /**
     * @summary Full drawing-buffer dimensions and canvas origin, with the CSS coordinates used for input.
     * @returns {Object}
     * @protected
     */
    get picture() {
        let {canvasSize, gl, view} = this, ratio = canvasSize?.devicePixelRatio || 1;

        if (!view) {
            let {height, width} = gl?.canvas ?? canvasSize ?? {height: 1, width: 1};

            return {css: canvasSize, height, width, x: 0, y: 0}
        }

        return {
            css   : view,
            height: Math.max(1, Math.floor(view.height * ratio)),
            width : Math.max(1, Math.floor(view.width * ratio)),
            x     : Math.floor((view.x ?? 0) * ratio),
            y     : Math.floor((view.y ?? 0) * ratio)
        }
    }

    /**
     * Triggered after the focus config got changed: searches the new focus and eases to it.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetFocus(value, oldValue) {
        let me = this;

        me.applyFocus(true);
        me.uploadFocus();
        me.requestFrame()
    }

    /**
     * Triggered after the lodLevel config got changed: the next frame draws the new level.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLodLevel(value, oldValue) {
        this.requestFrame()
    }

    /**
     * Triggered after the time config got changed: lands on the new moment without easing and owes a frame.
     * The remote {@link #setTime} starts an eased plan after writing it.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetTime(value, oldValue) {
        this.timePlan = null;
        this.requestFrame()
    }

    /**
     * @summary Reframes an untouched camera and schedules the new part.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetView(value, oldValue) {
        this.fit();
        this.requestFrame()
    }

    /**
     * @summary Searches the focus in the current scene and sets each node's focus pair: `from` where the node stands
     * now, `to` dimmed unless in focus. A focus that finds no node dims nothing. Eased, the change runs over
     * `focusStyle.duration`; else it lands at once.
     * @param {Boolean} ease
     * @protected
     */
    applyFocus(ease) {
        let me = this, {focus, focusDims, focusShare, scene} = me, focused = null;

        if (scene && focus) {
            scene.adjacency ??= me.constructor.adjacency(scene);

            focused = focus.path ?
                me.constructor.shortestPath({adjacency: scene.adjacency, from: focus.path[0], to: focus.path[1]}) :
                me.constructor.neighbourhood({adjacency: scene.adjacency, depth: focus.depth, nodes: focus.nodes})
        }

        me.focused = focused;
        me.sceneGeneration++;

        // a scene never focused needs no pairs: its vertex array reads `0, 0`
        if (!scene || !focusDims && !focused?.length) {
            me.set({focusDims: null, focusPlan: null, focusShare: 1});
            return
        }

        let count = scene.count,
            dims  = new Float32Array(count * 2),
            eases = ease && me.focusStyle.duration > 0,
            kept  = focusDims?.length === count * 2;

        if (focused?.length) {
            dims.fill(1);
            focused.forEach(node => {dims[node * 2 + 1] = 0})
        }

        for (let at = 0; at < dims.length; at += 2) {
            // where the node stands now: between its old pair as far as that eased, undimmed without one, or at the
            // new end when nothing eases
            dims[at] = !eases ? dims[at + 1] : kept ? focusDims[at] + (focusDims[at + 1] - focusDims[at]) * focusShare : 0
        }

        me.set({focusDims: dims, focusPlan: eases ? {duration: me.focusStyle.duration, start: null} : null, focusShare: eases ? 0 : 1})
    }

    /**
     * Triggered before the focus config gets changed: settles a focus into `{depth, nodes}` or `{path}`.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @returns {Object|null}
     * @throws {Error} when a path does not name two nodes or a depth is not a whole number from 0 up
     * @protected
     */
    beforeSetFocus(value, oldValue) {
        if (!value) {
            return null
        }

        let {depth = 1, nodes, path} = value;

        if (path) {
            if (path.length !== 2) {
                throw new Error(`${this.className}: a focus path names two nodes, got ${path.length}`)
            }

            return {path: Array.from(path)}
        }

        if (!Number.isInteger(depth) || depth < 0) {
            throw new Error(`${this.className}: a focus depth is a whole number from 0 up, got ${depth}`)
        }

        return {depth, nodes: Array.from(nodes ?? [])}
    }

    /**
     * @summary Forgets the scene, every GL object and the context listeners with the canvas.
     * A `data` payload whose `canvasId` or `windowId` does not match the owned graph is a no-op.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data) {
        let me = this, canvas = me.gl?.canvas;

        if (!me.matchesGraph(data)) return;

        canvas?.removeEventListener('webglcontextlost',     me.onContextLostHandler);
        canvas?.removeEventListener('webglcontextrestored', me.onContextRestoredHandler);

        me.dispose();
        super.clearGraph(data);

        // nothing this graph owed will draw now
        me.drawnWaiters.splice(0).forEach(resolve => resolve(false));

        me.set({
            contextLost: false, drawnLabels: [], fences: [], flightPlan: null, focus: null, focusDims: null, focusPlan: null,
            focusShare : 1, focused: null, frames: 0, labelProgram: null, panAnchor: null, program: null, restores: 0,
            scene      : null, time: null, timePlan: null, view: null
        })
    }

    /**
     * @summary Remote entry: eases the camera to a node of the current scene. The node becomes the orbit's
     * target, and the distance moves to `distance` times the fitted distance, held within `zoom`. The camera
     * counts as taken, so a new scene keeps the framing, and a drag or the wheel ends the flight where it is.
     * No node moves, and an index that is out of range or not drawn in the current view changes nothing.
     * @param {Object} data
     * @param {Number} data.index The node's index
     * @param {Number} [data.distance=this.flight.distance] A multiple of the fitted distance
     * @param {Number} [data.duration=this.flight.duration] Milliseconds; `0` lands at once
     * @param {String} [data.windowId] Routing only
     * @returns {Boolean} True when a flight was started
     */
    flyTo({index, distance = this.flight.distance, duration = this.flight.duration}) {
        let me                                    = this,
            {camera, fittedDistance, scene, zoom} = me,
            target                                = scene && me.getDrawnPosition(index);

        if (!target) {
            return false
        }

        me.flightPlan = {
            duration,
            from : {dist: camera.dist, target: [...camera.target]},
            start: null,
            to   : {dist: fittedDistance * Math.min(zoom.max, Math.max(zoom.min, distance)), target: [...target]}
        };

        camera.touched = true;
        duration > 0 || me.stepFlight();
        me.requestFrame();

        return true
    }

    /**
     * @summary Eases back to the fitted view of the current scene.
     * @param {Object} [data]
     * @param {Number} [data.duration=this.flight.duration] Milliseconds; zero lands immediately
     */
    frameScene({duration = this.flight.duration} = {}) {
        let me = this, {camera, fittedDistance, scene, sphere} = me;

        if (!scene) return;

        me.flightPlan = {duration, from: {dist: camera.dist, target: [...camera.target]}, start: null,
            to: {dist: fittedDistance, target: [...sphere.center]}};
        camera.touched = true;
        duration > 0 || me.stepFlight();
        me.requestFrame()
    }

    /**
     * @summary Points the current frame draws for picking and inspection: cluster centroids at the far
     * level, else every node. Subclasses with hidden helper vertices or time-dependent visibility override
     * this seam, returning `count` (currently drawn), `total` (all non-helper nodes), `kind`, `positions`,
     * and optional `labels` (`Map` from drawn label node index to `[x, y, z]`) when label anchors live
     * outside the pickable prefix.
     * @returns {{count: Number, ids?: Number[], kind: String, labels?: Map<Number, Number[]>, positions: Float32Array, total: Number}|null}
     * @protected
     */
    getDrawnPoints() {
        let me = this, {scene} = me;

        return !scene?.count ? null : me.getLodLevel() === 'far'
            ? {count: scene.lod.count, ids: scene.lod.ids, kind: 'clusters', positions: scene.lod.centroids, total: scene.count}
            : {count: scene.count, kind: 'nodes', positions: scene.positions, total: scene.count}
    }

    /**
     * @summary Returns the current `[x, y, z]` world position of `index` when it is drawn right now (or
     * represented inside a cluster at the far level), else `null`.
     * @param {Number}      index                        Node index
     * @param {Object|null} [drawn=this.getDrawnPoints()] Drawn-points snapshot for a batched query
     * @returns {Number[]|null}
     * @protected
     */
    getDrawnPosition(index, drawn=this.getDrawnPoints()) {
        let {scene} = this;

        if (!drawn || !Number.isInteger(index) || index < 0) {
            return null
        }

        if (drawn.kind === 'clusters') {
            return index < drawn.total
                ? [scene.positions[index * 3], scene.positions[index * 3 + 1], scene.positions[index * 3 + 2]]
                : null
        }

        if (index < drawn.count) {
            let base = index * 3;

            return [drawn.positions[base], drawn.positions[base + 1], drawn.positions[base + 2]]
        }

        return drawn.labels?.get(index) ?? null
    }

    /**
     * @summary Resolves keyboard entry or one directional edge in the current camera's CSS-pixel projection.
     * Returns only a bounded selection record; offscreen nodes remain eligible for navigation.
     * @param {Object} [data={}]
     * @param {Number} [data.index]     Current node, or omit it to enter at the centre.
     * @param {String} [data.direction] One of left, right, up or down.
     * @param {String} [data.canvasId]  Target canvas identifier
     * @returns {Object|null}
     */
    getKeyboardNode(data={}) {
        let me = this, {scene} = me;

        if (!scene?.count || !me.canvasSize) return null;

        let {height, M, offsetX, offsetY, pictureHeight, pictureWidth, width} = me.getViewFrame(data),
            {direction, index}                                                = data,
            drawn                                                             = me.getDrawnPoints(),
            project                                                           = index => {
                let position = me.getDrawnPosition(index, drawn),
                    point    = position && me.constructor.project(M, ...position, pictureWidth, pictureHeight);

                return point ? [point[0] - offsetX, point[1] - offsetY] : null
            },
            neighbours = index => {
                scene.adjacency ??= me.constructor.adjacency(scene);
                let {offsets, targets} = scene.adjacency;

                return [...new Set(targets.subarray(offsets[index], offsets[index + 1]))].filter(node => node !== index).sort((a, b) => a - b)
            },
            origin, point, position = 0, total = 0;

        if (direction) {
            origin = project(index);
            if (!origin) return null;

            let adjacent = neighbours(index), bestAngle = Infinity, bestDistance = Infinity, bestIndex = -1;

            adjacent.forEach((node, i) => {
                let candidate = project(node);
                if (!candidate) return;

                let dx     = candidate[0] - origin[0], dy = candidate[1] - origin[1],
                    along  = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy,
                    across = direction === 'left' || direction === 'right' ? dy : dx;

                if (along <= 0) return;

                let angle = Math.abs(across / along), distance = Math.hypot(dx, dy);

                if (angle < bestAngle || angle === bestAngle && distance < bestDistance) {
                    bestAngle = angle;
                    bestDistance = distance;
                    bestIndex = node;
                    position = i + 1;
                    point = candidate
                }
            });

            if (bestIndex < 0) return null;
            index = bestIndex;
            total = adjacent.length
        } else if (Number.isInteger(index)) {
            point = project(index)
        } else {
            let best = Infinity;

            for (let node = 0; node < scene.count; node++) {
                let candidate = project(node);
                if (!candidate) continue;

                let distance = Math.hypot(candidate[0] - width / 2, candidate[1] - height / 2);

                if (distance < best) {
                    best = distance;
                    index = node;
                    point = candidate
                }
            }
        }

        if (!point) return null;

        let [x, y] = point;

        return {
            count  : neighbours(index).length,
            index,
            outside: x < 0 || y < 0 || x > width || y > height,
            position,
            total,
            x, y
        }
    }

    /**
     * @summary Remote entry for tests and diagnostics: the camera and whether a flight moves it, the drawing
     * buffer, the scene's counts, the level of detail of a clustered scene (`null` otherwise), the scene's
     * labels with the ones the last frame drew, names included (`null` without labels or names), the near look's
     * floor in drawing-buffer pixels and how far it has arrived, the names' atlas (`null` while there is none), what
     * is uploaded to the GPU (`null` while nothing is), the frames, the focus (`null` without one), the shown moment
     * and how many nodes are born at it (`null` when the scene carries no births), and the context state. `owed` is
     * a requested frame that has not drawn: until it does, the frames and the labels drawn are the last frame's, not
     * the current state's.
     * @returns {Object}
     */
    getStats() {
        let me = this, {camera, gl, scene, surfaces} = me, lod = scene?.lod, table = surfaces?.names?.table, time = me.getShownTime();

        let born = null;

        if (scene?.births) {
            let relative = me.getRelativeTime();

            born = 0;

            for (let i = 0; i < scene.births.length; i++) {
                (relative === null || scene.births[i] <= relative) && born++
            }
        }

        return {
            camera     : {...camera, target: [...camera.target]},
            canvas     : gl ? [gl.canvas.width, gl.canvas.height] : [0, 0],
            contextLost: me.contextLost,
            counts     : scene ? {nodes: scene.count, edges: scene.edges.length / 2, paths: scene.paths.length} : null,
            flying     : me.flightPlan !== null,
            focus      : me.focused ? {easing: me.focusPlan !== null, nodes: me.focused.length} : null,
            frames     : me.frames,
            gpu        : me.gpu,
            labels     : scene?.labels || scene?.names ? {count: scene.labels?.nodes.length ?? 0, drawn: me.drawnLabels.map(label => ({...label}))} : null,
            lod        : lod ? {bundles: lod.bundles.length / 2, clusters: lod.count, ...me.getLodPlan()} : null,
            names      : table ? {cells: table.nodeAt.length, evictions: table.evictions, resident: table.cellOf.size} : null,
            near       : {floor: me.nearFloor(), share: me.getNearShare()},
            owed       : !!me.animationId,
            restores   : me.restores,
            time       : {easing: me.timePlan !== null, shown: time},
            born,
            uploaded   : surfaces ? {
                beads: surfaces.beads.count,
                edges: surfaces.edges.count / 2,
                nodes: surfaces.nodes.count,
                paths: surfaces.paths.length,
                ...surfaces.clusters && {bundles: surfaces.bundles.count / 2, clusters: surfaces.clusters.count},
                ...surfaces.labels   && {labels: surfaces.labels.count}
            } : null
        }
    }

    /**
     * @summary The level the next frame draws: `'full'` for a scene without clusters, else the forced
     * `lodLevel`, else the camera distance against the fitted distance, as `lod` sets the thresholds.
     * @returns {String} `'full'`, `'far'`, `'mid'` or `'near'`
     */
    getLodLevel() {
        let {camera, fittedDistance, lod, lodLevel, scene} = this;

        if (!scene?.lod) {
            return 'full'
        }

        if (lodLevel) {
            return lodLevel
        }

        let ratio = camera.dist / fittedDistance;

        return ratio >= lod.far ? 'far' : ratio < lod.near ? 'near' : 'mid'
    }

    /**
     * @summary What a frame draws at a level: the clusters whose own edges it draws, and the edge lines in
     * total, a bundle counting as one line.
     * @param {String} [level=this.getLodLevel()]
     * @returns {{edgesDrawn: Number, level: String, near: Number[]}} `near` holds dense cluster indices
     */
    getLodPlan(level = this.getLodLevel()) {
        let me = this, {camera, lod, scene} = me;

        if (!scene) {
            return {edgesDrawn: 0, level, near: []}
        }

        if (level === 'full') {
            return {edgesDrawn: scene.edges.length / 2, level, near: []}
        }

        let
            {bundles, centroids, ranges} = scene.lod,
            // the fovea is the orbit target, so an orbit around it keeps the same clusters in detail
            near = level === 'near' ? me.constructor.nearestClusters(centroids, camera.target, lod.nearClusters) : [];

        return {edgesDrawn: near.reduce((sum, cluster) => sum + ranges[cluster * 2 + 1] / 2, bundles.length / 2), level, near}
    }

    /**
     * @summary How far the near look has arrived ({@link Neo.canvas.GraphScene.nearShare}) at the camera distance
     * against the fitted one. A clustered scene's forced `lodLevel` shows it whole at `'near'` and not at all at
     * another level.
     * @returns {Number} `0..1`
     */
    getNearShare() {
        let {camera, fittedDistance, lod, lodLevel, nearStyle, scene} = this;

        if (scene?.lod && lodLevel) {
            return lodLevel === 'near' ? 1 : 0
        }

        return this.constructor.nearShare({fade: nearStyle.fade, near: lod.near, ratio: camera.dist / fittedDistance})
    }

    /**
     * @summary Explains why `index` is not currently drawn (e.g. unborn at the current `time`).
     * @param {Number} index   Node index
     * @param {String} [label] Optional display name or label
     * @returns {String}
     * @protected
     */
    getNotDrawnReason(index, label) {
        let drawn = this.getDrawnPoints(),
            who   = label ? `Node ${index} (${label})` : `Node ${index}`;

        return drawn && drawn.count < drawn.total
            ? `${who} is not drawn at time ${Math.round((this.time ?? 0) * 1000) / 1000} (${drawn.count} of ${drawn.total} nodes drawn). Advance time to bring it into view.`
            : `${who} is not currently drawn in this view.`
    }

    /**
     * @summary The moment shown in scene-relative units (the scene's births' own `Float32Array` domain), or `null`
     * when every node is shown: no scene births, or the shown moment is `null`.
     * @returns {Number|null}
     * @protected
     */
    getRelativeTime() {
        let me = this, {birthOrigin, births} = me.scene ?? {}, {timePlan: plan, time} = me;

        if (!births) {
            return null
        }

        if (plan) {
            return plan.shown
        }

        return time === null ? null : Math.fround(time - birthOrigin)
    }

    /**
     * @summary The moment shown, in the scene's own unit, or `null` when every node is shown. While an eased change
     * runs, this is the eased moment, not the destination.
     * @returns {Number|null}
     */
    getShownTime() {
        let me = this, {birthOrigin} = me.scene ?? {}, plan = me.timePlan;

        if (plan) {
            return birthOrigin + plan.shown
        }

        return me.time
    }

    /**
     * @summary Shared screen-projection matrix and CSS viewport frame used by both {@link #pick} and viewport
     * inspection so window offsets and partial views follow one rule.
     * @param {Object} [data]          Optional routing payload
     * @param {String} [data.canvasId] Target window canvas identifier
     * @returns {{height: Number, M: Float32Array, offsetX: Number, offsetY: Number, pictureHeight: Number, pictureWidth: Number, width: Number}}
     * @protected
     */
    getViewFrame(data) {
        let me                    = this,
            {canvasSize, picture} = me,
            {css}                 = picture,
            pictureHeight         = css?.height ?? picture.height,
            pictureWidth          = css?.width  ?? picture.width;

        return {
            height : canvasSize?.height ?? pictureHeight,
            M      : me.matrix(false),
            offsetX: css?.x ?? 0, offsetY: css?.y ?? 0,
            pictureHeight, pictureWidth,
            width  : canvasSize?.width ?? pictureWidth
        }
    }

    /**
     * @summary The point of the world under a canvas position, for a pan to hold there. It lies at the depth of the
     * node there, or of the cluster centroid at the far level: the nearest within `pickRadius`, as a click picks it, else
     * the topmost whose drawn disc reaches the position. On empty ground it lies on the target's depth plane.
     * @param {Object} data
     * @param {Number} data.x Canvas-relative, CSS pixels
     * @param {Number} data.y
     * @returns {Number[]} `[x, y, z]`
     * @protected
     */
    grabPoint({x, y}) {
        let me                   = this,
            {camera, fov, scene} = me,
            {css, height, width} = me.picture,
            far                  = me.getLodLevel() === 'far',
            {positions, sizes}   = (far ? {positions: scene.lod.centroids, sizes: scene.lod.sizes} : scene) ?? {positions: []},
            floor                = far ? 0 : me.nearFloor(),
            scale                = me.pointScale(),
            M                    = me.matrix(false),
            px                   = x + (css.x ?? 0),
            py                   = y + (css.y ?? 0),
            picked               = false,
            reach                = me.pickRadius,
            hit                  = {depth: camera.dist, point: [css.width / 2, css.height / 2], target: camera.target};

        for (let i = 0; i < positions.length / 3; i++) {
            let target = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]],
                depth  = me.constructor.clipDepth(M, target);

            // nothing nearer than the near plane is drawn
            if (depth > camera.dist / 100) {
                let point    = me.constructor.project(M, ...target, css.width, css.height),
                    distance = Math.hypot(point[0] - px, point[1] - py),
                    size     = me.constructor.pointSize({depth: depth / camera.dist, floor, scale, size: sizes[i]}) * css.width / width;

                // the frame draws without a depth test, so the last disc covering the pointer is the one on top
                if (distance <= reach) {
                    picked = true;
                    reach  = distance;
                    hit    = {depth, point, target}
                } else if (!picked && distance <= size / 2) {
                    hit = {depth, point, target}
                }
            }
        }

        return me.constructor.panTarget({aspect: width / height, camera: {...camera, dist: hit.depth, target: hit.target},
            dx: hit.point[0] - px, dy: hit.point[1] - py, fov, height: css.height, width: css.width})
    }

    /**
     * @summary Compiles the scene's and the labels' programs and sets the blend for premultiplied output on the
     * current context.
     * @protected
     */
    initGl() {
        let me = this, {gl} = me, debug = gl.getExtension('WEBGL_debug_renderer_info');

        me.set({
            gpu         : debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            labelProgram: me.compile(labelShaders, ['uAlpha', 'uAtlas']),
            program     : {...me.compile(), viewport: gl.getParameter(gl.MAX_VIEWPORT_DIMS)}
        });

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.DEPTH_TEST)
    }

    /**
     * @summary Whether a node has appeared at the shown moment. A scene without births has every node born.
     * @param {Number} node
     * @returns {Boolean}
     * @protected
     */
    isBorn(node) {
        let me = this, {births, lod} = me.scene ?? {}, relative = me.getRelativeTime();

        if (relative === null) {
            return true
        }

        if (me.getLodLevel() === 'far' && lod?.births) {
            return lod.births[lod.clusterOf[node]] <= relative
        }

        return !births || births[node] <= relative
    }

    /**
     * @summary Returns whether WebGL2 context acquisition succeeded (or has not yet run).
     * @returns {Boolean}
     */
    isSupported() {
        return !this.canvas || Boolean(this.context)
    }

    /**
     * @summary The floor a node's drawn size has now, in drawing-buffer pixels: `nearStyle.floor` at the drawing
     * buffer's pixel ratio, as far as the near look has arrived.
     * @returns {Number}
     */
    nearFloor() {
        let me = this;

        return me.nearStyle.floor * (me.canvasSize?.devicePixelRatio || 1) * me.getNearShare()
    }

    /**
     * @summary Checks a scene the App Worker sends and settles its arrays into the typed forms the renderer
     * uploads. Colours and sizes are optional: white and 16 pixels. `births`, one value per node in any unit the
     * app likes, are optional too: without them every node is always there. They are stored in a `Float32Array`
     * relative to the scene's earliest birth (subtracted in double precision), so over a ten-year span in
     * milliseconds the stored steps are about 33 seconds apart and every exact millisecond fits up to about
     * 4.7 hours from the earliest birth. The seam for a subclass that accepts a scene of its own shape: convert it
     * here and hand the arrays on.
     * @param {Object|null} scene
     * @param {Float32Array|Number[]} scene.positions `x, y, z` per node
     * @param {Float32Array|Number[]} [scene.colors] `r, g, b` per node, `0..1`
     * @param {Float32Array|Number[]} [scene.sizes] One per node
     * @param {Float32Array|Number[]} [scene.births] One per node
     * @param {Uint32Array|Number[]}  [scene.edges] Node index pairs
     * @param {Array<Uint32Array|Number[]>} [scene.paths] Node index sequences, drawn as line strips
     * @param {Uint32Array|Number[]}  [scene.clusters] One cluster id per node: the scene draws through the
     * level of detail `lod` describes
     * @param {Object} [scene.labels] Nodes to label, checked by {@link #normalizeLabels}
     * @param {Object} [scene.names] A name per node for the near look, checked by {@link #normalizeNames}
     * @returns {Object|null} `{birthMax, birthOrigin, births, colors, count, edges, labels, lod, names, paths, positions, sizes}`,
     * `lod` being the {@link Neo.canvas.GraphScene.clusterScene clustered geometry} or `null`, and `labels` and `names`
     * `null` without them
     * @throws {Error} when the scene has no `positions`, naming the keys it has, or when an array's length or
     * an index does not fit the nodes
     */
    normalizeScene(scene) {
        if (!scene) {
            return null
        }

        if (!scene.positions) {
            throw new Error(`${this.className}: a scene needs positions, got ${Object.keys(scene).join(', ') || 'no keys'}`)
        }

        let
            positions = Float32Array.from(scene.positions),
            count     = positions.length / 3,
            colors    = scene.colors   ? Float32Array.from(scene.colors)   : new Float32Array(count * 3).fill(1),
            sizes     = scene.sizes    ? Float32Array.from(scene.sizes)    : new Float32Array(count).fill(16),
            clusters  = scene.clusters ? Uint32Array.from(scene.clusters)  : null,
            edges     = Uint32Array.from(scene.edges ?? []),
            paths     = (scene.paths ?? []).map(path => Uint32Array.from(path)),
            fits      = indices => indices.every(index => index < count);

        if (!Number.isInteger(count)) {
            throw new Error(`${this.className}: positions hold ${positions.length} values, not three per node`)
        }

        if (colors.length !== count * 3 || sizes.length !== count) {
            throw new Error(`${this.className}: ${count} nodes need ${count * 3} colour and ${count} size values, got ${colors.length} and ${sizes.length}`)
        }

        if (clusters && clusters.length !== count) {
            throw new Error(`${this.className}: ${count} nodes need ${count} cluster ids, got ${clusters.length}`)
        }

        if (edges.length % 2 !== 0 || !fits(edges) || !paths.every(fits)) {
            throw new Error(`${this.className}: edges are index pairs, and every edge and path index names a node`)
        }

        let birthValues = scene.births ? Float64Array.from(scene.births) : null;

        if (birthValues && birthValues.length !== count) {
            throw new Error(`${this.className}: ${count} nodes need ${count} birth values, got ${birthValues.length}`)
        }

        if (birthValues && !birthValues.every(Number.isFinite)) {
            throw new Error(`${this.className}: every birth value must be a finite number`)
        }

        let birthOrigin = 0, birthMax = 0, births = null;

        if (birthValues?.length) {
            birthOrigin = birthValues[0];

            for (let i = 1; i < birthValues.length; i++) {
                birthOrigin = Math.min(birthOrigin, birthValues[i])
            }

            births = Float32Array.from(birthValues, value => Math.fround(value - birthOrigin));

            for (let i = 0; i < births.length; i++) {
                birthMax = Math.max(birthMax, births[i])
            }
        }

        let
            labels = scene.labels ? this.normalizeLabels(scene.labels, count) : null,
            names  = scene.names  ? this.normalizeNames(scene.names, count)   : null,
            lod    = clusters && count ? this.constructor.clusterScene({births, clusters, colors, edges, positions, sizes}) : null;

        return {birthMax, birthOrigin, births, colors, count, edges: lod?.edges ?? edges, labels, lod, names, paths, positions, sizes}
    }

    /**
     * @summary Checks a scene's labels against its nodes and settles them into typed forms.
     * @param {Object} labels
     * @param {Uint32Array|Number[]} labels.nodes The node each label names, in placement order: a frame places the
     * first labels first
     * @param {String[]} labels.texts One text per label
     * @param {Float32Array|Number[]} [labels.sizes] One font size per label in CSS pixels, `labelStyle.size` by
     * default
     * @param {String} [labels.color='#ffffff'] The texts' CSS colour; it arrives with the scene, as every colour does
     * @param {String} [labels.outline='#000000'] The CSS colour stroked under the texts
     * @param {Number} count The scene's nodes
     * @returns {{color: String, nodes: Uint32Array, outline: String, sizes: Float32Array, texts: String[]}}
     * @throws {Error} when the texts or the sizes do not pair with the labels, or a label names no node
     * @protected
     */
    normalizeLabels({color = '#ffffff', nodes, outline = '#000000', sizes, texts}, count) {
        let
            me      = this,
            indices = Uint32Array.from(nodes ?? []),
            size    = sizes ? Float32Array.from(sizes) : new Float32Array(indices.length).fill(me.labelStyle.size);

        if (texts?.length !== indices.length || size.length !== indices.length) {
            throw new Error(`${me.className}: ${indices.length} labels need ${indices.length} texts and sizes, got ${texts?.length ?? 0} and ${size.length}`)
        }

        if (!indices.every(index => index < count)) {
            throw new Error(`${me.className}: every label names one of the ${count} nodes`)
        }

        return {color, nodes: indices, outline, sizes: size, texts: Array.from(texts, String)}
    }

    /**
     * @summary Checks a scene's names against its nodes and settles them: one text per node, `''` for a node the
     * near look leaves unnamed.
     * @param {Object} names
     * @param {Array<String|null>} names.texts One per node; `null` or `undefined` names none
     * @param {String} [names.color='#ffffff'] The texts' CSS colour
     * @param {String} [names.outline='#000000'] The CSS colour stroked under the texts
     * @param {Number} count The scene's nodes
     * @returns {{color: String, outline: String, texts: String[]}}
     * @throws {Error} when the texts do not pair with the nodes
     * @protected
     */
    normalizeNames({color = '#ffffff', outline = '#000000', texts}, count) {
        if (texts?.length !== count) {
            throw new Error(`${this.className}: ${count} nodes need ${count} names, got ${texts?.length ?? 0}`)
        }

        return {color, outline, texts: Array.from(texts, text => text == null ? '' : String(text))}
    }

    /**
     * @summary Draws the owed frame, or owes it to the next slot while the graphics card still has two on their way.
     *
     * An animation slot comes at the pace of the display, however long a frame takes. Without the question a slow card
     * gets more frames than it can draw, and the picture falls behind by every one of them. With two on their way the
     * card always has the next one ready, so a fast one loses nothing.
     * @protected
     */
    onAnimationSlot() {
        let me = this, {canRender, fences, gl} = me;

        // A wait of 0 only asks
        while (canRender && fences.length && gl.clientWaitSync(fences[0], gl.SYNC_FLUSH_COMMANDS_BIT, 0) !== gl.TIMEOUT_EXPIRED) {
            gl.deleteSync(fences.shift())
        }

        if (canRender && fences.length > 1) {
            me.animationId = null;
            me.requestFrame()
        } else {
            me.render();
            canRender && fences.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0))
        }
    }

    /**
     * @summary The context is gone: its GL objects died with it, so they are dropped, not deleted. The
     * default prevented keeps the context restorable; the scene stays for the restore.
     * @param {Event} event
     * @protected
     */
    onContextLost(event) {
        let me = this;

        event.preventDefault();

        me.set({contextLost: true, fences: [], labelProgram: null, program: null, surfaces: null})
    }

    /**
     * @summary The context is back: compile again, size the new buffer, upload the kept scene, draw.
     * @protected
     */
    onContextRestored() {
        let me = this;

        me.contextLost = false;
        me.restores++;

        me.initGl();
        me.canvasSize && me.updateSize(me.canvasSize);
        me.upload();
        me.requestFrame()
    }

    /**
     * @summary The base has acquired the context and sized the buffer: listen for context loss, compile,
     * upload whatever scene arrived first, and owe a frame.
     */
    onGraphMounted() {
        let me = this, {canvas} = me.gl;

        canvas.addEventListener('webglcontextlost',     me.onContextLostHandler);
        canvas.addEventListener('webglcontextrestored', me.onContextRestoredHandler);

        me.initGl();
        me.upload();
        me.requestFrame()
    }

    /**
     * @summary The wheel zooms toward the pointer: the distance scales with the vertical delta, within the zoom
     * range around the fitted distance, and the target moves with it so the point of its depth plane under the
     * pointer stays under the pointer ({@link Neo.canvas.GraphScene.zoomTarget}). Held at a bound of the range,
     * the target stays too. Without a pointer position on this canvas, or with `zoomToPointer` off, the wheel
     * zooms toward the target. It ends a flight and takes the camera.
     * @param {Object} data
     */
    onWheel(data) {
        let me = this, {camera, canvasSize, fittedDistance, mouse, zoom} = me, delta = data.wheel?.deltaY || 0;

        // the step's distance, held within the zoom range
        let dist = Math.min(fittedDistance * zoom.max, Math.max(fittedDistance * zoom.min, camera.dist * Math.exp(delta * zoom.speed)));

        // `mouse` holds this report's position, or the last one when the report carries none
        if (me.zoomToPointer && canvasSize && mouse.x !== -1000 && mouse.y !== -1000) {
            let {css, height, width} = me.picture;

            camera.target = me.constructor.zoomTarget({
                aspect: width / height,
                camera,
                dist,
                fov   : me.fov,
                height: css.height,
                width : css.width,
                x     : mouse.x + (css.x ?? 0),
                y     : mouse.y + (css.y ?? 0)
            })
        }

        me.flightPlan  = null;
        camera.dist    = dist;
        camera.touched = true;
        me.requestFrame()
    }

    /**
     * @summary Moves the target so the grabbed point projects to a canvas position. It measures from where that point
     * is now, so a flight or a wheel step in between cannot let it slip; one that left the view is grabbed anew.
     * @param {Object} position `{x, y}`, canvas-relative, CSS pixels
     * @param {Object} from `{x, y}` before this move
     * @protected
     */
    panTo({x, y}, from) {
        let me                   = this,
            {camera, fov}        = me,
            {css, height, width} = me.picture,
            M                    = me.matrix(false);

        if (!(me.constructor.clipDepth(M, me.panAnchor) > camera.dist / 100)) {
            me.panAnchor = me.grabPoint(from)
        }

        let point = me.constructor.project(M, ...me.panAnchor, css.width, css.height);

        camera.target = me.constructor.panTarget({
            aspect: width / height,
            camera: {...camera, dist: me.constructor.clipDepth(M, me.panAnchor)},
            dx    : x + (css.x ?? 0) - point[0],
            dy    : y + (css.y ?? 0) - point[1],
            fov,
            height: css.height,
            width : css.width
        })
    }

    /**
     * @summary The node under a canvas position: the nearest whose projected centre lies within
     * `pickRadius`, against the current camera, so a hover answers right after an orbit. At the far level
     * no node is drawn, so none answers.
     * @param {Object} data
     * @param {String} [data.canvasId] Optional window canvas identifier
     * @param {Number} data.x          Canvas-relative, CSS pixels
     * @param {Number} data.y          Canvas-relative, CSS pixels
     * @returns {Number} The node's index, or `-1`
     */
    pick(data) {
        let me = this, drawn = me.canvasSize && me.getDrawnPoints();

        if (!drawn || drawn.kind !== 'nodes' || drawn.count < 1) return -1;

        let {M, offsetX, offsetY, pictureHeight, pictureWidth} = me.getViewFrame(data);

        return me.constructor.pickNearest({
            births   : me.scene.births,
            M,
            height   : pictureHeight,
            positions: drawn.positions,
            radius   : me.pickRadius,
            time     : me.getRelativeTime(),
            width    : pictureWidth,
            x        : data.x + offsetX,
            y        : data.y + offsetY
        })
    }

    /**
     * @summary One frame: a flight under way moves the camera first, then the frame clears to the transparent
     * ground and draws the edges the level of detail admits, path lines, their beads and the nodes, or the
     * cluster centroids at the far level, and the labels above them. A level only chooses draw ranges; no buffer
     * changes. A moved moment is a single uniform. Only a flight, a focus change or an eased moment schedules a
     * frame from here; otherwise the next one is owed by the next change.
     */
    render() {
        let me = this, {camera, gl, program, scene, sceneStyle, surfaces} = me;

        me.animationId = null;

        if (!me.canRender) {
            return
        }

        me.flightPlan && me.stepFlight();
        me.focusPlan  && me.stepFocus();
        me.timePlan   && me.stepTime();

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        if (program && surfaces) {
            let
                {level, near} = me.getLodPlan(),
                full          = me.view && me.picture,
                translate     = full && full.width <= program.viewport[0] && full.height <= program.viewport[1],
                relative      = me.getRelativeTime();

            gl.useProgram(program.id);
            if (translate) {
                // Clipping line endpoints at a seam changes rasterization along the entire line.
                gl.viewport(-full.x, gl.canvas.height + full.y - full.height, full.width, full.height)
            }

            gl.uniformMatrix4fv(program.uMvp, false, me.matrix(!translate));
            gl.uniform1f(program.uDist, camera.dist);
            gl.uniform1f(program.uDim, me.focusStyle.dim);
            gl.uniform1f(program.uFocus, me.focusShare);
            gl.uniform1f(program.uFloor, 0);
            gl.uniform1f(program.uScale, me.pointScale());
            gl.uniform1f(program.uRound, 0);
            gl.uniform1f(program.uAlpha, sceneStyle.edgeAlpha);
            gl.uniform1f(program.uTime, relative === null ? (scene.birthMax ?? 0) : relative);

            if (level !== 'full') {
                gl.bindVertexArray(surfaces.clusters.vao);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surfaces.bundles.buffer);
                gl.drawElements(gl.LINES, surfaces.bundles.count, gl.UNSIGNED_INT, 0)
            }

            gl.bindVertexArray(surfaces.nodes.vao);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surfaces.edges.buffer);

            if (level === 'full') {
                gl.drawElements(gl.LINES, surfaces.edges.count, gl.UNSIGNED_INT, 0)
            } else {
                near.forEach(cluster => {
                    let {ranges} = scene.lod, count = ranges[cluster * 2 + 1];

                    // the byte offset of the cluster's first index; four bytes per UNSIGNED_INT
                    count && gl.drawElements(gl.LINES, count, gl.UNSIGNED_INT, ranges[cluster * 2] * 4)
                })
            }

            gl.uniform1f(program.uAlpha, sceneStyle.pathAlpha);
            surfaces.paths.forEach(path => {
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, path.buffer);
                gl.drawElements(gl.LINE_STRIP, path.count, gl.UNSIGNED_INT, 0)
            });

            if (translate) {
                gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
                gl.uniformMatrix4fv(program.uMvp, false, me.matrix())
            }

            gl.uniform1f(program.uRound, 1);

            if (surfaces.beads.count) {
                gl.bindVertexArray(surfaces.beads.vao);
                gl.uniform1f(program.uAlpha, sceneStyle.beadAlpha);
                gl.drawArrays(gl.POINTS, 0, surfaces.beads.count)
            }

            let points = level === 'far' ? surfaces.clusters : surfaces.nodes;

            gl.bindVertexArray(points.vao);
            gl.uniform1f(program.uAlpha, sceneStyle.nodeAlpha);
            // the floor is the nodes' own; the centroids standing in for them at the far level keep their sizes
            level === 'far' || gl.uniform1f(program.uFloor, me.nearFloor());
            gl.drawArrays(gl.POINTS, 0, points.count);
            gl.bindVertexArray(null)
        }

        me.drawLabels();
        me.frames++;
        me.flightPlan || me.focusPlan || me.timePlan ? me.requestFrame() : me.drawnWaiters.splice(0).forEach(resolve => resolve(true))
    }

    /**
     * @summary Owes one frame to the next animation slot; a frame already owed is not doubled.
     */
    requestFrame() {
        let me = this;

        if (me.canRender && !me.animationId) {
            me.animationId = hasRaf ? requestAnimationFrame(me.renderLoop) : setTimeout(me.renderLoop, 16)
        }
    }

    /**
     * @summary Remote entry setting or restoring camera framing. Clamps `dist` to the renderer's `zoom` range and
     * `pitch` to `[-1.45, 1.45]`, and defaults `touched` to `true` so subsequent resizes keep the framing.
     * @param {Object}   camera           Camera parameters
     * @param {Number}   [camera.dist]    Orbit distance from target
     * @param {Number}   [camera.pitch]   Vertical orbit angle in radians
     * @param {Number[]} [camera.target]  3D orbit target `[x, y, z]`
     * @param {Boolean}  [camera.touched] Whether the camera counts as user-positioned (defaults to `true`)
     * @param {Number}   [camera.yaw]     Horizontal orbit angle in radians
     */
    setCamera(camera) {
        if (!camera) return;

        let me                                      = this,
            {camera: current, fittedDistance, zoom} = me,
            {dist, pitch, target, touched, yaw}     = camera;

        me.flightPlan = null;
        Number.isFinite(dist)  && (current.dist  = Math.min(fittedDistance * zoom.max, Math.max(fittedDistance * zoom.min, dist)));
        Number.isFinite(pitch) && (current.pitch = Math.min(1.45, Math.max(-1.45, pitch)));
        Number.isFinite(yaw)   && (current.yaw   = yaw);
        Array.isArray(target) && target.length === 3 && target.every(Number.isFinite) && (current.target = [...target]);
        current.touched = touched === undefined ? true : Boolean(touched);
        me.requestFrame()
    }

    /**
     * @summary Remote entry: brings nodes forward ({@link #focus}) and answers the nodes in focus, so an app can list
     * them. `{nodes, depth = 1}` focuses the nodes and everything within `depth` edges of them, `{path: [from, to]}`
     * the shortest path between two nodes; the rest dims to `focusStyle.dim` over `focusStyle.duration`. `null`, or a
     * call carrying only its routing key, ends the focus. Two nodes without a connection, or indices the scene lacks,
     * answer nothing and dim nothing.
     * @param {Object|null} focus
     * @param {Number} [focus.depth=1]
     * @param {Number[]} [focus.nodes]
     * @param {Number[]} [focus.path] `[from, to]`
     * @param {String} [focus.windowId] Routing only
     * @returns {Uint32Array} The nodes in focus, nearer rings or the path's order first; empty without a focus
     * @throws {Error} when {@link #beforeSetFocus} refuses the focus
     */
    setFocus(focus) {
        let me = this, {windowId, ...content} = focus ?? {};

        me.focus = Object.keys(content).length ? content : null;

        return me.focused?.slice() ?? new Uint32Array(0)
    }

    /**
     * @summary Remote entry: updates label styling and rebuilds label atlases when needed.
     * @param {Object} [style]
     */
    setLabelStyle(style) {
        let me = this;

        me.labelStyle = {...me.constructor.config.labelStyle, ...style};
        me.surfaces?.labels && me.uploadLabels();
        me.surfaces?.names  && me.disposeAtlas('names');
        me.requestFrame()
    }

    /**
     * @summary Remote entry: the App Worker hands over a scene (see `normalizeScene`), or `null` to clear
     * the surface. It uploads, frames an untouched camera and owes a frame. A call carrying only its routing
     * key clears too. A focus stays and is searched again in the new scene, at once.
     * @param {Object|null} scene
     * @param {String} [scene.windowId] Routing only
     * @throws {Error} when `normalizeScene` refuses the scene: the call rejects and the drawn scene stays
     */
    setScene(scene) {
        let me = this, {canvasId, windowId, ...content} = scene ?? {};

        me.scene  = Object.keys(content).length ? me.normalizeScene(content) : null;
        me.sphere = me.constructor.boundingSphere(me.scene?.positions ?? new Float32Array(0));

        // a pan under way holds a point of the scene that left; its next move grabs one of this scene
        me.set({panAnchor: null, timePlan: null});
        me.applyFocus(false);
        me.upload();
        me.fit();
        me.requestFrame()
    }

    /**
     * @summary Remote entry: updates scene look alphas and bead styling, re-uploading bead geometry when
     * `beadSize` or `beadsPerLeg` changes.
     * @param {Object} [style]
     */
    setSceneStyle(style) {
        let me         = this,
            prev       = me.sceneStyle,
            next       = {...me.constructor.config.sceneStyle, ...style},
            beadsDirty = prev.beadSize !== next.beadSize || prev.beadsPerLeg !== next.beadsPerLeg;

        me.sceneStyle = next;
        beadsDirty && me.surfaces && me.rebuildBeads();
        me.requestFrame()
    }

    /**
     * @summary Remote entry: shows the scene as of `time`, the scene's own birth unit, or `null` for every node.
     * With a `duration` in milliseconds it eases there from the shown moment and owes frames until it lands; a
     * duration of `0`, or a user with `prefers-reduced-motion`, jumps there at once. `null`, or a call carrying
     * only its routing key, shows the whole scene. Moving the moment uploads nothing: one uniform and one frame.
     * @param {Object|null} [data={}]
     * @param {Number} [data.duration=0] Milliseconds; `0` lands at once
     * @param {Number|null} [data.time=null] The shown moment; `null` shows the whole scene
     * @param {String} [data.windowId] Routing only
     */
    setTime(data = {}) {
        let me = this,
            {duration = 0, time = null}     = typeof data === 'number' ? {time: data} : (data ?? {}),
            {birthMax, birthOrigin, births} = me.scene ?? {},
            from                            = me.getRelativeTime();

        me.timePlan = null;
        me.time     = time;

        if (duration > 0 && births && !Neo.config.prefersReducedMotion) {
            let to = time === null ? birthMax : Math.fround(time - birthOrigin);

            if ((from === null ? birthMax : from) !== to) {
                me.timePlan = {
                    duration,
                    from : from === null ? birthMax : from,
                    shown: from === null ? birthMax : from,
                    start: null,
                    to
                }
            }
        }

        me.requestFrame()
    }

    /**
     * @summary Remote entry selecting a part in CSS pixels. Null or a routing key alone restores the whole canvas.
     * @param {Object|null} view
     * @param {Number} view.height Full picture height
     * @param {Number} view.width Full picture width
     * @param {Number} view.x Canvas left
     * @param {Number} view.y Canvas top
     * @param {String} [view.windowId] Routing only
     */
    setView(view) {
        let {height, width, x = 0, y = 0} = view ?? {};

        this.view = width == null ? null : {height, width, x, y}
    }

    /**
     * @summary Moves the camera by one relative keyboard step, atomically against its current state.
     * @param {Object} [data={}]
     * @param {Number} [data.yaw=0]   Horizontal orbit delta in radians
     * @param {Number} [data.pitch=0] Vertical orbit delta in radians
     * @param {Number} [data.dx=0]    Horizontal pan in CSS pixels
     * @param {Number} [data.dy=0]    Vertical pan in CSS pixels
     * @param {Number} [data.zoom=1]  Distance multiplier
     */
    stepCamera({dx=0, dy=0, pitch=0, yaw=0, zoom=1}={}) {
        let me     = this, {camera, fov} = me, {css} = me.picture,
            target = (dx || dy) && css?.width > 0 && css?.height > 0
                ? me.constructor.panTarget({aspect: css.width / css.height, camera, dx, dy, fov, height: css.height, width: css.width})
                : camera.target;

        me.setCamera({dist: camera.dist * zoom, pitch: camera.pitch + pitch, target, yaw: camera.yaw + yaw})
    }

    /**
     * @summary Remote entry: renders the scene at the requested pixel dimensions as an image Blob without
     * altering the visible canvas, camera, or live WebGL state.
     * @param {Object} [options={}]
     * @param {String|null} [options.background=null] CSS background colour, or `null` for transparent ground
     * @param {Number} options.height Output height in pixels
     * @param {Number} [options.quality] Encoder quality for lossy formats
     * @param {Object|null} [options.tileOrigin=null] Optional `{x, y}` tile grid offset in pixels
     * @param {Number|null} [options.tileSize=null] Optional tile edge length cap in pixels
     * @param {String} [options.type='image/png'] Output MIME type
     * @param {Number} options.width Output width in pixels
     * @returns {Promise<Blob>}
     */
    toBlob(options = {}) {
        return exportPosterBlob(this, options)
    }

    /**
     * @summary Pointer reports pan or orbit while a press from this canvas is held; the base keeps the state.
     * @param {Object} data
     */
    updateMouseState(data) {
        let me = this, {camera, mouse, orbitSpeed, panButtons} = me;

        super.updateMouseState(data);

        let css = me.canvasSize && me.picture.css,
            pan = !data.leave && ((mouse.pressedButtons & panButtons.buttons) ||
            (panButtons.shiftPrimary && mouse.shiftKey && (mouse.pressedButtons & 1)));

        // a press grabs where it is; a gesture that turns into a pan grabs where the pointer came from
        let from = {x: mouse.x - (data.down ? 0 : mouse.dx), y: mouse.y - (data.down ? 0 : mouse.dy)};

        if (!pan) {
            me.panAnchor = null
        } else if (css?.width > 0 && css?.height > 0) {
            me.panAnchor ??= me.grabPoint(from)
        }

        if (!data.leave && !data.down && !data.up && (mouse.dx || mouse.dy) && (pan || (mouse.pressedButtons & 1))) {
            if (pan) {
                if (!(css?.width > 0 && css?.height > 0)) return;

                me.panTo(mouse, from)
            } else {
                camera.yaw   += mouse.dx * orbitSpeed;
                camera.pitch  = Math.min(1.45, Math.max(-1.45, camera.pitch + mouse.dy * orbitSpeed))
            }
            me.flightPlan  = null;
            camera.touched = true;
            me.requestFrame()
        }
    }

    /**
     * @summary The theme changed. Colours arrive with the scene, so the picture just follows; a subclass that
     * colours by theme sends the scene again.
     * @param {Number} width
     * @param {Number} height
     */
    updateResources(width, height) {
        this.requestFrame()
    }

    /**
     * @summary Sizes the drawing buffer at the size message's `devicePixelRatio` and the viewport with it. A new
     * ratio draws the label atlas again and drops the names' one, which the next frame draws anew, so the texts stay
     * crisp.
     * @param {Object} size
     * @param {Number} size.height CSS pixels
     * @param {Number} size.width CSS pixels
     * @param {Number} [size.devicePixelRatio=1]
     * @param {String} [size.windowId] Routing only
     */
    updateSize(size) {
        let me = this, {gl} = me;

        me.canvasSize = size;

        if (gl && !me.contextLost) {
            let ratio  = size.devicePixelRatio || 1,
                width  = Math.max(1, Math.floor(size.width  * ratio)),
                height = Math.max(1, Math.floor(size.height * ratio));

            gl.canvas.width  = width;
            gl.canvas.height = height;
            gl.viewport(0, 0, width, height);
            me.surfaces?.labels && me.surfaces.labels.ratio !== ratio && me.uploadLabels();
            me.surfaces?.names  && me.surfaces.names.ratio  !== ratio && me.disposeAtlas('names');
            me.fit();
            me.requestFrame()
        }
    }

    /**
     * @summary Remote entry: answers once the canvas shows the current state, which a host needs to say its pixels
     * are drawn ({@link Neo.component.Canvas#drawn}). A change only owes a frame, and `setScene` answers before that
     * frame draws, so the answer waits until no frame is owed and no flight or focus change eases: `true` then, at
     * once when that already holds after a drawn frame, and `false` when `clearGraph` drops the graph first.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        let me = this;

        return me.frames > 0 && !me.animationId && !me.flightPlan && !me.focusPlan && !me.timePlan ? Promise.resolve(true) : new Promise(resolve => me.drawnWaiters.push(resolve))
    }

    /**
     * @summary A label atlas's GL objects: its texture, bound, sampled linearly and clamped at its edges, and the
     * vertex array its frames fill with quads, one interleaved buffer of clip-space x, y and the atlas's u, v per
     * vertex.
     * @returns {{quads: WebGLBuffer, texture: WebGLTexture, vao: WebGLVertexArrayObject}}
     * @protected
     */
    atlasObjects() {
        let {gl} = this, texture = gl.createTexture(), quads = gl.createBuffer(), vao = gl.createVertexArray();

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, quads);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
        gl.bindVertexArray(null);

        return {quads, texture, vao}
    }

    /**
     * @summary Compiles and links a program and looks up its uniforms: the scene's by default.
     * @param {Object} [shaders=SHADERS] `{fragment, vertex}` sources
     * @param {String[]} [uniforms=['uAlpha', 'uDim', 'uDist', 'uFloor', 'uFocus', 'uMvp', 'uRound', 'uScale', 'uTime']]
     * @returns {Object} `{id}` and a location per uniform name
     * @protected
     */
    compile(shaders = SHADERS, uniforms = ['uAlpha', 'uDim', 'uDist', 'uFloor', 'uFocus', 'uMvp', 'uRound', 'uScale', 'uTime']) {
        let me     = this,
            {gl}   = me,
            shader = (type, source) => {
                let id = gl.createShader(type);

                gl.shaderSource(id, source);
                gl.compileShader(id);

                if (!gl.getShaderParameter(id, gl.COMPILE_STATUS)) {
                    throw new Error(`${me.className}: ${gl.getShaderInfoLog(id)}`)
                }

                return id
            },
            id = gl.createProgram();

        gl.attachShader(id, shader(gl.VERTEX_SHADER, shaders.vertex));
        gl.attachShader(id, shader(gl.FRAGMENT_SHADER, shaders.fragment));
        gl.linkProgram(id);

        if (!gl.getProgramParameter(id, gl.LINK_STATUS)) {
            throw new Error(`${me.className}: ${gl.getProgramInfoLog(id)}`)
        }

        return {id, ...Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(id, name)]))}
    }

    /**
     * @summary Deletes the uploaded scene's GL objects, if any. After a context loss they are already gone.
     * @protected
     */
    dispose() {
        let {contextLost, gl, surfaces} = this;

        this.disposeAtlas('labels');
        this.disposeAtlas('names');

        if (gl && surfaces && !contextLost) {
            ['beads', 'clusters', 'nodes'].forEach(key => {
                surfaces[key]?.buffers.forEach(buffer => gl.deleteBuffer(buffer));
                surfaces[key] && gl.deleteVertexArray(surfaces[key].vao)
            });

            [surfaces.bundles, surfaces.edges, ...surfaces.paths].forEach(index => index && gl.deleteBuffer(index.buffer))
        }

        this.surfaces = null;
        this.sceneGeneration++
    }

    /**
     * @summary Deletes a label atlas's GL objects, if any. After a context loss they are already gone.
     * @param {String} key `'labels'` for the scene's labels, `'names'` for its near names
     * @protected
     */
    disposeAtlas(key) {
        let {contextLost, gl, surfaces} = this, atlas = surfaces?.[key];

        if (atlas) {
            if (gl && !contextLost) {
                gl.deleteTexture(atlas.texture);
                gl.deleteBuffer(atlas.quads);
                gl.deleteVertexArray(atlas.vao)
            }

            surfaces[key] = null
        }
    }

    /**
     * @summary Draws labels from one atlas as quads at an opacity, each snapped to whole pixels.
     * @param {Object} atlas `{height, quads, texture, vao, width}`
     * @param {Object[]} items `{box, centre, origin}` each: the label's box and centre on the surface and its top-left
     * corner in the atlas, in drawing-buffer pixels
     * @param {Number} alpha
     * @protected
     */
    drawAtlas(atlas, items, alpha) {
        let me = this, {gl, labelProgram} = me, {height, width} = gl.canvas, quads = new Float32Array(items.length * 24);

        items.forEach(({box: [w, h], centre: [x, y], origin: [u, v]}, quad) => {
            let
                left     = Math.round(x - w / 2) / width * 2 - 1,
                right    = left + w / width * 2,
                top      = 1 - Math.round(y - h / 2) / height * 2,
                bottom   = top - h / height * 2,
                [u0, u1] = [u / atlas.width, (u + w) / atlas.width],
                [v0, v1] = [v / atlas.height, (v + h) / atlas.height];

            // two triangles, the atlas's rows top down
            quads.set([left, top, u0, v0,  right, top, u1, v0,  left, bottom, u0, v1,  left, bottom, u0, v1,  right, top, u1, v0,  right, bottom, u1, v1], quad * 24)
        });

        gl.bindVertexArray(atlas.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, atlas.quads);
        gl.bufferData(gl.ARRAY_BUFFER, quads, gl.DYNAMIC_DRAW);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlas.texture);
        gl.uniform1i(labelProgram.uAtlas, 0);
        gl.uniform1f(labelProgram.uAlpha, alpha);
        gl.drawArrays(gl.TRIANGLES, 0, items.length * 6)
    }

    /**
     * @summary Draws the labels this frame places ({@link #frameLabels}) in the premultiplied blend, then leaves
     * the blend as it found it: the scene's own from their atlas, the near names from theirs at the near look's
     * opacity. A name enters its cell of the names' atlas when it first places ({@link Neo.canvas.GraphScene.claimCells});
     * one left without a cell waits for a later frame. The labels drawn become `drawnLabels`.
     * @protected
     */
    drawLabels() {
        let me = this, {gl, labelProgram, scene, surfaces} = me;

        me.drawnLabels = [];

        if (!labelProgram || !surfaces || !surfaces.labels && !scene.names) {
            return
        }

        let {names, own, share} = me.frameLabels(), ratio = me.canvasSize?.devicePixelRatio || 1;
        let named               = [];

        if (!own.length && !names.length) {
            return
        }

        let blend = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(name => gl.getParameter(name));

        gl.useProgram(labelProgram.id);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        own.length && me.drawAtlas(surfaces.labels, own.map(label => ({...label, origin: surfaces.labels.origins[label.label]})), 1);

        let atlas = names.length && (surfaces.names ?? me.uploadNames());

        if (atlas) {
            let {cells, fresh} = me.constructor.claimCells(atlas.table, names.map(name => name.node));

            named = names.map((name, index) => ({...name, cell: cells[index]})).filter(name => name.cell !== null);

            me.drawNames(atlas, named.filter(name => fresh.includes(name.cell)));
            me.drawAtlas(atlas, named.map(name => ({...name, origin: [name.cell % atlas.columns * atlas.cell.width, Math.floor(name.cell / atlas.columns) * atlas.cell.height]})), share)
        }

        gl.blendFuncSeparate(...blend);
        gl.bindVertexArray(null);

        me.drawnLabels = [...own, ...named].map(({node, point, text}) => ({index: node, text, x: point[0] / ratio, y: point[1] / ratio}))
    }

    /**
     * @summary Draws names into their cells of the names' atlas, each over a cleared cell, fill over outline, cut with
     * an ellipsis where it is wider than the cell.
     * @param {Object} atlas The names' atlas ({@link #uploadNames})
     * @param {Object[]} names `{cell, text}` each
     * @protected
     */
    drawNames(atlas, names) {
        let {gl} = this, {canvas, cell, columns, context} = atlas, room = cell.width - 2 * cell.pad;

        if (!names.length) {
            return
        }

        gl.bindTexture(gl.TEXTURE_2D, atlas.texture);
        // the program composites premultiplied colour
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

        names.forEach(({cell: index, text}) => {
            let fit = text;

            if (context.measureText(text).width > room) {
                // by code points, so a character outside the basic plane is never cut in half
                let chars = [...text];
                let low   = 0, high = chars.length;

                while (low < high) {
                    let middle = (low + high + 1) >> 1;

                    if (context.measureText(chars.slice(0, middle).join('') + '…').width <= room) {
                        low = middle
                    } else {
                        high = middle - 1
                    }
                }

                fit = chars.slice(0, low).join('') + '…'
            }

            context.clearRect(0, 0, canvas.width, canvas.height);
            context.strokeText(fit, cell.pad, cell.height / 2);
            context.fillText(fit, cell.pad, cell.height / 2);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, index % columns * cell.width, Math.floor(index / columns) * cell.height, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
        });

        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    }

    /**
     * @summary Frames the scene: an untouched camera centres on the bounding sphere and moves to the distance
     * at which the sphere fills its share of the surface. A camera the pointer took keeps its framing.
     * @protected
     */
    fit() {
        let me = this, {camera, gl, picture, sphere} = me;

        if (gl && gl.canvas.height) {
            me.fittedDistance = me.constructor.fitDistance({aspect: picture.width / picture.height, fill: me.fill, fov: me.fov, radius: sphere.radius});

            if (!camera.touched) {
                camera.dist   = me.fittedDistance;
                camera.target = [...sphere.center]
            }
        }
    }

    /**
     * @summary The labels this frame places ({@link Neo.canvas.GraphScene.placeLabels}): the scene's own first, in
     * their order, then, while the near look shows and the frame draws nodes, the names of the nodes nearest the
     * camera's target, nearest first, each above its point as drawn. The scene's own clear the floor's radius as the
     * floor enlarges their points, and sit as before without one. A node the scene labels itself, or whose name is
     * empty, is not named again. With a focus, the labels and names of nodes in focus place before the dimmed ones',
     * and the names are drawn from the nodes in focus nearest the target first. Each label comes as
     * `{box, centre, node, point, text}` in drawing-buffer pixels, the scene's own with its `label` index, a name with
     * its point's drawn `radius`.
     * @returns {{names: Object[], own: Object[], share: Number}} `share` is how far the near look has arrived, the
     * names' opacity
     * @protected
     */
    frameLabels() {
        let me               = this,
            {camera, scene}  = me,
            {height, width}  = me.picture,
            {gap, lift, max} = me.labelStyle,
            atlas            = me.surfaces?.labels,
            level            = me.getLodLevel(),
            share            = level === 'far' ? 0 : me.getNearShare(),
            ratio            = me.canvasSize?.devicePixelRatio || 1,
            M                = me.matrix(false),
            at               = point => me.constructor.project(M, point[0], point[1], point[2], width, height),
            // a point's depth relative to the camera distance is its clip w over that distance
            depthOf          = ([x, y, z]) => (M[3] * x + M[7] * y + M[11] * z + M[15]) / camera.dist,
            floor            = level === 'far' ? 0 : me.nearFloor(),
            dims             = me.focused?.length ? me.focusDims : null,
            // the end of a node's focus pair: `1` while a focus dims it
            dimmed           = node => dims?.[node * 2 + 1] === 1,
            relative         = me.getRelativeTime(),
            clusterBirths    = level === 'far' && scene.lod?.births ? scene.lod : null,
            births           = scene.births,
            born             = relative === null ? () => true : node => (
                clusterBirths ? clusterBirths.births[clusterBirths.clusterOf[node]] : births ? births[node] : 0
            ) <= relative,
            own              = [],
            names            = [];

        if (atlas) {
            let {nodes, texts} = scene.labels,
                points         = me.constructor.labelAnchors({lod: level === 'far' ? scene.lod : null, nodes, positions: scene.positions}),
                anchors        = Array.from(nodes, (node, label) => atlas.origins[label] && born(node) ? at(points.subarray(label * 3, label * 3 + 3)) : null),
                radii          = floor > 0 ? Array.from(nodes, (node, label) => floor / Math.max(depthOf(points.subarray(label * 3, label * 3 + 3)), 0.1) / 2) : null,
                centres        = me.constructor.labelCentres({anchors, boxes: atlas.boxes, lift: lift * ratio, radii});

            nodes.forEach((node, label) => own.push({box: atlas.boxes[label], centre: centres[label], label, node, point: anchors[label], text: texts[label]}))
        }

        if (share > 0 && scene.names) {
            let
                {positions, sizes} = scene,
                {texts}            = scene.names,
                labelled           = new Set(scene.labels?.nodes),
                cell               = me.nameCell(),
                scale              = me.pointScale(),
                {candidates}       = me.nearStyle,
                named              = node => texts[node] !== '' && !labelled.has(node),
                nodes              = me.constructor.nearestNodes({accept: node => named(node) && born(node) && !dimmed(node), limit: candidates, positions, target: camera.target});

            if (dims) {
                nodes.push(...me.constructor.nearestNodes({accept: node => named(node) && born(node) && dimmed(node), limit: candidates - nodes.length, positions, target: camera.target}))
            }

            let
                widths  = me.measureNames(nodes.map(node => texts[node])),
                anchors = nodes.map(node => at(positions.subarray(node * 3, node * 3 + 3))),
                boxes   = widths.map(textWidth => [Math.min(cell.width, Math.ceil(textWidth) + 2 * cell.pad), cell.height]),
                radii   = nodes.map(node => me.constructor.pointSize({depth: depthOf(positions.subarray(node * 3, node * 3 + 3)), floor, scale, size: sizes[node]}) / 2),
                centres = me.constructor.labelCentres({anchors, boxes, lift: lift * ratio, radii});

            nodes.forEach((node, index) => names.push({box: boxes[index], centre: centres[index], node, point: anchors[index], radius: radii[index], text: texts[node]}))
        }

        let candidates = [...own, ...names];

        // in focus, its labels and names place first, each group in its own order
        dims && (candidates = [...candidates.filter(label => !dimmed(label.node)), ...candidates.filter(label => dimmed(label.node))]);

        let placed = me.constructor.placeLabels({anchors: candidates.map(label => label.centre), boxes: candidates.map(label => label.box), gap: gap * ratio, height, max, width}).map(index => candidates[index]);

        if (me.view) {
            // Resolve competition globally before clipping. Both neighbours draw a box that straddles their seam.
            let {canvas} = me.gl, {x, y} = me.picture;

            placed = placed.filter(({box: [w, h], centre, point}) => {
                centre[0] -= x;
                centre[1] -= y;
                point[0]  -= x;
                point[1]  -= y;

                let left = Math.round(centre[0] - w / 2), top = Math.round(centre[1] - h / 2);

                return left < canvas.width && top < canvas.height && left + w > 0 && top + h > 0
            })
        }

        return {
            names: placed.filter(label => label.label === undefined),
            own  : placed.filter(label => label.label !== undefined),
            share
        }
    }

    /**
     * @summary An index buffer.
     * @param {Uint32Array} indices
     * @returns {{buffer: WebGLBuffer, count: Number}}
     * @protected
     */
    indexBuffer(indices) {
        let {gl} = this, buffer = gl.createBuffer();

        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

        return {buffer, count: indices.length}
    }

    /**
     * @summary The camera projection for this canvas or the full picture.
     * @param {Boolean} [crop=true] Apply the canvas offset and extent
     * @returns {Float32Array}
     * @protected
     */
    matrix(crop = true) {
        let me     = this,
            full   = me.picture,
            aspect = me.gl || me.view ? full.width / full.height : 1,
            M      = me.constructor.orbitMatrix(me.camera, aspect, me.fov);

        if (crop && me.view && me.gl) {
            let {height, width} = me.gl.canvas;

            return me.constructor.viewMatrix(M, {full, part: {height, width, x: full.x, y: full.y}})
        }

        return M
    }

    /**
     * @summary Each text's width in drawing-buffer pixels, in the labels' font at the drawing buffer's pixel ratio.
     * @param {String[]} texts
     * @returns {Number[]}
     * @protected
     */
    measureNames(texts) {
        let me = this, {family, size, weight} = me.labelStyle;

        me.nameContext ??= new OffscreenCanvas(1, 1).getContext('2d');
        me.nameContext.font = `${weight} ${size * (me.canvasSize?.devicePixelRatio || 1)}px ${family}`;

        return texts.map(text => me.nameContext.measureText(text).width)
    }

    /**
     * @summary A cell of the names' atlas in drawing-buffer pixels: `nearStyle.width` wide and the labels' font tall
     * at the drawing buffer's pixel ratio, each with the outline's `pad` on both sides, as the scene's labels measure.
     * @returns {{height: Number, pad: Number, width: Number}}
     * @protected
     */
    nameCell() {
        let me = this, {outline, size} = me.labelStyle, ratio = me.canvasSize?.devicePixelRatio || 1, pad = Math.ceil(outline * ratio) + 1;

        return {height: Math.ceil(size * ratio * 1.3) + 2 * pad, pad, width: Math.ceil(me.nearStyle.width * ratio) + 2 * pad}
    }

    /**
     * @summary The surface's scale for point sizes: the drawing buffer's shorter side over 400.
     * @returns {Number}
     * @protected
     */
    pointScale() {
        let {height, width} = this.picture;

        return Math.min(width, height) / 400
    }

    /**
     * @summary Rebuilds `surfaces.beads` from the current `sceneStyle` (`beadSize`, `beadsPerLeg`), disposing
     * any previous bead GPU buffers and VAO first and re-binding focus attributes.
     * @protected
     */
    rebuildBeads() {
        let me = this, {gl, scene, sceneStyle, surfaces} = me;

        if (!gl || me.contextLost || !scene || !surfaces) {
            return
        }

        if (surfaces.beads) {
            surfaces.beads.buffers.forEach(buffer => gl.deleteBuffer(buffer));
            gl.deleteVertexArray(surfaces.beads.vao)
        }

        let {beadsPerLeg, beadSize}            = sceneStyle,
            {births, colors, paths, positions} = scene,
            beadPositions                      = me.constructor.sampleLegs({beadsPerLeg, paths, values: positions, width: 3}),
            beadColors                         = me.constructor.sampleLegs({beadsPerLeg, paths, values: colors, width: 3}),
            beadSizes                          = new Float32Array(beadPositions.length / 3).fill(beadSize),
            beadBirths                         = births ? me.constructor.sampleLegBirths({beadsPerLeg, births, paths}) : null;

        surfaces.beads = me.vertexArray(beadPositions, beadColors, beadSizes, beadBirths);
        gl.bindVertexArray(null);
        me.uploadFocus()
    }

    /**
     * @summary Moves the camera to where the flight is now ({@link Neo.canvas.GraphScene.flightStep}). The
     * flight's clock starts at its first step, and its last step lands exactly on the end and ends it.
     * @protected
     */
    stepFlight() {
        let me = this, plan = me.flightPlan, now = performance.now();

        plan.start ??= now;

        if (plan.duration > 0 && now - plan.start < plan.duration) {
            Object.assign(me.camera, me.constructor.flightStep(plan, (now - plan.start) / plan.duration))
        } else {
            Object.assign(me.camera, {dist: plan.to.dist, target: [...plan.to.target]});
            me.flightPlan = null
        }
    }

    /**
     * @summary Moves the focus change on: `focusShare` eases in and out over its duration, whose clock starts at its
     * first step, and its last step lands on `1` and ends it.
     * @protected
     */
    stepFocus() {
        let me = this, plan = me.focusPlan, now = performance.now();

        plan.start ??= now;

        let share = Math.min(1, (now - plan.start) / plan.duration);

        me.focusShare = share * share * (3 - 2 * share);
        share < 1 || (me.focusPlan = null)
    }

    /**
     * @summary Moves the eased moment on: it eases in and out over its duration, whose clock starts at its first
     * step, and its last step lands exactly on the target and ends the plan, so no frame is owed after it.
     * @protected
     */
    stepTime() {
        let me = this, plan = me.timePlan, now = performance.now();

        plan.start ??= now;

        let share = Math.min(1, (now - plan.start) / plan.duration), eased = share * share * (3 - 2 * share);

        if (share < 1) {
            plan.shown = plan.from + (plan.to - plan.from) * eased
        } else {
            plan.shown = plan.to;
            me.timePlan = null
        }
    }

    /**
     * @summary Uploads the current scene: the node arrays, the edge and path indices, and the beads sampled
     * along every path leg. Nothing to draw leaves `surfaces` null.
     * @protected
     */
    upload() {
        let me = this, {gl, scene, sceneStyle} = me;

        me.dispose();

        if (!gl || !me.program || me.contextLost || !scene || scene.count === 0) {
            return
        }

        let {beadsPerLeg, beadSize}            = sceneStyle,
            {births, colors, paths, positions} = scene,
            beadPositions                      = me.constructor.sampleLegs({beadsPerLeg, paths, values: positions, width: 3}),
            beadColors                         = me.constructor.sampleLegs({beadsPerLeg, paths, values: colors, width: 3}),
            beadSizes                          = new Float32Array(beadPositions.length / 3).fill(beadSize),
            beadBirths                         = births ? me.constructor.sampleLegBirths({beadsPerLeg, births, paths}) : null;

        me.surfaces = {
            beads   : me.vertexArray(beadPositions, beadColors, beadSizes, beadBirths),
            bundles : scene.lod ? me.indexBuffer(scene.lod.bundles) : null,
            clusters: scene.lod ? me.vertexArray(scene.lod.centroids, scene.lod.colors, scene.lod.sizes, scene.lod.births) : null,
            nodes   : me.vertexArray(positions, colors, scene.sizes, births),
            edges   : me.indexBuffer(scene.edges),
            labels  : null,
            names   : null,
            paths   : paths.map(path => me.indexBuffer(path))
        };

        gl.bindVertexArray(null);
        me.rebuildBeads();
        me.uploadLabels()
    }

    /**
     * @summary Uploads the focus pairs as the fourth attribute of the nodes' vertex array (`focusDims`) and of the
     * beads' (sampled along the path legs, as their colours are), or turns the attribute off without them, so every
     * vertex reads `0, 0` and none dims. Nothing uploaded leaves this a no-op.
     * @protected
     */
    uploadFocus() {
        let me = this, {focusDims, gl, scene, surfaces} = me;

        if (!gl || me.contextLost || !surfaces?.nodes) {
            return
        }

        let beads = focusDims && me.constructor.sampleLegs({beadsPerLeg: me.sceneStyle.beadsPerLeg, paths: scene.paths, values: focusDims, width: 2});

        [[surfaces.nodes, focusDims], [surfaces.beads, beads]].forEach(([surface, pairs]) => {
            gl.bindVertexArray(surface.vao);

            if (pairs) {
                if (!surface.focus) {
                    surface.focus = gl.createBuffer();
                    surface.buffers.push(surface.focus)
                }

                gl.bindBuffer(gl.ARRAY_BUFFER, surface.focus);
                gl.bufferData(gl.ARRAY_BUFFER, pairs, gl.DYNAMIC_DRAW);
                gl.enableVertexAttribArray(3);
                gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0)
            } else {
                gl.disableVertexAttribArray(3)
            }
        });

        gl.bindVertexArray(null)
    }

    /**
     * @summary Draws each label's text once into the atlas texture, at the drawing buffer's pixel ratio, fill
     * over outline, row by row, and readies the vertex array the frames fill with quads. The atlas holds what
     * fits in 2048 drawing-buffer pixels square ({@link Neo.canvas.GraphScene.packLabels}): a label it cannot
     * hold whole is never drawn into it nor placed. A scene without labels uploads none.
     * @protected
     */
    uploadLabels() {
        let me = this, {gl, scene, surfaces} = me, labels = scene?.labels;

        me.disposeAtlas('labels');

        if (!surfaces || !labels?.nodes.length) {
            return
        }

        let
            ratio                     = me.canvasSize?.devicePixelRatio || 1,
            {family, outline, weight} = me.labelStyle,
            pad                       = Math.ceil(outline * ratio) + 1,
            limit                     = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE)),
            canvas                    = new OffscreenCanvas(1, 1),
            context                   = canvas.getContext('2d'),
            fonts                     = Array.from(labels.sizes, size => `${weight} ${size * ratio}px ${family}`),
            // measured whole, so a text wider than the atlas is left out instead of clipped
            boxes                     = labels.texts.map((text, label) => {
                context.font = fonts[label];

                return [Math.ceil(context.measureText(text).width) + 2 * pad, Math.ceil(labels.sizes[label] * ratio * 1.3) + 2 * pad]
            }),
            {height, origins, width}  = me.constructor.packLabels({boxes, limit});

        // sizing the canvas resets its context state, so the look is set after it
        canvas.width  = width;
        canvas.height = height;

        context.fillStyle    = labels.color;
        context.lineJoin     = 'round';
        // a stroke straddles the glyph's edge: twice the outline shows the outline outside it
        context.lineWidth    = 2 * outline * ratio;
        context.strokeStyle  = labels.outline;
        context.textBaseline = 'middle';

        labels.texts.forEach((text, label) => {
            if (origins[label]) {
                let [left, top] = origins[label], middle = top + boxes[label][1] / 2;

                context.font = fonts[label];
                context.strokeText(text, left + pad, middle);
                context.fillText(text, left + pad, middle)
            }
        });

        let objects = me.atlasObjects();

        // the program composites premultiplied colour
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

        surfaces.labels = {...objects, boxes, count: origins.filter(Boolean).length, height, origins, ratio, width}
    }

    /**
     * @summary Readies the names' atlas at the drawing buffer's pixel ratio: rows of {@link #nameCell cells}, enough
     * for twice the labels a frame draws, so an orbit's next frame finds most of its names already drawn. The cells
     * start empty and keep the names' colours. An atlas without room for one cell readies none.
     * @returns {Object|null} The atlas, kept as `surfaces.names`, with its {@link Neo.canvas.GraphScene.nameCells cell table}
     * @protected
     */
    uploadNames() {
        let me      = this,
            {gl}    = me,
            cell    = me.nameCell(),
            limit   = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE)),
            columns = Math.floor(limit / cell.width),
            rows    = Math.min(Math.floor(limit / cell.height), Math.ceil(2 * me.labelStyle.max / Math.max(1, columns)));

        if (columns < 1 || rows < 1) {
            return null
        }

        let
            {color, outline}       = me.scene.names,
            {family, size, weight} = me.labelStyle,
            ratio                  = me.canvasSize?.devicePixelRatio || 1,
            canvas                 = new OffscreenCanvas(cell.width, cell.height),
            context                = canvas.getContext('2d'),
            atlas                  = {...me.atlasObjects(), canvas, cell, columns, context, height: rows * cell.height, ratio, table: me.constructor.nameCells(columns * rows), width: columns * cell.width};

        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.width, atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

        // the canvas keeps its size, so its look holds for every name drawn into it
        context.fillStyle    = color;
        context.font         = `${weight} ${size * ratio}px ${family}`;
        context.lineJoin     = 'round';
        // a stroke straddles the glyph's edge: twice the outline shows the outline outside it
        context.lineWidth    = 2 * me.labelStyle.outline * ratio;
        context.strokeStyle  = outline;
        context.textBaseline = 'middle';

        me.surfaces.names = atlas;

        return atlas
    }

    /**
     * @summary A vertex array with the program's three attributes uploaded once and, when the scene carries births,
     * the birth as the fourth; without births the attribute stays off so every vertex reads `0` and is always there.
     * @param {Float32Array} positions
     * @param {Float32Array} colors
     * @param {Float32Array} sizes
     * @param {Float32Array|null} [births=null]
     * @returns {{births: WebGLBuffer|null, vao: WebGLVertexArrayObject, buffers: WebGLBuffer[], count: Number}}
     * @protected
     */
    vertexArray(positions, colors, sizes, births = null) {
        let {gl} = this, vao = gl.createVertexArray(), buffers = [], birthBuffer = null;

        gl.bindVertexArray(vao);

        [[0, positions, 3], [1, colors, 3], [2, sizes, 1], [4, births, 1]].forEach(([location, data, size]) => {
            if (!data) {
                gl.disableVertexAttribArray(location);
                return
            }

            let buffer = gl.createBuffer();

            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(location);
            gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
            buffers.push(buffer);

            location === 4 && (birthBuffer = buffer)
        });

        return {births: birthBuffer, vao, buffers, count: sizes.length}
    }
}

export default Neo.setupClass(GraphScene);
