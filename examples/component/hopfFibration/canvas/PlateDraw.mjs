import Base     from '../../../../src/core/Base.mjs';
import HopfMath from '../HopfMath.mjs';

const DEG = Math.PI / 180;

/**
 * @summary Responsive dual-plate layout (`37% / 63%` desktop, stacked portrait mobile), dark/light fallback
 * palettes, CSS color parsing & cyclic ribbon color ramp, engraved plate chrome, haloed micro-typography,
 * hit-test routing, and telemetry snapshot formatting for the Hopf Fibration canvas.
 *
 * @class Neo.examples.component.hopfFibration.canvas.PlateDraw
 * @extends Neo.core.Base
 */
class PlateDraw extends Base {
    /**
     * Built-in light and dark fallback palettes (overridden dynamically by `HopfCanvas#buildThemePalette`).
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            background    : '#090d14',
            calloutBg     : 'rgba(15, 22, 34, 0.94)',
            calloutBorder : '#5a7899',
            equatorStroke : 'rgba(255, 198, 92, 0.76)',
            fiberA        : '#62dfff',
            fiberB        : '#52e8ab',
            fiberC        : '#ffc459',
            fiberD        : '#ff7287',
            fiberE        : '#aa92ff',
            fiberSpec     : 'rgba(244, 249, 255, 0.86)',
            globeFill     : '#162234',
            globeRim      : '#6485a8',
            graticuleBack : 'rgba(130, 160, 194, 0.17)',
            graticuleFront: 'rgba(160, 192, 228, 0.39)',
            halo          : 'rgba(11, 16, 25, 0.92)',
            highlight     : '#ffffff',
            paintStroke   : '#ffcf66',
            plateFill     : '#0f1520',
            plateStroke   : '#28384d',
            poleNorth     : '#62dfff',
            poleSouth     : '#ff7d8e',
            subtitleInk   : '#bfd2e6',
            titleInk      : '#edf3fa',
            torusStroke   : 'rgba(114, 190, 238, 0.36)'
        },
        light: {
            background    : '#f3efe6',
            calloutBg     : 'rgba(252, 250, 245, 0.95)',
            calloutBorder : '#4c5b69',
            equatorStroke : 'rgba(176, 102, 12, 0.80)',
            fiberA        : '#004286',
            fiberB        : '#076b47',
            fiberC        : '#8f4700',
            fiberD        : '#a6142e',
            fiberE        : '#4f3091',
            fiberSpec     : 'rgba(255, 253, 248, 0.90)',
            globeFill     : '#f4f0e7',
            globeRim      : '#4c5b69',
            graticuleBack : 'rgba(64, 78, 92, 0.16)',
            graticuleFront: 'rgba(56, 70, 84, 0.36)',
            halo          : 'rgba(251, 249, 243, 0.94)',
            highlight     : '#111820',
            paintStroke   : '#8f4700',
            plateFill     : '#fbf9f3',
            plateStroke   : '#c2bcb0',
            poleNorth     : '#004286',
            poleSouth     : '#a6142e',
            subtitleInk   : '#33414e',
            titleInk      : '#141d27',
            torusStroke   : 'rgba(42, 78, 124, 0.44)'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.canvas.PlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.canvas.PlateDraw'
    }

    /**
     * @summary Builds the structured mathematical telemetry payload emitted from the CanvasWorker.
     * @param {Object} state Renderer instance.
     * @returns {Object}
     */
    static buildTelemetry(state) {
        let preset      = HopfMath.getPreset(state.presetId),
            torusTheta  = state.torusTheta ?? (state.thetaDeg * DEG),
            radii       = HopfMath.villarceauTorusRadii(torusTheta),
            closedCount = 0,
            hoverFiber  = null;

        for (let i = 0; i < state.sampledFibers.length; i++) {
            let item = state.sampledFibers[i];

            item.closed && closedCount++;

            if (item.id === state.hoverFiberId) {
                hoverFiber = item
            }
        }

        let activeInfo = null;

        if (hoverFiber) {
            let mapped = HopfMath.hopfMap(hoverFiber.basis.A),
                sph    = HopfMath.pointToSpherical(mapped);

            activeInfo = {
                closed  : hoverFiber.closed,
                id      : hoverFiber.id,
                m       : hoverFiber.geom.m,
                phiDeg  : (sph.phi / DEG),
                radius  : hoverFiber.geom.radius,
                thetaDeg: (sph.theta / DEG)
            }
        }

        return {
            activeInfo,
            closedCount,
            fiberCount  : state.sampledFibers.length,
            flow4d      : state.flow4d,
            hoverFiberId: state.hoverFiberId,
            hoverPlate  : state.hoverPlate,
            lk          : state.linkingNumber,
            paintedCount: state.paintedCount,
            paintMode   : state.paintMode,
            presetId    : state.presetId,
            presetLabel : preset.label,
            psiDeg      : state.psiDeg,
            R           : radii.R,
            r           : radii.r,
            showTorus   : state.options.showTorus,
            spin3d      : state.spin3d,
            thetaDeg    : state.thetaDeg
        }
    }

