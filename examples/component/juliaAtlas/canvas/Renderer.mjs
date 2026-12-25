import CanvasBase      from '../../../../src/canvas/Base.mjs';
import ComplexDynamics from '../ComplexDynamics.mjs';

const
    DEFAULT_MANDELBROT_VIEW = Object.freeze({cx: -0.55, cy: 0, scale: 3.1}),
    DEFAULT_JULIA_VIEW      = Object.freeze({cx: 0, cy: 0, scale: 3.3}),
    DEFAULT_LANDMARK        = ComplexDynamics.getLandmark('rabbit'),
    MAX_SCALE               = 8,
    MIN_SCALE               = 1e-11,
    REFINE_ROWS_PER_FRAME   = 44;

/**
 * @summary OffscreenCanvas 2D CanvasWorker renderer for the Dual Mandelbrot–Julia Parameter–Dynamical Atlas.
 *
 * Splits a single `OffscreenCanvas` into a coupled left Mandelbrot parameter plane (`c`) and right Julia
 * dynamical plane (`z`). Caches the Mandelbrot `ImageData` buffer across parameter scrubs, renders the Julia
 * plane with two-tier progressive refinement (coarse interactive pass while scrubbing or walking `∂M`, then
 * crisp `1x1` progressive scanline refinement when settled), supports independent double-precision zoom and
 * Shift-drag pan per plane, and overlays both the critical orbit (`0 -> c -> ...`) and a movable probe orbit
 * (`z_0 -> f_c(z_0) -> ...`).
 *
 * @class Neo.examples.component.juliaAtlas.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends CanvasBase {
    /**
     * Fallback theme colors used before host CSS variables arrive from `SharedCanvas`.
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            accent : '#c5a2fa',
            bg     : '#100d0a',
            brand  : '#f79d64',
            ink    : '#f3ede7',
            muted  : '#a8a098',
            seam   : '#544e48',
            surface: 'rgba(16, 13, 10, 0.78)'
        },
        light: {
            accent : '#7747b0',
            bg     : '#fdf9f6',
            brand  : '#b86120',
            ink    : '#201c18',
            muted  : '#6a635c',
            seam   : '#bdb4ad',
            surface: 'rgba(253, 249, 246, 0.84)'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getSnapshot',
                'initGraph',
                'pause',
                'resetViews',
                'resume',
                'setAtlasState',
                'setPalette',
                'setTheme',
                'updateMouseState',
                'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {String} theme='dark'
         * @reactive
         */
        theme: 'dark'
    }

    /**
     * Plane currently targeted by an active pointer drag (`'mandelbrot'` or `'julia'`).
     * @member {String|null} activePane=null
     * @protected
     */
    activePane = null
    /**
     * Imaginary component of the active Julia parameter `c`.
     * @member {Number} ci
     */
    ci = DEFAULT_LANDMARK.ci
    /**
     * Real component of the active Julia parameter `c`.
     * @member {Number} cr
     */
    cr = DEFAULT_LANDMARK.cr
    /**
     * Active drag interaction mode (`'pick'`, `'pan'`, or `null`).
     * @member {String|null} dragMode=null
     * @protected
     */
    dragMode = null
    /**
     * Total frames drawn since initialization.
     * @member {Number} frameCount=0
     */
    frameCount = 0
    /**
     * Cached `ImageData` for the right Julia dynamical plane.
     * @member {ImageData|null} juliaBuffer=null
     * @protected
     */
    juliaBuffer = null
    /**
     * True when the Julia plane needs a fresh coarse pass.
     * @member {Boolean} juliaDirty=true
     * @protected
     */
    juliaDirty = true
    /**
     * Current scanline row during progressive `1x1` Julia refinement.
     * @member {Number} juliaRefineRow=0
     * @protected
     */
    juliaRefineRow = 0
    /**
     * True while progressive `1x1` Julia refinement is still running.
     * @member {Boolean} juliaRefining=false
     * @protected
     */
    juliaRefining = false
    /**
     * Viewport center and span for the right Julia dynamical plane.
     * @member {Object} juliaView
     */
    juliaView = {...DEFAULT_JULIA_VIEW}
    /**
     * Cached `ImageData` for the left Mandelbrot parameter plane.
     * @member {ImageData|null} mandelbrotBuffer=null
     * @protected
     */
    mandelbrotBuffer = null
    /**
     * True when the Mandelbrot plane must be recomputed.
     * @member {Boolean} mandelbrotDirty=true
     * @protected
     */
    mandelbrotDirty = true
    /**
     * Current scanline row during progressive `1x1` Mandelbrot refinement.
     * @member {Number} mandelbrotRefineRow=0
     * @protected
     */
    mandelbrotRefineRow = 0
    /**
     * True while progressive `1x1` Mandelbrot refinement is still running.
     * @member {Boolean} mandelbrotRefining=false
     * @protected
     */
    mandelbrotRefining = false
    /**
     * Total Mandelbrot coarse-pass renders performed (tracks cache hits across `c` scrubs).
     * @member {Number} mandelbrotRenders=0
     */
    mandelbrotRenders = 0
    /**
     * Viewport center and span for the left Mandelbrot parameter plane.
     * @member {Object} mandelbrotView
     */
    mandelbrotView = {...DEFAULT_MANDELBROT_VIEW}
    /**
     * Maximum escape-time iteration count per pixel.
     * @member {Number} maxIter=180
     */
    maxIter = 180
    /**
     * True when vector overlays need a repaint.
     * @member {Boolean} overlayDirty=true
     * @protected
     */
    overlayDirty = true
    /**
     * Active architectural palette slug (`'campanile'`, `'blueprint'`, or `'ink'`).
     * @member {String} paletteName='campanile'
     */
    paletteName = 'campanile'
    /**
     * Imaginary component of the movable dynamical probe seed `z_0`.
     * @member {Number} probeZi=0.32
     */
    probeZi = 0.32
    /**
     * Real component of the movable dynamical probe seed `z_0`.
     * @member {Number} probeZr=0.28
     */
    probeZr = 0.28
    /**
     * True to blend distance-estimated boundary filaments.
     * @member {Boolean} showDistance=true
     */
    showDistance = true
    /**
     * True to draw the critical orbit of `0` and the probe orbit of `z_0`.
     * @member {Boolean} showOrbits=true
     */
    showOrbits = true
    /**
     * Current radian phase along the cardioid boundary tour.
     * @member {Number} walkAngle=1.22
     */
    walkAngle = 1.22
    /**
     * True while Boundary Walk mode animates `c` along `∂M`.
     * @member {Boolean} walking=false
     */
    walking = false

    /**
     * @summary Clears all pixel buffers and interaction flags only when `super.clearGraph` accepts ownership release.
     * @param {Object} [data] Optional canvas/window guard payload
     */
    clearGraph(data) {
        let me          = this,
            animationId = me.animationId;

        super.clearGraph(data);

        if (me.context || me.canvas || me.canvasId || me.windowId) {
            return
        }

        if (animationId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(animationId)
        }

        me.set({
            activePane         : null,
            dragMode           : null,
            juliaBuffer        : null,
            juliaDirty         : true,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            mandelbrotBuffer   : null,
            mandelbrotDirty    : true,
            mandelbrotRefineRow: 0,
            mandelbrotRefining : false,
            overlayDirty       : true,
            walking            : false
        })
    }

    /**
     * @summary Projects a complex number `(re, im)` into canvas CSS pixel coordinates for the given pane.
     * @param {Object} data      Projection inputs
     * @param {Number} data.im   Imaginary component
     * @param {String} data.pane `'mandelbrot'` or `'julia'`
     * @param {Number} data.re   Real component
     * @returns {{x: Number, y: Number}}
     */
    complexToScreen(data) {
        let me     = this,
            pane   = data.pane === 'mandelbrot' ? 'mandelbrot' : 'julia',
            rect   = me.getPaneRect(pane),
            view   = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            minDim = Math.max(1, Math.min(rect.width, rect.height)),
            pxUnit = view.scale / minDim;

        return {
            x: rect.x + rect.width * 0.5 + (data.re - view.cx) / pxUnit,
            y: rect.y + rect.height * 0.5 - (data.im - view.cy) / pxUnit
        }
    }

    /**
     * @summary Draws one orbit polyline with a start anchor and vertex beads clipped to the Julia pane.
     * @param {Object} data       Overlay draw inputs
     * @param {String} data.color Stroke and marker color
     * @param {Object} data.ctx   2D rendering context
     * @param {Object} data.orbit Result of `ComplexDynamics.traceOrbit`
     * @param {Object} data.rect  Clip rectangle for the Julia pane
     * @protected
     */
    drawOrbit(data) {
        let me                        = this,
            {color, ctx, orbit, rect} = data,
            points                    = orbit.points,
            count                     = Math.min(points.length, 40),
            i                         = 0,
            pt;

        if (count < 2) {
            return
        }

        ctx.save();
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.width, rect.height);
        ctx.clip();

        ctx.strokeStyle = color;
        ctx.lineWidth   = 1.35;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();

        for (; i < count; i++) {
            pt = me.complexToScreen({im: points[i].i, pane: 'julia', re: points[i].r});

            if (i === 0) {
                ctx.moveTo(pt.x, pt.y)
            } else {
                ctx.lineTo(pt.x, pt.y)
            }
        }

        ctx.stroke();
        ctx.fillStyle   = color;
        ctx.globalAlpha = 0.95;

        for (i = 0; i < Math.min(count, 16); i++) {
            pt = me.complexToScreen({im: points[i].i, pane: 'julia', re: points[i].r});
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, i === 0 ? 4.2 : 2.3, 0, Math.PI * 2);
            ctx.fill()
        }

        ctx.restore()
    }

    /**
     * @summary Renders crisp vector seams, landmark pins, active `c` crosshair, and dynamical orbits.
     * @param {Object} ctx 2D rendering context
     * @protected
     */
    drawOverlays(ctx) {
        let me     = this,
            colors = me.getColors() || Renderer.colors.dark,
            mRect  = me.getPaneRect('mandelbrot'),
            jRect  = me.getPaneRect('julia'),
            splitX = mRect.width,
            height = me.canvasSize?.height || 0,
            pt, cPt, i, angle, bPt, critOrbit, probeOrbit;

        ctx.save();
        ctx.fillStyle = colors.seam;
        ctx.fillRect(splitX, 0, 2, height);

        if (me.walking) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(mRect.x, mRect.y, mRect.width, mRect.height);
            ctx.clip();
            ctx.strokeStyle = colors.brand;
            ctx.globalAlpha = 0.45;
            ctx.lineWidth   = 1.1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();

            for (i = 0; i <= 96; i++) {
                angle = (i / 96) * Math.PI * 2;
                bPt   = ComplexDynamics.boundaryPoint({angle, offset: 0});
                pt    = me.complexToScreen({im: bPt.ci, pane: 'mandelbrot', re: bPt.cr});
                i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
            }

            ctx.stroke();
            ctx.restore()
        }

        ctx.save();
        ctx.beginPath();
        ctx.rect(mRect.x, mRect.y, mRect.width, mRect.height);
        ctx.clip();

        for (const lm of ComplexDynamics.landmarks) {
            pt = me.complexToScreen({im: lm.ci, pane: 'mandelbrot', re: lm.cr});
            ctx.fillStyle   = colors.ink;
            ctx.globalAlpha = 0.45;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
            ctx.fill()
        }

        cPt             = me.complexToScreen({im: me.ci, pane: 'mandelbrot', re: me.cr});
        ctx.globalAlpha = 1;
        ctx.strokeStyle = colors.brand;
        ctx.lineWidth   = 1.6;
        ctx.beginPath();
        ctx.arc(cPt.x, cPt.y, 7.5, 0, Math.PI * 2);
        ctx.moveTo(cPt.x - 13, cPt.y);
        ctx.lineTo(cPt.x - 4, cPt.y);
        ctx.moveTo(cPt.x + 4, cPt.y);
        ctx.lineTo(cPt.x + 13, cPt.y);
        ctx.moveTo(cPt.x, cPt.y - 13);
        ctx.lineTo(cPt.x, cPt.y - 4);
        ctx.moveTo(cPt.x, cPt.y + 4);
        ctx.lineTo(cPt.x, cPt.y + 13);
        ctx.stroke();
        ctx.restore();

        if (me.showOrbits) {
            critOrbit  = ComplexDynamics.traceOrbit({ci: me.ci, cr: me.cr, maxSteps: 48, zi: 0, zr: 0});
            probeOrbit = ComplexDynamics.traceOrbit({ci: me.ci, cr: me.cr, maxSteps: 48, zi: me.probeZi, zr: me.probeZr});
            me.drawOrbit({color: colors.brand, ctx, orbit: critOrbit, rect: jRect});
            me.drawOrbit({color: colors.accent, ctx, orbit: probeOrbit, rect: jRect})
        }

        me.drawPaneBadge({ctx, label: 'M · PARAMETER PLANE (c)', rect: mRect});
        me.drawPaneBadge({ctx, label: 'Jc · DYNAMICAL PLANE (z)', rect: jRect});
        ctx.restore()
    }

    /**
     * @summary Draws a compact corner label badge inside a pane.
     * @param {Object} data       Badge options
     * @param {Object} data.ctx   2D rendering context
     * @param {String} data.label Display caption
     * @param {Object} data.rect  Pane rectangle
     * @protected
     */
    drawPaneBadge(data) {
        let me                 = this,
            {ctx, label, rect} = data,
            colors             = me.getColors() || Renderer.colors.dark,
            padX               = 10,
            boxW               = Math.min(rect.width - 20, label.length * 6.8 + padX * 2);

        if (rect.width < 90 || rect.height < 48) {
            return
        }

        ctx.save();
        ctx.fillStyle   = colors.surface;
        ctx.strokeStyle = colors.seam;
        ctx.lineWidth   = 1;
        ctx.fillRect(rect.x + 12, rect.y + 12, boxW, 24);
        ctx.strokeRect(rect.x + 12.5, rect.y + 12.5, boxW - 1, 23);
        ctx.fillStyle    = colors.ink;
        ctx.font         = '600 11px "JetBrains Mono", ui-monospace, monospace';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, rect.x + 12 + padX, rect.y + 24.5);
        ctx.restore()
    }

    /**
     * @summary Fills a slice of pixels in a pane `ImageData` buffer using block stride `step`.
     * @param {Object}    data          Fill inputs
     * @param {ImageData} data.buffer   Target pixel buffer
     * @param {Number}    data.endRow   Exclusive end row
     * @param {String}    data.pane     `'mandelbrot'` or `'julia'`
     * @param {Number}    data.startRow Inclusive start row
     * @param {Number}    data.step     Block stride (`1` = full crisp pass, `3` = interactive pass)
     * @protected
     */
    fillPlaneRows(data) {
        let me                                                  = this,
            {buffer, endRow, pane, startRow, step}              = data,
            isMandelbrot                                        = pane === 'mandelbrot',
            rect                                                = me.getPaneRect(pane),
            view                                                = isMandelbrot ? me.mandelbrotView : me.juliaView,
            width                                               = buffer.width,
            height                                              = buffer.height,
            pixels                                              = buffer.data,
            minDim                                              = Math.max(1, Math.min(rect.width, rect.height)),
            pxUnit                                              = view.scale / minDim,
            halfW                                               = width * 0.5,
            halfH                                               = height * 0.5,
            {ci, cr, maxIter, paletteName, showDistance, theme} = me,
            py, px, im, re, res, rgb, by, bx, dy, dx, offset;

        for (py = startRow; py < endRow; py += step) {
            im = view.cy - (py - halfH) * pxUnit;

            for (px = 0; px < width; px += step) {
                re  = view.cx + (px - halfW) * pxUnit;
                res = ComplexDynamics.iterateQuadratic(isMandelbrot
                    ? {ci: im, cr: re, isMandelbrot: true, maxIter, zi: 0, zr: 0}
                    : {ci, cr, isMandelbrot: false, maxIter, zi: im, zr: re}
                );
                rgb = ComplexDynamics.sampleColor({
                    dist      : res.dist,
                    escaped   : res.escaped,
                    palette   : paletteName,
                    pixelScale: pxUnit,
                    showDistance,
                    smooth    : res.smooth,
                    theme
                });

                for (dy = 0; dy < step && py + dy < endRow; dy++) {
                    by = (py + dy) * width;

                    for (dx = 0; dx < step && px + dx < width; dx++) {
                        bx             = by + px + dx;
                        offset         = bx * 4;
                        pixels[offset]     = rgb[0];
                        pixels[offset + 1] = rgb[1];
                        pixels[offset + 2] = rgb[2];
                        pixels[offset + 3] = 255
                    }
                }
            }
        }
    }

    /**
     * @summary Returns the pixel rectangle `{height, width, x, y}` for `'mandelbrot'` or `'julia'`.
     * @param {String} pane `'mandelbrot'` or `'julia'`
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     */
    getPaneRect(pane) {
        let me     = this,
            width  = Math.max(2, Math.floor(me.canvasSize?.width || 0)),
            height = Math.max(2, Math.floor(me.canvasSize?.height || 0)),
            splitX = Math.max(1, Math.floor(width / 2) - 1);

        if (pane === 'mandelbrot') {
            return {height, width: splitX, x: 0, y: 0}
        }

        return {height, width: Math.max(1, width - splitX - 2), x: splitX + 2, y: 0}
    }

    /**
     * @summary Returns live mathematical and renderer telemetry for the App Worker HUD.
     * @returns {Object}
     */
    getSnapshot() {
        let me         = this,
            classified = ComplexDynamics.classifyParameter({ci: me.ci, cr: me.cr, maxIter: me.maxIter}),
            probeOrbit = ComplexDynamics.traceOrbit({ci: me.ci, cr: me.cr, maxSteps: 64, zi: me.probeZi, zr: me.probeZr});

        return {
            ci                : me.ci,
            classification    : classified.summary,
            connected         : classified.connected,
            cr                : me.cr,
            frameCount        : me.frameCount,
            juliaRefining     : me.juliaRefining,
            juliaZoom         : DEFAULT_JULIA_VIEW.scale / me.juliaView.scale,
            mandelbrotRefining: me.mandelbrotRefining,
            mandelbrotRenders : me.mandelbrotRenders,
            mandelbrotZoom    : DEFAULT_MANDELBROT_VIEW.scale / me.mandelbrotView.scale,
            maxIter           : me.maxIter,
            palette           : me.paletteName,
            period            : classified.period,
            probeBounded      : probeOrbit.bounded,
            probeEscapeStep   : probeOrbit.escapeStep,
            probeZi           : me.probeZi,
            probeZr           : me.probeZr,
            region            : classified.region,
            showDistance      : me.showDistance,
            showOrbits        : me.showOrbits,
            walking           : me.walking
        }
    }

    /**
     * @summary Returns which plane contains horizontal canvas coordinate `x`.
     * @param {Number} x Canvas-relative horizontal pixel coordinate
     * @returns {String}
     */
    hitTestPane(x) {
        let mRect = this.getPaneRect('mandelbrot');
        return x <= mRect.width ? 'mandelbrot' : 'julia'
    }

    /**
     * @summary Starts a parameter pick, orbit probe, or Shift/secondary-button pan gesture.
     * @param {Object} data Forwarded mouse down payload
     */
    onMouseDown(data) {
        let me    = this,
            pane  = me.hitTestPane(data.x ?? 0),
            isPan = Boolean(data.shiftKey || data.button === 1 || data.button === 2),
            pt;

        me.set({
            activePane: pane,
            dragMode  : isPan ? 'pan' : 'pick'
        });

        if (!isPan) {
            pt = me.screenToComplex({pane, x: data.x ?? 0, y: data.y ?? 0});

            if (pane === 'mandelbrot') {
                me.set({
                    ci           : pt.im,
                    cr           : pt.re,
                    juliaDirty   : true,
                    juliaRefining: false,
                    overlayDirty : true,
                    walking      : false
                })
            } else {
                me.set({
                    overlayDirty: true,
                    probeZi     : pt.im,
                    probeZr     : pt.re
                })
            }

            me.scheduleFrame()
        }
    }

    /**
     * @summary Completes the active drag gesture and triggers crisp `1x1` refinement on the affected plane.
     * @param {Object} data Forwarded mouse up payload
     */
    onMouseUp(data) {
        let me             = this,
            wasJuliaUpdate = (me.dragMode === 'pick' && me.activePane === 'mandelbrot') ||
                (me.dragMode === 'pan' && me.activePane === 'julia'),
            wasMandelbrotPan = me.dragMode === 'pan' && me.activePane === 'mandelbrot',
            updates          = {
                activePane: null,
                dragMode  : null
            };

        if (wasJuliaUpdate) {
            updates.juliaRefineRow = 0;
            updates.juliaRefining  = true
        }

        if (wasMandelbrotPan) {
            updates.mandelbrotRefineRow = 0;
            updates.mandelbrotRefining  = true
        }

        me.set(updates);

        if (wasJuliaUpdate || wasMandelbrotPan) {
            me.scheduleFrame()
        }
    }

    /**
     * @summary Zooms the plane under the pointer while holding the complex coordinate at `(x, y)` invariant.
     * @param {Object} data Forwarded wheel event payload
     */
    onWheel(data) {
        let me       = this,
            x        = data.x ?? 0,
            y        = data.y ?? 0,
            pane     = me.hitTestPane(x),
            rect     = me.getPaneRect(pane),
            view     = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            delta    = Math.max(-120, Math.min(120, data.wheel?.deltaY ?? 0)),
            factor   = Math.exp(delta * 0.0022),
            anchor   = me.screenToComplex({pane, x, y}),
            newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * factor)),
            minDim   = Math.max(1, Math.min(rect.width, rect.height)),
            pxUnit   = newScale / minDim;

        view.scale = newScale;
        view.cx    = anchor.re - (x - (rect.x + rect.width * 0.5)) * pxUnit;
        view.cy    = anchor.im + (y - (rect.y + rect.height * 0.5)) * pxUnit;

        if (pane === 'mandelbrot') {
            me.set({
                mandelbrotDirty    : true,
                mandelbrotRefineRow: 0,
                mandelbrotRefining : false
            })
        } else {
            me.set({
                juliaDirty    : true,
                juliaRefineRow: 0,
                juliaRefining : false
            })
        }

        me.overlayDirty = true;
        me.scheduleFrame()
    }

    /**
     * @summary Pauses rendering and cancels any queued animation frame so a subsequent resume never spawns a second loop.
     */
    pause() {
        let me = this;

        if (me.animationId && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(me.animationId);
            me.animationId = null
        }

        super.pause()
    }

    /**
     * @summary Advances one animation frame and schedules another only while work or Boundary Walk remains active.
     */
    render() {
        let me = this;

        me.animationId = null;

        if (!me.canRender) {
            return
        }

        me.renderFrame();

        if (me.walking || me.mandelbrotDirty || me.mandelbrotRefining || me.juliaDirty || me.juliaRefining || me.overlayDirty) {
            me.scheduleFrame()
        }
    }

    /**
     * @summary Executes one deterministic render pass (progressive Mandelbrot cache, progressive Julia fill, and vector overlays).
     */
    renderFrame() {
        let me    = this,
            ctx   = me.context,
            mRect = me.getPaneRect('mandelbrot'),
            jRect = me.getPaneRect('julia'),
            bPt, stride, endRow;

        if (!ctx || !me.mandelbrotBuffer || !me.juliaBuffer) {
            return
        }

        if (me.walking) {
            me.walkAngle = (me.walkAngle + 0.012) % (Math.PI * 2);
            bPt          = ComplexDynamics.boundaryPoint({angle: me.walkAngle, offset: 0.01});
            me.set({
                ci           : bPt.ci,
                cr           : bPt.cr,
                juliaDirty   : true,
                juliaRefining: false,
                overlayDirty : true
            })
        }

        if (me.mandelbrotDirty) {
            stride = me.dragMode ? 3 : 2;
            me.fillPlaneRows({
                buffer  : me.mandelbrotBuffer,
                endRow  : me.mandelbrotBuffer.height,
                pane    : 'mandelbrot',
                startRow: 0,
                step    : stride
            });
            me.mandelbrotRenders++;
            me.set({
                mandelbrotDirty    : false,
                mandelbrotRefineRow: 0,
                mandelbrotRefining : !me.dragMode,
                overlayDirty       : true
            })
        } else if (me.mandelbrotRefining) {
            endRow = Math.min(me.mandelbrotBuffer.height, me.mandelbrotRefineRow + REFINE_ROWS_PER_FRAME);
            me.fillPlaneRows({
                buffer  : me.mandelbrotBuffer,
                endRow,
                pane    : 'mandelbrot',
                startRow: me.mandelbrotRefineRow,
                step    : 1
            });
            me.set({
                mandelbrotRefineRow: endRow,
                mandelbrotRefining : endRow < me.mandelbrotBuffer.height,
                overlayDirty       : true
            })
        }

        if (me.juliaDirty) {
            stride = (me.walking || me.dragMode) ? 3 : 2;
            me.fillPlaneRows({
                buffer  : me.juliaBuffer,
                endRow  : me.juliaBuffer.height,
                pane    : 'julia',
                startRow: 0,
                step    : stride
            });
            me.set({
                juliaDirty    : false,
                juliaRefineRow: 0,
                juliaRefining : !me.walking && !me.dragMode,
                overlayDirty  : true
            })
        } else if (me.juliaRefining) {
            endRow = Math.min(me.juliaBuffer.height, me.juliaRefineRow + REFINE_ROWS_PER_FRAME);
            me.fillPlaneRows({
                buffer  : me.juliaBuffer,
                endRow,
                pane    : 'julia',
                startRow: me.juliaRefineRow,
                step    : 1
            });
            me.set({
                juliaRefineRow: endRow,
                juliaRefining : endRow < me.juliaBuffer.height,
                overlayDirty  : true
            })
        }

        if (me.overlayDirty) {
            ctx.putImageData(me.mandelbrotBuffer, mRect.x, mRect.y);
            ctx.putImageData(me.juliaBuffer, jRect.x, jRect.y);
            me.drawOverlays(ctx);
            me.overlayDirty = false;
            me.frameCount++
        }
    }

    /**
     * @summary Resets both complex planes to their default framing.
     */
    resetViews() {
        let me = this;

        me.set({
            juliaDirty         : true,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            juliaView          : {...DEFAULT_JULIA_VIEW},
            mandelbrotDirty    : true,
            mandelbrotRefineRow: 0,
            mandelbrotRefining : false,
            mandelbrotView     : {...DEFAULT_MANDELBROT_VIEW},
            overlayDirty       : true
        });
        me.scheduleFrame()
    }

    /**
     * @summary Resumes rendering via `scheduleFrame` so at most one animation loop is active.
     */
    resume() {
        let me = this;

        if (me.isPaused) {
            me.isPaused = false;
            me.scheduleFrame()
        }
    }

    /**
     * @summary Schedules one `requestAnimationFrame` tick if none is queued.
     * @protected
     */
    scheduleFrame() {
        let me = this;

        if (!me.animationId && me.canRender && typeof requestAnimationFrame === 'function') {
            me.animationId = requestAnimationFrame(me.renderLoop)
        }
    }

    /**
     * @summary Maps canvas CSS pixel coordinates `(x, y)` in a pane to complex coordinates `(re, im)`.
     * @param {Object} data      Inverse projection inputs
     * @param {String} data.pane `'mandelbrot'` or `'julia'`
     * @param {Number} data.x    Canvas-relative horizontal coordinate
     * @param {Number} data.y    Canvas-relative vertical coordinate
     * @returns {{im: Number, re: Number}}
     */
    screenToComplex(data) {
        let me     = this,
            pane   = data.pane === 'mandelbrot' ? 'mandelbrot' : 'julia',
            rect   = me.getPaneRect(pane),
            view   = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            minDim = Math.max(1, Math.min(rect.width, rect.height)),
            pxUnit = view.scale / minDim;

        return {
            im: view.cy - (data.y - (rect.y + rect.height * 0.5)) * pxUnit,
            re: view.cx + (data.x - (rect.x + rect.width * 0.5)) * pxUnit
        }
    }

    /**
     * @summary Applies interactive state updates sent from the App Worker controller.
     * @param {Object}  [data={}]            Atlas state delta
     * @param {Number}  [data.ci]            Imaginary component of `c`
     * @param {Number}  [data.cr]            Real component of `c`
     * @param {Number}  [data.maxIter]       Iteration ceiling
     * @param {String}  [data.palette]       Palette slug
     * @param {Number}  [data.probeZi]       Probe seed imaginary part
     * @param {Number}  [data.probeZr]       Probe seed real part
     * @param {Boolean} [data.showDistance]  Toggle distance filaments
     * @param {Boolean} [data.showOrbits]    Toggle orbit overlays
     * @param {Boolean} [data.walking]       Toggle Boundary Walk animation
     */
    setAtlasState(data={}) {
        let me      = this,
            mDirty  = false,
            jDirty  = false,
            updates = {};

        if (Number.isFinite(data.cr) && data.cr !== me.cr) {
            updates.cr = data.cr;
            jDirty     = true
        }

        if (Number.isFinite(data.ci) && data.ci !== me.ci) {
            updates.ci = data.ci;
            jDirty     = true
        }

        if (Number.isFinite(data.maxIter) && data.maxIter !== me.maxIter) {
            updates.maxIter = Math.max(32, Math.min(512, Math.round(data.maxIter)));
            mDirty          = true;
            jDirty          = true
        }

        if (data.palette && data.palette !== me.paletteName) {
            updates.paletteName = data.palette;
            mDirty              = true;
            jDirty              = true
        }

        if (typeof data.showDistance === 'boolean' && data.showDistance !== me.showDistance) {
            updates.showDistance = data.showDistance;
            mDirty               = true;
            jDirty               = true
        }

        if (typeof data.showOrbits === 'boolean' && data.showOrbits !== me.showOrbits) {
            updates.showOrbits = data.showOrbits
        }

        if (Number.isFinite(data.probeZr)) {
            updates.probeZr = data.probeZr
        }

        if (Number.isFinite(data.probeZi)) {
            updates.probeZi = data.probeZi
        }

        if (typeof data.walking === 'boolean' && data.walking !== me.walking) {
            updates.walking = data.walking;

            if (!data.walking) {
                updates.juliaRefineRow = 0;
                updates.juliaRefining  = true
            }
        }

        if (mDirty) {
            updates.mandelbrotDirty     = true;
            updates.mandelbrotRefineRow = 0;
            updates.mandelbrotRefining  = false
        }

        if (jDirty) {
            updates.juliaDirty     = true;
            updates.juliaRefineRow = 0;
            updates.juliaRefining  = false
        }

        updates.overlayDirty = true;
        me.set(updates);
        me.scheduleFrame()
    }

    /**
     * @summary Tracks continuous pointer drag for parameter scrubbing, orbit probing, and plane panning.
     * @param {Object} data Forwarded mouse payload
     */
    updateMouseState(data) {
        let me = this,
            pane, rect, view, minDim, pxUnit, pt;

        super.updateMouseState(data);

        if (data.leave) {
            if (me.dragMode) {
                me.onMouseUp(data)
            }
            return
        }

        if (!me.dragMode || !me.activePane || !(me.mouse.pressedButtons & 7)) {
            return
        }

        if (data.down || data.up) {
            return
        }

        pane = me.activePane;

        if (me.dragMode === 'pan') {
            rect    = me.getPaneRect(pane);
            view    = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView;
            minDim  = Math.max(1, Math.min(rect.width, rect.height));
            pxUnit  = view.scale / minDim;
            view.cx -= me.mouse.dx * pxUnit;
            view.cy += me.mouse.dy * pxUnit;

            if (pane === 'mandelbrot') {
                me.set({
                    mandelbrotDirty    : true,
                    mandelbrotRefineRow: 0,
                    mandelbrotRefining : false
                })
            } else {
                me.set({
                    juliaDirty   : true,
                    juliaRefining: false
                })
            }

            me.overlayDirty = true;
            me.scheduleFrame();
            return
        }

        pt = me.screenToComplex({pane, x: me.mouse.x, y: me.mouse.y});

        if (pane === 'mandelbrot') {
            me.set({
                ci           : pt.im,
                cr           : pt.re,
                juliaDirty   : true,
                juliaRefining: false,
                overlayDirty : true,
                walking      : false
            })
        } else {
            me.set({
                overlayDirty: true,
                probeZi     : pt.im,
                probeZr     : pt.re
            })
        }

        me.scheduleFrame()
    }

    /**
     * @summary Reallocates per-pane `ImageData` buffers on resize, theme change, or palette override.
     * @param {Number} width  Canvas width in CSS pixels
     * @param {Number} height Canvas height in CSS pixels
     * @protected
     */
    updateResources(width, height) {
        let me    = this,
            ctx   = me.context,
            mRect = me.getPaneRect('mandelbrot'),
            jRect = me.getPaneRect('julia');

        if (!ctx || width < 4 || height < 4) {
            return
        }

        if (!me.mandelbrotBuffer || me.mandelbrotBuffer.width !== mRect.width || me.mandelbrotBuffer.height !== mRect.height) {
            me.mandelbrotBuffer = ctx.createImageData(mRect.width, mRect.height)
        }

        if (!me.juliaBuffer || me.juliaBuffer.width !== jRect.width || me.juliaBuffer.height !== jRect.height) {
            me.juliaBuffer = ctx.createImageData(jRect.width, jRect.height)
        }

        me.set({
            juliaDirty         : true,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            mandelbrotDirty    : true,
            mandelbrotRefineRow: 0,
            mandelbrotRefining : false,
            overlayDirty       : true
        });
        me.scheduleFrame()
    }
}

export default Neo.setupClass(Renderer);
