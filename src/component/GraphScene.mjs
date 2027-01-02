import SharedCanvas   from '../app/SharedCanvas.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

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
        describeScene: 'describeScene({limit = 20}) -> bounded JSON summary (<= 4 KB) from renderer: counts (drawn + nodes), directed: false, extent, time, largest (drawn), clusters, view',
        findNodes    : 'findNodes(nameOrIndexOrQuery) -> matching nodes (name searches text/labels only; use {index} for indices) with index, name/label, size, position; object form {name, index, cluster, limit = 20}',
        fitScene     : 'fitScene() -> resets camera to fit the scene and emits cameraChange',
        flyTo        : 'flyTo(indexOrName, {distance, duration}) -> eases camera to a drawn node (returns candidates if ambiguous or moved: false with reason if not drawn) and emits cameraChange',
        frameScene   : 'frameScene({duration}) -> eases camera to overview and emits cameraChange',
        getNeighbours: 'getNeighbours(indexOrNameOrQuery) -> read-only undirected neighbours (directed: false; returns candidates if ambiguous); object form {index, name, nodes, depth = 1, limit = 50}',
        getPath      : 'getPath({from, to}) -> read-only undirected shortest path (directed: false) between two node indices or names (returns candidates if ambiguous)',
        getViewState : 'getViewState({limit = 20}) -> read-only camera, lod, focusCount, and currently visible nodes or clusters in this window',
        graphFocus   : 'config (set_instance_properties): {depth: 1, nodes: [index]} | {path: [from, to]} | null -> highlights nodes on screen',
        setCamera    : 'setCamera({dist, pitch, target, touched = true, yaw}) -> sets clamped camera framing and emits cameraChange'
    }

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
         * The current keyboard node and its position within the edge it was reached through, or null in camera mode.
         * @member {Object|null} keyboardNode_=null
         * @reactive
         */
        keyboardNode_: null,
        /**
         * Configurable key bindings for navigating the camera and walking the graph.
         * @member {Object} keys
         * @reactive
         */
        keys: {
            '0'   : 'onKeyFit',
            '+'   : 'onKeyZoomIn',
            '='   : 'onKeyZoomIn',
            '-'   : 'onKeyZoomOut',
            Down  : 'onKeyDown',
            Enter : 'onKeyEnter',
            Escape: 'onKeyEscape',
            Left  : 'onKeyLeft',
            Right : 'onKeyRight',
            Up    : 'onKeyUp'
        },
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
         * @member {String} role='application'
         * @reactive
         */
        role: 'application',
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
         * Focusable canvas with keyboard help and a single polite live-region child.
         * @member {Object} _vdom
         */
        _vdom: {
            tag                      : 'canvas',
            tabIndex                 : 0,
            'aria-label'             : 'Graph scene. Use arrow keys to orbit, Shift and arrows to pan, plus or minus to zoom, zero to frame, Enter to navigate nodes and Escape to exit.',
            'data-neo-secondary-drag': 'true',
            cn                       : [{role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', text: ''}]
        }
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
     * Serializes asynchronous graph walks so successive key presses each use the preceding selection.
     * @member {Promise|null} keyboardTask=null
     * @protected
     */
    keyboardTask = null
    /**
     * Invalidates queued key walks on blur, Escape or scene replacement.
     * @member {Number} keyboardToken=0
     * @protected
     */
    keyboardToken = 0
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
     * The window whose main thread owns this canvas's active key suppression.
     * @member {String|null} registeredKeyboardWindowId=null
     * @protected
     */
    registeredKeyboardWindowId = null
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
     * @summary Announces the selected node and brings it into view if its projected centre is outside the canvas.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetKeyboardNode(value, oldValue) {
        let me = this, status = me.getVdomRoot()?.cn?.[0];

        if (oldValue !== undefined) {
            if (status?.role === 'status') {
                status.text = value ? me.formatKeyboardNode(value) : '';
                me.updateDepth = -1;
                me.update()
            }

            if (value?.outside) {
                me.flyTo(value.index)
            }
        }
    }

    /**
     * @summary Synchronizes browser default cancellation with the configurable KeyNavigation bindings.
     * @param {Neo.util.KeyNavigation|null} value
     * @param {Neo.util.KeyNavigation|null} oldValue
     * @protected
     */
    afterSetKeys(value, oldValue) {
        super.afterSetKeys(value, oldValue);
        this.mounted && this.registerKeyboardDefaults()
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
     * @summary Registers keyboard defaults in the owning window when the canvas mounts.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value) {
            me.registerKeyboardDefaults()
        } else if (oldValue) {
            me.exitKeyboardScene();
            me.unregisterKeyboardDefaults()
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

        if (oldValue !== undefined) {
            me.exitKeyboardScene();
            if (me.isCanvasReady && !me.isUnsupported) {
                me.sendScene()
            } else {
                me.scenesSent++
            }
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
     * @summary Cancels keyboard navigation and moves key suppression to the newly owning window.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        if (oldValue !== undefined && oldValue !== value) {
            me.exitKeyboardScene();
            me.unregisterKeyboardDefaults();

            if (value && me.mounted && !me.isDestroyed && !me.isUnsupported) {
                me.registerKeyboardDefaults()
            }
        }
    }

    /**
     * @summary Sends a scene query to the renderer, fencing unready, unsupported, destroyed, and stale replies.
     * @param {Object}   data                 Query dispatch options
     * @param {*}        [data.destroyed]     Value returned when destroyed mid-await (defaults to `empty({})`)
     * @param {Function} data.empty           Factory `(extra) => Object` building the empty/unready/stale response
     * @param {String}   data.method          Remote method name on `this.renderer`
     * @param {Object}   [data.payload={}]    Additional payload merged with `{canvasId, windowId}`
     * @param {Boolean}  [data.readyFallback] When `true`, nullish replies map to `empty({ready: false})`
     * @returns {Promise<*>}
     * @protected
     */
    async ask({destroyed, empty, method, payload={}, readyFallback=false}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported || !me.renderer?.[method]) return empty({ready: false});

        let sent   = me.scenesSent,
            answer = await me.renderer[method]({...payload, canvasId: me.getCanvasId(), windowId: me.windowId});

        if (me.isDestroyed) return destroyed !== undefined ? destroyed : empty({});
        if (sent !== me.scenesSent) return empty({stale: true});

        return answer ?? empty(readyFallback ? {ready: false} : {})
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
     * @summary Captures the latest camera state from the active renderer before `SharedCanvas` tears it down,
     * preserving camera framing across window transfers without relying on stale cached events.
     * @returns {Promise<void>}
     * @protected
     */
    clearRendererGraph() {
        let me    = this,
            graph = me.rendererGraph;

        me.scenesSent++;

        if (graph && !me.isDestroyed && !me.isUnsupported) {
            let statsPromise = graph.renderer.getStats?.({canvasId: graph.canvasId, windowId: graph.windowId});

            if (statsPromise?.then) {
                me.pendingCameraCapture = statsPromise.then(stats => {
                    if (!me.isDestroyed && stats?.camera) {
                        me.cachedCamera = me.cloneCamera(stats.camera)
                    }
                }).catch(() => {}).finally(() => {
                    me.pendingCameraCapture = null
                })
            }
        }

        return super.clearRendererGraph()
    }

    /**
     * @summary Returns a shallow clone of a camera snapshot with a copied `target` tuple when present.
     * @param {Object|null} camera Camera snapshot or partial pre-ready camera update
     * @returns {Object|null}
     * @protected
     */
    cloneCamera(camera) {
        return camera ? {...camera, ...(Array.isArray(camera.target) ? {target: [...camera.target]} : {})} : null
    }

    /**
     * @summary Returns a bounded (<= 4 KB) plain-JSON summary of the active graph scene from the Canvas Worker.
     * @param {Object} [options={}] Query options (`{limit}`)
     * @returns {Promise<Object|null>}
     */
    describeScene(options={}) {
        let me = this;

        return me.ask({
            destroyed: null,
            empty    : extra => ({
                clusters  : [],
                counts    : {clusters: 0, drawn: 0, edges: 0, named: 0, nodes: 0, paths: 0, unnamed: 0},
                directed  : false,
                extent    : null,
                graphFocus: me.graphFocus ? me.serializeConfig(me.graphFocus) : null,
                largest   : [],
                ...extra,
                time: me.time,
                view: {camera: me.cloneCamera(me.cachedCamera), focusCount: 0, lod: null, nodes: [], visibleCount: 0}
            }),
            method       : 'describeScene',
            payload      : {limit: options?.limit},
            readyFallback: true
        })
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
        me.keyboardToken++;
        me.unregisterKeyboardDefaults();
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

        me.cachedCamera      = me.cloneCamera(camera);
        me.lastEmittedCamera = me.cloneCamera(camera);
        me.fire('cameraChange', {camera: me.cloneCamera(camera)})
    }

    /**
     * @summary Leaves node-navigation mode, invalidating any queued or in-flight selections.
     * @protected
     */
    exitKeyboardScene() {
        let me = this;

        me.keyboardToken++;
        me.keyboardTask = null;
        me.keyboardNode = null
    }

    /**
     * @summary Searches the active scene by name, visible label, index, or cluster id via the Canvas Worker.
     * @param {Object|String|Number|null} query Search filters or scalar name/index shorthand
     * @returns {Promise<{matches: Object[], ready?: Boolean, reason?: String, stale?: Boolean, total: Number, truncated: Boolean}>}
     */
    findNodes(query) {
        return this.ask({
            empty  : extra => ({matches: [], ...extra, total: 0, truncated: false}),
            method : 'findNodes',
            payload: this.normalizeQuery(query)
        })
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

        if (me.isDestroyed || !me.isCanvasReady) {
            return
        }

        await me.emitCameraChange()
    }

    /**
     * @summary Eases the renderer camera to a drawn node index, name, or visible label and emits `cameraChange`.
     * @param {Number|String|Object} index     Target node index, name/label, or `{index, name, distance, duration}`
     * @param {Object}               [opts={}] Flight options (`{distance, duration}`)
     * @returns {Promise<Object>}
     */
    async flyTo(index, opts={}) {
        let me                               = this,
            isObj                            = index && typeof index === 'object',
            {index: rawIndex, name, ...rest} = isObj ? index : {},
            target                           = isObj ? (rawIndex !== undefined ? rawIndex : name) : index,
            options                          = isObj ? rest : opts,
            payload                          = typeof target === 'string'
                ? {name: target, ...options}
                : Number.isInteger(target) && target >= 0 ? {index: target, ...options} : null;

        if (!me.isCanvasReady || me.isUnsupported) return {moved: false, node: null, ready: false};
        if (!payload) return {moved: false, node: null, reason: 'Invalid flyTo target: pass a non-negative integer index or a node name/label.'};

        let result = await me.ask({
            destroyed: {moved: false, node: null},
            empty    : extra => Object.keys(extra).length ? {moved: false, node: null, ...extra} : {index: payload.index, moved: true},
            method   : 'flyTo',
            payload
        });

        if (me.isDestroyed || result?.moved === false) return result;

        options.duration === 0 ? await me.emitCameraChange() : me.scheduleCameraChange(Math.max(16, (options.duration ?? 300) + 20));

        return result
    }

    /**
     * @summary Formats the live announcement for a selected node. Applications may override the formatter.
     * @param {Object} node
     * @returns {String}
     */
    formatKeyboardNode({count, index, position, total}) {
        let name = this.scene?.names?.texts?.[index] || String(index);

        return `${name}, ${count} ${count === 1 ? 'neighbour' : 'neighbours'}${position ? `, neighbour ${position} of ${total}` : ''}`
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

        if (me.isDestroyed || !me.isCanvasReady) {
            return
        }

        if (opts.duration === 0) {
            await me.emitCameraChange()
        } else {
            me.scheduleCameraChange(Math.max(16, (opts.duration ?? 300) + 20))
        }
    }

    /**
     * @summary Queries the Canvas Worker for read-only undirected neighbours without altering focus or camera.
     * @param {Object|String|Number} [query={}] Neighbour query or scalar name/index shorthand
     * @returns {Promise<Object>}
     */
    getNeighbours(query={}) {
        let normalized = this.normalizeQuery(query),
            depth      = Number.isInteger(normalized.depth) && normalized.depth >= 0 ? normalized.depth : 1;

        return this.ask({
            empty  : extra => ({depth, directed: false, neighbours: [], node: null, ...extra, total: 0, truncated: false}),
            method : 'getNeighbours',
            payload: {...normalized, depth}
        })
    }

    /**
     * @summary Queries the Canvas Worker for the read-only undirected shortest path between two nodes.
     * @param {Object} [query={}] Query endpoints (`{from, to}`)
     * @returns {Promise<Object>}
     */
    getPath(query={}) {
        return this.ask({
            empty  : extra => ({directed: false, found: false, from: null, length: 0, nodes: [], ...extra, to: null}),
            method : 'getPath',
            payload: query && typeof query === 'object' ? query : {}
        })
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
     * @summary Returns a read-only viewport snapshot (camera, LOD, focusCount, visible nodes or clusters).
     * @param {Object} [options={}] Query options (`{limit}`)
     * @returns {Promise<Object>}
     */
    getViewState(options={}) {
        let me = this;

        return me.ask({
            empty        : extra => ({camera: me.cloneCamera(me.cachedCamera), focusCount: 0, lod: null, nodes: [], ...extra, visibleCount: 0}),
            method       : 'getViewState',
            payload      : {limit: options?.limit},
            readyFallback: true
        })
    }

    /**
     * @summary Renders fallback text when WebGL2 is unavailable and fires `unsupported`.
     * @protected
     */
    handleUnsupported() {
        let me = this;

        me.isUnsupported = true;
        me.exitKeyboardScene();
        me.unregisterKeyboardDefaults();
        me.drawn         = false;
        me.addCls('neo-graph-scene-unsupported');
        me.vdom.tag      = 'div';
        me.vdom.text     = me.unsupportedText;
        me.role          = null;
        delete me.vdom.cn;
        delete me.vdom['aria-label'];
        delete me.vdom.tabIndex;
        me.update();
        me.fire('unsupported', {id: me.id, reason: 'webgl2-unsupported', windowId: me.windowId})
    }

    /**
     * @summary Accepts plain keys, including Shift for panning, only from this canvas.
     * @param {Object} data
     * @returns {Boolean}
     * @protected
     */
    isKeyboardInput(data) {
        let me = this;

        return me.isCanvasReady && !me.isUnsupported && data.target?.id === me.id &&
            !data.altKey && !data.ctrlKey && !data.metaKey && !data.isComposing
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
     * @summary Moves the camera or walks an adjacent node in the requested screen direction.
     * @param {Object} data
     * @param {String} direction
     * @protected
     */
    navigateKeyboard(data, direction) {
        let me = this;

        me.queueKeyboardAction(data, async token => {
            if (me.keyboardNode) {
                let node = await me.readKeyboardNode({direction, index: me.keyboardNode.index});

                if (node && token === me.keyboardToken && !me.isDestroyed) {
                    me.keyboardNode = node
                }
            } else {
                let dx = direction === 'left' ? -1 : direction === 'right' ? 1 : 0,
                    dy = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;

                me.stepKeyboardCamera(data.shiftKey ? {dx: dx * 30, dy: dy * 30} : {pitch: dy * 0.1, yaw: dx * 0.1})
            }
        })
    }

    /**
     * @summary Normalizes scalar string/integer shorthand queries into plain filter objects while preserving
     * object keys (including unknown keys so the reader can explain why a query matched nothing).
     * @param {String|Number|Object|null|undefined} query
     * @returns {Object}
     * @protected
     */
    normalizeQuery(query) {
        if (typeof query === 'string') return {name: query};
        if (Number.isInteger(query))   return {index: query};

        return query && typeof query === 'object' && !Array.isArray(query) ? query : {}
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
     * @summary Ends node navigation when the canvas loses focus.
     * @param {Object} data
     */
    onFocusLeave(data) {
        super.onFocusLeave(data);
        this.exitKeyboardScene()
    }

    /**
     * @summary Navigates down with the current keyboard mode.
     * @param {Object} data
     */
    onKeyDown(data) {
        this.navigateKeyboard(data, 'down')
    }

    /**
     * @summary Enters the graph or activates the current node with the same event as a pointer click.
     * @param {Object} data
     */
    onKeyEnter(data) {
        let me = this;

        me.queueKeyboardAction(data, async token => {
            let current = me.keyboardNode, node = await me.readKeyboardNode(current ? {index: current.index} : {});

            if (node && token === me.keyboardToken && !me.isDestroyed) {
                if (current) {
                    me.fire('nodeClick', {index: node.index, x: node.x, y: node.y})
                } else {
                    me.keyboardNode = node
                }
            }
        })
    }

    /**
     * @summary Exits node navigation without moving browser focus from the canvas.
     * @param {Object} data
     */
    onKeyEscape(data) {
        this.isKeyboardInput(data) && this.exitKeyboardScene()
    }

    /**
     * @summary Frames the whole graph from the keyboard.
     * @param {Object} data
     */
    onKeyFit(data) {
        this.queueKeyboardAction(data, () => this.fitScene())
    }

    /**
     * @summary Navigates left with the current keyboard mode.
     * @param {Object} data
     */
    onKeyLeft(data) {
        this.navigateKeyboard(data, 'left')
    }

    /**
     * @summary Navigates right with the current keyboard mode.
     * @param {Object} data
     */
    onKeyRight(data) {
        this.navigateKeyboard(data, 'right')
    }

    /**
     * @summary Navigates up with the current keyboard mode.
     * @param {Object} data
     */
    onKeyUp(data) {
        this.navigateKeyboard(data, 'up')
    }

    /**
     * @summary Zooms in with one relative camera step.
     * @param {Object} data
     */
    onKeyZoomIn(data) {
        this.queueKeyboardAction(data, () => this.stepKeyboardCamera({zoom: 0.85}))
    }

    /**
     * @summary Zooms out with one relative camera step.
     * @param {Object} data
     */
    onKeyZoomOut(data) {
        this.queueKeyboardAction(data, () => this.stepKeyboardCamera({zoom: 1 / 0.85}))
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
     * @summary Orders navigation actions and discards work from a departed scene or focus session.
     * @param {Object} data
     * @param {Function} action
     * @protected
     */
    queueKeyboardAction(data, action) {
        let me = this;

        if (!me.isKeyboardInput(data)) return;

        let token = me.keyboardToken;

        me.keyboardTask = Promise.resolve(me.keyboardTask).catch(() => {}).then(() => {
            if (!me.isDestroyed && me.isCanvasReady && token === me.keyboardToken) {
                return action(token)
            }
        })
    }

    /**
     * @summary Queries the renderer for one keyboard selection using the current camera and graph.
     * @param {Object} payload
     * @returns {Promise<Object|null>}
     * @protected
     */
    readKeyboardNode(payload) {
        return this.ask({empty: () => null, method: 'getKeyboardNode', payload})
    }

    /**
     * @summary Prevents browser scrolling or activation for this canvas's configured keyboard bindings.
     * Modified browser shortcuts and Tab are not captured.
     * @protected
     */
    registerKeyboardDefaults() {
        let me         = this,
            {windowId} = me,
            domEvents  = Neo.main?.DomEvents,
            keys       = me.keys?.keys,
            names      = Array.isArray(keys) ? keys.map(item => item.key) : Object.keys(keys || {}).filter(key => key !== 'scope'),
            aliases    = {down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', space: ' ', up: 'ArrowUp'},
            mappedKeys = names.filter(key => typeof key === 'string' && key.toLowerCase() !== 'tab').map(key => ({
                altKey: false, ctrlKey: false, key: aliases[key.toLowerCase()] ?? key, metaKey: false
            }));

        if (!windowId || me.isDestroyed || me.isUnsupported || !mappedKeys.length || !domEvents?.registerPreventDefaultKeys) {
            me.unregisterKeyboardDefaults();
            return
        }

        if (me.registeredKeyboardWindowId !== windowId) {
            me.unregisterKeyboardDefaults()
        }

        domEvents.registerPreventDefaultKeys({id: me.id, keys: mappedKeys, windowId});
        me.registeredKeyboardWindowId = windowId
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
     * Clamps `dist` to the renderer's `zoom` range and `pitch` to `[-1.45, 1.45]`, and defaults `touched` to `true`
     * so subsequent resizes preserve the framing.
     * @param {Object}   camera           Camera parameters
     * @param {Number}   [camera.dist]    Orbit distance from target (clamped to renderer `zoom` bounds)
     * @param {Number}   [camera.pitch]   Vertical orbit angle in radians (clamped to `[-1.45, 1.45]`)
     * @param {Number[]} [camera.target]  3D orbit target `[x, y, z]`
     * @param {Boolean}  [camera.touched] Whether the camera counts as user-positioned (defaults to `true`)
     * @param {Number}   [camera.yaw]     Horizontal orbit angle in radians
     * @returns {Promise<void>}
     */
    async setCamera(camera) {
        let me = this;

        if (!camera || typeof camera !== 'object') {
            return
        }

        let next = me.cloneCamera(camera);

        if (!me.isCanvasReady || me.isUnsupported) {
            me.cachedCamera = {
                ...me.cachedCamera,
                ...next,
                touched: next.touched === undefined ? true : Boolean(next.touched)
            };
            return
        }

        await me.renderer.setCamera?.({canvasId: me.getCanvasId(), ...next, windowId: me.windowId});

        if (me.isDestroyed || !me.isCanvasReady) {
            return
        }

        await me.emitCameraChange()
    }

    /**
     * @summary Sends one relative camera operation; a repeated key needs no camera readback.
     * @param {Object} payload
     * @protected
     */
    stepKeyboardCamera(payload) {
        let me = this;

        me.renderer?.stepCamera?.({canvasId: me.getCanvasId(), ...payload, windowId: me.windowId});
        me.scheduleCameraChange(120)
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
            nodeCount   : me.scene?.positions ? Math.floor(me.scene.positions.length / 3) : null,
            time        : me.time
        }
    }

    /**
     * @summary Removes the main-thread key cancellation when the canvas leaves its window.
     * @protected
     */
    unregisterKeyboardDefaults() {
        let me = this, windowId = me.registeredKeyboardWindowId;

        if (windowId) {
            Neo.main?.DomEvents?.unregisterPreventDefaultKeys?.({id: me.id, windowId});
            me.registeredKeyboardWindowId = null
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
