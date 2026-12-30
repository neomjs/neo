import NeoBase from '../core/Base.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary Abstract base class for Canvas Renderers.
 *
 * This class serves as the foundation for the specialized canvas visualizations (Header, Home, Services, Ticket)
 * that run within the **Neo.mjs Canvas SharedWorker**.
 *
 * It creates helper singletons that manage their own `OffscreenCanvas` instances, providing a standardized
 * architecture for:
 * - **Lifecycle Management:** Initialization (`initGraph`), destruction (`clearGraph`), and resource cleanup.
 * - **Render Loop Control:** Unified `render` loop with pause/resume capabilities and frame scheduling.
 * - **Context Management:** Robust handling of `OffscreenCanvas` transfer and context acquisition via `waitForCanvas`,
 *   for the context a subclass declares with `contextType` and `contextAttributes`.
 * - **Shared State:** Common state management for mouse interaction, time, and theming.
 *
 * These renderers operate off the main thread to ensure high-performance, 60fps animations without
 * blocking the UI.
 *
 * @class Neo.canvas.Base
 * @extends Neo.core.Base
 */
class Base extends NeoBase {
    /**
     * Active canvas renderer instances tracked for departed-window cleanup.
     * @member {Set} instances
     * @protected
     * @static
     */
    static instances = new Set()

    static config = {
        /**
         * @member {String} className='Neo.canvas.Base'
         * @protected
         */
        className: 'Neo.canvas.Base',
        /**
         * The second `getContext()` argument: `WebGLContextAttributes` for the WebGL types (`alpha`, `antialias`,
         * `powerPreference`, `preserveDrawingBuffer`, …) or `CanvasRenderingContext2DSettings` for `'2d'`.
         * Read once, together with `contextType`, when the canvas arrives; `null` passes no second argument.
         * @member {Object|null} contextAttributes=null
         */
        contextAttributes: null,
        /**
         * The `OffscreenCanvas#getContext()` type this renderer draws with: `'2d'`, `'webgl'`, `'webgl2'` or
         * `'bitmaprenderer'`. Read once when the canvas arrives: an `OffscreenCanvas` stays bound to its first
         * context, so the config is not reactive and a later change cannot re-acquire.
         * @member {String} contextType='2d'
         */
        contextType: '2d',
        /**
         * Remote method access
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'initGraph',
                'pause',
                'resume',
                'setPalette',
                'setTheme',
                'updateMouseState',
                'updateSize'
            ]
        },
        /**
         * The active color theme ('light' or 'dark').
         * @member {String} theme_='light'
         * @reactive
         */
        theme_: 'light',
        /**
         * Global simulation time.
         * @member {Number} time=0
         */
        time: 0
    }

    /**
     * @member {Number|null} animationId=null
     */
    animationId = null
    /**
     * @member {OffscreenCanvas|null} canvas=null
     */
    canvas = null
    /**
     * @member {String|null} canvasId=null
     */
    canvasId = null
    /**
     * @member {Object|null} canvasSize=null
     */
    canvasSize = null
    /**
     * The context `waitForCanvas` acquired for `contextType`, or `null` before the canvas arrives and after a
     * `getContext()` that returned nothing.
     * @member {OffscreenCanvasRenderingContext2D|WebGLRenderingContext|WebGL2RenderingContext|ImageBitmapRenderingContext|null} context=null
     */
    context = null
    /**
     * Cache for reusable gradients to prevent GC.
     * @member {Object} gradients={}
     */
    gradients = {}
    /**
     * Flag to pause the render loop.
     * @member {Boolean} isPaused=false
     */
    isPaused = false
    /**
     * The pointer as the host last reported it: the canvas-relative position, the movement since the previous
     * report (`dx`, `dy`, both 0 on the first report after a leave), the held buttons (`MouseEvent.buttons`),
     * the subset pressed on this canvas (`pressedButtons`), and the
     * four modifier keys. Off-screen with nothing held until the first report, and again after a leave.
     * @member {Object} mouse={x:-1000,y:-1000,dx:0,dy:0,buttons:0,pressedButtons:0,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false}
     */
    mouse = this.constructor.idleMouseState()
    /**
     * Host-supplied resolved theme palette merged over `static colors[this.theme]`, or `null` when using defaults.
     * @member {Object|null} palette=null
     * @protected
     */
    palette = null
    /**
     * @member {Function} renderLoop=this.render.bind(this)
     */
    renderLoop = this.render.bind(this)
    /**
     * Cached merged color palette for the active scheme and host override so `getColors()` allocates nothing
     * during `render()`. Cleared whenever `theme`, `palette`, or the graph resets.
     * @member {Object|null} resolvedColors=null
     * @protected
     */
    resolvedColors = null
    /**
     * Monotonic token cancelling pending `waitForCanvas` polls on `clearGraph` or re-initialization.
     * @member {Number} #waitGeneration=0
     * @private
     */
    #waitGeneration = 0
    /**
     * @member {String|null} windowId=null
     */
    windowId = null

