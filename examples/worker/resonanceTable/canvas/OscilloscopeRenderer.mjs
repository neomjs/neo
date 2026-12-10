import Base from '../../../../src/canvas/Base.mjs';

const
    PALETTES = {
        dark: {
            accentA   : '#34dcff',
            accentAGlw: 'rgba(52, 220, 255, 0.28)',
            accentB   : '#ff9d3b',
            accentBGlw: 'rgba(255, 157, 59, 0.28)',
            axis      : 'rgba(142, 166, 196, 0.34)',
            badgeBg   : 'rgba(20, 30, 51, 0.88)',
            bg        : '#080e1a',
            grid      : 'rgba(88, 178, 245, 0.12)',
            lissajous : '#a78bfa',
            muted     : '#8ea6c4',
            ok        : '#34d399',
            text      : '#eef5ff',
            warn      : '#fbbf24'
        },
        light: {
            accentA   : '#0284c7',
            accentAGlw: 'rgba(2, 132, 199, 0.20)',
            accentB   : '#d97706',
            accentBGlw: 'rgba(217, 119, 6, 0.20)',
            axis      : 'rgba(71, 85, 105, 0.35)',
            badgeBg   : 'rgba(241, 245, 249, 0.92)',
            bg        : '#f8fafc',
            grid      : 'rgba(15, 23, 42, 0.09)',
            lissajous : '#7c3aed',
            muted     : '#475569',
            ok        : '#059669',
            text      : '#0f172a',
            warn      : '#b45309'
        }
    };

