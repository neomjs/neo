import Base                 from '../../../../src/canvas/Base.mjs';
import OscilloscopeRenderer from './OscilloscopeRenderer.mjs';
import Presets              from '../Presets.mjs';
import WaveSolver           from './WaveSolver.mjs';

const
    DEG_TO_RAD  = Math.PI / 180,
    HISTORY_LEN = 48,
    hasRaf      = typeof requestAnimationFrame === 'function';

const DISPLAY_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv         = aPos * 0.5 + 0.5;
}`;

const DISPLAY_FS = `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uState;
uniform sampler2D uMedium;
uniform vec2      uSize;
uniform vec4      uTankRect;
uniform vec2      uTexel;
uniform float     uLightMode;
uniform float     uPackedMode;
uniform int       uVizMode;

out vec4 outColor;

vec4 decodeState(vec4 raw) {
    if (uPackedMode > 0.5) {
        return vec4((raw.r - 0.5) * 4.0, (raw.g - 0.5) * 4.0, raw.b / 1.6, (raw.a - 0.5) * 2.0);
    }
    return raw;
}

void main() {
    vec2 px    = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);
    vec2 tankN = (px - uTankRect.xy) / uTankRect.zw;

    vec3 chassisDark  = vec3(0.018, 0.026, 0.046);
    vec3 chassisLight = vec3(0.905, 0.928, 0.962);
    vec3 chassis      = mix(chassisDark, chassisLight, uLightMode);

    if (tankN.x < 0.0 || tankN.x > 1.0 || tankN.y < 0.0 || tankN.y > 1.0) {
        outColor = vec4(chassis, 1.0);
        return;
    }

    vec2 uv  = vec2(tankN.x, 1.0 - tankN.y);
    vec4 st  = decodeState(texture(uState, uv));
    vec4 med = texture(uMedium, uv);

    float u  = st.r;
    float uL = decodeState(texture(uState, uv - vec2(uTexel.x, 0.0))).r;
    float uR = decodeState(texture(uState, uv + vec2(uTexel.x, 0.0))).r;
    float uD = decodeState(texture(uState, uv - vec2(0.0, uTexel.y))).r;
    float uU = decodeState(texture(uState, uv + vec2(0.0, uTexel.y))).r;

    vec2  grad   = vec2(uR - uL, uU - uD) * 2.4;
    vec3  normal = normalize(vec3(-grad.x, -grad.y, 0.42));
    vec3  lightD = normalize(vec3(-0.35, 0.48, 0.80));
    float spec   = pow(max(dot(normal, lightD), 0.0), 22.0);
    float energy = sqrt(max(st.b, 0.0)) * 2.25;

    // Subtle refracted millimeter optical tank grid under the wave surface
    vec2  tankMm  = (tankN + grad * 0.008) * vec2(${Presets.TANK_WIDTH.toFixed(1)}, ${Presets.TANK_HEIGHT.toFixed(1)});
    vec2  minorD  = abs(fract(tankMm / 25.0 + 0.5) - 0.5) * 25.0;
    vec2  majorD  = abs(fract(tankMm / 100.0 + 0.5) - 0.5) * 100.0;
    float gridMin = 1.0 - smoothstep(0.4, 1.3, min(minorD.x, minorD.y));
    float gridMaj = 1.0 - smoothstep(0.5, 1.6, min(majorD.x, majorD.y));

    vec3 baseDark  = vec3(0.022, 0.039, 0.078);
    vec3 baseLight = vec3(0.055, 0.115, 0.220);
    vec3 col       = mix(baseDark, baseLight, uLightMode);
    vec3 gridCol   = mix(vec3(0.16, 0.34, 0.58), vec3(0.28, 0.56, 0.86), uLightMode);
    col = mix(col, gridCol, gridMin * 0.09 + gridMaj * 0.20);

    if (uVizMode == 1) {
        // Intensity / Interference Fringes heatmap with logarithmic dynamic-range compression
        float e  = clamp(pow(energy * 0.92, 0.54), 0.0, 1.0);
        vec3  c1 = mix(col, vec3(0.06, 0.44, 0.86), smoothstep(0.03, 0.34, e));
        vec3  c2 = mix(c1,  vec3(0.16, 0.92, 0.98), smoothstep(0.28, 0.62, e));
        vec3  c3 = mix(c2,  vec3(1.00, 0.78, 0.28), smoothstep(0.56, 0.86, e));
        col      = mix(c3,  vec3(1.00, 0.99, 0.95), smoothstep(0.84, 1.00, e));
    } else if (uVizMode == 2) {
        // Cyclic Phase Field (boosted far-field visibility to reveal wavefront bending & diffraction)
        float mag   = clamp(pow(length(vec2(u, st.a * 2.0)) * 1.9, 0.65), 0.0, 1.0);
        float angle = atan(st.a * 2.0, u);
        vec3  phase = 0.5 + 0.5 * cos(angle + vec3(0.0, 2.094, 4.188));
        col         = mix(col, phase * 1.12, smoothstep(0.04, 0.32, mag));
    } else {
        // Default: Wave + Specular Caustics + Subtle Interference Fringe Glow (tanh dynamic-range boost)
        float uTone = tanh(u * 2.15);
        float pos   = max(uTone, 0.0);
        float neg   = max(-uTone, 0.0);
        float eSoft = clamp(pow(energy * 0.9, 0.58), 0.0, 1.0);
        vec3  crestCol  = mix(vec3(0.14, 0.88, 1.00), vec3(0.32, 0.94, 1.00), uLightMode);
        vec3  troughCol = mix(vec3(0.28, 0.22, 0.74), vec3(0.03, 0.08, 0.24), uLightMode);
        vec3  fringeCol = mix(vec3(1.00, 0.76, 0.30), vec3(0.22, 0.72, 1.00), uLightMode);

        col = mix(col, troughCol, neg * 0.84);
        col = mix(col, crestCol,  pos * 0.92);
        col += fringeCol * smoothstep(0.24, 0.92, eSoft) * 0.26;
        col += vec3(0.88, 0.97, 1.00) * spec * 0.60;
    }

    // Refractive glass lens tint & internal shimmer
    if (med.a > 0.58 && med.a < 0.75) {
        col = mix(col, vec3(0.18, 0.80, 0.98), 0.20);
    }

    // Subtle interior backing for solid barriers (crisp smooth vector edges paint in the overlay pass)
    if (med.r > 0.5) {
        col = mix(col, vec3(0.04, 0.07, 0.13), 0.65);
    }

    // Soft outer tank bezel frame
    float edgePx = min(min(px.x - uTankRect.x, uTankRect.x + uTankRect.z - px.x),
                       min(px.y - uTankRect.y, uTankRect.y + uTankRect.w - px.y));
    float rim    = 1.0 - smoothstep(0.0, 2.2, edgePx);
    vec3  rimCol = mix(vec3(0.24, 0.72, 0.96), vec3(0.22, 0.50, 0.82), uLightMode);
    col = mix(col, rimCol, rim * 0.72);

    outColor = vec4(col, 1.0);
}`;

const SHAPE_VS = `#version 300 es
layout(location = 0) in vec2 aTankPos;
layout(location = 1) in vec4 aColor;
uniform vec2 uSize;
uniform vec4 uTankRect;
out vec4 vColor;
void main() {
    vec2 px  = uTankRect.xy + (aTankPos / vec2(${Presets.TANK_WIDTH.toFixed(1)}, ${Presets.TANK_HEIGHT.toFixed(1)})) * uTankRect.zw;
    vec2 ndc = vec2((px.x / uSize.x) * 2.0 - 1.0, 1.0 - (px.y / uSize.y) * 2.0);
    gl_Position = vec4(ndc, 0.0, 1.0);
    vColor      = aColor;
}`;

const SHAPE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
    outColor = vColor;
}`;

