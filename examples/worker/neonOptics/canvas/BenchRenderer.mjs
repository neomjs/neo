import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import FrameClock     from '../../FrameClock.mjs';
import OpticsPhysics  from '../OpticsPhysics.mjs';
import OpticsSurface  from './OpticsSurface.mjs';

const SHADER_SPEC = {
    beam: {
        fsSrc: `#version 300 es
precision highp float;
in vec2  vLocal;
in float vSegLen;
in vec3  vColor;
in float vIntensity;
uniform float uLightMode;
out vec4 outColor;

void main() {
    float clampedX = clamp(vLocal.x, 0.0, vSegLen);
    float dist     = length(vec2(vLocal.x - clampedX, vLocal.y));

    float core = exp(-(dist * dist) / 2.2);
    float halo = exp(-(dist * dist) / 28.0) * 0.44;
    float wide = exp(-(dist * dist) / 110.0) * 0.14;

    // Physical additive emission inside the darkroom optical chamber (both dark obsidian & light Prussian blueprint)
    float energy = (core * 1.25 + halo + wide) * vIntensity * mix(1.38, 1.44, uLightMode);
    vec3  glow   = vColor * energy + vec3(core * core * vIntensity * 0.36);
    outColor     = vec4(glow, clamp(energy, 0.0, 1.0));
}`,
        uniforms: ['uBenchRect', 'uHalfWidth', 'uLightMode', 'uSize'],
        vsSrc   : `#version 300 es
layout(location = 0) in vec2  aCorner;
layout(location = 1) in vec4  aSeg;
layout(location = 2) in vec4  aColorInt;

uniform vec2  uSize;
uniform vec4  uBenchRect;
uniform float uHalfWidth;

out vec2  vLocal;
out float vSegLen;
out vec3  vColor;
out float vIntensity;

void main() {
    vec2  p1     = aSeg.xy;
    vec2  p2     = aSeg.zw;
    vec2  delta  = p2 - p1;
    float segLen = max(length(delta), 0.001);
    vec2  dir    = delta / segLen;
    vec2  perp   = vec2(-dir.y, dir.x);

    float along  = aCorner.x < 0.0 ? -uHalfWidth : segLen + uHalfWidth;
    float across = aCorner.y * uHalfWidth;
    vec2  benchP = p1 + dir * along + perp * across;

    vec2 px = uBenchRect.xy + (benchP / vec2(${OpticsPhysics.BENCH_WIDTH.toFixed(1)}, ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)})) * uBenchRect.zw;
    vec2 ndc = vec2((px.x / uSize.x) * 2.0 - 1.0, 1.0 - (px.y / uSize.y) * 2.0);

    gl_Position = vec4(ndc, 0.0, 1.0);
    vLocal      = vec2(along, across);
    vSegLen     = segLen;
    vColor      = aColorInt.rgb;
    vIntensity  = aColorInt.a;
}`
    },
    bg: {
        fsSrc: `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2  uSize;
uniform vec4  uBenchRect;
uniform float uLightMode;
uniform float uBlockRatio;
out vec4 outColor;

void main() {
    vec2 px    = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);
    vec2 bench = (px - uBenchRect.xy) / uBenchRect.zw * vec2(${OpticsPhysics.BENCH_WIDTH.toFixed(1)}, ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)});

    vec2  centered = (vUv - 0.5) * vec2(uSize.x / max(uSize.y, 1.0), 1.0);
    float vig      = smoothstep(1.05, 0.15, length(centered));

    // Recessed instrument mat outside the optical table; physical darkroom optical plate inside
    vec3 matCol   = mix(vec3(0.014, 0.020, 0.038), vec3(0.896, 0.920, 0.956), uLightMode);
    vec3 darkTbl  = mix(vec3(0.022, 0.034, 0.062), vec3(0.044, 0.066, 0.114), vig);
    vec3 lightTbl = mix(vec3(0.044, 0.092, 0.184), vec3(0.068, 0.132, 0.248), vig);
    vec3 tableCol = mix(darkTbl, lightTbl, uLightMode);

    vec2  edgeDist = min(bench, vec2(${OpticsPhysics.BENCH_WIDTH.toFixed(1)}, ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)}) - bench);
    float inBench  = step(0.0, edgeDist.x) * step(0.0, edgeDist.y);

    // Laser-etched 10mm minor & 50mm major breadboard grid + M6 tapped holes strictly inside the optical table
    vec2  minorD   = abs(fract(bench / 10.0 + 0.5) - 0.5) * 10.0;
    vec2  majorD   = abs(fract(bench / 50.0 + 0.5) - 0.5) * 50.0;
    float minor    = 1.0 - smoothstep(0.35, 1.05, min(minorD.x, minorD.y));
    float major    = 1.0 - smoothstep(0.45, 1.25, min(majorD.x, majorD.y));
    vec2  holeCell = (fract(bench / 50.0 + 0.5) - 0.5) * 50.0;
    float holeDist = length(holeCell);
    float holeDot  = 1.0 - smoothstep(1.3, 2.2, holeDist);
    float holeRing = smoothstep(2.0, 2.6, holeDist) * (1.0 - smoothstep(2.7, 3.3, holeDist));

    vec3 gridCol = mix(vec3(0.15, 0.30, 0.52), vec3(0.24, 0.48, 0.78), uLightMode);
    tableCol = mix(tableCol, gridCol, minor * mix(0.08, 0.12, uLightMode));
    tableCol = mix(tableCol, gridCol, major * mix(0.20, 0.26, uLightMode));
    tableCol = mix(tableCol, vec3(0.008, 0.014, 0.026), holeDot * 0.65);
    tableCol = mix(tableCol, mix(vec3(0.26, 0.60, 0.88), vec3(0.44, 0.74, 0.98), uLightMode), holeRing * 0.28);

    // Machined optical-table perimeter bezel + soft drop shadow on the surrounding chassis mat
    vec2  outDist = max(vec2(0.0), max(-bench, bench - vec2(${OpticsPhysics.BENCH_WIDTH.toFixed(1)}, ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)})));
    float shadow  = exp(-length(outDist) / 14.0) * (1.0 - inBench);
    vec3  col     = mix(matCol * mix(1.0, 1.0 - shadow * 0.16, uLightMode), tableCol, inBench);

    float minEdge = min(min(abs(bench.x), abs(bench.x - ${OpticsPhysics.BENCH_WIDTH.toFixed(1)})),
                        min(abs(bench.y), abs(bench.y - ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)})));
    float onSpan  = step(-2.5, edgeDist.x) * step(-2.5, edgeDist.y);
    float bezel   = (1.0 - smoothstep(0.0, 2.4, minEdge)) * onSpan;
    vec3  rimCol  = mix(vec3(0.26, 0.66, 0.94), vec3(0.20, 0.46, 0.78), uLightMode);
    col = mix(col, rimCol, bezel * 0.78);

    // During an intentional main-thread block, paint a subtle glowing amber-cyan progress bar at the top edge
    if (uBlockRatio > 0.0) {
        float barY = step(px.y, 5.0);
        float barX = step(vUv.x, uBlockRatio);
        vec3  barC = mix(vec3(0.18, 0.88, 1.0), vec3(1.0, 0.62, 0.16), uBlockRatio);
        col = mix(col, barC, barY * barX * 0.92);
    }

    outColor = vec4(col, 1.0);
}`,
        uniforms: ['uBenchRect', 'uBlockRatio', 'uLightMode', 'uSize'],
        vsSrc   : `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv         = aPos * 0.5 + 0.5;
}`
    },
    shape: {
        fsSrc: `#version 300 es
precision mediump float;
in vec4 vColor;
out vec4 outColor;
void main() {
    outColor = vColor;
}`,
        uniforms: ['uBenchRect', 'uSize'],
        vsSrc   : `#version 300 es
layout(location = 0) in vec2 aBenchPos;
layout(location = 1) in vec4 aColor;
uniform vec2 uSize;
uniform vec4 uBenchRect;
out vec4 vColor;
void main() {
    vec2 px  = uBenchRect.xy + (aBenchPos / vec2(${OpticsPhysics.BENCH_WIDTH.toFixed(1)}, ${OpticsPhysics.BENCH_HEIGHT.toFixed(1)})) * uBenchRect.zw;
    vec2 ndc = vec2((px.x / uSize.x) * 2.0 - 1.0, 1.0 - (px.y / uSize.y) * 2.0);
    gl_Position = vec4(ndc, 0.0, 1.0);
    vColor      = aColor;
}`
    }
};