    /**
     * @summary Maps a DOM `MouseEvent.button` index to its `MouseEvent.buttons` bitmask (`0` for out-of-range values).
     * @param {Number} button DOM MouseEvent.button index
     * @returns {Number}
     */
    static buttonBit(button) {
        return button === 1 ? 4 : button === 2 ? 2 : button >= 0 && button < 31 ? 1 << button : 0
    }

    /**
     * @summary The pointer state of a renderer nobody is pointing at: off-canvas, no button held, no movement, no modifier.
     *
     * The position starts off-screen so a first frame never reacts to a cursor at (0, 0). A subclass that tracks
     * more per pointer extends the shape here.
     *
     * @returns {Object}
     */
    static idleMouseState() {
        return {altKey: false, buttons: 0, ctrlKey: false, dx: 0, dy: 0, metaKey: false, pressedButtons: 0, shiftKey: false, x: -1000, y: -1000}
    }

    /**
     * @summary Clears any active renderer bound to a released canvas surface or departed window.
     * @param {String}          canvasId   Canvas DOM id
     * @param {OffscreenCanvas} [canvas]   Released OffscreenCanvas instance
     * @param {String}          [windowId] Departed window id
     */
    static releaseCanvas(canvasId, canvas, windowId) {
        this.instances.forEach(instance => {
            if (canvas ? (instance.canvas === canvas || instance.context?.canvas === canvas) : instance.canvasId === canvasId) {
                instance.clearGraph({canvasId, windowId})
            } else if (!instance.context && instance.canvasId === canvasId && (!windowId || instance.windowId === windowId)) {
                instance.clearGraph({canvasId, windowId})
            }
        })
    }

    /**
     * @summary Clears any active renderer still owned by a departed window.
     * @param {String} windowId Departed window id
     */
    static releaseWindow(windowId) {
        if (!windowId) {
            return
        }

        this.instances.forEach(instance => {
            if (instance.windowId === windowId) {
                instance.clearGraph({windowId})
            }
        })
    }

    /**
     * @summary Registers this renderer instance for departed-window cleanup.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        Base.instances.add(this)
    }

    /**
     * Triggered after the `theme` config is changed.
     * Clears any previous scheme's host palette override and refreshes the resource cache immediately.
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.palette = null
        }

        me.resolvedColors = null;

        if (value && me.canvasSize) {
            me.updateResources?.(me.canvasSize.width, me.canvasSize.height)
        }
    }

    /**
     * Checks if the canvas is ready to render.
     * Returns true only if the context exists and the simulation is not paused.
     * Subclasses should call this at the start of their `render` loop.
     * @returns {Boolean}
     */
    get canRender() {
        let me = this;
        return !!(me.context && !me.isPaused)
    }

    /**
     * @summary Cancels the one pending frame.
     * @protected
     */
    cancelFrame() {
        let me = this;

        if (me.animationId != null) {
            hasRaf ? cancelAnimationFrame(me.animationId) : clearTimeout(me.animationId);
            me.animationId = null
        }
    }

