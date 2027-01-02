import Component                              from './Base.mjs';
import {reapplyOnThemeMap, resolveThemeValue} from '../util/Theme.mjs';

/**
 * @summary A component that renders a `<canvas>` and, by default, transfers it to the Canvas Worker as an `OffscreenCanvas`.
 *
 * With `offscreen: true`, the mounted canvas moves to the Canvas Worker once its window's DOM holds the node. The
 * transfer retries briefly while that node is missing, and an unmount, a window move or a destroy unregisters it
 * again. A subclass that draws names its renderer in {@link #loadRenderer}, which runs for every window the canvas
 * arrives in, and sets `drawn`, which the root reflects as `data-drawn`. `monitorSize` fires a `resize` event for the
 * node {@link #getMonitorTargetId} names.
 *
 * @class Neo.component.Canvas
 * @extends Neo.component.Base
 */
class Canvas extends Component {
    /**
     * Worker-lifetime counter ensuring transfer tokens stay unique even if a destroyed Canvas ID is recreated.
     * @member {Number} #nextTransferId=0
     * @private
     * @static
     */
    static #nextTransferId = 0

    static config = {
        /**
         * @member {String} className='Neo.component.Canvas'
         * @protected
         */
        className: 'Neo.component.Canvas',
        /**
         * @member {String} ntype='canvas'
         * @protected
         */
        ntype: 'canvas',
        /**
         * `true` while this canvas's pixels show its current content. Only the subclass that draws knows that
         * moment, so only a subclass sets it. The root reflects it as `data-drawn`, because a cover capture or a
         * test can otherwise not tell drawn pixels from an empty canvas: a stable layout and a finished animation
         * prove neither.
         * @member {Boolean} drawn_=false
         * @reactive
         */
        drawn_: false,
        /**
         * true applies a main.addon.ResizeObserver and fires a custom resize event
         * which other instances can subscribe to.
         * @member {Boolean} monitorSize_=true
         * @reactive
         */
        monitorSize_: true,
        /**
         * True hands the canvas to the Canvas Worker each time it mounts, false leaves it in the main thread
         * @member {Boolean} offscreen=true
         */
        offscreen: true,
        /**
         * Only applicable if offscreen === true.
         * true once the ownership of the canvas node got transferred to worker.Canvas.
         * @member {Boolean} offscreenRegistered_=false
         * @reactive
         */
        offscreenRegistered_: false,
        /**
         * @summary How long to wait for the worker to acknowledge an OffscreenCanvas transfer.
         * @member {Number} offscreenRegistrationTimeout=30000
         * @protected
         */
        offscreenRegistrationTimeout: 30000,
        /**
         * Maps a Neo theme onto the light/dark hint a renderer needs.
         *
         * A map rather than a substring test on the theme name, because the name does not carry the
         * answer: `neo-theme-cyberpunk` is dark — `--neo-global-background-color: #0d1117`, and its own
         * `--neo-color-scheme` says `dark` — and is named neither. Every theme declares that token,
         * but the main-thread reader for it is protected and absent from the app remote manifest, so
         * a component in the App Worker cannot ask, and a renderer registration needs the answer
         * synchronously. A config rather than a constant, so a consumer can extend it for a theme
         * Neo does not ship.
         * @member {Object} themeMap
         */
        themeMap: {
            'neo-theme-cyberpunk'     : 'dark',
            'neo-theme-dark'          : 'dark',
            'neo-theme-light'         : 'light',
            'neo-theme-material-dark' : 'dark',
            'neo-theme-material-light': 'light',
            'neo-theme-neo-dark'      : 'dark',
            'neo-theme-neo-light'     : 'light'
        },
        /**
         * @member {Object} _vdom={tag: 'canvas'}
         */
        _vdom:
        {tag: 'canvas'}
    }