/**
 * @summary WebGL2 OffscreenCanvas renderer for the Neon Optics bench running inside `Neo.worker.Canvas`.
 *
 * Traces spectral dispersion, total internal reflection, caustic cusps, and RK4 graded-index geodesics
 * directly inside the Canvas Worker, driving frames through `FrameClock` with reactive scene controls,
 * WebGL context-loss recovery inherited from `OpticsSurface`, and the freeze-proof clock-gap witness.
 *
 * @class Neo.examples.worker.neonOptics.canvas.BenchRenderer
 * @extends Neo.examples.worker.neonOptics.canvas.OpticsSurface
 * @singleton
 */
class BenchRenderer extends OpticsSurface {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.BenchRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.BenchRenderer',
        /**
         * Enables continuous Canvas-Worker prism/well oscillation.
         * @member {Boolean} autoSweep_=true
         * @reactive
         */
        autoSweep_: true,
        /**
         * Current optical bench elements pushed from the App Worker.
         * @member {Object[]} elements_=[]
         * @reactive
         */
        elements_: {
            [isDescriptor]: true,
            cloneOnGet    : 'none',
            value         : []
        },
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'announceBlock',
                'clearGraph',
                'getStats',
                'initGraph',
                'pause',
                'resume',
                'setAutoSweep',
                'setClock',
                'setScene',
                'setTheme',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * Currently selected optical element id highlighted on the bench.
         * @member {String|null} selectedId_=null
         * @reactive
         */
        selectedId_: null,
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Active main-thread freeze measurement window `{duration, end, frames, start}`, or `null` when idle.
     * @member {Object|null} blockWindow=null
     * @protected
     */
    blockWindow = null
    /**
     * Worker-to-worker clock arrival tracker used to verify zero stalls during a main-thread block.
     * @member {Object} clock={end:0,gap:0,last:0,text:null}
     * @protected
     */
    clock = {end: 0, gap: 0, last: 0, text: null}
    /**
     * Exponentially smoothed Canvas Worker frames per second.
     * @member {Number} fps=0
     * @protected
     */
    fps = 0
    /**
     * Coalesced animation frame clock driving continuous sweep and on-demand repaints.
     * @member {Neo.examples.worker.FrameClock|null} frameClock=null
     * @protected
     */
    frameClock = null
    /**
     * WebGL2 context owning the live `WebGLSync` handles currently queued in `frameFences`.
     * @member {WebGL2RenderingContext|null} frameFenceContext=null
     * @protected
     */
    frameFenceContext = null
    /**
     * Pending WebGL2 sync objects (`WebGLSync`) fencing in-flight GPU frames so the Canvas SharedWorker
     * stays bounded when software rasterizers lag behind the 60 Hz fallback timer.
     * @member {WebGLSync[]} frameFences=[]
     * @protected
     */
    frameFences = []
    /**
     * Worker rAF frames painted strictly during the most recent announced main-thread block.
     * @member {Number} lastBlockFrames=0
     * @protected
     */
    lastBlockFrames = 0
    /**
     * Timestamp of the previous rendered frame in ms.
     * @member {Number} lastFrameMs=0
     * @protected
     */
    lastFrameMs = 0
    /**
     * Latest spectral optical trace result.
     * @member {Object|null} lastTrace=null
     * @protected
     */
    lastTrace = null
    /**
     * Maximum number of WebGL2 frames permitted in flight before `onFrame` yields to let the GPU catch up.
     * @member {Number} maxInFlightFrames=2
     * @protected
     */
    maxInFlightFrames = 2
    /**
     * Bound frame handler passed to `FrameClock`.
     * @member {Function} onFrameTick=this.onFrame.bind(this)
     * @protected
     */
    onFrameTick = this.onFrame.bind(this)
    /**
     * Phase accumulator (radians) for Canvas-Worker auto-sweep oscillation.
     * @member {Number} sweepPhase=0
     * @protected
     */
    sweepPhase = 0
    /**
     * Marks the optical ray trace stale so the next frame retraces before drawing.
     * @member {Boolean} traceDirty=true
     * @protected
     */
    traceDirty = true

