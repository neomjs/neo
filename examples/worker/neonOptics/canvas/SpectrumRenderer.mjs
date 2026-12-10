import Base from '../../../../src/canvas/Base.mjs';

/**
 * @summary OffscreenCanvas 2D renderer for the Neon Optics Spectral & Caustic Analyzer pane.
 *
 * Draws the live 410–670 nm detected spectral power distribution, polar exit-angle caustic rose,
 * and ray physics telemetry inside `Neo.worker.Canvas`. Survives tear-out into a separate browser window
 * over SharedWorker and stays synchronized with every optical edit.
 *
 * @class Neo.examples.worker.neonOptics.canvas.SpectrumRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class SpectrumRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.SpectrumRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.SpectrumRenderer',
        /**
         * @member {String} contextType='2d'
         */
        contextType: '2d',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'initGraph',
                'pause',
                'resume',
                'setSnapshot',
                'setTheme',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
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
     * @member {Number} dpr=1
     * @protected
     */
    dpr = 1
    /**
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * @member {Object|null} snapshot=null
     * @protected
     */
    snapshot = null
    /**
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary Redraws immediately when the reactive `theme` config changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.draw()
    }

    /**
     * @summary Clears state when the analyzer canvas unmounts or transfers windows.
     * @param {Object} [data] Optional teardown filter
     */
    clearGraph(data) {
        this.drawn = false;
        this.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Paints the wavelength spectrum bars, polar caustic rose, and telemetry summary.
     * @protected
     */
    draw() {
        let me     = this,
            ctx    = me.context,
            canvas = me.canvas,
            activeBins, angBins, axisLeft, b, barH, barW, bh, bin, bins, bw, bx, by, defl, deflections, fg, g, grad,
            gridStroke, gy, h, i, light, lowerH, lowerTop, mag, maxAng, maxDefl, minDefl, muted, pad, px, py, r, rad,
            ratio, roseCx, roseCy, roseR, rowGap, rows, ry, scaleBase, scaleTop, slotW, snap, spreadDeg, stats, statsX,
            topY, w, deg;

        if (!ctx || !canvas || canvas.width === 0 || canvas.height === 0) {
            return
        }

        w          = canvas.width / me.dpr;
        h          = canvas.height / me.dpr;
        light      = me.theme === 'light';
        snap       = me.snapshot;
        pad        = 14;
        fg         = light ? '#142038' : '#e4edf9';
        muted      = light ? '#56657c' : '#8094b2';
        gridStroke = light ? 'rgba(30, 58, 96, 0.12)' : 'rgba(110, 175, 255, 0.14)';

        ctx.save();
        ctx.scale(me.dpr, me.dpr);

        // Background
        ctx.fillStyle = light ? '#f5f7fc' : '#080c16';
        ctx.fillRect(0, 0, w, h);

        // Header
        ctx.fillStyle = fg;
        ctx.font      = '600 12px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
        ctx.fillText('SPECTRAL DEFLECTION |Δθ(λ)|', pad, pad + 10);

        if (!snap || !Array.isArray(snap.spectrum)) {
            ctx.fillStyle = muted;
            ctx.font      = '12px ui-monospace, Menlo, monospace';
            ctx.fillText('Awaiting optical trace…', pad, pad + 34);
            ctx.restore();
            return
        }

        bins        = snap.spectrum;
        activeBins  = bins.filter(item => item.power > 0);
        deflections = activeBins.map(item => item.meanDeflection || 0);
        minDefl     = deflections.length ? Math.min(...deflections) : 0;
        maxDefl     = deflections.length ? Math.max(...deflections) : 0;
        spreadDeg   = Math.round((maxDefl - minDefl) * 10) / 10;
        // Zoom vertical axis subtly around active dispersion range so Cauchy spread is unmistakable
        scaleBase   = spreadDeg > 1 ? Math.max(0, minDefl - spreadDeg * 0.45) : 0;
        scaleTop    = Math.max(scaleBase + 10, maxDefl * 1.08);
        axisLeft    = pad + 28;
        topY        = pad + 24;
        barH        = Math.max(54, Math.min(112, h * 0.36));
        barW        = Math.max(70, w - axisLeft - pad);

        // Live chromatic spread badge
        ctx.fillStyle = light ? '#0e6ad8' : '#38d4ff';
        ctx.font      = '600 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(
            spreadDeg > 0.2 ? `Δ410–670: ${spreadDeg.toFixed(1)}°` : `Peak ${Math.round(maxDefl)}°`,
            w - pad,
            pad + 10
        );
        ctx.textAlign = 'left';

        // Horizontal degree grid lines + Y-axis labels
        ctx.strokeStyle = gridStroke;
        ctx.lineWidth   = 1;
        ctx.font        = '9.5px ui-monospace, Menlo, monospace';

        for (g = 0; g <= 2; g++) {
            gy  = topY + (barH * g) / 2;
            deg = Math.round(scaleTop - ((scaleTop - scaleBase) * g) / 2);

            ctx.beginPath();
            ctx.moveTo(axisLeft, gy);
            ctx.lineTo(axisLeft + barW, gy);
            ctx.stroke();

            ctx.fillStyle = muted;
            ctx.textAlign = 'right';
            ctx.fillText(`${deg}°`, axisLeft - 5, gy + 3)
        }

        ctx.textAlign = 'left';

        // Spectral deflection bars with glowing cap
        slotW    = barW / bins.length;
        bw       = Math.max(6, slotW - 5);
        ctx.font = '10px ui-monospace, Menlo, monospace';

        for (i = 0; i < bins.length; i++) {
            bin   = bins[i];
            defl  = bin.power > 0 ? (bin.meanDeflection || 0) : 0;
            ratio = bin.power > 0 ? Math.max(0.06, Math.min(1, (defl - scaleBase) / Math.max(1, scaleTop - scaleBase))) : 0;
            bh    = ratio * (barH - 4);
            bx    = axisLeft + i * slotW + (slotW - bw) * 0.5;
            by    = topY + barH - bh;
            r     = Math.round(bin.rgb[0] * (light ? 210 : 255));
            g     = Math.round(bin.rgb[1] * (light ? 200 : 255));
            b     = Math.round(bin.rgb[2] * (light ? 220 : 255));

            if (bh > 1) {
                grad = ctx.createLinearGradient(bx, by, bx, topY + barH);
                grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${light ? 0.92 : 0.96})`);
                grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${light ? 0.24 : 0.16})`);
                ctx.fillStyle = grad;
                ctx.fillRect(bx, by, bw, bh);

                ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
                ctx.fillRect(bx, by, bw, 2.5)
            }

            if (i % 2 === 0 || slotW >= 32) {
                ctx.fillStyle = muted;
                ctx.textAlign = 'center';
                ctx.fillText(String(bin.wavelength), bx + bw * 0.5, topY + barH + 13)
            }
        }

        ctx.textAlign = 'left';

        // Lower section: Polar caustic rose (left) + Physics telemetry (right)
        lowerTop = topY + barH + 26;
        lowerH   = Math.max(64, h - lowerTop - pad);
        roseR    = Math.max(22, Math.min(lowerH * 0.36, w * 0.18));
        roseCx   = pad + roseR + 22;
        roseCy   = lowerTop + lowerH * 0.56;

        ctx.fillStyle = fg;
        ctx.font      = '600 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
        ctx.fillText('ANGULAR CAUSTIC ROSE', pad, lowerTop + 4);

        // Concentric polar rings + cardinal crosshairs & degree labels
        ctx.strokeStyle = gridStroke;

        for (let frac of [0.35, 0.68, 1.0]) {
            ctx.beginPath();
            ctx.arc(roseCx, roseCy, roseR * frac, 0, Math.PI * 2);
            ctx.stroke()
        }

        ctx.beginPath();
        ctx.moveTo(roseCx - roseR, roseCy);
        ctx.lineTo(roseCx + roseR, roseCy);
        ctx.moveTo(roseCx, roseCy - roseR);
        ctx.lineTo(roseCx, roseCy + roseR);
        ctx.stroke();

        ctx.fillStyle = muted;
        ctx.font      = '9px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('0°', roseCx + roseR + 4, roseCy + 3);
        ctx.textAlign = 'right';
        ctx.fillText('180°', roseCx - roseR - 4, roseCy + 3);
        ctx.textAlign = 'center';
        ctx.fillText('270°', roseCx, roseCy - roseR - 4);
        ctx.fillText('90°', roseCx, roseCy + roseR + 10);
        ctx.textAlign = 'left';

        angBins = snap.angularBins || [];
        maxAng  = Math.max(0.01, ...angBins);

        if (angBins.length > 0) {
            ctx.beginPath();

            for (i = 0; i < angBins.length; i++) {
                rad = ((i + 0.5) * 10) * Math.PI / 180;
                mag = (angBins[i] / maxAng) * roseR;
                px  = roseCx + Math.cos(rad) * mag;
                py  = roseCy + Math.sin(rad) * mag;

                if (i === 0) {
                    ctx.moveTo(px, py)
                } else {
                    ctx.lineTo(px, py)
                }
            }

            ctx.closePath();
            ctx.fillStyle   = light ? 'rgba(20, 118, 224, 0.22)' : 'rgba(56, 212, 255, 0.26)';
            ctx.strokeStyle = light ? '#1468c8' : '#38d8ff';
            ctx.lineWidth   = 1.6;
            ctx.fill();
            ctx.stroke()
        }

        // Right-hand telemetry table
        statsX = Math.max(roseCx + roseR + 22, w * 0.46);
        stats  = snap.stats || {};
        rows   = [
            ['Rays traced',    String(stats.rayCount ?? 0)],
            ['Segments',       String(stats.segmentCount ?? 0)],
            ['Refractions',    String(stats.refractions ?? 0)],
            ['Reflections',    String(stats.reflections ?? 0)],
            ['Total int refl', String(stats.tirEvents ?? 0)],
            ['Geodesic steps', String(stats.geodesicSteps ?? 0)]
        ];

        ctx.fillStyle = fg;
        ctx.font      = '600 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
        ctx.fillText('OPTICAL TELEMETRY', statsX, lowerTop + 4);

        rowGap   = Math.min(18, Math.max(13, (lowerH - 14) / rows.length));
        ctx.font = '11px ui-monospace, Menlo, monospace';

        for (i = 0; i < rows.length; i++) {
            ry = lowerTop + 22 + i * rowGap;

            if (ry > h - 6) {
                break
            }

            ctx.fillStyle = muted;
            ctx.fillText(rows[i][0], statsX, ry);
            ctx.fillStyle = fg;
            ctx.textAlign = 'right';
            ctx.fillText(rows[i][1], w - pad, ry);
            ctx.textAlign = 'left'
        }

        ctx.restore();

        if (!me.drawn) {
            me.drawn = true;
            me.resolveWaiters(true)
        }
    }

    /**
     * @summary Paints the current snapshot once `Base#waitForCanvas` acquires the 2D context.
     * @protected
     */
    onGraphMounted() {
        this.draw()
    }

    /**
     * @summary No-op pause hook required by `Neo.app.SharedCanvas`.
     */
    pause() {}

    /**
     * @summary Resolves all pending `whenDrawn` promises.
     * @param {Boolean} value Resolution value
     * @protected
     */
    resolveWaiters(value) {
        let waiters = this.waiters;

        this.waiters = [];

        for (let resolve of waiters) {
            resolve(value)
        }
    }

    /**
     * @summary Redraws when the host window becomes visible again.
     */
    resume() {
        this.draw()
    }

    /**
     * @summary Receives fresh spectral bins, polar exit distribution, and physics stats from the App Worker.
     * @param {Object} data Snapshot payload
     */
    setSnapshot(data) {
        this.snapshot = data;
        this.draw()
    }

    /**
     * @summary Updates backing buffer dimensions at device resolution and redraws.
     * @param {Object} size Viewport resize payload
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas;

        me.canvasSize = size;

        if (!canvas || !size.width || !size.height) {
            return
        }

        me.dpr        = Math.min(2, size.devicePixelRatio || 1);
        canvas.width  = Math.max(1, Math.round(size.width * me.dpr));
        canvas.height = Math.max(1, Math.round(size.height * me.dpr));
        me.draw()
    }

    /**
     * @summary Resolves once the analyzer has painted at least one frame.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        if (this.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => this.waiters.push(resolve))
    }
}

export default Neo.setupClass(SpectrumRenderer);