    /**
     * @summary Clears the graph state and stops the render loop unless a newer canvas or window already owns it.
     * @param {Object} [data]          Optional canvas/window guard payload
     * @param {String} [data.canvasId] Target canvas id
     * @param {String} [data.windowId] Target window id
     */
    clearGraph(data) {
        let me = this;

        if (!me.matchesGraph(data)) {
            return
        }

        me.cancelFrame();
        me.#waitGeneration++;
        me.set({
            animationId   : null,
            canvas        : null,
            canvasId      : null,
            canvasSize    : null,
            context       : null,
            gradients     : {},
            isPaused      : false,
            mouse         : me.constructor.idleMouseState(),
            palette       : null,
            resolvedColors: null,
            time          : 0,
            windowId      : null
        })
    }

    /**
     * @summary Removes this renderer instance from departed-window tracking before destruction.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        Base.instances.delete(this);
        super.destroy(...args)
    }

    /**
     * @summary Returns the cached active color palette for the current scheme, merging any host-supplied theme
     * overrides over `static colors[this.theme]` without allocating inside `render()`.
     * @returns {Object|undefined}
     * @protected
     */
    getColors() {
        let me = this,
            base;

        if (!me.resolvedColors) {
            base              = me.constructor.colors?.[me.theme];
            me.resolvedColors = me.palette ? {...base, ...me.palette} : base || null
        }

        return me.resolvedColors || undefined
    }

    /**
     * @summary Initializes the canvas context for `(canvasId, windowId)` and polls until transfer completes.
     * @param {Object} opts            Initialization payload
     * @param {String} opts.canvasId   Canvas DOM id
     * @param {String} [opts.windowId] Owning browser window id
     */
    initGraph({canvasId, windowId}) {
        let me        = this,
            hasChange = me.canvasId !== canvasId || me.windowId !== (windowId ?? null);

        me.#waitGeneration++;
        me.set({
            canvas  : null,
            canvasId,
            windowId: windowId ?? null
        });

        me.waitForCanvas(canvasId, windowId, hasChange)
    }

    /**
     * @summary Whether a `clearGraph(data)` payload targets the graph this renderer currently owns.
     * A missing `canvasId` or `windowId` on either side matches; a present mismatch does not.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     * @returns {Boolean}
     * @protected
     */
    matchesGraph(data) {
        let me = this;

        if (data?.canvasId && me.canvasId && me.canvasId !== data.canvasId) {
            return false
        }

        if (data?.windowId && me.windowId && me.windowId !== data.windowId) {
            return false
        }

        return true
    }

    /**
     * @summary Takes a canvas: acquires the `contextType` context with `contextAttributes`, sizes it and calls the
     * mounted hook. A `null` context (the type is unsupported on this host) is reported once and leaves the renderer
     * idle: no size update, no mounted hook.
     * @param {OffscreenCanvas} canvas
     * @returns {Boolean} Whether the renderer can draw on it
     * @protected
     */
    mountCanvas(canvas) {
        let me                               = this,
            {contextAttributes, contextType} = me;

        me.canvas  = canvas;
        me.context = contextAttributes ? canvas.getContext(contextType, contextAttributes) : canvas.getContext(contextType);

        if (!me.context) {
            console.error(`${me.className}: getContext('${contextType}') returned null for canvas ${me.canvasId}`);
            return false
        }

        // Standardize size update
        me.updateSize({height: canvas.height, width: canvas.width});

        // Optional hook for subclasses
        me.onGraphMounted?.(canvas.width, canvas.height);

        return true
    }

    /**
     * Hook for subclasses to handle mouse clicks.
     * Called by `updateMouseState` when a click event is received.
     * @param {Object} data Forwarded mouse event payload
     */
    onMouseClick(data) {}