    /**
     * @summary Creates the `FrameClock` after config processing so non-empty initial configs remain safe.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.frameClock = Neo.create(FrameClock, {onFrame: me.onFrameTick})
    }

    /**
     * @summary Marks the trace dirty and schedules a frame when `autoSweep` toggles after construction.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAutoSweep(value, oldValue) {
        this.traceDirty = true;

        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Marks the trace dirty and schedules a repaint when `elements` changes after construction.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetElements(value, oldValue) {
        this.traceDirty = true;

        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Requests a repaint when the highlighted `selectedId` changes after construction.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSelectedId(value, oldValue) {
        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Announces an intentional main-thread block so the Canvas Worker visibly drives the sweep
     * progress bar and records frames painted while the main thread is halted.
     * @param {Object} data
     * @param {Number} data.duration Duration in ms
     */
    announceBlock({duration}) {
        let me  = this,
            now = performance.now(),
            dur = Math.max(200, duration || 3000);

        me.set({
            blockWindow    : {duration: dur, end: now + dur, frames: 0, start: now},
            lastBlockFrames: 0
        });
        Object.assign(me.clock, {end: now + dur, gap: 0, last: now});
        me.requestDraw()
    }

    /**
     * @summary Cancels the frame clock, clears GPU and freeze-proof state, and releases the graph binding.
     * @param {Object} [data] Optional canvas/window guard payload
     */
    clearGraph(data) {
        let me                  = this,
            {canvasId, context} = me;

        super.clearGraph(data);

        if (canvasId && !me.canvasId) {
            me.frameClock?.cancel();
            me.releaseFrameFences(me.frameFenceContext || context);
            me.set({
                blockWindow    : null,
                lastBlockFrames: 0,
                lastFrameMs    : 0
            });
            Object.assign(me.clock, {end: 0, gap: 0, last: 0, text: null})
        }
    }

