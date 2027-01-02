import Base                  from '../core/Base.mjs';
import GraphScene            from './GraphScene.mjs';
import MultiWindowGraphScene from './MultiWindowGraphScene.mjs';

/**
 * @summary Canvas SharedWorker singleton registry that owns one independent {@link Neo.canvas.GraphScene}
 * instance per `canvasId` and routes App Worker remote calls to the matching canvas.
 *
 * `Neo.canvas.GraphScene` remains a non-singleton, single-canvas renderer so existing subclasses and worker
 * tests continue to extend it unchanged. `Neo.component.GraphScene` targets this registry so multiple
 * graph scenes on the same page (or across windows sharing a Canvas Worker) keep isolated WebGL2 contexts,
 * cameras, scenes, and lifecycle cleanup.
 *
 * {@link #setWindows} registers one scene for the canvases of several windows, a
 * {@link Neo.canvas.MultiWindowGraphScene}. A call that names one of these canvases reaches that scene.
 *
 * @class Neo.canvas.GraphSceneRegistry
 * @extends Neo.core.Base
 * @singleton
 */
class GraphSceneRegistry extends Base {
    static config = {
        /**
         * @member {String} className='Neo.canvas.GraphSceneRegistry'
         * @protected
         */
        className: 'Neo.canvas.GraphSceneRegistry',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'fit',
                'flyTo',
                'frameScene',
                'getNeighbours',
                'getPath',
                'getStats',
                'getViewState',
                'initGraph',
                'isSupported',
                'pause',
                'pick',
                'resume',
                'setCamera',
                'setFocus',
                'setLabelStyle',
                'setPalette',
                'setScene',
                'setSceneStyle',
                'setTheme',
                'setTime',
                'setView',
                'setWindows',
                'toBlob',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Per-canvas `Neo.canvas.GraphScene` renderer instances keyed by `canvasId`.
     * @member {Map<String, Neo.canvas.GraphScene>} instances=new Map()
     * @protected
     */
    instances = new Map()

    /**
     * @summary Clears GPU resources for `data.canvasId`, destroys its renderer instance, and removes it from the registry.
     * One of several windows only leaves its scene.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    clearGraph(data) {
        let me       = this,
            canvasId = data?.canvasId,
            instance = canvasId && me.instances.get(canvasId);

        if (!instance) {
            me.getInstance(data)?.clearGraph(data);
            return
        }

        if (!instance.matchesGraph(data)) {
            return
        }

        instance.clearGraph(data);
        instance.destroy();
        me.instances.delete(canvasId)
    }

    /**
     * @summary Instantiates a per-canvas renderer instance for {@link #initGraph}. Subclasses may override to
     * provide a custom {@link Neo.canvas.GraphScene} subclass.
     * @returns {Neo.canvas.GraphScene}
     * @protected
     */
    createInstance() {
        return Neo.create(GraphScene)
    }

    /**
     * @summary Instantiates the scene for several windows for {@link #setWindows}. Subclasses may override to provide a
     * custom {@link Neo.canvas.MultiWindowGraphScene} subclass.
     * @returns {Neo.canvas.MultiWindowGraphScene}
     * @protected
     */
    createMultiWindowInstance() {
        return Neo.create(MultiWindowGraphScene)
    }

    /**
     * @summary Destroys all registered renderer instances when the registry itself is destroyed.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        for (let [canvasId, instance] of me.instances) {
            instance.clearGraph({canvasId});
            instance.destroy()
        }

        me.instances.clear();
        super.destroy(...args)
    }

    /**
     * @summary Frames the scene for `data.canvasId` and requests a redraw.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    fit(data) {
        let instance = this.getInstance(data);

        if (instance) {
            instance.fit();
            instance.requestFrame()
        }
    }

    /**
     * @summary Eases the camera of `data.canvasId` to a node index.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    flyTo(data) {
        this.getInstance(data)?.flyTo(data)
    }

    /**
     * @summary Flies the camera of `data.canvasId` back to the fitted overview.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    frameScene(data) {
        this.getInstance(data)?.frameScene(data)
    }

    /**
     * @summary Returns the renderer instance registered for `data.canvasId`, else the one that has this canvas among its
     * windows, or `null` when absent.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @returns {Neo.canvas.GraphScene|null}
     * @protected
     */
    getInstance(data) {
        let {instances} = this,
            canvasId    = data?.canvasId;

        if (!canvasId) {
            return null
        }

        return instances.get(canvasId) || [...instances.values()].find(instance => instance.graphWindows?.has(canvasId)) || null
    }

    /**
     * @summary Returns read-only neighbour node indices for `data.canvasId` without mutating focus or camera state.
     * @param {Object}   data            Remote query payload
     * @param {String}   data.canvasId   Target canvas identifier
     * @param {Number}   [data.depth=1]  Maximum edge hops from the seed node(s)
     * @param {Number}   [data.index]    Single seed node index
     * @param {Number}   [data.limit=50] Maximum neighbours to return
     * @param {Number[]} [data.nodes]    Seed node indices
     * @returns {{depth: Number, nodes: Number[], total: Number, truncated: Boolean}}
     */
    getNeighbours(data) {
        let instance = this.getInstance(data),
            scene    = instance?.scene,
            depth    = Number.isInteger(data?.depth) && data.depth >= 0 ? data.depth : 1,
            limit    = Number.isInteger(data?.limit) && data.limit >= 0 ? data.limit : 50;

        if (!scene) {
            return {depth, nodes: [], total: 0, truncated: false}
        }

        let seeds = (Array.isArray(data?.nodes) ? data.nodes : Number.isInteger(data?.index) ? [data.index] : [])
            .filter(node => Number.isInteger(node) && node >= 0 && node < scene.count);

        if (!seeds.length) {
            return {depth, nodes: [], total: 0, truncated: false}
        }

        scene.adjacency ??= instance.constructor.adjacency(scene);

        let seedSet    = new Set(seeds),
            reached    = instance.constructor.neighbourhood({adjacency: scene.adjacency, depth, nodes: seeds}),
            neighbours = [];

        for (let i = 0; i < reached.length; i++) {
            seedSet.has(reached[i]) || neighbours.push(reached[i])
        }

        return {depth, nodes: neighbours.slice(0, limit), total: neighbours.length, truncated: neighbours.length > limit}
    }

    /**
     * @summary Returns the read-only shortest path of node indices between `data.from` and `data.to` on `data.canvasId`
     * without mutating focus or camera state.
     * @param {Object} data          Remote query payload
     * @param {String} data.canvasId Target canvas identifier
     * @param {Number} data.from     Start node index
     * @param {Number} data.to       Target node index
     * @returns {Number[]}
     */
    getPath(data) {
        let instance = this.getInstance(data),
            scene    = instance?.scene;

        if (!scene || !Number.isInteger(data?.from) || !Number.isInteger(data?.to)) {
            return []
        }

        scene.adjacency ??= instance.constructor.adjacency(scene);

        return Array.from(instance.constructor.shortestPath({
            adjacency: scene.adjacency,
            from     : data.from,
            to       : data.to
        }))
    }

    /**
     * @summary Returns diagnostic stats for `data.canvasId`, or `null` when unregistered.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Object|null}
     */
    getStats(data) {
        return this.getInstance(data)?.getStats() ?? null
    }

    /**
     * @summary Returns a read-only snapshot of camera framing, level of detail, focus count, and nodes currently inside
     * the viewport for `data.canvasId` without mutating renderer state.
     * @param {Object} data            Remote query payload
     * @param {String} data.canvasId   Target canvas identifier
     * @param {Number} [data.limit=20] Maximum visible node indices to return
     * @returns {Object|null}
     */
    getViewState(data) {
        let instance = this.getInstance(data);

        if (!instance) {
            return null
        }

        let {camera, scene} = instance,
            limit           = Number.isInteger(data?.limit) && data.limit >= 0 ? data.limit : 20,
            snapshot        = {
                camera      : {...camera, target: [...camera.target]},
                focusCount  : instance.focused ? instance.focused.length : 0,
                lod         : instance.getLodLevel(),
                visibleCount: 0,
                visibleNodes: []
            };

        if (!scene?.count) {
            return snapshot
        }

        let ctor   = instance.constructor,
            part   = instance.graphWindows?.get(data.canvasId)?.part,
            matrix = part && instance.picture.css
                ? ctor.viewMatrix(instance.matrix(false), {full: instance.picture.css, part})
                : instance.matrix(true),
            positions = scene.positions,
            count     = scene.count,
            nodes     = [],
            scores    = [],
            visible   = 0;

        for (let i = 0; i < count; i++) {
            let base = i * 3,
                x    = positions[base],
                y    = positions[base + 1],
                z    = positions[base + 2],
                cw   = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];

            if (cw <= 0) continue;

            let cx = matrix[0] * x + matrix[4] * y + matrix[8]  * z + matrix[12],
                cy = matrix[1] * x + matrix[5] * y + matrix[9]  * z + matrix[13],
                cz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];

            if (Math.abs(cx) > cw || Math.abs(cy) > cw || Math.abs(cz) > cw) continue;

            visible++;

            if (limit < 1) continue;

            let invW  = 1 / cw,
                ndcX  = cx * invW,
                ndcY  = cy * invW,
                score = ndcX * ndcX + ndcY * ndcY;

            if (nodes.length < limit || score < scores[limit - 1]) {
                let low  = 0,
                    high = nodes.length;

                while (low < high) {
                    let mid = (low + high) >> 1;

                    scores[mid] <= score ? (low = mid + 1) : (high = mid)
                }

                nodes.splice(low, 0, i);
                scores.splice(low, 0, score);

                if (nodes.length > limit) {
                    nodes.pop();
                    scores.pop()
                }
            }
        }

