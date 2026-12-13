import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the Aether Tunnel OffscreenCanvas.
 *
 * Forwards studio settings and pointer brush strokes to TunnelRenderer inside Neo.worker.Canvas.
 * Pointer positions are normalized to tunnel coordinates with y pointing up.
 *
 * @class Neo.examples.worker.aetherTunnel.TunnelCanvas
 * @extends Neo.app.SharedCanvas
 */
class TunnelCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.TunnelCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.TunnelCanvas',
        /**
         * @member {String[]} cls=['aether-tunnel-canvas']
         * @reactive
         */
        cls: ['aether-tunnel-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer'
         */
        rendererClassName: 'Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/aetherTunnel/canvas/TunnelRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/aetherTunnel/canvas/TunnelRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Aether Tunnel interactive wind tunnel. Drag to stir the flow.', tabIndex: 0}
    }

    /**
     * @member {Object|null} lastPointer=null
     * @protected
     */
    lastPointer = null
    /**
     * @member {Object|null} pendingSettings=null
     * @protected
     */
    pendingSettings = null
    /**
     * @member {Boolean} pointerDown=false
     * @protected
     */
    pointerDown = false

    /**
     * @param {Object} config Component config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            pointercancel: me.onPointerUp,
            pointerdown  : me.onPointerDown,
            pointerleave : me.onPointerUp,
            pointermove  : {fn: me.onPointerMove, local: true},
            pointerup    : me.onPointerUp,
            scope        : me
        }])
    }

    /**
     * @summary Pushes pending settings once the worker surface is ready.
     * @param {Boolean} value New value
     * @param {Boolean} oldValue Previous value
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            if (me.pendingSettings) {
                await me.pushSettings(me.pendingSettings)
            }

            let drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (drawn && !me.isDestroyed && me.isCanvasReady) {
                me.vdom['data-drawn'] = 'true';
                me.update()
            }
        }
    }

    /**
     * @summary Arms timestamped frame, step, and clock-arrival recording in the Canvas Worker before blocking the main thread.
     * @returns {Promise<void>}
     */
    announceBlock() {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve()
        }

        return me.renderer.announceBlock({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Finalizes freeze measurement over the proven inside-stall interval `[start, end]` and returns updated worker stats.
     * @param {Object} data
     * @param {Number} data.end   Upper bound of proven main-thread stall in shared-epoch ms
     * @param {Number} data.start Lower bound of proven main-thread stall in shared-epoch ms
     * @returns {Promise<Object|null>}
     */
    finishBlock({end, start}) {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve(null)
        }

        return me.renderer.finishBlock({canvasId: me.getCanvasId(), end, start, windowId: me.windowId})
    }

    /**
     * @summary Reads live renderer statistics.
     * @returns {Promise<Object>|undefined}
     */
    getStats() {
        let me = this;

        if (me.isCanvasReady) {
            return me.renderer.getStats({canvasId: me.getCanvasId(), windowId: me.windowId})
        }
    }

    /**
     * @summary Reads the latest throttled aerodynamic telemetry and polar curve snapshot.
     * @returns {Promise<Object|null>|undefined}
     */
    getTelemetry() {
        let me = this;

        if (me.isCanvasReady) {
            return me.renderer.getTelemetry({canvasId: me.getCanvasId(), windowId: me.windowId})
        }
    }

    /**
     * @summary Starts a pointer brush stroke.
     * @param {Object} data Pointer event payload
     * @protected
     */
    onPointerDown(data) {
        let me = this;

        me.pointerDown = true;
        me.lastPointer = me.pointerToTunnel(data);
        me.stir(data)
    }

    /**
     * @summary Continues a pointer brush stroke while dragging.
     * @param {Object} data Pointer event payload
     * @protected
     */
    onPointerMove(data) {
        if (this.pointerDown) {
            this.stir(data)
        }
    }

    /**
     * @summary Ends a pointer brush stroke.
     * @protected
     */
    onPointerUp() {
        let me = this;

        me.pointerDown = false;
        me.lastPointer = null
    }

    /**
     * @summary Converts a pointer event into normalized tunnel coordinates.
     * @param {Object} data Pointer event payload
     * @returns {Object|null}
     * @protected
     */
    pointerToTunnel(data) {
        let me    = this,
            local = me.getPointerPosition(data),
            rect  = me.canvasRect;

        if (!local || !rect || !rect.width || !rect.height) {
            return null
        }

        return {
            x: Math.max(0, Math.min(1, local.x / rect.width)),
            y: Math.max(0, Math.min(1, 1 - local.y / rect.height))
        }
    }

    /**
     * @summary Sends settings to the renderer, remembering them until it is ready.
     * @param {Object} settings Settings patch
     * @returns {Promise<void>|undefined}
     */
    pushSettings(settings) {
        let me = this;

        me.pendingSettings = {...me.pendingSettings, ...settings};

        if (me.isCanvasReady) {
            return me.renderer.setSettings({
                canvasId: me.getCanvasId(),
                windowId: me.windowId,
                ...settings
            })
        }
    }

    /**
     * @summary Clears the flow in the renderer.
     * @param {Number} [settingsRevision] Optional monotonic revision tying the reset to App settings
     * @returns {Promise<void>|undefined}
     */
    resetFlow(settingsRevision) {
        let me = this;

        if (me.isCanvasReady) {
            return me.renderer.resetFlow({
                canvasId: me.getCanvasId(),
                windowId: me.windowId,
                ...(settingsRevision !== undefined ? {settingsRevision} : {})
            })
        }
    }

    /**
     * @summary Sends the latest App-Worker clock tick directly over the worker channel to measure freeze-window cadence.
     * @param {String} text Formatted clock string
     */
    setClock(text) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.setClock({canvasId: me.getCanvasId(), text, windowId: me.windowId})
        }
    }

    /**
     * @summary Sends one brush splat derived from pointer movement.
     * @param {Object} data Pointer event payload
     * @protected
     */
    stir(data) {
        let me    = this,
            point = me.pointerToTunnel(data),
            last  = me.lastPointer;

        if (!point || !me.isCanvasReady) {
            return
        }

        me.renderer.addSplat({
            canvasId: me.getCanvasId(),
            dx      : last ? (point.x - last.x) * 18 : 0.35,
            dy      : last ? (point.y - last.y) * 18 : 0,
            windowId: me.windowId,
            x       : point.x,
            y       : point.y
        });
        me.lastPointer = point
    }
}

export default Neo.setupClass(TunnelCanvas);