    /**
     * @summary Computes the uniform aspect-preserving bench rectangle `[x, y, w, h]` inside the drawing buffer.
     * @param {Number} width Drawing buffer width in px
     * @param {Number} height Drawing buffer height in px
     * @returns {Number[]}
     * @protected
     */
    computeBenchRect(width, height) {
        let pad    = Math.min(width, height) * 0.024,
            availW = Math.max(1, width - pad * 2),
            availH = Math.max(1, height - pad * 2),
            scale  = Math.min(availW / OpticsPhysics.BENCH_WIDTH, availH / OpticsPhysics.BENCH_HEIGHT),
            bw     = OpticsPhysics.BENCH_WIDTH * scale,
            bh     = OpticsPhysics.BENCH_HEIGHT * scale;

        return [(width - bw) * 0.5, (height - bh) * 0.5, bw, bh]
    }

    /**
     * @summary Destroys the frame clock, pending GPU fences, context-loss listeners, and GPU programs.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.frameClock?.destroy();
        me.releaseFrameFences(me.frameFenceContext || me.context);
        super.destroy(...args)
    }

    /**
     * @summary Retires signaled (or non-pending) WebGL2 frame fences from the head of the in-flight queue.
     * @param {WebGL2RenderingContext|null} [gl] Target WebGL2 context (defaults to owning fence context or current context)
     * @protected
     */
    drainFrameFences(gl) {
        let me     = this,
            fences = me.frameFences;

        if (fences.length === 0) {
            return
        }

        if (gl === undefined) {
            gl = me.frameFenceContext || me.context
        }

        let hasFenceApi = me.hasGpuFenceSupport(gl),
            sync;

        while (fences.length > 0) {
            if (hasFenceApi && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.UNSIGNALED) {
                break
            }

            sync = fences.shift();
            hasFenceApi && gl.deleteSync(sync)
        }

        if (fences.length === 0 && !hasFenceApi) {
            me.frameFenceContext = null
        }
    }

