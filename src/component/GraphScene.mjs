import SharedCanvas   from '../app/SharedCanvas.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const hasRaf      = typeof requestAnimationFrame === 'function',
      textEncoder = new TextEncoder();

/**
 * @summary A declarative WebGL2 graph-scene component backed by {@link Neo.canvas.GraphSceneRegistry} in the
 * Canvas SharedWorker.
 *
 * Consumers supply `scene`, `graphFocus`, `time`, `sceneStyle`, and `labelStyle` as reactive configs and listen
 * for `nodeClick`, `nodeEnter`, `nodeLeave`, `cameraChange`, and `unsupported` events without writing a
 * custom host or worker class.
 *
 * @class Neo.component.GraphScene
 * @extends Neo.app.SharedCanvas
 */
class GraphScene extends SharedCanvas {
    /**
     * Method metadata advertised by {@link #toJSON} so an inspecting agent discovers the scene-reading
     * and steering surface without reading source files.
     * @member {Object} agentMethods
     * @protected
     * @static
     */
    static agentMethods = {
        describeScene: 'describeScene({limit = 20}) -> bounded JSON summary (<= 4 KB): counts, extent, time, largest, clusters, view',
        findNodes    : 'findNodes({name, index, cluster, limit = 20}) -> matching nodes with index, name, size, position',
        fitScene     : 'fitScene() -> resets camera to fit the scene and emits cameraChange',
        flyTo        : 'flyTo(index, {distance, duration}) -> eases camera to a node and emits cameraChange',
        frameScene   : 'frameScene({duration}) -> eases camera to overview and emits cameraChange',
        getNeighbours: 'getNeighbours({index, name, depth = 1, limit = 50}) -> read-only neighbours with names and positions',
        getPath      : 'getPath({from, to}) -> read-only shortest path between two node indices or names',
        setCamera    : 'setCamera({dist, pitch, target, touched, yaw}) -> sets camera framing and emits cameraChange'
    }
    /**
     * Maximum UTF-8 byte length permitted for the plain JSON returned by {@link #describeScene}.
     * @member {Number} maxDescribeBytes=4095
     * @protected
     * @static
     */
    static maxDescribeBytes = 4095

