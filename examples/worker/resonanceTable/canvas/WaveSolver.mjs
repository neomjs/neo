import Base    from '../../../../src/core/Base.mjs';
import Presets from '../Presets.mjs';

const
    DEG_TO_RAD   = Math.PI / 180,
    MAX_EMITTERS = 8,
    MAX_C_SQ     = 0.44,
    SPONGE_CELLS = 18,
    TIME_STEP    = 0.65;

const STEP_VS = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv         = aPos * 0.5 + 0.5;
}`;

const STEP_FS = `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uState;
uniform sampler2D uMedium;
uniform vec2      uTexel;
uniform float     uAspect;
uniform float     uDamping;
uniform float     uTime;
uniform int       uEmitterCount;
uniform vec4      uEmitterPos[8];
uniform vec4      uEmitterParams[8];
uniform vec4      uImpulse;

out vec4 outState;

void main() {
    vec4 med = texture(uMedium, vUv);
    if (med.r > 0.5) {
        outState = vec4(0.0, 0.0, 0.0, 0.0);
        return;
    }

    vec4 cur = texture(uState, vUv);
    float u  = cur.r;
    float up = cur.g;
    float en = cur.b;

    float uL = texture(uState, vUv - vec2(uTexel.x, 0.0)).r;
    float uR = texture(uState, vUv + vec2(uTexel.x, 0.0)).r;
    float uD = texture(uState, vUv - vec2(0.0, uTexel.y)).r;
    float uU = texture(uState, vUv + vec2(0.0, uTexel.y)).r;

    float cSq   = med.g * ${MAX_C_SQ.toFixed(4)};
    float damp  = clamp(uDamping + med.b * 0.16, 0.0005, 0.24);
    float lap   = (uL + uR + uD + uU) - 4.0 * u;
    float uNext = (2.0 - damp) * u - (1.0 - damp) * up + cSq * lap;

    for (int i = 0; i < 8; i++) {
        if (i >= uEmitterCount) break;
        vec2  ePos = uEmitterPos[i].xy;
        float eRad = max(uEmitterPos[i].z, 0.004);
        vec2  diff = (vUv - ePos) * vec2(1.0, uAspect);
        float d2   = dot(diff, diff);
        float r2   = eRad * eRad;
        if (d2 < r2 * 4.5) {
            float env = exp(-d2 / r2);
            float sig = sin(uTime * uEmitterParams[i].x + uEmitterParams[i].y) * uEmitterParams[i].z;
            uNext = mix(uNext, sig, env * 0.72);
        }
    }

    if (uImpulse.w > 0.001) {
        vec2  diff = (vUv - uImpulse.xy) * vec2(1.0, uAspect);
        float r2   = uImpulse.z * uImpulse.z;
        float d2   = dot(diff, diff);
        if (d2 < r2 * 5.0) {
            uNext += exp(-d2 / r2) * uImpulse.w;
        }
    }

    uNext = clamp(uNext, -2.5, 2.5);
    float nextEnergy = en * 0.968 + (uNext * uNext) * 0.032;
    outState = vec4(uNext, u, nextEnergy, uNext - u);
}`;

const REMAP_FS = `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uPrevState;
uniform vec4      uPrevRect;
uniform vec4      uNextRect;

out vec4 outState;

