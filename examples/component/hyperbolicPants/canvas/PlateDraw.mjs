import Base      from '../../../../src/core/Base.mjs';
import PantsMath from '../PantsMath.mjs';

/**
 * @summary Layout, theme fallback palettes, plate chrome, interactive Mirzakhani–McShane partition bar,
 * and responsive legend rendering helpers for the Hyperbolic Pair of Pants canvas.
 *
 * Keeps plate geometry, palette fallback colors, and bar/legend typography cleanly separated from the
 * Poincaré-disk geometry drawing in {@link Neo.examples.component.hyperbolicPants.canvas.GeometryDraw}.
 *
 * @class Neo.examples.component.hyperbolicPants.canvas.PlateDraw
 * @extends Neo.core.Base
 */
class PlateDraw extends Base {
    /**
     * Built-in light and dark fallback palettes (overridden dynamically by `PantsCanvas#buildThemePalette`).
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            altitudeStroke: 'rgba(176, 198, 214, 0.55)',
            background    : '#0b1014',
            cuff1         : '#3ee8ff',
            cuff1Fill     : 'rgba(62, 232, 255, 0.16)',
            cuff2         : '#5be398',
            cuff2Fill     : 'rgba(91, 227, 152, 0.16)',
            cuff3         : '#ffbe4d',
            cuff3Fill     : 'rgba(255, 190, 77, 0.16)',
            diskFill      : '#0f171d',
            diskStroke    : '#526f82',
            plateFill     : '#121b22',
            plateStroke   : '#3b5263',
            seamStroke    : 'rgba(148, 176, 198, 0.34)',
            selfColor     : '#ff6b7a',
            selfFill      : 'rgba(255, 107, 122, 0.24)',
            subtitleInk   : '#93a8b8',
            tileBackFill  : 'rgba(148, 176, 198, 0.05)',
            tileFrontFill : 'rgba(62, 232, 255, 0.08)',
            titleInk      : '#edf3f7'
        },
        light: {
            altitudeStroke: 'rgba(60, 78, 72, 0.50)',
            background    : '#f4f1ea',
            cuff1         : '#006fb8',
            cuff1Fill     : 'rgba(0, 111, 184, 0.14)',
            cuff2         : '#038140',
            cuff2Fill     : 'rgba(3, 129, 64, 0.14)',
            cuff3         : '#b56300',
            cuff3Fill     : 'rgba(181, 99, 0, 0.14)',
            diskFill      : '#f7f5ef',
            diskStroke    : '#485a54',
            plateFill     : '#fdfbf7',
            plateStroke   : '#b9c4be',
            seamStroke    : 'rgba(54, 74, 68, 0.32)',
            selfColor     : '#c12629',
            selfFill      : 'rgba(193, 38, 41, 0.20)',
            subtitleInk   : '#4d5d56',
            tileBackFill  : 'rgba(42, 62, 58, 0.04)',
            tileFrontFill : 'rgba(0, 111, 184, 0.07)',
            titleInk      : '#121c17'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.canvas.PlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.canvas.PlateDraw'
    }

    /**
     * @summary Formats the renderer state into the structured telemetry payload emitted to the App Worker.
     * @param {Object} state Renderer instance.
     * @returns {Object}
     */
    static buildTelemetry(state) {
        let preset = PantsMath.getPreset(state.presetId);

        return {
            B2          : state.partition.B2,
            B3          : state.partition.B3,
            collarAreas : state.collars.map(c => c.area),
            collarWidths: state.collars.map(c => c.width),
            crossings   : state.ray.crossings,
            D           : state.partition.D,
            fate        : state.ray.fate,
            hoverPlate  : state.hoverPlate,
            l1          : state.l1,
            l2          : state.l2,
            l3          : state.l3,
            presetId    : state.presetId,
            presetLabel : preset.label,
            r123        : state.partition.r123,
            r132        : state.partition.r132,
            seams       : [state.hexagon.s12, state.hexagon.s23, state.hexagon.s31],
            sheet       : state.ray.sheet,
            sweeping    : state.sweeping,
            theta       : state.theta,
            tileCount   : state.tiling.length,
            totalLength : state.ray.totalLength,
            x           : state.ray.x
        }
    }