    static config = {
        /**
         * @member {String} className='Neo.component.GraphScene'
         * @protected
         */
        className: 'Neo.component.GraphScene',
        /**
         * @member {String} ntype='graphscene'
         * @protected
         */
        ntype: 'graphscene',
        /**
         * @member {String[]} cls=['neo-graph-scene']
         * @reactive
         */
        cls: ['neo-graph-scene'],
        /**
         * Pointer and wheel listeners bridged to the Canvas SharedWorker.
         * @member {Object[]} domListeners
         */
        domListeners: [{
            click     : 'onClick',
            dblclick  : 'onDoubleClick',
            mousedown : 'onMouseDown',
            mouseleave: 'onMouseLeave',
            mousemove : {fn: 'onMouseMove', local: true},
            mouseup   : 'onMouseUp',
            wheel     : {fn: 'onWheel', local: true, passive: false}
        }],
        /**
         * Nodes to bring into focus (`{depth, nodes}` or `{path}`), or `null` to show all nodes uniformly.
         * @member {Object|null} graphFocus_=null
         * @reactive
         */
        graphFocus_: null,
        /**
         * Deep-merged label styling forwarded to the Canvas Worker renderer.
         * @member {Object} labelStyle_
         * @reactive
         */
        labelStyle_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                family : 'system-ui, sans-serif',
                gap    : 4,
                lift   : 6,
                max    : 30,
                outline: 3,
                size   : 12,
                weight : 600
            }
        },
        /**
         * @member {String} rendererClassName='Neo.canvas.GraphSceneRegistry'
         */
        rendererClassName: 'Neo.canvas.GraphSceneRegistry',
        /**
         * @member {String} rendererImportPath='src/canvas/GraphSceneRegistry.mjs'
         */
        rendererImportPath: 'src/canvas/GraphSceneRegistry.mjs',
        /**
         * Graph scene payload (`{positions, colors, sizes, edges, paths, labels, names, clusters}`), or `null`.
         * @member {Object|null} scene_=null
         * @reactive
         */
        scene_: null,
        /**
         * Deep-merged scene rendering opacities and bead parameters forwarded to the Canvas Worker renderer.
         * @member {Object} sceneStyle_
         * @reactive
         */
        sceneStyle_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                beadAlpha  : 0.55,
                beadSize   : 24,
                beadsPerLeg: 18,
                edgeAlpha  : 0.4,
                nodeAlpha  : 0.95,
                pathAlpha  : 0.9
            }
        },
        /**
         * Simulation time forwarded to the renderer.
         * @member {Number} time_=0
         * @reactive
         */
        time_: 0,
        /**
         * Fallback message displayed when WebGL2 is unavailable.
         * @member {String} unsupportedText='WebGL2 is not supported in this browser.'
         */
        unsupportedText: 'WebGL2 is not supported in this browser.',
        /**
         * @member {Object} _vdom={tag:'canvas',tabIndex:0,'data-neo-secondary-drag':'true'}
         */
        _vdom:
        {tag: 'canvas', tabIndex: 0, 'data-neo-secondary-drag': 'true'}
    }

    /**
     * Last known camera state preserved across window transfers.
     * @member {Object|null} cachedCamera=null
     * @protected
     */
    cachedCamera = null
    /**
     * Pointer down coordinates in client pixels for distinguishing clicks from orbit drags.
     * @member {Object|null} downAt=null
     * @protected
     */
    downAt = null
    /**
     * Monotonic counter fencing stale `setFocus` responses.
     * @member {Number} focusesSent=0
     * @protected
     */
    focusesSent = 0
    /**
     * Currently hovered node index, or `-1` when no node is under the pointer.
     * @member {Number} hoveredIndex=-1
     * @protected
     */
    hoveredIndex = -1
    /**
     * True while a frame-coalesced hover `pick` is scheduled or in flight.
     * @member {Boolean} hoverPending=false
     * @protected
     */
    hoverPending = false
    /**
     * Latest canvas-local pointer position `{x, y}` queued for the next hover `pick`.
     * @member {Object|null} hoverPointer=null
     * @protected
     */
    hoverPointer = null
    /**
     * Monotonic token invalidating in-flight hover `pick` calls on `mouseleave` or `destroy`.
     * @member {Number} hoverToken=0
     * @protected
     */
    hoverToken = 0
    /**
     * True when WebGL2 context acquisition failed on the active canvas.
     * @member {Boolean} isUnsupported=false
     * @protected
     */
    isUnsupported = false
    /**
     * Last camera state emitted via `cameraChange`, used to avoid redundant event spam.
     * @member {Object|null} lastEmittedCamera=null
     * @protected
     */
    lastEmittedCamera = null
    /**
     * In-flight camera snapshot promise queued before tearing down the old renderer on window transfer.
     * @member {Promise<void>|null} pendingCameraCapture=null
     * @protected
     */
    pendingCameraCapture = null
    /**
     * Debounce timer id for settling `wheel` / `flyTo` camera-change emissions.
     * @member {Number|null} pendingCameraTimer=null
     * @protected
     */
    pendingCameraTimer = null
    /**
     * Monotonic counter fencing stale `whenDrawn` resolutions across rapid `scene` updates.
     * @member {Number} scenesSent=0
     * @protected
     */
    scenesSent = 0

    /**
     * @summary Propagates `graphFocus` changes to the Canvas Worker renderer once ready.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetGraphFocus(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.isUnsupported) {
            me.sendFocus()
        }
    }

    /**
     * @summary Synchronizes pre-ready or preserved state once the offscreen canvas and renderer are ready.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (!value) {
            return
        }

        let me         = this,
            canvasId   = me.getCanvasId(),
            {windowId} = me,
            supported  = true;

        if (me.renderer?.isSupported) {
            supported = await me.renderer.isSupported({canvasId, windowId});

            if (me.isDestroyed || !me.isCanvasReady) {
                return
            }
        }

        if (!supported) {
            me.handleUnsupported();
            return
        }

        me.isUnsupported = false;
        me.sceneStyle && me.renderer?.setSceneStyle?.({canvasId, ...me.sceneStyle, windowId});
        me.labelStyle && me.renderer?.setLabelStyle?.({canvasId, ...me.labelStyle, windowId});
        me.time       && me.renderer?.setTime?.({canvasId, time: me.time, windowId});

        if (me.scene) {
            await me.sendScene()
        } else {
            me.graphFocus !== null && await me.sendFocus();
            me.pendingCameraCapture && await me.pendingCameraCapture;

            if (!me.isDestroyed && me.isCanvasReady && me.cachedCamera) {
                let camera = me.cachedCamera;

                me.cachedCamera = null;
                me.renderer?.setCamera?.({canvasId, ...camera, windowId})
            }
        }
    }

    /**
     * @summary Propagates `labelStyle` changes to the Canvas Worker renderer once ready.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetLabelStyle(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.isUnsupported) {
            me.renderer?.setLabelStyle?.({canvasId: me.getCanvasId(), ...value, windowId: me.windowId})
        }
    }

    /**
     * @summary Propagates `scene` changes to the Canvas Worker renderer once ready.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetScene(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.isUnsupported) {
            me.sendScene()
        }
    }

    /**
     * @summary Propagates `sceneStyle` changes to the Canvas Worker renderer once ready.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetSceneStyle(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.isUnsupported) {
            me.renderer?.setSceneStyle?.({canvasId: me.getCanvasId(), ...value, windowId: me.windowId})
        }
    }

    /**
     * @summary Propagates `time` changes to the Canvas Worker renderer once ready and emits `timeChange`.
     * @param {Number} value    The new simulation time
     * @param {Number} oldValue The previous simulation time
     * @protected
     */
    afterSetTime(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            if (me.isCanvasReady && !me.isUnsupported) {
                me.renderer?.setTime?.({canvasId: me.getCanvasId(), time: value, windowId: me.windowId})
            }

            me.fire('timeChange', {oldValue, time: value})
        }
    }

    /**
     * @summary Deep-merges partial `labelStyle` updates with the active style object.
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetLabelStyle(value, oldValue) {
        return oldValue ? Neo.merge(Neo.clone(oldValue, true), value) : value
    }

    /**
     * @summary Deep-merges partial `sceneStyle` updates with the active style object.
     * @param {Object} value
     * @param {Object} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetSceneStyle(value, oldValue) {
        return oldValue ? Neo.merge(Neo.clone(oldValue, true), value) : value
    }

    /**
     * @summary Builds an index-to-text lookup map from sparse `scene.labels`, or `null` when absent.
     * @returns {Map<Number, String>|null}
     * @protected
     */
    buildLabelMap() {
        let labels = this.scene?.labels;

        if (!labels?.nodes?.length || !labels?.texts?.length) return null;

        let map = new Map(),
            len = Math.min(labels.nodes.length, labels.texts.length);

        for (let i = 0; i < len; i++) {
            let text = labels.texts[i];

            if (text != null && String(text).length > 0 && !map.has(labels.nodes[i])) {
                map.set(labels.nodes[i], String(text))
            }
        }

        return map.size > 0 ? map : null
    }

    /**
     * @summary Captures the latest camera state from the active renderer before `SharedCanvas` tears it down,
     * preserving camera framing across window transfers without relying on stale cached events.
     * @returns {Promise<void>}
     * @protected
     */
    clearRendererGraph() {
        let me    = this,
            graph = me.rendererGraph;

        if (graph && !me.isDestroyed && !me.isUnsupported) {
            let statsPromise = graph.renderer.getStats?.({canvasId: graph.canvasId, windowId: graph.windowId});

            if (statsPromise?.then) {
                me.pendingCameraCapture = statsPromise.then(stats => {
                    if (!me.isDestroyed && stats?.camera) {
                        me.cachedCamera = {...stats.camera, target: [...stats.camera.target]}
                    }
                }).catch(() => {}).finally(() => {
                    me.pendingCameraCapture = null
                })
            }
        }

        return super.clearRendererGraph()
    }

    /**
     * @summary Summarizes cluster counts and centroids from `scene.clusters` and `scene.positions`.
     * @param {Number} limit Maximum number of cluster entries to return
     * @returns {{clusterCount: Number, clusters: Object[]}}
     * @protected
     */
    collectClusterSummary(limit) {
        let me        = this,
            clusters  = me.scene?.clusters,
            positions = me.scene?.positions;

        if (!clusters?.length || !positions?.length) {
            return {clusterCount: 0, clusters: []}
        }

        let count  = Math.min(clusters.length, Math.floor(positions.length / 3)),
            groups = new Map();

        for (let i = 0; i < count; i++) {
            let id    = clusters[i],
                entry = groups.get(id),
                base  = i * 3;

            if (!entry) {
                entry = {count: 0, id, sumX: 0, sumY: 0, sumZ: 0};
                groups.set(id, entry)
            }

            entry.count++;
            entry.sumX += positions[base];
            entry.sumY += positions[base + 1];
            entry.sumZ += positions[base + 2]
        }

        return {
            clusterCount: groups.size,
            clusters    : [...groups.values()]
                .sort((a, b) => b.count - a.count || a.id - b.id)
                .slice(0, limit)
                .map(({count: members, id, sumX, sumY, sumZ}) => ({
                    centroid: [me.roundNumber(sumX / members), me.roundNumber(sumY / members), me.roundNumber(sumZ / members)],
                    count   : members,
                    id
                }))
        }
    }

    /**
     * @summary Computes the spatial axis-aligned bounds, center, and bounding radius of `scene.positions`.
     * @returns {Object|null}
     * @protected
     */
    collectExtent() {
        let me        = this,
            positions = me.scene?.positions,
            count     = positions ? Math.floor(positions.length / 3) : 0;

        if (count < 1) return null;

        let minX = Infinity,  minY = Infinity,  minZ = Infinity,
            maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

        for (let i = 0; i < count; i++) {
            let base = i * 3,
                x    = positions[base],
                y    = positions[base + 1],
                z    = positions[base + 2];

            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (z < minZ) minZ = z;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
            if (z > maxZ) maxZ = z
        }

        let centerX = (minX + maxX) / 2,
            centerY = (minY + maxY) / 2,
            centerZ = (minZ + maxZ) / 2,
            maxSq   = 0;

        for (let i = 0; i < count; i++) {
            let base = i * 3,
                sq   = (positions[base] - centerX) ** 2 + (positions[base + 1] - centerY) ** 2 + (positions[base + 2] - centerZ) ** 2;

            if (sq > maxSq) maxSq = sq
        }

        return {
            center: [me.roundNumber(centerX), me.roundNumber(centerY), me.roundNumber(centerZ)],
            max   : [me.roundNumber(maxX),    me.roundNumber(maxY),    me.roundNumber(maxZ)],
            min   : [me.roundNumber(minX),    me.roundNumber(minY),    me.roundNumber(minZ)],
            radius: me.roundNumber(Math.sqrt(maxSq))
        }
    }

    /**
     * @summary Selects up to `limit` largest nodes by `scene.sizes` in one pass, never omitting unnamed nodes.
     * @param {Number}                   limit    Maximum number of nodes to return
     * @param {Map<Number, String>|null} labelMap Precomputed sparse label lookup
     * @returns {Object[]}
     * @protected
     */
    collectLargestNodes(limit, labelMap) {
        let me    = this,
            scene = me.scene,
            count = scene?.positions ? Math.floor(scene.positions.length / 3) : 0;

        if (count < 1 || limit < 1) return [];

        let sizes   = scene.sizes,
            indices = [],
            values  = [];

        if (!sizes?.length) {
            for (let i = 0, cap = Math.min(limit, count); i < cap; i++) indices.push(i)
        } else {
            for (let i = 0; i < count; i++) {
                let size = sizes[i];

                if (indices.length < limit || size > values[limit - 1]) {
                    let low  = 0,
                        high = indices.length;

                    while (low < high) {
                        let mid = (low + high) >> 1;

                        values[mid] >= size ? (low = mid + 1) : (high = mid)
                    }

                    indices.splice(low, 0, i);
                    values.splice(low, 0, size);

                    if (indices.length > limit) {
                        indices.pop();
                        values.pop()
                    }
                }
            }
        }

        return indices.map(index => me.describeNode(index, {includeSize: true, labelMap, maxNameLength: 120}))
    }

    /**
     * @summary Counts how many nodes in the current scene carry a non-empty name or label.
     * @param {Map<Number, String>|null} labelMap Precomputed sparse label lookup
     * @returns {Number}
     * @protected
     */
    countNamedNodes(labelMap) {
        let scene = this.scene,
            count = scene?.positions ? Math.floor(scene.positions.length / 3) : 0,
            texts = scene?.names?.texts,
            named = 0;

        if (count < 1) return 0;
        if (!texts?.length) return labelMap ? labelMap.size : 0;

        for (let i = 0; i < count; i++) {
            let text = texts[i];

            if ((text != null && String(text).length > 0) || labelMap?.has(i)) named++
        }

        return named
    }

    /**
     * @summary Builds a compact JSON node descriptor carrying `index`, `position`, and optional `name`, `size`, and `cluster`.
     * Unnamed nodes always retain their `index` and 3D `position` and are never omitted.
     * @param {Number}                   index                    Node index
     * @param {Object}                   [options={}]             Formatting options
     * @param {Boolean}                  [options.includeCluster] True to include `cluster` when the scene is clustered
     * @param {Boolean}                  [options.includeSize]    True to include `size`
     * @param {Map<Number, String>|null} [options.labelMap]       Precomputed sparse label lookup
     * @param {Number|null}              [options.maxNameLength]  Optional character cap for bounded summaries
     * @returns {Object}
     * @protected
     */
    describeNode(index, options={}) {
        let me        = this,
            scene     = me.scene,
            positions = scene?.positions,
            base      = index * 3,
            name      = me.getNodeName(index, options.labelMap),
            entry     = {index};

        if (name) {
            entry.name = options.maxNameLength && name.length > options.maxNameLength
                ? `${name.slice(0, options.maxNameLength - 1)}…`
                : name
        }

        entry.position = positions && index >= 0 && base + 2 < positions.length
            ? [me.roundNumber(positions[base]), me.roundNumber(positions[base + 1]), me.roundNumber(positions[base + 2])]
            : null;

        if (options.includeSize) {
            entry.size = me.roundNumber(scene?.sizes?.[index] ?? 16)
        }

        if (options.includeCluster && scene?.clusters && index < scene.clusters.length) {
            entry.cluster = scene.clusters[index]
        }

        return entry
    }

    /**
     * @summary Returns a compact, plain-JSON summary of the current graph scene strictly under 4 KB: counts, spatial
     * extent, current simulation time, largest nodes, clusters, and what is currently in view on the Canvas Worker.
     * Does not alter focus, camera, or screen state.
     * @param {Object} [options={}]       Query options
     * @param {Number} [options.limit=20] Maximum entries per list before applying the byte cap
     * @returns {Promise<Object>}
     */
    async describeScene(options={}) {
        let me             = this,
            scene          = me.scene,
            requestedLimit = Number.isInteger(options?.limit) && options.limit >= 0 ? options.limit : 20,
            limit          = Math.min(requestedLimit, 100),
            nodeCount      = scene?.positions ? Math.floor(scene.positions.length / 3) : 0,
            edgeCount      = scene?.edges ? Math.floor(scene.edges.length / 2) : 0,
            labelMap       = me.buildLabelMap(),
            namedCount     = me.countNamedNodes(labelMap),
            clusterSummary = me.collectClusterSummary(limit),
            viewState      = null;

        if (me.isCanvasReady && !me.isUnsupported) {
            if (me.renderer?.getViewState) {
                viewState = await me.renderer.getViewState({canvasId: me.getCanvasId(), limit, windowId: me.windowId})
            } else if (me.renderer?.getStats) {
                let stats = await me.getStats();

                stats && (viewState = {
                    camera      : stats.camera,
                    focusCount  : stats.focus?.nodes ?? 0,
                    lod         : stats.lod?.level ?? 'full',
                    visibleCount: 0,
                    visibleNodes: []
                })
            }
        }

        let rawCamera = viewState?.camera || me.cachedCamera,
            camera    = rawCamera ? {
                dist   : me.roundNumber(rawCamera.dist),
                pitch  : me.roundNumber(rawCamera.pitch),
                target : Array.isArray(rawCamera.target) ? rawCamera.target.map(coord => me.roundNumber(coord)) : [0, 0, 0],
                touched: Boolean(rawCamera.touched),
                yaw    : me.roundNumber(rawCamera.yaw)
            } : null,
            viewNodes  = Array.isArray(viewState?.visibleNodes)
                ? viewState.visibleNodes.map(index => me.describeNode(index, {labelMap, maxNameLength: 120}))
                : [],
            graphFocus = null;

        if (me.graphFocus) {
            if (Array.isArray(me.graphFocus.path)) {
                graphFocus = {path: me.graphFocus.path.slice(0, 2)}
            } else if (Array.isArray(me.graphFocus.nodes)) {
                graphFocus = {depth: me.graphFocus.depth ?? 1, nodes: me.graphFocus.nodes.slice(0, 20)};
                me.graphFocus.nodes.length > 20 && (graphFocus.totalNodes = me.graphFocus.nodes.length)
            }
        }

        return me.fitDescribeBudget({
            clusters: clusterSummary.clusters,
            counts  : {
                clusters: clusterSummary.clusterCount,
                edges   : edgeCount,
                named   : namedCount,
                nodes   : nodeCount,
                paths   : scene?.paths?.length ?? 0,
                unnamed : nodeCount - namedCount
            },
            extent : me.collectExtent(),
            graphFocus,
            largest: me.collectLargestNodes(limit, labelMap),
            time   : me.time,
            view   : {
                camera,
                focusCount  : viewState?.focusCount ?? 0,
                lod         : viewState?.lod ?? null,
                nodes       : viewNodes,
                visibleCount: viewState?.visibleCount ?? 0
            }
        }, me.constructor.maxDescribeBytes)
    }

    /**
     * @summary Invalidates pending async hover/scene/camera work and cleans up the renderer via `SharedCanvas`.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.hoverToken++;
        me.scenesSent++;
        me.focusesSent++;
        me.hoverPending = false;
        me.hoverPointer = null;

        if (me.pendingCameraTimer !== null) {
            clearTimeout(me.pendingCameraTimer);
            me.pendingCameraTimer = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Reads the current camera from the renderer, caches it for window transfers, and fires `cameraChange`
     * when the camera values actually changed.
     * @returns {Promise<void>}
     * @protected
     */
    async emitCameraChange() {
        let me = this;

        if (me.isDestroyed || !me.isCanvasReady || me.isUnsupported) {
            return
        }

        let stats  = await me.getStats(),
            camera = stats?.camera;

        if (me.isDestroyed || !camera || me.isSameCamera(camera, me.lastEmittedCamera)) {
            return
        }

        me.cachedCamera      = {...camera, target: [...camera.target]};
        me.lastEmittedCamera = {...camera, target: [...camera.target]};
        me.fire('cameraChange', {camera: {...camera, target: [...camera.target]}})
    }

    /**
     * @summary Searches the current scene in the App Worker by name, index, or cluster, returning compact node
     * descriptors with names, sizes, clusters, and positions without silently omitting unnamed nodes.
     * @param {Object}          [query={}]       Search filters
     * @param {Number}          [query.cluster]  Optional cluster id filter
     * @param {Number|Number[]} [query.index]    Optional node index or list of indices
     * @param {Number}          [query.limit=20] Maximum number of matches to return
     * @param {String}          [query.name]     Case-insensitive name substring (exact matches ranked first)
     * @returns {{matches: Object[], total: Number, truncated: Boolean}}
     */
    findNodes(query={}) {
        let me    = this,
            scene = me.scene,
            count = scene?.positions ? Math.floor(scene.positions.length / 3) : 0,
            limit = Number.isInteger(query?.limit) && query.limit >= 0 ? query.limit : 20;

        if (count < 1) return {matches: [], total: 0, truncated: false};

        let hasCluster = query?.cluster !== undefined && query?.cluster !== null,
            clusterId  = query?.cluster,
            labelMap   = me.buildLabelMap(),
            matched    = [];

        if (query?.index !== undefined && query?.index !== null) {
            let rawIndices = Array.isArray(query.index) ? query.index : [query.index],
                seen       = new Set();

            for (let i = 0; i < rawIndices.length; i++) {
                let idx = rawIndices[i];

                if (Number.isInteger(idx) && idx >= 0 && idx < count && !seen.has(idx) && (!hasCluster || scene.clusters?.[idx] === clusterId)) {
                    seen.add(idx);
                    matched.push(idx)
                }
            }
        } else if (typeof query?.name === 'string' && query.name.trim().length > 0) {
            let needle    = query.name.trim().toLowerCase(),
                exact     = [],
                prefix    = [],
                substring = [];

            for (let i = 0; i < count; i++) {
                if (hasCluster && scene.clusters?.[i] !== clusterId) continue;

                let nodeName = me.getNodeName(i, labelMap);

                if (!nodeName) continue;

                let lower = nodeName.toLowerCase();

                if (lower === needle) exact.push(i);
                else if (lower.startsWith(needle)) prefix.push(i);
                else if (lower.includes(needle)) substring.push(i)
            }

            matched = [...exact, ...prefix, ...substring];

            if (!matched.length) {
                let indexMatch = /^#?(\d+)$/.exec(needle),
                    parsed     = indexMatch ? Number(indexMatch[1]) : -1;

                if (Number.isInteger(parsed) && parsed >= 0 && parsed < count && (!hasCluster || scene.clusters?.[parsed] === clusterId)) {
                    matched.push(parsed)
                }
            }
        } else {
            for (let i = 0; i < count; i++) {
                if (!hasCluster || scene.clusters?.[i] === clusterId) matched.push(i)
            }
        }

        return {
            matches  : matched.slice(0, limit).map(idx => me.describeNode(idx, {includeCluster: true, includeSize: true, labelMap})),
            total    : matched.length,
            truncated: matched.length > limit
        }
    }

    /**
     * @summary Deterministically trims list sections so the UTF-8 JSON representation stays within `maxBytes`.
     * @param {Object} payload  Mutable scene description object
     * @param {Number} maxBytes Maximum permitted UTF-8 byte length
     * @returns {Object}
     * @protected
     */
    fitDescribeBudget(payload, maxBytes) {
        let lists = [payload.clusters, payload.view.nodes, payload.largest];

        while (textEncoder.encode(JSON.stringify(payload)).length > maxBytes) {
            payload.truncated = true;

            let longest = null;

            for (let i = 0; i < lists.length; i++) {
                if (lists[i].length > 0 && (!longest || lists[i].length > longest.length)) {
                    longest = lists[i]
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
     * @summary Resets the camera to frame the active scene and emits `cameraChange`.
     * @returns {Promise<void>}
     */
    async fitScene() {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        await me.renderer.fit({canvasId: me.getCanvasId(), windowId: me.windowId});
        await me.emitCameraChange()
    }

    /**
     * @summary Eases the renderer camera to a node index or name and emits `cameraChange` when the flight completes.
     * @param {Number|String|Object} index           Target node index, node name, or `{index, name, distance, duration}`
     * @param {Object}               [opts={}]       Optional flight parameters when `index` is a number or string
     * @param {Number}               [opts.distance] Multiple of fitted distance
     * @param {Number}               [opts.duration] Flight duration in milliseconds
     * @returns {Promise<void>}
     */
    async flyTo(index, opts={}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        let target  = index,
            options = opts;

        if (index && typeof index === 'object') {
            let {index: rawIndex, name, ...rest} = index;

            target  = rawIndex !== undefined ? rawIndex : name;
            options = rest
        }

        if (typeof target === 'string') {
            target = me.resolveNodeIndex(target)
        }

        if (!Number.isInteger(target) || target < 0) {
            return
        }

        await me.renderer.flyTo({canvasId: me.getCanvasId(), index: target, ...options, windowId: me.windowId});

        if (options.duration === 0) {
            await me.emitCameraChange()
        } else {
            me.scheduleCameraChange(Math.max(16, (options.duration ?? 300) + 20))
        }
    }

    /**
     * @summary Eases the renderer camera back to the fitted scene overview and emits `cameraChange`.
     * @param {Object} [opts={}]       Flight options
     * @param {Number} [opts.duration] Flight duration in milliseconds
     * @returns {Promise<void>}
     */
    async frameScene(opts={}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        await me.renderer.frameScene({canvasId: me.getCanvasId(), ...opts, windowId: me.windowId});

        if (opts.duration === 0) {
            await me.emitCameraChange()
        } else {
            me.scheduleCameraChange(Math.max(16, (opts.duration ?? 300) + 20))
        }
    }

    /**
     * @summary Queries the Canvas Worker for read-only neighbours of a node without altering focus or camera state,
     * enriching each entry with its name and 3D position.
     * @param {Object}        [query={}]       Neighbour query
     * @param {Number}        [query.depth=1]  Maximum edge hops from the seed node
     * @param {Number|String} [query.index]    Node index or name
     * @param {Number}        [query.limit=50] Maximum neighbours to return
     * @param {String}        [query.name]     Node name (alternative to `index`)
     * @returns {Promise<{depth: Number, neighbours: Object[], node: Object|null, total: Number, truncated: Boolean}>}
     */
    async getNeighbours(query={}) {
        let me       = this,
            depth    = Number.isInteger(query?.depth) && query.depth >= 0 ? query.depth : 1,
            limit    = Number.isInteger(query?.limit) && query.limit >= 0 ? query.limit : 50,
            labelMap = me.buildLabelMap(),
            ref      = query?.index !== undefined ? query.index : query?.name,
            nodeIdx  = me.resolveNodeIndex(ref, labelMap);

        if (nodeIdx < 0) {
            return {depth, neighbours: [], node: null, total: 0, truncated: false}
        }

        let node = me.describeNode(nodeIdx, {includeCluster: true, labelMap});

        if (!me.isCanvasReady || me.isUnsupported || !me.renderer?.getNeighbours) {
            return {depth, neighbours: [], node, ready: false, total: 0, truncated: false}
        }

        let answer = await me.renderer.getNeighbours({
            canvasId: me.getCanvasId(),
            depth,
            index   : nodeIdx,
            limit,
            windowId: me.windowId
        });

        let rawNodes = Array.isArray(answer?.nodes) ? answer.nodes : [];

        return {
            depth     : answer?.depth ?? depth,
            neighbours: rawNodes.map(idx => me.describeNode(idx, {includeCluster: true, labelMap})),
            node,
            total     : answer?.total ?? rawNodes.length,
            truncated : Boolean(answer?.truncated)
        }
    }

    /**
     * @summary Resolves the display name of a node from `scene.names.texts` or sparse `scene.labels`, or `null` when unnamed.
     * @param {Number}                   index    Node index
     * @param {Map<Number, String>|null} labelMap Precomputed sparse label lookup
     * @returns {String|null}
     * @protected
     */
    getNodeName(index, labelMap) {
        let text = this.scene?.names?.texts?.[index];

        if (text != null && String(text).length > 0) {
            return String(text)
        }

        return labelMap?.get(index) ?? null
    }

    /**
     * @summary Queries the Canvas Worker for the read-only shortest path between two nodes (by index or name) without
     * altering focus or camera state, enriching each step with its name and 3D position.
     * @param {Object}        [query={}] Query endpoints
     * @param {Number|String} query.from Start node index or name
     * @param {Number|String} query.to   Target node index or name
     * @returns {Promise<{found: Boolean, from: Object|null, length: Number, nodes: Object[], to: Object|null}>}
     */
    async getPath(query={}) {
        let me        = this,
            labelMap  = me.buildLabelMap(),
            fromIndex = me.resolveNodeIndex(query?.from, labelMap),
            toIndex   = me.resolveNodeIndex(query?.to,   labelMap),
            fromNode  = fromIndex >= 0 ? me.describeNode(fromIndex, {includeCluster: true, labelMap}) : null,
            toNode    = toIndex   >= 0 ? me.describeNode(toIndex,   {includeCluster: true, labelMap}) : null;

        if (fromIndex < 0 || toIndex < 0) {
            return {found: false, from: fromNode, length: 0, nodes: [], to: toNode}
        }

        if (!me.isCanvasReady || me.isUnsupported || !me.renderer?.getPath) {
            return {found: false, from: fromNode, length: 0, nodes: [], ready: false, to: toNode}
        }

        let indices = await me.renderer.getPath({
            canvasId: me.getCanvasId(),
            from    : fromIndex,
            to      : toIndex,
            windowId: me.windowId
        });

        let nodes = Array.isArray(indices)
            ? indices.map(idx => me.describeNode(idx, {includeCluster: true, labelMap}))
            : [];

        return {
            found : nodes.length > 0,
            from  : fromNode,
            length: Math.max(0, nodes.length - 1),
            nodes,
            to    : toNode
        }
    }

    /**
     * @summary Returns diagnostic renderer stats for this canvas instance.
     * @returns {Promise<Object|null>}
     */
    getStats() {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return Promise.resolve(null)
        }

        return me.renderer.getStats({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Renders fallback text when WebGL2 is unavailable and fires `unsupported`.
     * @protected
     */
    handleUnsupported() {
        let me = this;

        me.isUnsupported = true;
        me.drawn         = false;
        me.addCls('neo-graph-scene-unsupported');
        me.vdom.tag      = 'div';
        me.vdom.text     = me.unsupportedText;
        delete me.vdom.tabIndex;
        me.update();
        me.fire('unsupported', {id: me.id, reason: 'webgl2-unsupported', windowId: me.windowId})
    }

    /**
     * @summary Returns whether two camera snapshots have identical framing values.
     * @param {Object|null} a
     * @param {Object|null} b
     * @returns {Boolean}
     * @protected
     */
    isSameCamera(a, b) {
        if (!a || !b) {
            return false
        }

        return a.dist === b.dist
            && a.pitch === b.pitch
            && a.yaw === b.yaw
            && a.target?.[0] === b.target?.[0]
            && a.target?.[1] === b.target?.[1]
            && a.target?.[2] === b.target?.[2]
    }

    /**
     * @summary Handles canvas clicks, ignoring pointer drags (>4px), and emits `nodeClick` when a node is hit.
     * @param {Object} data
     * @returns {Promise<void>}
     */
    async onClick(data) {
        let me       = this,
            {downAt} = me,
            position = me.getPointerPosition(data);

        if (!me.isCanvasReady || me.isUnsupported || !position ||
            (downAt && Math.hypot(data.clientX - downAt.x, data.clientY - downAt.y) > 4)) {
            return
        }

        let index = await me.renderer.pick({...position, canvasId: me.getCanvasId(), windowId: me.windowId});

        if (me.isDestroyed || !me.isCanvasReady) {
            return
        }

        if (index < 0) {
            me.fire('groundClick', {x: position.x, y: position.y});
            return
        }

        me.fire('nodeClick', {index, x: position.x, y: position.y})
    }

    /**
     * @summary Flies the camera back to the fitted scene when double-clicking empty ground.
     * @param {Object} data
     * @returns {Promise<void>}
     */
    async onDoubleClick(data) {
        let me       = this,
            position = me.getPointerPosition(data);

        if (!me.isCanvasReady || me.isUnsupported || !position) {
            return
        }

        let index = await me.renderer.pick({...position, canvasId: me.getCanvasId(), windowId: me.windowId});

        if (!me.isDestroyed && me.isCanvasReady && index < 0) {
            await me.frameScene()
        }
    }

    /**
     * @summary Records pointer-down coordinates for drag detection and forwards the event.
     * @param {Object} data
     */
    onMouseDown(data) {
        this.downAt = {x: data.clientX, y: data.clientY};
        super.onMouseDown(data)
    }

    /**
     * @summary Cancels pending hover picks, emits `nodeLeave` if hovering a node, and forwards leave state.
     * @param {Object} data
     */
    onMouseLeave(data) {
        let me = this;

        me.hoverToken++;
        me.hoverPending = false;
        me.hoverPointer = null;

        if (me.hoveredIndex >= 0) {
            let index = me.hoveredIndex;

            me.hoveredIndex = -1;
            me.fire('nodeLeave', {index, x: -1, y: -1})
        }

        super.onMouseLeave(data)
    }

    /**
     * @summary Forwards pointer motion and schedules at most one hover `pick` per animation frame.
     * @param {Object} data
     */
    onMouseMove(data) {
        let me = this;

        super.onMouseMove(data);

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        let position = me.getPointerPosition(data);

        if (!position) {
            return
        }

        me.hoverPointer = position;

        if (!me.hoverPending) {
            me.hoverPending = true;
            me.scheduleHoverPick()
        }
    }

    /**
     * @summary Forwards mouse-up and emits `cameraChange` if an orbit drag occurred.
     * @param {Object} data
     */
    onMouseUp(data) {
        let me    = this,
            moved = me.downAt && Math.hypot(data.clientX - me.downAt.x, data.clientY - me.downAt.y) > 4;

        super.onMouseUp(data);

        if (moved) {
            me.emitCameraChange()
        }
    }

    /**
     * @summary Forwards wheel zoom and schedules a settled `cameraChange` emission.
     * @param {Object} data
     */
    onWheel(data) {
        super.onWheel(data);
        this.scheduleCameraChange(120)
    }

    /**
     * @summary Resolves a node index or name reference to a valid `[0, count)` index, or `-1` when unresolved.
     * @param {Number|String|null|undefined} reference  Node index or name
     * @param {Map<Number, String>|null}     [labelMap] Precomputed sparse label lookup
     * @returns {Number}
     * @protected
     */
    resolveNodeIndex(reference, labelMap=this.buildLabelMap()) {
        let me    = this,
            count = me.scene?.positions ? Math.floor(me.scene.positions.length / 3) : 0;

        if (count < 1 || reference === undefined || reference === null) return -1;
        if (Number.isInteger(reference)) return reference >= 0 && reference < count ? reference : -1;
        if (typeof reference !== 'string') return -1;

        let needle = reference.trim().toLowerCase();

        if (!needle) return -1;

        let ambiguous = false,
            partial   = -1;

        for (let i = 0; i < count; i++) {
            let name = me.getNodeName(i, labelMap);

            if (!name) continue;

            let lower = name.toLowerCase();

            if (lower === needle) return i;

            if (lower.includes(needle)) {
                partial === -1 ? (partial = i) : (ambiguous = true)
            }
        }

        let indexMatch = /^#?(\d+)$/.exec(needle),
            parsed     = indexMatch ? Number(indexMatch[1]) : -1;

        if (Number.isInteger(parsed) && parsed >= 0 && parsed < count) return parsed;

        return !ambiguous ? partial : -1
    }

    /**
     * @summary Rounds a finite numeric value to 3 decimal places without `-0` artifacts.
     * @param {Number} value Numeric value to round
     * @returns {Number}
     * @protected
     */
    roundNumber(value) {
        if (!Number.isFinite(value)) return 0;

        let rounded = Math.round(value * 1000) / 1000;

        return rounded === 0 ? 0 : rounded
    }

    /**
     * @summary Runs the frame-coalesced hover `pick` and emits `nodeLeave` / `nodeEnter` only on node transitions.
     * @returns {Promise<void>}
     * @protected
     */
    async runHoverPick() {
        let me       = this,
            position = me.hoverPointer,
            token    = ++me.hoverToken;

        me.hoverPending = false;

        if (!position || me.isDestroyed || !me.isCanvasReady || me.isUnsupported) {
            return
        }

        let index = await me.renderer.pick({...position, canvasId: me.getCanvasId(), windowId: me.windowId});

        if (me.isDestroyed || !me.isCanvasReady || token !== me.hoverToken || index === me.hoveredIndex) {
            return
        }

        if (me.hoveredIndex >= 0) {
            me.fire('nodeLeave', {index: me.hoveredIndex, x: position.x, y: position.y})
        }

        me.hoveredIndex = index;

        if (index >= 0) {
            me.fire('nodeEnter', {index, x: position.x, y: position.y})
        }
    }

    /**
     * @summary Debounces `cameraChange` emissions until wheel/flight movement settles.
     * @param {Number} delayMs
     * @protected
     */
    scheduleCameraChange(delayMs) {
        let me = this;

        if (me.pendingCameraTimer !== null) {
            clearTimeout(me.pendingCameraTimer)
        }

        me.pendingCameraTimer = setTimeout(() => {
            me.pendingCameraTimer = null;
            me.emitCameraChange()
        }, delayMs)
    }

    /**
     * @summary Schedules a single hover `pick` on the next animation frame (or micro-timer in headless Node).
     * @protected
     */
    scheduleHoverPick() {
        let me = this;

        if (hasRaf) {
            requestAnimationFrame(() => me.runHoverPick())
        } else {
            setTimeout(() => me.runHoverPick(), 16)
        }
    }

    /**
     * @summary Sends `graphFocus` to the renderer and fences stale async responses.
     * @returns {Promise<Uint32Array|Array>}
     * @protected
     */
    async sendFocus() {
        let me           = this,
            sent         = ++me.focusesSent,
            {graphFocus} = me,
            payload      = graphFocus ? {...graphFocus, canvasId: me.getCanvasId(), windowId: me.windowId} : {canvasId: me.getCanvasId(), windowId: me.windowId},
            answer       = await me.renderer.setFocus({...payload, windowId: me.windowId});

        if (me.isDestroyed || sent !== me.focusesSent) {
            return []
        }

        let nodes = Array.from(answer);

        me.fire('graphFocusChange', {graphFocus: me.graphFocus, nodes});

        return nodes
    }

    /**
     * @summary Uploads `scene` to the renderer, reapplies `graphFocus` and preserved `cachedCamera`, and updates `drawn`.
     * @returns {Promise<void>}
     * @protected
     */
    async sendScene() {
        let me         = this,
            sent       = ++me.scenesSent,
            canvasId   = me.getCanvasId(),
            {windowId} = me;

        me.drawn = false;

        await me.renderer.setScene({...(me.scene || {}), canvasId, windowId});

        if (me.isDestroyed || sent !== me.scenesSent) {
            return
        }

        me.graphFocus !== null && await me.sendFocus();
        me.pendingCameraCapture && await me.pendingCameraCapture;

        if (!me.isDestroyed && sent === me.scenesSent && me.cachedCamera) {
            let camera = me.cachedCamera;

            me.cachedCamera = null;
            await me.renderer.setCamera?.({canvasId, ...camera, windowId})
        }

        if (me.isDestroyed || sent !== me.scenesSent) {
            return
        }

        let drawn = await me.renderer.whenDrawn({canvasId, windowId});

        if (!me.isDestroyed && sent === me.scenesSent) {
            me.drawn = drawn
        }
    }

    /**
     * @summary Sets camera framing on the Canvas Worker and emits `cameraChange`, matching user orbit/wheel steering.
     * @param {Object}   camera           Camera parameters
     * @param {Number}   [camera.dist]    Orbit distance from target
     * @param {Number}   [camera.pitch]   Vertical orbit angle in radians
     * @param {Number[]} [camera.target]  3D orbit target `[x, y, z]`
     * @param {Boolean}  [camera.touched] Whether the camera counts as user-positioned
     * @param {Number}   [camera.yaw]     Horizontal orbit angle in radians
     * @returns {Promise<void>}
     */
    async setCamera(camera) {
        let me = this;

        if (!camera || typeof camera !== 'object') {
            return
        }

        let next = {
            ...camera,
            ...(Array.isArray(camera.target) ? {target: [...camera.target]} : {})
        };

        if (!me.isCanvasReady || me.isUnsupported) {
            me.cachedCamera = {
                ...me.cachedCamera,
                ...next
            };
            return
        }

        await me.renderer.setCamera?.({canvasId: me.getCanvasId(), ...next, windowId: me.windowId});
        await me.emitCameraChange()
    }

    /**
     * @summary Renders the current scene as an image `Blob` at the requested pixel dimensions on the Canvas Worker.
     * @param {Object} [options={}]
     * @returns {Promise<Blob|null>}
     */
    toBlob(options={}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return Promise.resolve(null)
        }

        return me.renderer.toBlob({...options, canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Serializes the component and advertises its scene-inspection and steering methods so an agent
     * inspecting the instance discovers them without reading source files.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            agentMethods: {...me.constructor.agentMethods},
            drawn       : Boolean(me.drawn),
            graphFocus  : me.graphFocus ? me.serializeConfig(me.graphFocus) : null,
            nodeCount   : me.scene?.positions ? Math.floor(me.scene.positions.length / 3) : 0,
            time        : me.time
        }
    }

    /**
     * @summary Resolves once the renderer has finished drawing the current scene state.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return Promise.resolve(false)
        }

        return me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId})
    }
}

/**
 * Fires after camera movement settles (`fitScene`, `flyTo`, orbit drag, or wheel zoom).
 * @event cameraChange
 * @param {Object} data
 * @param {Object} data.camera
 */

/**
 * Fires after a `graphFocus` query resolves on the Canvas Worker.
 * @event graphFocusChange
 * @param {Object} data
 * @param {Object|null} data.graphFocus
 * @param {Number[]} data.nodes
 */

/**
 * Fires when a non-drag click lands on empty ground (no node under the pointer).
 * @event groundClick
 * @param {Object} data
 * @param {Number} data.x
 * @param {Number} data.y
 */

/**
 * Fires when a non-drag click lands on a node.
 * @event nodeClick
 * @param {Object} data
 * @param {Number} data.index
 * @param {Number} data.x
 * @param {Number} data.y
 */

/**
 * Fires once when the pointer enters a node.
 * @event nodeEnter
 * @param {Object} data
 * @param {Number} data.index
 * @param {Number} data.x
 * @param {Number} data.y
 */

/**
 * Fires once when the pointer leaves a hovered node or leaves the canvas.
 * @event nodeLeave
 * @param {Object} data
 * @param {Number} data.index
 * @param {Number} data.x
 * @param {Number} data.y
 */

/**
 * Fires after `time` changes via reactive config update or agent steering.
 * @event timeChange
 * @param {Object} data
 * @param {Number} data.oldValue
 * @param {Number} data.time
 */

/**
 * Fires when WebGL2 context acquisition fails on the canvas.
 * @event unsupported
 * @param {Object} data
 * @param {String} data.id
 * @param {String} data.reason
 * @param {String} data.windowId
 */

export default Neo.setupClass(GraphScene);