    /**
     * @summary Returns the live elements array with smooth Canvas-Worker-driven auto-sweep modulation applied
     * to the primary optical element when `autoSweep` or `blockWindow` is active.
     * @returns {Object[]}
     * @protected
     */
    getAnimatedElements() {
        let me        = this,
            isBlocked = Boolean(me.blockWindow);

        if (!me.autoSweep && !isBlocked) {
            return me.elements
        }

        let amp       = isBlocked ? 14 : 6.5,
            deltaDeg  = Math.sin(me.sweepPhase) * amp,
            targetIdx = me.elements.findIndex(e => e.active !== false && (e.kind === 'prism' || e.kind === 'lens' || e.kind === 'well' || e.kind === 'mirror'));

        if (targetIdx < 0) {
            return me.elements
        }

        return me.elements.map((el, idx) => {
            if (idx !== targetIdx) {
                return el
            }

            if (el.kind === 'well') {
                return {...el, y: el.y + Math.sin(me.sweepPhase) * (isBlocked ? 38 : 18)}
            }

            return {...el, angle: (el.angle || 0) + deltaDeg}
        })
    }

    /**
     * @summary Returns the longest gap (ms) between App-Worker clock arrivals during the last announced block.
     * @returns {Number}
     * @protected
     */
    getClockGap() {
        let {end, gap, last} = this.clock;

        return Math.round(last && last < end ? Math.max(gap, Math.min(performance.now(), end) - last) : gap)
    }

    /**
     * @summary Returns the bench GLSL shader sources and uniform names for `OpticsSurface#buildGlPrograms`.
     * @returns {Object}
     * @protected
     */
    getShaderSpec() {
        return SHADER_SPEC
    }

    /**
     * @summary Returns live worker frame counter, block-only worker rAF frames, clock arrival gap, FPS, and ray stats.
     * @returns {Object}
     */
    getStats() {
        let me = this;

        return {
            autoSweep  : me.autoSweep,
            blockFrames: me.blockWindow ? me.blockWindow.frames : me.lastBlockFrames,
            clockGap   : me.getClockGap(),
            drawn      : me.drawn,
            fps        : Math.round(me.fps),
            frames     : me.frames,
            stats      : me.lastTrace?.stats || null
        }
    }

    /**
     * @summary Returns true when the given WebGL2 context is live and exposes fence sync APIs and constants.
     * @param {WebGL2RenderingContext|null} [gl=this.context] Target WebGL2 context
     * @returns {Boolean}
     * @protected
     */
    hasGpuFenceSupport(gl=this.context) {
        return Boolean(
            gl &&
            !gl.isContextLost?.() &&
            typeof gl.SYNC_GPU_COMMANDS_COMPLETE === 'number' &&
            typeof gl.SYNC_STATUS                === 'number' &&
            typeof gl.UNSIGNALED                 === 'number' &&
            typeof gl.deleteSync                 === 'function' &&
            typeof gl.fenceSync                  === 'function' &&
            typeof gl.flush                      === 'function' &&
            typeof gl.getSyncParameter           === 'function'
        )
    }

    /**
     * @summary Cancels scheduled frames and clears GPU handles and pending fences when the WebGL2 context is lost.
     * @param {Event} event
     * @protected
     */
    onContextLost(event) {
        let me = this;

        me.frameClock?.cancel();
        me.frameFenceContext = null;
        me.frameFences       = [];
        super.onContextLost(event)
    }

    /**
     * @summary Rebuilds WebGL2 programs, marks the trace dirty, and resumes painting once the context restores.
     * @protected
     */
    onContextRestored() {
        this.traceDirty = true;
        super.onContextRestored()
    }

    /**
     * @summary Runs one granted `FrameClock` tick with WebGL2 fence backpressure so the Canvas Worker stays responsive.
     * @param {Number} now
     * @protected
     */
    onFrame(now) {
        let me = this;

        if (!me.canRender) {
            return
        }

        me.drainFrameFences();

        if (me.frameFences.length >= me.maxInFlightFrames) {
            me.frameClock?.request();
            return
        }

        me.renderFrame(now);

        if (me.canRender && me.canvas?.width > 0 && me.canvas?.height > 0 && me.hasGpuFenceSupport(me.context)) {
            let gl   = me.context,
                sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

            if (sync) {
                me.frameFenceContext = gl;
                me.frameFences.push(sync);
                gl.flush()
            }
        }

        if (me.canRender && (me.autoSweep || me.blockWindow)) {
            me.frameClock?.request()
        }
    }