    /**
     * @summary Computes responsive plate rectangles (`width >= 760` side-by-side; `width < 760` stacked portrait).
     * @param {Number} width
     * @param {Number} height
     * @returns {{bar: Object, cover: Object, quotient: Object, stacked: Boolean}}
     */
    static computePlates(width, height) {
        let stacked = width < 760,
            padTop  = 12,
            padBot  = stacked ? 36 : 26,
            padSide = stacked ? 10 : 18,
            availW  = Math.max(120, width - padSide * 2),
            availH  = Math.max(180, height - padTop - padBot);

        if (stacked) {
            let gap    = 10,
                barH   = Math.max(106, Math.min(126, availH * 0.22)),
                remH   = Math.max(120, availH - barH - gap * 2),
                coverH = Math.round(remH * 0.56),
                quotH  = Math.max(60, remH - coverH);

            return {
                bar     : {h: barH,   w: availW, x: padSide, y: padTop + coverH + quotH + gap * 2},
                cover   : {h: coverH, w: availW, x: padSide, y: padTop},
                quotient: {h: quotH,  w: availW, x: padSide, y: padTop + coverH + gap},
                stacked : true
            }
        }

        let gapX   = Math.min(24, Math.max(14, width * 0.018)),
            gapY   = 12,
            coverW = Math.round((availW - gapX) * 0.52),
            rightW = Math.max(120, availW - gapX - coverW),
            barH   = Math.max(114, Math.min(148, Math.round((availH - gapY) * 0.30))),
            quotH  = Math.max(120, availH - gapY - barH),
            rightX = padSide + coverW + gapX;

        return {
            bar     : {h: barH,   w: rightW, x: rightX,  y: padTop + quotH + gapY},
            cover   : {h: availH, w: coverW, x: padSide, y: padTop},
            quotient: {h: quotH,  w: rightW, x: rightX,  y: padTop},
            stacked : false
        }
    }

    /**
     * @summary Draws the responsive bottom control hint legend without clipping on mobile widths.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Number} data.height
     * @param {Object} data.palette
     * @param {Number} data.width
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
     * @summary Renders the interactive Mirzakhani–McShane partition bar (`[0, l_1)`) with scaled `B_3`, lasso,
     * simple-return `D` core, and `B_2` bands, critical ticks, draggable cursor `x`, and exact live identities.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Object} data.palette
     * @param {Object} data.partition
     * @param {Object} data.plate
     * @param {Object} data.ray
     */
    static drawPartitionBar({ctx, palette, partition, plate, ray}) {
        let me      = this,
            bar     = me.partitionBarRect(plate),
            l1      = partition.l1,
            toX     = u => bar.x + (u / l1) * bar.w,
            kindCol = {B2: palette.cuff2, B3: palette.cuff3, lasso: palette.selfColor, simple: palette.cuff1};

        let sub = plate.w < 410 ? 'Tap x ∈ [0, ℓ₁)' : 'Click / drag x ∈ [0, ℓ₁)';

        me.drawPlateFrame({ctx, palette, plate, subtitle: sub, title: 'Mirzakhani–McShane Partition'});
        ctx.save();

        for (let i = 0; i < partition.segments.length; i++) {
            let seg = partition.segments[i],
                x1  = toX(seg.start),
                x2  = toX(seg.end);

            ctx.fillStyle   = kindCol[seg.kind] || palette.cuff1;
            ctx.globalAlpha = seg.kind === 'lasso' ? 0.58 : 0.78;
            ctx.fillRect(x1, bar.y, Math.max(0.5, x2 - x1), bar.h)
        }

        ctx.globalAlpha = 1;
        ctx.strokeStyle = palette.plateStroke;
        ctx.lineWidth   = 1;
        ctx.strokeRect(bar.x, bar.y, bar.w, bar.h);

        let midX = toX(partition.h1);

        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = palette.titleInk;
        ctx.lineWidth   = 1.1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(midX, bar.y - 4);
        ctx.lineTo(midX, bar.y + bar.h + 4);
        ctx.stroke();
        ctx.setLineDash([]);

        for (let i = 0; i < partition.criticalPoints.length; i++) {
            let tx = toX(partition.criticalPoints[i]);

            ctx.beginPath();
            ctx.moveTo(tx, bar.y - 4);
            ctx.lineTo(tx, bar.y + bar.h + 4);
            ctx.stroke()
        }

        ctx.restore();

        let cx       = toX(ray.x),
            rayColor = me.fateColor(ray.fate, palette);

        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 4.0;
        ctx.beginPath();
        ctx.moveTo(cx, bar.y - 6);
        ctx.lineTo(cx, bar.y + bar.h + 6);
        ctx.stroke();

        ctx.strokeStyle = palette.titleInk;
        ctx.lineWidth   = 2.0;
        ctx.beginPath();
        ctx.moveTo(cx, bar.y - 6);
        ctx.lineTo(cx, bar.y + bar.h + 6);
        ctx.stroke();

        ctx.fillStyle   = rayColor;
        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 1.8;
        ctx.beginPath();
        ctx.arc(cx, bar.y + bar.h * 0.5, 5.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = palette.subtitleInk;
        ctx.font      = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('H⁺ (0 → h₁)', bar.x, bar.y - 7);
        ctx.textAlign = 'right';
        ctx.fillText('H⁻ (h₁ → ℓ₁)', bar.x + bar.w, bar.y - 7);

        let keyItems = [
                {alpha: 0.78, color: palette.cuff1,     label: 'simple'},
                {alpha: 0.58, color: palette.selfColor, label: 'self ×'},
                {alpha: 0.78, color: palette.cuff2,     label: 'B₂'},
                {alpha: 0.78, color: palette.cuff3,     label: 'B₃'}
            ],
            showTopKey = plate.w >= 430;

        if (showTopKey) {
            me.drawPartitionKey({ctx, items: keyItems, palette, x: plate.x + plate.w * 0.5, y: bar.y - 10})
        }

        let compact = plate.w < 340,
            eq1     = compact
                ? `D ${partition.D.toFixed(2)}+B₂ ${partition.B2.toFixed(2)}+B₃ ${partition.B3.toFixed(2)}=${l1.toFixed(2)}`
                : `D (${partition.D.toFixed(3)}) + B₂ (${partition.B2.toFixed(3)}) + B₃ (${partition.B3.toFixed(3)}) = ℓ₁ (${l1.toFixed(3)})`,
            eq2     = compact
                ? `R₁₂₃ ${partition.r123.toFixed(2)}+R₁₃₂ ${partition.r132.toFixed(2)}−D=${l1.toFixed(2)}`
                : `R₁₂₃ (${partition.r123.toFixed(3)}) + R₁₃₂ (${partition.r132.toFixed(3)}) − D (${partition.D.toFixed(3)}) = ℓ₁`,
            eqY     = bar.y + bar.h + 18;

        ctx.fillStyle = palette.titleInk;
        ctx.font      = compact ? '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace' : '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(eq1, plate.x + plate.w * 0.5, eqY);

        if (!showTopKey && eqY + 15 <= plate.y + plate.h - 4) {
            me.drawPartitionKey({ctx, items: keyItems, palette, x: plate.x + plate.w * 0.5, y: eqY + 14})
        } else if (eqY + 15 <= plate.y + plate.h - 4) {
            ctx.fillStyle = palette.subtitleInk;
            ctx.font      = compact ? '500 9px ui-monospace, SFMono-Regular, Menlo, monospace' : '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText(eq2, plate.x + plate.w * 0.5, eqY + 15)
        }

        ctx.restore()
    }

    /**
     * @summary Draws a centered inline 4-swatch color key (`simple`, `self ×`, `B₂`, `B₃`) for the partition bar.
     * @param {Object}   data
     * @param {Object}   data.ctx
     * @param {Object[]} data.items
     * @param {Object}   data.palette
     * @param {Number}   data.x
     * @param {Number}   data.y
     */
    static drawPartitionKey({ctx, items, palette, x, y}) {
        let gap    = 10,
            swatch = 7,
            widths = [],
            total  = 0;

        ctx.save();
        ctx.font         = '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'left';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < items.length; i++) {
            let w = swatch + 4 + (items[i].label.length * 5.6);
            widths.push(w);
            total += w + (i > 0 ? gap : 0)
        }

        let curX = x - total * 0.5;

        for (let i = 0; i < items.length; i++) {
            ctx.globalAlpha = items[i].alpha ?? 0.78;
            ctx.fillStyle   = items[i].color;
            ctx.fillRect(curX, y - swatch * 0.5, swatch, swatch);
            ctx.globalAlpha = 1;
            ctx.fillStyle   = palette.subtitleInk;
            ctx.fillText(items[i].label, curX + swatch + 4, y + 0.5);
            curX += widths[i] + gap
        }

        ctx.restore()
    }