    /**
     * @summary Computes responsive dual-plate bounds (`width >= 760`: Left `S²` 37% / Right `R³` 63%;
     * `width < 760`: stacked portrait with 3D bundle on top and `S²` globe below).
     * @param {Number} width  Canvas CSS width.
     * @param {Number} height Canvas CSS height.
     * @returns {{bundle: Object, sphere: Object, stacked: Boolean}}
     */
    static computePlates(width, height) {
        let stacked = width < 760,
            padTop  = stacked ? 10 : 12,
            padBot  = stacked ? 30 : 26,
            padSide = stacked ? 10 : 18,
            availW  = Math.max(120, width - padSide * 2),
            availH  = Math.max(180, height - padTop - padBot);

        if (stacked) {
            let gap     = 10,
                bundleH = Math.round((availH - gap) * 0.58),
                sphereH = Math.max(100, availH - gap - bundleH);

            return {
                bundle : {h: bundleH, w: availW, x: padSide, y: padTop},
                sphere : {h: sphereH, w: availW, x: padSide, y: padTop + bundleH + gap},
                stacked: true
            }
        }

        let gapX    = Math.min(22, Math.max(14, width * 0.018)),
            sphereW = Math.round((availW - gapX) * 0.37),
            bundleW = Math.max(160, availW - gapX - sphereW);

        return {
            bundle : {h: availH, w: bundleW, x: padSide + sphereW + gapX, y: padTop},
            sphere : {h: availH, w: sphereW, x: padSide,                  y: padTop},
            stacked: false
        }
    }

    /**
     * @summary Draws crisp haloed micro-typography so plate labels never blur into strokes behind them.
     * @param {Object} data         Text draw payload.
     * @param {String} [data.align='left'] Horizontal alignment.
     * @param {String} data.color   Fill ink color.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {String} data.font    CSS font shorthand.
     * @param {String} data.halo    Halo stroke color.
     * @param {String} data.text    Label text.
     * @param {Number} data.x       Text x-coordinate.
     * @param {Number} data.y       Text y-coordinate.
     */
    static drawHaloText({align='left', color, ctx, font, halo, text, x, y}) {
        ctx.save();
        ctx.font         = font;
        ctx.textAlign    = align;
        ctx.textBaseline = 'middle';
        ctx.lineJoin     = 'round';
        ctx.lineWidth    = 3.4;
        ctx.strokeStyle  = halo;
        ctx.strokeText(text, x, y);
        ctx.fillStyle    = color;
        ctx.fillText(text, x, y);
        ctx.restore()
    }

    /**
     * @summary Draws the responsive bottom control hint legend synced to the active preset.
     * @param {Object} data            Legend draw payload.
     * @param {Object} data.ctx        Canvas 2D context.
     * @param {Number} data.height     Canvas CSS height.
     * @param {Object} data.palette    Resolved color palette.
     * @param {String} [data.presetId] Active preset identifier.
     * @param {Number} data.width      Canvas CSS width.
     */
    static drawLegend({ctx, height, palette, presetId, width}) {
        let lines = this.getLegendLines(width, presetId);

        ctx.save();
        ctx.fillStyle = palette.subtitleInk;
        ctx.font      = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';

        if (lines.length === 1) {
            ctx.fillText(lines[0], width * 0.5, height - (width < 760 ? 12 : 10))
        } else {
            ctx.fillText(lines[0], width * 0.5, height - 22);
            ctx.fillText(lines[1], width * 0.5, height - 9)
        }

        ctx.restore()
    }

