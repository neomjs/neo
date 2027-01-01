import GraphScene  from './GraphScene.mjs';
import GraphWindow from './GraphWindow.mjs';

/**
 * @summary A {@link Neo.canvas.GraphScene} that lies on the desktop, behind the canvases of several browser windows.
 *
 * It draws one picture on a canvas of its own, and a {@link Neo.canvas.GraphWindow} per window copies the part behind
 * it, all in the task of the frame. So no two windows can show different moments, the scene is uploaded once, and no
 * window is special: whichever closes, the first one too, the others keep drawing. The windows have to share this
 * Canvas Worker, as an opener and its popups do with `useSharedWorkers`.
 *
 * {@link #setWindows} says where they lie. A call that names a window's canvas is about that window where only one can
 * be meant: its pointer, its size, its pause, its end. Every other call reaches the scene. So a
 * {@link Neo.component.GraphScene} in each window works as it does alone, and a drag in any of them turns the one camera.
 *
 * As long as nothing changes, nothing is drawn or copied. A window that moves owes one copy, and only a new size of
 * the picture or a new pixel ratio owes a frame.
 *
 * @class Neo.canvas.MultiWindowGraphScene
 * @extends Neo.canvas.GraphScene
 */
class MultiWindowGraphScene extends GraphScene {
    static config = {
        /**
         * @member {String} className='Neo.canvas.MultiWindowGraphScene'
         * @protected
         */
        className: 'Neo.canvas.MultiWindowGraphScene',
        /**
         * A window that moves copies from the last frame, so the picture outlives the task that drew it.
         * @member {Object} contextAttributes={...GraphScene's, preserveDrawingBuffer: true}
         */
        contextAttributes: {...GraphScene.config.contextAttributes, preserveDrawingBuffer: true},
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'setWindows'
            ]
        },
        /**
         * The windows and the picture behind them, in CSS pixels of the desktop: `{pixelRatio, windows, world}`, as
         * {@link #setWindows} describes it. `null` before the first call.
         * @member {Object|null} windows_=null
         * @reactive
         */
        windows_: null
    }

    /**
     * The windows' canvases by `canvasId`.
     * @member {Map<String, Neo.canvas.GraphWindow>} graphWindows=new Map()
     */
    graphWindows = new Map()
    /**
     * Uploads since the picture exists: the witness that a window coming, moving or leaving causes none.
     * @member {Number} uploads=0
     */
    uploads = 0

    /**
     * Triggered after the windows config got changed: lets go of the windows that left, sizes the picture, and gives
     * each window its part.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetWindows(value, oldValue) {
        let me = this, {graphWindows} = me, {pixelRatio, windows = [], world} = value ?? {};

        graphWindows.forEach((graphWindow, canvasId) => {
            if (!windows.some(item => item.canvasId === canvasId && item.windowId === graphWindow.windowId)) {
                graphWindows.delete(canvasId);
                graphWindow.destroy()
            }
        });

        if (!value) {
            return
        }

        me.canvas || me.mountCanvas(new OffscreenCanvas(1, 1));

        if (pixelRatio !== oldValue?.pixelRatio || world.height !== oldValue.world.height || world.width !== oldValue.world.width) {
            let {gl, program} = me,
                limit         = gl ? Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...program?.viewport ?? []) : Infinity;

            me.updateSize({
                // a desktop larger than the GPU can hold at this ratio is drawn at the largest it can
                devicePixelRatio: Math.min(pixelRatio, limit / world.height, limit / world.width),
                height          : world.height,
                width           : world.width
            })
        }

        windows.forEach(({canvasId, height, width, windowId, x, y}) => {
            let graphWindow = graphWindows.get(canvasId),
                part        = {height, width, x: x - world.x, y: y - world.y};

            if (graphWindow) {
                graphWindow.part = part
            } else {
                graphWindow = me.createWindow({part});
                graphWindows.set(canvasId, graphWindow);
                graphWindow.initGraph({canvasId, windowId})
            }
        })
    }

    /**
     * Triggered before the windows config gets changed: keeps what describes the windows and the picture, and refuses
     * what can't be drawn.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @returns {Object|null}
     * @throws {Error} when `initGraph` bound this scene to a canvas, a number isn't finite, the picture has no area, or
     * a canvas is named twice
     * @protected
     */
    beforeSetWindows(value, oldValue) {
        if (!value) {
            return null
        }

        let {canvasId, className, context, windowId} = this,
            {pixelRatio, world}                      = value,
            windows                                  = value.windows.map(({canvasId, height, width, windowId, x, y}) => ({canvasId, height, width, windowId, x, y})),
            {height, width, x, y}                    = world;

        if (!oldValue && (context || windowId)) {
            throw new Error(`${className}: initGraph() bound this scene to the canvas ${canvasId}; one that fills several windows starts with setWindows()`)
        }

        if (![pixelRatio, height, width, x, y, ...windows.flatMap(item => [item.height, item.width, item.x, item.y])].every(Number.isFinite)) {
            throw new Error(`${className}: setWindows() needs a pixelRatio, and height, width, x and y of the world and of every window, as finite numbers`)
        }

        if (!(pixelRatio > 0 && height > 0 && width > 0)) {
            throw new Error(`${className}: a picture of ${width} x ${height} at the ratio ${pixelRatio} has no area`)
        }

        if (new Set(windows.map(item => item.canvasId)).size < windows.length) {
            throw new Error(`${className}: setWindows() names a canvas twice`)
        }

        return {pixelRatio, windows, world: {height, width, x, y}}
    }

    /**
     * @summary Ends the scene and lets go of all windows, or takes out the one window whose canvas the call names.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data) {
        let me = this, graphWindow = me.graphWindows.get(data?.canvasId);

        if (graphWindow) {
            graphWindow.clearGraph(data)
        } else if (me.matchesGraph(data)) {
            super.clearGraph(data);
            me.set({uploads: 0, windows: null})
        }
    }

    /**
     * @summary Creates the copy for one window. Subclasses may override it to draw over the copy.
     * @param {Object} config
     * @returns {Neo.canvas.GraphWindow}
     * @protected
     */
    createWindow(config) {
        return Neo.create(GraphWindow, {scene: this, ...config})
    }

    /**
     * @summary Lets go of all windows first.
     * @param {...*} args
     */
    destroy(...args) {
        this.windows = null;
        super.destroy(...args)
    }

    /**
     * @summary The scene's stats, with the `uploads` and, per window, the `copies` made since its canvas arrived.
     * @returns {Object}
     */
    getStats() {
        let me = this;

        return {
            ...super.getStats(),
            uploads: me.uploads,
            windows: me.windows && Array.from(me.graphWindows, ([canvasId, {copies, windowId}]) => ({canvasId, copies, windowId}))
        }
    }

    /**
     * @summary A scene behind several windows belongs to none of them: only its own name ends it, or a call without any.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     * @returns {Boolean}
     * @protected
     */
    matchesGraph(data) {
        let me = this;

        if (!me.windows) {
            return super.matchesGraph(data)
        }

        return data?.canvasId ? data.canvasId === me.canvasId : !data?.windowId
    }

    /**
     * @summary Pauses the window whose canvas the call names, which then keeps its last copy, else the scene.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     */
    pause(data) {
        let graphWindow = this.graphWindows.get(data?.canvasId);

        graphWindow ? graphWindow.pause() : super.pause()
    }

    /**
     * @summary The node under a position of the picture, or of the window whose canvas the call names.
     * @param {Object} data
     * @returns {Number} The node's index, or `-1`
     */
    pick(data) {
        return super.pick(this.toPicture(data))
    }

    /**
     * @summary Takes one window out. The picture and the other windows stay as they are.
     * @param {String} canvasId
     */
    removeWindow(canvasId) {
        let me = this, {windows} = me;

        me.windows = {...windows, windows: windows.windows.filter(item => item.canvasId !== canvasId)}
    }

    /**
     * @summary One frame, and in the same task its copy into every window.
     */
    render() {
        let me = this, {frames} = me;

        super.render();

        me.frames > frames && me.graphWindows.forEach(graphWindow => graphWindow.render())
    }

    /**
     * @summary Resumes the window whose canvas the call names, else the scene.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     */
    resume(data) {
        let graphWindow = this.graphWindows.get(data?.canvasId);

        graphWindow ? graphWindow.resume() : super.resume()
    }

    /**
     * @summary Remote entry: where the windows lie on the desktop, and which part of it the picture covers, all in CSS
     * pixels of the desktop. Call it again whenever a window comes, moves or leaves. A window whose canvas has not
     * arrived yet joins once it does, and one that closes leaves by itself.
     * @param {Object}   data
     * @param {String}   [data.canvasId]  The scene's own name, for the calls that are about all windows
     * @param {Number}   data.pixelRatio  Device pixels per CSS pixel, for the picture and every window
     * @param {Object[]} data.windows     `{canvasId, height, width, windowId, x, y}` each: the canvas, not its window's frame
     * @param {String}   [data.windowId]  Routing only
     * @param {Object}   data.world       `{height, width, x, y}`: the part of the desktop that gets drawn
     */
    setWindows({canvasId, pixelRatio, windows, world}) {
        let me = this;

        me.canvasId ??= canvasId ?? null;
        me.windows    = {pixelRatio, windows, world}
    }

    /**
     * @summary A pointer report read where the window that sent it lies in the picture. A report that names no window
     * comes back as it is.
     * @param {Object} data
     * @returns {Object}
     * @protected
     */
    toPicture(data) {
        let part = this.graphWindows.get(data.canvasId)?.part;

        return part ? {
            ...data,
            ...data.x !== undefined && {x: data.x + part.x},
            ...data.y !== undefined && {y: data.y + part.y}
        } : data
    }

    /**
     * @summary Pointer input from any window turns, pans and zooms the one camera.
     * @param {Object} data
     */
    updateMouseState(data) {
        super.updateMouseState(this.toPicture(data))
    }

    /**
     * @summary Sizes the picture, or, when a window's host reports its canvas, that window.
     * @param {Object} size
     * @param {String} [size.canvasId]
     * @param {Number} [size.devicePixelRatio]
     * @param {Number} size.height CSS pixels
     * @param {Number} size.width CSS pixels
     */
    updateSize(size) {
        let me = this, {canvasId, height, width} = size, {windows} = me;

        if (me.graphWindows.has(canvasId)) {
            me.windows = {...windows, windows: windows.windows.map(item => item.canvasId === canvasId ? {...item, height, width} : item)}
        } else {
            super.updateSize(size)
        }
    }

    /**
     * @summary Counts the uploads that reached the GPU.
     * @protected
     */
    upload() {
        super.upload();

        this.surfaces && this.uploads++
    }

    /**
     * @summary Answers once the scene has drawn its current state, and, when the call names a window's canvas, that
     * window shows it.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @returns {Promise<Boolean>}
     */
    async whenDrawn(data) {
        let drawn = await Promise.all([super.whenDrawn(), this.graphWindows.get(data?.canvasId)?.whenDrawn() ?? true]);

        return drawn.every(Boolean)
    }
}

export default Neo.setupClass(MultiWindowGraphScene);