    /**
     * @summary Compiles WebGL2 programs, preserves live-context pending fences across same-context re-init,
     * retires stale fences on their owning context when rebinding, and schedules the first frame on mount.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        if (me.frameFenceContext && me.frameFenceContext !== me.context) {
            me.releaseFrameFences(me.frameFenceContext)
        } else if (me.frameFenceContext?.isContextLost?.()) {
            me.frameFenceContext = null;
            me.frameFences       = []
        }

        super.onGraphMounted();

        if (me.context && !me.frameFenceContext) {
            me.frameFenceContext = me.context
        }

        me.traceDirty = true;
        me.requestDraw()
    }

    /**
     * @summary Suspends `FrameClock` scheduling while the host window is hidden.
     */
    pause() {
        this.frameClock?.cancel();
        super.pause()
    }

    /**
     * @summary Deletes all pending WebGL2 frame fences when their owning context is still live and clears the queue.
     * @param {WebGL2RenderingContext|null} [gl] Target WebGL2 context (defaults to owning fence context or current context)
     * @protected
     */
    releaseFrameFences(gl) {
        let me     = this,
            fences = me.frameFences;

        if (gl === undefined) {
            gl = me.frameFenceContext || me.context
        }

        me.frameFenceContext = null;
        me.frameFences       = [];

        if (fences.length === 0 || !me.hasGpuFenceSupport(gl)) {
            return
        }

        for (let sync of fences) {
            gl.deleteSync(sync)
        }
    }

    /**
     * @summary Paints one complete WebGL2 frame: breadboard grid, optical glass bodies, and additive spectral caustics.
     * @param {Number} now High-resolution timestamp
     * @protected
     */
    renderFrame(now) {
        let me     = this,
            gl     = me.context,
            canvas = me.canvas,
            progs  = me.glPrograms;

        if (!me.canRender || !canvas || canvas.width === 0 || canvas.height === 0) {
            return
        }

        let dt = me.lastFrameMs ? Math.min(0.1, (now - me.lastFrameMs) / 1000) : 0.016;

        me.lastFrameMs = now;

        if (dt > 0) {
            let instFps = 1 / dt;

            me.fps = me.fps ? me.fps * 0.88 + instFps * 0.12 : instFps
        }

        let blockRatio = 0;

        if (me.blockWindow) {
            let elapsed = now - me.blockWindow.start;

            if (elapsed >= me.blockWindow.duration) {
                me.lastBlockFrames = me.blockWindow.frames;
                me.blockWindow     = null
            } else {
                blockRatio = Math.max(0.02, Math.min(1, elapsed / me.blockWindow.duration));
                me.blockWindow.frames++
            }
        }

        if (me.autoSweep || me.blockWindow) {
            me.sweepPhase += dt * (me.blockWindow ? 2.1 : 0.72);
            me.traceDirty  = true
        }

        let animated = me.getAnimatedElements();

        if (me.traceDirty || !me.lastTrace) {
            me.lastTrace  = OpticsPhysics.traceBench(animated);
            me.traceDirty = false
        }

        let w         = canvas.width,
            h         = canvas.height,
            benchRect = me.computeBenchRect(w, h),
            lightMode = me.theme === 'light' ? 1.0 : 0.0;

        gl.viewport(0, 0, w, h);

        // Pass 1: Obsidian / Blueprint Optical Breadboard
        gl.disable(gl.BLEND);
        gl.useProgram(progs.bg.prog);
        gl.bindVertexArray(progs.bg.vao);
        gl.uniform2f(progs.bg.uSize, w, h);
        gl.uniform4f(progs.bg.uBenchRect, benchRect[0], benchRect[1], benchRect[2], benchRect[3]);
        gl.uniform1f(progs.bg.uLightMode, lightMode);
        gl.uniform1f(progs.bg.uBlockRatio, blockRatio);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2: Optical glass bodies, mirrors, GRIN manifold rings, and handles
        let shapeVerts = me.buildShapeVertices(animated);

        if (shapeVerts.length > 0) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.useProgram(progs.shape.prog);
            gl.bindVertexArray(progs.shape.vao);
            gl.uniform2f(progs.shape.uSize, w, h);
            gl.uniform4f(progs.shape.uBenchRect, benchRect[0], benchRect[1], benchRect[2], benchRect[3]);
            gl.bindBuffer(gl.ARRAY_BUFFER, progs.shape.buf);
            gl.bufferData(gl.ARRAY_BUFFER, shapeVerts, gl.DYNAMIC_DRAW);
            gl.drawArrays(gl.TRIANGLES, 0, shapeVerts.length / 6)
        }

