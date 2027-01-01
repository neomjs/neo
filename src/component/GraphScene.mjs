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
     * @summary Propagates `time` changes to the Canvas Worker renderer once ready.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTime(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.isUnsupported) {
            me.renderer?.setTime?.({canvasId: me.getCanvasId(), time: value, windowId: me.windowId})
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
     * @summary Eases the renderer camera to a node index and emits `cameraChange` when the flight completes.
     * @param {Number} index
     * @param {Object} [opts={}]
     * @param {Number} [opts.distance]
     * @param {Number} [opts.duration]
     * @returns {Promise<void>}
     */
    async flyTo(index, opts={}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        await me.renderer.flyTo({canvasId: me.getCanvasId(), index, ...opts, windowId: me.windowId});
        me.scheduleCameraChange(Math.max(16, (opts.duration ?? 300) + 20))
    }

    /**
     * @summary Eases the renderer camera back to the fitted scene overview and emits `cameraChange`.
     * @param {Object} [opts={}]
     * @param {Number} [opts.duration]
     * @returns {Promise<void>}
     */
    async frameScene(opts={}) {
        let me = this;

        if (!me.isCanvasReady || me.isUnsupported) {
            return
        }

        await me.renderer.frameScene({canvasId: me.getCanvasId(), ...opts, windowId: me.windowId});
        me.scheduleCameraChange(Math.max(16, (opts.duration ?? 300) + 20))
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
 * Fires when WebGL2 context acquisition fails on the canvas.
 * @event unsupported
 * @param {Object} data
 * @param {String} data.id
 * @param {String} data.reason
 * @param {String} data.windowId
 */

export default Neo.setupClass(GraphScene);
