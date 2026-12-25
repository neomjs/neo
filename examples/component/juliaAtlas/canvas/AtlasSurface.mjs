import CanvasBase      from '../../../../src/canvas/Base.mjs';
import ComplexDynamics from '../ComplexDynamics.mjs';

const
    DEFAULT_JULIA_VIEW      = Object.freeze({cx: 0, cy: 0, scale: 3.3}),
    DEFAULT_MANDELBROT_VIEW = Object.freeze({cx: -0.55, cy: 0, scale: 3.1}),
    MAX_SCALE               = 8,
    MIN_SCALE               = 1e-11,
    REFINE_ROWS_PER_FRAME   = 44,
    VALID_MODES             = new Set(['split', 'mandelbrot', 'julia']);

/**
 * @summary One transferred `OffscreenCanvas` surface for the Dual Mandelbrot–Julia CanvasWorker renderer.
 *
 * Manages per-surface pixel caches (`mandelbrotBuffer`, `juliaBuffer`), independent per-plane zoom and pan,
 * progressive `coarse -> 1x1` scanline refinement, and vector overlays in `'split'`, `'mandelbrot'`, or
 * `'julia'` mode. Reads shared mathematical parameters (`cr`, `ci`, `maxIter`, `paletteName`, `showDistance`,
 * `showOrbits`, `walking`, `probeZr`, `probeZi`, `hoverScrub`) from the session owned by {@link #ownerRenderer}
 * so Mandelbrot drags or hover scrubs in Window A immediately drive a detached Julia surface in Window B inside
 * the same CanvasWorker frame.
 *
 * @class Neo.examples.component.juliaAtlas.canvas.AtlasSurface
 * @extends Neo.canvas.Base
 */
class AtlasSurface extends CanvasBase {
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
         * @member {String} className='Neo.examples.component.juliaAtlas.canvas.AtlasSurface'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.canvas.AtlasSurface',
        /**
         * Active surface layout mode: `'split'` (50/50 M + J), `'mandelbrot'` (full M), or `'julia'` (full J).
         * @member {String} mode_='split'
         * @reactive
         */
        mode_: 'split',
        /**
         * Singleton `Renderer` owning shared session math state and multi-surface fanout.
         * @member {Neo.examples.component.juliaAtlas.Renderer|null} ownerRenderer=null
         */
        ownerRenderer: null,
        /**
         * Logical session key scoping shared math state across coupled windows.
         * @member {String} sessionId='default'
         */
        sessionId: 'default',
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
     * True when `animationId` holds a SharedWorker `setTimeout` handle rather than a `requestAnimationFrame` id.
     * @member {Boolean} animationUsesTimeout=false
     * @protected
     */
    animationUsesTimeout = false
    /**
     * Active drag interaction mode (`'pick'`, `'pan'`, or `null`).
     * @member {String|null} dragMode=null
     * @protected
     */
    dragMode = null
    /**
     * Total frames drawn on this surface since initialization.
     * @member {Number} frameCount=0
     */
    frameCount = 0
    /**
     * True once at least one frame has painted at the current `canvasSize`.
     * @member {Boolean} hasDrawnCurrentSize=false
     * @protected
     */
    hasDrawnCurrentSize = false
    /**
     * Cached `ImageData` for the Julia dynamical plane when rendered on this surface.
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
     * True when the pending Julia pass came from interactive scrub/hover and should use coarse stride `3`.
     * @member {Boolean} juliaInteractive=false
     * @protected
     */
    juliaInteractive = false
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
     * Viewport center and span for the Julia dynamical plane on this surface.
     * @member {Object} juliaView
     */
    juliaView = {...DEFAULT_JULIA_VIEW}
    /**
     * Cached `ImageData` for the Mandelbrot parameter plane when rendered on this surface.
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
     * Total Mandelbrot coarse-pass renders performed on this surface.
     * @member {Number} mandelbrotRenders=0
     */
    mandelbrotRenders = 0
    /**
     * Viewport center and span for the Mandelbrot parameter plane on this surface.
     * @member {Object} mandelbrotView
     */
    mandelbrotView = {...DEFAULT_MANDELBROT_VIEW}
    /**
     * Next 60 Hz timestamp anchor used by the SharedWorker `setTimeout` fallback clock.
     * @member {Number} nextFrameAt=0
     * @protected
     */
    nextFrameAt = 0
    /**
     * True when vector overlays need a repaint.
     * @member {Boolean} overlayDirty=true
     * @protected
     */
    overlayDirty = true

