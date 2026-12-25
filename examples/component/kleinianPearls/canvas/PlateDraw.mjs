import Base         from '../../../../src/core/Base.mjs';
import KleinianMath from '../KleinianMath.mjs';

/**
 * @summary Layout geometry, theme fallback palettes, plate chrome, responsive legend rendering,
 * and telemetry payload assembly for the Indra's Pearls dual-plate canvas.
 *
 * Keeps plate framing, color fallbacks, complex formatting, and telemetry serialization decoupled from
 * parameter-slice rendering ({@link Neo.examples.component.kleinianPearls.canvas.ParamPlateDraw}) and
 * Riemann-sphere rendering ({@link Neo.examples.component.kleinianPearls.canvas.RiemannPlateDraw}).
 *
 * @class Neo.examples.component.kleinianPearls.canvas.PlateDraw
 * @extends Neo.core.Base
 */
class PlateDraw extends Base {
    /**
     * Built-in light and dark fallback palettes (overridden dynamically by `KleinianCanvas#buildThemePalette`).
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            axisStroke    : 'rgba(148, 178, 200, 0.44)',
            background    : '#0a0f14',
            boundaryFill  : 'rgba(255, 190, 77, 0.09)',
            boundaryStroke: '#ffbe4d',
            calloutBg     : 'rgba(16, 24, 32, 0.94)',
            calloutBorder : '#4d6b80',
            fuchsianStroke: '#5be398',
            gridStroke    : 'rgba(130, 160, 184, 0.16)',
            hoverStroke   : '#ff6b7a',
            isoStroke     : 'rgba(255, 118, 134, 0.86)',
            limitGlow     : 'rgba(62, 232, 255, 0.26)',
            limitStroke   : '#3ee8ff',
            pearlFillA    : 'rgba(62, 232, 255, 0.15)',
            pearlFillB    : 'rgba(91, 227, 152, 0.14)',
            pearlFillC    : 'rgba(255, 190, 77, 0.14)',
            pearlSpec     : 'rgba(236, 245, 252, 0.36)',
            pearlStroke   : 'rgba(116, 214, 236, 0.52)',
            plateFill     : '#111a22',
            plateStroke   : '#364d5e',
            sphereFill    : '#0d141b',
            subtitleInk   : '#91a7b8',
            titleInk      : '#edf4f8'
        },
        light: {
            axisStroke    : 'rgba(64, 84, 78, 0.42)',
            background    : '#f4f1ea',
            boundaryFill  : 'rgba(181, 99, 0, 0.09)',
            boundaryStroke: '#b56300',
            calloutBg     : 'rgba(253, 251, 247, 0.95)',
            calloutBorder : '#8a9b94',
            fuchsianStroke: '#038140',
            gridStroke    : 'rgba(72, 92, 86, 0.15)',
            hoverStroke   : '#c12629',
            isoStroke     : 'rgba(193, 38, 41, 0.78)',
            limitGlow     : 'rgba(0, 111, 184, 0.20)',
            limitStroke   : '#0068b0',
            pearlFillA    : 'rgba(0, 111, 184, 0.12)',
            pearlFillB    : 'rgba(3, 129, 64, 0.12)',
            pearlFillC    : 'rgba(181, 99, 0, 0.12)',
            pearlSpec     : 'rgba(255, 255, 255, 0.62)',
            pearlStroke   : 'rgba(0, 104, 176, 0.46)',
            plateFill     : '#fdfbf7',
            plateStroke   : '#b8c4be',
            sphereFill    : '#f7f5ef',
            subtitleInk   : '#4d5d56',
            titleInk      : '#121c17'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.canvas.PlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.canvas.PlateDraw'
    }

    /**
     * @summary Builds the structured mathematical telemetry payload sent from the CanvasWorker to the App Worker.
     * @param {Object} state Renderer instance.
     * @returns {Object}
     */
    static buildTelemetry(state) {
        let preset = KleinianMath.getPreset(state.presetId),
            pearl  = state.hoveredPearl;

        return {
            halfSpan    : state.halfSpan,
            hoveredPearl: pearl ? {
                curvature: pearl.r > 0 ? 1 / pearl.r : 0,
                cx       : pearl.cx,
                cy       : pearl.cy,
                depth    : pearl.depth,
                r        : pearl.r,
                tr       : pearl.tr,
                word     : pearl.word
            } : null,
            hoverPlate : state.hoverPlate,
            limitPoints: state.limitSet?.points?.length || 0,
            mode       : state.mode,
            paramIm    : state.paramIm,
            paramRe    : state.paramRe,
            pearlCount : state.pearls?.length || 0,
            playing    : state.playing,
            presetId   : state.presetId,
            presetLabel: preset.label,
            ta         : state.group?.ta  || null,
            tab        : state.group?.tab || null,
            tb         : state.group?.tb  || null,
            zoom       : preset.halfSpan / Math.max(1e-4, state.halfSpan)
        }
    }