/**
 * @summary WebGL2 Canvas Worker renderer driving Resonance Table's real-time wave tank and hardware overlays.
 *
 * Runs completely inside `Neo.worker.Canvas` (`OffscreenCanvas`), advancing `WaveSolver` at 60 fps and
 * compositing specular wave caustics, energy fringes, refractive glass outlines, emitter resonance rings,
 * and selection handles cleanly in both dark and light theme schemes.
 *
 * @class Neo.examples.worker.resonanceTable.canvas.BenchRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class BenchRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.canvas.BenchRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.canvas.BenchRenderer',
        /**
         * @member {Object} contextAttributes={alpha:false,antialias:true,powerPreference:'high-performance'}
         */
        contextAttributes: {
            alpha          : false,
            antialias      : true,
            powerPreference: 'high-performance'
        },
        /**
         * @member {String} contextType='webgl2'
         */
        contextType: 'webgl2',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addImpulse',
                'announceBlock',
                'clearGraph',
                'clearWave',
                'finishBlock',
                'getStats',
                'getTelemetry',
                'initGraph',
                'pause',
                'resume',
                'setClock',
                'setPlaying',
                'setScene',
                'setSimOptions',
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
        singleton: true
    }

    /**
     * Active freeze-recording buffer (`{clocks: Number[], frames: {steps: Number, t: Number}[]}`), or `null` when idle.
     * @member {Object|null} blockRecording=null
     * @protected
     */
    blockRecording = null
    /**
     * Latest App-Worker clock text observed over the worker channel.
     * @member {Object} clock
     * @protected
     */
    clock = {text: ''}
    /**
     * @member {Object[]} elements=[]
     */
    elements = []
    /** @member {Number} fps=0 */
    fps = 0
    /** @member {Number} fpsFrames=0 */
    fpsFrames = 0
    /** @member {Number} fpsStamp=0 */
    fpsStamp = 0
    /** @member {Number} frameCount=0 */
    frameCount = 0
    /** @member {Object|null} glProgs=null */
    glProgs = null
    /** @member {Boolean} isPlaying=true */
    isPlaying = true
    /**
     * Summarized stats from the last completed proven inside-stall interval.
     * @member {Object} lastBlockStats
     * @protected
     */
    lastBlockStats = {clockGap: 0, clockWrites: 0, frames: 0, overlapMs: 0, steps: 0}
    /** @member {Number} lastSampledStep=-1 */
    lastSampledStep = -1
    /** @member {Object|null} lastTelemetry=null */
    lastTelemetry = null
    /** @member {Boolean} mountedDrawn=false */
    mountedDrawn = false
    /**
     * Rolling per-probe displacement history ring buffers (`Map<String, Number[]>`).
     * @member {Map} probeHistories
     */
    probeHistories = new Map()
    /** @member {String|null} selectedId=null */
    selectedId = null
    /** @member {Neo.examples.worker.resonanceTable.canvas.WaveSolver|null} solver=null */
    solver = null
    /** @member {Number} vizMode=0 */
    vizMode = 0
    /**
     * @member {Function[]} waitResolvers=[]
     */
    waitResolvers = []

    /**
     * @summary Injects a pointer wave impulse into the live PDE tank.
     * @param {Object} data
     */
    addImpulse(data) {
        this.solver?.addImpulse(data)
    }

    /**
     * @summary Arms timestamped frame and clock-arrival recording before a main-thread block without altering playback state.
     */
    announceBlock() {
        let me = this;

        Object.assign(me, {
            blockRecording: {clocks: [], frames: []},
            lastBlockStats: {clockGap: 0, clockWrites: 0, frames: 0, overlapMs: 0, steps: 0}
        });
        me.startLoop()
    }

    /**
     * @summary Releases WebGL2 programs, solver buffers, and the render loop cleanly.
     * @param {Object} data
     */
    clearGraph(data) {
        let me = this;

        me.stopLoop();
        me.solver?.destroy();
        me.solver = null;

        if (me.context && me.glProgs) {
            let gl = me.context;
            gl.deleteProgram(me.glProgs.display.prog);
            gl.deleteVertexArray(me.glProgs.display.vao);
            gl.deleteBuffer(me.glProgs.display.buf);
            gl.deleteProgram(me.glProgs.shape.prog);
            gl.deleteVertexArray(me.glProgs.shape.vao);
            gl.deleteBuffer(me.glProgs.shape.buf)
        }

        me.set({
            blockRecording : null,
            clock          : {text: ''},
            glProgs        : null,
            lastBlockStats : {clockGap: 0, clockWrites: 0, frames: 0, overlapMs: 0, steps: 0},
            lastSampledStep: -1,
            lastTelemetry  : null,
            mountedDrawn   : false
        });
        me.probeHistories.clear();
        super.clearGraph(data)
    }

    /**
     * @summary Calms the wave field back to zero displacement.
     */
    clearWave() {
        let me = this;

        me.probeHistories.clear();
        me.lastSampledStep = -1;
        me.lastTelemetry   = null;
        me.solver?.clearWave()
    }

    /**
     * @summary Samples active hydrophone probes, updates rolling waveform buffers when solver time advances, and feeds `OscilloscopeRenderer`.
     * @returns {Object}
     * @protected
     */
    collectTelemetry() {
        let me           = this,
            probes       = me.elements.filter(el => el.kind === 'probe'),
            stepCount    = me.solver?.stepCount || 0,
            shouldAppend = Boolean(me.solver && stepCount !== me.lastSampledStep),
            samples      = me.solver ? me.solver.sampleProbes(probes) : [],
            emitter      = me.elements.find(el => el.kind === 'emitter'),
            out          = [];

        for (let sample of samples) {
            let hist = me.probeHistories.get(sample.id);

            if (!hist) {
                hist = [];
                me.probeHistories.set(sample.id, hist)
            }

            if (shouldAppend || !hist.length) {
                hist.push(sample.u);
                if (hist.length > HISTORY_LEN) {
                    hist.shift()
                }
            }

            out.push({
                ...sample,
                history: hist.slice()
            })
        }

        if (shouldAppend) {
            me.lastSampledStep = stepCount
        }

        let coherence    = 0,
            phaseDiffDeg = 0;

        if (out.length >= 2) {
            let hA  = out[0].history,
                hB  = out[1].history,
                len = Math.min(hA.length, hB.length),
                dot = 0,
                nA  = 0,
                nB  = 0,
                dp  = out[0].phase - out[1].phase;

            for (let i = 0; i < len; i++) {
                dot += hA[i] * hB[i];
                nA  += hA[i] * hA[i];
                nB  += hB[i] * hB[i]
            }

            if (nA > 1e-6 && nB > 1e-6) {
                coherence = Math.max(-1, Math.min(1, dot / Math.sqrt(nA * nB)))
            }

            dp           = Math.atan2(Math.sin(dp), Math.cos(dp));
            phaseDiffDeg = Math.round(Math.abs(dp) * (180 / Math.PI))
        }

        let telemetry = {
            coherence,
            emitterHz : Math.round((emitter?.frequency || 0.36) * 100),
            fps       : me.fps,
            frameCount: me.frameCount,
            gpuFbo    : Boolean(me.solver?.useGpuFbo),
            gridH     : me.solver?.gridH || 0,
            gridW     : me.solver?.gridW || 0,
            phaseDiffDeg,
            probes    : out,
            stepCount : me.solver?.stepCount || 0
        };

        me.lastTelemetry = telemetry;
        OscilloscopeRenderer.ingestTelemetry(telemetry);

        return telemetry
    }

    /**
     * @summary Compiles and links a WebGL2 vertex + fragment shader program.
     * @param {Object} data
     * @param {String} data.fsSrc
     * @param {WebGL2RenderingContext} data.gl
     * @param {String} data.vsSrc
     * @returns {WebGLProgram}
     * @protected
     */
    compileProgram({fsSrc, gl, vsSrc}) {
        let vs   = gl.createShader(gl.VERTEX_SHADER),
            fs   = gl.createShader(gl.FRAGMENT_SHADER),
            prog = gl.createProgram();

        gl.shaderSource(vs, vsSrc);
        gl.compileShader(vs);

        if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
            console.error('Resonance Table VS compile error:', gl.getShaderInfoLog(vs))
        }

        gl.shaderSource(fs, fsSrc);
        gl.compileShader(fs);

        if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
            console.error('Resonance Table FS compile error:', gl.getShaderInfoLog(fs))
        }

        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.error('Resonance Table program link error:', gl.getProgramInfoLog(prog))
        }

        gl.deleteShader(vs);
        gl.deleteShader(fs);

        return prog
    }

    /**
     * @summary Computes the centered aspect-preserving pixel rect `{x, y, w, h}` of the `1000 × 620` tank.
     * @param {Number} width Canvas device width
     * @param {Number} height Canvas device height
     * @returns {{h: Number, w: Number, x: Number, y: Number}}
     * @protected
     */
    computeTankRect(width, height) {
        let pad    = Math.min(width, height) * 0.02,
            availW = Math.max(1, width - pad * 2),
            availH = Math.max(1, height - pad * 2),
            scale  = Math.min(availW / Presets.TANK_WIDTH, availH / Presets.TANK_HEIGHT),
            w      = Presets.TANK_WIDTH * scale,
            h      = Presets.TANK_HEIGHT * scale;

        return {
            h,
            w,
            x: (width - w) * 0.5,
            y: (height - h) * 0.5
        }
    }

    /**
     * @summary Finalizes freeze measurement strictly over the proven inside-stall interval `[start, end]` and returns updated stats.
     * @param {Object} [data={}]
     * @param {Number} [data.end=0] Guaranteed upper bound inside the main-thread stall (`tDispatch + blocked`)
     * @param {Number} [data.start=0] Guaranteed lower bound inside the main-thread stall (`tResolve - blocked`)
     * @returns {Object}
     */
    finishBlock({end=0, start=0}={}) {
        let me          = this,
            rec         = me.blockRecording,
            overlapMs   = end > start ? Math.round(end - start) : 0,
            frames      = 0,
            steps       = 0,
            clockWrites = 0,
            clockGap    = 0;

        if (rec && overlapMs > 0) {
            for (let f of rec.frames) {
                if (f.t >= start && f.t <= end) {
                    frames++;
                    steps += f.steps
                }
            }

            let prev = start;

            for (let t of rec.clocks) {
                if (t >= start && t <= end) {
                    clockWrites++;
                    clockGap = Math.max(clockGap, t - prev);
                    prev     = t
                }
            }

            clockGap = Math.round(Math.max(clockGap, end - prev))
        }

        me.blockRecording = null;
        me.lastBlockStats = {clockGap, clockWrites, frames, overlapMs, steps};

        return me.getStats()
    }

    /**
     * @summary Returns live Canvas Worker performance, proven inside-stall frame/step counts, clock cadence, and solver telemetry.
     * @returns {Object}
     */
    getStats() {
        let me = this,
            bs = me.lastBlockStats;

        return {
            blockFrames: bs.frames,
            blockSteps : bs.steps,
            clockGap   : bs.clockGap,
            clockWrites: bs.clockWrites,
            fps        : me.fps,
            frameCount : me.frameCount,
            gpuFbo     : Boolean(me.solver?.useGpuFbo),
            gridH      : me.solver?.gridH || 0,
            gridW      : me.solver?.gridW || 0,
            overlapMs  : bs.overlapMs,
            stepCount  : me.solver?.stepCount || 0
        }
    }

    /**
     * @summary Returns the latest combined solver + hydrophone telemetry snapshot to the App Worker.
     * @returns {Object}
     */
    getTelemetry() {
        return this.lastTelemetry || this.collectTelemetry()
    }

    /**
     * @summary Returns a shared-epoch high-resolution timestamp in ms aligned across App and Canvas workers.
     * @returns {Number}
     * @protected
     */
    nowEpoch() {
        return (performance.timeOrigin || 0) + performance.now()
    }

    /**
     * @summary Initializes WebGL2 display/overlay shaders and `WaveSolver` once the canvas mounts.
     * @protected
     */
    onGraphMounted() {
        let me = this,
            gl = me.context;

        if (!gl) {
            return
        }

        let displayProg = me.compileProgram({fsSrc: DISPLAY_FS, gl, vsSrc: DISPLAY_VS}),
            displayVao  = gl.createVertexArray(),
            displayBuf  = gl.createBuffer();

        gl.bindVertexArray(displayVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, displayBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        let shapeProg = me.compileProgram({fsSrc: SHAPE_FS, gl, vsSrc: SHAPE_VS}),
            shapeVao  = gl.createVertexArray(),
            shapeBuf  = gl.createBuffer();

        gl.bindVertexArray(shapeVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
        gl.bindVertexArray(null);

        me.glProgs = {
            display: {
                buf        : displayBuf,
                prog       : displayProg,
                uLightMode : gl.getUniformLocation(displayProg, 'uLightMode'),
                uMedium    : gl.getUniformLocation(displayProg, 'uMedium'),
                uPackedMode: gl.getUniformLocation(displayProg, 'uPackedMode'),
                uSize      : gl.getUniformLocation(displayProg, 'uSize'),
                uState     : gl.getUniformLocation(displayProg, 'uState'),
                uTankRect  : gl.getUniformLocation(displayProg, 'uTankRect'),
                uTexel     : gl.getUniformLocation(displayProg, 'uTexel'),
                uVizMode   : gl.getUniformLocation(displayProg, 'uVizMode'),
                vao        : displayVao
            },
            shape: {
                buf      : shapeBuf,
                prog     : shapeProg,
                uSize    : gl.getUniformLocation(shapeProg, 'uSize'),
                uTankRect: gl.getUniformLocation(shapeProg, 'uTankRect'),
                vao      : shapeVao
            }
        };

        me.solver = Neo.create(WaveSolver);
        me.solver.setup({compileProgram: data => me.compileProgram(data), gl});

        if (me.elements.length) {
            me.solver.syncScene(me.elements);
            me.solver.step(me.solver.useGpuFbo ? 240 : 120)
        }

        me.startLoop()
    }

    /**
     * @summary Pauses the Canvas Worker render loop when hidden.
     */
    pause() {
        this.stopLoop()
    }

    /**
     * @summary Appends a circle ring or filled disc into the overlay vertex buffer.
     * @param {Object} data
     * @protected
     */
    pushCircle({cx, cy, out, radius, rgba, ring=false, segments=28, width=2.5}) {
        let [r, g, b, a] = rgba;

        for (let i = 0; i < segments; i++) {
            let a0 = (i / segments) * Math.PI * 2,
                a1 = ((i + 1) / segments) * Math.PI * 2,
                p0 = {x: cx + Math.cos(a0) * radius, y: cy + Math.sin(a0) * radius},
                p1 = {x: cx + Math.cos(a1) * radius, y: cy + Math.sin(a1) * radius};

            if (ring) {
                this.pushRibbon({a: p0, b: p1, out, rgba, width})
            } else {
                out.push(cx, cy, r, g, b, a, p0.x, p0.y, r, g, b, a, p1.x, p1.y, r, g, b, a)
            }
        }
    }

    /**
     * @summary Appends a thick line ribbon segment as two triangles into `out`.
     * @param {Object} data
     * @protected
     */
    pushRibbon({a, b, out, rgba, width}) {
        let dx             = b.x - a.x,
            dy             = b.y - a.y,
            len            = Math.hypot(dx, dy) || 1,
            nx             = (-dy / len) * (width * 0.5),
            ny             = (dx / len) * (width * 0.5),
            [r, g, bl, al] = rgba;

        out.push(
            a.x + nx, a.y + ny, r, g, bl, al,
            a.x - nx, a.y - ny, r, g, bl, al,
            b.x + nx, b.y + ny, r, g, bl, al,
            b.x + nx, b.y + ny, r, g, bl, al,
            a.x - nx, a.y - ny, r, g, bl, al,
            b.x - nx, b.y - ny, r, g, bl, al
        )
    }

    /**
     * @summary Steps `WaveSolver` and renders the tank + hardware overlays each animation frame.
     */
    render() {
        let me = this,
            gl = me.context;

        if (!gl || !me.glProgs || !me.solver) {
            return
        }

        let stepBatch = 0;

        if (me.isPlaying) {
            stepBatch = me.solver.useGpuFbo ? 3 : 2;
            me.solver.step(stepBatch)
        }

        me.collectTelemetry();

        let width  = me.canvas.width,
            height = me.canvas.height,
            rect   = me.computeTankRect(width, height),
            dp     = me.glProgs.display,
            light  = me.theme === 'light' ? 1.0 : 0.0;

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        gl.disable(gl.BLEND);
        gl.useProgram(dp.prog);
        gl.bindVertexArray(dp.vao);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, me.solver.getStateTexture());
        gl.uniform1i(dp.uState, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, me.solver.mediumTex);
        gl.uniform1i(dp.uMedium, 1);

        gl.uniform2f(dp.uSize, width, height);
        gl.uniform4f(dp.uTankRect, rect.x, rect.y, rect.w, rect.h);
        gl.uniform2f(dp.uTexel, 1 / me.solver.gridW, 1 / me.solver.gridH);
        gl.uniform1f(dp.uLightMode, light);
        gl.uniform1f(dp.uPackedMode, me.solver.useGpuFbo ? 0.0 : 1.0);
        gl.uniform1i(dp.uVizMode, me.vizMode);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        me.renderOverlays({gl, height, rect, width});

        me.frameCount++;
        me.fpsFrames++;

        let now = performance.now();

        if (me.blockRecording && me.blockRecording.frames.length < 2400) {
            me.blockRecording.frames.push({steps: stepBatch, t: me.nowEpoch()})
        }

        if (!me.fpsStamp) {
            me.fpsStamp = now
        } else if (now - me.fpsStamp >= 500) {
            Object.assign(me, {
                fps      : Math.round((me.fpsFrames * 1000) / (now - me.fpsStamp)),
                fpsFrames: 0,
                fpsStamp : now
            })
        }

        if (!me.mountedDrawn) {
            me.mountedDrawn = true;
            for (let resolve of me.waitResolvers) resolve(true);
            me.waitResolvers = []
        }

        if (me.animationId !== null) {
            me.animationId = hasRaf ? requestAnimationFrame(me.renderLoop) : setTimeout(me.renderLoop, 16)
        }
    }

    /**
     * @summary Draws crisp emitter rings, lens borders, and selected-element rotation handles over the wave tank.
     * @param {Object} data
     * @protected
     */
    renderOverlays({gl, height, rect, width}) {
        let me    = this,
            sp    = me.glProgs.shape,
            verts = [],
            pulse = 0.5 + 0.5 * Math.sin(me.solver.simTime * 0.35);

        for (let el of me.elements) {
            let isSel = el.id === me.selectedId;

            if (el.kind === 'emitter') {
                let rad = el.radius || 18;
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad + 6 + pulse * 5, rgba: [0.22, 0.88, 1.0, 0.34], ring: true, width: 2.2});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad, rgba: [0.08, 0.14, 0.24, 0.92]});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad, rgba: isSel ? [1.0, 0.80, 0.26, 0.98] : [0.28, 0.88, 1.0, 0.95], ring: true, width: 3.2});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 5.5, rgba: [0.95, 0.99, 1.0, 0.96]})
            } else if (el.kind === 'baffle') {
                let halfL   = (el.length || 500) * 0.5,
                    count   = el.slitCount || 2,
                    gap     = el.slitGap || 120,
                    halfW   = (el.slitWidth || 44) * 0.5,
                    rad     = (el.angle || 0) * DEG_TO_RAD,
                    cos     = Math.cos(rad),
                    sin     = Math.sin(rad),
                    slits   = [],
                    segs    = [],
                    cursor  = -halfL,
                    bodyCol = isSel ? [0.24, 0.34, 0.50, 0.98] : [0.16, 0.24, 0.36, 0.96],
                    edgeCol = isSel ? [1.0, 0.82, 0.30, 0.96] : [0.46, 0.66, 0.88, 0.82];

                for (let k = 0; k < count; k++) {
                    let c = (k - (count - 1) * 0.5) * gap;
                    slits.push([c - halfW, c + halfW])
                }

                for (let [s0, s1] of slits) {
                    if (s0 > cursor) segs.push([cursor, s0]);
                    cursor = Math.max(cursor, s1)
                }

                if (cursor < halfL) segs.push([cursor, halfL]);

                for (let [y0, y1] of segs) {
                    let p0 = {x: el.x - y0 * sin, y: el.y + y0 * cos},
                        p1 = {x: el.x - y1 * sin, y: el.y + y1 * cos};

                    me.pushRibbon({a: p0, b: p1, out: verts, rgba: edgeCol, width: (el.thickness || 16) + 2.4});
                    me.pushRibbon({a: p0, b: p1, out: verts, rgba: bodyCol, width: Math.max(4, (el.thickness || 16) - 2.4)})
                }
            } else if (el.kind === 'mirror') {
                let halfH   = (el.aperture || 360) * 0.5,
                    depth   = el.depth || 96,
                    rad     = (el.angle || 0) * DEG_TO_RAD,
                    cos     = Math.cos(rad),
                    sin     = Math.sin(rad),
                    steps   = 48,
                    backCol = [0.28, 0.22, 0.12, 0.95],
                    faceCol = isSel ? [1.0, 0.86, 0.42, 0.98] : [0.88, 0.74, 0.42, 0.94],
                    prev    = null;

                for (let i = 0; i <= steps; i++) {
                    let ly    = -halfH + (i / steps) * halfH * 2,
                        normY = ly / Math.max(halfH, 1),
                        lx    = depth * (normY * normY) - depth * 0.5,
                        pt    = {x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos};

                    if (prev) {
                        me.pushRibbon({a: prev, b: pt, out: verts, rgba: backCol, width: (el.thickness || 14) + 2.6});
                        me.pushRibbon({a: prev, b: pt, out: verts, rgba: faceCol, width: Math.max(4, (el.thickness || 14) - 2.4)})
                    }
                    prev = pt
                }
            } else if (el.kind === 'dome') {
                let rx      = el.rx || 335,
                    ry      = el.ry || 245,
                    rad     = (el.angle || 0) * DEG_TO_RAD,
                    cos     = Math.cos(rad),
                    sin     = Math.sin(rad),
                    steps   = 88,
                    backCol = [0.26, 0.20, 0.11, 0.95],
                    faceCol = isSel ? [1.0, 0.86, 0.42, 0.98] : [0.86, 0.72, 0.40, 0.94],
                    prev    = null;

                for (let i = 0; i <= steps; i++) {
                    let a  = (i / steps) * Math.PI * 2,
                        lx = Math.cos(a) * rx,
                        ly = Math.sin(a) * ry,
                        pt = {x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos};

                    if (prev) {
                        me.pushRibbon({a: prev, b: pt, out: verts, rgba: backCol, width: (el.thickness || 14) + 2.4});
                        me.pushRibbon({a: prev, b: pt, out: verts, rgba: faceCol, width: Math.max(4, (el.thickness || 14) - 2.4)})
                    }
                    prev = pt
                }

                // Subtle conjugate focus crosshair marker
                let focusD = Math.sqrt(Math.max(0, rx * rx - ry * ry)),
                    fx     = el.x + focusD * cos,
                    fy     = el.y + focusD * sin;

                me.pushCircle({cx: fx, cy: fy, out: verts, radius: 10, rgba: [1.0, 0.84, 0.36, 0.58], ring: true, width: 1.8})
            } else if (el.kind === 'lens') {
                let rx   = (el.width || 118) * 0.5,
                    ry   = (el.height || 340) * 0.5,
                    rad  = (el.angle || 0) * DEG_TO_RAD,
                    cos  = Math.cos(rad),
                    sin  = Math.sin(rad),
                    rgba = isSel ? [1.0, 0.82, 0.30, 0.92] : [0.34, 0.88, 1.0, 0.78],
                    prev = null;

                for (let i = 0; i <= 48; i++) {
                    let a  = (i / 48) * Math.PI * 2,
                        lx = Math.cos(a) * rx,
                        ly = Math.sin(a) * ry,
                        pt = {x: el.x + lx * cos - ly * sin, y: el.y + lx * sin + ly * cos};

                    if (prev) me.pushRibbon({a: prev, b: pt, out: verts, rgba, width: isSel ? 3.4 : 2.4});
                    prev = pt
                }
            } else if (el.kind === 'probe') {
                let rad    = el.radius || 14,
                    sample = me.lastTelemetry?.probes?.find(p => p.id === el.id),
                    rms    = Math.min(1.5, sample?.rms || 0),
                    isB    = el.channel === 'B',
                    col    = isB ? [1.0, 0.62, 0.24, 0.98] : [0.22, 0.90, 1.0, 0.98],
                    halo   = isB
                        ? [1.0, 0.62, 0.24, 0.20 + Math.min(0.45, rms * 0.55)]
                        : [0.22, 0.90, 1.0, 0.20 + Math.min(0.45, rms * 0.55)],
                    ring   = isSel ? [1.0, 0.82, 0.28, 1.0] : col,
                    tickIn = rad + 3,
                    tickEx = rad + 10;

                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad + 5 + rms * 16, rgba: halo, ring: true, width: 2.4});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad, rgba: [0.06, 0.11, 0.20, 0.88]});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: rad, rgba: ring, ring: true, width: isSel ? 3.4 : 2.6});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 3.8, rgba: col});

                me.pushRibbon({a: {x: el.x - tickEx, y: el.y}, b: {x: el.x - tickIn, y: el.y}, out: verts, rgba: ring, width: 2.0});
                me.pushRibbon({a: {x: el.x + tickIn, y: el.y}, b: {x: el.x + tickEx, y: el.y}, out: verts, rgba: ring, width: 2.0});
                me.pushRibbon({a: {x: el.x, y: el.y - tickEx}, b: {x: el.x, y: el.y - tickIn}, out: verts, rgba: ring, width: 2.0});
                me.pushRibbon({a: {x: el.x, y: el.y + tickIn}, b: {x: el.x, y: el.y + tickEx}, out: verts, rgba: ring, width: 2.0})
            }

            if (isSel) {
                let handle = Presets.getRotateHandle(el);

                if (handle) {
                    me.pushRibbon({a: {x: el.x, y: el.y}, b: handle, out: verts, rgba: [1.0, 0.80, 0.28, 0.72], width: 2.0});
                    me.pushCircle({cx: handle.x, cy: handle.y, out: verts, radius: 9, rgba: [1.0, 0.80, 0.28, 0.96]});
                    me.pushCircle({cx: handle.x, cy: handle.y, out: verts, radius: 4, rgba: [0.06, 0.10, 0.18, 0.98]})
                }
            }
        }

        if (!verts.length) {
            return
        }

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(sp.prog);
        gl.bindVertexArray(sp.vao);
        gl.uniform2f(sp.uSize, width, height);
        gl.uniform4f(sp.uTankRect, rect.x, rect.y, rect.w, rect.h);
        gl.bindBuffer(gl.ARRAY_BUFFER, sp.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES, 0, verts.length / 6);
        gl.bindVertexArray(null)
    }

    /**
     * @summary Resumes the Canvas Worker render loop when visible.
     */
    resume() {
        this.startLoop()
    }

    /**
     * @summary Records App-Worker clock arrivals directly over the worker channel for inside-stall cadence verification.
     * @param {Object} data
     * @param {String} data.text
     */
    setClock({text}) {
        let me = this;

        me.clock.text = text;

        if (me.blockRecording && me.blockRecording.clocks.length < 2400) {
            me.blockRecording.clocks.push(me.nowEpoch())
        }
    }

    /**
     * @summary Toggles PDE time advancement without halting overlays/redraws.
     * @param {Object} data
     * @param {Boolean} data.playing
     */
    setPlaying({playing}) {
        this.isPlaying = Boolean(playing)
    }

    /**
     * @summary Applies an updated scene element list & selection, rasterizing obstacles/lenses into `WaveSolver`.
     * @param {Object} data
     * @param {Boolean} [data.clearWave=false]
     * @param {Object[]} data.elements
     * @param {String|null} data.selectedId
     */
    setScene({clearWave=false, elements=[], selectedId=null}) {
        let me = this;

        me.elements   = elements;
        me.selectedId = selectedId;

        if (me.solver) {
            me.solver.syncScene(elements);
            if (clearWave) {
                let totalSteps = me.solver.useGpuFbo ? 340 : 240,
                    stepBatch  = me.solver.useGpuFbo ? 3 : 2,
                    seedFrames = 24,
                    seedSteps  = seedFrames * stepBatch;

                me.probeHistories.clear();
                me.set({
                    lastSampledStep: -1,
                    lastTelemetry  : null
                });
                me.solver.clearWave();
                me.solver.step(Math.max(0, totalSteps - seedSteps));

                let probes = elements.filter(el => el.kind === 'probe');

                for (let i = 0; i < seedFrames; i++) {
                    me.solver.step(stepBatch);

                    if (probes.length) {
                        for (let sample of me.solver.sampleProbes(probes)) {
                            let hist = me.probeHistories.get(sample.id);
                            if (!hist) {
                                hist = [];
                                me.probeHistories.set(sample.id, hist)
                            }
                            hist.push(sample.u);
                            if (hist.length > HISTORY_LEN) {
                                hist.shift()
                            }
                        }
                    }
                }

                me.set({
                    fpsFrames      : 0,
                    fpsStamp       : 0,
                    lastSampledStep: me.solver.stepCount
                })
            }
            me.collectTelemetry()
        }
    }

    /**
     * @summary Updates simulation damping and visualization mode (`'wave'`, `'energy'`, `'phase'`).
     * @param {Object} data
     * @param {Number} [data.damping]
     * @param {String} [data.vizMode]
     */
    setSimOptions({damping, vizMode}) {
        let me = this;

        if (typeof damping === 'number' && me.solver) {
            me.solver.damping = damping
        }

        if (vizMode === 'energy') {
            me.vizMode = 1
        } else if (vizMode === 'phase') {
            me.vizMode = 2
        } else if (vizMode === 'wave') {
            me.vizMode = 0
        }
    }

    /**
     * @summary Starts the Canvas Worker animation loop if not already scheduled.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.animationId !== null || !me.context) {
            return
        }

        me.animationId = hasRaf ? requestAnimationFrame(me.renderLoop) : setTimeout(me.renderLoop, 16)
    }

    /**
     * @summary Stops the Canvas Worker animation loop cleanly.
     * @protected
     */
    stopLoop() {
        let me = this;

        if (me.animationId !== null) {
            if (hasRaf) {
                cancelAnimationFrame(me.animationId)
            } else {
                clearTimeout(me.animationId)
            }
            me.animationId = null
        }
    }

    /**
     * @summary Resolves once at least one frame has painted on the mounted WebGL2 canvas.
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

export default Neo.setupClass(BenchRenderer);