    /**
     * @summary Reallocates pixel buffers for the new surface mode while preserving existing zoom and pan views.
     * @param {String} value    New surface mode
     * @param {String} oldValue Previous surface mode
     * @protected
     */
    afterSetMode(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && value !== oldValue) {
            me.set({
                activePane: null,
                dragMode  : null
            });

            if (me.canvasSize) {
                me.updateResources(me.canvasSize.width, me.canvasSize.height)
            }
        }
    }

    /**
     * @summary Guards `mode` against unsupported values before assignment.
     * @param {String} value    Candidate mode
     * @param {String} oldValue Current mode
     * @returns {String}
     * @protected
     */
    beforeSetMode(value, oldValue) {
        return VALID_MODES.has(value) ? value : (oldValue || 'split')
    }

    /**
     * @summary Cancels any pending animation frame or SharedWorker 60 Hz fallback timer.
     * @protected
     */
    cancelScheduledFrame() {
        let me = this;

        if (me.animationId !== null) {
            if (me.animationUsesTimeout) {
                clearTimeout(me.animationId)
            } else if (typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(me.animationId)
            }

            me.set({
                animationId         : null,
                animationUsesTimeout: false,
                nextFrameAt         : 0
            })
        }
    }

    /**
     * @summary Unregisters this surface from its owner renderer and releases buffers once ownership release succeeds.
     * @param {Object} [data] Optional canvas/window guard payload
     */
    clearGraph(data) {
        let me       = this,
            canvasId = me.canvasId;

        if (data?.canvasId && me.canvasId && me.canvasId !== data.canvasId) {
            return
        }

        if (data?.windowId && me.windowId && me.windowId !== data.windowId) {
            return
        }

        me.cancelScheduledFrame();
        me.ownerRenderer?.unregisterSurface(me);
        super.clearGraph(data);

        me.set({
            activePane         : null,
            dragMode           : null,
            hasDrawnCurrentSize: false,
            juliaBuffer        : null,
            juliaDirty         : true,
            juliaInteractive   : false,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            mandelbrotBuffer   : null,
            mandelbrotDirty    : true,
            mandelbrotRefineRow: 0,
            mandelbrotRefining : false,
            overlayDirty       : true
        });

        if (canvasId && !me.isDestroyed && !me.isDestroying) {
            me.destroy()
        }
    }

    /**
     * @summary Projects a complex number `(re, im)` into canvas CSS pixel coordinates for the given pane.
     * @param {Object} data      Projection inputs
     * @param {Number} data.im   Imaginary component
     * @param {String} data.pane `'mandelbrot'` or `'julia'`
     * @param {Number} data.re   Real component
     * @returns {{x: Number, y: Number}|null}
     */
    complexToScreen(data) {
        let me   = this,
            pane = data.pane === 'mandelbrot' ? 'mandelbrot' : 'julia',
            rect = me.getPaneRect(pane),
            view = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            minDim, pxUnit;

        if (!rect) {
            return null
        }

        minDim = Math.max(1, Math.min(rect.width, rect.height));
        pxUnit = view.scale / minDim;

        return {
            x: rect.x + rect.width * 0.5 + (data.re - view.cx) / pxUnit,
            y: rect.y + rect.height * 0.5 - (data.im - view.cy) / pxUnit
        }
    }

    /**
     * @summary Cancels queued animation frames, unregisters from `ownerRenderer`, and drops pixel buffer references.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.cancelScheduledFrame();
        me.ownerRenderer?.unregisterSurface(me);
        me.juliaBuffer      = null;
        me.mandelbrotBuffer = null;
        super.destroy(...args)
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

        if (count < 2 || !rect) {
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
     * @summary Renders crisp vector seams, landmark pins, active `c` crosshair, and dynamical orbits for active panes.
     * @param {Object} ctx 2D rendering context
     * @protected
     */
    drawOverlays(ctx) {
        let me      = this,
            session = me.getSession(),
            colors  = me.getColors() || AtlasSurface.colors.dark,
            mRect   = me.getPaneRect('mandelbrot'),
            jRect   = me.getPaneRect('julia'),
            height  = me.canvasSize?.height || 0,
            pt, cPt, i, angle, bPt, critOrbit, probeOrbit;

        ctx.save();

        if (mRect && jRect) {
            ctx.fillStyle = colors.seam;
            ctx.fillRect(mRect.width, 0, 2, height)
        }

        if (mRect) {
            if (session.walking) {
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

            for (let lm of ComplexDynamics.landmarks) {
                pt = me.complexToScreen({im: lm.ci, pane: 'mandelbrot', re: lm.cr});
                ctx.fillStyle   = colors.ink;
                ctx.globalAlpha = 0.45;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
                ctx.fill()
            }

            cPt             = me.complexToScreen({im: session.ci, pane: 'mandelbrot', re: session.cr});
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

            me.drawPaneBadge({ctx, label: 'M · PARAMETER PLANE (c)', rect: mRect})
        }

        if (jRect) {
            if (session.showOrbits) {
                critOrbit  = ComplexDynamics.traceOrbit({ci: session.ci, cr: session.cr, maxSteps: 48, zi: 0, zr: 0});
                probeOrbit = ComplexDynamics.traceOrbit({ci: session.ci, cr: session.cr, maxSteps: 48, zi: session.probeZi, zr: session.probeZr});
                me.drawOrbit({color: colors.brand, ctx, orbit: critOrbit, rect: jRect});
                me.drawOrbit({color: colors.accent, ctx, orbit: probeOrbit, rect: jRect})
            }

            me.drawPaneBadge({ctx, label: 'Jc · DYNAMICAL PLANE (z)', rect: jRect})
        }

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
            colors             = me.getColors() || AtlasSurface.colors.dark,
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
        let me                                           = this,
            {buffer, endRow, pane, startRow, step}       = data,
            session                                      = me.getSession(),
            isMandelbrot                                 = pane === 'mandelbrot',
            rect                                         = me.getPaneRect(pane),
            view                                         = isMandelbrot ? me.mandelbrotView : me.juliaView,
            width                                        = buffer.width,
            height                                       = buffer.height,
            pixels                                       = buffer.data,
            minDim                                       = Math.max(1, Math.min(rect.width, rect.height)),
            pxUnit                                       = view.scale / minDim,
            halfW                                        = width * 0.5,
            halfH                                        = height * 0.5,
            {ci, cr, maxIter, paletteName, showDistance} = session,
            theme                                        = me.theme,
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
                        bx                 = by + px + dx;
                        offset             = bx * 4;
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
     * @summary Returns the pixel rectangle `{height, width, x, y}` for `'mandelbrot'` or `'julia'`, or `null` if hidden in the current mode.
     * @param {String} pane `'mandelbrot'` or `'julia'`
     * @returns {{height: Number, width: Number, x: Number, y: Number}|null}
     */
    getPaneRect(pane) {
        let me     = this,
            width  = Math.max(2, Math.floor(me.canvasSize?.width || 0)),
            height = Math.max(2, Math.floor(me.canvasSize?.height || 0)),
            splitX;

        if (me.mode === 'mandelbrot') {
            return pane === 'mandelbrot' ? {height, width, x: 0, y: 0} : null
        }

        if (me.mode === 'julia') {
            return pane === 'julia' ? {height, width, x: 0, y: 0} : null
        }

        splitX = Math.max(1, Math.floor(width / 2) - 1);

        if (pane === 'mandelbrot') {
            return {height, width: splitX, x: 0, y: 0}
        }

        return {height, width: Math.max(1, width - splitX - 2), x: splitX + 2, y: 0}
    }

    /**
     * @summary Returns the shared mathematical session state from `ownerRenderer`.
     * @returns {Object}
     * @protected
     */
    getSession() {
        return this.ownerRenderer.getSession(this.sessionId)
    }

    /**
     * @summary Returns the current zoom multiplier for the requested plane on this surface.
     * @param {String} pane `'mandelbrot'` or `'julia'`
     * @returns {Number}
     */
    getZoom(pane) {
        if (pane === 'mandelbrot') {
            return DEFAULT_MANDELBROT_VIEW.scale / this.mandelbrotView.scale
        }

        return DEFAULT_JULIA_VIEW.scale / this.juliaView.scale
    }

    /**
     * @summary Returns which plane contains horizontal canvas coordinate `x`.
     * @param {Number} x Canvas-relative horizontal pixel coordinate
     * @returns {String}
     */
    hitTestPane(x) {
        let me = this;

        if (me.mode === 'mandelbrot' || me.mode === 'julia') {
            return me.mode
        }

        return x <= me.getPaneRect('mandelbrot').width ? 'mandelbrot' : 'julia'
    }

    /**
     * @summary Starts a parameter pick, orbit probe, or Shift/secondary-button pan gesture.
     * @param {Object} data Forwarded mouse down payload
     */
    onMouseDown(data) {
        let me      = this,
            pane    = me.hitTestPane(data.x ?? 0),
            isPan   = Boolean(data.shiftKey || data.button === 1 || data.button === 2),
            session = me.getSession(),
            pt;

        me.set({
            activePane: pane,
            dragMode  : isPan ? 'pan' : 'pick'
        });

        if (!isPan) {
            pt = me.screenToComplex({pane, x: data.x ?? 0, y: data.y ?? 0});

            if (!pt) {
                return
            }

            if (pane === 'mandelbrot') {
                session.cr         = pt.re;
                session.ci         = pt.im;
                session.hoverScrub = false;
                session.walking    = false;
                me.ownerRenderer.markSessionJuliaDirty(me.sessionId, {interactive: true})
            } else {
                session.probeZr = pt.re;
                session.probeZi = pt.im;
                me.ownerRenderer.markSessionOverlayDirty(me.sessionId)
            }
        }
    }

    /**
     * @summary Completes the active drag gesture and triggers crisp `1x1` refinement on the affected plane.
     * @param {Object} data Forwarded mouse up payload
     */
    onMouseUp(data) {
        let me               = this,
            wasJuliaPick     = me.dragMode === 'pick' && me.activePane === 'mandelbrot',
            wasJuliaPan      = me.dragMode === 'pan' && me.activePane === 'julia',
            wasMandelbrotPan = me.dragMode === 'pan' && me.activePane === 'mandelbrot',
            updates          = {
                activePane: null,
                dragMode  : null
            };

        if (wasJuliaPan && me.juliaBuffer) {
            updates.juliaRefineRow = 0;
            updates.juliaRefining  = true
        }

        if (wasMandelbrotPan && me.mandelbrotBuffer) {
            updates.mandelbrotRefineRow = 0;
            updates.mandelbrotRefining  = true
        }

        me.set(updates);

        if (wasJuliaPick) {
            me.ownerRenderer.refineSessionJulia(me.sessionId)
        } else if (wasJuliaPan || wasMandelbrotPan) {
            me.scheduleFrame()
        }
    }

    /**
     * @summary Zooms the plane under the pointer while holding the complex coordinate at `(x, y)` invariant.
     * @param {Object} data Forwarded wheel event payload
     */
    onWheel(data) {
        let me     = this,
            x      = data.x ?? 0,
            y      = data.y ?? 0,
            pane   = me.hitTestPane(x),
            rect   = me.getPaneRect(pane),
            view   = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            delta  = Math.max(-120, Math.min(120, data.wheel?.deltaY ?? 0)),
            factor = Math.exp(delta * 0.0022),
            anchor = me.screenToComplex({pane, x, y}),
            newScale, minDim, pxUnit;

        if (!rect || !anchor) {
            return
        }

        newScale   = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * factor));
        minDim     = Math.max(1, Math.min(rect.width, rect.height));
        pxUnit     = newScale / minDim;
        view.scale = newScale;
        view.cx    = anchor.re - (x - (rect.x + rect.width * 0.5)) * pxUnit;
        view.cy    = anchor.im + (y - (rect.y + rect.height * 0.5)) * pxUnit;

        if (pane === 'mandelbrot') {
            me.set({
                mandelbrotDirty    : true,
                mandelbrotRefineRow: 0,
                mandelbrotRefining : false,
                overlayDirty       : true
            })
        } else {
            me.set({
                juliaDirty      : true,
                juliaInteractive: false,
                juliaRefineRow  : 0,
                juliaRefining   : false,
                overlayDirty    : true
            })
        }

        me.scheduleFrame()
    }

    /**
     * @summary Pauses rendering and cancels any queued animation frame so a subsequent resume never spawns a second loop.
     */
    pause() {
        this.cancelScheduledFrame();
        super.pause()
    }

    /**
     * @summary Advances one animation frame and schedules another only while work or Boundary Walk remains active.
     */
    render() {
        let me = this,
            session, needsM, needsJ;

        me.animationId          = null;
        me.animationUsesTimeout = false;

        if (!me.canRender) {
            me.nextFrameAt = 0;
            return
        }

        me.renderFrame();

        session = me.getSession();
        needsM  = Boolean(me.mandelbrotBuffer && (me.mandelbrotDirty || me.mandelbrotRefining));
        needsJ  = Boolean(me.juliaBuffer && (me.juliaDirty || me.juliaRefining));

        if (session.walking || needsM || needsJ || me.overlayDirty) {
            me.scheduleFrame()
        } else {
            me.nextFrameAt = 0
        }
    }

    /**
     * @summary Executes one deterministic render pass (progressive Mandelbrot cache, progressive Julia fill, and vector overlays).
     */
    renderFrame() {
        let me      = this,
            ctx     = me.context,
            session = me.getSession(),
            mRect   = me.getPaneRect('mandelbrot'),
            jRect   = me.getPaneRect('julia'),
            draggingJulia, stride, endRow;

        if (!ctx || (!me.mandelbrotBuffer && !me.juliaBuffer)) {
            return
        }

        if (session.walking && me.ownerRenderer.getWalkDriver(me.sessionId) === me) {
            me.ownerRenderer.stepSessionWalk(me.sessionId)
        }

        if (me.mandelbrotBuffer && me.mandelbrotDirty) {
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
        } else if (me.mandelbrotBuffer && me.mandelbrotRefining) {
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

        if (me.juliaBuffer && me.juliaDirty) {
            draggingJulia = me.ownerRenderer.isSessionDraggingJulia(me.sessionId);
            stride        = (session.walking || draggingJulia || me.dragMode || me.juliaInteractive) ? 3 : 2;
            me.fillPlaneRows({
                buffer  : me.juliaBuffer,
                endRow  : me.juliaBuffer.height,
                pane    : 'julia',
                startRow: 0,
                step    : stride
            });
            me.set({
                juliaDirty      : false,
                juliaInteractive: false,
                juliaRefineRow  : 0,
                juliaRefining   : !session.walking && !draggingJulia && !me.dragMode,
                overlayDirty    : true
            })
        } else if (me.juliaBuffer && me.juliaRefining) {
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
            if (mRect && me.mandelbrotBuffer) {
                ctx.putImageData(me.mandelbrotBuffer, mRect.x, mRect.y)
            }

            if (jRect && me.juliaBuffer) {
                ctx.putImageData(me.juliaBuffer, jRect.x, jRect.y)
            }

            me.drawOverlays(ctx);
            me.set({
                frameCount         : me.frameCount + 1,
                hasDrawnCurrentSize: true,
                overlayDirty       : false
            })
        }
    }

    /**
     * @summary Resets complex plane framing on this surface to its default extent.
     */
    resetViews() {
        let me = this;

        me.set({
            juliaDirty         : Boolean(me.juliaBuffer),
            juliaInteractive   : false,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            juliaView          : {...DEFAULT_JULIA_VIEW},
            mandelbrotDirty    : Boolean(me.mandelbrotBuffer),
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
     * @summary Schedules one `requestAnimationFrame` tick (or a 60 Hz timer in SharedWorkers lacking rAF) if none is queued.
     * @protected
     */
    scheduleFrame() {
        let me = this,
            now;

        if (me.animationId !== null || !me.canRender) {
            return
        }

        if (typeof requestAnimationFrame === 'function') {
            me.animationUsesTimeout = false;
            me.animationId          = requestAnimationFrame(me.renderLoop)
        } else {
            now                     = typeof performance?.now === 'function' ? performance.now() : Date.now();
            me.nextFrameAt          = Math.max(now, me.nextFrameAt + 1000 / 60);
            me.animationUsesTimeout = true;
            me.animationId          = setTimeout(me.renderLoop, Math.max(0, me.nextFrameAt - now))
        }
    }

    /**
     * @summary Maps canvas CSS pixel coordinates `(x, y)` in a pane to complex coordinates `(re, im)`.
     * @param {Object} data      Inverse projection inputs
     * @param {String} data.pane `'mandelbrot'` or `'julia'`
     * @param {Number} data.x    Canvas-relative horizontal coordinate
     * @param {Number} data.y    Canvas-relative vertical coordinate
     * @returns {{im: Number, re: Number}|null}
     */
    screenToComplex(data) {
        let me   = this,
            pane = data.pane === 'mandelbrot' ? 'mandelbrot' : 'julia',
            rect = me.getPaneRect(pane),
            view = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView,
            minDim, pxUnit;

        if (!rect) {
            return null
        }

        minDim = Math.max(1, Math.min(rect.width, rect.height));
        pxUnit = view.scale / minDim;

        return {
            im: view.cy - (data.y - (rect.y + rect.height * 0.5)) * pxUnit,
            re: view.cx + (data.x - (rect.x + rect.width * 0.5)) * pxUnit
        }
    }

    /**
     * @summary Tracks pointer drag and optional Mandelbrot hover scrub for 60fps cross-surface Julia lockstep.
     * @param {Object} data Forwarded mouse payload
     */
    updateMouseState(data) {
        let me      = this,
            session = me.getSession(),
            pane, rect, view, minDim, pxUnit, pt;

        super.updateMouseState(data);

        if (data.leave) {
            if (me.dragMode) {
                me.onMouseUp(data)
            } else if (session.hoverScrub) {
                me.ownerRenderer.refineSessionJulia(me.sessionId)
            }
            return
        }

        if (data.down || data.up || data.wheel || data.click) {
            return
        }

        if (me.dragMode && me.activePane && (me.mouse.pressedButtons & 7)) {
            pane = me.activePane;

            if (me.dragMode === 'pan') {
                rect = me.getPaneRect(pane);

                if (!rect) {
                    return
                }

                view    = pane === 'mandelbrot' ? me.mandelbrotView : me.juliaView;
                minDim  = Math.max(1, Math.min(rect.width, rect.height));
                pxUnit  = view.scale / minDim;
                view.cx -= me.mouse.dx * pxUnit;
                view.cy += me.mouse.dy * pxUnit;

                if (pane === 'mandelbrot') {
                    me.set({
                        mandelbrotDirty    : true,
                        mandelbrotRefineRow: 0,
                        mandelbrotRefining : false,
                        overlayDirty       : true
                    })
                } else {
                    me.set({
                        juliaDirty      : true,
                        juliaInteractive: true,
                        juliaRefining   : false,
                        overlayDirty    : true
                    })
                }

                me.scheduleFrame();
                return
            }

            pt = me.screenToComplex({pane, x: me.mouse.x, y: me.mouse.y});

            if (!pt) {
                return
            }

            if (pane === 'mandelbrot') {
                session.cr         = pt.re;
                session.ci         = pt.im;
                session.hoverScrub = false;
                session.walking    = false;
                me.ownerRenderer.markSessionJuliaDirty(me.sessionId, {interactive: true})
            } else {
                session.probeZr = pt.re;
                session.probeZi = pt.im;
                me.ownerRenderer.markSessionOverlayDirty(me.sessionId)
            }

            return
        }

        if (session.hoverScrub && !me.mouse.shiftKey && me.mouse.x >= 0 && me.mouse.y >= 0) {
            pane = me.hitTestPane(me.mouse.x);

            if (pane === 'mandelbrot') {
                pt = me.screenToComplex({pane: 'mandelbrot', x: me.mouse.x, y: me.mouse.y});

                if (pt) {
                    session.cr      = pt.re;
                    session.ci      = pt.im;
                    session.walking = false;
                    me.ownerRenderer.markSessionJuliaDirty(me.sessionId, {interactive: true})
                }
            }
        }
    }

    /**
     * @summary Reallocates active pane `ImageData` buffers on resize, mode switch, theme change, or palette override.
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

        if (mRect) {
            if (!me.mandelbrotBuffer || me.mandelbrotBuffer.width !== mRect.width || me.mandelbrotBuffer.height !== mRect.height) {
                me.mandelbrotBuffer = ctx.createImageData(mRect.width, mRect.height)
            }
        } else {
            me.mandelbrotBuffer = null
        }

        if (jRect) {
            if (!me.juliaBuffer || me.juliaBuffer.width !== jRect.width || me.juliaBuffer.height !== jRect.height) {
                me.juliaBuffer = ctx.createImageData(jRect.width, jRect.height)
            }
        } else {
            me.juliaBuffer = null
        }

        me.set({
            hasDrawnCurrentSize: false,
            juliaDirty         : Boolean(jRect),
            juliaInteractive   : false,
            juliaRefineRow     : 0,
            juliaRefining      : false,
            mandelbrotDirty    : Boolean(mRect),
            mandelbrotRefineRow: 0,
            mandelbrotRefining : false,
            overlayDirty       : true
        });
        me.scheduleFrame()
    }
}

export default Neo.setupClass(AtlasSurface);
