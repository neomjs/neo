import Base from '../core/Base.mjs';

const findQueryKeys = new Set(['canvasId', 'cluster', 'index', 'limit', 'name', 'windowId']),
      textEncoder   = new TextEncoder();

/**
 * @summary Lazily loaded Canvas Worker scene-inspection helper for {@link Neo.canvas.GraphSceneRegistry}.
 *
 * Keeps all scene summarization, viewport projection queries, text/label lookup, candidate disambiguation,
 * undirected neighbourhood traversal, shortest-path lookup, and byte-budget trimming out of the App Worker
 * and out of the Canvas Worker startup path until an agent or consumer actually asks an inspection question.
 *
 * Works uniformly across single-canvas {@link Neo.canvas.GraphScene}, desktop-spanning
 * {@link Neo.canvas.MultiWindowGraphScene}, and time-growing subclasses (such as Living Tree) because it reads
 * directly from the live renderer instance, its {@link Neo.canvas.GraphScene#sphere},
 * {@link Neo.canvas.GraphScene#getDrawnPoints}, and {@link Neo.canvas.GraphScene#getViewFrame}.
 *
 * @class Neo.canvas.GraphSceneReader
 * @extends Neo.core.Base
 * @singleton
 */
class GraphSceneReader extends Base {
    /**
     * Maximum number of candidate descriptors returned when a name lookup is ambiguous or partial.
     * @member {Number} maxCandidates=20
     * @protected
     * @static
     */
    static maxCandidates = 20
    /**
     * Maximum UTF-8 byte length permitted for bounded JSON payloads returned to inspecting agents.
     * @member {Number} maxPayloadBytes=4095
     * @protected
     * @static
     */
    static maxPayloadBytes = 4095

