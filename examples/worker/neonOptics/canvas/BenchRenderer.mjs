import Base          from '../../../../src/canvas/Base.mjs';
import OpticsPhysics from '../OpticsPhysics.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

const BG_SHADERS = {
    vertex: `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv         = aPos * 0.5 + 0.5;
}`,
    fragment: `#version 300 es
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
}`
};

const BEAM_SHADERS = {
    vertex: `#version 300 es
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
}`,
    fragment: `#version 300 es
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
}`
};

const SHAPE_SHADERS = {
    vertex: `#version 300 es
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
}`,
    fragment: `#version 300 es
precision mediump float;
in vec4 vColor;
out vec4 outColor;
void main() {
    outColor = vColor;
}`
};

/**
 * @summary WebGL2 OffscreenCanvas renderer for the Neon Optics bench running inside `Neo.worker.Canvas`.
 *
 * Traces spectral dispersion, total internal reflection, caustic cusps, and RK4 graded-index geodesics
 * directly inside the Canvas Worker, rendering additive GLSL ES 3.00 glowing beams, frosted glass optics,
 * concentric GRIN geodesic manifolds, and selection handles at 60 fps completely off the main thread.
 *
 * @class Neo.examples.worker.neonOptics.canvas.BenchRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class BenchRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.BenchRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.BenchRenderer',
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {
            alpha                : false,
            antialias            : true,
            depth                : false,
            powerPreference      : 'high-performance',
            preserveDrawingBuffer: true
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
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {String} theme='dark'
         */
        theme: 'dark'
    }

    /**
     * @member {Boolean} autoSweep=true
     * @protected
     */
    autoSweep = true
    /**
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
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * @member {Object[]} elements=[]
     * @protected
     */
    elements = []
    /**
     * @member {Number} fps=0
     * @protected
     */
    fps = 0
    /**
     * @member {Number} frames=0
     * @protected
     */
    frames = 0
    /**
     * @member {Object|null} glPrograms=null
     * @protected
     */
    glPrograms = null
    /**
     * Worker rAF frames painted strictly during the most recent announced main-thread block.
     * @member {Number} lastBlockFrames=0
     * @protected
     */
    lastBlockFrames = 0
    /**
     * @member {Number} lastFrameMs=0
     * @protected
     */
    lastFrameMs = 0
    /**
     * @member {Object|null} lastTrace=null
     * @protected
     */
    lastTrace = null
    /**
     * @member {Number} rafId=0
     * @protected
     */
    rafId = 0
    /**
     * @member {Boolean} running=false
     * @protected
     */
    running = false
    /**
     * @member {String|null} selectedId=null
     * @protected
     */
    selectedId = null
    /**
     * Reusable typed vertex buffer for optical element geometry to avoid per-frame Float32Array churn.
     * @member {Float32Array|null} shapeVertsBuf=null
     * @protected
     */
    shapeVertsBuf = null
    /**
     * @member {Number} sweepPhase=0
     * @protected
     */
    sweepPhase = 0
    /**
     * @member {Boolean} traceDirty=true
     * @protected
     */
    traceDirty = true
    /**
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary Repaints immediately when `Neo.canvas.Base` updates the reactive `theme` config.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (me.context && me.canvas) {
            me.renderFrame(performance.now())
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
        me.startLoop()
    }

    /**
     * @summary Builds the flat vertex buffer for all optical elements, geodesic rings, and selection handles.
     * @param {Object[]} activeElements
     * @returns {Float32Array}
     * @protected
     */
    buildShapeVertices(activeElements) {
        let me      = this,
            verts   = [],
            selRing = [0.32, 0.90, 1.00, 0.98];

        for (let el of activeElements) {
            let selected = el.id === me.selectedId,
                dim      = el.active === false ? 0.35 : 1.0;

            if (el.kind === 'prism' || el.kind === 'lens') {
                let poly    = el.kind === 'prism' ? OpticsPhysics.getPrismVertices(el) : OpticsPhysics.getLensPolygon(el),
                    fillCol = [0.24, 0.74, 0.98, 0.14 * dim],
                    rimCol  = selected ? selRing : [0.46, 0.88, 1.00, 0.88 * dim],
                    cx      = 0,
                    cy      = 0;

                // Centroid fan fill
                for (let p of poly) {
                    cx += p.x;
                    cy += p.y
                }
                cx /= poly.length;
                cy /= poly.length;

                for (let i = 0; i < poly.length; i++) {
                    let p0 = poly[i],
                        p1 = poly[(i + 1) % poly.length];

                    verts.push(
                        cx, cy, fillCol[0], fillCol[1], fillCol[2], fillCol[3],
                        p0.x, p0.y, fillCol[0], fillCol[1], fillCol[2], fillCol[3],
                        p1.x, p1.y, fillCol[0], fillCol[1], fillCol[2], fillCol[3]
                    );
                    me.pushRibbon({a: p0, b: p1, out: verts, rgba: rimCol, width: selected ? 3.4 : 2.2})
                }
            } else if (el.kind === 'mirror' || el.kind === 'splitter') {
                let pts     = OpticsPhysics.getMirrorGeometry(el).points,
                    isSplit = el.kind === 'splitter',
                    mainCol = selected
                        ? selRing
                        : isSplit
                            ? [0.86, 0.52, 1.00, 0.90 * dim]
                            : [0.88, 0.96, 1.00, 0.96 * dim],
                    backCol = [0.24, 0.78, 1.00, 0.34 * dim];

                for (let i = 0; i < pts.length - 1; i++) {
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: backCol, width: selected ? 5.6 : 4.4});
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: mainCol, width: selected ? 3.2 : 2.3})
                }
            } else if (el.kind === 'well') {
                let R = el.size || 135;

                // Concentric hyperbolic geodesic manifold rings (Mirzakhani compass aesthetic)
                for (let ring = 5; ring >= 1; ring--) {
                    let frac   = ring / 5,
                        alpha  = (0.04 + (1 - frac) * 0.14) * dim,
                        fill   = [0.16 + (1 - frac) * 0.32, 0.56 + (1 - frac) * 0.26, 0.96, alpha],
                        stroke = selected && ring === 5
                            ? selRing
                            : [0.98 * (1 - frac) + 0.22 * frac, 0.78 * (1 - frac) + 0.84 * frac, 0.34 * (1 - frac) + 1.0 * frac, (0.28 + (1 - frac) * 0.45) * dim];

                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: fill, ring: false, segments: 40});
                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: stroke, ring: true, ringWidth: ring === 5 && selected ? 3.0 : 1.6, segments: 44})
                }
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 6, rgba: [1.0, 0.86, 0.38, 0.98], ring: false, segments: 16})
            } else if (el.kind === 'emitter') {
                let rad  = (el.angle || 0) * Math.PI / 180,
                    cos  = Math.cos(rad),
                    sin  = Math.sin(rad),
                    body = [0.16, 0.22, 0.34, 0.96],
                    rim  = selected ? selRing : [1.0, 0.82, 0.32, 0.96],
                    tip  = {x: el.x + cos * 20, y: el.y + sin * 20},
                    back = {x: el.x - cos * 16, y: el.y - sin * 16};

                me.pushRibbon({a: back, b: tip, out: verts, rgba: body, width: 22});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 15, rgba: body, ring: false, segments: 24});
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 15, rgba: rim, ring: true, ringWidth: selected ? 3.0 : 2.2, segments: 24});
                me.pushCircle({cx: tip.x, cy: tip.y, out: verts, radius: 5.5, rgba: [1.0, 0.96, 0.82, 1.0], ring: false, segments: 16})
            }

            // Draw interactive rotation handle on the selected rotatable element
            if (selected && el.kind !== 'well') {
                let h = OpticsPhysics.getRotateHandle(el);

                me.pushRibbon({a: {x: el.x, y: el.y}, b: h, out: verts, rgba: [selRing[0], selRing[1], selRing[2], 0.45], width: 1.4});
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: 8.5, rgba: [0.06, 0.10, 0.18, 0.95], ring: false, segments: 20});
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: 8.5, rgba: selRing, ring: true, ringWidth: 2.5, segments: 20})
            }
        }

        if (!me.shapeVertsBuf || me.shapeVertsBuf.length < verts.length) {
            me.shapeVertsBuf = new Float32Array(Math.max(verts.length, 2048))
        }
        me.shapeVertsBuf.set(verts);
        return me.shapeVertsBuf.subarray(0, verts.length)
    }

    /**
     * @summary Cleans up GPU resources and stops the animation loop when the canvas departs.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me = this;

        me.stopLoop();
        me.set({
            blockWindow    : null,
            drawn          : false,
            glPrograms     : null,
            lastBlockFrames: 0,
            shapeVertsBuf  : null
        });
        Object.assign(me.clock, {end: 0, gap: 0, last: 0, text: null});
        me.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Compiles and links a WebGL2 vertex + fragment shader pair.
     * @param {Object} data
     * @param {String} data.fsSrc
     * @param {WebGL2RenderingContext} data.gl
     * @param {String} data.vsSrc
     * @returns {WebGLProgram}
     * @protected
     */
    compileProgram({fsSrc, gl, vsSrc}) {
        let compile = (type, src) => {
                let s = gl.createShader(type);

                gl.shaderSource(s, src);
                gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
                    throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}`)
                }
                return s
            },
            vs      = compile(gl.VERTEX_SHADER, vsSrc),
            fs      = compile(gl.FRAGMENT_SHADER, fsSrc),
            prog    = gl.createProgram();

        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`)
        }

        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return prog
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
     * @summary Allocates WebGL2 shader programs and reusable GPU buffers on the active context.
     * @protected
     */
    initGlResources() {
        let me = this,
            gl = me.context;

        if (!gl) {
            return
        }

        // 1. Background fullscreen quad
        let bgProg = me.compileProgram({fsSrc: BG_SHADERS.fragment, gl, vsSrc: BG_SHADERS.vertex}),
            bgVao  = gl.createVertexArray(),
            bgBuf  = gl.createBuffer();

        gl.bindVertexArray(bgVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        // 2. Instanced glowing beam quads
        let beamProg        = me.compileProgram({fsSrc: BEAM_SHADERS.fragment, gl, vsSrc: BEAM_SHADERS.vertex}),
            beamVao         = gl.createVertexArray(),
            beamCornerBuf   = gl.createBuffer(),
            beamInstanceBuf = gl.createBuffer();

        gl.bindVertexArray(beamVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, beamCornerBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, beamInstanceBuf);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
        gl.vertexAttribDivisor(1, 1);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
        gl.vertexAttribDivisor(2, 1);

        // 3. Flat-shaded optical elements & handles
        let shapeProg = me.compileProgram({fsSrc: SHAPE_SHADERS.fragment, gl, vsSrc: SHAPE_SHADERS.vertex}),
            shapeVao  = gl.createVertexArray(),
            shapeBuf  = gl.createBuffer();

        gl.bindVertexArray(shapeVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
        gl.bindVertexArray(null);

        me.glPrograms = {
            bg   : {
                prog       : bgProg,
                vao        : bgVao,
                uSize      : gl.getUniformLocation(bgProg, 'uSize'),
                uBenchRect : gl.getUniformLocation(bgProg, 'uBenchRect'),
                uLightMode : gl.getUniformLocation(bgProg, 'uLightMode'),
                uBlockRatio: gl.getUniformLocation(bgProg, 'uBlockRatio')
            },
            beam : {
                prog       : beamProg,
                vao        : beamVao,
                instanceBuf: beamInstanceBuf,
                uSize      : gl.getUniformLocation(beamProg, 'uSize'),
                uBenchRect : gl.getUniformLocation(beamProg, 'uBenchRect'),
                uHalfWidth : gl.getUniformLocation(beamProg, 'uHalfWidth'),
                uLightMode : gl.getUniformLocation(beamProg, 'uLightMode')
            },
            shape: {
                prog      : shapeProg,
                vao       : shapeVao,
                buf       : shapeBuf,
                uSize     : gl.getUniformLocation(shapeProg, 'uSize'),
                uBenchRect: gl.getUniformLocation(shapeProg, 'uBenchRect')
            }
        }
    }

    /**
     * @summary Compiles WebGL2 programs and starts the render loop once `Base#waitForCanvas` acquires the context.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        me.initGlResources();
        me.traceDirty = true;
        me.startLoop()
    }

    /**
     * @summary Pauses the Canvas Worker render loop when the window is hidden.
     */
    pause() {
        this.stopLoop()
    }

    /**
     * @summary Appends a regular filled circle fan or ring to the flat-shaded vertex array.
     * @param {Object} data
     * @param {Number} data.cx
     * @param {Number} data.cy
     * @param {Number[]} data.out
     * @param {Number} data.radius
     * @param {Number[]} data.rgba
     * @param {Boolean} [data.ring=false]
     * @param {Number} [data.ringWidth=2]
     * @param {Number} data.segments
     * @protected
     */
    pushCircle({cx, cy, out, radius, rgba, ring=false, ringWidth=2, segments}) {
        let [r, g, b, a] = rgba;

        for (let i = 0; i < segments; i++) {
            let a0 = (i / segments) * Math.PI * 2,
                a1 = ((i + 1) / segments) * Math.PI * 2,
                p0 = {x: cx + Math.cos(a0) * radius, y: cy + Math.sin(a0) * radius},
                p1 = {x: cx + Math.cos(a1) * radius, y: cy + Math.sin(a1) * radius};

            if (ring) {
                this.pushRibbon({a: p0, b: p1, out, rgba, width: ringWidth})
            } else {
                out.push(
                    cx, cy, r, g, b, a,
                    p0.x, p0.y, r, g, b, a,
                    p1.x, p1.y, r, g, b, a
                )
            }
        }
    }

    /**
     * @summary Appends a ribbon stroke (as two triangles) to a vertex buffer `[x, y, r, g, b, a]`.
     * @param {Object} data
     * @param {{x: Number, y: Number}} data.a
     * @param {{x: Number, y: Number}} data.b
     * @param {Number[]} data.out
     * @param {Number[]} data.rgba
     * @param {Number} data.width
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
     * @summary Paints one complete WebGL2 frame: breadboard grid, optical glass bodies, and additive spectral caustics.
     * @param {Number} now High-resolution timestamp
     * @param {Boolean} [isLoopTick=false] True only when called from the worker rAF loop (isolates block frame counts from resize/scene/theme repaints)
     * @protected
     */
    renderFrame(now, isLoopTick=false) {
        let me     = this,
            gl     = me.context,
            canvas = me.canvas,
            progs  = me.glPrograms;

        if (!gl || !canvas || !progs || canvas.width === 0 || canvas.height === 0) {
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
                if (isLoopTick) {
                    me.blockWindow.frames++
                }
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
        let {segments, segmentCount} = me.lastTrace;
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
     * @summary Resolves all pending `whenDrawn` promises once a frame paints or the graph clears.
     * @param {Boolean} value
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
     * @summary Resumes rendering when the host window becomes visible again.
     */
    resume() {
        this.startLoop()
    }

    /**
     * @summary Toggles continuous Canvas-Worker-driven prism/well sweep animation.
     * @param {Object} data
     * @param {Boolean} data.enabled
     */
    setAutoSweep({enabled}) {
        let me = this;

        me.set({
            autoSweep : Boolean(enabled),
            traceDirty: true
        });

        if (me.autoSweep) {
            me.startLoop()
        } else {
            me.renderFrame(performance.now())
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
     * @summary Receives the latest bench elements and selection from the App Worker and repaints immediately.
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

        if (me.context && me.canvas) {
            me.renderFrame(performance.now())
        }
    }

    /**
     * @summary Starts the worker-side `requestAnimationFrame` loop.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.running || !me.context) {
            return
        }

        me.running = true;

        let tick = now => {
            if (!me.running) {
                return
            }

            me.renderFrame(now, true);

            if (me.autoSweep || me.blockWindow) {
                me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
            } else {
                me.set({
                    rafId  : 0,
                    running: false
                })
            }
        };

        me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
    }

    /**
     * @summary Stops the worker-side animation loop cleanly.
     * @protected
     */
    stopLoop() {
        let me = this;

        me.running = false;
        if (me.rafId) {
            if (hasRaf && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(me.rafId)
            } else {
                clearTimeout(me.rafId)
            }
            me.rafId = 0
        }
    }

    /**
     * @summary Resizes the WebGL2 drawing buffer at full device pixel ratio and repaints immediately.
     * @param {Object} size
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas,
            dpr    = Math.min(2, size.devicePixelRatio || 1);

        me.canvasSize = size;

        if (!canvas || !size.width || !size.height) {
            return
        }

        canvas.width  = Math.max(1, Math.round(size.width * dpr));
        canvas.height = Math.max(1, Math.round(size.height * dpr));
        me.renderFrame(performance.now())
    }

    /**
     * @summary Resolves once at least one WebGL2 frame has been painted on this canvas.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        if (this.drawn) {
            return Promise.resolve(true)
        }
        return new Promise(resolve => this.waiters.push(resolve))
    }
}

export default Neo.setupClass(BenchRenderer);
