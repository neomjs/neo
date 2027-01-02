import Base             from '../../../../src/canvas/Base.mjs';
import KleinianMath     from '../KleinianMath.mjs';
import ParamPlateDraw   from './ParamPlateDraw.mjs';
import PlateDraw        from './PlateDraw.mjs';
import RiemannPlateDraw from './RiemannPlateDraw.mjs';

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that pairs the Kleinian
 * Parameter Slice Atlas (Grandma trace plane or exact Farey Maskit slice `dM`) with the live Riemann
 * Sphere `C hat` limit set `Lambda(Gamma)` and nested Hermitian pearls in one lockstep `rAF` pass.
 *
 * Manages lazy caching of the exact Farey Maskit boundary, generator matrices, adaptive-resolution DFS
 * limit sets, nested pearls, isometric circles, pointer drags (`param` slice deformation and `pan` on
 * the Riemann sphere), wheel zooming around the cursor, pearl hover hit-testing, and smooth orbit playback.
 *
 * @class Neo.examples.component.kleinianPearls.canvas.Renderer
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
         * @member {String} className='Neo.examples.component.kleinianPearls.canvas.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.canvas.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'getTelemetry', 'nudgeState', 'resetPreset', 'setOptions',
                'setParam', 'setPlaying', 'setPreset'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Object|null} dragState=null */
    dragState = null
    /** @member {Array<Object>} fareyBoundary=[] */
    fareyBoundary = []
    /** @member {Object|null} group=null */
    group = null
    /** @member {Number} halfSpan=1.30 */
    halfSpan = 1.30
    /** @member {Object|null} hoveredPearl=null */
    hoveredPearl = null
    /** @member {String|null} hoverPlate=null */
    hoverPlate = null
    /** @member {Array<Object|null>} isometricCircles=[] */
    isometricCircles = []
    /** @member {Number|null} lastFrameMs=null */
    lastFrameMs = null
    /** @member {Object} limitSet={commutators: [], points: []} */
    limitSet = {commutators: [], points: []}
    /** @member {String} mode='grandma' */
    mode = 'grandma'
    /** @member {Object} options={isometric: false, limit: true, pearls: true} */
    options = {isometric: false, limit: true, pearls: true}
    /** @member {Number} orbitBlend=1 */
    orbitBlend = 1
    /** @member {Number} orbitPhase=0 */
    orbitPhase = 0
    /** @member {Number} orbitSpeed=0.45 */
    orbitSpeed = 0.45
    /** @member {Object|null} orbitStart=null */
    orbitStart = null
    /** @member {Number} paramIm=0.45 */
    paramIm = 0.45
    /** @member {Number} paramRe=2.35 */
    paramRe = 2.35
    /** @member {Array<Object>} pearls=[] */
    pearls = []
    /** @member {Object|null} plates=null */
    plates = null
    /** @member {Boolean} playing=false */
    playing = false
    /** @member {String} presetId='quasiFuchsian' */
    presetId = 'quasiFuchsian'
    /** @member {{im: Number, re: Number}} viewCenter={im: 0, re: 0} */
    viewCenter = {im: 0, re: 0}

    /**
     * @summary Initializes the exact Farey Maskit boundary cache and default Quasi-Fuchsian preset.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.fareyBoundary = KleinianMath.computeMaskitBoundary({maxQ: 15});
        this.loadPreset(KleinianMath.presets[0].id)
    }

    /**
     * @summary Advances the smooth parameter orbit when `playing` is active, easing from `orbitStart` onto the loop.
     * @param {Number} dtSec Elapsed wall-clock seconds.
     * @protected
     */
    advanceOrbit(dtSec) {
        let me = this;
        if (!Number.isFinite(dtSec) || dtSec <= 0) return;

        me.orbitPhase = (me.orbitPhase + dtSec * me.orbitSpeed) % (Math.PI * 2);

        let target = KleinianMath.orbitParam({mode: me.mode, t: me.orbitPhase}),
            next   = target;

        if (me.orbitStart && me.orbitBlend < 1) {
            me.orbitBlend = Math.min(1, me.orbitBlend + dtSec / 1.5);

            let b = me.orbitBlend,
                s = b * b * (3 - 2 * b);

            next = {
                im: me.orbitStart.im + (target.im - me.orbitStart.im) * s,
                re: me.orbitStart.re + (target.re - me.orbitStart.re) * s
            };

            if (me.orbitBlend >= 1) {
                me.orbitStart = null
            }
        }

        me.set({paramIm: next.im, paramRe: next.re});
        me.rebuildGroup()
    }

    /**
     * @summary Applies the active pointer drag (`'param'` slice deformation or `'pan'` on the Riemann sphere).
     * @protected
     */
    applyDrag() {
        let me = this;
        if (!(me.mouse.pressedButtons & 1) || !me.dragState || !me.plates) return;

        if (me.dragState.kind === 'preset-pending') {
            if (Math.hypot(me.mouse.x - me.dragState.startX, me.mouse.y - me.dragState.startY) < 4) {
                return
            }

            me.playing   = false;
            me.dragState = {kind: 'param'}
        }

        if (me.dragState.kind === 'param') {
            let next = ParamPlateDraw.screenToParam({mode: me.mode, plate: me.plates.param, x: me.mouse.x, y: me.mouse.y});

            me.set({paramIm: next.im, paramRe: next.re});
            me.rebuildGroup();
            return
        }

        if (me.dragState.kind === 'pan') {
            let view = RiemannPlateDraw.riemannView({halfSpan: me.halfSpan, plate: me.plates.riemann, viewCenter: me.dragState.startCenter});

            me.viewCenter = {
                im: me.dragState.startCenter.im + (me.mouse.y - me.dragState.startY) / view.scale,
                re: me.dragState.startCenter.re - (me.mouse.x - me.dragState.startX) / view.scale
            }
        }
    }

    /**
     * @summary Computes world-space limit-set subdivision threshold scaled to current zoom and interaction state.
     * @returns {Number}
     * @protected
     */
    computeEpsWorld() {
        let me = this;
        return Math.max(1e-5, me.halfSpan * (me.dragState?.kind === 'param' || me.playing ? 0.0085 : 0.0038))
    }

    /**
     * @summary Finds the orbit phase `t` nearest the current `(paramRe, paramIm)` so playback eases onto the loop.
     * @returns {Number}
     * @protected
     */
    findNearestOrbitPhase() {
        let me     = this,
            bestT  = 0,
            bestD2 = Infinity,
            steps  = 72;

        for (let i = 0; i < steps; i++) {
            let t  = (Math.PI * 2 * i) / steps,
                pt = KleinianMath.orbitParam({mode: me.mode, t}),
                d2 = (pt.re - me.paramRe) ** 2 + (pt.im - me.paramIm) ** 2;

            if (d2 < bestD2) {
                bestD2 = d2;
                bestT  = t
            }
        }

        return bestT
    }

    /**
     * @summary Returns the responsive legend lines for the requested CSS width.
     * @param {Number} width Canvas CSS width.
     * @returns {String[]}
     */
    getLegendLines(width) { return PlateDraw.getLegendLines(width) }

    /**
     * @summary Returns a structured mathematical telemetry snapshot for the App Worker status bar and tests.
     * @returns {Object}
     */
    getTelemetry() { return PlateDraw.buildTelemetry(this) }

    /**
     * @summary Loads a curated preset by id and rebuilds generators, limit set, pearls, and isometric circles.
     * @param {String} id Preset identifier.
     * @protected
     */
    loadPreset(id) {
        let me     = this,
            preset = KleinianMath.getPreset(id);

        me.set({
            dragState   : null,
            halfSpan    : preset.halfSpan,
            hoveredPearl: null,
            lastFrameMs : null,
            mode        : preset.mode,
            orbitBlend  : 1,
            orbitPhase  : 0,
            orbitStart  : null,
            paramIm     : preset.paramIm,
            paramRe     : preset.paramRe,
            playing     : Boolean(preset.playing),
            presetId    : preset.id,
            viewCenter  : {im: 0, re: 0}
        });

        me.rebuildGroup()
    }

    /**
     * @summary Applies keyboard nudges (`dRe`, `dIm`, `zoomFactor`, `resetView`).
     * @param {Object} data Nudge payload.
     * @returns {Object} Updated telemetry snapshot.
     */
    nudgeState(data) {
        let me = this;
        if (!Neo.isObject(data)) return me.getTelemetry();

        if (Number.isFinite(data.dRe) || Number.isFinite(data.dIm)) {
            let next = KleinianMath.clampParam({im: me.paramIm + (data.dIm || 0), mode: me.mode, re: me.paramRe + (data.dRe || 0)});
            me.set({paramIm: next.im, paramRe: next.re, playing: false});
            me.rebuildGroup()
        }

        if (Number.isFinite(data.zoomFactor) && data.zoomFactor > 0) {
            me.halfSpan = Math.max(0.03, Math.min(4.5, me.halfSpan * data.zoomFactor));
            me.rebuildLimitSet()
        }

        if (data.resetView) {
            me.set({halfSpan: KleinianMath.getPreset(me.presetId).halfSpan, viewCenter: {im: 0, re: 0}});
            me.rebuildLimitSet()
        }

        return me.getTelemetry()
    }

    /**
     * @summary Resolves a primary mouse press on either plate into a `'param'` deformation or `'pan'` drag.
     * @param {Object} data Forwarded mouse-down payload.
     * @protected
     */
    onMouseDown(data) {
        let me    = this,
            plate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y});

        if (data.button !== 0 || !plate) {
            me.dragState = null;
            return
        }

        if (plate === 'param') {
            let hit = ParamPlateDraw.hitTestPreset({mode: me.mode, plate: me.plates.param, x: me.mouse.x, y: me.mouse.y});

            if (hit) {
                me.dragState = {kind: 'preset-pending', presetId: hit.id, startX: me.mouse.x, startY: me.mouse.y};
                return
            }

            me.playing   = false;
            me.dragState = {kind: 'param'};
            me.applyDrag();
            return
        }

        if (plate === 'riemann') {
            me.dragState = {kind: 'pan', startCenter: {...me.viewCenter}, startX: me.mouse.x, startY: me.mouse.y}
        }
    }

    /**
     * @summary Finishes active drags, loading a clicked preset dot or rebuilding full-resolution pearls after drags.
     * @protected
     */
    onMouseUp() {
        let me    = this,
            state = me.dragState;

        me.dragState = null;

        if (state?.kind === 'preset-pending') {
            if (Math.hypot(me.mouse.x - state.startX, me.mouse.y - state.startY) >= 4) {
                let next = ParamPlateDraw.screenToParam({mode: me.mode, plate: me.plates.param, x: me.mouse.x, y: me.mouse.y});

                me.set({paramIm: next.im, paramRe: next.re, playing: false});
                me.rebuildGroup()
            } else {
                me.loadPreset(state.presetId)
            }
        } else if (state?.kind === 'param') {
            me.rebuildGroup()
        }

        me.hoverPlate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y});
        me.refreshHover()
    }

    /**
     * @summary Zooms the Riemann Sphere around the cursor on wheel scroll and refines the adaptive limit set.
     * @param {Object} data       Wheel event payload.
     * @param {Object} data.wheel Wheel delta vector `{deltaX, deltaY}`.
     * @protected
     */
    onWheel({wheel}) {
        let me    = this,
            plate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y}),
            delta = wheel ? (wheel.deltaY || wheel.deltaX || 0) : 0;

        if (plate !== 'riemann' || !delta || !me.plates) return;

        let before   = RiemannPlateDraw.riemannView({halfSpan: me.halfSpan, plate: me.plates.riemann, viewCenter: me.viewCenter}),
            anchor   = RiemannPlateDraw.screenToWorld(me.mouse, before),
            factor   = Math.exp(Math.max(-1, Math.min(1, delta / 140)) * 0.18),
            nextSpan = Math.max(0.03, Math.min(4.5, me.halfSpan * factor)),
            ratio    = nextSpan / me.halfSpan;

        me.set({
            halfSpan  : nextSpan,
            viewCenter: {im: anchor.im + (me.viewCenter.im - anchor.im) * ratio, re: anchor.re + (me.viewCenter.re - anchor.re) * ratio}
        });

        me.rebuildLimitSet();
        me.refreshHover()
    }

    /**
     * @summary Rebuilds `SL(2, C)` generators, isometric circles, nested pearls, and adaptive limit set.
     * @protected
     */
    rebuildGroup() {
        let me    = this,
            group = KleinianMath.buildSliceGroup({im: me.paramIm, mode: me.mode, re: me.paramRe});

        if (!group) return;

        let isLive = Boolean(me.dragState?.kind === 'param' || me.playing),
            pearls = KleinianMath.computePearls({
                gens     : group.gens,
                maxDepth : me.mode === 'maskit' ? (isLive ? 7 : 9) : (isLive ? 4 : 5),
                maxPearls: me.mode === 'maskit' ? (isLive ? 140 : 260) : (isLive ? 120 : 240),
                minR     : me.mode === 'maskit' ? (isLive ? 0.024 : 0.015) : (isLive ? 0.036 : 0.025),
                mode     : me.mode,
                mu       : me.mode === 'maskit' ? {im: me.paramIm, re: me.paramRe} : null
            });

        me.set({group, hoveredPearl: null, isometricCircles: group.gens.map(g => KleinianMath.isometricCircle(g)), pearls});
        me.rebuildLimitSet();
        me.refreshHover()
    }

    /**
     * @summary Recomputes the cyclic-order DFS limit set for the current generators and zoom level.
     * @protected
     */
    rebuildLimitSet() {
        let me = this;
        if (!me.group) return;

        let isLive = Boolean(me.dragState?.kind === 'param' || me.playing);

        me.limitSet = KleinianMath.computeLimitSet({
            epsWorld: me.computeEpsWorld(),
            gens    : me.group.gens,
            maxDepth: isLive ? 30 : 44,
            maxPts  : isLive ? 4800 : 12000
        })
    }

    /**
     * @summary Updates `hoveredPearl` from pointer coordinates when hovering over the Right Plate.
     * @protected
     */
    refreshHover() {
        let me = this;

        if (!me.plates || !me.options.pearls || me.hoverPlate !== 'riemann' || me.dragState) {
            me.hoveredPearl = null;
            return
        }

        let view = RiemannPlateDraw.riemannView({halfSpan: me.halfSpan, plate: me.plates.riemann, viewCenter: me.viewCenter}),
            z    = RiemannPlateDraw.screenToWorld(me.mouse, view);

        me.hoveredPearl = KleinianMath.hitTestPearl({pearls: me.pearls, tolerance: 4 / view.scale, zx: z.re, zy: z.im})
    }

    /**
     * @summary Main `rAF` draw pass rendering Parameter Slice Plate, Riemann Sphere Plate, and legend.
     */
    render() {
        let me  = this,
            ctx = me.context;

        if (!ctx || me.isPaused) return;

        let now = performance.now();

        if (me.playing && !me.dragState) {
            let dtSec = me.lastFrameMs === null ? 0 : Math.min(0.05, Math.max(0, (now - me.lastFrameMs) * 0.001));
            dtSec > 0 && me.advanceOrbit(dtSec)
        }

        me.lastFrameMs = now;

        let width   = me.canvasSize?.width  || ctx.canvas.width,
            height  = me.canvasSize?.height || ctx.canvas.height,
            dpr     = me.canvasSize?.devicePixelRatio || 1,
            palette = me.getColors();

        !me.plates && (me.plates = PlateDraw.computePlates(width, height));

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = palette.background;
        ctx.fillRect(0, 0, width, height);

        ParamPlateDraw.drawParamPlate({ctx, palette, plate: me.plates.param, state: me});
        RiemannPlateDraw.drawRiemannPlate({ctx, palette, plate: me.plates.riemann, state: me});
        PlateDraw.drawLegend({ctx, height, palette, width});
        ctx.restore();

        me.animationId = requestAnimationFrame(me.renderLoop)
    }

    /**
     * @summary Resets the active preset back to its canonical parameters, framing, and playback state.
     * @returns {Object}
     */
    resetPreset() {
        let me = this;
        me.loadPreset(me.presetId);
        return me.getTelemetry()
    }

    /**
     * @summary Updates overlay visibility flags (`pearls`, `limit`, `isometric`).
     * @param {Object} data Visibility flags payload.
     */
    setOptions(data) {
        if (!Neo.isObject(data)) return;
        let me = this;
        for (let key of ['isometric', 'limit', 'pearls']) typeof data[key] === 'boolean' && (me.options[key] = data[key]);
        me.refreshHover()
    }

    /**
     * @summary Updates the active complex parameter `(paramRe, paramIm)` and optional slice mode.
     * @param {Object} data `{mode?, paramIm?, paramRe?}`.
     * @returns {Object}
     */
    setParam(data) {
        let me   = this,
            mode = data?.mode === 'maskit' || data?.mode === 'grandma' ? data.mode : me.mode,
            next = KleinianMath.clampParam({
                im: data?.paramIm !== undefined ? Number(data.paramIm) : me.paramIm,
                mode,
                re: data?.paramRe !== undefined ? Number(data.paramRe) : me.paramRe
            });

        if (mode !== me.mode || Math.abs(next.re - me.paramRe) > 1e-6 || Math.abs(next.im - me.paramIm) > 1e-6) {
            me.set({mode, paramIm: next.im, paramRe: next.re});
            me.rebuildGroup()
        }

        return me.getTelemetry()
    }

    /**
     * @summary Starts or pauses continuous parameter orbit playback, easing smoothly from the active parameter.
     * @param {Object|Boolean} data `{playing}` or boolean flag.
     * @returns {Object}
     */
    setPlaying(data) {
        let me      = this,
            playing = Neo.isObject(data) ? Boolean(data.playing) : Boolean(data),
            changed = playing !== me.playing;

        if (changed && playing) {
            me.set({
                lastFrameMs: null,
                orbitBlend : 0,
                orbitPhase : me.findNearestOrbitPhase(),
                orbitStart : {im: me.paramIm, re: me.paramRe},
                playing    : true
            })
        } else {
            me.set({lastFrameMs: null, playing});
            changed && !playing && me.rebuildGroup()
        }

        return me.getTelemetry()
    }

    /**
     * @summary Switches to a curated preset by id.
     * @param {Object|String} data `{preset}` or preset id string.
     * @returns {Object}
     */
    setPreset(data) {
        let id = Neo.isObject(data) ? data.preset : data;
        id && this.loadPreset(id);
        return this.getTelemetry()
    }

    /**
     * @summary Processes forwarded pointer reports immediately so drags, hover pearls, and leave cleanup stay synced.
     * @param {Object} data Forwarded pointer state payload.
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.set({dragState: null, hoveredPearl: null, hoverPlate: null});
            return
        }

        if ((me.mouse.pressedButtons & 1) && me.dragState) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            me.dragState && !data.up && !data.click && (me.dragState = null);
            me.hoverPlate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y});
            me.refreshHover()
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