    /**
     * Hook for subclasses: a button went down on the canvas. `mouse.buttons` and `mouse.pressedButtons` already
     * hold the new state, so a drag gesture starts here and reads `mouse.dx` / `mouse.dy` on the moves that follow
     * (checking `mouse.pressedButtons` for presses that originated on this canvas).
     * @param {Object} data The forwarded payload (`x`, `y`, `button`, `buttons`, the modifiers)
     */
    onMouseDown(data) {}

    /**
     * Hook for subclasses: a button was released on the canvas. `mouse.pressedButtons` already clears the released
     * button, and also clears on `leave` or on any report whose `buttons` omits it, so a drag ends when
     * `mouse.pressedButtons` drops that button, not only through this hook.
     * @param {Object} data The forwarded payload (`x`, `y`, `button`, `buttons`, the modifiers)
     */
    onMouseUp(data) {}

    /**
     * Hook for subclasses: a wheel event over the canvas. `data.wheel` carries `deltaX`, `deltaY`, `deltaZ` and
     * `deltaMode`; the modifiers ride beside it (`ctrlKey` marks a trackpad pinch on macOS).
     * @param {Object} data The forwarded payload (`x`, `y`, `wheel`, the modifiers)
     */
    onWheel(data) {}

    /**
     * Pauses the simulation.
     * The render loop will exit early while `isPaused` is true.
     */
    pause() {
        this.isPaused = true
    }

    /**
     * Abstract render method.
     * Subclasses must implement this method to draw the frame.
     */
    render() {}

    /**
     * Resumes the simulation.
     * If the simulation was paused, this restarts the render loop.
     */
    resume() {
        let me = this;

        if (me.isPaused) {
            me.isPaused = false;
            me.renderLoop()
        }
    }

    /**
     * @summary Applies a resolved theme palette from the host component and rebuilds cached gradients/resources.
     * @param {Object}      data                Palette update payload
     * @param {Object|null} [data.palette=null] Resolved theme token overrides
     * @param {String}      [data.windowId]     Owning browser window id
     */
    setPalette(data) {
        let me = this;

        me.palette        = data?.palette || null;
        me.resolvedColors = null;

        if (me.canvasSize) {
            me.updateResources?.(me.canvasSize.width, me.canvasSize.height)
        }
    }

    /**
     * Exposed method for Remote Access to trigger the reactive config setter. The object form carries the calling
     * window's `windowId`, which routes the call to that window's canvas group; the 13.1 scalar form still works
     * while only one group is known, and is refused as ambiguous across several.
     * @param {Object|String} data            `{theme, windowId}`, or the theme itself
     * @param {String}        [data.theme]    Theme name
     * @param {String}        [data.windowId] Owning browser window id
     */
    setTheme(data) {
        this.theme = Neo.isObject(data) ? data.theme : data
    }