    static config = {
        /**
         * @member {String} className='Neo.canvas.GraphSceneReader'
         * @protected
         */
        className: 'Neo.canvas.GraphSceneReader',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @summary Builds a node-index to visible-label list lookup from sparse `scene.labels`, or `null` when absent.
     * @param {Object|null} scene Normalized renderer scene
     * @returns {Map<Number, String[]>|null}
     * @protected
     */
    buildLabelMap(scene) {
        let labels = scene?.labels;

        if (!labels?.nodes?.length || !labels?.texts?.length) return null;

        let map = new Map(),
            len = Math.min(labels.nodes.length, labels.texts.length);

        for (let i = 0; i < len; i++) {
            let text = labels.texts[i];

            if (text != null && String(text).length > 0) {
                let node = labels.nodes[i],
                    list = map.get(node),
                    str  = String(text);

                if (!list) {
                    map.set(node, [str])
                } else if (!list.includes(str)) {
                    list.push(str)
                }
            }
        }

        return map.size > 0 ? map : null
    }

    /**
     * @summary Summarizes cluster member counts and centroids directly from `scene.lod`, sorted by member count
     * descending then cluster id ascending.
     * @param {Object|null} scene Normalized renderer scene
     * @param {Number}      limit Maximum cluster entries to return
     * @returns {{clusterCount: Number, clusters: Object[]}}
     * @protected
     */
    collectClusters(scene, limit) {
        let me  = this,
            lod = scene?.lod;

        if (!lod?.count) {
            return {clusterCount: 0, clusters: []}
        }

        let entries = [];

        for (let dense = 0; dense < lod.count; dense++) {
            entries.push(me.describeCluster(lod, dense))
        }

        entries.sort((a, b) => b.count - a.count || a.id - b.id);

        return {
            clusterCount: lod.count,
            clusters    : entries.slice(0, limit)
        }
    }

    /**
     * @summary Selects up to `limit` largest currently drawn nodes by `scene.sizes` in one pass, never
     * omitting unnamed nodes and never including unborn nodes or hidden helper vertices.
     * @param {Neo.canvas.GraphScene}      instance         Renderer instance
     * @param {Object}                     options          Selection options
     * @param {Object|null}                options.drawn    Result of `instance.getDrawnPoints()`
     * @param {Map<Number, String[]>|null} options.labelMap Precomputed sparse label lookup
     * @param {Number}                     options.limit    Maximum nodes to return
     * @returns {Object[]}
     * @protected
     */
    collectLargestNodes(instance, {drawn, labelMap, limit}) {
        let me    = this,
            scene = instance?.scene,
            count = !drawn || drawn.count < 1 ? 0 : drawn.kind === 'nodes' ? drawn.count : drawn.total;

        if (count < 1 || limit < 1) return [];

        let ctor      = instance.constructor,
            positions = drawn.kind === 'nodes' ? drawn.positions : scene.positions,
            sizes     = scene.sizes,
            indices   = [],
            scores    = [];

        if (!sizes?.length) {
            for (let i = 0, cap = Math.min(limit, count); i < cap; i++) indices.push(i)
        } else {
            for (let i = 0; i < count; i++) {
                ctor.insertTop({index: i, indices, limit, score: -sizes[i], scores})
            }
        }

        return indices.map(index => me.describeNode(scene, {
            includeSize  : true,
            index,
            labelMap,
            maxNameLength: 120,
            positions
        }))
    }

    /**
     * @summary Counts how many scene nodes carry a non-empty name or visible label.
     * @param {Object|null}                scene             Normalized renderer scene
     * @param {Object}                     options           Count options
     * @param {Map<Number, String[]>|null} options.labelMap  Precomputed sparse label lookup
     * @param {Number}                     options.nodeCount Total non-helper node count
     * @returns {Number}
     * @protected
     */
    countNamedNodes(scene, {labelMap, nodeCount}) {
        let texts = scene?.names?.texts,
            named = 0;

        if (nodeCount < 1) return 0;
        if (!texts?.length) return labelMap ? labelMap.size : 0;

        for (let i = 0; i < nodeCount; i++) {
            let text = texts[i];

            if ((text != null && String(text).length > 0) || labelMap?.has(i)) named++
        }

        if (labelMap) {
            for (let idx of labelMap.keys()) {
                idx >= nodeCount && idx < scene.count && named++
            }
        }

        return named
    }

    /**
     * @summary Formats one cluster entry (`{centroid, count, id}`) from `scene.lod`.
     * @param {Object} lod        Clustered LOD geometry from `GraphScene.clusterScene`
     * @param {Number} denseIndex Dense cluster index
     * @returns {{centroid: Number[], count: Number, id: Number}}
     * @protected
     */
    describeCluster(lod, denseIndex) {
        let me   = this,
            base = denseIndex * 3,
            count;

        if (lod.members) {
            count = lod.members[denseIndex]
        } else {
            count = 0;

            for (let i = 0; i < lod.clusterOf.length; i++) {
                lod.clusterOf[i] === denseIndex && count++
            }
        }

        return {
            centroid: [
                me.roundNumber(lod.centroids[base]),
                me.roundNumber(lod.centroids[base + 1]),
                me.roundNumber(lod.centroids[base + 2])
            ],
            count,
            id: lod.ids[denseIndex]
        }
    }

    /**
     * @summary Builds a compact JSON node descriptor carrying `index`, `position`, and optional `name`, `label`,
     * `size`, and `cluster`. Unnamed nodes always retain `index` and 3D `position` and are never omitted.
     * @param {Object}                     scene                    Normalized renderer scene
     * @param {Object}                     options                  Formatting options
     * @param {Boolean}                    [options.includeCluster] True to include `cluster` when clustered
     * @param {Boolean}                    [options.includeSize]    True to include `size`
     * @param {Number}                     options.index            Node index
     * @param {Map<Number, String[]>|null} [options.labelMap]       Precomputed sparse label lookup
     * @param {Number|null}                [options.maxNameLength]  Optional character cap for bounded summaries
     * @param {Number[]|null}              [options.position]       Explicit 3D coordinate override `[x, y, z]`
     * @param {Float32Array}               [options.positions]      Override coordinate array (e.g. grown positions)
     * @returns {Object}
     * @protected
     */
    describeNode(scene, options) {
        let me                               = this,
            {index, labelMap, maxNameLength} = options,
            rawName                          = scene?.names?.texts?.[index],
            name                             = rawName != null && String(rawName).length > 0 ? String(rawName) : null,
            label                            = labelMap?.get(index)?.[0] ?? null,
            entry                            = {index},
            positions                        = options.positions && index * 3 + 2 < options.positions.length ? options.positions : scene?.positions,
            base                             = index * 3;

        if (label && label !== name) {
            entry.label = maxNameLength && label.length > maxNameLength ? `${label.slice(0, maxNameLength - 1)}…` : label
        }

        if (name) {
            entry.name = maxNameLength && name.length > maxNameLength ? `${name.slice(0, maxNameLength - 1)}…` : name
        }

        entry.position = Array.isArray(options.position) && options.position.length === 3
            ? [me.roundNumber(options.position[0]), me.roundNumber(options.position[1]), me.roundNumber(options.position[2])]
            : positions && index >= 0 && base + 2 < positions.length
                ? [me.roundNumber(positions[base]), me.roundNumber(positions[base + 1]), me.roundNumber(positions[base + 2])]
                : null;

        if (options.includeSize) {
            entry.size = me.roundNumber(scene?.sizes?.[index] ?? 16)
        }

        if (options.includeCluster && scene?.lod && index < scene.lod.clusterOf.length) {
            entry.cluster = scene.lod.ids[scene.lod.clusterOf[index]]
        }

        return entry
    }

    /**
     * @summary Returns a compact, plain-JSON summary of `instance`'s current graph scene strictly within 4 KB:
     * counts (drawn now and total non-helper nodes from `getDrawnPoints()`), spatial extent from `instance.sphere`,
     * current simulation time, largest drawn nodes, clusters, active focus, and what is currently visible in the
     * requested window. Read-only: does not mutate camera, focus, or frames.
     * @param {Neo.canvas.GraphScene|null} instance          Renderer instance
     * @param {Object}                     [options={}]      Query options
     * @param {String}                     [options.canvasId] Target window canvas identifier
     * @param {Number}                     [options.limit=20] Maximum entries per list before applying the byte cap
     * @returns {Object|null}
     */
    describeScene(instance, options={}) {
        if (!instance || instance.isDestroyed || !instance.camera) return null;

        let me             = this,
            scene          = instance.scene,
            requestedLimit = Number.isInteger(options?.limit) && options.limit >= 0 ? options.limit : 20,
            limit          = Math.min(requestedLimit, 100),
            drawn          = instance.getDrawnPoints(),
            nodeCount      = drawn?.total ?? scene?.count ?? 0,
            drawnCount     = drawn?.count ?? 0,
            edgeCount      = scene?.edges ? Math.floor(scene.edges.length / 2) : 0,
            labelMap       = me.buildLabelMap(scene),
            namedCount     = me.countNamedNodes(scene, {labelMap, nodeCount}),
            clusterSummary = me.collectClusters(scene, limit),
            extent         = nodeCount > 0 && instance.sphere ? {
                center: instance.sphere.center.map(coord => me.roundNumber(coord)),
                radius: me.roundNumber(instance.sphere.radius)
            } : null,
            largest        = me.collectLargestNodes(instance, {drawn, labelMap, limit}),
            view           = me.getViewState(instance, {...options, drawn, labelMap, limit, maxNameLength: 120});

        return me.fitByteBudget({
            clusters: clusterSummary.clusters,
            counts  : {
                clusters: clusterSummary.clusterCount,
                drawn   : drawnCount,
                edges   : edgeCount,
                named   : namedCount,
                nodes   : nodeCount,
                paths   : scene?.paths?.length ?? 0,
                unnamed : Math.max(0, nodeCount - namedCount)
            },
            directed  : false,
            extent,
            graphFocus: me.formatFocus(instance.focus),
            largest,
            time      : instance.time ?? 0,
            view
        }, {
            lists   : [clusterSummary.clusters, view.clusters, view.nodes, largest],
            maxBytes: me.constructor.maxPayloadBytes
        })
    }

    /**
     * @summary Searches `instance.scene` by name/visible label, index, or cluster id, returning compact node
     * descriptors without silently omitting unnamed nodes. Matches both `scene.names` and visible `scene.labels`.
     * Only `{index}` (or an integer query) resolves by numeric index; `name` strictly searches text. Empty,
     * `null`, or unrecognized queries return zero matches with a `reason`.
     * @param {Neo.canvas.GraphScene|null} instance         Renderer instance
     * @param {Object|String|Number|null}  query            Search filters
     * @param {Number}                     [query.cluster]  Optional cluster id filter
     * @param {Number|Number[]}            [query.index]    Optional node index or list of indices
     * @param {Number}                     [query.limit=20] Maximum matches to return
     * @param {String}                     [query.name]     Case-insensitive name or visible-label query (exact ranked first)
     * @returns {{matches: Object[], reason?: String, total: Number, truncated: Boolean}}
     */
    findNodes(instance, query) {
        let me    = this,
            scene = !instance?.isDestroyed ? instance?.scene : null,
            count = scene?.count ?? 0,
            empty = reason => ({matches: [], ...(reason ? {reason} : {}), total: 0, truncated: false});

        if (count < 1) return empty();
        if (query === null || query === undefined) return empty('Missing query: pass a name, integer index, or {name, index, cluster}.');

        let q;

        if (typeof query === 'string') {
            if (!query.trim()) return empty('Empty name query: pass a non-empty name or {index, cluster}.');
            q = {name: query}
        } else if (Number.isInteger(query)) {
            q = {index: query}
        } else if (typeof query === 'object' && !Array.isArray(query)) {
            let unknown = Object.keys(query).filter(key => !findQueryKeys.has(key));

            if (unknown.length > 0) return empty(`Unknown query key(s): ${unknown.join(', ')}. Supported keys: cluster, index, limit, name.`);
            q = query
        } else {
            return empty('Invalid query: pass a name, integer index, or {name, index, cluster}.')
        }

        let hasIndex   = q.index !== undefined && q.index !== null,
            hasCluster = q.cluster !== undefined && q.cluster !== null,
            hasNameKey = Object.hasOwn(q, 'name') && q.name !== undefined;

        if (hasNameKey && (typeof q.name !== 'string' || !q.name.trim())) {
            return empty('Empty or invalid name filter: pass a non-empty string, or use {index} for numeric lookup.')
        }

        if (!hasIndex && !hasCluster && !hasNameKey) {
            return empty('Empty query: provide at least one of name, index, or cluster.')
        }

        let limit     = Number.isInteger(q.limit) && q.limit >= 0 ? q.limit : 20,
            clusterId = q.cluster,
            labelMap  = me.buildLabelMap(scene),
            lod       = scene.lod,
            drawn     = instance.getDrawnPoints(),
            inCluster = idx => !hasCluster || (lod && lod.ids[lod.clusterOf[idx]] === clusterId),
            matched   = [];

        if (hasIndex) {
            let rawIndices = Array.isArray(q.index) ? q.index : [q.index],
                seen       = new Set();

            for (let i = 0; i < rawIndices.length; i++) {
                let idx = rawIndices[i];

                if (Number.isInteger(idx) && idx >= 0 && idx < count && !seen.has(idx) && inCluster(idx)) {
                    seen.add(idx);
                    matched.push(idx)
                }
            }
        } else if (hasNameKey) {
            let needle                     = q.name.trim().toLowerCase(),
                {exact, prefix, substring} = me.matchText(scene, {clusterId, hasCluster, labelMap, needle});

            matched = [...exact, ...prefix, ...substring]
        } else {
            let scanCount = drawn?.total ?? count;

            for (let i = 0; i < scanCount; i++) {
                inCluster(i) && matched.push(i)
            }
        }

        let drawnPositions = drawn?.kind === 'nodes' ? drawn.positions : null,
            matches        = matched.slice(0, limit).map(idx => me.describeNode(scene, {
                includeCluster: true,
                includeSize   : true,
                index         : idx,
                labelMap,
                position      : drawn?.labels?.get(idx) ?? null,
                positions     : drawnPositions && idx < drawn.count ? drawnPositions : null
            })),
            payload        = {matches, total: matched.length, truncated: matched.length > limit};

        return me.fitByteBudget(payload, {lists: [matches], maxBytes: me.constructor.maxPayloadBytes})
    }

    /**
     * @summary Deterministically trims list sections until the UTF-8 JSON representation fits within `maxBytes`.
     * @param {Object}        payload          Mutable JSON response object
     * @param {Object}        options          Budget options
     * @param {Array<Array>}  options.lists    Ordered mutable arrays eligible for longest-first trimming
     * @param {Number}        options.maxBytes Maximum permitted UTF-8 byte length
     * @returns {Object}
     * @protected
     */
    fitByteBudget(payload, {lists, maxBytes}) {
        let trimmable = lists.filter(Array.isArray);

        while (textEncoder.encode(JSON.stringify(payload)).length > maxBytes) {
            payload.truncated = true;

            let longest = null;

            for (let i = 0; i < trimmable.length; i++) {
                if (trimmable[i].length > 0 && (!longest || trimmable[i].length > longest.length)) {
                    longest = trimmable[i]
                }
            }

            if (longest) {
                longest.length -= longest.length > 40 ? Math.floor(longest.length / 2) : 1;
                continue
            }

            if (Array.isArray(payload.graphFocus?.nodes) && payload.graphFocus.nodes.length > 0) {
                payload.graphFocus.nodes.pop();
                continue
            }

            break
        }

        return payload
    }

    /**
     * @summary Resolves a node index, name, or visible label on `instance` and eases the camera to it when unique
     * and currently drawn. When a name matches ambiguously or partially without a unique exact match, leaves the
     * camera unchanged and returns bounded `candidates`. When the resolved node is not drawn at the current view
     * or time, returns `moved: false` with an actionable `reason`.
     * @param {Neo.canvas.GraphScene|null} instance           Renderer instance
     * @param {Object}                     [options={}]       Flight payload
     * @param {Number}                     [options.distance] Multiple of fitted distance
     * @param {Number}                     [options.duration] Flight duration in milliseconds
     * @param {Number|String}              [options.index]    Node index or name/label
     * @param {String}                     [options.name]     Node name or visible label
     * @returns {{candidates?: Object[], index?: Number, moved: Boolean, node: Object|null, reason?: String, truncated?: Boolean}}
     */
    flyTo(instance, options={}) {
        let me    = this,
            scene = !instance?.isDestroyed ? instance?.scene : null;

        if (!scene?.count) return {moved: false, node: null, reason: 'No scene is loaded.'};

        let labelMap = me.buildLabelMap(scene),
            ref      = options.index !== undefined ? options.index : options.name,
            resolved = me.resolveReference(scene, {labelMap, reference: ref});

        if (resolved.index < 0) {
            let reply = {
                ...(resolved.candidates?.length ? {candidates: resolved.candidates} : {}),
                moved : false,
                node  : null,
                reason: resolved.candidates?.length
                    ? `Ambiguous target "${ref}": pick one of the returned candidates by index or exact name.`
                    : `Target "${ref}" was not found.`,
                ...(resolved.truncated ? {truncated: true} : {})
            };

            return me.fitByteBudget(reply, {lists: [reply.candidates], maxBytes: me.constructor.maxPayloadBytes})
        }

        let target = instance.getDrawnPosition(resolved.index);

        if (!target) {
            let node = me.describeNode(scene, {includeCluster: true, index: resolved.index, labelMap});

            return {index: resolved.index, moved: false, node, reason: instance.getNotDrawnReason(resolved.index, node.name ?? node.label)}
        }

        instance.flyTo({...options, index: resolved.index});

        return {
            index: resolved.index,
            moved: true,
            node : me.describeNode(scene, {includeCluster: true, index: resolved.index, labelMap, position: target})
        }
    }

    /**
     * @summary Formats a renderer focus specification into a bounded JSON object for {@link #describeScene}.
     * @param {Object|null} focus Renderer `focus` config (`{depth, nodes}` or `{path}`)
     * @returns {Object|null}
     * @protected
     */
    formatFocus(focus) {
        if (!focus) return null;

        if (Array.isArray(focus.path)) {
            return {path: focus.path.slice(0, 2)}
        }

        if (Array.isArray(focus.nodes)) {
            let formatted = {depth: focus.depth ?? 1, nodes: focus.nodes.slice(0, 20)};

            focus.nodes.length > 20 && (formatted.totalNodes = focus.nodes.length);

            return formatted
        }

        return null
    }

    /**
     * @summary Returns read-only neighbours of a node on `instance` without mutating focus, camera, or frames.
     * Scene edges are undirected (expanded symmetrically by {@link Neo.canvas.GraphScene.adjacency}), so traversal
     * follows edges in both directions and returns both dependencies and dependents. When `name` matches ambiguously
     * or partially without a unique exact match, returns `node: null` alongside bounded `candidates`.
     * @param {Neo.canvas.GraphScene|null} instance        Renderer instance
     * @param {Object}                     [query={}]      Neighbour query
     * @param {Number}                     [query.depth=1] Maximum edge hops from the seed node
     * @param {Number|String}              [query.index]   Seed node index or name/label
     * @param {Number}                     [query.limit=50] Maximum neighbours to return
     * @param {String}                     [query.name]    Seed node name or visible label
     * @param {Number[]}                   [query.nodes]   Optional array of seed node indices
     * @returns {{candidates?: Object[], depth: Number, neighbours: Object[], node: Object|null, total: Number, truncated: Boolean}}
     */
    getNeighbours(instance, query={}) {
        let me    = this,
            scene = !instance?.isDestroyed ? instance?.scene : null,
            q     = typeof query === 'string' ? {name: query} : Number.isInteger(query) ? {index: query} : (query || {}),
            depth = Number.isInteger(q?.depth) && q.depth >= 0 ? q.depth : 1,
            limit = Number.isInteger(q?.limit) && q.limit >= 0 ? q.limit : 50;

        if (!scene?.count) {
            return {depth, directed: false, neighbours: [], node: null, total: 0, truncated: false}
        }

        let labelMap = me.buildLabelMap(scene),
            seeds    = [],
            node     = null;

        if (Array.isArray(q?.nodes)) {
            seeds = q.nodes.filter(idx => Number.isInteger(idx) && idx >= 0 && idx < scene.count);
            seeds.length === 1 && (node = me.describeNode(scene, {includeCluster: true, index: seeds[0], labelMap}))
        } else {
            let ref      = q?.index !== undefined ? q.index : q?.name,
                resolved = me.resolveReference(scene, {labelMap, reference: ref});

            if (resolved.index < 0) {
                let reply = {
                    ...(resolved.candidates?.length ? {candidates: resolved.candidates} : {}),
                    depth,
                    directed  : false,
                    neighbours: [],
                    node      : null,
                    total     : 0,
                    truncated : Boolean(resolved.truncated)
                };

                return me.fitByteBudget(reply, {lists: [reply.candidates], maxBytes: me.constructor.maxPayloadBytes})
            }

            seeds = [resolved.index];
            node  = me.describeNode(scene, {includeCluster: true, index: resolved.index, labelMap})
        }

        if (!seeds.length) {
            return {depth, directed: false, neighbours: [], node: null, total: 0, truncated: false}
        }

        scene.adjacency ??= instance.constructor.adjacency(scene);

        let seedSet    = new Set(seeds),
            reached    = instance.constructor.neighbourhood({adjacency: scene.adjacency, depth, nodes: seeds}),
            neighbours = [];

        for (let i = 0; i < reached.length; i++) {
            seedSet.has(reached[i]) || neighbours.push(reached[i])
        }

        let entries = neighbours.slice(0, limit).map(idx => me.describeNode(scene, {includeCluster: true, index: idx, labelMap})),
            reply   = {
                depth,
                directed  : false,
                neighbours: entries,
                node,
                total     : neighbours.length,
                truncated : neighbours.length > limit
            };

        return me.fitByteBudget(reply, {lists: [entries], maxBytes: me.constructor.maxPayloadBytes})
    }

    /**
     * @summary Returns the read-only undirected shortest path between two nodes (by index, name, or visible label)
     * without mutating focus, camera, or frames. When either endpoint matches ambiguously or partially without a
     * unique exact match, returns `found: false` with bounded `candidates` keyed by endpoint (`from` / `to`).
     * @param {Neo.canvas.GraphScene|null} instance   Renderer instance
     * @param {Object}                     [query={}] Endpoint query
     * @param {Number|String}              query.from Start node index, name, or visible label
     * @param {Number|String}              query.to   Target node index, name, or visible label
     * @returns {{candidates?: Object, found: Boolean, from: Object|null, length: Number, nodes: Object[], to: Object|null, truncated?: Boolean}}
     */
    getPath(instance, query={}) {
        let me    = this,
            scene = !instance?.isDestroyed ? instance?.scene : null;

        if (!scene?.count) {
            return {directed: false, found: false, from: null, length: 0, nodes: [], to: null}
        }

        let labelMap = me.buildLabelMap(scene),
            fromRes  = me.resolveReference(scene, {labelMap, reference: query?.from}),
            toRes    = me.resolveReference(scene, {labelMap, reference: query?.to}),
            fromNode = fromRes.index >= 0 ? me.describeNode(scene, {includeCluster: true, index: fromRes.index, labelMap}) : null,
            toNode   = toRes.index   >= 0 ? me.describeNode(scene, {includeCluster: true, index: toRes.index,   labelMap}) : null;

        if (fromRes.index < 0 || toRes.index < 0) {
            let candidates = {
                    ...(fromRes.candidates?.length ? {from: fromRes.candidates} : {}),
                    ...(toRes.candidates?.length   ? {to  : toRes.candidates}   : {})
                },
                hasCands   = Boolean(candidates.from || candidates.to),
                reply      = {
                    ...(hasCands ? {candidates} : {}),
                    directed: false,
                    found   : false,
                    from    : fromNode,
                    length  : 0,
                    nodes   : [],
                    to      : toNode,
                    ...(fromRes.truncated || toRes.truncated ? {truncated: true} : {})
                };

            return me.fitByteBudget(reply, {lists: [candidates.from, candidates.to], maxBytes: me.constructor.maxPayloadBytes})
        }

        scene.adjacency ??= instance.constructor.adjacency(scene);

        let indices = Array.from(instance.constructor.shortestPath({
                adjacency: scene.adjacency,
                from     : fromRes.index,
                to       : toRes.index
            })),
            nodes   = indices.map(idx => me.describeNode(scene, {includeCluster: true, index: idx, labelMap})),
            reply   = {
                directed: false,
                found   : nodes.length > 0,
                from    : fromNode,
                length  : Math.max(0, nodes.length - 1),
                nodes,
                to      : toNode
            };

        return me.fitByteBudget(reply, {lists: [nodes], maxBytes: me.constructor.maxPayloadBytes})
    }

    /**
     * @summary Returns a read-only snapshot of camera framing, level of detail, focus count, and what is actually
     * visible on screen in the requested window using the renderer's shared {@link Neo.canvas.GraphScene#getDrawnPoints}
     * and {@link Neo.canvas.GraphScene#getViewFrame} contract.
     *
     * At `'far'` LOD (where only cluster centroids are drawn and `pick()` returns `-1`), lists the visible
     * `clusters` (`nodes: []`, `visibleCount` = clusters in view). On time-growing scenes, only born lights are
     * counted and listed.
     * @param {Neo.canvas.GraphScene|null} instance                Renderer instance
     * @param {Object}                     [options={}]            Query options
     * @param {String}                     [options.canvasId]      Target window canvas identifier
     * @param {Map<Number, String[]>|null} [options.labelMap]      Precomputed sparse label lookup
     * @param {Number}                     [options.limit=20]      Maximum visible items to return
     * @param {Number|null}                [options.maxNameLength] Optional character cap for node names/labels
     * @returns {Object|null}
     */
    getViewState(instance, options={}) {
        if (!instance || instance.isDestroyed || !instance.camera) return null;

        let me                       = this,
            {camera, focused, scene} = instance,
            limit                    = Number.isInteger(options?.limit) && options.limit >= 0 ? options.limit : 20,
            lod                      = instance.getLodLevel(),
            roundedCamera            = {
                dist   : me.roundNumber(camera.dist),
                pitch  : me.roundNumber(camera.pitch),
                target : camera.target.map(coord => me.roundNumber(coord)),
                touched: Boolean(camera.touched),
                yaw    : me.roundNumber(camera.yaw)
            },
            drawn                    = options.drawn !== undefined ? options.drawn : instance.getDrawnPoints(),
            isClusters               = drawn?.kind === 'clusters',
            snapshot                 = {
                camera      : roundedCamera,
                ...(isClusters ? {clusters: []} : {}),
                focusCount  : focused ? focused.length : 0,
                lod,
                nodes       : [],
                visibleCount: 0
            };

        if (!drawn || drawn.count < 1) return snapshot;

        let frame                                                             = instance.getViewFrame(options),
            {M, height, offsetX, offsetY, pictureHeight, pictureWidth, width} = frame;

        if (!(width > 0 && height > 0 && pictureWidth > 0 && pictureHeight > 0)) return snapshot;

        let ctor        = instance.constructor,
            {positions} = drawn,
            near        = camera.dist / 100,
            far         = camera.dist * 100,
            midX        = width  / 2,
            midY        = height / 2,
            indices     = [],
            scores      = [],
            visible     = 0;

        for (let i = 0; i < drawn.count; i++) {
            let base  = i * 3,
                x     = positions[base],
                y     = positions[base + 1],
                z     = positions[base + 2],
                point = ctor.project(M, x, y, z, pictureWidth, pictureHeight);

            if (!point) continue;

            let lx = point[0] - offsetX,
                ly = point[1] - offsetY;

            if (lx < 0 || lx > width || ly < 0 || ly > height) continue;

            let depth = ctor.clipDepth(M, [x, y, z]);

            if (depth < near || depth > far) continue;

            visible++;

            if (limit < 1) continue;

            let dx    = (lx - midX) / midX,
                dy    = (ly - midY) / midY,
                score = dx * dx + dy * dy;

            ctor.insertTop({index: i, indices, limit, score, scores})
        }

        snapshot.visibleCount = visible;

        if (isClusters) {
            snapshot.clusters = indices.map(dense => me.describeCluster(scene.lod, dense))
        } else {
            let labelMap = options.labelMap !== undefined ? options.labelMap : me.buildLabelMap(scene);

            snapshot.nodes = indices.map(idx => me.describeNode(scene, {
                index        : idx,
                labelMap,
                maxNameLength: options.maxNameLength,
                positions
            }))
        }

        return snapshot
    }

    /**
     * @summary Classifies all matching nodes for a lowercased text needle across both `scene.names` and visible
     * `scene.labels` into `exact`, `prefix`, and `substring` tiers (each node placed in its single best tier).
     * @param {Object}                     scene              Normalized renderer scene
     * @param {Object}                     options            Match options
     * @param {Number}                     [options.clusterId] Optional cluster id filter
     * @param {Boolean}                    options.hasCluster True when filtering by `clusterId`
     * @param {Map<Number, String[]>|null} options.labelMap   Precomputed sparse label lookup
     * @param {String}                     options.needle     Trimmed, lowercased search string
     * @returns {{exact: Number[], prefix: Number[], substring: Number[]}}
     * @protected
     */
    matchText(scene, {clusterId, hasCluster, labelMap, needle}) {
        let count     = scene.count,
            texts     = scene.names?.texts,
            lod       = scene.lod,
            exact     = [],
            prefix    = [],
            substring = [];

        for (let i = 0; i < count; i++) {
            if (hasCluster && (!lod || lod.ids[lod.clusterOf[i]] !== clusterId)) continue;

            let best    = 3,
                rawName = texts?.[i],
                labels  = labelMap?.get(i);

            if (rawName != null && String(rawName).length > 0) {
                let lower = String(rawName).toLowerCase();

                if (lower === needle) best = 0;
                else if (lower.startsWith(needle)) best = 1;
                else if (lower.includes(needle)) best = 2
            }

            if (best > 0 && labels) {
                for (let j = 0; j < labels.length; j++) {
                    let lower = labels[j].toLowerCase();

                    if (lower === needle) {
                        best = 0;
                        break
                    }

                    if (best > 1 && lower.startsWith(needle)) best = 1;
                    else if (best > 2 && lower.includes(needle)) best = 2
                }
            }

            if (best === 0) exact.push(i);
            else if (best === 1) prefix.push(i);
            else if (best === 2) substring.push(i)
        }

        return {exact, prefix, substring}
    }

    /**
     * @summary Resolves a node index, name, or visible label to a unique `[0, count)` index. When a string matches
     * multiple exact nodes or only partial matches without a unique exact match, returns `index: -1` with bounded
     * `candidates` so the caller can disambiguate instead of guessing.
     * @param {Object}                       scene              Normalized renderer scene
     * @param {Object}                       options            Resolution options
     * @param {Map<Number, String[]>|null}   options.labelMap   Precomputed sparse label lookup
     * @param {Number|String|null|undefined} options.reference  Node index, name, or visible label
     * @returns {{candidates?: Object[], index: Number, total?: Number, truncated?: Boolean}}
     * @protected
     */
    resolveReference(scene, {labelMap, reference}) {
        let me    = this,
            count = scene?.count ?? 0;

        if (count < 1 || reference === undefined || reference === null) return {index: -1};
        if (Number.isInteger(reference)) return {index: reference >= 0 && reference < count ? reference : -1};
        if (typeof reference !== 'string') return {index: -1};

        let needle = reference.trim().toLowerCase();

        if (!needle) return {index: -1};

        let {exact, prefix, substring} = me.matchText(scene, {hasCluster: false, labelMap, needle}),
            cap                        = me.constructor.maxCandidates;

        if (exact.length === 1) {
            return {index: exact[0]}
        }

        if (exact.length > 1) {
            return {
                candidates: exact.slice(0, cap).map(idx => me.describeNode(scene, {includeCluster: true, index: idx, labelMap, maxNameLength: 120})),
                index     : -1,
                total     : exact.length,
                truncated : exact.length > cap
            }
        }

        let partials = [...prefix, ...substring];

        if (partials.length > 0) {
            return {
                candidates: partials.slice(0, cap).map(idx => me.describeNode(scene, {includeCluster: true, index: idx, labelMap, maxNameLength: 120})),
                index     : -1,
                total     : partials.length,
                truncated : partials.length > cap
            }
        }

        return {index: -1}
    }

    /**
     * @summary Rounds a finite number to 3 decimal places without `-0` artifacts.
     * @param {Number} value Numeric value to round
     * @returns {Number}
     * @protected
     */
    roundNumber(value) {
        if (!Number.isFinite(value)) return 0;

        let rounded = Math.round(value * 1000) / 1000;

        return rounded === 0 ? 0 : rounded
    }
}

export default Neo.setupClass(GraphSceneReader);
