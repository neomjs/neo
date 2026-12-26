import Base            from '../../../../src/canvas/Base.mjs';
import BundlePlateDraw from './BundlePlateDraw.mjs';
import HopfMath        from '../HopfMath.mjs';
import PlateDraw       from './PlateDraw.mjs';
import Quaternion      from '../Quaternion.mjs';
import SpherePlateDraw from './SpherePlateDraw.mjs';

const DEG = Math.PI / 180;

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that couples the `S²` Base Sphere
 * (Left Plate) with the depth-sorted stereographic `R³` Hopf bundle `σ(S³)` (Right Plate).
 *
 * Uses demand-driven `rAF` scheduling that halts completely at rest (`!spin3d && !flow4d && !dragState`),
 * full `devicePixelRatio` backing-buffer scaling, live `SO(4)` left-isoclinic 4D eversion (`q_L(ψ)`),
 * bidirectional right-isoclinic base-sphere rotation (`q_R`, `M(q_R)`), `Paint S²` freehand fiber painting,
 * draggable `Hopf Link` base dots with pole-safe Gauss linking quadrature (`lk = +1`), and synchronized
 * cross-plate fiber hover highlighting.
 *
 * @class Neo.examples.component.hopfFibration.canvas.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    /**
     * Maximum number of user-painted `S²` fibers admitted across all strokes.
     * @member {Number} MAX_PAINTED_FIBERS=60
     * @static
     */
    static MAX_PAINTED_FIBERS = 60
    /**
     * Built-in light and dark fallback palettes shared with `PlateDraw`.
     * @member {Object} colors
     * @static
     */
    static colors = PlateDraw.colors

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.canvas.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.canvas.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearPainted',
                'getTelemetry',
                'nudgeState',
                'resetPreset',
                'setAngles',
                'setOptions',
                'setPreset'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Array<Object>|null} activeStroke=null */
    activeStroke = null
    /** @member {Array<Object>} baseCurves=[] */
    baseCurves = []
    /** @member {Array<Number>} baseMatrix=[1,0,0,0,1,0,0,0,1] */
    baseMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    /** @member {Number} cameraDist=8.2 */
    cameraDist = 8.2
    /** @member {Number} cameraPitch=0.44 */
    cameraPitch = 0.44
    /** @member {Number} cameraYaw=0.72 */
    cameraYaw = 0.72
    /** @member {Object|null} dragState=null */
    dragState = null
    /** @member {Boolean} flow4d=false */
    flow4d = false
    /** @member {Number|null} hoverFiberId=null */
    hoverFiberId = null
    /** @member {String|null} hoverPlate=null */
    hoverPlate = null
    /** @member {Number|null} lastFrameMs=null */
    lastFrameMs = null
    /** @member {Number} linkingNumber=1 */
    linkingNumber = 1
    /** @member {Array<Object>|null} linkPoints=null */
    linkPoints = null
    /** @member {Object} options={showTorus: true} */
    options = {showTorus: true}
    /** @member {Number} paintedCount=0 */
    paintedCount = 0
    /** @member {Array<Object>} paintedStrokes=[] */
    paintedStrokes = []
    /** @member {Boolean} paintMode=false */
    paintMode = false
    /** @member {Number} phaseAngle=0 */
    phaseAngle = 0
    /** @member {Object|null} plates=null */
    plates = null
    /** @member {String} presetId='cliffordTori' */
    presetId = 'cliffordTori'
    /** @member {Number} psiDeg=0 */
    psiDeg = 0
    /** @member {Object} qR={w: 1, x: 0, y: 0, z: 0} */
    qR = Quaternion.identity()
    /** @member {Array<Object>} sampledFibers=[] */
    sampledFibers = []
    /** @member {Array<Object>} screenSegments=[] */
    screenSegments = []
    /** @member {Boolean} spin3d=false */
    spin3d = false
    /** @member {Number} thetaDeg=90 */
    thetaDeg = 90
    /** @member {Array<Array<Object>>} torusMesh=[] */
    torusMesh = []
    /** @member {Number} torusTheta=1.5707963267948966 */
    torusTheta = Math.PI * 0.5

    /**
     * @summary Initializes the default Clifford Tori preset.
     * @param {Object} config Renderer configuration.
     */
    construct(config) {
        super.construct(config);
        this.loadPreset(HopfMath.presets[0].id)
    }

    /**
     * @summary Advances active 3D spin and/or 4D isoclinic flow (`q_L(ψ)`) animation state.
     * @param {Number} dtSec Elapsed wall-clock seconds.
     * @protected
     */
    advanceMotion(dtSec) {
        let me = this;

        if (!Number.isFinite(dtSec) || dtSec <= 0) {
            return
        }

        if (me.spin3d) {
            me.cameraYaw = (me.cameraYaw + dtSec * 0.42) % (Math.PI * 2)
        }

        if (me.flow4d) {
            me.psiDeg     = (me.psiDeg + dtSec * 24) % 180;
            me.phaseAngle = (me.phaseAngle + dtSec * 1.45) % (Math.PI * 2);
            me.rebuildSamples()
        } else if (me.spin3d) {
            me.phaseAngle = (me.phaseAngle + dtSec * 0.85) % (Math.PI * 2)
        }
    }

    /**
     * @summary Schedules a repaint whenever the color scheme switches.
     * @param {String} value    New theme value.
     * @param {String} oldValue Previous theme value.
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.requestRender()
    }

    /**
     * @summary Applies pointer motion during an active drag (`orbit`, `globe`, `linkDot`, or `paint`),
     * consuming only deltas relative to the anchored contact/previous drag coordinates.
     * @protected
     */
    applyDrag() {
        let me = this;

        if (!(me.mouse.pressedButtons & 1) || !me.dragState || !me.plates) {
            return
        }

        let {dragState, mouse} = me,
            {kind}             = dragState,
            dx                 = mouse.x - dragState.lastX,
            dy                 = mouse.y - dragState.lastY;

        if (dx === 0 && dy === 0) {
            return
        }

        dragState.lastX = mouse.x;
        dragState.lastY = mouse.y;

        if (kind === 'orbit') {
            me.set({
                cameraPitch: Math.max(-1.42, Math.min(1.42, me.cameraPitch + dy * 0.0085)),
                cameraYaw  : me.cameraYaw - dx * 0.0095
            });
            me.requestRender()
        } else if (kind === 'globe') {
            let dYaw   = Quaternion.fromAxisAngle({angle: -dx * 0.009, axis: {x: 0, y: 0, z: 1}}),
                dPitch = Quaternion.fromAxisAngle({angle: dy * 0.009, axis: {x: 1, y: 0, z: 0}});

            me.qR = Quaternion.normalize(Quaternion.mul(me.qR, Quaternion.mul(dYaw, dPitch)));
            me.rebuildSamples();
            me.requestRender()
        } else if (kind === 'linkDot') {
            let pt = SpherePlateDraw.screenToSphere({
                clampRim: true,
                plate   : me.plates.sphere,
                qR      : me.qR,
                x       : mouse.x,
                y       : mouse.y
            });

            if (pt && me.linkPoints) {
                let idx   = dragState.linkIndex,
                    other = me.linkPoints[1 - idx],
                    sep   = Quaternion.vec3Norm(Quaternion.vec3Sub(pt, other));

                if (sep > HopfMath.MIN_LINK_CHORD) {
                    me.linkPoints[idx] = pt;
                    me.rebuildBundle();
                    me.requestRender()
                }
            }
        } else if (kind === 'paint') {
            let pt = SpherePlateDraw.screenToSphere({
                clampRim: false,
                plate   : me.plates.sphere,
                qR      : me.qR,
                x       : mouse.x,
                y       : mouse.y
            });

            if (pt && me.activeStroke && me.paintedCount < me.constructor.MAX_PAINTED_FIBERS) {
                let last = me.activeStroke[me.activeStroke.length - 1];

                if (!last || Quaternion.vec3Norm(Quaternion.vec3Sub(pt, last)) >= 0.14) {
                    me.activeStroke.push(pt);
                    me.syncPaintedCount();
                    me.rebuildBundle();
                    me.requestRender()
                }
            }
        }
    }

    /**
     * @summary Releases canvas context, cancels pending `rAF`, and resets transient interaction caches
     * when `data` targets the active graph.
     * @param {Object} [data] Optional canvas/window guard payload.
     */
    clearGraph(data) {
        let me = this;

        if (!me.matchesGraph(data)) {
            return
        }

        me.set({
            activeStroke  : null,
            dragState     : null,
            hoverFiberId  : null,
            hoverPlate    : null,
            lastFrameMs   : null,
            plates        : null,
            screenSegments: []
        });

        super.clearGraph(data)
    }

    /**
     * @summary Clears all user-painted `S²` strokes and returns fresh telemetry.
     * @returns {Object}
     */
    clearPainted() {
        let me = this;

        me.set({
            activeStroke  : null,
            paintedCount  : 0,
            paintedStrokes: []
        });

        me.rebuildBundle();
        me.requestRender();
        return me.getTelemetry()
    }

    /**
     * @summary Returns a structured mathematical telemetry snapshot for the App Worker and tests.
     * @returns {Object}
     */
    getTelemetry() {
        return PlateDraw.buildTelemetry(this)
    }

    /**
     * @summary Loads a curated preset by id and rebuilds base curves, fibers, ghost torus, and Gauss linking number.
     * @param {String} id Preset identifier.
     * @protected
     */
    loadPreset(id) {
        let me     = this,
            preset = HopfMath.getPreset(id);

        me.set({
            activeStroke: null,
            cameraDist  : preset.cameraDist ?? 6.8,
            cameraPitch : preset.cameraPitch ?? 0.44,
            cameraYaw   : preset.cameraYaw ?? 0.72,
            dragState   : null,
            hoverFiberId: null,
            lastFrameMs : null,
            linkPoints  : preset.id === 'hopfLink'
                ? HopfMath.DEFAULT_LINK_POINTS.map(pt => ({...pt}))
                : null,
            options       : {showTorus: preset.showTorus},
            paintedCount  : 0,
            paintedStrokes: [],
            phaseAngle    : 0,
            presetId      : preset.id,
            psiDeg        : preset.psiDeg,
            qR            : Quaternion.identity(),
            thetaDeg      : preset.thetaDeg
        });

        me.rebuildBundle();
        me.requestRender()
    }

    /**
     * @summary Applies keyboard camera or angle nudges (`dPitch`, `dPsi`, `dTheta`, `dYaw`).
     * @param {Object} data Delta payload.
     * @returns {Object}
     */
    nudgeState(data) {
        let me = this;

        if (!Neo.isObject(data)) {
            return me.getTelemetry()
        }

        let needBundle  = false,
            needSamples = false;

        if (Number.isFinite(data.dYaw)) {
            me.cameraYaw += data.dYaw
        }

        if (Number.isFinite(data.dPitch)) {
            me.cameraPitch = Math.max(-1.42, Math.min(1.42, me.cameraPitch + data.dPitch))
        }

        if (Number.isFinite(data.dPsi)) {
            me.psiDeg   = HopfMath.clampPsi(me.psiDeg + data.dPsi);
            needSamples = true
        }

        if (Number.isFinite(data.dTheta)) {
            me.thetaDeg = HopfMath.clampTheta(me.thetaDeg + data.dTheta);
            needBundle  = true
        }

        if (needBundle) {
            me.rebuildBundle()
        } else if (needSamples) {
            me.rebuildSamples()
        }

        me.requestRender();
        return me.getTelemetry()
    }

    /**
     * @summary Resolves a primary pointer press into an anchored `orbit`, `globe`, `linkDot`, or `paint` gesture
     * without consuming any prior inter-contact delta, enforcing `MAX_PAINTED_FIBERS` on stroke start.
     * @param {Object} data Pointer down payload.
     * @protected
     */
    onMouseDown(data) {
        let me     = this,
            {x, y} = me.mouse,
            plate  = PlateDraw.hitTestPlate({plates: me.plates, x, y});

        if (data.button !== 0 || !plate) {
            me.set({
                activeStroke: null,
                dragState   : null
            });
            return
        }

        if (plate === 'bundle') {
            me.dragState = {kind: 'orbit', lastX: x, lastY: y};
            me.requestRender();
            return
        }

        if (me.paintMode || data.shiftKey) {
            if (me.paintedCount >= me.constructor.MAX_PAINTED_FIBERS) {
                me.set({
                    activeStroke: null,
                    dragState   : null
                });
                return
            }

            let pt = SpherePlateDraw.screenToSphere({
                clampRim: false,
                plate   : me.plates.sphere,
                qR      : me.qR,
                x,
                y
            });

            if (pt) {
                let stroke = [pt];

                me.paintedStrokes.push({points: stroke});
                me.set({
                    activeStroke: stroke,
                    dragState   : {kind: 'paint', lastX: x, lastY: y}
                });
                me.syncPaintedCount();
                me.rebuildBundle();
                me.requestRender()
            } else {
                me.set({
                    activeStroke: null,
                    dragState   : null
                })
            }

            return
        }

        if (me.presetId === 'hopfLink') {
            let hit = SpherePlateDraw.hitTestFiberDot({plate: me.plates.sphere, state: me, x, y});

            if (hit?.fiber.isLink) {
                me.dragState = {kind: 'linkDot', lastX: x, lastY: y, linkIndex: hit.fiber.linkIndex};
                me.requestRender();
                return
            }
        }

        me.dragState = {kind: 'globe', lastX: x, lastY: y};
        me.requestRender()
    }

    /**
     * @summary Clears active drag state on pointer release and stops continuous drag-driven rendering.
     * @protected
     */
    onMouseUp() {
        let me = this;

        me.set({
            activeStroke: null,
            dragState   : null
        });
        me.requestRender()
    }

    /**
     * @summary Zooms the 3D bundle camera on Right Plate wheel scroll or shifts colatitude `θ` on Left Plate wheel.
     * @param {Object} data       Wheel event payload.
     * @param {Object} [data.wheel] Wheel deltas `{deltaX, deltaY}`.
     * @protected
     */
    onWheel({wheel}) {
        let me    = this,
            plate = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y}),
            delta = wheel ? (wheel.deltaY || wheel.deltaX || 0) : 0;

        if (!plate || !delta) {
            return
        }

        let step = Math.max(-1.2, Math.min(1.2, delta / 120));

        if (plate === 'bundle') {
            me.cameraDist = Math.max(2.4, Math.min(13.5, me.cameraDist * Math.exp(step * 0.12)));
            me.requestRender()
        } else if (me.presetId !== 'hopfLink') {
            me.thetaDeg = HopfMath.clampTheta(me.thetaDeg + step * 3.5);
            me.rebuildBundle();
            me.requestRender()
        }
    }

    /**
     * @summary Rebuilds base-sphere curves, canonical fiber bases, and sampled 3D geometry.
     * @protected
     */
    rebuildBundle() {
        let me   = this,
            spec = HopfMath.buildPresetFibers({
                linkPoints    : me.linkPoints,
                paintedStrokes: me.paintedStrokes,
                presetId      : me.presetId,
                thetaDeg      : me.thetaDeg
            });

        me.set({
            baseCurves   : spec.baseCurves,
            sampledFibers: spec.fibers,
            torusTheta   : spec.torusTheta
        });

        if (spec.linkPair && spec.linkPair.length === 2) {
            me.linkingNumber = HopfMath.gaussLinkingNumber({
                basis1: spec.linkPair[0].basis,
                basis2: spec.linkPair[1].basis
            })
        } else {
            me.linkingNumber = 1
        }

        me.rebuildSamples()
    }

    /**
     * @summary Re-applies active `SO(4)` isoclinic `(q_L(ψ), q_R)` rotation and resamples all fibers and ghost torus.
     * @protected
     */
    rebuildSamples() {
        let me      = this,
            qL      = Quaternion.isoclinicLeft(me.psiDeg * DEG),
            qR      = me.qR,
            fibers  = me.sampledFibers,
            samples = me.presetId === 'hopfLink' ? 96 : 72;

        me.baseMatrix = Quaternion.baseMatrixFromRight(qR);

        for (let i = 0; i < fibers.length; i++) {
            let f       = fibers[i],
                rotated = HopfMath.rotateFiber({basis: f.basis, qL, qR}),
                sampled = HopfMath.sampleFiber({
                    A        : rotated.A,
                    B        : rotated.B,
                    fadeStart: 4.5,
                    rClip    : HopfMath.R_CLIP_OPEN,
                    samples
                });

            f.closed       = sampled.closed;
            f.geom         = sampled.geom;
            f.points       = sampled.points;
            f.rotatedBasis = rotated
        }

        me.torusMesh = me.options.showTorus
            ? HopfMath.buildTorusMesh({qL, qR, rClip: HopfMath.R_CLIP_TORUS, theta: me.torusTheta, uSteps: 16, vSteps: 24})
            : []
    }

    /**
     * @summary Main draw pass rendering `S²` Base Sphere, depth-sorted `R³` Hopf bundle, and legend.
     * Demand-driven: halts `rAF` immediately when `!spin3d && !flow4d && !dragState`.
     */
    render() {
        let me  = this,
            ctx = me.context;

        me.animationId = null;

        if (!ctx || me.isPaused) {
            return
        }

        let now    = performance.now(),
            active = me.spin3d || me.flow4d;

        if (active) {
            let dtSec = me.lastFrameMs === null ? 0 : Math.min(0.05, Math.max(0, (now - me.lastFrameMs) * 0.001));

            dtSec > 0 && me.advanceMotion(dtSec);
            me.lastFrameMs = now
        } else {
            me.lastFrameMs = null
        }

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

        SpherePlateDraw.drawSpherePlate({ctx, palette, plate: me.plates.sphere, state: me});
        me.screenSegments = BundlePlateDraw.drawBundlePlate({ctx, palette, plate: me.plates.bundle, state: me});
        PlateDraw.drawLegend({ctx, height, palette, presetId: me.presetId, width});
        ctx.restore();

        if (me.spin3d || me.flow4d || me.dragState) {
            me.animationId = requestAnimationFrame(me.renderLoop)
        }
    }

    /**
     * @summary Schedules a single `rAF` draw pass if the canvas context is ready and no frame is already queued.
     * @protected
     */
    requestRender() {
        let me = this;

        if (me.context && !me.isPaused && !me.animationId) {
            me.animationId = requestAnimationFrame(me.renderLoop)
        }
    }

    /**
     * @summary Resets the active preset, camera orbit, `SO(4)` rotations, and painted curves to canonical defaults.
     * @returns {Object}
     */
    resetPreset() {
        let me = this;

        me.set({
            flow4d   : false,
            paintMode: false,
            spin3d   : false
        });

        me.loadPreset(me.presetId);
        return me.getTelemetry()
    }

    /**
     * @summary Resumes rendering and draws an immediate refreshed frame.
     */
    resume() {
        let me = this;

        if (me.isPaused) {
            me.isPaused    = false;
            me.lastFrameMs = null;
            me.requestRender()
        }
    }

    /**
     * @summary Updates continuous slider angles (`psiDeg`, `thetaDeg`) and repaints.
     * @param {Object} data            Angle update payload.
     * @param {Number} [data.psiDeg]   4D left-isoclinic flow angle in degrees.
     * @param {Number} [data.thetaDeg] Base colatitude angle in degrees.
     * @returns {Object}
     */
    setAngles(data) {
        let me          = this,
            needBundle  = false,
            needSamples = false;

        if (Number.isFinite(data?.psiDeg)) {
            let nextPsi = HopfMath.clampPsi(data.psiDeg);

            if (Math.abs(nextPsi - me.psiDeg) > 1e-4) {
                me.psiDeg   = nextPsi;
                needSamples = true
            }
        }

        if (Number.isFinite(data?.thetaDeg)) {
            let nextTheta = HopfMath.clampTheta(data.thetaDeg);

            if (Math.abs(nextTheta - me.thetaDeg) > 1e-4) {
                me.thetaDeg = nextTheta;

                if (me.presetId === 'hopfLink' && me.linkPoints?.[1]) {
                    let sph = HopfMath.pointToSpherical(me.linkPoints[1]);

                    me.linkPoints[1] = HopfMath.sphericalToPoint({phi: sph.phi, theta: nextTheta * DEG})
                }

                needBundle = true
            }
        }

        if (needBundle) {
            me.rebuildBundle()
        } else if (needSamples) {
            me.rebuildSamples()
        }

        (needBundle || needSamples) && me.requestRender();
        return me.getTelemetry()
    }

    /**
     * @summary Updates motion, ghost torus, and `Paint S²` toggle options cleanly.
     * @param {Object} data               Toggle options payload.
     * @param {Boolean} [data.flow4d]     4D left-isoclinic flow flag.
     * @param {Boolean} [data.paintMode]  `Paint S²` interaction mode flag.
     * @param {Boolean} [data.showTorus]  Ghost Clifford torus mesh visibility flag.
     * @param {Boolean} [data.spin3d]     3D camera spin flag.
     * @returns {Object}
     */
    setOptions(data) {
        let me = this;

        if (!Neo.isObject(data)) {
            return me.getTelemetry()
        }

        let needSamples = false;

        if (typeof data.spin3d === 'boolean') {
            me.spin3d = data.spin3d
        }

        if (typeof data.flow4d === 'boolean') {
            me.flow4d = data.flow4d
        }

        if (typeof data.paintMode === 'boolean') {
            me.paintMode = data.paintMode
        }

        if (typeof data.showTorus === 'boolean' && me.options.showTorus !== data.showTorus) {
            me.options.showTorus = data.showTorus;
            needSamples          = true
        }

        me.lastFrameMs = null;
        needSamples && me.rebuildSamples();
        me.requestRender();
        return me.getTelemetry()
    }

    /**
     * @summary Applies resolved host CSS palette overrides and triggers an immediate repaint.
     * @param {Object} data Palette payload.
     */
    setPalette(data) {
        super.setPalette(data);
        this.requestRender()
    }

    /**
     * @summary Switches the active Hopf fibration preset by id.
     * @param {Object|String} data Preset id or `{preset}`.
     * @returns {Object}
     */
    setPreset(data) {
        let id = Neo.isObject(data) ? data.preset : data;

        id && this.loadPreset(id);
        return this.getTelemetry()
    }

    /**
     * @summary Updates cached count of total user-painted `S²` fibers.
     * @protected
     */
    syncPaintedCount() {
        let me    = this,
            total = 0;

        for (let i = 0; i < me.paintedStrokes.length; i++) {
            total += me.paintedStrokes[i].points.length
        }

        me.paintedCount = total
    }

    /**
     * @summary Processes forwarded pointer reports immediately, updating drags, leave cleanup, and cross-plate hover.
     * @param {Object} data Pointer state payload.
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.set({
                activeStroke: null,
                dragState   : null,
                hoverFiberId: null,
                hoverPlate  : null
            });
            me.requestRender();
            return
        }

        if (!data.down && !data.up && !data.click && !data.wheel && (me.mouse.pressedButtons & 1) && me.dragState) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            if (me.dragState && !data.up && !data.click) {
                me.set({
                    activeStroke: null,
                    dragState   : null
                })
            }

            let prevHover = me.hoverFiberId,
                plate     = PlateDraw.hitTestPlate({plates: me.plates, x: me.mouse.x, y: me.mouse.y}),
                nextHover = null;

            me.hoverPlate = plate;

            if (plate === 'sphere') {
                let hit = SpherePlateDraw.hitTestFiberDot({plate: me.plates.sphere, state: me, x: me.mouse.x, y: me.mouse.y});

                nextHover = hit ? hit.fiber.id : null
            } else if (plate === 'bundle') {
                nextHover = BundlePlateDraw.hitTestFiberSegment({segments: me.screenSegments, x: me.mouse.x, y: me.mouse.y})
            }

            if (nextHover !== prevHover) {
                me.hoverFiberId = nextHover;
                me.requestRender()
            }
        }
    }

    /**
     * @summary Resizes the backing OffscreenCanvas at full `devicePixelRatio` resolution, refreshes plate bounds, and repaints.
     * @param {Object} size `{devicePixelRatio, height, width}`.
     */
    updateSize(size) {
        let me  = this,
            dpr = Math.max(1, Math.min(3, size.devicePixelRatio || 1));

        me.set({
            canvasSize: {...size, devicePixelRatio: dpr},
            plates    : PlateDraw.computePlates(size.width, size.height)
        });

        if (me.context) {
            me.context.canvas.width  = Math.max(1, Math.round(size.width * dpr));
            me.context.canvas.height = Math.max(1, Math.round(size.height * dpr));
            me.requestRender()
        }
    }
}

export default Neo.setupClass(Renderer);
