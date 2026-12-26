import Base       from '../../../../src/canvas/Base.mjs';
import SpaceChart from './SpaceChart.mjs';
import Spacetime  from './Spacetime.mjs';

/**
 * @summary One transferred canvas, its camera and its rendering resources. A desk surface
 * borrows the shared simulation. The single-window renderer owns its own clock and engine.
 * Both renderers draw one scene description, built here from `static colors` and `static geometry`.
 * @class Neo.examples.worker.gravityDesk.canvas.SpaceSurface
 * @extends Neo.canvas.Base
 */
class SpaceSurface extends Base {
    /**
     * The palette per theme. The WebGL sky is the reference, and the 2D fallback draws the same roles.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark : {
            aim        : '#ffffff',
            cyan       : '#59cfff',
            focus      : '#ffffff',
            gold       : '#ff8229',
            horizon    : '#010103',
            lens       : '#fff7e7',
            planetLit  : '#78d9ff',
            planetShade: '#071024',
            planetTrail: '#2bdbff',
            sky        : '#04060c',
            starCore   : '#ffdba8',
            starEdge   : '#e97128',
            starTrail  : '#ff993d',
            stars      : '#e8f0ff'
        },
        light: {
            aim        : '#1a4082',
            cyan       : '#1a4082',
            focus      : '#121c47',
            gold       : '#a6470a',
            horizon    : '#181f3d',
            lens       : '#1a4082',
            planetLit  : '#78d9ff',
            planetShade: '#071024',
            planetTrail: '#1f428c',
            sky        : '#f9f4e5',
            starCore   : '#ffdba8',
            starEdge   : '#e97128',
            starTrail  : '#ab420a',
            stars      : '#1a4082'
        }
    }
    /**
     * The geometry both renderers share: body radius as a base plus `mass ** radiusExponent`, the
     * selection marker, the tilted grid, and the world units across the shorter canvas side.
     * @member {Object} geometry
     * @static
     */
    static geometry = {
        gridSpacing   : 81,
        gridSquash    : 1.58,
        gridTilt      : .349,
        markerBase    : 12,
        planetBase    : 11,
        radiusExponent: .33,
        starBase      : 8,
        worldSpan     : 1000
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.SpaceSurface'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.SpaceSurface',
        /**
         * Desktop center and world units per pixel.
         * @member {Object|null} camera_=null
         * @reactive
         */
        camera_: null,
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {alpha: false, antialias: true, depth: false},
        /** @member {String} contextType='webgl2' */
        contextType: 'webgl2',
        /**
         * @member {Boolean} grid_=true
         * @reactive
         */
        grid_: true,
        /**
         * Strength of the lensing ring around a black hole. `0` hides it.
         * @member {Number} lens_=1
         * @reactive
         */
        lens_: 1,
        /**
         * The body the inspector selected, outlined on the surface.
         * @member {Number|String|null} selectedId_=null
         * @reactive
         */
        selectedId_: null
    }

