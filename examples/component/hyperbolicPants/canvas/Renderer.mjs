import Base             from '../../../../src/canvas/Base.mjs';
import GeometryDraw     from './GeometryDraw.mjs';
import HyperbolicTiling from '../HyperbolicTiling.mjs';
import PantsMath        from '../PantsMath.mjs';
import PlateDraw        from './PlateDraw.mjs';
import QuotientDraw     from './QuotientDraw.mjs';

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that pairs the Universal Cover
 * Coxeter tiling (`P~ subset D`), Zoomed Quotient Hexagon (`H`), and interactive Mirzakhani–McShane Partition
 * Bar (`[0, l_1)`) in one lockstep `rAF` pass.
 *
 * Manages lazy caching of Minkowski hexagon geometry, Keen–Buser collars, Coxeter reflection tiles, and
 * dual folded/unfolded ray shooting, alongside responsive layout, smooth pointer drags (`basepoint`, `aim`,
 * `bar`), wheel nudging, and continuous `x`-sweep playback.
 *
 * @class Neo.examples.component.hyperbolicPants.canvas.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    /**
     * Built-in light and dark fallback palettes shared with `PlateDraw`.
     * @member {Object} colors
     * @static
     */
    static colors = PlateDraw.colors

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.canvas.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.canvas.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph', 'getTelemetry', 'initGraph', 'nudgeState', 'pause', 'resetPreset', 'resume',
                'setCuffLengths', 'setOptions', 'setPalette', 'setPreset', 'setRayParams', 'setSweeping',
                'setTheme', 'updateMouseState', 'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Array<Object>} collars=[] */
    collars = []
    /** @member {Array<Object>} criticalRays=[] */
    criticalRays = []
    /** @member {Object|null} dragState=null */
    dragState = null
    /** @member {Object|null} hexagon=null */
    hexagon = null
    /** @member {String|null} hoverPlate=null */
    hoverPlate = null
    /** @member {Number} l1=2.0 */
    l1 = 2.0
    /** @member {Number} l2=2.0 */
    l2 = 2.0
    /** @member {Number} l3=2.0 */
    l3 = 2.0
    /** @member {Number|null} lastFrameMs=null */
    lastFrameMs = null
    /** @member {Object} options={altitudes: true, collars: true, tiling: true} */
    options = {altitudes: true, collars: true, tiling: true}
    /** @member {Object|null} partition=null */
    partition = null
    /** @member {Object|null} plates=null */
    plates = null
    /** @member {String} presetId='regular' */
    presetId = 'regular'
    /** @member {Object|null} ray=null */
    ray = null
    /** @member {Number} rayX=0.5 */
    rayX = 0.5
    /** @member {Number} sweepRate=0.09 */
    sweepRate = 0.09
    /** @member {Boolean} sweeping=false */
    sweeping = false
    /** @member {Number} theta=0 */
    theta = 0
    /** @member {Array<Object>} tiling=[] */
    tiling = []

    /**
     * @summary Initializes the default Regular pair of pants preset.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.loadPreset('regular')
    }

    /**
     * @summary Advances continuous `x`-sweep along `[0, l_1)` when `sweeping` is active.
     * @param {Number} dtSec Elapsed wall-clock seconds.
     * @protected
     */
    advanceSweep(dtSec) {
        let me = this;
        if (!Number.isFinite(dtSec) || dtSec <= 0) return;
        let next = (me.rayX + dtSec * me.sweepRate * me.l1) % me.l1;
        me.rayX  = next < 0 ? next + me.l1 : next;
        me.theta = 0;
        me.rebuildRay()
    }

    /**
     * @summary Applies the active pointer drag (`'basepoint'`, `'aim'`, or `'bar'`) immediately.
     * @protected
     */
    applyDrag() {
        let me = this;

        if (!(me.mouse.pressedButtons & 1) || !me.dragState || !me.plates) return;

        let {kind} = me.dragState;

        if (kind === 'basepoint') {
            me.rayX = HyperbolicTiling.projectPointToCuff1({hexagon: me.hexagon, pointDisk: GeometryDraw.screenToDisk(me.mouse, GeometryDraw.coverView(me.plates.cover))});
            me.rebuildRay()
        } else if (kind === 'aim') {
            let nextTheta = GeometryDraw.computeAimTheta({hexagon: me.hexagon, mouse: me.mouse, plate: me.plates.cover, rayX: me.rayX});

            nextTheta !== null && (me.theta = nextTheta, me.rebuildRay())
        } else if (kind === 'bar') {
            let bar = PlateDraw.partitionBarRect(me.plates.bar);

            me.rayX  = Math.max(0.002, Math.min(0.998, (me.mouse.x - bar.x) / bar.w)) * me.l1;
            me.theta = 0;
            me.rebuildRay()
        }
    }

    /**
     * @summary Returns the responsive legend lines for the requested CSS width.
     * @param {Number} width
     * @returns {String[]}
     */
    getLegendLines(width) { return PlateDraw.getLegendLines(width) }

    /**
     * @summary Returns a structured mathematical telemetry snapshot for the App Worker status bar and tests.
     * @returns {Object}
     */
    getTelemetry() { return PlateDraw.buildTelemetry(this) }

    /**
     * @summary Loads a curated preset by id and rebuilds hexagon, tiling, and ray caches.
     * @param {String} id
     * @protected
     */
    loadPreset(id) {
        let me     = this,
            preset = PantsMath.getPreset(id);

        me.set({
            dragState  : null,
            l1         : preset.l1,
            l2         : preset.l2,
            l3         : preset.l3,
            lastFrameMs: null,
            presetId   : preset.id,
            rayX       : preset.l1 * preset.xFrac,
            sweeping   : preset.sweep,
            theta      : preset.theta
        });

        me.rebuildGeometry()
    }

    /**
     * @summary Applies keyboard or wheel deltas (`dx`, `dTheta`, or `resetTheta`).
     * @param {Object} data
     * @returns {Object} Updated telemetry snapshot.
     */
    nudgeState(data) {
        let me = this;
        if (!Neo.isObject(data)) return me.getTelemetry();
        if (Number.isFinite(data.dx)) {
            let next = (me.rayX + data.dx) % me.l1;
            me.rayX  = next < 0 ? next + me.l1 : next
        }
        data.resetTheta ? (me.theta = 0) : Number.isFinite(data.dTheta) && (me.theta = Math.max(-1.3, Math.min(1.3, me.theta + data.dTheta)));
        me.rebuildRay();
        return me.getTelemetry()
    }

    /**
     * @summary Resolves a primary mouse press into a `basepoint`, `aim`, or `bar` drag gesture.
     * @param {Object} data
     * @protected
     */
    onMouseDown(data) {
        let me    = this,
            plate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y});

        if (data.button !== 0 || !plate) {
            me.dragState = null;
            return
        }

        if (plate === 'bar') {
            me.sweeping  = false;
            me.dragState = {kind: 'bar'};
            me.applyDrag();
            return
        }

        if (plate === 'cover') {
            let kind = GeometryDraw.resolveCoverDrag({mouse: me.mouse, plate: me.plates.cover, ray: me.ray});

            me.sweeping  = false;
            me.dragState = kind ? {kind} : null;
            kind === 'basepoint' && me.applyDrag()
        }
    }

    /**
     * @summary Clears active drag state on pointer release.
     * @protected
     */
    onMouseUp() { this.dragState = null }

    /**
     * @summary Rotates aim angle `theta` (or shifts `x` with Shift / over the bar) on wheel scroll.
     * Scales one mouse-wheel notch (`100`) to a full step while letting fine trackpad deltas move proportionally.
     * @param {Object}  data
     * @param {Boolean} [data.shiftKey]
     * @param {Object}  [data.wheel]
     * @protected
     */
    onWheel({shiftKey, wheel}) {
        let me    = this,
            plate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y}),
            delta = wheel ? (wheel.deltaY || wheel.deltaX || 0) : 0;

        if (!plate || !delta) return;

        let step = Math.max(-1, Math.min(1, delta / 100));

        me.nudgeState(shiftKey || plate === 'bar' ? {dx: step * me.l1 * 0.025} : {dTheta: step * 0.06})
    }

    /**
     * @summary Recomputes hexagon, collars, Mirzakhani partition, Coxeter tiling, critical rays, and active ray.
     * @protected
     */
    rebuildGeometry() {
        let me   = this,
            hex  = PantsMath.buildHexagon({l1: me.l1, l2: me.l2, l3: me.l3}),
            part = PantsMath.mirzakhaniPartition({l1: hex.l1, l2: hex.l2, l3: hex.l3});

        me.set({
            collars     : PantsMath.collarSpecs(hex),
            criticalRays: HyperbolicTiling.criticalRays({hexagon: hex, partition: part}),
            hexagon     : hex,
            l1          : hex.l1,
            l2          : hex.l2,
            l3          : hex.l3,
            partition   : part,
            rayX        : Math.max(0.002, Math.min(hex.l1 - 0.002, me.rayX)),
            tiling      : HyperbolicTiling.buildTiling({hexagon: hex})
        });

        me.rebuildRay()
    }

    /**
     * @summary Re-shoots the dual folded/unfolded geodesic ray for the active `(rayX, theta)`.
     * @protected
     */
    rebuildRay() {
        let me = this;
        me.ray = HyperbolicTiling.shootRay({hexagon: me.hexagon, theta: me.theta, x: me.rayX})
    }

    /**
     * @summary Main `rAF` draw pass rendering Universal Cover, Quotient Hexagon, Mirzakhani Bar, and legend.
     */
    render() {
        let me  = this,
            ctx = me.context;

        if (!ctx || me.isPaused) return;

        let now = performance.now();

        if (me.sweeping && !me.dragState) {
            let dtSec = me.lastFrameMs === null ? 0 : Math.min(0.05, Math.max(0, (now - me.lastFrameMs) * 0.001));

            dtSec > 0 && me.advanceSweep(dtSec)
        }

        me.lastFrameMs = now;

        let width   = me.canvasSize?.width  || ctx.canvas.width,
            height  = me.canvasSize?.height || ctx.canvas.height,
            dpr     = me.canvasSize?.devicePixelRatio || 1,
            palette = me.getColors();

        if (!me.plates) {
            me.plates = PlateDraw.computePlates(width, height)
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = palette.background;
        ctx.fillRect(0, 0, width, height);

        GeometryDraw.drawCoverPlate({ctx, palette, plate: me.plates.cover, state: me});
        QuotientDraw.drawQuotientPlate({ctx, palette, plate: me.plates.quotient, state: me});
        PlateDraw.drawPartitionBar({ctx, palette, partition: me.partition, plate: me.plates.bar, ray: me.ray});
        PlateDraw.drawLegend({ctx, height, palette, width});
        ctx.restore();

        me.animationId = requestAnimationFrame(me.renderLoop)
    }

    /**
     * @summary Resets the active preset to its canonical cuff lengths, basepoint, angle, and sweep state.
     * @returns {Object}
     */
    resetPreset() {
        let me = this;
        me.loadPreset(me.presetId);
        return me.getTelemetry()
    }

    /**
     * @summary Updates cuff lengths `(l1, l2, l3)`, preserving the relative basepoint ratio `x / l1`.
     * @param {Object} data `{l1?, l2?, l3?}`.
     * @returns {Object}
     */
    setCuffLengths(data) {
        let me    = this,
            ratio = me.l1 > 0 ? me.rayX / me.l1 : 0.25,
            l1    = data?.l1 !== undefined ? PantsMath.clampLength(data.l1) : me.l1,
            l2    = data?.l2 !== undefined ? PantsMath.clampLength(data.l2) : me.l2,
            l3    = data?.l3 !== undefined ? PantsMath.clampLength(data.l3) : me.l3;

        if (Math.abs(l1 - me.l1) > 1e-6 || Math.abs(l2 - me.l2) > 1e-6 || Math.abs(l3 - me.l3) > 1e-6) {
            me.set({l1, l2, l3, rayX: ratio * l1});
            me.rebuildGeometry()
        }

        return me.getTelemetry()
    }

    /**
     * @summary Updates overlay visibility flags (`altitudes`, `collars`, `tiling`).
     * @param {Object} data
     */
    setOptions(data) {
        if (!Neo.isObject(data)) return;
        for (let key of ['altitudes', 'collars', 'tiling']) typeof data[key] === 'boolean' && (this.options[key] = data[key])
    }

    /**
     * @summary Switches to a curated preset by id.
     * @param {Object|String} data
     * @returns {Object}
     */
    setPreset(data) {
        let id = Neo.isObject(data) ? data.preset : data;

        id && this.loadPreset(id);
        return this.getTelemetry()
    }

    /**
     * @summary Sets explicit basepoint `x` and/or inward deviation angle `theta`.
     * @param {Object} data `{theta?, x?}`.
     * @returns {Object}
     */
    setRayParams(data) {
        let me = this;

        Number.isFinite(data?.x) && (me.rayX = ((data.x % me.l1) + me.l1) % me.l1);
        Number.isFinite(data?.theta) && (me.theta = Math.max(-1.3, Math.min(1.3, data.theta)));
        me.rebuildRay();
        return me.getTelemetry()
    }

    /**
     * @summary Starts or pauses continuous `x`-sweep animation along cuff `beta_1`.
     * @param {Object|Boolean} data
     * @returns {Object}
     */
    setSweeping(data) {
        let me = this;

        me.sweeping    = Neo.isObject(data) ? Boolean(data.sweeping) : Boolean(data);
        me.lastFrameMs = null;
        return me.getTelemetry()
    }

    /**
     * @summary Processes forwarded pointer reports immediately so drags, leave cleanup, and hover state stay synced.
     * @param {Object} data
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.dragState  = null;
            me.hoverPlate = null;
            return
        }

        if ((me.mouse.pressedButtons & 1) && me.dragState) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            me.dragState && !data.up && !data.click && (me.dragState = null);
            me.hoverPlate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y})
        }
    }

    /**
     * @summary Sizes the backing OffscreenCanvas at full `devicePixelRatio` resolution and refreshes plate bounds.
     * @param {Object} size `{devicePixelRatio, height, width}`.
     */
    updateSize(size) {
        let me  = this,
            dpr = Math.max(1, Math.min(3, size.devicePixelRatio || 1));

        me.canvasSize = {...size, devicePixelRatio: dpr};
        me.plates     = PlateDraw.computePlates(size.width, size.height);

        if (me.context) {
            me.context.canvas.width  = Math.max(1, Math.round(size.width * dpr));
            me.context.canvas.height = Math.max(1, Math.round(size.height * dpr))
        }
    }
}

export default Neo.setupClass(Renderer);