    /**
     * @summary Draws a framed card plate with header title and right-aligned subtitle.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Object} data.palette
     * @param {Object} data.plate
     * @param {String} data.subtitle
     * @param {String} data.title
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
     * @summary Maps a ray fate id to its theme palette color.
     * @param {String} fate
     * @param {Object} palette
     * @returns {String}
     */
    static fateColor(fate, palette) {
        let map = {cuff1: palette.cuff1, cuff2: palette.cuff2, cuff3: palette.cuff3, self: palette.selfColor, spiraling: palette.subtitleInk};

        return map[fate] || palette.cuff1
    }

    /**
     * @summary Returns 1 desktop legend line or 2 concise portrait legend lines (`<= 48` chars each).
     * @param {Number} width
     * @returns {String[]}
     */
    static getLegendLines(width) {
        if (width >= 760) {
            return ['Drag β₁ dot or aim knob · Click/drag Mirzakhani bar · Wheel θ · Space sweep · 1–4 presets · R reset']
        }

        return ['Tap β₁ or the bar to move the ray', 'Presets and cuff sliders are above']
    }

    /**
     * @summary Hit-tests CSS pixel coordinates against the three active plates.
     * @param {Object} data
     * @param {Object} data.plates
     * @param {Number} data.x
     * @param {Number} data.y
     * @returns {String|null}
     */
    static hitTestPlate({plates, x, y}) {
        if (!plates) {
            return null
        }

        for (let key of ['cover', 'quotient', 'bar']) {
            let p = plates[key];

            if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) {
                return key
            }
        }

        return null
    }

    /**
     * @summary Computes the inner interactive track rectangle of the Mirzakhani partition bar plate.
     * @param {Object} plate
     * @returns {{h: Number, w: Number, x: Number, y: Number}}
     */
    static partitionBarRect(plate) {
        let padX = 16,
            y    = plate.y + 42,
            h    = Math.max(16, Math.min(26, plate.h - 86));

        return {h, w: Math.max(40, plate.w - padX * 2), x: plate.x + padX, y}
    }
}

export default Neo.setupClass(PlateDraw);
