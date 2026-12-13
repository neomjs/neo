import Base          from '../../../../src/core/Base.mjs';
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
uniform vec4  uViewRect;
uniform float uLightMode;
uniform float uLit;
out vec4 outColor;

void main() {
    vec2 local = vec2(vUv.x * uViewRect.z, (1.0 - vUv.y) * uViewRect.w);
    vec2 world = uViewRect.xy + local;

    vec2  centered = (vUv - 0.5) * vec2(uViewRect.z / max(uViewRect.w, 1.0), 1.0);
    float vig      = smoothstep(1.15, 0.12, length(centered));

    vec3 darkTbl  = mix(vec3(0.018, 0.028, 0.052), vec3(0.040, 0.062, 0.108), vig);
    vec3 lightTbl = mix(vec3(0.042, 0.088, 0.178), vec3(0.066, 0.128, 0.242), vig);
    vec3 col      = mix(darkTbl, lightTbl, uLightMode);

    // Desktop-anchored optical breadboard grid (stays fixed to physical screen as windows slide!)
    vec2  minorD   = abs(fract(world / 12.0 + 0.5) - 0.5) * 12.0;
    vec2  majorD   = abs(fract(world / 60.0 + 0.5) - 0.5) * 60.0;
    float minor    = 1.0 - smoothstep(0.35, 1.05, min(minorD.x, minorD.y));
    float major    = 1.0 - smoothstep(0.45, 1.25, min(majorD.x, majorD.y));
    vec2  holeCell = (fract(world / 60.0 + 0.5) - 0.5) * 60.0;
    float holeDist = length(holeCell);
    float holeDot  = 1.0 - smoothstep(1.3, 2.3, holeDist);
    float holeRing = smoothstep(2.1, 2.7, holeDist) * (1.0 - smoothstep(2.8, 3.5, holeDist));

    vec3 gridCol = mix(vec3(0.15, 0.30, 0.52), vec3(0.24, 0.48, 0.78), uLightMode);
    col = mix(col, gridCol, minor * mix(0.07, 0.11, uLightMode));
    col = mix(col, gridCol, major * mix(0.20, 0.26, uLightMode));
    col = mix(col, vec3(0.008, 0.014, 0.026), holeDot * 0.65);
    col = mix(col, mix(vec3(0.26, 0.60, 0.88), vec3(0.44, 0.74, 0.98), uLightMode), holeRing * 0.28);

    // Window aperture bezel that glows subtly when live rays illuminate this window
    float minEdge = min(min(local.x, uViewRect.z - local.x), min(local.y, uViewRect.w - local.y));
    float bezel   = 1.0 - smoothstep(0.0, 3.0, minEdge);
    vec3  rimIdle = mix(vec3(0.20, 0.42, 0.66), vec3(0.24, 0.50, 0.82), uLightMode);
    vec3  rimLit  = vec3(0.26, 0.88, 1.00);
    col = mix(col, mix(rimIdle, rimLit, uLit), bezel * mix(0.52, 0.92, uLit));

    outColor = vec4(col, 1.0);
}`
};

const BEAM_SHADERS = {
    vertex: `#version 300 es
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aSeg;
layout(location = 2) in vec4 aColorInt;

uniform vec4  uViewRect;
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
    vec2  worldP = p1 + dir * along + perp * across;

    vec2 rel = (worldP - uViewRect.xy) / max(uViewRect.zw, vec2(1.0));
    vec2 ndc = vec2(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0);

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
    float halo = exp(-(dist * dist) / 28.0) * 0.46;
    float wide = exp(-(dist * dist) / 115.0) * 0.16;

    float energy = (core * 1.28 + halo + wide) * vIntensity * mix(1.42, 1.48, uLightMode);
    vec3  glow   = vColor * energy + vec3(core * core * vIntensity * 0.38);
    outColor     = vec4(glow, clamp(energy, 0.0, 1.0));
}`
};

const SHAPE_SHADERS = {
    vertex: `#version 300 es
