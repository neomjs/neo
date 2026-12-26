import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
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
    float halo = exp(-(dist * dist) / 28.0) * 0.46;
    float wide = exp(-(dist * dist) / 115.0) * 0.16;

    float energy = (core * 1.28 + halo + wide) * vIntensity * mix(1.42, 1.48, uLightMode);
    vec3  glow   = vColor * energy + vec3(core * core * vIntensity * 0.38);
    outColor     = vec4(glow, clamp(energy, 0.0, 1.0));
}`,
        uniforms: ['uHalfWidth', 'uLightMode', 'uViewRect'],
        vsSrc   : `#version 300 es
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
}`
    },
    bg: {
        fsSrc: `#version 300 es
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
}`,
        uniforms: ['uLightMode', 'uLit', 'uViewRect'],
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
        uniforms: ['uViewRect'],
        vsSrc   : `#version 300 es
layout(location = 0) in vec2 aWorldPos;
layout(location = 1) in vec4 aColor;
uniform vec4 uViewRect;
out vec4 vColor;
void main() {
    vec2 rel = (aWorldPos - uViewRect.xy) / max(uViewRect.zw, vec2(1.0));
    vec2 ndc = vec2(rel.x * 2.0 - 1.0, 1.0 - rel.y * 2.0);
    gl_Position = vec4(ndc, 0.0, 1.0);
    vColor      = aColor;
}`
    }
};

/**
 * @summary Per-window WebGL2 `Neo.canvas.Base` surface owned by Neon Optics "Across the Desk" (`DeskRenderer`).
 *
 * Manages one transferred `OffscreenCanvas` inside `Neo.worker.Canvas`, its desktop slice (`viewRect`),
 * GLSL programs, context-loss recovery inherited from `OpticsSurface`, and departed-window cleanup via
 * `Neo.canvas.Base` static tracking.
 *
 * @class Neo.examples.worker.neonOptics.canvas.DeskSurface
 * @extends Neo.examples.worker.neonOptics.canvas.OpticsSurface
 */
class DeskSurface extends OpticsSurface {
    /**
     * Desk-specific optical element proportions and stroke weights.
     * @member {Object} shapeStyle
     * @protected
     * @static
     */
    static shapeStyle = {
        glassFillAlpha         : 0.15,
        glassRimAlpha          : 0.90,
        glassRimWidth          : 2.3,
        handleRadius           : 8.0,
        handleRingWidth        : 2.4,
        handleSegments         : 18,
        mirrorBackAlpha        : 0.36,
        mirrorBackSelectedWidth: 5.8,
        mirrorBackWidth        : 4.6,
        mirrorMainWidth        : 2.4,
        wellCoreRadius         : 5.5,
        wellDefaultSize        : 115,
        wellFillSegments       : 36,
        wellStrokeSegments     : 40
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.DeskSurface'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.DeskSurface',
        /**
         * Coordinating `DeskRenderer` singleton that schedules unified frames for this surface.
         * @member {Neo.examples.worker.neonOptics.canvas.DeskRenderer|null} desk=null
         */
        desk: null,
        /**
         * Receiver optical element id hosted by this window, if any.
         * @member {String|null} receiverId_=null
         * @reactive
         */
        receiverId_: null,
        /**
         * Highlighted optical element id hosted by this window.
         * @member {String|null} selectedId_=null
         * @reactive
         */
        selectedId_: null,
        /**
         * Desktop-space viewport slice `{x, y, width, height}` painted by this window.
         * @member {Object} viewRect_
         * @reactive
         */
        viewRect_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : {height: 340, width: 380, x: 0, y: 0}
        }
    }

    /**
     * Latest spectral capture telemetry computed for this window slice.
     * @member {Object|null} capture=null
     */
    capture = null

    /**
     * @summary Requests a desk repaint when this window's receiver id changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetReceiverId(value, oldValue) {
        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Requests a desk repaint when this window's selected element changes.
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
     * @summary Requests a desk repaint when this window's desktop slice changes.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetViewRect(value, oldValue) {
        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Releases this window surface and notifies its owning `DeskRenderer` on explicit or departed-window teardown.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me         = this,
            {canvasId} = me;

        super.clearGraph(data);

        if (canvasId && !me.canvasId) {
            me.capture = null;
            me.desk?.releaseSurface(canvasId, me)
        }
    }

    /**
     * @summary Paints this window's exact desktop slice (`viewRect`) using its own WebGL2 context.
     * @param {Object[]} worldElements
     * @param {Object}   traced
     */
    draw(worldElements, traced) {
        let me    = this,
            gl    = me.context,
            progs = me.glPrograms;

        if (!me.canRender || !me.canvas || me.canvas.width === 0 || me.canvas.height === 0) {
            return
        }

        let {viewRect} = me,
            w          = me.canvas.width,
            h          = me.canvas.height,
            lightMode  = me.theme === 'light' ? 1.0 : 0.0,
            lit        = me.capture?.receiver
                ? (me.capture.receiver.totalPower > 0.01 ? 1.0 : 0.0)
                : (me.capture?.beamsInWindow > 0 ? 0.75 : 0.0);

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
        let shapeVerts = me.buildShapeVertices(worldElements, traced);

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
        me.frames++;

        if (!me.drawn) {
            me.drawn = true;
            me.resolveWaiters(true)
        }
    }

    /**
     * @summary Returns the desk GLSL shader sources and uniform names for `OpticsSurface#buildGlPrograms`.
     * @returns {Object}
     * @protected
     */
    getShaderSpec() {
        return SHADER_SPEC
    }

    /**
     * @summary Synchronizes the backing buffer size and requests a desk frame once the WebGL2 context mounts.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        super.onGraphMounted();
        me.syncBufferSize();
        me.requestDraw()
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
     * @summary Asks the coordinating `DeskRenderer` for the next coalesced multi-window frame.
     * @protected
     */
    requestDraw() {
        this.desk?.requestDraw()
    }

    /**
     * @summary Unpauses this window surface and requests a desk repaint.
     */
    resume() {
        let me = this;

        if (me.isPaused) {
            me.isPaused = false;
            me.requestDraw()
        }
    }

    /**
     * @summary Sizes the OffscreenCanvas drawing buffer from `viewRect` and `dpr`.
     * @protected
     */
    syncBufferSize() {
        let me = this;

        if (me.canvas && me.viewRect?.width > 0 && me.viewRect?.height > 0) {
            me.canvas.width  = Math.max(1, Math.round(me.viewRect.width  * me.dpr));
            me.canvas.height = Math.max(1, Math.round(me.viewRect.height * me.dpr))
        }
    }

    /**
     * @summary Updates this surface's clamped device pixel ratio and resizes its buffer when changed.
     * @param {Number} dpr
     */
    updateDpr(dpr) {
        let me      = this,
            clamped = Math.min(2, dpr);

        if (dpr > 0 && clamped !== me.dpr) {
            me.dpr = clamped;
            me.syncBufferSize();
            me.requestDraw()
        }
    }

    /**
     * @summary Updates this surface's WebGL2 drawing buffer at window DPR without clobbering pre-transfer `viewRect`s.
     * @param {Object} size
     */
    updateSize(size) {
        let me = this;

        me.canvasSize = size;

        if (!size?.width || !size?.height) {
            return
        }

        // Preserve any explicit `viewRect` pushed via `setDeskState` before `Base#waitForCanvas` finishes.
        if (size.devicePixelRatio != null || size.canvasId || me.glPrograms) {
            me.dpr      = Math.min(2, size.devicePixelRatio || me.dpr || 1);
            me.viewRect = {...me.viewRect, height: size.height, width: size.width};
            me.syncBufferSize();
            me.requestDraw()
        } else {
            me.syncBufferSize()
        }
    }
}

export default Neo.setupClass(DeskSurface);