    /**
     * @summary Computes responsive dual-plate rectangles (`width >= 760` side-by-side; `width < 760` stacked).
     * @param {Number} width  Canvas CSS width.
     * @param {Number} height Canvas CSS height.
     * @returns {{param: Object, riemann: Object, stacked: Boolean}}
     */
    static computePlates(width, height) {
        let stacked = width < 760,
            padTop  = 12,
            padBot  = stacked ? 36 : 26,
            padSide = stacked ? 10 : 18,
            availW  = Math.max(120, width - padSide * 2),
            availH  = Math.max(180, height - padTop - padBot);

        if (stacked) {
            let gap      = 10,
                riemannH = Math.round((availH - gap) * 0.56),
                paramH   = Math.max(80, availH - gap - riemannH);

            return {
                param  : {h: paramH,   w: availW, x: padSide, y: padTop + riemannH + gap},
                riemann: {h: riemannH, w: availW, x: padSide, y: padTop},
                stacked: true
            }
        }

        let gapX     = Math.min(22, Math.max(14, width * 0.018)),
            paramW   = Math.round((availW - gapX) * 0.43),
            riemannW = Math.max(140, availW - gapX - paramW);

        return {
            param  : {h: availH, w: paramW,   x: padSide,                 y: padTop},
            riemann: {h: availH, w: riemannW, x: padSide + paramW + gapX, y: padTop},
            stacked: false
        }
    }

    /**
     * @summary Draws the responsive bottom control hint legend without clipping on compact viewports.
     * @param {Object} data         Draw options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Number} data.height  Canvas CSS height.
     * @param {Object} data.palette Resolved color palette.
     * @param {Number} data.width   Canvas CSS width.
     */
    static drawLegend({ctx, height, palette, width}) {
        let lines = this.getLegendLines(width);

        ctx.save();
        ctx.fillStyle = palette.subtitleInk;
        ctx.font      = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';

        if (lines.length === 1) {
            ctx.fillText(lines[0], width * 0.5, height - 10)
        } else {
            ctx.fillText(lines[0], width * 0.5, height - 22);
            ctx.fillText(lines[1], width * 0.5, height - 8)
        }

        ctx.restore()
    }

    /**
     * @summary Draws a crisp framed drafting plate with header title and right-aligned subtitle.
     * @param {Object} data          Frame options.
     * @param {Object} data.ctx      Canvas 2D context.
     * @param {Object} data.palette  Resolved color palette.
     * @param {Object} data.plate    Plate rectangle `{x, y, w, h}`.
     * @param {String} data.subtitle Right-aligned monospace metadata.
     * @param {String} data.title    Left-aligned plate title.
     */
    static drawPlateFrame({ctx, palette, plate, subtitle, title}) {
        ctx.save();
        ctx.fillStyle   = palette.plateFill;
        ctx.strokeStyle = palette.plateStroke;
        ctx.lineWidth   = 1;
        ctx.fillRect(plate.x, plate.y, plate.w, plate.h);
        ctx.strokeRect(plate.x, plate.y, plate.w, plate.h);

        ctx.fillStyle = palette.titleInk;
        ctx.font      = '600 11.5px ui-sans-serif, system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(title, plate.x + 12, plate.y + 20);

        if (subtitle && plate.w >= 260) {
            ctx.fillStyle = palette.subtitleInk;
            ctx.font      = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'right';
            ctx.fillText(subtitle, plate.x + plate.w - 12, plate.y + 20)
        }

        ctx.restore()
    }

    /**
     * @summary Formats a complex number `{re, im}` cleanly as `a + bi` or `a − bi`.
     * @param {{im: Number, re: Number}|null} z        Complex scalar.
     * @param {Number}                        [digits=2] Decimal places.
     * @returns {String}
     */
    static formatComplex(z, digits=2) {
        if (!z || !Number.isFinite(z.re) || !Number.isFinite(z.im)) {
            return '—'
        }

        let sign = z.im < 0 ? '−' : '+';

        return `${z.re.toFixed(digits)} ${sign} ${Math.abs(z.im).toFixed(digits)}i`
    }

    /**
     * @summary Returns 1 desktop legend line or 2 concise portrait legend lines (`<= 48` chars each).
     * @param {Number} width Canvas CSS width.
     * @returns {String[]}
     */
    static getLegendLines(width) {
        if (width >= 760) {
            return ['Drag slice to deform · Drag sphere to pan · Wheel zoom · Hover pearls · Space orbit · 1–6 presets · R reset']
        }

        return ['Drag slice to bend · Pinch/drag sphere', 'Presets, sliders and overlays are above']
    }

    /**
     * @summary Hit-tests CSS pixel coordinates against `'param'` and `'riemann'` plates.
     * @param {Object} data        Hit-test payload.
     * @param {Object} data.plates Plates map `{param, riemann}`.
     * @param {Number} data.x      CSS x-coordinate.
     * @param {Number} data.y      CSS y-coordinate.
     * @returns {String|null}
     */
    static hitTestPlate({plates, x, y}) {
        if (!plates) {
            return null
        }

        for (let key of ['param', 'riemann']) {
            let p = plates[key];

            if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) {
                return key
            }
        }

        return null
    }
}

export default Neo.setupClass(PlateDraw);
