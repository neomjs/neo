import Base          from '../../../../src/canvas/Base.mjs';
import OpticsPhysics from '../OpticsPhysics.mjs';

/**
 * @summary Shared WebGL2 `Neo.canvas.Base` surface for Neon Optics renderers inside `Neo.worker.Canvas`.
 *
 * Centralizes WebGL2 context acquisition attributes, shader program/VAO/VBO setup and teardown,
 * `webglcontextlost` / `webglcontextrestored` lifecycle recovery via `AbortController`, reactive
 * theme repainting, first-frame `whenDrawn` waiters, and flat-shaded optical geometry builders.
 *
 * @class Neo.examples.worker.neonOptics.canvas.OpticsSurface
 * @extends Neo.canvas.Base
 */
class OpticsSurface extends Base {
    /**
     * Default geometry styling constants for optical elements (overridable per subclass).
     * @member {Object} shapeStyle
     * @protected
     * @static
     */
    static shapeStyle = {
        glassFillAlpha         : 0.14,
        glassRimAlpha          : 0.88,
        glassRimWidth          : 2.2,
        handleRadius           : 8.5,
        handleRingWidth        : 2.5,
        handleSegments         : 20,
        mirrorBackAlpha        : 0.34,
        mirrorBackSelectedWidth: 5.6,
        mirrorBackWidth        : 4.4,
        mirrorMainWidth        : 2.3,
        wellCoreRadius         : 6,
        wellDefaultSize        : 135,
        wellFillSegments       : 40,
        wellStrokeSegments     : 44
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.OpticsSurface'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.OpticsSurface',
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
         * @member {String} theme='dark'
         * @reactive
         */
        theme: 'dark'
    }

    /**
     * Active `AbortController` owning `webglcontextlost` and `webglcontextrestored` listeners.
     * @member {AbortController|null} contextAbortController=null
     * @protected
     */
    contextAbortController = null
    /**
     * Active device pixel ratio clamped to `2` for crisp drawing without excessive fill cost.
     * @member {Number} dpr=1
     * @protected
     */
    dpr = 1
    /**
     * True once at least one WebGL2 frame has been painted on the current surface binding.
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * Total WebGL2 frames painted on this surface.
     * @member {Number} frames=0
     * @protected
     */
    frames = 0
    /**
     * Linked WebGL2 shader programs, VAOs, buffers, and uniform locations, or `null` while unmounted or lost.
     * @member {Object|null} glPrograms=null
     * @protected
     */
    glPrograms = null
    /**
     * True between `webglcontextlost` and `webglcontextrestored`.
     * @member {Boolean} isContextLost=false
     * @protected
     */
    isContextLost = false
    /**
     * Forwarder for `webglcontextlost` so subclass overrides remain reachable.
     * @member {Function} onContextLostListener
     * @protected
     */
    onContextLostListener = event => this.onContextLost(event)
    /**
     * Forwarder for `webglcontextrestored` so subclass overrides remain reachable.
     * @member {Function} onContextRestoredListener
     * @protected
     */
    onContextRestoredListener = event => this.onContextRestored(event)
    /**
     * Reusable typed vertex buffer for optical element geometry to avoid per-frame allocations.
     * @member {Float32Array|null} shapeVertsBuf=null
     * @protected
     */
    shapeVertsBuf = null
    /**
     * Pending `whenDrawn` promise resolvers.
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary True only while the WebGL2 context is live, unpaused, not lost, and its GPU programs are linked.
     * @returns {Boolean}
     */
    get canRender() {
        let me = this;

        return super.canRender && !me.isContextLost && Boolean(me.glPrograms)
    }

    /**
     * @summary Attaches `webglcontextlost` and `webglcontextrestored` listeners to `canvas` via one `AbortController`.
     * @param {OffscreenCanvas|EventTarget|null} canvas
     * @protected
     */
    addContextListeners(canvas) {
        let me = this;

        me.removeContextListeners();

        if (!canvas?.addEventListener) {
            return
        }

        let controller = new AbortController();

        me.contextAbortController = controller;
        canvas.addEventListener('webglcontextlost',     me.onContextLostListener,     {signal: controller.signal});
        canvas.addEventListener('webglcontextrestored', me.onContextRestoredListener, {signal: controller.signal})
    }

