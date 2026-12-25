import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker bridge for the Dual Mandelbrot–Julia CanvasWorker renderer.
 *
 * Transfers an `OffscreenCanvas` to `Neo.examples.component.juliaAtlas.Renderer`, resolves Theme Julia
 * ("Campanile") CSS custom properties into the worker palette, forwards local pointer and wheel gestures
 * with zero main-thread compute, and emits `interaction` notices so the view HUD stays synchronized.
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
         * @member {String} rendererClassName='Neo.examples.component.juliaAtlas.Renderer'
         */
        rendererClassName: 'Neo.examples.component.juliaAtlas.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/juliaAtlas/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/juliaAtlas/canvas/Renderer.mjs',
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

        return me.renderer.getSnapshot({canvasId: me.getCanvasId(), windowId: me.windowId})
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
     * @summary Forwards pointer move and emits a live interaction signal while dragging.
     * @param {Object} data DOM event payload
     */
    onMouseMove(data) {
        super.onMouseMove(data);

        if (data.buttons) {
            this.fire('interaction', {type: 'drag'})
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
     * @summary Resets both Mandelbrot and Julia views in the CanvasWorker.
     * @returns {Promise<void>}
     */
    async resetViews() {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.resetViews({canvasId: me.getCanvasId(), windowId: me.windowId})
        }
    }

    /**
     * @summary Pushes an interactive state delta to the CanvasWorker renderer.
     * @param {Object} state Atlas state delta
     * @returns {Promise<void>}
     */
    async setAtlasState(state) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.setAtlasState({...state, canvasId: me.getCanvasId(), windowId: me.windowId})
        }
    }
}

export default Neo.setupClass(AtlasCanvas);