    /**
     * @summary Draws an engraved gallery plate card with title and non-overlapping right-aligned subtitle.
     * @param {Object} data          Plate frame options.
     * @param {Object} data.ctx      Canvas 2D context.
     * @param {Object} data.palette  Resolved color palette.
     * @param {Object} data.plate    Plate bounds `{x, y, w, h}`.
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
     * @summary Returns 1 desktop legend line or 1 concise portrait line (`<= 48` chars) synced to active preset & wired gestures.
     * @param {Number} width      Canvas CSS width.
     * @param {String} [presetId] Active preset identifier.
     * @returns {String[]}
     */
    static getLegendLines(width, presetId) {
        let isLink = presetId === 'hopfLink';

        if (width >= 760) {
            return [isLink
                ? 'Drag R³ to orbit · wheel zoom · drag F₁ / F₂ on S² · Space 4D flow · 1–6 presets · R reset'
                : 'Drag R³ to orbit · wheel zoom · drag S² to rotate or paint · Space 4D flow · 1–6 presets · R reset']
        }

        return [isLink
            ? 'Drag 3D bundle · pinch zoom · drag F₁ / F₂'
            : 'Drag 3D bundle · pinch zoom · drag or tap S²']
    }

    /**
     * @summary Hit-tests CSS pixel coordinates against the `'sphere'` and `'bundle'` plates.
     * @param {Object} data        Hit-test payload.
     * @param {Object} data.plates Plates map `{bundle, sphere}`.
     * @param {Number} data.x      CSS x-coordinate.
     * @param {Number} data.y      CSS y-coordinate.
     * @returns {String|null}
     */
    static hitTestPlate({plates, x, y}) {
        if (!plates) {
            return null
        }

        for (let key of ['sphere', 'bundle']) {
            let p = plates[key];

            if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) {
                return key
            }
        }