        // Pass 3: Additive glowing spectral beams & caustics
        let {segmentCount, segments} = me.lastTrace;

        if (segmentCount > 0) {
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            gl.useProgram(progs.beam.prog);
            gl.bindVertexArray(progs.beam.vao);
            gl.uniform2f(progs.beam.uSize, w, h);
            gl.uniform4f(progs.beam.uBenchRect, benchRect[0], benchRect[1], benchRect[2], benchRect[3]);
            gl.uniform1f(progs.beam.uHalfWidth, 12.0);
            gl.uniform1f(progs.beam.uLightMode, lightMode);
            gl.bindBuffer(gl.ARRAY_BUFFER, progs.beam.instanceBuf);
            gl.bufferData(gl.ARRAY_BUFFER, segments, gl.DYNAMIC_DRAW);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segmentCount)
        }

        gl.bindVertexArray(null);
        me.frames++;

        if (!me.drawn) {
            me.drawn = true;
            me.resolveWaiters(true)
        }
    }

    /**
     * @summary Schedules the next frame on `FrameClock` when the WebGL2 surface is ready to draw.
     * @protected
     */
    requestDraw() {
        if (this.canRender) {
            this.frameClock?.request()
        }
    }

    /**
     * @summary Resumes rendering when the host window becomes visible again.
     */
    resume() {
        let me = this;

        if (me.isPaused) {
            me.isPaused = false;
            me.requestDraw()
        }
    }

    /**
     * @summary Toggles continuous Canvas-Worker-driven prism/well sweep animation.
     * @param {Object} data
     * @param {Boolean} data.enabled
     */
    setAutoSweep({enabled}) {
        let me   = this,
            next = Boolean(enabled);

        me.autoSweep = next;

        if (next) {
            me.requestDraw()
        }
    }

    /**
     * @summary Records App-Worker clock arrivals directly over the worker channel to measure arrival gaps during a main-thread block.
     * @param {Object} data
     * @param {String} data.text
     */
    setClock({text}) {
        let {clock} = this,
            now     = performance.now();

        if (clock.last && clock.last < clock.end) {
            clock.gap = Math.max(clock.gap, Math.min(now, clock.end) - clock.last)
        }

        Object.assign(clock, {last: now, text})
    }

    /**
     * @summary Receives the latest bench elements and selection from the App Worker and schedules a repaint.
     * @param {Object} data
     * @param {Object[]} data.elements
     * @param {String|null} [data.selectedId=null]
     */
    setScene({elements, selectedId=null}) {
        let me = this;

        me.set({
            elements  : Array.isArray(elements) ? elements : [],
            selectedId,
            traceDirty: true
        });
        me.requestDraw()
    }

    /**
     * @summary Resizes the WebGL2 drawing buffer at full device pixel ratio and schedules a repaint.
     * @param {Object} size
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas,
            dpr    = Math.min(2, size?.devicePixelRatio || 1);

        me.canvasSize = size;

        if (!canvas || !size?.width || !size?.height) {
            return
        }

        me.dpr        = dpr;
        canvas.width  = Math.max(1, Math.round(size.width * dpr));
        canvas.height = Math.max(1, Math.round(size.height * dpr));
        me.requestDraw()
    }
}

export default Neo.setupClass(BenchRenderer);