layout(location = 0) in vec2 aWorldPos;
layout(location = 1) in vec4 aColor;
uniform vec4 uViewRect;
out vec4 vColor;
void main() {
    vec2 rel = (aWorldPos - uViewRect.xy) / max(uViewRect.zw, vec2(1.0));
    vec2 ndc = vec2(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0);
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
 * @summary Multi-surface WebGL2 Canvas SharedWorker renderer for Neon Optics "Across the Desk" (`Catch the Light`).
 *
 * Manages an arbitrary set of live OS window `OffscreenCanvas` surfaces inside a single Canvas SharedWorker
 * (`Map<canvasId, surface>`). Runs one unified desktop-space spectral ray trace across every window's elements
 * and paints each window's exact physical screen slice (`uViewRect`), so beams cross empty desktop gaps,
 * disperse through moved prism windows, ignite receiver spectral strips, and back-reflect across windows with
 * zero inter-window handoff logic.
 *
 * @class Neo.examples.worker.neonOptics.canvas.DeskRenderer
 * @extends Neo.core.Base
 * @singleton
 */
class DeskRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.DeskRenderer',
        /**
         * Remote method access exposed to the App Worker.
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getDeskStats',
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

    /**
     * Latest desktop-space optical trace shared across all surfaces.
     * @member {Object|null} lastTrace=null
     * @protected
     */
    lastTrace = null
    /**
     * Pending animation frame handle for coalesced repaints.
     * @member {Number} rafId=0
     * @protected
     */
    rafId = 0
    /**
     * Registered window surfaces keyed by `canvasId`.
     * @member {Map.<String, Object>} surfaces
     * @protected
     */
    surfaces = new Map()
    /**
     * Current unified world-space elements across all desk windows.
     * @member {Object[]} worldElements=[]
     * @protected
     */
    worldElements = []

    /**
     * @summary Builds the flat vertex buffer for all desktop-space optical elements, receiver glow hotspots, and handles.
     * @param {Object} data
     * @param {Object[]} data.elements
     * @param {String|null} data.selectedId
     * @param {Object} data.surface
     * @param {Object|null} data.traced
     * @returns {Float32Array}
     * @protected
     */
    buildShapeVertices({elements, selectedId, surface, traced}) {
        let me      = this,
            verts   = [],
            selRing = [0.32, 0.90, 1.00, 0.98];

        for (let el of elements) {
            let selected = el.id === selectedId,
                dim      = el.active === false ? 0.35 : 1.0;

            if (el.kind === 'prism' || el.kind === 'lens') {
                let poly    = el.kind === 'prism' ? OpticsPhysics.getPrismVertices(el) : OpticsPhysics.getLensPolygon(el),
                    fillCol = [0.24, 0.74, 0.98, 0.15 * dim],
                    rimCol  = selected ? selRing : [0.46, 0.88, 1.00, 0.90 * dim],
                    cx      = 0,
                    cy      = 0;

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
                    me.pushRibbon({a: p0, b: p1, out: verts, rgba: rimCol, width: selected ? 3.4 : 2.3})
                }
            } else if (el.kind === 'mirror' || el.kind === 'splitter') {
                let pts     = OpticsPhysics.getMirrorGeometry(el).points,
                    isSplit = el.kind === 'splitter',
                    mainCol = selected
                        ? selRing
                        : isSplit
                            ? [0.86, 0.52, 1.00, 0.90 * dim]
                            : [0.88, 0.96, 1.00, 0.96 * dim],
                    backCol = [0.24, 0.78, 1.00, 0.36 * dim];

                for (let i = 0; i < pts.length - 1; i++) {
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: backCol, width: selected ? 5.8 : 4.6});
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: mainCol, width: selected ? 3.2 : 2.4})
                }
            } else if (el.kind === 'receiver') {
                me.pushReceiverGeometry({el, recData: traced?.receivers?.[el.id] || null, selected, selRing, verts})
            } else if (el.kind === 'well') {
                let R = el.size || 115;

                for (let ring = 5; ring >= 1; ring--) {
                    let frac   = ring / 5,
                        alpha  = (0.04 + (1 - frac) * 0.14) * dim,
                        fill   = [0.16 + (1 - frac) * 0.32, 0.56 + (1 - frac) * 0.26, 0.96, alpha],
                        stroke = selected && ring === 5
                            ? selRing
                            : [0.98 * (1 - frac) + 0.22 * frac, 0.78 * (1 - frac) + 0.84 * frac, 0.34 * (1 - frac) + 1.0 * frac, (0.28 + (1 - frac) * 0.45) * dim];

                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: fill, ring: false, segments: 36});
                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: stroke, ring: true, ringWidth: ring === 5 && selected ? 3.0 : 1.6, segments: 40})
                }
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: 5.5, rgba: [1.0, 0.86, 0.38, 0.98], ring: false, segments: 16})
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

            if (selected && el.kind !== 'well' && el.kind !== 'receiver') {
                let h = OpticsPhysics.getRotateHandle(el);

                me.pushRibbon({a: {x: el.x, y: el.y}, b: h, out: verts, rgba: [selRing[0], selRing[1], selRing[2], 0.45], width: 1.4});
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: 8.0, rgba: [0.06, 0.10, 0.18, 0.95], ring: false, segments: 18});
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: 8.0, rgba: selRing, ring: true, ringWidth: 2.4, segments: 18})
            }
        }

        if (!surface.shapeVertsBuf || surface.shapeVertsBuf.length < verts.length) {
            surface.shapeVertsBuf = new Float32Array(Math.max(verts.length, 2048))
        }

        surface.shapeVertsBuf.set(verts);
        return surface.shapeVertsBuf.subarray(0, verts.length)
    }

    /**
     * @summary Releases one registered window surface (or all surfaces belonging to a departed window).
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data={}) {
        let me = this;

        for (let [id, surface] of me.surfaces.entries()) {
            let matchesCanvas = data.canvasId && id === data.canvasId,
                matchesWindow = !data.canvasId && data.windowId && surface.windowId === data.windowId,
                clearAll      = !data.canvasId && !data.windowId;

            if (matchesCanvas || matchesWindow || clearAll) {
                surface.waitGen++;
                me.resolveWaiters(surface, false);
                surface.gl       = null;
                surface.programs = null;
                surface.canvas   = null;
                me.surfaces.delete(id)
            }
        }

        if (me.surfaces.size === 0 && me.rafId) {
            hasRaf && typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(me.rafId) : clearTimeout(me.rafId);
            me.rafId = 0
        }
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
            let shader = gl.createShader(type);

            gl.shaderSource(shader, src);
            gl.compileShader(shader);

            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                throw new Error(`DeskRenderer shader compile failed: ${gl.getShaderInfoLog(shader)}`)
            }

            return shader
        };

        let vs   = compile(gl.VERTEX_SHADER, vsSrc),
            fs   = compile(gl.FRAGMENT_SHADER, fsSrc),
            prog = gl.createProgram();

        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error(`DeskRenderer program link failed: ${gl.getProgramInfoLog(prog)}`)
        }

        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return prog
    }

    /**
     * @summary Computes an enclosing world bounding box across all connected windows with generous ray travel padding.
     * @returns {{minX: Number, minY: Number, maxX: Number, maxY: Number}}
     * @protected
     */
    computeWorldBounds() {
        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity,
            pad  = 1400;

        for (let surface of this.surfaces.values()) {
            let r = surface.viewRect;

            if (!r) {
                continue
            }
            minX = Math.min(minX, r.x);
            minY = Math.min(minY, r.y);
            maxX = Math.max(maxX, r.x + r.width);
            maxY = Math.max(maxY, r.y + r.height)
        }

        for (let el of this.worldElements) {
            minX = Math.min(minX, el.x);
            minY = Math.min(minY, el.y);
            maxX = Math.max(maxX, el.x);
            maxY = Math.max(maxY, el.y)
        }

        if (!Number.isFinite(minX)) {
            return {minX: -400, minY: -400, maxX: 2800, maxY: 1800}
        }

        return {
            minX: minX - pad,
            minY: minY - pad,
            maxX: maxX + pad,
            maxY: maxY + pad
        }
    }

    /**
     * @summary Returns per-surface capture telemetry and live render counters for diagnostics and E2E assertions.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @returns {Object}
     */
    getDeskStats(data={}) {
        let me = this;

        if (data.canvasId) {
            let s = me.surfaces.get(data.canvasId);

            return s ? {
                capture      : s.capture,
                drawn        : s.drawn,
                frames       : s.frames,
                surfaceCount : me.surfaces.size,
                totalSegments: me.lastTrace?.segmentCount || 0,
                viewRect     : s.viewRect
            } : null
        }

        let summary = {};

        for (let [id, s] of me.surfaces.entries()) {
            summary[id] = {
                capture : s.capture,
                drawn   : s.drawn,
                frames  : s.frames,
                viewRect: s.viewRect,
                windowId: s.windowId
            }
        }

        return {
            surfaceCount : me.surfaces.size,
            surfaces     : summary,
            totalSegments: me.lastTrace?.segmentCount || 0
        }
    }

    /**
     * @summary Allocates WebGL2 shader programs and reusable GPU buffers on one window surface.
     * @param {WebGL2RenderingContext} gl
     * @returns {Object}
     * @protected
     */
    initGlPrograms(gl) {
        let me     = this,
            bgProg = me.compileProgram({fsSrc: BG_SHADERS.fragment, gl, vsSrc: BG_SHADERS.vertex}),
            bgVao  = gl.createVertexArray(),
            bgBuf  = gl.createBuffer();

        gl.bindVertexArray(bgVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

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

        return {
            bg: {
                prog      : bgProg,
                uLightMode: gl.getUniformLocation(bgProg, 'uLightMode'),
                uLit      : gl.getUniformLocation(bgProg, 'uLit'),
                uViewRect : gl.getUniformLocation(bgProg, 'uViewRect'),
                vao       : bgVao
            },
            beam: {
                instanceBuf: beamInstanceBuf,
                prog       : beamProg,
                uHalfWidth : gl.getUniformLocation(beamProg, 'uHalfWidth'),
                uLightMode : gl.getUniformLocation(beamProg, 'uLightMode'),
                uViewRect  : gl.getUniformLocation(beamProg, 'uViewRect'),
                vao        : beamVao
            },
            shape: {
                buf      : shapeBuf,
                prog     : shapeProg,
                uViewRect: gl.getUniformLocation(shapeProg, 'uViewRect'),
                vao      : shapeVao
            }
        }
    }

    /**
     * @summary Registers a window's `OffscreenCanvas` surface and polls until `Neo.worker.Canvas` delivers it.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    initGraph({canvasId, windowId}) {
        let me      = this,
            surface = me.surfaces.get(canvasId);

        if (!surface) {
            surface = {
                canvas       : null,
                canvasId,
                capture      : null,
                dpr          : 1,
                drawn        : false,
                frames       : 0,
                gl           : null,
                paused       : false,
                programs     : null,
                receiverId   : null,
                selectedId   : null,
                shapeVertsBuf: null,
                theme        : 'dark',
                viewRect     : {x: 0, y: 0, width: 380, height: 340},
                waitGen      : 0,
                waiters      : [],
                windowId     : windowId ?? null
            };
            me.surfaces.set(canvasId, surface)
        } else {
            surface.windowId = windowId ?? null;
            surface.canvas   = null;
            surface.gl       = null;
            surface.programs = null;
            surface.drawn    = false
        }

        surface.waitGen++;
        me.waitForSurface({gen: surface.waitGen, surface})
    }

    /**
     * @summary Pauses rendering for a single hidden surface.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    pause(data={}) {
        let surface = data.canvasId && this.surfaces.get(data.canvasId);

        if (surface) {
            surface.paused = true
        }
    }

    /**
     * @summary Appends a regular filled circle or ring to the flat-shaded vertex buffer.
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
     * @summary Appends the spectral Receiver detector chassis, wavelength strip, and live beam hit glow blooms.
     * @param {Object} data
     * @param {Object} data.el
     * @param {Object|null} data.recData
     * @param {Boolean} data.selected
     * @param {Number[]} data.selRing
     * @param {Number[]} data.verts
     * @protected
     */
    pushReceiverGeometry({el, recData, selected, selRing, verts}) {
        let me    = this,
            pts   = OpticsPhysics.getMirrorGeometry(el).points,
            p0    = pts[0],
            p1    = pts[pts.length - 1],
            dx    = p1.x - p0.x,
            dy    = p1.y - p0.y,
            len   = Math.hypot(dx, dy) || 1,
            nx    = dy / len,
            ny    = -dx / len,
            lit   = recData && recData.totalPower > 0.01,
            back0 = {x: p0.x + nx * 12, y: p0.y + ny * 12},
            back1 = {x: p1.x + nx * 12, y: p1.y + ny * 12},
            bodyC = [0.10, 0.14, 0.24, 0.96],
            faceC = selected ? selRing : lit ? [0.46, 0.96, 1.00, 0.98] : [0.36, 0.52, 0.72, 0.78];

        // Dark spectrometer housing behind the collector face
        me.pushRibbon({a: back0, b: back1, out: verts, rgba: bodyC, width: 18});
        me.pushRibbon({a: p0, b: p1, out: verts, rgba: faceC, width: selected ? 4.4 : 3.2});

        // 11-band wavelength strip along the housing (670 nm red at top -> 410 nm violet at bottom to match downward Cauchy dispersion)
        let bands = recData?.bands || null,
            count = OpticsPhysics.SPECTRAL_BANDS.length;

        for (let i = 0; i < count; i++) {
            let bandIdx = count - 1 - i,
                t0      = (i + 0.12) / count,
                t1      = (i + 0.88) / count,
                a       = {x: back0.x + dx * t0 + nx * 3, y: back0.y + dy * t0 + ny * 3},
                b       = {x: back0.x + dx * t1 + nx * 3, y: back0.y + dy * t1 + ny * 3},
                pow     = bands ? bands[bandIdx] : 0,
                rgb     = OpticsPhysics.SPECTRAL_BANDS[bandIdx].rgb,
                cell    = pow > 0.01
                    ? [rgb[0], rgb[1], rgb[2], Math.min(1, 0.58 + pow * 0.92)]
                    : [rgb[0] * 0.25, rgb[1] * 0.25, rgb[2] * 0.25, 0.22];

            me.pushRibbon({a, b, out: verts, rgba: cell, width: 7.5})
        }

        // Luminous hit blooms directly on the exact impact coordinates along the aperture
        if (recData?.hits?.length) {
            for (let hit of recData.hits) {
                let rgb = OpticsPhysics.SPECTRAL_BANDS[hit.bandIndex]?.rgb || [1, 1, 1],
                    a   = Math.min(0.85, 0.35 + hit.intensity * 0.85);

                me.pushCircle({cx: hit.x, cy: hit.y, out: verts, radius: 11, rgba: [rgb[0], rgb[1], rgb[2], a * 0.42], ring: false, segments: 14});
                me.pushCircle({cx: hit.x, cy: hit.y, out: verts, radius: 5, rgba: [rgb[0], rgb[1], rgb[2], a], ring: false, segments: 12})
            }
        }
    }

    /**
     * @summary Appends a stroke ribbon (two triangles) to the vertex array `[x, y, r, g, b, a]`.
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
     * @summary Traces the unified desktop optical scene once and paints every ready window's exact screen slice.
     * @protected
     */
    renderAll() {
        let me     = this,
            bounds = me.computeWorldBounds(),
            traced = OpticsPhysics.traceBench(me.worldElements, {bounds});

        me.lastTrace = traced;

        for (let [id, surface] of [...me.surfaces.entries()]) {
            if (surface.canvas && !Neo.currentWorker?.canvasWindowMap?.[id]?.[surface.windowId]) {
                me.clearGraph({canvasId: id});
                continue
            }

            if (surface.paused || !surface.gl || !surface.programs || !surface.canvas) {
                continue
            }

            if (surface.canvas.width === 0 || surface.canvas.height === 0) {
                continue
            }

            surface.capture = OpticsPhysics.measureWindowCapture({receiverId: surface.receiverId, traced, viewRect: surface.viewRect});
            me.renderSurface(surface, traced)
        }
    }

    /**
     * @summary Paints one window's exact desktop slice (`surface.viewRect`) using its own WebGL2 context.
     * @param {Object} surface
     * @param {Object} traced
     * @protected
     */
    renderSurface(surface, traced) {
        let me                              = this,
            {gl, programs: progs, viewRect} = surface,
            w                               = surface.canvas.width,
            h                               = surface.canvas.height,
            lightMode                       = surface.theme === 'light' ? 1.0 : 0.0,
            lit                             = surface.capture?.receiver
                ? (surface.capture.receiver.totalPower > 0.01 ? 1.0 : 0.0)
                : (surface.capture?.beamsInWindow > 0 ? 0.75 : 0.0);

        gl.viewport(0, 0, w, h);

        // Pass 1: Desktop-anchored optical breadboard grid
        gl.disable(gl.BLEND);
        gl.useProgram(progs.bg.prog);
        gl.bindVertexArray(progs.bg.vao);
        gl.uniform4f(progs.bg.uViewRect, viewRect.x, viewRect.y, viewRect.width, viewRect.height);
        gl.uniform1f(progs.bg.uLightMode, lightMode);
        gl.uniform1f(progs.bg.uLit, lit);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2: Optical elements + Receiver spectral detector bars
        let shapeVerts = me.buildShapeVertices({elements: me.worldElements, selectedId: surface.selectedId, surface, traced});

        if (shapeVerts.length > 0) {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.useProgram(progs.shape.prog);
            gl.bindVertexArray(progs.shape.vao);
            gl.uniform4f(progs.shape.uViewRect, viewRect.x, viewRect.y, viewRect.width, viewRect.height);
            gl.bindBuffer(gl.ARRAY_BUFFER, progs.shape.buf);
            gl.bufferData(gl.ARRAY_BUFFER, shapeVerts, gl.DYNAMIC_DRAW);
            gl.drawArrays(gl.TRIANGLES, 0, shapeVerts.length / 6)
        }

        // Pass 3: Instanced additive glowing spectral beams in world coordinates (GPU clips to window!)
        let {segmentCount, segments} = traced;

        if (segmentCount > 0) {
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            gl.useProgram(progs.beam.prog);
            gl.bindVertexArray(progs.beam.vao);
            gl.uniform4f(progs.beam.uViewRect, viewRect.x, viewRect.y, viewRect.width, viewRect.height);
            gl.uniform1f(progs.beam.uHalfWidth, 11.0);
            gl.uniform1f(progs.beam.uLightMode, lightMode);
            gl.bindBuffer(gl.ARRAY_BUFFER, progs.beam.instanceBuf);
            gl.bufferData(gl.ARRAY_BUFFER, segments, gl.DYNAMIC_DRAW);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segmentCount)
        }

        gl.bindVertexArray(null);
        surface.frames++;

        if (!surface.drawn) {
            surface.drawn = true;
            me.resolveWaiters(surface, true)
        }
    }

    /**
     * @summary Resolves all pending `whenDrawn` waiters for a surface.
     * @param {Object} surface
     * @param {Boolean} value
     * @protected
     */
    resolveWaiters(surface, value) {
        let waiters = surface.waiters;

        surface.waiters = [];

        for (let resolve of waiters) {
            resolve(value)
        }
    }

    /**
     * @summary Resumes rendering for a previously hidden surface and repaints immediately.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    resume(data={}) {
        let surface = data.canvasId && this.surfaces.get(data.canvasId);

        if (surface) {
            surface.paused = false;
            this.scheduleRender()
        }
    }

    /**
     * @summary Coalesces rapid `positionchange` or drag updates into one worker animation frame.
     * @protected
     */
    scheduleRender() {
        let me = this;

        if (me.rafId) {
            return
        }

        let flush = () => {
            me.rafId = 0;
            me.renderAll()
        };

        me.rafId = hasRaf ? requestAnimationFrame(flush) : setTimeout(flush, 16)
    }

    /**
     * @summary Updates desktop-space elements and window `viewRect`s from `DeskCoordinator`, traces once, and paints all windows.
     * @param {Object} data
     * @param {Object[]} [data.elements=[]] World-space optical elements
     * @param {Object[]} [data.surfaces=[]] Array of `{canvasId, dpr, receiverId, selectedId, viewRect}`
     * @returns {Object} Per-canvasId capture telemetry map
     */
    setDeskState({elements=[], surfaces=[]}) {
        let me = this;

        me.worldElements = Array.isArray(elements) ? elements : [];

        for (let info of surfaces) {
            let surface = me.surfaces.get(info.canvasId);

            if (!surface) {
                continue
            }

            if (info.viewRect && info.viewRect.width > 0 && info.viewRect.height > 0) {
                surface.viewRect = {...info.viewRect}
            }

            if (info.dpr && info.dpr > 0 && info.dpr !== surface.dpr && surface.canvas && surface.viewRect) {
                surface.dpr           = Math.min(2, info.dpr);
                surface.canvas.width  = Math.max(1, Math.round(surface.viewRect.width  * surface.dpr));
                surface.canvas.height = Math.max(1, Math.round(surface.viewRect.height * surface.dpr))
            }

            surface.receiverId = info.receiverId ?? null;
            surface.selectedId = info.selectedId ?? null
        }

        me.renderAll();

        let captures = {};

        for (let [id, surface] of me.surfaces.entries()) {
            captures[id] = surface.capture
        }

        return captures
    }

    /**
     * @summary Updates light/dark theme for a surface (or all surfaces when `canvasId` is omitted).
     * @param {Object|String} data
     */
    setTheme(data) {
        let me       = this,
            theme    = Neo.isObject(data) ? data.theme : data,
            canvasId = Neo.isObject(data) ? data.canvasId : null;

        if (canvasId) {
            let surface = me.surfaces.get(canvasId);

            if (surface) {
                surface.theme = theme === 'light' ? 'light' : 'dark'
            }
        } else {
            for (let surface of me.surfaces.values()) {
                surface.theme = theme === 'light' ? 'light' : 'dark'
            }
        }

        me.scheduleRender()
    }

    /**
     * @summary No-op pointer hook required by `Neo.app.SharedCanvas`.
     */
    updateMouseState() {}

    /**
     * @summary Resizes one surface's WebGL2 drawing buffer at its window DPR and repaints immediately.
     * @param {Object} size
     * @param {String} size.canvasId
     * @param {Number} [size.devicePixelRatio=1]
     * @param {Number} size.height
     * @param {Number} size.width
     */
    updateSize(size) {
        let me      = this,
            surface = size?.canvasId && me.surfaces.get(size.canvasId);

        if (!surface || !size.width || !size.height) {
            return
        }

        let dpr = Math.min(2, size.devicePixelRatio || surface.dpr || 1);

        surface.dpr             = dpr;
        surface.viewRect.width  = size.width;
        surface.viewRect.height = size.height;

        if (surface.canvas) {
            surface.canvas.width  = Math.max(1, Math.round(size.width  * dpr));
            surface.canvas.height = Math.max(1, Math.round(size.height * dpr));
            me.scheduleRender()
        }
    }

    /**
     * @summary Polls `Neo.worker.Canvas.canvasWindowMap` until a surface's `OffscreenCanvas` transfer completes.
     * @param {Object} data
     * @param {Number} [data.attempts=0]
     * @param {Number} data.gen
     * @param {Object} data.surface
     * @protected
     */
    waitForSurface({attempts=0, gen, surface}) {
        let me = this;

        if (me.isDestroyed || surface.waitGen !== gen || me.surfaces.get(surface.canvasId) !== surface || attempts >= 500) {
            return
        }

        let canvas = Neo.currentWorker?.canvasWindowMap?.[surface.canvasId]?.[surface.windowId];

        if (canvas) {
            let gl = canvas.getContext('webgl2', {
                alpha                : false,
                antialias            : true,
                depth                : false,
                powerPreference      : 'high-performance',
                preserveDrawingBuffer: true
            });

            if (!gl) {
                console.error(`DeskRenderer: WebGL2 context unavailable for ${surface.canvasId}`);
                return
            }

            surface.canvas   = canvas;
            surface.gl       = gl;
            surface.programs = me.initGlPrograms(gl);

            if (surface.viewRect.width > 0 && surface.viewRect.height > 0) {
                canvas.width  = Math.max(1, Math.round(surface.viewRect.width  * surface.dpr));
                canvas.height = Math.max(1, Math.round(surface.viewRect.height * surface.dpr))
            }

            me.renderAll()
        } else {
            me.timeout(40).then(() => me.waitForSurface({attempts: attempts + 1, gen, surface}))
        }
    }

    /**
     * @summary Resolves once the requested `canvasId` has painted at least one WebGL2 frame.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}) {
        let surface = this.surfaces.get(canvasId);

        if (!surface) {
            return Promise.resolve(false)
        }

        if (surface.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => surface.waiters.push(resolve))
    }
}

export default Neo.setupClass(DeskRenderer);