void main() {
    vec2 worldPos = vec2(
        uNextRect.x + vUv.x * uNextRect.z,
        uNextRect.y + (1.0 - vUv.y) * uNextRect.w
    );
    vec2 prevUv = vec2(
        (worldPos.x - uPrevRect.x) / uPrevRect.z,
        1.0 - (worldPos.y - uPrevRect.y) / uPrevRect.w
    );

    if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
        outState = vec4(0.0);
        return;
    }

    outState = texture(uPrevState, prevUv);
}`;

/**
 * @summary Real-time 2D damped wave-equation PDE solver for Resonance Table inside `Neo.worker.Canvas`.
 *
 * Uses WebGL2 ping-pong floating-point framebuffers (`RGBA16F`) when supported by the GPU, and transparently
 * falls back to a Float32Array PDE stepper uploading an encoded `RGBA8` state texture when float FBOs are
 * unavailable so every desktop, mobile, and headless Chromium environment renders the exact same physics.
 *
 * @class Neo.examples.worker.resonanceTable.canvas.WaveSolver
 * @extends Neo.core.Base
 */
class WaveSolver extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.canvas.WaveSolver'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.canvas.WaveSolver',
        /**
         * Global base damping coefficient (`0.001..0.025`).
         * @member {Number} damping=0.004
         */
        damping: 0.004,
        /**
         * WebGL2 rendering context owned by the parent renderer.
         * @member {WebGL2RenderingContext|null} gl=null
         */
        gl: null,
        /**
         * Physical world height corresponding to grid `v` (`0..1`).
         * @member {Number} worldHeight=620
         */
        worldHeight: Presets.TANK_HEIGHT,
        /**
         * Physical world width corresponding to grid `u` (`0..1`).
         * @member {Number} worldWidth=1000
         */
        worldWidth: Presets.TANK_WIDTH
    }

    /** @member {Function|null} compileProgram=null */
    compileProgram = null
    /** @member {Float32Array|null} cpuCurr=null */
    cpuCurr = null
    /** @member {Float32Array|null} cpuEnergy=null */
    cpuEnergy = null
    /** @member {Float32Array|null} cpuNext=null */
    cpuNext = null
    /** @member {Uint8Array|null} cpuPack=null */
    cpuPack = null
    /** @member {Float32Array|null} cpuPrev=null */
    cpuPrev = null
    /**
     * @member {Object[]} emitters=[]
     */
    emitters = []
    /**
     * @member {WebGLFramebuffer[]} fbos=[]
     */
    fbos = []
    /** @member {Number} gridH=224 */
    gridH = 224
    /** @member {Number} gridW=360 */
    gridW = 360
    /** @member {Uint8Array|null} mediumData=null */
    mediumData = null
    /** @member {WebGLTexture|null} mediumTex=null */
    mediumTex = null
    /** @member {Object|null} pendingImpulse=null */
    pendingImpulse = null
    /** @member {Number} pingIdx=0 */
    pingIdx = 0
    /**
     * Reusable 4-float GPU readback scratch buffer for 1x1 hydrophone probe reads.
     * @member {Float32Array} probeReadBuf
     */
    probeReadBuf = new Float32Array(4)
    /** @member {WebGLBuffer|null} quadBuf=null */
    quadBuf = null
    /** @member {Object|null} remapProg=null */
    remapProg = null
    /** @member {Number} simTime=0 */
    simTime = 0
    /** @member {Number} stepCount=0 */
    stepCount = 0
    /** @member {Object|null} stepProg=null */
    stepProg = null
    /**
     * @member {WebGLTexture[]} stateTexs=[]
     */
    stateTexs = []
    /** @member {Boolean} useGpuFbo=false */
    useGpuFbo = false
    /** @member {WebGLVertexArrayObject|null} vao=null */
    vao = null

    /**
     * @summary Queues a Gaussian wave impulse at canonical tank coordinates `{x, y}`.
     * @param {Object} data
     * @param {Number} [data.radius=18]
     * @param {Number} [data.strength=1.4]
     * @param {Number} data.x
     * @param {Number} data.y
     */
    addImpulse({radius=18, strength=1.4, x, y}) {
        let me = this;

        me.pendingImpulse = {
            radius: radius / me.worldWidth,
            strength,
            u     : x / me.worldWidth,
            v     : 1.0 - y / me.worldHeight
        }
    }

    /**
     * @summary Resets wave displacement and energy fields back to calm rest.
     */
    clearWave() {
        let me = this,
            gl = me.gl;

        Object.assign(me, {
            pendingImpulse: null,
            pingIdx       : 0,
            simTime       : 0,
            stepCount     : 0
        });

        if (!gl) {
            return
        }

        if (me.useGpuFbo) {
            for (let fbo of me.fbos) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                gl.viewport(0, 0, me.gridW, me.gridH);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT)
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        } else if (me.cpuCurr) {
            me.cpuCurr.fill(0);
            me.cpuPrev.fill(0);
            me.cpuNext.fill(0);
            me.cpuEnergy.fill(0);
            me.uploadCpuState()
        }
    }

    /**
     * @summary Remaps in-flight wave state, solver clock, and pending impulse from `prevSolver` onto a new world rectangle.
     * @param {Object} data
     * @param {{height: Number, width: Number, x: Number, y: Number}} data.nextWorldRect
     * @param {Neo.examples.worker.resonanceTable.canvas.WaveSolver} data.prevSolver
     * @param {{height: Number, width: Number, x: Number, y: Number}} data.prevWorldRect
     */
    copyStateFrom({nextWorldRect, prevSolver, prevWorldRect}) {
        let me = this,
            gl = me.gl;

        if (!prevSolver || !prevWorldRect || !nextWorldRect) {
            return
        }

        me.simTime   = prevSolver.simTime   || 0;
        me.stepCount = prevSolver.stepCount || 0;

        if (prevSolver.pendingImpulse && prevWorldRect.width > 0 && prevWorldRect.height > 0 && nextWorldRect.width > 0 && nextWorldRect.height > 0) {
            let imp    = prevSolver.pendingImpulse,
                wx     = prevWorldRect.x + imp.u * prevWorldRect.width,
                wy     = prevWorldRect.y + (1 - imp.v) * prevWorldRect.height,
                nextU  = (wx - nextWorldRect.x) / nextWorldRect.width,
                nextV  = 1 - (wy - nextWorldRect.y) / nextWorldRect.height,
                worldR = imp.radius * prevWorldRect.width;

            if (nextU >= 0 && nextU <= 1 && nextV >= 0 && nextV <= 1) {
                me.pendingImpulse = {
                    radius  : worldR / nextWorldRect.width,
                    strength: imp.strength,
                    u       : nextU,
                    v       : nextV
                }
            }
        }

        if (me.useGpuFbo && prevSolver.useGpuFbo && gl && me.fbos[0] && prevSolver.getStateTexture()) {
            if (!me.remapProg && typeof me.compileProgram === 'function') {
                let prog = me.compileProgram({fsSrc: REMAP_FS, gl, vsSrc: STEP_VS});

                if (prog) {
                    me.remapProg = {
                        prog,
                        uNextRect : gl.getUniformLocation(prog, 'uNextRect'),
                        uPrevRect : gl.getUniformLocation(prog, 'uPrevRect'),
                        uPrevState: gl.getUniformLocation(prog, 'uPrevState')
                    }
                }
            }

            let rp = me.remapProg;

            if (rp) {
                gl.disable(gl.BLEND);
                gl.bindFramebuffer(gl.FRAMEBUFFER, me.fbos[0]);
                gl.viewport(0, 0, me.gridW, me.gridH);
                gl.useProgram(rp.prog);
                gl.bindVertexArray(me.vao);

                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, prevSolver.getStateTexture());
                gl.uniform1i(rp.uPrevState, 0);
                gl.uniform4f(rp.uPrevRect, prevWorldRect.x, prevWorldRect.y, prevWorldRect.width, prevWorldRect.height);
                gl.uniform4f(rp.uNextRect, nextWorldRect.x, nextWorldRect.y, nextWorldRect.width, nextWorldRect.height);

                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.bindTexture(gl.TEXTURE_2D, null);
                gl.bindVertexArray(null);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                me.pingIdx = 0
            }

            return
        }

        if (!me.useGpuFbo && !prevSolver.useGpuFbo && me.cpuCurr && prevSolver.cpuCurr) {
            let nw      = me.gridW,
                nh      = me.gridH,
                ow      = prevSolver.gridW,
                oh      = prevSolver.gridH,
                oCurr   = prevSolver.cpuCurr,
                oPrev   = prevSolver.cpuPrev,
                oEnergy = prevSolver.cpuEnergy,
                nCurr   = me.cpuCurr,
                nPrev   = me.cpuPrev,
                nEnergy = me.cpuEnergy;

            for (let ny = 0; ny < nh; ny++) {
                let wy   = nextWorldRect.y + (1 - (ny + 0.5) / nh) * nextWorldRect.height,
                    oldV = 1 - (wy - prevWorldRect.y) / prevWorldRect.height;

                if (oldV < 0 || oldV > 1) {
                    continue
                }

                let fy = oldV * oh - 0.5,
                    y0 = Math.max(0, Math.min(oh - 1, Math.floor(fy))),
                    y1 = Math.min(oh - 1, y0 + 1),
                    ty = Math.max(0, Math.min(1, fy - y0)),
                    r0 = y0 * ow,
                    r1 = y1 * ow,
                    nr = ny * nw;

                for (let nx = 0; nx < nw; nx++) {
                    let wx   = nextWorldRect.x + ((nx + 0.5) / nw) * nextWorldRect.width,
                        oldU = (wx - prevWorldRect.x) / prevWorldRect.width;

                    if (oldU < 0 || oldU > 1) {
                        continue
                    }

                    let fx  = oldU * ow - 0.5,
                        x0  = Math.max(0, Math.min(ow - 1, Math.floor(fx))),
                        x1  = Math.min(ow - 1, x0 + 1),
                        tx  = Math.max(0, Math.min(1, fx - x0)),
                        i00 = r0 + x0,
                        i10 = r0 + x1,
                        i01 = r1 + x0,
                        i11 = r1 + x1,
                        w00 = (1 - tx) * (1 - ty),
                        w10 = tx * (1 - ty),
                        w01 = (1 - tx) * ty,
                        w11 = tx * ty,
                        idx = nr + nx;

                    nCurr[idx]   = oCurr[i00] * w00 + oCurr[i10] * w10 + oCurr[i01] * w01 + oCurr[i11] * w11;
                    nPrev[idx]   = oPrev[i00] * w00 + oPrev[i10] * w10 + oPrev[i01] * w01 + oPrev[i11] * w11;
                    nEnergy[idx] = oEnergy[i00] * w00 + oEnergy[i10] * w10 + oEnergy[i01] * w01 + oEnergy[i11] * w11
                }
            }

            me.uploadCpuState()
        }
    }

    /**
     * @summary Creates a clamped 2D WebGL2 texture.
     * @param {Object} data
     * @returns {WebGLTexture}
     * @protected
     */
    createTexture({filter, format, height, internalFormat, type, width}) {
        let gl  = this.gl,
            tex = gl.createTexture();

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
        return tex
    }

    /**
     * @summary Releases allocated WebGL2 buffers/textures and unregisters this solver instance cleanly.
     * @param {...*} args
     */
    destroy(...args) {
        this.release();
        super.destroy(...args)
    }

    /**
     * @summary Returns the active amplitude-weighted drive frequency (rad per unit simTime) for phase extraction.
     * @returns {Number}
     * @protected
     */
    getDriveFrequency() {
        let emitters = this.emitters;

        if (!emitters.length) {
            return 0.36
        }

        let freqSum   = 0,
            weightSum = 0;

        for (let em of emitters) {
            let freq   = typeof em.frequency === 'number' && em.frequency > 0 ? em.frequency : 0.36,
                weight = typeof em.amplitude === 'number' && em.amplitude > 0 ? em.amplitude : 1;

            freqSum   += freq * weight;
            weightSum += weight
        }

        return weightSum > 0 ? freqSum / weightSum : 0.36
    }

    /**
     * @summary Returns the active state texture storing `(u_curr, u_prev, energy, velocity)`.
     * @returns {WebGLTexture|null}
     */
    getStateTexture() {
        let me = this;
        return me.useGpuFbo ? me.stateTexs[me.pingIdx] : me.stateTexs[0]
    }

    /**
     * @summary Releases allocated GPU framebuffers and textures cleanly.
     */
    release() {
        let me = this,
            gl = me.gl;

        if (!gl) {
            return
        }

        for (let fbo of me.fbos) gl.deleteFramebuffer(fbo);
        for (let tex of me.stateTexs) gl.deleteTexture(tex);
        if (me.mediumTex) gl.deleteTexture(me.mediumTex);
        if (me.quadBuf) gl.deleteBuffer(me.quadBuf);
        if (me.vao) gl.deleteVertexArray(me.vao);
        if (me.stepProg?.prog) gl.deleteProgram(me.stepProg.prog);
        if (me.remapProg?.prog) gl.deleteProgram(me.remapProg.prog);

        Object.assign(me, {
            compileProgram: null,
            cpuCurr       : null,
            cpuEnergy     : null,
            cpuNext       : null,
            cpuPack       : null,
            cpuPrev       : null,
            fbos          : [],
            gl            : null,
            mediumData    : null,
            mediumTex     : null,
            pendingImpulse: null,
            pingIdx       : 0,
            quadBuf       : null,
            remapProg     : null,
            stateTexs     : [],
            stepProg      : null,
            vao           : null
        })
    }

    /**
     * @summary Samples instantaneous displacement, RMS amplitude, energy, and phase at each hydrophone probe.
     *
     * Reads directly from `cpuCurr`/`cpuPrev`/`cpuEnergy` in CPU fallback mode, or executes a 1×1
     * single-pixel `gl.readPixels` per probe from the active floating-point ping-pong FBO in GPU mode.
     *
     * @param {Object[]} [probes=[]] Hydrophone probe descriptors (`{channel, id, label, x, y}`)
     * @returns {Object[]}
     */
    sampleProbes(probes=[]) {
        let me      = this,
            gl      = me.gl,
            w       = me.gridW,
            h       = me.gridH,
            results = [];

        if (!probes.length || !w || !h) {
            return results
        }

        let gpuReadable = Boolean(me.useGpuFbo && gl && me.fbos[me.pingIdx] && typeof gl.readPixels === 'function'),
            omega       = Math.max(0.05, Math.min(Math.PI - 0.05, me.getDriveFrequency() * TIME_STEP)),
            cosOmega    = Math.cos(omega),
            sinOmega    = Math.sin(omega);

        if (gpuReadable) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, me.fbos[me.pingIdx])
        }

        for (let probe of probes) {
            let gx     = Math.max(0, Math.min(w - 1, Math.round((probe.x / me.worldWidth) * (w - 1)))),
                gy     = Math.max(0, Math.min(h - 1, Math.round((1 - probe.y / me.worldHeight) * (h - 1)))),
                u      = 0,
                uPrev  = 0,
                energy = 0,
                vel    = 0;

            if (gpuReadable) {
                let buf = me.probeReadBuf;
                buf[0] = 0;
                buf[1] = 0;
                buf[2] = 0;
                buf[3] = 0;

                try {
                    gl.readPixels(gx, gy, 1, 1, gl.RGBA, gl.FLOAT, buf);
                    u      = Number.isFinite(buf[0]) ? buf[0] : 0;
                    vel    = Number.isFinite(buf[3]) ? buf[3] : 0;
                    uPrev  = Number.isFinite(buf[1]) ? buf[1] : u - vel;
                    energy = Number.isFinite(buf[2]) ? Math.max(0, buf[2]) : 0
                } catch {
                    gpuReadable = false
                }
            } else if (me.cpuCurr && me.cpuPrev && me.cpuEnergy) {
                let idx = gy * w + gx;
                u      = me.cpuCurr[idx]   || 0;
                uPrev  = me.cpuPrev[idx]   || 0;
                vel    = u - uPrev;
                energy = Math.max(0, me.cpuEnergy[idx] || 0)
            }

            let quad     = (u * cosOmega - uPrev) / sinOmega,
                rms      = Math.sqrt(energy),
                rmsDb    = rms > 0.001 ? Math.max(-60, 20 * Math.log10(rms)) : -60,
                phase    = (u === 0 && uPrev === 0) ? 0 : Math.atan2(u, quad),
                rawDeg   = Math.round(phase * (180 / Math.PI)),
                phaseDeg = rawDeg === -180 ? 180 : (rawDeg === 0 ? 0 : rawDeg);

            results.push({
                channel : probe.channel || 'A',
                energy,
                id      : probe.id,
                label   : probe.label || probe.id,
                phase,
                phaseDeg,
                rms,
                rmsDb,
                u,
                velocity: vel,
                x       : Math.round(probe.x || 0),
                y       : Math.round(probe.y || 0)
            })
        }

        if (gpuReadable) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        }

        return results
    }

    /**
     * @summary Allocates WebGL2 PDE textures, framebuffers (if float render targets are supported), and buffers.
     * @param {Object} data
     * @param {Function} data.compileProgram Helper from parent renderer
     * @param {Boolean} [data.forceCpu=false] Force the Float32Array CPU backend even when float FBOs exist
     * @param {WebGL2RenderingContext} data.gl
     * @param {Number} [data.gridH] Optional simulation grid height override
     * @param {Number} [data.gridW] Optional simulation grid width override
     */
    setup({compileProgram, forceCpu=false, gl, gridH, gridW}) {
        let me        = this,
            floatExt  = !forceCpu && (gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')),
            useGpu    = Boolean(floatExt),
            resolvedW = gridW ?? (useGpu ? 360 : 240),
            resolvedH = gridH ?? (useGpu ? 224 : 148);

        gl.getExtension('OES_texture_float_linear');
        gl.getExtension('OES_texture_half_float_linear');

        Object.assign(me, {
            compileProgram,
            gl,
            gridH     : resolvedH,
            gridW     : resolvedW,
            mediumData: new Uint8Array(resolvedW * resolvedH * 4),
            useGpuFbo : useGpu
        });

        me.mediumTex = me.createTexture({
            filter        : gl.LINEAR,
            format        : gl.RGBA,
            height        : me.gridH,
            internalFormat: gl.RGBA8,
            type          : gl.UNSIGNED_BYTE,
            width         : me.gridW
        });

        if (me.useGpuFbo) {
            let prog = compileProgram({fsSrc: STEP_FS, gl, vsSrc: STEP_VS}),
                vao  = gl.createVertexArray(),
                buf  = gl.createBuffer();

            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);

            Object.assign(me, {
                fbos     : [],
                quadBuf  : buf,
                stateTexs: [],
                stepProg : {
                    prog,
                    uAspect       : gl.getUniformLocation(prog, 'uAspect'),
                    uDamping      : gl.getUniformLocation(prog, 'uDamping'),
                    uEmitterCount : gl.getUniformLocation(prog, 'uEmitterCount'),
                    uEmitterParams: gl.getUniformLocation(prog, 'uEmitterParams'),
                    uEmitterPos   : gl.getUniformLocation(prog, 'uEmitterPos'),
                    uImpulse      : gl.getUniformLocation(prog, 'uImpulse'),
                    uMedium       : gl.getUniformLocation(prog, 'uMedium'),
                    uState        : gl.getUniformLocation(prog, 'uState'),
                    uTexel        : gl.getUniformLocation(prog, 'uTexel'),
                    uTime         : gl.getUniformLocation(prog, 'uTime')
                },
                vao
            });

            for (let i = 0; i < 2; i++) {
                let tex = me.createTexture({
                        filter        : gl.LINEAR,
                        format        : gl.RGBA,
                        height        : me.gridH,
                        internalFormat: gl.RGBA16F,
                        type          : gl.HALF_FLOAT,
                        width         : me.gridW
                    }),
                    fbo = gl.createFramebuffer();

                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                    gl.deleteFramebuffer(fbo);
                    gl.deleteTexture(tex);
                    for (let prevFbo of me.fbos) gl.deleteFramebuffer(prevFbo);
                    for (let prevTex of me.stateTexs) gl.deleteTexture(prevTex);
                    gl.deleteBuffer(me.quadBuf);
                    gl.deleteVertexArray(me.vao);
                    gl.deleteProgram(me.stepProg.prog);

                    Object.assign(me, {
                        fbos     : [],
                        quadBuf  : null,
                        stateTexs: [],
                        stepProg : null,
                        useGpuFbo: false,
                        vao      : null
                    });
                    break
                }

                me.stateTexs.push(tex);
                me.fbos.push(fbo)
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        }

        if (!me.useGpuFbo) {
            let count = me.gridW * me.gridH;

            Object.assign(me, {
                cpuCurr  : new Float32Array(count),
                cpuEnergy: new Float32Array(count),
                cpuNext  : new Float32Array(count),
                cpuPack  : new Uint8Array(count * 4),
                cpuPrev  : new Float32Array(count),
                stateTexs: [me.createTexture({
                    filter        : gl.LINEAR,
                    format        : gl.RGBA,
                    height        : me.gridH,
                    internalFormat: gl.RGBA8,
                    type          : gl.UNSIGNED_BYTE,
                    width         : me.gridW
                })]
            })
        }

        me.clearWave()
    }

    /**
     * @summary Advances the 2D damped wave PDE by `substeps` iterations.
     * @param {Number} [substeps=2]
     */
    step(substeps=2) {
        let me = this;

        if (!me.gl) {
            return
        }

        if (me.useGpuFbo) {
            me.stepGpu(substeps)
        } else {
            me.stepCpu(substeps);
            me.uploadCpuState()
        }
    }

    /**
     * @summary CPU Float32Array PDE stepper fallback matching the GPU shader equations exactly.
     * @param {Number} substeps
     * @protected
     */
    stepCpu(substeps) {
        let me       = this,
            w        = me.gridW,
            h        = me.gridH,
            count    = w * h,
            curr     = me.cpuCurr,
            prev     = me.cpuPrev,
            next     = me.cpuNext,
            energy   = me.cpuEnergy,
            med      = me.mediumData,
            baseDamp = me.damping,
            worldH   = me.worldHeight,
            worldW   = me.worldWidth,
            aspect   = worldH / worldW,
            emCount  = Math.min(me.emitters.length, MAX_EMITTERS),
            emitters = [];

        for (let i = 0; i < emCount; i++) {
            let em     = me.emitters[i],
                ePosX  = em.x / worldW,
                ePosY  = 1.0 - em.y / worldH,
                eRad   = Math.max(((em.radius || 16) / worldW) * 0.55, 0.004),
                r2     = eRad * eRad,
                cutoff = r2 * 4.5,
                spanX  = Math.sqrt(cutoff),
                spanY  = spanX / aspect;

            emitters.push({
                amp  : em.amplitude || 1.0,
                cutoff,
                ePosX,
                ePosY,
                freq : em.frequency || 0.36,
                phase: em.phase || 0,
                r2,
                xMax : Math.min(w - 1, Math.ceil((ePosX + spanX) * w)),
                xMin : Math.max(0, Math.floor((ePosX - spanX) * w - 1)),
                yMax : Math.min(h - 1, Math.ceil((ePosY + spanY) * h)),
                yMin : Math.max(0, Math.floor((ePosY - spanY) * h - 1))
            })
        }

        for (let s = 0; s < substeps; s++) {
            me.simTime += TIME_STEP;
            me.stepCount++;

            for (let y = 0; y < h; y++) {
                let row = y * w,
                    yD  = (y > 0 ? y - 1 : 0) * w,
                    yU  = (y < h - 1 ? y + 1 : h - 1) * w;

                for (let x = 0; x < w; x++) {
                    let idx  = row + x,
                        mIdx = idx * 4;

                    if (med[mIdx] > 127) {
                        next[idx] = 0;
                        continue
                    }

                    let xL   = x > 0 ? x - 1 : 0,
                        xR   = x < w - 1 ? x + 1 : w - 1,
                        cSq  = (med[mIdx + 1] / 255) * MAX_C_SQ,
                        damp = Math.max(0.0005, Math.min(0.24, baseDamp + (med[mIdx + 2] / 255) * 0.16)),
                        u    = curr[idx],
                        lap  = (curr[row + xL] + curr[row + xR] + curr[yD + x] + curr[yU + x]) - 4 * u;

                    next[idx] = (2 - damp) * u - (1 - damp) * prev[idx] + cSq * lap
                }
            }

            for (let em of emitters) {
                let sig = Math.sin(me.simTime * em.freq + em.phase) * em.amp;

                for (let py = em.yMin; py <= em.yMax; py++) {
                    let dy  = ((py + 0.5) / h - em.ePosY) * aspect,
                        dy2 = dy * dy,
                        row = py * w;

                    for (let px = em.xMin; px <= em.xMax; px++) {
                        let idx = row + px;

                        if (med[idx * 4] > 127) continue;

                        let dx = (px + 0.5) / w - em.ePosX,
                            d2 = dx * dx + dy2;

                        if (d2 < em.cutoff) {
                            let env = Math.exp(-d2 / em.r2) * 0.72;
                            next[idx] = next[idx] * (1 - env) + sig * env
                        }
                    }
                }
            }

            if (s === 0 && me.pendingImpulse) {
                let imp = me.pendingImpulse;

                me.pendingImpulse = null;

                if (imp.strength > 0.001 && imp.radius > 0) {
                    let r2     = imp.radius * imp.radius,
                        cutoff = r2 * 5.0,
                        spanX  = Math.sqrt(cutoff),
                        spanY  = spanX / aspect,
                        xMin   = Math.max(0, Math.floor((imp.u - spanX) * w - 1)),
                        xMax   = Math.min(w - 1, Math.ceil((imp.u + spanX) * w)),
                        yMin   = Math.max(0, Math.floor((imp.v - spanY) * h - 1)),
                        yMax   = Math.min(h - 1, Math.ceil((imp.v + spanY) * h));

                    for (let py = yMin; py <= yMax; py++) {
                        let dy  = ((py + 0.5) / h - imp.v) * aspect,
                            dy2 = dy * dy,
                            row = py * w;

                        for (let px = xMin; px <= xMax; px++) {
                            let idx = row + px;

                            if (med[idx * 4] > 127) continue;

                            let dx = (px + 0.5) / w - imp.u,
                                d2 = dx * dx + dy2;

                            if (d2 < cutoff) {
                                next[idx] += Math.exp(-d2 / r2) * imp.strength
                            }
                        }
                    }
                }
            }

            for (let i = 0; i < count; i++) {
                if (med[i * 4] > 127) {
                    curr[i]   = 0;
                    next[i]   = 0;
                    energy[i] = 0;
                    continue
                }

                let v = next[i];

                if (v > 2.5) {
                    v = 2.5
                } else if (v < -2.5) {
                    v = -2.5
                }

                next[i]   = v;
                energy[i] = energy[i] * 0.968 + v * v * 0.032
            }

            Object.assign(me, {
                cpuCurr: next,
                cpuNext: prev,
                cpuPrev: curr
            });
            prev = me.cpuPrev;
            curr = me.cpuCurr;
            next = me.cpuNext
        }
    }

    /**
     * @summary WebGL2 ping-pong GPU fragment PDE stepper.
     * @param {Number} substeps
     * @protected
     */
    stepGpu(substeps) {
        let me       = this,
            gl       = me.gl,
            p        = me.stepProg,
            worldH   = me.worldHeight,
            worldW   = me.worldWidth,
            emPos    = new Float32Array(MAX_EMITTERS * 4),
            emParams = new Float32Array(MAX_EMITTERS * 4),
            emCount  = Math.min(me.emitters.length, MAX_EMITTERS);

        for (let i = 0; i < emCount; i++) {
            let em = me.emitters[i];

            emPos[i * 4]         = em.x / worldW;
            emPos[i * 4 + 1]     = 1.0 - em.y / worldH;
            emPos[i * 4 + 2]     = (em.radius || 16) / worldW * 0.55;
            emParams[i * 4]      = em.frequency || 0.36;
            emParams[i * 4 + 1]  = em.phase || 0;
            emParams[i * 4 + 2]  = em.amplitude || 1.0
        }

        gl.disable(gl.BLEND);
        gl.useProgram(p.prog);
        gl.bindVertexArray(me.vao);
        gl.viewport(0, 0, me.gridW, me.gridH);
        gl.uniform1f(p.uAspect, worldH / worldW);
        gl.uniform2f(p.uTexel, 1 / me.gridW, 1 / me.gridH);
        gl.uniform1f(p.uDamping, me.damping);
        gl.uniform1i(p.uEmitterCount, emCount);
        gl.uniform4fv(p.uEmitterPos, emPos);
        gl.uniform4fv(p.uEmitterParams, emParams);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, me.mediumTex);
        gl.uniform1i(p.uMedium, 1);

        for (let s = 0; s < substeps; s++) {
            let srcIdx = me.pingIdx,
                dstIdx = 1 - srcIdx,
                imp    = s === 0 ? me.pendingImpulse : null;

            me.simTime += TIME_STEP;
            me.stepCount++;

            gl.bindFramebuffer(gl.FRAMEBUFFER, me.fbos[dstIdx]);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, me.stateTexs[srcIdx]);
            gl.uniform1i(p.uState, 0);
            gl.uniform1f(p.uTime, me.simTime);

            if (imp) {
                gl.uniform4f(p.uImpulse, imp.u, imp.v, imp.radius, imp.strength);
                me.pendingImpulse = null
            } else {
                gl.uniform4f(p.uImpulse, 0, 0, 0.01, 0)
            }

            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            me.pingIdx = dstIdx
        }

        gl.bindVertexArray(null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }

    /**
     * @summary Rasterizes tank obstacles, refractive lenses, mirrors, domes, and absorbing borders into `uMedium`.
     * @param {Object[]} elements
     */
    syncScene(elements) {
        let me   = this,
            gl   = me.gl,
            w    = me.gridW,
            h    = me.gridH,
            data = me.mediumData;

        me.emitters = elements.filter(el => el.kind === 'emitter');

        if (!gl || !data) {
            return
        }

        let structures = elements.filter(el => el.kind !== 'emitter' && el.kind !== 'probe'),
            worldH     = me.worldHeight,
            worldW     = me.worldWidth,
            cellX      = worldW / w,
            cellY      = worldH / h,
            maxCell    = Math.max(cellX, cellY);

        for (let gy = 0; gy < h; gy++) {
            let ty    = (1 - (gy + 0.5) / h) * worldH,
                edgeY = Math.min(gy, h - 1 - gy);

            for (let gx = 0; gx < w; gx++) {
                let tx       = ((gx + 0.5) / w) * worldW,
                    edgeDist = Math.min(Math.min(gx, w - 1 - gx), edgeY),
                    sponge   = edgeDist < SPONGE_CELLS ? Math.pow(1 - edgeDist / SPONGE_CELLS, 2) : 0,
                    obstacle = 0,
                    cNorm    = 1.0,
                    kind     = 0;

                for (let el of structures) {
                    let dx  = tx - el.x,
                        dy  = ty - el.y,
                        rad = -(el.angle || 0) * DEG_TO_RAD,
                        cos = Math.cos(rad),
                        sin = Math.sin(rad),
                        lx  = dx * cos - dy * sin,
                        ly  = dx * sin + dy * cos;

                    if (el.kind === 'baffle') {
                        let normalSpan = Math.abs(cos) * cellX + Math.abs(sin) * cellY,
                            halfT      = Math.max((el.thickness || 16) * 0.5, normalSpan * 0.55),
                            halfL      = (el.length || 470) * 0.5;

                        if (Math.abs(lx) <= halfT && Math.abs(ly) <= halfL) {
                            let count  = el.slitCount || 2,
                                gap    = el.slitGap || 116,
                                halfW  = (el.slitWidth || 36) * 0.5,
                                inSlit = false;

                            for (let k = 0; k < count; k++) {
                                let center = (k - (count - 1) * 0.5) * gap;
                                if (Math.abs(ly - center) <= halfW) {
                                    inSlit = true;
                                    break
                                }
                            }

                            if (!inSlit) {
                                obstacle = 255;
                                kind     = 85
                            }
                        }
                    } else if (el.kind === 'lens') {
                        let rx = (el.width || 112) * 0.5,
                            ry = (el.height || 330) * 0.5;

                        if ((lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1.0) {
                            let n = el.refractiveIndex || 1.75;
                            cNorm = Math.min(cNorm, 1 / (n * n));
                            kind  = 170
                        }
                    } else if (el.kind === 'mirror') {
                        let halfH  = (el.aperture || 340) * 0.5,
                            depth  = el.depth || 92,
                            normY  = ly / Math.max(halfH, 1),
                            curveX = depth * (normY * normY) - depth * 0.5,
                            halfT  = Math.max((el.thickness || 14) * 0.5, maxCell * 0.55);

                        if (Math.abs(ly) <= halfH && Math.abs(lx - curveX) <= halfT) {
                            obstacle = 255;
                            kind     = 220
                        }
                    } else if (el.kind === 'dome') {
                        let rx   = el.rx || 335,
                            ry   = el.ry || 245,
                            norm = Math.hypot(lx / rx, ly / ry),
                            band = Math.max(el.thickness || 14, maxCell * 1.1) / Math.min(rx, ry);

                        if (Math.abs(norm - 1.0) <= band * 0.55) {
                            obstacle = 255;
                            kind     = 220
                        }
                    }
                }

                let idx = (gy * w + gx) * 4;

                data[idx]     = obstacle;
                data[idx + 1] = Math.round(cNorm * 255);
                data[idx + 2] = Math.round(sponge * 255);
                data[idx + 3] = kind
            }
        }

        gl.bindTexture(gl.TEXTURE_2D, me.mediumTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
    }

    /**
     * @summary Packs the CPU fallback Float32Array fields into an `RGBA8` texture for the shared display shader.
     * @protected
     */
    uploadCpuState() {
        let me     = this,
            gl     = me.gl,
            pack   = me.cpuPack,
            curr   = me.cpuCurr,
            prev   = me.cpuPrev,
            energy = me.cpuEnergy,
            count  = me.gridW * me.gridH;

        for (let i = 0; i < count; i++) {
            let u   = curr[i],
                vel = u - prev[i],
                en  = energy[i],
                idx = i * 4;

            pack[idx]     = Math.max(0, Math.min(255, Math.round((u * 0.25 + 0.5) * 255)));
            pack[idx + 1] = Math.max(0, Math.min(255, Math.round((prev[i] * 0.25 + 0.5) * 255)));
            pack[idx + 2] = Math.max(0, Math.min(255, Math.round(Math.min(1, en * 1.6) * 255)));
            pack[idx + 3] = Math.max(0, Math.min(255, Math.round((vel * 0.5 + 0.5) * 255)))
        }

        gl.bindTexture(gl.TEXTURE_2D, me.stateTexs[0]);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, me.gridW, me.gridH, gl.RGBA, gl.UNSIGNED_BYTE, pack)
    }
}

export default Neo.setupClass(WaveSolver);
