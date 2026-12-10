import DomEvent       from '../../../src/manager/DomEvent.mjs';
import SharedCanvas   from '../../../src/app/SharedCanvas.mjs';
import {layout}       from './layout.mjs';
import {stepsPerTurn} from './roll.mjs';

/**
 * @summary Maps a genuine angular crank drag or a paper pull onto the instrument's transport.
 * @class Neo.examples.worker.paperMusicBox.Mechanism
 * @extends Neo.app.SharedCanvas
 */
class Mechanism extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.paperMusicBox.Mechanism'
         * @protected
         */
        className: 'Neo.examples.worker.paperMusicBox.Mechanism',
        /**
         * @member {String[]} cls=['pm-canvas']
         * @reactive
         */
        cls: ['pm-canvas'],
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            'pan:start' : {fn: 'onPan', local: true, bubble: false},
            'pan:move'  : {fn: 'onPan', local: true, bubble: false},
            'pan:end'   : {fn: 'onPan', local: true, bubble: false},
            'pan:cancel': {fn: 'onPan', local: true, bubble: false}
        }],
        /**
         * Snapshot replayed when a canvas becomes available.
         * @member {Object|null} frame_=null
         * @reactive
         */
        frame_: null,
        /**
         * @member {String} rendererClassName='Neo.examples.worker.paperMusicBox.Renderer'
         */
        rendererClassName: 'Neo.examples.worker.paperMusicBox.Renderer',
        /**
         * @member {String} rendererImportPath='examples/worker/paperMusicBox/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/worker/paperMusicBox/canvas/Renderer.mjs',
        /**
         * Bench finishes resolved on this canvas.
         * @member {Object} themeVariables
         */
        themeVariables: {colors: ['--pm-bench', '--pm-bench-edge', '--pm-guide']}
    }

    /**
     * @summary Projects a live transport change to the Canvas Worker.
     */
    afterSetFrame() {
        this.sendFrame()
    }

    /**
     * @summary Resets themed readiness whenever the underlying worker surface changes.
     * @param {Boolean} value Whether the worker owns a ready surface.
     * @param {Boolean} oldValue Previous readiness.
     */
    afterSetIsCanvasReady(value, oldValue) {
        this.themed = false;
        super.afterSetIsCanvasReady(value, oldValue)
    }

    /**
     * @summary The offscreen transfer proves the real canvas node exists. Register its gestures here
     * before creating the render graph, instead of waiting for the generic delayed DOM mount.
     * @param {Boolean} value Whether the current canvas has transferred to its worker.
     * @param {Boolean} oldValue Previous transfer state.
     */
    afterSetOffscreenRegistered(value, oldValue) {
        if (value) {
            DomEvent.mountDomListeners(this)
        }
        return super.afterSetOffscreenRegistered(value, oldValue)
    }

    /**
     * @summary The artwork and the pointer use the same styled box. The browser's provisional
     * 300 × 150 canvas cannot supply either a playable crank centre or the opening frame.
     * @param {Object} resolved Styles measured on this canvas.
     */
    async applyThemeVariables(resolved) {
        let me    = this,
            graph = me.rendererGraph;

        if (!me.isCanvasReady || !me.buildThemePalette(resolved)) {
            return
        }
        super.applyThemeVariables(resolved);
        await me.updateSize();
        if (!me.isDestroyed && me.rendererGraph === graph && me.isCanvasReady) {
            me.themed = true;
            me.sendFrame()
        }
    }

    /**
     * @summary Maps computed theme CSS variables into the renderer's palette structure.
     * @param {Object} resolved Computed custom properties of this canvas.
     * @returns {Object|null}
     */
    buildThemePalette({colors}) {
        return colors['--pm-bench'] && colors['--pm-bench-edge']
            ? {bench: colors['--pm-bench'], edge: colors['--pm-bench-edge'], mark: colors['--pm-guide']}
            : null
    }

    /**
     * @summary Reads theme variables after the first resize observation with the host stylesheet applied.
     * @param {Object} data Resize observation after the host stylesheet is applied.
     */
    async onDomResize(data) {
        let me = this;

        await super.onDomResize(data);
        if (!me.isDestroyed && me.isCanvasReady && !me.themed) {
            await me.readThemeVariables()
        }
    }

    /**
     * @summary Handles rotary crank drags and linear paper pulls from the gesture recognizer.
     * @param {Object} event Owner-local pan sample from the gesture recognizer.
     */
    onPan(event) {
        let me                           = this,
            {phase, gestureId, contacts} = event;

        if (phase === 'start' && me.canvasRect?.width) {
            me.fire('stopTransport');
            me.drag = {id: gestureId, rect: me.canvasRect}
        }
        if (!me.drag || me.drag.id !== gestureId) {
            return
        }
        if (phase === 'cancel' || contacts?.length > 1) {
            me.drag = null;
            return
        }
        me.turnSample(me.drag, event)
    }

    /**
     * @summary Stops playback when the owning window leaves view.
     * @param {Object} event Window visibility.
     */
    onWindowVisibility(event) {
        super.onWindowVisibility(event);
        if (event.hidden) {
            this.fire('stopTransport')
        }
    }

    /**
     * @summary Fences asynchronous attachment and marks the first actually painted frame.
     */
    async sendFrame() {
        let me    = this,
            frame = me.frame,
            painted;

        if (!me.isCanvasReady || !me.themed || !frame) {
            return
        }
        painted = await me.renderer.setFrame({canvasId: me.getCanvasId(), windowId: me.windowId, frame});
        if (painted && me.isCanvasReady && !me.isDestroyed && !me.drawn) {
            me.drawn = true
        }
    }

    /**
     * @summary Converts a gesture sample into a tooth delta and emits `turnPaper`.
     * @param {Object} drag Gesture-local geometry and previous angle.
     * @param {Object} event Current pointer sample.
     */
    turnSample(drag, event) {
        let me     = this,
            {rect} = drag,
            l      = layout(rect.width, rect.height),
            x      = (event.x - l.left) / l.scale,
            y      = (event.y - l.top) / l.scale,
            dx     = x - l.wheelX,
            dy     = y - l.wheelY,
            angle  = Math.atan2(dy, dx),
            delta;

        if (drag.rotary === undefined) {
            let originX = dx - event.deltaX / l.scale,
                originY = dy - event.deltaY / l.scale;

            drag.rotary = Math.hypot(originX, originY) < l.radius * 1.35;
            drag.angle  = Math.atan2(originY, originX);
            drag.x      = x - event.deltaX / l.scale
        }
        if (drag.rotary) {
            delta = (Math.atan2(Math.sin(angle - drag.angle), Math.cos(angle - drag.angle)) * stepsPerTurn) / (2 * Math.PI);
            if (Math.hypot(dx, dy) < l.radius * 0.22) {
                delta = 0
            }
        } else {
            delta = (drag.x - x) / l.pitch
        }
        drag.angle = angle;
        drag.x     = x;
        if (delta) {
            me.fire('turnPaper', {delta})
        }
        if (event.phase === 'end') {
            me.drag = null
        }
    }
}

export default Neo.setupClass(Mechanism);