    /**
     * The one remote entry for pointer input. Every report updates `mouse` first (position, movement, held buttons,
     * canvas-pressed buttons, modifiers), then reaches the matching hook: `click` → `onMouseClick`,
     * `down` → `onMouseDown`, `up` → `onMouseUp`, `wheel` → `onWheel`. A leave resets `mouse` to idle and reaches
     * no hook.
     * @param {Object}  data            Pointer report payload
     * @param {Boolean} [data.altKey]   Alt modifier state
     * @param {Number}  [data.button]   DOM MouseEvent.button index
     * @param {Number}  [data.buttons]  DOM MouseEvent.buttons bitmask
     * @param {Boolean} [data.click]    True on click events
     * @param {Boolean} [data.ctrlKey]  Ctrl modifier state
     * @param {Boolean} [data.down]     True on pointer/mouse down
     * @param {Boolean} [data.leave]    True when pointer leaves the canvas
     * @param {Boolean} [data.metaKey]  Meta modifier state
     * @param {Boolean} [data.shiftKey] Shift modifier state
     * @param {Boolean} [data.up]       True on pointer/mouse up
     * @param {Object}  [data.wheel]    `{deltaX, deltaY, deltaZ, deltaMode}`
     * @param {Number}  [data.x]        Canvas-relative x coordinate
     * @param {Number}  [data.y]        Canvas-relative y coordinate
     */
    updateMouseState(data) {
        let me          = this,
            {mouse}     = me,
            prevButtons = mouse.buttons,
            bit;

        if (data.leave) {
            me.mouse = me.constructor.idleMouseState();
            return
        }

        // Each axis updates on its own, as it always has; the first report after a leave (or ever) has no
        // previous position to move from, and an axis a report leaves out keeps its position and moves by nothing.
        if (data.x !== undefined) {
            mouse.dx = mouse.x === -1000 ? 0 : data.x - mouse.x;
            mouse.x  = data.x
        } else {
            mouse.dx = 0
        }

        if (data.y !== undefined) {
            mouse.dy = mouse.y === -1000 ? 0 : data.y - mouse.y;
            mouse.y  = data.y
        } else {
            mouse.dy = 0
        }

        for (let key of ['buttons', 'altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
            if (data[key] !== undefined) {
                mouse[key] = data[key]
            }
        }

        if (data.down) {
            bit                   = typeof data.button === 'number'
                ? me.constructor.buttonBit(data.button)
                : ((mouse.buttons & ~prevButtons) || mouse.buttons);
            mouse.pressedButtons |= bit
        }

        if (data.up) {
            if (typeof data.button === 'number') {
                mouse.pressedButtons &= ~me.constructor.buttonBit(data.button)
            } else if (data.buttons === undefined) {
                mouse.pressedButtons = 0
            }
        }

        if (data.buttons !== undefined) {
            mouse.pressedButtons &= mouse.buttons
        }

        data.down  && me.onMouseDown(data);
        data.up    && me.onMouseUp(data);
        data.wheel && me.onWheel(data);
        data.click && me.onMouseClick(data)
    }

    /**
     * Updates the canvas size and resizes the internal context.
     * Triggers `updateResources` hook to allow subclasses to regenerate buffers/gradients.
     * @param {Object} size                    Measured canvas size
     * @param {Number} [size.devicePixelRatio] Kept on `canvasSize` for renderers that draw at device resolution; this base sizes the buffer in CSS pixels
     * @param {Number} size.height             Canvas height in CSS pixels
     * @param {Number} size.width              Canvas width in CSS pixels
     */
    updateSize(size) {
        let me = this;

        me.canvasSize = size;

        if (me.context) {
            me.context.canvas.width  = size.width;
            me.context.canvas.height = size.height;
            // Calls the hook to re-generate resources if implemented
            me.updateResources?.(size.width, size.height)
        }
    }

    /**
     * @summary Polls for the OffscreenCanvas until it is available in the Worker's `canvasWindowMap`, mounts it
     * ({@link #mountCanvas}) and starts the render loop.
     * Destruction cancels pending polls and prevents subsequent context acquisition.
     * @param {String}  canvasId                     Canvas DOM id
     * @param {String}  windowId                     Owning browser window id
     * @param {Boolean} hasChange                    True when canvasId or windowId changed
     * @param {Number}  [generation=#waitGeneration] Monotonic poll cancellation token
     * @protected
     */
    waitForCanvas(canvasId, windowId, hasChange, generation=this.#waitGeneration) {
        let me = this,
            canvas;

        if (me.isDestroyed || generation !== me.#waitGeneration) {
            return
        }

        if (windowId && Neo.currentWorker?.isWindowDeparted?.(windowId)) {
            me.clearGraph({canvasId, windowId});
            return
        }

        canvas = Neo.currentWorker.canvasWindowMap[canvasId]?.[windowId];

        if (canvas) {
            if (me.mountCanvas(canvas) && hasChange && !me.animationId) {
                me.renderLoop()
            }
        } else {
            me.timeout(50).then(() => me.waitForCanvas(canvasId, windowId, hasChange, generation))
        }
    }
}

export default Neo.setupClass(Base);
