import Base              from '../../../../src/canvas/Base.mjs';
import {paintInstrument} from './instrument.mjs';

/**
 * @class Neo.examples.worker.paperMusicBox.Renderer
 * @extends Neo.canvas.Base
 * @summary Draws the box on its transferred surface. Only a moving crank or a ringing tine needs another frame.
 */
class Renderer extends Base {
    static config = {
        /** @member {String} className='Neo.examples.worker.paperMusicBox.Renderer' */
        className: 'Neo.examples.worker.paperMusicBox.Renderer',
        /** @member {Object} remote Canvas lifecycle, appearance and transport updates. */
        remote: {
            app: ['clearGraph', 'initGraph', 'pause', 'resume', 'setFrame', 'setPalette', 'setTheme', 'updateSize']
        },
        /** @member {Boolean} singleton=true */
        singleton: true
    };

    struck = [];

    /** @param {Object} frame Paper, continuously unwrapped position, latest strike and its sequence number. */
    setFrame({canvasId, windowId, frame}) {
        let me  = this,
            now = performance.now();
        if (canvasId !== me.canvasId || windowId !== me.windowId) return false;
        if (me.frame && frame.serial !== me.frame.serial && frame.mask) {
            for (let i = 0; i < 8; i++) if (frame.mask & (1 << i)) me.struck[i] = now;
        }
        me.frame = frame;
        me.render();
        return me.canRender && !!me.canvasSize;
    }

    /** @summary Draws a single frame and follows the last transient vibration to rest. */
    render() {
        let me   = this,
            now  = performance.now(),
            size = me.canvasSize;
        if (!me.canRender || !size?.width || !me.frame) return;
        me.context.setTransform(me.ratio, 0, 0, me.ratio, 0, 0);
        paintInstrument(me.context, {...size, ...me.frame, struck: me.struck, now, palette: me.getColors()});
        if (!me.animationId && me.struck.some(t => now - t < 360)) {
            me.animationId = setTimeout(() => {
                me.animationId = null;
                me.render();
            }, 22);
        }
    }

    /** @summary The base resumes via this hook; the instrument has no idle loop. */
    renderLoop() {
        this.render();
    }

    /** @summary A theme switch repaints the bench even if playback is stopped. */
    updateResources() {
        this.render();
    }

    /** @param {Object} size CSS size and device pixel ratio supplied by the owning window. */
    updateSize(size) {
        let me = this;
        me.canvasSize = size;
        me.ratio = Math.min(size.devicePixelRatio || 1, 2);
        if (me.context) {
            me.context.canvas.width = Math.max(1, Math.round(size.width * me.ratio));
            me.context.canvas.height = Math.max(1, Math.round(size.height * me.ratio));
            me.render();
        }
    }

    /** @param {Object} data Canvas and window being released. */
    clearGraph(data) {
        let me = this;
        if (
            (data?.canvasId && me.canvasId && data.canvasId !== me.canvasId) ||
            (data?.windowId && me.windowId && data.windowId !== me.windowId)
        )
            return;
        clearTimeout(me.animationId);
        super.clearGraph(data);
        me.frame = null;
        me.struck = [];
        me.ratio = 1;
    }
}
export default Neo.setupClass(Renderer);