    /** @member {Neo.examples.worker.gravityDesk.canvas.SpaceChart|null} chart=null The 2D fallback renderer. */
    chart = null
    /** @member {Object|null} desk=null Owner of a shared simulation. */
    desk = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.PhysicsEngine|null} engine=null */
    engine = null
    /** @member {OffscreenCanvas|null} listenedCanvas=null The canvas whose WebGL context loss this surface listens to. */
    listenedCanvas = null
    /** @member {Function} onContextLostListener The `webglcontextlost` listener, one reference so it can be removed. */
    onContextLostListener = this.onContextLost.bind(this)
    /** @member {Function} onContextRestoredListener The `webglcontextrestored` listener, one reference so it can be removed. */
    onContextRestoredListener = this.onContextRestored.bind(this)
    /** @member {Neo.examples.worker.gravityDesk.canvas.Spacetime|null} sky=null */
    sky = null

    /**
     * @summary A context, no pause, and something to draw with: the desk's sky, this surface's sky or its 2D chart.
     * A WebGL surface whose context is lost, or whose sky did not link, has none.
     * @returns {Boolean}
     */
    get canRender() {
        let me = this;

        return super.canRender && !!(me.desk?.sky ?? me.sky ?? me.chart)
    }

    /**
     * @summary First warm tracer in the shared buffer. A lone black hole owns the first disk.
     * @returns {Number}
     */
    get warmStart() {
        let {engine} = this;

        return engine.warmStart ?? engine.constructor.diskOffset(1, 2)
    }

    /**
     * @summary Listens for the loss and restore of `canvas`'s WebGL context.
     * @param {OffscreenCanvas} canvas The canvas behind this surface's WebGL context
     * @protected
     */
    addContextListeners(canvas) {
        let me = this;

        canvas.addEventListener('webglcontextlost',     me.onContextLostListener);
        canvas.addEventListener('webglcontextrestored', me.onContextRestoredListener);
        me.listenedCanvas = canvas
    }

    /**
     * Triggered after the `camera` config got changed
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetCamera(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `grid` config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetGrid(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `lens` config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetLens(value, oldValue) {
        this.requestDraw()
    }

    /**
     * Triggered after the `selectedId` config got changed
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetSelectedId(value, oldValue) {
        this.requestDraw()
    }

    /**
     * @summary Releases only this binding. The Canvas Worker also calls this hook when a
     * popup disappears before its App Worker can send a final message.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me         = this,
            {canvasId} = me;

        super.clearGraph(data);

        if (canvasId && !me.canvasId) {
            me.removeContextListeners();
            me.chart?.destroy();
            me.sky?.destroy();
            me.set({chart: null, sky: null});
            me.desk?.releaseSurface(canvasId, me)
        }
    }

    /**
     * @summary Destroys the renderers this surface created. A desk lends its engine and itself, so those are
     * released with this instance, never destroyed.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.removeContextListeners();
        me.chart?.destroy();
        me.sky?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Draws one scene description with WebGL, or with the 2D chart on hosts without WebGL2,
     * including when simulation time is stopped.
     */
    draw() {
        let me               = this,
            {camera, engine} = me,
            {geometry}       = me.constructor,
            {height, width}  = me.context.canvas;

        (me.desk?.sky ?? me.sky ?? me.chart).draw({
            aim       : me.aim,
            bodies    : engine.bodies,
            camera,
            colors    : me.getColors(),
            geometry,
            grid      : me.grid,
            lens      : me.lens,
            light     : me.theme === 'light',
            particles : engine.particles,
            pixel     : camera?.pixel ?? geometry.worldSpan / Math.min(width, height),
            selectedId: me.selectedId,
            target    : me.desk ? me.context : null,
            warmStart : me.warmStart
        })
    }

    /**
     * @summary The context is gone, and the sky's GL objects died with it. Prevented, the default keeps the context
     * restorable; until then the surface has nothing to draw with.
     * @param {Event} event The `webglcontextlost` event
     * @protected
     */
    onContextLost(event) {
        event.preventDefault();
        this.sky?.destroy();
        this.sky = null
    }

    /**
     * @summary The context is back: links a new sky on it and asks for a frame.
     * @protected
     */
    onContextRestored() {
        let me = this;

        me.sky = Spacetime.link(me.context, me.engine?.constructor);
        me.requestDraw()
    }

    /**
     * @summary Binds renderer resources: WebGL draws through `Spacetime`, a 2D context through `SpaceChart`.
     * A WebGL context is also watched for loss. The host supplies the scene, including links restored at startup.
     */
    onGraphMounted() {
        let me        = this,
            {context} = me,
            webgl     = me.contextType === 'webgl2';

        me.removeContextListeners();
        me.chart?.destroy();
        me.sky?.destroy();

        webgl && me.addContextListeners(context.canvas);

        me.set({
            chart: webgl ? null : Neo.create(SpaceChart, {context, engineClass: me.engine.constructor}),
            sky  : webgl ? Spacetime.link(context, me.engine?.constructor) : null
        });

        me.requestDraw()
    }

    /**
     * @summary Stops listening to the canvas whose WebGL context this surface watched.
     * @protected
     */
    removeContextListeners() {
        let me               = this,
            {listenedCanvas} = me;

        if (listenedCanvas) {
            listenedCanvas.removeEventListener('webglcontextlost',     me.onContextLostListener);
            listenedCanvas.removeEventListener('webglcontextrestored', me.onContextRestoredListener);
            me.listenedCanvas = null
        }
    }

    /**
     * @summary Asks the desk for its next frame, which draws every window from one simulation instant.
     */
    requestDraw() {
        this.desk?.requestDraw()
    }

    /**
     * @summary Redraws on a theme or size change, even while the simulation is paused.
     */
    updateResources() {
        this.requestDraw()
    }

    /**
     * @summary Tries the actual transferred surface before the base class binds its context.
     * A failed WebGL request leaves the canvas free to accept a 2D context.
     * @param {...*} args Canvas identity and generation checks forwarded to the base
     */
    waitForCanvas(...args) {
        let me     = this,
            canvas = Neo.currentWorker.canvasWindowMap[me.canvasId]?.[me.windowId];

        if (canvas && !me.desk) {
            me.contextType = canvas.getContext('webgl2', me.contextAttributes) ? 'webgl2' : '2d'
        }

        super.waitForCanvas(...args)
    }
}

export default Neo.setupClass(SpaceSurface);