        snapshot.visibleCount = visible;
        snapshot.visibleNodes = nodes;

        return snapshot
    }

    /**
     * @summary Creates (or replaces) the dedicated `Neo.canvas.GraphScene` instance for `canvasId` and initializes it.
     * A canvas that {@link #setWindows} has named needs none: its scene waits for it already.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    initGraph(data) {
        let me       = this,
            canvasId = data?.canvasId,
            existing = canvasId && me.instances.get(canvasId),
            instance;

        if (!canvasId || !existing && me.getInstance(data)) {
            return
        }

        if (existing) {
            existing.clearGraph({canvasId});
            existing.destroy();
            me.instances.delete(canvasId)
        }

        instance = me.createInstance();

        try {
            instance.initGraph(data)
        } catch (error) {
            instance.destroy();
            throw error
        }

        me.instances.set(canvasId, instance)
    }

    /**
     * @summary Returns whether WebGL2 context acquisition succeeded for `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Boolean}
     */
    isSupported(data) {
        return this.getInstance(data)?.isSupported() ?? true
    }

    /**
     * @summary Pauses the render loop for `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    pause(data) {
        this.getInstance(data)?.pause(data)
    }

    /**
     * @summary Returns the node index under `(x, y)` on `data.canvasId`, or `-1`.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Number}
     */
    pick(data) {
        return this.getInstance(data)?.pick(data) ?? -1
    }

    /**
     * @summary Resumes the render loop for `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    resume(data) {
        this.getInstance(data)?.resume(data)
    }

    /**
     * @summary Restores camera state on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setCamera(data) {
        let instance = this.getInstance(data);

        if (instance) {
            let {canvasId, windowId, ...camera} = data;

            instance.setCamera(camera)
        }
    }

    /**
     * @summary Updates the focus set on `data.canvasId` and returns the resolved node indices as a plain array
     * so worker RMA serialization preserves array semantics.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Number[]}
     */
    setFocus(data) {
        let instance = this.getInstance(data);

        if (!instance) {
            return []
        }

        let {canvasId, ...rest} = data;

        return Array.from(instance.setFocus(rest))
    }

    /**
     * @summary Updates label styling on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setLabelStyle(data) {
        let instance = this.getInstance(data);

        if (instance) {
            let {canvasId, windowId, ...style} = data;

            instance.setLabelStyle(style)
        }
    }

    /**
     * @summary Applies host-resolved palette colors to `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setPalette(data) {
        this.getInstance(data)?.setPalette(data)
    }

    /**
     * @summary Uploads a new scene to `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setScene(data) {
        let instance = this.getInstance(data);

        if (instance) {
            let {canvasId, ...rest} = data;

            instance.setScene(rest)
        }
    }

    /**
     * @summary Updates scene look styling on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setSceneStyle(data) {
        let instance = this.getInstance(data);

        if (instance) {
            let {canvasId, windowId, ...style} = data;

            instance.setSceneStyle(style)
        }
    }

    /**
     * @summary Sets the light/dark theme hint on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setTheme(data) {
        this.getInstance(data)?.setTheme(data)
    }

    /**
     * @summary Sets simulation time on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setTime(data) {
        let instance = this.getInstance(data);

        if (instance) {
            instance.setTime(data.time)
        }
    }

    /**
     * @summary Updates the partial viewport rect on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    setView(data) {
        let instance = this.getInstance(data);

        if (instance) {
            let {canvasId, ...rest} = data;

            instance.setView(rest)
        }
    }

    /**
     * @summary Lets one scene fill the canvases of several windows ({@link Neo.canvas.MultiWindowGraphScene#setWindows}),
     * and creates it under `data.canvasId` by the first call. Every other method takes that name, or the `canvasId` of
     * one of the windows. Name a canvas before its component mounts, or that component takes it for a scene of its own.
     * @param {Object}   data
     * @param {String}   data.canvasId     The scene's own name, not the id of a canvas
     * @param {Number}   [data.pixelRatio] The most the picture is drawn at
     * @param {Object[]} data.windows      `{canvasId, height, pixelRatio, width, windowId, x, y}` each
     * @param {Object}   data.world        `{height, width, x, y}`
     * @throws {Error} when the scene's name or one of the canvases belongs to another scene. A canvas that has a scene of
     * its own is bound to WebGL and can't take a copy any more, and two scenes would copy over each other.
     */
    setWindows(data) {
        let me                  = this,
            {canvasId, windows} = data,
            instance            = me.instances.get(canvasId),
            taken;

        if (!canvasId || !Array.isArray(windows)) {
            throw new Error(`${me.className}: setWindows() needs a canvasId, the name of the scene, and a list of windows`)
        }

        taken = [data, ...windows].find((item, index) => {
            let other = me.getInstance(item);

            return other && (other !== instance || !other.graphWindows) || index > 0 && item.canvasId === canvasId
        });

        if (taken) {
            throw new Error(`${me.className}: setWindows() can't use ${taken.canvasId}: it belongs to a scene already. Name a canvas here before its component mounts, and in one scene only.`)
        }

        if (instance) {
            instance.setWindows(data);
            return
        }

        instance = me.createMultiWindowInstance();

        try {
            instance.setWindows(data)
        } catch (error) {
            instance.destroy();
            throw error
        }

        me.instances.set(canvasId, instance)
    }

    /**
     * @summary Renders `data.canvasId` to an image Blob without altering its live state.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Blob>|null}
     */
    toBlob(data) {
        return this.getInstance(data)?.toBlob(data) ?? null
    }

    /**
     * @summary Unregisters a canvas without evicting a newer window's live instance for the same `canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    unregister(data) {
        if (data?.canvasId) {
            this.clearGraph(data)
        }
    }

    /**
     * @summary Evicts all renderer instances owned by a departed `windowId`. A scene behind several windows belongs to
     * none of them and stays.
     * @param {String} windowId
     */
    unregisterWindow(windowId) {
        if (!windowId) {
            return
        }

        let me = this;

        for (let [canvasId, instance] of [...me.instances.entries()]) {
            if (instance.matchesGraph({windowId})) {
                me.clearGraph({canvasId, windowId})
            }
        }
    }

    /**
     * @summary Forwards pointer state to `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    updateMouseState(data) {
        this.getInstance(data)?.updateMouseState(data)
    }

    /**
     * @summary Updates the drawing-buffer size on `data.canvasId`.
     * @param {Object} data
     * @param {String} data.canvasId
     */
    updateSize(data) {
        this.getInstance(data)?.updateSize(data)
    }

    /**
     * @summary Resolves once `data.canvasId` has drawn its latest pending frame.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Boolean>}
     */
    whenDrawn(data) {
        return this.getInstance(data)?.whenDrawn(data) ?? Promise.resolve(false)
    }
}

export default Neo.setupClass(GraphSceneRegistry);