    /**
     * Transfer token of the currently confirmed offscreen surface, used to fence delayed `unregisterCanvas` calls.
     * @member {String|null} #activeTransferId=null
     * @private
     */
    #activeTransferId = null
    /**
     * Monotonic token invalidating in-flight offscreen transfer attempts across unmount, window move, or destroy.
     * @member {Number} #mountGeneration=0
     * @private
     */
    #mountGeneration = 0
    /**
     * The renderer load of the window this canvas was last in: `{promise, windowId}`.
     * @member {Object|null} #rendererLoad=null
     * @private
     */
    #rendererLoad = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        reapplyOnThemeMap(this)
    }

    /**
     * @returns {String|null}
     */
    get activeTransferId() {
        return this.#activeTransferId
    }

    /**
     * @summary Lets a worker-backed subclass refuse transfer while retaining the ordinary component mount lifecycle.
     * @returns {Boolean}
     * @protected
     */
    get canTransferOffscreenCanvas() {
        return true
    }

    /**
     * @summary Device pixels per CSS pixel on the monitor this canvas' own window is on.
     * @returns {Number}
     */
    get devicePixelRatio() {
        return (Neo.windowConfigs?.[this.windowId] || Neo.config).devicePixelRatio || 1
    }

    /**
     * Triggered after the drawn config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDrawn(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.vdom['data-drawn'] = value ? 'true' : null;
            me.update()
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me          = this,
            generation  = ++me.#mountGeneration,
            id          = me.getCanvasId(),
            {offscreen} = me;

        me.#cancelPendingRegistration(id);

        if (value) {
            await me.timeout(30); // next rAF tick

            if (me.isDestroyed || !me.mounted || generation !== me.#mountGeneration) {
                return
            }

            if (me.monitorSize) {
                me.addDomListeners([{
                    delegate: `#${me.getMonitorTargetId()}`,
                    resize  : me.onDomResize,
                    scope   : me
                }])
            }

            if (offscreen) {
                await me.#transferOffscreenCanvas(id, generation)
            }
        } else {
            // an unmounted canvas shows nothing
            me.drawn = false;

            if (offscreen) {
                let transferId = me.#activeTransferId;
                me.#activeTransferId = null;

                if (me.offscreenRegistered) {
                    Neo.worker.Canvas.unregisterCanvas({
                        nodeId  : id,
                        ...(transferId ? {transferId} : {}),
                        windowId: me.windowId
                    })
                }

                me.offscreenRegistered = false
            }
        }
    }

    /**
     * @summary Releases any prior window's offscreen registration when `windowId` moves to a new window, and schedules
     * re-registration when a cross-window container move left the descendant mounted. The pixel ratio to follow is the
     * new window's from now on.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me         = this,
            generation = ++me.#mountGeneration,
            id         = me.getCanvasId();

        me.#cancelPendingRegistration(id);

        Neo.apps?.[oldValue]?.un('pixelratiochange', me.onPixelRatioChange, me);
        Neo.apps?.[value]   ?.on('pixelratiochange', me.onPixelRatioChange, me);

        if (oldValue) {
            let transferId = me.#activeTransferId;
            me.#activeTransferId = null;

            if (me.offscreen && me.offscreenRegistered) {
                Neo.worker.Canvas.unregisterCanvas({
                    nodeId  : id,
                    ...(transferId ? {transferId} : {}),
                    windowId: oldValue
                })
            }

            me.drawn               = false;
            me.offscreenRegistered = false
        }

        if (value && oldValue && value !== oldValue && me.mounted && me.offscreen) {
            me.timeout(30).then(() => {
                if (!me.isDestroyed && me.mounted && generation === me.#mountGeneration && me.windowId === value) {
                    return me.#transferOffscreenCanvas(id, generation)
                }
            })
        }
    }

    /**
     * @summary Sends the resolved color scheme to whatever renders this canvas. Subclasses with a renderer
     * implement it; {@link #construct} has it called again once the theme map arrives.
     * @protected
     */
    applyColorScheme() {}

    /**
     * @summary Settles any parked transfer callback as cancelled so a superseded mount attempt cannot hang.
     * @param {String} [id=this.getCanvasId()]
     * @private
     */
    #cancelPendingRegistration(id=this.getCanvasId()) {
        let me       = this,
            callback = me.registerCanvasCallbacks?.[id];

        if (callback) {
            delete me.registerCanvasCallbacks[id];
            callback(false)
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me         = this,
            id         = me.getCanvasId(),
            transferId = me.#activeTransferId;

        me.#activeTransferId = null;
        me.#mountGeneration++;
        me.#cancelPendingRegistration(id);

        Neo.apps?.[me.windowId]?.un('pixelratiochange', me.onPixelRatioChange, me);

        if (me.offscreenRegistered) {
            Neo.worker.Canvas.unregisterCanvas({
                nodeId  : id,
                ...(transferId ? {transferId} : {}),
                windowId: me.windowId
            })
        }

        super.destroy(...args)
    }

    /**
     * @summary Loads the renderer once per window: another window can have another canvas worker, and a page that
     * reloaded starts its canvas worker again, without the renderers of the one before.
     * @returns {Promise<void>} Settles with the load of the window this canvas is in by then
     * @protected
     */
    async ensureRenderer() {
        let me         = this,
            {windowId} = me;

        if (me.#rendererLoad?.windowId !== windowId) {
            me.#rendererLoad = {promise: me.loadRenderer(windowId), windowId}
        }

        await me.#rendererLoad.promise;

        if (!me.isDestroyed && me.windowId !== windowId) {
            await me.ensureRenderer()
        }
    }

    /**
     * Override this method when using wrappers (e.g. D3)
     * @returns {String}
     */
    getCanvasId() {
        return this.id
    }

    /**
     * The DOM node ID that should trigger the canvas resize updates.
     * By default, this is the component's top-level wrapper ID.
     * Subclasses can override this to observe a different node (e.g. a parent container).
     * @returns {String}
     */
    getMonitorTargetId() {
        return this.vdom.id
    }

    /**
     * @summary Loads the renderer ahead of the first mount.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();
        await this.ensureRenderer()
    }

    /**
     * @summary Loads what draws this canvas into the canvas worker of a window. Subclasses with a renderer implement it;
     * the canvas moves to that worker once the load has settled, if {@link #canTransferOffscreenCanvas} allows it.
     * @param {String} windowId
     * @returns {Promise<void>}
     * @protected
     */
    async loadRenderer(windowId) {}

    /**
     * @summary Reports a failed offscreen transfer for the current mount.
     * @param {String} reason Transfer failure or missing acknowledgement.
     * @protected
     */
    onCanvasTransferFailed(reason) {
        let me      = this,
            message = `Unable to register offscreen canvas ${me.getCanvasId()}: ${reason}`;

        try {
            me.fire('canvasLoadFailed', {message, reason, windowId: me.windowId});
            console.error(message)
        } catch (error) {
            console.error(message, error)
        }
    }

    /**
     * @param {Object} data
     */
    onDomResize(data) {
        this.fire('resize', data)
    }

    /**
     * @summary This canvas' window has another {@link #devicePixelRatio} now. A subclass whose renderer draws at device
     * resolution gives it its size again.
     * @protected
     */
    onPixelRatioChange() {}

    /**
     * @summary Maps the theme this canvas actually renders under onto a light/dark hint.
     *
     * Resolution goes through {@link Neo.component.Base#getTheme}, never the `theme` config. A child
     * inside a themed scope carries no theme class of its own by design, so that config is `null` for
     * precisely the components which inherit a theme — and `container.Base#afterSetTheme` only stamps
     * live items on a CHANGE, leaving construction to `createItem`. Reading the config therefore
     * answers `null` on first render and the right value only after a theme toggle, which paints a
     * light canvas in a dark app until someone touches the theme switcher. `getTheme()` answers the
     * component's own theme first, so a canvas declaring one is not overruled by the scope it sits in.
     *
     * Pure and synchronous, so a renderer registration can carry the answer rather than correct it
     * afterwards. A theme {@link #themeMap} does not name answers with the scheme it declares
     * (`--neo-color-scheme`, read by the theme build), and `'light'` until the theme map arrives.
     * @returns {'dark'|'light'}
     * @protected
     */
    resolveColorScheme() {
        return resolveThemeValue(this.getTheme(), this.themeMap, {dark: 'dark', light: 'light'}) ?? 'light'
    }

    /**
     * @summary Transfers the mounted `<canvas>` element in `this.windowId` to the Canvas Worker, retrying briefly if
     * the destination window's DOM delta has not landed yet.
     * @param {String} id
     * @param {Number} generation
     * @returns {Promise<void>}
     * @private
     */
    async #transferOffscreenCanvas(id, generation) {
        let me         = this,
            {windowId} = me,
            isCurrent  = () => !me.isDestroyed && me.mounted && generation === me.#mountGeneration && me.windowId === windowId;

        await me.ensureRenderer();

        if (!me.canTransferOffscreenCanvas) return;

        me.registerCanvasCallbacks ??= {};

        for (let attempt = 0; attempt < 60; attempt++) {
            if (!isCurrent()) {
                return
            }

            let transferId = `${me.id}:${++Canvas.#nextTransferId}`,
                callback, outcome, promise, registered, timer;

            promise = new Promise(resolve => {
                callback = confirmed => {
                    if (me.registerCanvasCallbacks?.[id] === callback) {
                        delete me.registerCanvasCallbacks[id]
                    }

                    resolve(confirmed !== false)
                };
                callback.transferId            = transferId;
                me.registerCanvasCallbacks[id] = callback
            });

            try {
                outcome = await Neo.main.DomAccess.transferCanvasToWorker({
                    componentId: me.id,
                    nodeId     : id,
                    transferId,
                    windowId
                })
            } catch {
                callback(false);
                return
            }

            if (outcome?.transferred === false) {
                callback(false);

                if (!isCurrent()) return;

                if (outcome.reason === 'missing-node') {
                    await me.timeout(30);
                    continue
                }

                // A retained DOM canvas can already belong to a renderer when its component remounts.
                if (outcome.reason !== 'invalid-canvas-state') {
                    me.onCanvasTransferFailed(outcome.reason)
                }

                return
            }

            // A successful post can still fail deserialization at the receiver, whose messageerror has no transfer ID.
            timer      = setTimeout(() => callback(false), me.offscreenRegistrationTimeout);
            registered = await promise;

            clearTimeout(timer);

            if (!isCurrent()) return;

            if (registered) {
                me.#activeTransferId   = transferId;
                me.offscreenRegistered = true
            } else {
                me.onCanvasTransferFailed('registration-timeout')
            }

            return
        }
    }
}

/**
 * Fires when the canvas could not move to its worker. Not every failure is reported: a node which never shows up gives
 * no event.
 * @event canvasLoadFailed
 * @param {Object} data
 * @param {String} data.message
 * @param {String} data.reason   `'worker-unavailable'`, `'transfer-failed'` or `'registration-timeout'`
 * @param {String} data.windowId
 */

/**
 * Fires once after mount and each time the observed node changes its size. Needs `monitorSize`.
 * @event resize
 * @param {Object}               data
 * @param {Object}               data.borderBoxSize             `blockSize` and `inlineSize`
 * @param {Neo.component.Canvas} data.component
 * @param {String[]}             data.componentIds
 * @param {Object}               data.contentBoxSize
 * @param {Object}               data.contentRect               The size without padding and border
 * @param {String}               data.currentTarget
 * @param {Object}               data.devicePixelContentBoxSize Its values are undefined in Safari
 * @param {String}               data.id                        The observed DOM node
 * @param {Object[]}             data.path
 * @param {Object}               data.rect                      The outer box
 */

export default Neo.setupClass(Canvas);