/**
 * @summary Dual-trace spectral oscilloscope and X-Y Lissajous phase-coherence renderer inside `Neo.worker.Canvas`.
 *
 * Receives 60 fps in-worker telemetry directly from {@link Neo.examples.worker.resonanceTable.canvas.BenchRenderer}
 * (zero IPC jitter) and also exposes `setTelemetry` over remote RPC for replay and deterministic testing.
 *
 * @class Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class OscilloscopeRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.canvas.OscilloscopeRenderer',
        /**
         * @member {String} contextType='2d'
         * @protected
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
                'setTelemetry',
                'setTheme',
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

    /** @member {Number} cssHeight=152 */
    cssHeight = 152
    /** @member {Number} cssWidth=300 */
    cssWidth = 300
    /** @member {Number} dpr=1 */
    dpr = 1
    /** @member {Boolean} mountedDrawn=false */
    mountedDrawn = false
    /** @member {Object|null} telemetry=null */
    telemetry = null
    /**
     * @member {Function[]} waitResolvers=[]
     */
    waitResolvers = []

    /**
     * @summary Repaints the oscilloscope immediately when dark/light theme changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme?.(value, oldValue);
        this.draw()
    }

    /**
     * @summary Resets canvas state and resolves any waiting draw promises on unmount.
     */
    clearGraph() {
        let me = this;

        me.mountedDrawn = false;
        for (let resolve of me.waitResolvers) resolve(false);
        me.waitResolvers = [];
        super.clearGraph()
    }

    /**
     * @summary Draws the dual-trace waveform bay (left) and Lissajous phase-coherence bay (right).
     */
    draw() {
        let me     = this,
            ctx    = me.context,
            canvas = me.canvas;

        if (!ctx || !canvas) {
            return
        }

        let w   = me.cssWidth  || Math.max(1, canvas.width  / (me.dpr || 1)),
            h   = me.cssHeight || Math.max(1, canvas.height / (me.dpr || 1)),
            pal = PALETTES[me.theme === 'light' ? 'light' : 'dark'];

        ctx.save();
        ctx.setTransform(me.dpr || 1, 0, 0, me.dpr || 1, 0, 0);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, w, h);

        let pad      = 8,
            headerH  = 22,
            bodyTop  = pad + headerH,
            bodyH    = Math.max(40, h - bodyTop - pad),
            showLiss = w >= 220,
            lissW    = showLiss ? Math.min(Math.round(bodyH), Math.round((w - pad * 3) * 0.34)) : 0,
            waveW    = showLiss ? w - lissW - pad * 3 : w - pad * 2,
            probes   = me.telemetry?.probes || [],
            probeA   = probes[0] || null,
            probeB   = probes[1] || null;

        me.drawHeader({ctx, pad, pal, probeA, probeB, w});
        me.drawWaveBay({ctx, h: bodyH, pal, probeA, probeB, w: waveW, x: pad, y: bodyTop});

        if (showLiss) {
            me.drawLissajousBay({
                ctx,
                h: bodyH,
                pal,
                probeA,
                probeB,
                w: lissW,
                x: pad * 2 + waveW,
                y: bodyTop
            })
        }

        ctx.restore();

        if (!me.mountedDrawn) {
            me.mountedDrawn = true;
            for (let resolve of me.waitResolvers) resolve(true);
            me.waitResolvers = []
        }
    }

    /**
     * @summary Draws the compact top telemetry strip (Probe A / Probe B dB + interference state badge).
     * @param {Object} data
     * @protected
     */
    drawHeader({ctx, pad, pal, probeA, probeB, w}) {
        let me     = this,
            dbA    = typeof probeA?.rmsDb === 'number' ? probeA.rmsDb : -60,
            dbB    = typeof probeB?.rmsDb === 'number' ? probeB.rmsDb : -60,
            status = me.getInterferenceStatus(probeA, probeB),
            textA  = dbA <= -59.5 ? 'A −∞' : `A ${dbA.toFixed(1)} dB`,
            textB  = dbB <= -59.5 ? 'B −∞' : `B ${dbB.toFixed(1)} dB`,
            yBase  = pad + 12;

        ctx.font         = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';

        ctx.fillStyle = pal.accentA;
        ctx.fillText(textA, pad, yBase);

        if (probeB) {
            ctx.fillStyle = pal.accentB;
            ctx.fillText(textB, pad + 78, yBase)
        }

        ctx.textAlign = 'right';
        ctx.fillStyle = status.color === 'ok' ? pal.ok : status.color === 'warn' ? pal.warn : pal.muted;
        ctx.fillText(status.label, w - pad, yBase);
        ctx.textAlign = 'left'
    }

    /**
     * @summary Draws the X-Y Lissajous phase-coherence ellipse and `Δφ` phase readout.
     * @param {Object} data
     * @protected
     */
    drawLissajousBay({ctx, h, pal, probeA, probeB, w, x, y}) {
        let cx    = x + w * 0.5,
            cy    = y + h * 0.5,
            rad   = Math.max(12, Math.min(w, h) * 0.42),
            histA = probeA?.history || [],
            histB = probeB?.history || [],
            len   = Math.min(histA.length, histB.length);

        ctx.strokeStyle = pal.grid;
        ctx.lineWidth   = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = pal.axis;
        ctx.beginPath();
        ctx.moveTo(x + 4, cy);
        ctx.lineTo(x + w - 4, cy);
        ctx.moveTo(cx, y + 4);
        ctx.lineTo(cx, y + h - 4);
        ctx.stroke();

        if (len >= 2) {
            let peak = 0.25;

            for (let i = 0; i < len; i++) {
                peak = Math.max(peak, Math.abs(histA[i]), Math.abs(histB[i]))
            }

            let scale = rad / (peak * 1.15);

            ctx.strokeStyle = pal.lissajous;
            ctx.lineWidth   = 1.6;
            ctx.beginPath();

            let p0x = cx + histA[0] * scale,
                p0y = cy - histB[0] * scale;

            ctx.moveTo(p0x, p0y);

            for (let i = 1; i < len - 1; i++) {
                let px = cx + histA[i] * scale,
                    py = cy - histB[i] * scale,
                    nx = cx + histA[i + 1] * scale,
                    ny = cy - histB[i + 1] * scale;

                ctx.quadraticCurveTo(px, py, (px + nx) * 0.5, (py + ny) * 0.5)
            }

            let lastX = cx + histA[len - 1] * scale,
                lastY = cy - histB[len - 1] * scale;

            ctx.lineTo(lastX, lastY);
            ctx.stroke();

            ctx.fillStyle = pal.text;
            ctx.beginPath();
            ctx.arc(lastX, lastY, 2.5, 0, Math.PI * 2);
            ctx.fill()
        }

        let deg = Math.round(this.telemetry?.phaseDiffDeg || 0);

        ctx.font         = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle    = pal.muted;
        ctx.textAlign    = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Δφ ${deg}°`, x + w - 4, y + h - 3);
        ctx.textAlign    = 'left'
    }

    /**
     * @summary Draws one smooth rolling waveform trace inside the waveform bay.
     * @param {Object} data
     * @protected
     */
    drawTrace({color, ctx, glow, h, history, peak, w, x, y}) {
        if (!history || history.length < 2) {
            return
        }

        let len   = history.length,
            midY  = y + h * 0.5,
            scale = (h * 0.43) / Math.max(peak, 0.2),
            stepX = w / (len - 1);

        ctx.save();
        ctx.lineJoin    = 'round';
        ctx.lineCap     = 'round';
        ctx.strokeStyle = glow;
        ctx.lineWidth   = 4;
        ctx.beginPath();
        ctx.moveTo(x, midY - history[0] * scale);

        for (let i = 1; i < len - 1; i++) {
            let px = x + i * stepX,
                py = midY - history[i] * scale,
                nx = x + (i + 1) * stepX,
                ny = midY - history[i + 1] * scale;

            ctx.quadraticCurveTo(px, py, (px + nx) * 0.5, (py + ny) * 0.5)
        }

        ctx.lineTo(x + (len - 1) * stepX, midY - history[len - 1] * scale);
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth   = 1.65;
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Draws the laboratory graticule and rolling Probe A / Probe B traces.
     * @param {Object} data
     * @protected
     */
    drawWaveBay({ctx, h, pal, probeA, probeB, w, x, y}) {
        let me    = this,
            midY  = y + h * 0.5,
            histA = probeA?.history || [],
            histB = probeB?.history || [],
            peak  = 0.25;

        ctx.strokeStyle = pal.grid;
        ctx.lineWidth   = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

        ctx.beginPath();
        for (let i = 1; i < 4; i++) {
            let gx = x + (w * i) / 4;
            ctx.moveTo(gx, y);
            ctx.lineTo(gx, y + h)
        }
        ctx.moveTo(x, y + h * 0.25);
        ctx.lineTo(x + w, y + h * 0.25);
        ctx.moveTo(x, y + h * 0.75);
        ctx.lineTo(x + w, y + h * 0.75);
        ctx.stroke();

        ctx.strokeStyle = pal.axis;
        ctx.beginPath();
        ctx.moveTo(x, midY);
        ctx.lineTo(x + w, midY);
        ctx.stroke();

        for (let v of histA) peak = Math.max(peak, Math.abs(v));
        for (let v of histB) peak = Math.max(peak, Math.abs(v));

        me.drawTrace({color: pal.accentB, ctx, glow: pal.accentBGlw, h, history: histB, peak, w, x, y});
        me.drawTrace({color: pal.accentA, ctx, glow: pal.accentAGlw, h, history: histA, peak, w, x, y})
    }

    /**
     * @summary Classifies live interference contrast between Probe A and Probe B for the header badge.
     * @param {Object|null} probeA
     * @param {Object|null} probeB
     * @returns {{color: String, label: String}}
     * @protected
     */
    getInterferenceStatus(probeA, probeB) {
        let rmsA = probeA?.rms || 0,
            rmsB = probeB?.rms || 0,
            coh  = this.telemetry?.coherence || 0;

        if (rmsA < 0.04 && rmsB < 0.04) {
            return {color: 'muted', label: 'QUIET'}
        }

        if (probeA && probeB && (rmsA > rmsB * 1.9 || rmsB > rmsA * 1.9)) {
            return {color: 'ok', label: 'FRINGE CONTRAST'}
        }

        if (coh >= 0.45) {
            return {color: 'ok', label: 'CONSTRUCTIVE'}
        }

        if (coh <= -0.45) {
            return {color: 'warn', label: 'OUT OF PHASE'}
        }

        return {color: 'muted', label: 'LIVE'}
    }

    /**
     * @summary Receives 60 fps in-worker telemetry directly from `BenchRenderer` and paints immediately.
     * @param {Object} telemetry
     */
    ingestTelemetry(telemetry) {
        let me = this;

        me.telemetry = telemetry;

        if (me.context && me.canvas) {
            me.draw()
        }
    }

    /**
     * @summary Paints the opening oscilloscope frame as soon as the `OffscreenCanvas` mounts.
     */
    onGraphMounted() {
        this.draw()
    }

    /**
     * @summary No-op pause hook matching `SharedCanvas` lifecycle contract.
     */
    pause() {}

    /**
     * @summary Repaints when the canvas resumes visibility.
     */
    resume() {
        this.draw()
    }

    /**
     * @summary Remote RPC entry point for setting telemetry snapshots from the App Worker or unit specs.
     * @param {Object} data
     */
    setTelemetry(data) {
        this.ingestTelemetry(data)
    }

    /**
     * @summary Switches oscilloscope palette between `'dark'` and `'light'`.
     * @param {Object} data
     * @param {String} data.theme
     */
    setTheme({theme}) {
        this.theme = theme === 'light' ? 'light' : 'dark'
    }

    /**
     * @summary Resizes the HiDPI backing buffer and repaints immediately.
     * @param {Object} size
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas;

        if (!size || !canvas) {
            return
        }

        let dpr = Math.min(2, size.devicePixelRatio || 1),
            w   = Math.max(1, Math.round(size.width  || 300)),
            h   = Math.max(1, Math.round(size.height || 152));

        me.set({
            cssHeight: h,
            cssWidth : w,
            dpr
        });

        canvas.width  = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        me.draw()
    }

    /**
     * @summary Resolves once at least one oscilloscope frame has been drawn.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        let me = this;

        if (me.mountedDrawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => {
            me.waitResolvers.push(resolve)
        })
    }
}

export default Neo.setupClass(OscilloscopeRenderer);