    /**
     * @summary Requests a repaint when the reactive `theme` config changes, even before an explicit resize arrives.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (oldValue !== undefined && !me.canvasSize) {
            me.requestDraw()
        }
    }

    /**
     * @summary Allocates the 3-pass WebGL2 shader pipeline (background quad, instanced beams, dynamic optical shapes)
     * from the subclass's `getShaderSpec()`.
     * @param {WebGL2RenderingContext} gl
     * @returns {Object|null}
     * @protected
     */
    buildGlPrograms(gl) {
        let me   = this,
            spec = me.getShaderSpec();

        if (!spec) {
            return null
        }

        let bg    = null,
            beam  = null,
            shape = null;

        try {
            let bgProg = me.compileProgram({fsSrc: spec.bg.fsSrc, gl, vsSrc: spec.bg.vsSrc}),
                bgVao  = gl.createVertexArray(),
                bgBuf  = gl.createBuffer();

            bg = {buf: bgBuf, prog: bgProg, vao: bgVao};

            gl.bindVertexArray(bgVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

            let beamProg        = me.compileProgram({fsSrc: spec.beam.fsSrc, gl, vsSrc: spec.beam.vsSrc}),
                beamVao         = gl.createVertexArray(),
                beamCornerBuf   = gl.createBuffer(),
                beamInstanceBuf = gl.createBuffer();

            beam = {cornerBuf: beamCornerBuf, instanceBuf: beamInstanceBuf, prog: beamProg, vao: beamVao};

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

            let shapeProg = me.compileProgram({fsSrc: spec.shape.fsSrc, gl, vsSrc: spec.shape.vsSrc}),
                shapeVao  = gl.createVertexArray(),
                shapeBuf  = gl.createBuffer();

            shape = {buf: shapeBuf, prog: shapeProg, vao: shapeVao};

            gl.bindVertexArray(shapeVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuf);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
            gl.bindVertexArray(null);

            for (let name of spec.bg.uniforms) {
                bg[name] = gl.getUniformLocation(bgProg, name)
            }

            for (let name of spec.beam.uniforms) {
                beam[name] = gl.getUniformLocation(beamProg, name)
            }

            for (let name of spec.shape.uniforms) {
                shape[name] = gl.getUniformLocation(shapeProg, name)
            }

            return {beam, bg, shape}
        } catch (error) {
            me.releaseGlPrograms(gl, {beam, bg, shape});
            throw error
        }
    }

    /**
     * @summary Builds the flat-shaded vertex buffer for optical elements, geodesic manifolds, receivers, and handles.
     * @param {Object[]}    elements
     * @param {Object|null} [traced=null]
     * @returns {Float32Array}
     * @protected
     */
    buildShapeVertices(elements, traced=null) {
        let me      = this,
            style   = me.constructor.shapeStyle,
            verts   = [],
            selRing = [0.32, 0.90, 1.00, 0.98];

        for (let el of elements) {
            let selected = el.id === me.selectedId,
                dim      = el.active === false ? 0.35 : 1.0;

            if (el.kind === 'prism' || el.kind === 'lens') {
                let poly    = el.kind === 'prism' ? OpticsPhysics.getPrismVertices(el) : OpticsPhysics.getLensPolygon(el),
                    fillCol = [0.24, 0.74, 0.98, style.glassFillAlpha * dim],
                    rimCol  = selected ? selRing : [0.46, 0.88, 1.00, style.glassRimAlpha * dim],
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
                    me.pushRibbon({a: p0, b: p1, out: verts, rgba: rimCol, width: selected ? 3.4 : style.glassRimWidth})
                }
            } else if (el.kind === 'mirror' || el.kind === 'splitter') {
                let pts     = OpticsPhysics.getMirrorGeometry(el).points,
                    isSplit = el.kind === 'splitter',
                    mainCol = selected
                        ? selRing
                        : isSplit
                            ? [0.86, 0.52, 1.00, 0.90 * dim]
                            : [0.88, 0.96, 1.00, 0.96 * dim],
                    backCol = [0.24, 0.78, 1.00, style.mirrorBackAlpha * dim];

                for (let i = 0; i < pts.length - 1; i++) {
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: backCol, width: selected ? style.mirrorBackSelectedWidth : style.mirrorBackWidth});
                    me.pushRibbon({a: pts[i], b: pts[i + 1], out: verts, rgba: mainCol, width: selected ? 3.2 : style.mirrorMainWidth})
                }
            } else if (el.kind === 'receiver') {
                me.pushReceiverGeometry?.({el, recData: traced?.receivers?.[el.id] || null, selected, selRing, verts})
            } else if (el.kind === 'well') {
                let R = el.size || style.wellDefaultSize;

                for (let ring = 5; ring >= 1; ring--) {
                    let frac   = ring / 5,
                        alpha  = (0.04 + (1 - frac) * 0.14) * dim,
                        fill   = [0.16 + (1 - frac) * 0.32, 0.56 + (1 - frac) * 0.26, 0.96, alpha],
                        stroke = selected && ring === 5
                            ? selRing
                            : [0.98 * (1 - frac) + 0.22 * frac, 0.78 * (1 - frac) + 0.84 * frac, 0.34 * (1 - frac) + 1.0 * frac, (0.28 + (1 - frac) * 0.45) * dim];

                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: fill, ring: false, segments: style.wellFillSegments});
                    me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: R * frac, rgba: stroke, ring: true, ringWidth: ring === 5 && selected ? 3.0 : 1.6, segments: style.wellStrokeSegments})
                }
                me.pushCircle({cx: el.x, cy: el.y, out: verts, radius: style.wellCoreRadius, rgba: [1.0, 0.86, 0.38, 0.98], ring: false, segments: 16})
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
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: style.handleRadius, rgba: [0.06, 0.10, 0.18, 0.95], ring: false, segments: style.handleSegments});
                me.pushCircle({cx: h.x, cy: h.y, out: verts, radius: style.handleRadius, rgba: selRing, ring: true, ringWidth: style.handleRingWidth, segments: style.handleSegments})
            }
        }

        if (!me.shapeVertsBuf || me.shapeVertsBuf.length < verts.length) {
            me.shapeVertsBuf = new Float32Array(Math.max(verts.length, 2048))
        }

        me.shapeVertsBuf.set(verts);
        return me.shapeVertsBuf.subarray(0, verts.length)
    }

    /**
     * @summary Detaches context-loss listeners, releases GPU programs, resolves pending waiters, and clears the graph.
     * @param {Object} [data]
     */
    clearGraph(data) {
        let me                  = this,
            {canvasId, context} = me;

        super.clearGraph(data);

        if (canvasId && !me.canvasId) {
            me.removeContextListeners();
            me.releaseGlPrograms(context);
            me.set({
                drawn        : false,
                isContextLost: false,
                shapeVertsBuf: null
            });
            me.resolveWaiters(false)
        }
    }

    /**
     * @summary Compiles and links a WebGL2 vertex and fragment shader pair, deleting intermediate handles on error.
     * @param {Object} data
     * @param {String} data.fsSrc
     * @param {WebGL2RenderingContext} data.gl
     * @param {String} data.vsSrc
     * @returns {WebGLProgram}
     * @protected
     */
    compileProgram({fsSrc, gl, vsSrc}) {
        let me      = this,
            compile = (type, src) => {
                let shader = gl.createShader(type);

                gl.shaderSource(shader, src);
                gl.compileShader(shader);

                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    let info = gl.getShaderInfoLog(shader);

                    gl.deleteShader(shader);
                    throw new Error(`${me.className} shader compile failed: ${info}`)
                }

                return shader
            },
            vs      = compile(gl.VERTEX_SHADER, vsSrc),
            fs, prog;

        try {
            fs = compile(gl.FRAGMENT_SHADER, fsSrc)
        } catch (error) {
            gl.deleteShader(vs);
            throw error
        }

        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            let info = gl.getProgramInfoLog(prog);

            gl.deleteProgram(prog);
            throw new Error(`${me.className} program link failed: ${info}`)
        }

        return prog
    }

    /**
     * @summary Builds GPU resources for `gl`, clearing handles cleanly if the context is lost or linking fails.
     * @param {WebGL2RenderingContext|null} gl
     * @returns {Object|null}
     * @protected
     */
    createGlResources(gl) {
        let me = this;

        me.releaseGlPrograms();

        if (!gl || gl.isContextLost?.()) {
            return null
        }

        try {
            me.glPrograms = me.buildGlPrograms(gl)
        } catch (error) {
            console.error(`${me.className}: failed to build WebGL2 programs`, error);
            me.glPrograms = null
        }

        return me.glPrograms
    }

    /**
     * @summary Releases context listeners, GPU handles, and pending waiters before destruction.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.removeContextListeners();
        me.releaseGlPrograms();
        me.resolveWaiters(false);
        super.destroy(...args)
    }

    /**
     * @summary Subclass hook returning `{bg, beam, shape}` GLSL sources and uniform name lists.
     * @returns {Object|null}
     * @protected
     */
    getShaderSpec() {
        return null
    }

    /**
     * @summary Handles `webglcontextlost`: prevents default so recovery is possible, marks lost, and drops GPU handles.
     * @param {Event} event
     * @protected
     */
    onContextLost(event) {
        event?.preventDefault?.();
        this.isContextLost = true;
        this.glPrograms    = null
    }

    /**
     * @summary Handles `webglcontextrestored`: rebuilds WebGL2 programs on the restored context and requests a repaint.
     * @protected
     */
    onContextRestored() {
        let me = this;

        me.isContextLost = false;

        if (me.context) {
            me.createGlResources(me.context)
        }

        me.requestDraw()
    }

    /**
     * @summary Binds context-loss listeners and compiles WebGL2 programs once `Neo.canvas.Base` acquires the context.
     * @protected
     */
    onGraphMounted() {
        let me     = this,
            gl     = me.context,
            canvas = me.canvas || gl?.canvas || null;

        if (!gl) {
            return
        }

        me.isContextLost = false;
        me.addContextListeners(canvas);
        me.createGlResources(gl)
    }

    /**
     * @summary Appends a regular filled circle fan or ring stroke to the flat-shaded vertex array.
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
     * @summary Appends a ribbon stroke (two triangles) to the flat-shaded vertex array `[x, y, r, g, b, a]`.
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
     * @summary Deletes live WebGL2 programs, VAOs, and buffers when the context is still valid and clears `glPrograms`.
     * @param {WebGL2RenderingContext|null} [gl]
     * @param {Object|null}                 [progs]
     * @protected
     */
    releaseGlPrograms(gl, progs) {
        let me = this;

        if (gl === undefined) {
            gl = me.context
        }

        if (progs === undefined) {
            progs = me.glPrograms
        }

        if (progs === me.glPrograms) {
            me.glPrograms = null
        }

        if (!progs || !gl || gl.isContextLost?.()) {
            return
        }

        for (let pass of Object.values(progs)) {
            if (!pass) {
                continue
            }

            pass.buf         && gl.deleteBuffer?.(pass.buf);
            pass.cornerBuf   && gl.deleteBuffer?.(pass.cornerBuf);
            pass.instanceBuf && gl.deleteBuffer?.(pass.instanceBuf);
            pass.vao         && gl.deleteVertexArray?.(pass.vao);
            pass.prog        && gl.deleteProgram?.(pass.prog)
        }
    }

    /**
     * @summary Aborts the active context-loss listener registration.
     * @protected
     */
    removeContextListeners() {
        let me = this;

        if (me.contextAbortController) {
            me.contextAbortController.abort();
            me.contextAbortController = null
        }
    }

    /**
     * @summary Hook overridden by subclasses to request the next coalesced draw frame.
     * @protected
     */
    requestDraw() {}

    /**
     * @summary Resolves all pending `whenDrawn` promises once a frame paints or the surface clears.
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
     * @summary Repaints on theme or size updates routed through `Neo.canvas.Base`.
     * @protected
     */
    updateResources() {
        this.requestDraw()
    }

    /**
     * @summary Resolves once at least one WebGL2 frame has painted on this surface, or `false` on teardown.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        if (this.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => this.waiters.push(resolve))
    }
}

export default Neo.setupClass(OpticsSurface);
