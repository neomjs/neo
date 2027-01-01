import Neo          from '../Neo.mjs';
import Base         from './Base.mjs';
import CanvasGroups from './CanvasGroups.mjs';

/**
 * @summary The Canvas worker is responsible for dynamically manipulating offscreen canvas.
 *
 * The Canvas worker is responsible for dynamically manipulating offscreen canvas.
 * See: https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas
 * @class Neo.worker.Canvas
 * @extends Neo.worker.Base
 * @singleton
 */
class Canvas extends Base {
    static config = {
        /**
         * @member {String} className='Neo.worker.Canvas'
         * @protected
         */
        className: 'Neo.worker.Canvas',
        /**
         * key: value => canvasId: {windowId: OffscreenCanvas}
         * @member {Object} canvasWindowMap={}
         */
        canvasWindowMap: {},
        /**
         * key: value => canvasId: OffscreenCanvas
         * @member {Object} map={}
         */
        map: {},
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'loadModule',
                'registerCanvas',
                'retrieveCanvas',
                'unregisterCanvas'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @member {String} workerId='canvas'
     * @protected
     */
    workerId = 'canvas'
    #mapTransferIds = {}
    #transferSeq = 0
    #windowTransferIds = {}

    /**
     * @summary Opens a direct channel to the app worker and registers it under this worker's canvas group, which
     * the worker's own name carries, so the app worker routes each group's traffic to its own canvas worker.
     */
    afterConnect() {
        let me             = this,
            channel        = new MessageChannel(),
            {port1, port2} = channel,
            group          = CanvasGroups.groupFromWorkerName(globalThis.name);

        port1.onmessage = me.onMessage.bind(me);

        me.sendMessage('app', {action: 'registerPort', group, transfer: port2}, [port2]);

        me.channelPorts.app = port1
    }

    /**
     * @summary Remotely loads an ES module into the Canvas Worker.
     * This method uses scoped dynamic imports to ensure Webpack only bundles
     * relevant modules (inside 'canvas/' directories) for this worker.
     *
     * The engine's own renderers (`src/canvas/…`) import through a root beside this worker, which stays
     * inside the package wherever it is installed. Every other path is app space, whose root a consumer
     * build rebases to its workspace, so a root shared with the engine renderers would lose them.
     *
     * A renderer an installed package ships is addressed as `node_modules/<package>/<path>`, in development and
     * in a build alike. It imports through the directory that holds the engine package, which is the
     * workspace's `node_modules` once the engine is installed, so it loads only from a consumer workspace, never
     * from the Engine repository itself. A build admits a package only for the directories its `package.json`
     * names under `neo.canvasModules`, e.g. `"neo": {"canvasModules": ["src/canvas"]}`, and only while the
     * workspace lists the package among its dependencies. Any other package path answers `{success: false}`.
     *
     * @param {Object} data
     * @param {String} data.path The path to the module to load (e.g., 'src/canvas/Header.mjs',
     * 'apps/MyApp/canvas/MyShape.mjs' or 'node_modules/my-charts/src/canvas/Sparkline.mjs').
     * @returns {Promise<Object>} {success: true, path} or {success: false, path, error}
     */
    async loadModule({path}) {
        if (path.endsWith('.mjs')) {
            path = path.slice(0, -4)
        }

        try {
            if (path.startsWith('src/canvas/')) {
                await import(
                    /* webpackMode: "lazy" */
                    `../canvas/${path.slice(11)}.mjs`
                )
            } else if (path.startsWith('node_modules/')) {
                await import(
                    // Scans nothing in the Engine's own build; canvasModuleContextPlugin admits a consumer's declared roots
                    /* webpackExclude: /[\s\S]/ */
                    /* webpackMode: "lazy" */
                    `../../../${path.slice(13)}.mjs`
                )
            } else {
                await import(
                    /* webpackInclude: /(?:apps|examples|src)\/.*canvas\/.*\.mjs$/ */
                    /* webpackExclude: /(?:\/|\\)(buildScripts|dist|node_modules(?:\/|\\)(?!neo\.mjs)|ai(?:\/|\\)|\.claude(?:\/|\\)|server\.mjs|test(?:\/|\\)|System Volume Information|\$RECYCLE\.BIN)/ */
                    /* webpackMode: "lazy" */
                    `../../${path}.mjs`
                )
            }

            return {success: true, path}
        } catch (e) {
            console.error(`Canvas Worker: Failed to load module ${path}`, e);
            return {success: false, path, error: e.message}
        }
    }

    /**
     * @summary Overrides worker/Base to handle direct main-thread canvas transfers while preserving `sourcePort`.
     * @param {MessageEvent} e
     * @param {Object} [sourcePort]
     */
    onMessage(e, sourcePort) {
        let msg = e.data;

        if (msg.action === 'registerCanvasDirect') {
            this.registerCanvasDirect(msg)
        } else {
            super.onMessage(e, sourcePort)
        }
    }

    /**
     * @summary Releases every canvas surface bound to a window whose last App Worker port retired.
     * @param {Object} msg
     * @param {String} msg.windowId
     */
    onReleaseWindowCanvases({windowId}) {
        if (!windowId) {
            return
        }

        let {departedWindowIds} = this;

        departedWindowIds.delete(windowId);
        departedWindowIds.add(windowId);
        departedWindowIds.size > 16 && departedWindowIds.delete(departedWindowIds.values().next().value);

        this.releaseWindowCanvases(windowId)
    }

    /**
     * @summary Registers `Neo.config` on the originating SharedWorker port and optionally boots the Canvas starting point.
     * @param {Object} msg          The incoming message object.
     * @param {Object} [sourcePort] Exact SharedWorker port entry which delivered the message.
     */
    onRegisterNeoConfig(msg, sourcePort) {
        super.onRegisterNeoConfig(msg, sourcePort);

        if (Neo.config.useCanvasWorkerStartingPoint) {
            let path = Neo.config.appPath;

            if (path.endsWith('.mjs')) {
                path = path.slice(0, -8); // removing "/app.mjs"
            }

            import(
                /* webpackInclude: /(?:apps|examples|src)\/.*canvas\.mjs$/ */
                /* webpackExclude: /(?:\/|\\)(buildScripts|dist|node_modules(?:\/|\\)(?!neo\.mjs)|ai(?:\/|\\)|\.claude(?:\/|\\)|server\.mjs|test(?:\/|\\)|System Volume Information|\$RECYCLE\.BIN)/ */
                /* webpackMode: "lazy" */
                `../../${path}/canvas.mjs`
                ).then(module => {
                module.onStart()
            })
        }
    }

    /**
     * @param {Object} data
     * @returns {String}
     */
    registerCanvas(data) {
        let me         = this,
            transferId = data.transferId ?? `canvas-xfer-${++me.#transferSeq}`;

        if (data.windowId) {
            me.canvasWindowMap[data.nodeId] ??= {};
            me.canvasWindowMap[data.nodeId][data.windowId] = data.node;
            me.#windowTransferIds[data.nodeId] ??= {};
            me.#windowTransferIds[data.nodeId][data.windowId] = transferId
        }

        me.map[data.nodeId]             = data.node;
        me.#mapTransferIds[data.nodeId] = transferId;

        return transferId
    }

    /**
     * @summary Receives an OffscreenCanvas directly from the Main Thread.
     *
     * This is the receiving end of the "Triangular Communication" pattern initiated by `Neo.main.DomAccess.transferCanvasToWorker`.
     * By receiving the canvas directly from Main, we avoid the `OffscreenCanvas` transfer restrictions inherent in Firefox's SharedWorker implementation.
     * Once the canvas is registered internally, this method pings the App Worker back over their direct `MessageChannel` to confirm receipt so the App Worker can proceed with rendering instructions.
     *
     * @param {Object} msg
     * @protected
     */
    registerCanvasDirect(msg) {
        if (msg.windowId && this.isWindowDeparted(msg.windowId)) {
            return
        }

        let transferId = this.registerCanvas(msg);

        // Ping App worker that canvas was received from main.
        this.sendMessage('app', {
            action     : 'canvasRegistered',
            componentId: msg.componentId,
            nodeId     : msg.nodeId,
            transferId,
            windowId   : msg.windowId
        })
    }

    /**
     * @summary Releases all `OffscreenCanvas` surfaces and renderer bindings owned by a departed window.
     * @param {String} windowId
     */
    releaseWindowCanvases(windowId) {
        if (!windowId) {
            return
        }

        let me = this;

        for (let [nodeId, byWindow] of Object.entries(me.canvasWindowMap)) {
            if (byWindow && Object.hasOwn(byWindow, windowId)) {
                me.unregisterCanvas({nodeId, windowId})
            }
        }

        Neo.canvas?.GraphSceneRegistry?.unregisterWindow?.(windowId);
        Neo.canvas?.Sparkline?.unregisterWindow?.(windowId);
        Neo.canvas?.Base?.releaseWindow?.(windowId)
    }

    /**
     * @summary Retires a SharedWorker port and releases the window's canvas bindings once its last port leaves.
     * @param {Object} portEntry
     * @returns {Boolean}
     */
    removePort(portEntry) {
        let me         = this,
            removed    = super.removePort(portEntry),
            {windowId} = portEntry;

        if (removed && windowId && !me.ports.some(entry => entry.windowId === windowId)) {
            me.releaseWindowCanvases(windowId)
        }

        return removed
    }

    /**
     * @deprecated No caller left: `registerCanvas` already maps a canvas the moment main transfers it.
     * @param {Object} data
     * @param {String} data.nodeId
     * @param {String} data.origin
     * @param {Number} data.windowId
     */
    retrieveCanvas(data) {
        let me     = this,
            canvas = me.canvasWindowMap[data.nodeId]?.[data.windowId];

        if (canvas) {
            me.map[data.nodeId]             = canvas;
            me.#mapTransferIds[data.nodeId] = me.#windowTransferIds[data.nodeId]?.[data.windowId]
        }

        return {hasCanvas: !!canvas}
    }

    /**
     * @summary Releases a canvas registration, scoped to `data.windowId` and `data.transferId` when supplied so neither a
     * departed popup nor a delayed cleanup from an earlier transfer can evict a live replacement surface.
     * @param {Object} data
     * @param {String} data.nodeId
     * @param {String} [data.transferId]
     * @param {String} [data.windowId]
     */
    unregisterCanvas(data) {
        if (!data?.nodeId) {
            return
        }

        let me                             = this,
            {nodeId, transferId, windowId} = data,
            byWindow                       = me.canvasWindowMap[nodeId],
            windowTransfers                = me.#windowTransferIds[nodeId],
            removed;

        if (windowId) {
            if (!byWindow) {
                if (transferId && me.#mapTransferIds[nodeId] !== transferId) {
                    return
                }

                removed = me.map[nodeId];
                delete me.map[nodeId];
                delete me.#mapTransferIds[nodeId]
            } else if (Object.hasOwn(byWindow, windowId)) {
                if (transferId && windowTransfers?.[windowId] !== transferId) {
                    return
                }

                removed = byWindow[windowId];
                delete byWindow[windowId];
                delete windowTransfers?.[windowId];

                let remaining = Object.keys(byWindow);

                if (remaining.length) {
                    if (me.map[nodeId] === removed) {
                        let fallbackWindowId = remaining.at(-1);
                        me.map[nodeId]             = byWindow[fallbackWindowId];
                        me.#mapTransferIds[nodeId] = windowTransfers?.[fallbackWindowId]
                    }
                } else {
                    delete me.canvasWindowMap[nodeId];
                    delete me.#windowTransferIds[nodeId];

                    if (me.map[nodeId] === removed) {
                        delete me.map[nodeId];
                        delete me.#mapTransferIds[nodeId]
                    }
                }
            } else if (transferId) {
                return
            }
        } else {
            if (transferId && me.#mapTransferIds[nodeId] !== transferId) {
                return
            }

            removed = me.map[nodeId];
            delete me.map[nodeId];
            delete me.#mapTransferIds[nodeId];
            delete me.canvasWindowMap[nodeId];
            delete me.#windowTransferIds[nodeId]
        }

        if (removed || !windowId) {
            Neo.canvas?.GraphSceneRegistry?.unregister?.({canvas: removed, canvasId: nodeId, windowId});
            Neo.canvas?.Sparkline?.unregister?.({canvas: removed, canvasId: nodeId, windowId});
            Neo.canvas?.Base?.releaseCanvas?.(nodeId, removed, windowId)
        }
    }
}

export default Neo.setupClass(Canvas);