        return null
    }

    /**
     * @summary Converts OKLab `(l, a, b)` coordinates into clamped 8-bit sRGB channels using the
     * CSS Color 4 / Björn Ottosson OKLab → LMS → linear sRGB → sRGB gamma transform.
     * @param {Object} data   OKLab coordinates.
     * @param {Number} data.a Green–red chromaticity axis.
     * @param {Number} data.b Blue–yellow chromaticity axis.
     * @param {Number} data.l Perceptual lightness in `[0, 1]`.
     * @returns {{b: Number, g: Number, r: Number}}
     */
    static oklabToRgb({a, b, l}) {
        let l1     = l + 0.3963377774 * a + 0.2158037573 * b,
            m1     = l - 0.1055613458 * a - 0.0638541728 * b,
            s1     = l - 0.0894841775 * a - 1.2914855480 * b,
            lc     = l1 * l1 * l1,
            mc     = m1 * m1 * m1,
            sc     = s1 * s1 * s1,
            rl     = 4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc,
            gl     = -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
            bl     = -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc,
            encode = v => {
                let c = Math.max(0, Math.min(1, v));

                return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255)
            };

        return {b: encode(bl), g: encode(gl), r: encode(rl)}
    }

    /**
     * @summary Parses hex (`#rgb`, `#rrggbb`), `rgb(...)`/`rgba(...)`, `color(srgb ...)`, `oklch(...)`,
     * or `oklab(...)` CSS Color 4 strings into 8-bit `{r, g, b}` channels.
     * @param {String} color CSS color string.
     * @returns {{b: Number, g: Number, r: Number}}
     */
    static parseColor(color) {
        if (typeof color !== 'string') {
            return {b: 220, g: 180, r: 100}
        }

        let str = color.trim();

        if (str.startsWith('#')) {
            let hex = str.slice(1);

            if (hex.length === 3) {
                return {
                    b: parseInt(hex[2] + hex[2], 16),
                    g: parseInt(hex[1] + hex[1], 16),
                    r: parseInt(hex[0] + hex[0], 16)
                }
            }

            if (hex.length >= 6) {
                return {
                    b: parseInt(hex.slice(4, 6), 16),
                    g: parseInt(hex.slice(2, 4), 16),
                    r: parseInt(hex.slice(0, 2), 16)
                }
            }
        }

        let oklch = /^oklch\(\s*([0-9.eE+-]+%?)\s+([0-9.eE+-]+%?)\s+([0-9.eE+-]+(?:deg|rad|grad|turn)?|none)/i.exec(str);

        if (oklch) {
            let lRaw = oklch[1],
                cRaw = oklch[2],
                hRaw = oklch[3].toLowerCase(),
                l    = Math.max(0, Math.min(1, lRaw.endsWith('%') ? parseFloat(lRaw) / 100 : Number(lRaw))),
                c    = Math.max(0, cRaw.endsWith('%') ? parseFloat(cRaw) * 0.004 : Number(cRaw)),
                hRad = 0;

            if (hRaw !== 'none') {
                let hVal = parseFloat(hRaw);

                if (hRaw.endsWith('rad')) {
                    hRad = hVal
                } else if (hRaw.endsWith('turn')) {
                    hRad = hVal * Math.PI * 2
                } else if (hRaw.endsWith('grad')) {
                    hRad = hVal * (Math.PI / 200)
                } else {
                    hRad = hVal * DEG
                }
            }

            return this.oklabToRgb({a: c * Math.cos(hRad), b: c * Math.sin(hRad), l})
        }

        let oklab = /^oklab\(\s*([0-9.eE+-]+%?)\s+([0-9.eE+-]+%?)\s+([0-9.eE+-]+%?)/i.exec(str);

        if (oklab) {
            let lRaw = oklab[1],
                aRaw = oklab[2],
                bRaw = oklab[3],
                l    = Math.max(0, Math.min(1, lRaw.endsWith('%') ? parseFloat(lRaw) / 100 : Number(lRaw))),
                a    = aRaw.endsWith('%') ? parseFloat(aRaw) * 0.004 : Number(aRaw),
                b    = bRaw.endsWith('%') ? parseFloat(bRaw) * 0.004 : Number(bRaw);

            return this.oklabToRgb({a, b, l})
        }

        let srgb = /^color\(\s*srgb\s+([0-9.eE+-]+)\s+([0-9.eE+-]+)\s+([0-9.eE+-]+)/i.exec(str);

        if (srgb) {
            return {
                b: Math.round(Math.max(0, Math.min(1, Number(srgb[3]))) * 255),
                g: Math.round(Math.max(0, Math.min(1, Number(srgb[2]))) * 255),
                r: Math.round(Math.max(0, Math.min(1, Number(srgb[1]))) * 255)
            }
        }

        let rgb = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/i.exec(str);

        if (rgb) {
            return {
                b: Math.round(Number(rgb[3])),
                g: Math.round(Number(rgb[2])),
                r: Math.round(Number(rgb[1]))
            }
        }

        return {b: 220, g: 180, r: 100}
    }

    /**
     * @summary Formats integer RGB channels and alpha into a CSS `rgba(...)` string.
     * @param {Object} data   RGBA components.
     * @param {Number} data.a Alpha in `[0, 1]`.
     * @param {Number} data.b Blue channel `[0, 255]`.
     * @param {Number} data.g Green channel `[0, 255]`.
     * @param {Number} data.r Red channel `[0, 255]`.
     * @returns {String}
     */
    static rgbaString({a, b, g, r}) {
        let cr = Math.max(0, Math.min(255, Math.round(r))),
            cg = Math.max(0, Math.min(255, Math.round(g))),
            cb = Math.max(0, Math.min(255, Math.round(b))),
            ca = Math.max(0, Math.min(1, a));

        return `rgba(${cr},${cg},${cb},${ca.toFixed(3)})`
    }

    /**
     * @summary Smoothly interpolates a cyclic `t ∈ [0, 1]` parameter across the 5 theme-derived fiber hues.
     * @param {Object} data         Ramp sampling inputs.
     * @param {Object} data.palette Resolved color palette.
     * @param {Number} data.t       Normalized cyclic color parameter.
     * @returns {{b: Number, g: Number, r: Number}}
     */
    static sampleRamp({palette, t}) {
        let me    = this,
            stops = palette._rampStops;

        if (!stops) {
            stops = [
                me.parseColor(palette.fiberA),
                me.parseColor(palette.fiberB),
                me.parseColor(palette.fiberC),
                me.parseColor(palette.fiberD),
                me.parseColor(palette.fiberE)
            ];
            palette._rampStops = stops
        }

        let u    = ((t % 1) + 1) % 1,
            pos  = u * stops.length,
            i0   = Math.floor(pos) % stops.length,
            i1   = (i0 + 1) % stops.length,
            frac = pos - Math.floor(pos),
            c0   = stops[i0],
            c1   = stops[i1];

        return {
            b: c0.b + (c1.b - c0.b) * frac,
            g: c0.g + (c1.g - c0.g) * frac,
            r: c0.r + (c1.r - c0.r) * frac
        }
    }
}

export default Neo.setupClass(PlateDraw);
