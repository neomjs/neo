import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker bridge for the Dual Mandelbrot–Julia CanvasWorker renderer.
 *
 * Transfers an `OffscreenCanvas` to `Neo.examples.component.juliaAtlas.Renderer` with explicit `mode`
 * (`'split'`, `'mandelbrot'`, or `'julia'`) and `sessionId`, resolves Theme Julia ("Campanile") CSS custom
 * properties into the worker palette, marks `drawn = true` once the first resized frame paints, forwards
 * local pointer and wheel gestures with zero main-thread compute, and emits `interaction` notices for both
 * drag and optional hover-scrub gestures.
 *
 * @class Neo.examples.component.juliaAtlas.AtlasCanvas
 * @extends Neo.app.SharedCanvas
 */
class AtlasCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.AtlasCanvas'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.AtlasCanvas',
        /**
         * @member {String[]} cls=['neo-julia-atlas-canvas']
         * @reactive
         */
        cls: ['neo-julia-atlas-canvas'],
        /**
         * True when unpressed pointer movement over the Mandelbrot plane scrubs `c` live.
         * @member {Boolean} hoverScrub_=false
         * @reactive
         */
        hoverScrub_: false,
        /**
         * Surface layout mode forwarded to `AtlasSurface` (`'split'`, `'mandelbrot'`, or `'julia'`).
         * @member {String} mode_='split'
         * @reactive
         */
        mode_: 'split',
        /**
         * @member {String} rendererClassName='Neo.examples.component.juliaAtlas.Renderer'
         */
        rendererClassName: 'Neo.examples.component.juliaAtlas.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/juliaAtlas/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/juliaAtlas/canvas/Renderer.mjs',
        /**
         * Logical session key binding coupled multi-window surfaces inside the CanvasWorker.
         * @member {String|null} sessionId_=null
         * @reactive
         */
        sessionId_: null,
        /**
         * Campanile CSS tokens resolved on mount and theme switches.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--neo-color-background-canvas',
                '--neo-color-background-surface',
                '--neo-color-border-brand',
                '--neo-color-border-strong',
                '--neo-color-text-default',
                '--neo-color-text-muted',
                '--neo-palette-accent-400',
                '--neo-palette-accent-600'
            ]
        }
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click     : me.onClick,
            mousedown : me.onMouseDown,
            mouseleave: me.onMouseLeave,
            mousemove : {fn: me.onMouseMove, local: true},
            mouseup   : me.onMouseUp,
            wheel     : {fn: me.onWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Forwards live mode transitions (`'split'` ↔ `'mandelbrot'` / `'julia'`) without unmounting the canvas.
     * @param {String} value    New surface mode
     * @param {String} oldValue Previous surface mode
     * @protected
     */
    afterSetMode(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && value !== oldValue && me.isCanvasReady) {
            me.setAtlasState({mode: value})
        }
    }

    /**
     * @summary Initializes the CanvasWorker surface with `mode` and `sessionId`, then waits for the first resized paint.
     * @param {Boolean} value    New offscreen registration flag
     * @param {Boolean} oldValue Previous offscreen registration flag
     * @returns {Promise<void>}
     * @protected
     */
    async afterSetOffscreenRegistered(value, oldValue) {
        let me = this,
            graph;

        if (value) {
            await me.ready();

            if (me.isDestroyed) {
                return
            }

            if (!me.rendererAdmitted) {
                Neo.worker.Canvas.unregisterCanvas({nodeId: me.getCanvasId(), windowId: me.windowId});
                me.offscreenRegistered = false;
                return
            }

            if (!me.rendererClassName) {
                throw new Error('Canvas component missing rendererClassName config')
            }

            graph            = {canvasId: me.getCanvasId(), renderer: me.renderer, windowId: me.windowId};
            me.rendererGraph = graph;

            await graph.renderer.initGraph({
                canvasId : graph.canvasId,
                mode     : me.mode,
                sessionId: me.sessionId || graph.windowId || 'default',
                windowId : graph.windowId
            });

            if (me.isDestroyed || me.rendererGraph !== graph || me.windowId !== graph.windowId) {
                return
            }

            me.isCanvasReady = true;

            await me.updateSize();
            me.awaitFirstDraw(graph)
        } else if (oldValue) {
            me.drawn = false;
            await me.clearRendererGraph()
        }
    }

    /**
     * @summary Marks `drawn = true` once the CanvasWorker confirms its first post-resize frame has painted.
     * @param {Object} graph Active renderer graph handle
     * @returns {Promise<void>}
     * @protected
     */
    async awaitFirstDraw(graph) {
        let me = this,
            i  = 0,
            snap;

        for (; i < 60; i++) {
            if (me.isDestroyed || me.rendererGraph !== graph) {
                return
            }

            snap = await me.getSnapshot();

            if (snap?.drawn) {
                if (!me.isDestroyed && me.rendererGraph === graph) {
                    me.drawn = true
                }
                return
            }

            await me.timeout(25)
        }
    }

    /**
     * @summary Translates resolved Campanile CSS variables into the CanvasWorker overlay palette.
     * @param {{colors: Object<String, String>}} resolved Resolved CSS token values
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette(resolved) {
        let colors = resolved?.colors,
            isDark = this.resolveColorScheme() === 'dark';

        if (!colors) {
            return null
        }

        return {
            accent : isDark ? colors['--neo-palette-accent-400'] : colors['--neo-palette-accent-600'],
            bg     : colors['--neo-color-background-canvas'],
            brand  : colors['--neo-color-border-brand'],
            ink    : colors['--neo-color-text-default'],
            muted  : colors['--neo-color-text-muted'],
            seam   : colors['--neo-color-border-strong'],
            surface: colors['--neo-color-background-surface']
        }
    }

    /**
     * @summary Reads live mathematical and render telemetry from the CanvasWorker renderer.
     * @returns {Promise<Object|null>}
     */
    async getSnapshot() {
        let me = this;

        if (!me.isCanvasReady) {
            return null
        }

        return me.renderer.getSnapshot({
            canvasId : me.getCanvasId(),
            sessionId: me.sessionId || me.windowId || 'default',
            windowId : me.windowId
        })
    }

    /**
     * @summary Forwards pointer click and notifies the view controller to sync telemetry.
     * @param {Object} data DOM event payload
     */
    onClick(data) {
        super.onClick(data);
        this.fire('interaction', {type: 'click'})
    }

    /**
     * @summary Forwards pointer down and notifies the view controller to sync telemetry.
     * @param {Object} data DOM event payload
     */
    onMouseDown(data) {
        super.onMouseDown(data);
        this.fire('interaction', {type: 'down'})
    }

    /**
     * @summary Forwards pointer move and emits a live interaction signal while dragging or hover-scrubbing.
     * @param {Object} data DOM event payload
     */
    onMouseMove(data) {
        let me = this;

        super.onMouseMove(data);

        if (data.buttons) {
            me.fire('interaction', {type: 'drag'})
        } else if (me.hoverScrub && !data.shiftKey) {
            me.fire('interaction', {type: 'hover'})
        }
    }

    /**
     * @summary Forwards pointer release and notifies the view controller to sync telemetry.
     * @param {Object} data DOM event payload
     */
    onMouseUp(data) {
        super.onMouseUp(data);
        this.fire('interaction', {type: 'up'})
    }

    /**
     * @summary Forwards wheel zoom and notifies the view controller to sync zoom telemetry.
     * @param {Object} data DOM event payload
     */
    onWheel(data) {
        super.onWheel(data);
        this.fire('interaction', {type: 'wheel'})
    }

    /**
     * @summary Resets views in the CanvasWorker for this session or surface.
     * @param {Object} [data={}] Optional `{scope}` filter
     * @returns {Promise<void>}
     */
    async resetViews(data={}) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.resetViews({
                ...data,
                canvasId : me.getCanvasId(),
                sessionId: me.sessionId || me.windowId || 'default',
                windowId : me.windowId
            })
        }
    }

    /**
     * @summary Pushes an interactive state delta to the CanvasWorker renderer.
     * @param {Object} state Atlas state delta
     * @returns {Promise<void>}
     */
    async setAtlasState(state) {
        let me = this;

        if (typeof state?.hoverScrub === 'boolean') {
            me.hoverScrub = state.hoverScrub
        }

        if (me.isCanvasReady) {
            await me.renderer.setAtlasState({
                ...state,
                canvasId : me.getCanvasId(),
                mode     : state?.mode ?? me.mode,
                sessionId: me.sessionId || me.windowId || 'default',
                windowId : me.windowId
            })
        }
    }
}

export default Neo.setupClass(AtlasCanvas);
