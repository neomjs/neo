import Base       from '../../../../src/canvas/Base.mjs';
import WaveSolver from './WaveSolver.mjs';

const
    DEG_TO_RAD = Math.PI / 180,
    hasRaf     = typeof requestAnimationFrame === 'function';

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
uniform vec4      uCropRect;
uniform vec2      uWorldSize;
uniform vec2      uTexel;
uniform float     uLightMode;
uniform float     uPackedMode;

out vec4 outColor;

vec4 decodeState(vec4 raw) {
    if (uPackedMode > 0.5) {
        return vec4((raw.r - 0.5) * 4.0, (raw.g - 0.5) * 4.0, raw.b / 1.6, (raw.a - 0.5) * 2.0);
    }
    return raw;
}

void main() {
    vec2 localPos = vec2(vUv.x * uCropRect.z, (1.0 - vUv.y) * uCropRect.w);
    vec2 worldPos = uCropRect.xy + localPos;
    vec2 uv       = vec2(worldPos.x / uWorldSize.x, 1.0 - worldPos.y / uWorldSize.y);

    vec3 chassisDark  = vec3(0.018, 0.026, 0.046);
    vec3 chassisLight = vec3(0.905, 0.928, 0.962);
    vec3 chassis      = mix(chassisDark, chassisLight, uLightMode);

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        outColor = vec4(chassis, 1.0);
        return;
    }

    vec4  st   = decodeState(texture(uState, uv));
    vec4  med  = texture(uMedium, uv);
    float u    = st.r;
    float uL   = decodeState(texture(uState, uv - vec2(uTexel.x, 0.0))).r;
    float uR   = decodeState(texture(uState, uv + vec2(uTexel.x, 0.0))).r;
    float uD   = decodeState(texture(uState, uv - vec2(0.0, uTexel.y))).r;
    float uU   = decodeState(texture(uState, uv + vec2(0.0, uTexel.y))).r;
    vec2  grad = vec2(uR - uL, uU - uD) * 2.4;

    vec3  normal = normalize(vec3(-grad.x, -grad.y, 0.42));
    vec3  lightD = normalize(vec3(-0.35, 0.48, 0.80));
    float spec   = pow(max(dot(normal, lightD), 0.0), 22.0);
    float energy = sqrt(max(st.b, 0.0)) * 2.35;

    vec2  gridPos = worldPos + grad * 8.0;
    vec2  minorD  = abs(fract(gridPos / 24.0 + 0.5) - 0.5) * 24.0;
    vec2  majorD  = abs(fract(gridPos / 96.0 + 0.5) - 0.5) * 96.0;
    float gridMin = 1.0 - smoothstep(0.4, 1.25, min(minorD.x, minorD.y));
    float gridMaj = 1.0 - smoothstep(0.5, 1.55, min(majorD.x, majorD.y));

    vec3 baseDark  = vec3(0.022, 0.039, 0.078);
    vec3 baseLight = vec3(0.055, 0.115, 0.220);
    vec3 col       = mix(baseDark, baseLight, uLightMode);
    vec3 gridCol   = mix(vec3(0.16, 0.34, 0.58), vec3(0.28, 0.56, 0.86), uLightMode);
    col = mix(col, gridCol, gridMin * 0.09 + gridMaj * 0.20);

    float uTone     = tanh(u * 2.25);
    float pos       = max(uTone, 0.0);
    float neg       = max(-uTone, 0.0);
    float eSoft     = clamp(pow(energy * 0.92, 0.58), 0.0, 1.0);
    vec3  crestCol  = mix(vec3(0.14, 0.88, 1.00), vec3(0.32, 0.94, 1.00), uLightMode);
    vec3  troughCol = mix(vec3(0.28, 0.22, 0.74), vec3(0.03, 0.08, 0.24), uLightMode);
    vec3  fringeCol = mix(vec3(1.00, 0.76, 0.30), vec3(0.22, 0.72, 1.00), uLightMode);

    col  = mix(col, troughCol, neg * 0.84);
    col  = mix(col, crestCol,  pos * 0.92);
    col += fringeCol * smoothstep(0.24, 0.92, eSoft) * 0.28;
    col += vec3(0.88, 0.97, 1.00) * spec * 0.62;

    if (med.a > 0.58 && med.a < 0.75) {
        col = mix(col, vec3(0.18, 0.80, 0.98), 0.22);
    }

    if (med.r > 0.5) {
        col = mix(col, vec3(0.04, 0.07, 0.13), 0.68);
    }

    outColor = vec4(col, 1.0);
}`;

/**
 * @summary Unified multi-window Canvas Worker renderer for Resonance Table "Across the Desk" mode.
 *
 * Advances ONE shared WebGL2 {@link Neo.examples.worker.resonanceTable.canvas.WaveSolver} PDE field
 * spanning the desktop bounding box of all open OS windows inside a single internal `OffscreenCanvas`,
 * renders each registered window's exact screen-space viewport slice, blits it to that window's 2D
 * `OffscreenCanvas`, and paints crisp apparatus overlays and live hydrophone interference readouts.
 *
 * @class Neo.examples.worker.resonanceTable.canvas.DeskRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class DeskRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.canvas.DeskRenderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addImpulse',
                'clearGraph',
                'clearWave',
                'getDeskTelemetry',
                'initGraph',
                'pause',
                'resume',
                'setDeskState',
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

    /** @member {Number} damping=0.0014 */
    damping = 0.0014
    /** @member {Object|null} displayProg=null */
    displayProg = null
    /** @member {Number} fps=0 */
    fps = 0
    /** @member {Number} fpsFrames=0 */
    fpsFrames = 0
    /** @member {Number} fpsStamp=0 */
    fpsStamp = 0
    /** @member {Number} frameCount=0 */
    frameCount = 0
    /** @member {Object|null} lastTelemetry=null */
    lastTelemetry = null
    /** @member {OffscreenCanvas|null} masterCanvas=null */
    masterCanvas = null
    /** @member {WebGL2RenderingContext|null} masterGl=null */
    masterGl = null
    /** @member {Set<String>} pausedSurfaces */
    pausedSurfaces = new Set()
    /** @member {Number|null} rafId=null */
    rafId = null
    /** @member {Neo.examples.worker.resonanceTable.canvas.WaveSolver|null} solver=null */
    solver = null
    /** @member {Map<String, Object>} surfaces */
    surfaces = new Map()
    /**
     * @member {Object[]} worldElements=[]
     */
    worldElements = []
    /** @member {Object} worldRect */
    worldRect = {height: 620, width: 1200, x: 0, y: 0}

    /**
     * @summary Injects a Gaussian ripple impulse at unified desktop coordinates `{x, y}`.
     * @param {Object} data
     * @param {Number} [data.radius=20]
     * @param {Number} [data.strength=1.5]
     * @param {Number} data.x
     * @param {Number} data.y
     */
    addImpulse({radius=20, strength=1.5, x, y}) {
        let me = this;

        if (!me.solver || typeof x !== 'number' || typeof y !== 'number') {
            return
        }

        me.solver.addImpulse({
            radius,
            strength,
            x: x - me.worldRect.x,
            y: y - me.worldRect.y
        })
    }

    /**
     * @summary Unregisters a closing desk surface and stops the loop when no surfaces remain.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    clearGraph({canvasId}={}) {
        let me = this;

        if (canvasId) {
            let surface = me.surfaces.get(canvasId);

            me.pausedSurfaces.delete(canvasId);

            if (surface) {
                surface.waitGen++;
                me.resolveWaiters(surface, false);
                surface.canvas = null;
                surface.ctx    = null;
                me.surfaces.delete(canvasId)
            }
        } else {
            for (let surface of me.surfaces.values()) {
                surface.waitGen++;
                me.resolveWaiters(surface, false);
                surface.canvas = null;
                surface.ctx    = null
            }
            me.surfaces.clear();
            me.pausedSurfaces.clear()
        }

        if (me.surfaces.size === 0) {
            me.isPaused = false;
            me.stopLoop();
            me.releaseMaster()
        } else if (!me.hasUnpausedSurface()) {
            me.isPaused = true;
            me.stopLoop()
        }
    }

    /**
     * @summary Resets wave displacement and energy fields across the unified desktop tank.
     */
    clearWave() {
        this.solver?.clearWave()
    }

    /**
     * @summary Compiles and links a WebGL2 shader program on the internal master context.
     * @param {Object} data
     * @param {String} data.fsSrc
     * @param {WebGL2RenderingContext} data.gl
     * @param {String} data.vsSrc
     * @returns {WebGLProgram|null}
     * @protected
     */
    compileProgram({fsSrc, gl, vsSrc}) {
        let vs = gl.createShader(gl.VERTEX_SHADER),
            fs = gl.createShader(gl.FRAGMENT_SHADER);

        gl.shaderSource(vs, vsSrc);
        gl.compileShader(vs);
        gl.shaderSource(fs, fsSrc);
        gl.compileShader(fs);

        let prog = gl.createProgram();

        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.deleteProgram(prog);
            return null
        }

        return prog
    }

    /**
     * @summary Computes an isotropic `(gridW, gridH)` pair so the 5-point Laplacian keeps ripples circular.
     * @param {Number} worldWidth
     * @param {Number} worldHeight
     * @returns {{gridH: Number, gridW: Number}}
     * @protected
     */
    computeGridSize(worldWidth, worldHeight) {
        let w        = Math.max(320, worldWidth  || 1200),
            h        = Math.max(240, worldHeight || 620),
            cellSize = Math.max(w / 400, h / 260, 2.8);

        return {
            gridH: Math.max(96,  Math.min(300, Math.round(h / cellSize))),
            gridW: Math.max(120, Math.min(420, Math.round(w / cellSize)))
        }
    }

    /**
     * @summary Draws crisp 2D hardware overlays for all desktop apparatus intersecting a surface viewport.
     * @param {Object} data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Map<String, Object>} data.probeById
     * @param {Object} data.surface
     * @protected
     */
    drawOverlays({ctx, probeById, surface}) {
        let me      = this,
            vr      = surface.viewRect,
            isLight = me.theme === 'light',
            dpr     = surface.dpr || 1;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        for (let el of me.worldElements) {
            let lx = el.x - vr.x,
                ly = el.y - vr.y;

            if (lx < -320 || lx > vr.width + 320 || ly < -320 || ly > vr.height + 320) {
                continue
            }

            ctx.save();
            ctx.translate(lx, ly);
            ctx.rotate((el.angle || 0) * DEG_TO_RAD);

            if (el.kind === 'emitter') {
                let pulse = 0.5 + 0.5 * Math.sin((me.solver?.simTime || 0) * (el.frequency || 0.36) + (el.phase || 0));

                ctx.strokeStyle = isLight ? 'rgba(14, 165, 233, 0.85)' : 'rgba(56, 224, 255, 0.90)';
                ctx.lineWidth   = 2;
                ctx.beginPath();
                ctx.arc(0, 0, (el.radius || 18) + pulse * 8, 0, Math.PI * 2);
                ctx.stroke();

                ctx.fillStyle = isLight ? '#0ea5e9' : '#e0f7ff';
                ctx.beginPath();
                ctx.arc(0, 0, 7, 0, Math.PI * 2);
                ctx.fill()
            } else if (el.kind === 'baffle') {
                let halfT  = (el.thickness || 16) * 0.5,
                    halfL  = (el.length || 300) * 0.5,
                    count  = el.slitCount || 2,
                    gap    = el.slitGap || 92,
                    halfW  = (el.slitWidth || 34) * 0.5,
                    slits  = [],
                    cursor = -halfL;

                for (let k = 0; k < count; k++) {
                    let c = (k - (count - 1) * 0.5) * gap;
                    slits.push([Math.max(-halfL, c - halfW), Math.min(halfL, c + halfW)])
                }

                slits.sort((a, b) => a[0] - b[0]);
                ctx.fillStyle   = isLight ? '#1e293b' : '#182438';
                ctx.strokeStyle = isLight ? '#38bdf8' : '#58c4ff';
                ctx.lineWidth   = 1.5;

                for (let [s0, s1] of slits) {
                    if (s0 > cursor) {
                        ctx.fillRect(-halfT, cursor, halfT * 2, s0 - cursor);
                        ctx.strokeRect(-halfT, cursor, halfT * 2, s0 - cursor)
                    }
                    cursor = Math.max(cursor, s1)
                }

                if (cursor < halfL) {
                    ctx.fillRect(-halfT, cursor, halfT * 2, halfL - cursor);
                    ctx.strokeRect(-halfT, cursor, halfT * 2, halfL - cursor)
                }
            } else if (el.kind === 'lens') {
                let rx = (el.width || 96) * 0.5,
                    ry = (el.height || 260) * 0.5;

                ctx.fillStyle   = 'rgba(56, 208, 255, 0.14)';
                ctx.strokeStyle = isLight ? '#0284c7' : '#38dcff';
                ctx.lineWidth   = 2;
                ctx.beginPath();
                ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke()
            } else if (el.kind === 'probe') {
                let reading = probeById.get(el.id),
                    rms     = Math.min(1, (reading?.rms || 0) * 1.4),
                    rad     = el.radius || 18;

                ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
                ctx.lineWidth   = 2;
                ctx.beginPath();
                ctx.arc(0, 0, rad + 6, 0, Math.PI * 2);
                ctx.stroke();

                if (rms > 0.01) {
                    ctx.strokeStyle = '#fbbf24';
                    ctx.lineWidth   = 3;
                    ctx.beginPath();
                    ctx.arc(0, 0, rad + 6, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * rms);
                    ctx.stroke()
                }

                ctx.strokeStyle = '#fbbf24';
                ctx.lineWidth   = 1.5;
                ctx.beginPath();
                ctx.arc(0, 0, rad * 0.55, 0, Math.PI * 2);
                ctx.moveTo(-rad, 0);
                ctx.lineTo(rad, 0);
                ctx.moveTo(0, -rad);
                ctx.lineTo(0, rad);
                ctx.stroke()
            }

            ctx.restore()
        }

        ctx.restore()
    }

    /**
     * @summary Ensures the single internal WebGL2 master canvas and shared `WaveSolver` match `worldRect`, preserving live wave state across bounds shifts.
     * @param {Object} [data={}]
     * @param {Object|null} [data.prevWorldRect=null]
     * @param {Boolean} [data.resetWave=false]
     * @param {Boolean} [data.worldMoved=false]
     * @protected
     */
    ensureMaster({prevWorldRect=null, resetWave=false, worldMoved=false}={}) {
        let me     = this,
            worldW = Math.max(320, me.worldRect.width  || 1200),
            worldH = Math.max(240, me.worldRect.height || 620),
            target = me.computeGridSize(worldW, worldH);

        if (!me.masterCanvas && typeof OffscreenCanvas === 'function') {
            me.masterCanvas = new OffscreenCanvas(640, 480);
            me.masterGl     = me.masterCanvas.getContext('webgl2', {
                alpha          : false,
                antialias      : false,
                powerPreference: 'high-performance'
            })
        }

        let gl = me.masterGl;

        if (!gl) {
            return
        }

        if (!me.displayProg) {
            let prog = me.compileProgram({fsSrc: DISPLAY_FS, gl, vsSrc: DISPLAY_VS}),
                vao  = gl.createVertexArray(),
                buf  = gl.createBuffer();

            if (prog) {
                gl.bindVertexArray(vao);
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
                gl.enableVertexAttribArray(0);
                gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
                gl.bindVertexArray(null);

                me.displayProg = {
                    buf,
                    prog,
                    uCropRect  : gl.getUniformLocation(prog, 'uCropRect'),
                    uLightMode : gl.getUniformLocation(prog, 'uLightMode'),
                    uMedium    : gl.getUniformLocation(prog, 'uMedium'),
                    uPackedMode: gl.getUniformLocation(prog, 'uPackedMode'),
                    uState     : gl.getUniformLocation(prog, 'uState'),
                    uTexel     : gl.getUniformLocation(prog, 'uTexel'),
                    uWorldSize : gl.getUniformLocation(prog, 'uWorldSize'),
                    vao
                }
            }
        }

        let needsRebuild = !me.solver || resetWave || worldMoved ||
            Math.abs(me.solver.gridW - target.gridW) > 24 ||
            Math.abs(me.solver.gridH - target.gridH) > 24;

        if (needsRebuild) {
            let prevSolver = me.solver,
                nextSolver = Neo.create(WaveSolver, {
                    damping    : me.damping,
                    worldHeight: worldH,
                    worldWidth : worldW
                });

            nextSolver.setup({
                compileProgram: opts => me.compileProgram(opts),
                gl,
                gridH         : target.gridH,
                gridW         : target.gridW
            });

            if (prevSolver && !resetWave) {
                nextSolver.copyStateFrom({
                    nextWorldRect: me.worldRect,
                    prevSolver,
                    prevWorldRect: prevWorldRect || me.worldRect
                })
            }

            if (prevSolver) {
                prevSolver.release();
                prevSolver.destroy()
            }

            me.solver = nextSolver
        } else {
            me.solver.damping     = me.damping;
            me.solver.worldHeight = worldH;
            me.solver.worldWidth  = worldW
        }
    }

    /**
     * @summary Returns the latest sampled desktop hydrophone and solver telemetry snapshot.
     * @returns {Object|null}
     */
    getDeskTelemetry() {
        return this.lastTelemetry
    }

    /**
     * @summary Returns `true` when at least one registered desk surface is currently unpaused.
     * @returns {Boolean}
     * @protected
     */
    hasUnpausedSurface() {
        for (let surface of this.surfaces.values()) {
            if (!surface.paused) {
                return true
            }
        }

        return false
    }

    /**
     * @summary Registers a desk window's `OffscreenCanvas` surface and waits for transfer completion.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} data.windowId
     */
    initGraph({canvasId, windowId}) {
        let me      = this,
            surface = me.surfaces.get(canvasId);

        if (!surface) {
            surface = {
                canvas       : null,
                canvasId,
                ctx          : null,
                dpr          : 1,
                mountedDrawn : false,
                paused       : me.pausedSurfaces.has(canvasId),
                viewRect     : {height: 360, width: 360, x: 0, y: 0},
                waitGen      : 0,
                waitResolvers: [],
                windowId
            };
            me.surfaces.set(canvasId, surface)
        } else {
            me.pausedSurfaces.delete(canvasId);
            surface.paused   = false;
            surface.windowId = windowId;
            surface.waitGen++
        }

        me.waitForSurface(surface, surface.waitGen)
    }

    /**
     * @summary Pauses rendering for one desk surface (or all surfaces if omitted), stopping the shared loop only when every surface is paused.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    pause({canvasId, windowId}={}) {
        let me = this;

        if (canvasId) {
            me.pausedSurfaces.add(canvasId);
            let surface = me.surfaces.get(canvasId);
            if (surface) {
                surface.paused = true
            }
        } else if (windowId) {
            for (let surface of me.surfaces.values()) {
                if (surface.windowId === windowId) {
                    surface.paused = true;
                    me.pausedSurfaces.add(surface.canvasId)
                }
            }
        } else {
            for (let surface of me.surfaces.values()) {
                surface.paused = true;
                me.pausedSurfaces.add(surface.canvasId)
            }
        }

        if (!me.hasUnpausedSurface()) {
            me.isPaused = true;
            me.stopLoop()
        }
    }

    /**
     * @summary Releases internal master WebGL2 resources once all desk windows have closed.
     * @protected
     */
    releaseMaster() {
        let me = this,
            gl = me.masterGl;

        if (me.solver) {
            me.solver.release();
            me.solver.destroy();
            me.solver = null
        }

        if (gl && me.displayProg) {
            gl.deleteProgram(me.displayProg.prog);
            gl.deleteBuffer(me.displayProg.buf);
            gl.deleteVertexArray(me.displayProg.vao)
        }

        Object.assign(me, {
            displayProg  : null,
            lastTelemetry: null,
            masterCanvas : null,
            masterGl     : null
        })
    }

    /**
     * @summary Renders one desktop surface's screen-space slice from the shared WebGL2 wave field.
     * @param {Object} surface
     * @param {Map<String, Object>} probeById
     * @protected
     */
    renderSurface(surface, probeById) {
        let me   = this,
            ctx  = surface.ctx,
            vr   = surface.viewRect,
            dpr  = Math.min(2, Math.max(1, surface.dpr || 1)),
            pxW  = Math.max(1, Math.round(vr.width  * dpr)),
            pxH  = Math.max(1, Math.round(vr.height * dpr)),
            gl   = me.masterGl,
            prog = me.displayProg;

        if (!ctx || !surface.canvas) {
            return
        }

        if (surface.canvas.width !== pxW || surface.canvas.height !== pxH) {
            surface.canvas.width  = pxW;
            surface.canvas.height = pxH
        }

        if (gl && prog && me.solver && me.masterCanvas) {
            if (me.masterCanvas.width < pxW || me.masterCanvas.height < pxH) {
                me.masterCanvas.width  = Math.max(me.masterCanvas.width,  pxW);
                me.masterCanvas.height = Math.max(me.masterCanvas.height, pxH)
            }

            let mcH = me.masterCanvas.height;

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, mcH - pxH, pxW, pxH);
            gl.useProgram(prog.prog);
            gl.bindVertexArray(prog.vao);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, me.solver.getStateTexture());
            gl.uniform1i(prog.uState, 0);

            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, me.solver.mediumTex);
            gl.uniform1i(prog.uMedium, 1);

            gl.uniform4f(prog.uCropRect, vr.x - me.worldRect.x, vr.y - me.worldRect.y, vr.width, vr.height);
            gl.uniform2f(prog.uWorldSize, me.worldRect.width, me.worldRect.height);
            gl.uniform2f(prog.uTexel, 1 / me.solver.gridW, 1 / me.solver.gridH);
            gl.uniform1f(prog.uLightMode, me.theme === 'light' ? 1 : 0);
            gl.uniform1f(prog.uPackedMode, me.solver.useGpuFbo ? 0 : 1);

            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.bindVertexArray(null);

            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(me.masterCanvas, 0, 0, pxW, pxH, 0, 0, pxW, pxH)
        } else {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = me.theme === 'light' ? '#e7edf6' : '#060a14';
            ctx.fillRect(0, 0, pxW, pxH)
        }

        me.drawOverlays({ctx, probeById, surface});

        if (!surface.mountedDrawn) {
            surface.mountedDrawn = true;
            me.resolveWaiters(surface, true)
        }
    }

    /**
     * @summary Resolves all pending `whenDrawn` promises for a surface.
     * @param {Object} surface
     * @param {Boolean} result
     * @protected
     */
    resolveWaiters(surface, result) {
        if (!surface?.waitResolvers?.length) {
            return
        }

        let resolvers = surface.waitResolvers.splice(0);

        for (let resolve of resolvers) {
            resolve(result)
        }
    }

    /**
     * @summary Resumes rendering for one desk surface (or all surfaces if omitted) and restarts the shared loop when active.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    resume({canvasId, windowId}={}) {
        let me = this;

        if (canvasId) {
            me.pausedSurfaces.delete(canvasId);
            let surface = me.surfaces.get(canvasId);
            if (surface) {
                surface.paused = false
            }
        } else if (windowId) {
            for (let surface of me.surfaces.values()) {
                if (surface.windowId === windowId) {
                    surface.paused = false;
                    me.pausedSurfaces.delete(surface.canvasId)
                }
            }
        } else {
            me.pausedSurfaces.clear();
            for (let surface of me.surfaces.values()) {
                surface.paused = false
            }
        }

        if (me.hasUnpausedSurface()) {
            me.isPaused = false;
            me.startLoop()
        }
    }

    /**
     * @summary Applies unified desktop geometry, apparatus elements, and per-window viewport slices.
     * @param {Object} data
     * @param {Number} [data.damping]
     * @param {Object[]} [data.elements=[]]
     * @param {Boolean} [data.resetWave=false]
     * @param {Object[]} [data.surfaces=[]]
     * @param {Object} [data.worldRect]
     */
    setDeskState({damping, elements=[], resetWave=false, surfaces=[], worldRect}) {
        let me            = this,
            prevWorldRect = {...me.worldRect};

        if (typeof damping === 'number') {
            me.damping = damping
        }

        let worldMoved = Boolean(
            worldRect && (
                worldRect.x      !== me.worldRect.x     ||
                worldRect.y      !== me.worldRect.y     ||
                worldRect.width  !== me.worldRect.width ||
                worldRect.height !== me.worldRect.height
            )
        );

        if (worldRect) {
            me.worldRect = {...worldRect}
        }

        me.worldElements = elements;

        for (let info of surfaces) {
            let surface = me.surfaces.get(info.canvasId);

            if (surface) {
                surface.dpr      = info.dpr || 1;
                surface.viewRect = {...info.viewRect}
            }
        }

        me.ensureMaster({prevWorldRect, resetWave, worldMoved});

        if (me.solver) {
            let relElements = elements.map(el => ({
                ...el,
                x: el.x - me.worldRect.x,
                y: el.y - me.worldRect.y
            }));

            me.solver.syncScene(relElements)
        }

        me.startLoop()
    }

    /**
     * @summary Updates the active light/dark color scheme for all desk surfaces.
     * @param {Object} data
     * @param {String} data.theme
     */
    setTheme({theme}) {
        this.theme = theme === 'light' || theme === 'neo-theme-neo-light' ? 'light' : 'dark'
    }

    /**
     * @summary Starts the shared animation loop when at least one unpaused desk surface is active.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.rafId !== null || !me.hasUnpausedSurface()) {
            return
        }

        me.isPaused = false;

        let stepFrame = () => {
            me.rafId = null;
            me.tick();
            if (me.hasUnpausedSurface() && !me.isPaused) {
                me.rafId = hasRaf ? requestAnimationFrame(stepFrame) : setTimeout(stepFrame, 16)
            }
        };

        me.rafId = hasRaf ? requestAnimationFrame(stepFrame) : setTimeout(stepFrame, 16)
    }

    /**
     * @summary Cancels any scheduled animation frame or fallback timer.
     * @protected
     */
    stopLoop() {
        let me = this;

        if (me.rafId === null) {
            return
        }

        if (hasRaf) {
            cancelAnimationFrame(me.rafId)
        } else {
            clearTimeout(me.rafId)
        }

        me.rafId = null
    }

    /**
     * @summary Advances the unified PDE field once, samples probes, and renders every live surface.
     * @protected
     */
    tick() {
        let me    = this,
            now   = performance.now(),
            stale = [];

        for (let [id, surface] of me.surfaces) {
            if (surface.canvas && !Neo.currentWorker?.canvasWindowMap?.[id]?.[surface.windowId]) {
                stale.push(id)
            }
        }

        for (let id of stale) {
            me.clearGraph({canvasId: id})
        }

        if (!me.hasUnpausedSurface()) {
            me.isPaused = me.surfaces.size > 0;
            me.stopLoop();
            return
        }

        me.ensureMaster();

        if (me.solver) {
            me.solver.step(3)
        }

        let relProbes = me.worldElements
                .filter(el => el.kind === 'probe')
                .map(el => ({...el, x: el.x - me.worldRect.x, y: el.y - me.worldRect.y})),
            probes    = me.solver ? me.solver.sampleProbes(relProbes) : [],
            probeById = new Map(probes.map(p => [p.id, p]));

        for (let surface of me.surfaces.values()) {
            if (surface.ctx && !surface.paused) {
                me.renderSurface(surface, probeById)
            }
        }

        me.frameCount++;
        me.fpsFrames++;

        if (!me.fpsStamp) {
            me.fpsStamp = now
        } else if (now - me.fpsStamp >= 500) {
            Object.assign(me, {
                fps      : Math.round((me.fpsFrames * 1000) / (now - me.fpsStamp)),
                fpsFrames: 0,
                fpsStamp : now
            })
        }

        me.lastTelemetry = {
            fps         : me.fps || 60,
            frameCount  : me.frameCount,
            gpuFbo      : Boolean(me.solver?.useGpuFbo),
            gridH       : me.solver?.gridH || 0,
            gridW       : me.solver?.gridW || 0,
            probes,
            stepCount   : me.solver?.stepCount || 0,
            surfaceCount: me.surfaces.size
        }
    }

    /**
     * @summary Accepts pointer updates forwarded by `SharedCanvas`.
     */
    updateMouseState() {}

    /**
     * @summary Records a surface's latest pixel dimensions forwarded by `SharedCanvas`.
     * @param {Object} data
     * @param {String} [data.canvasId]
     * @param {Number} [data.height]
     * @param {Number} [data.width]
     */
    updateSize({canvasId, height, width}={}) {
        let surface = canvasId ? this.surfaces.get(canvasId) : null;

        if (surface && width > 0 && height > 0) {
            surface.viewRect = {
                ...surface.viewRect,
                height: Math.round(height),
                width : Math.round(width)
            }
        }
    }

    /**
     * @summary Polls `canvasWindowMap` until a window's `OffscreenCanvas` arrives and binds its 2D context.
     * @param {Object} surface
     * @param {Number} gen
     * @protected
     */
    waitForSurface(surface, gen) {
        let me = this;

        if (surface.waitGen !== gen || me.surfaces.get(surface.canvasId) !== surface) {
            return
        }

        let canvas = Neo.currentWorker?.canvasWindowMap?.[surface.canvasId]?.[surface.windowId];

        if (canvas) {
            surface.canvas = canvas;
            surface.ctx    = canvas.getContext('2d');
            me.startLoop();
            return
        }

        setTimeout(() => me.waitForSurface(surface, gen), 40)
    }

    /**
     * @summary Resolves once the requested desk surface has painted its first frame.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}) {
        let surface = this.surfaces.get(canvasId);

        if (!surface) {
            return Promise.resolve(false)
        }

        if (surface.mountedDrawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => surface.waitResolvers.push(resolve))
    }
}

export default Neo.setupClass(DeskRenderer);
