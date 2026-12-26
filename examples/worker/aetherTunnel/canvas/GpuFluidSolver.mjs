import Base from '../../../../src/core/Base.mjs';

const VERTEX = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
    vUv = aPos * 0.5 + 0.5;
}`;

const COMMON = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMask;
uniform vec2 uTexel;
out vec4 outColor;
float solidAt(vec2 uv) { return texture(uMask, uv).r; }
`;

const SHADERS = {
    advect: COMMON + `
uniform sampler2D uSource;
uniform sampler2D uVelocity;
uniform float uAspect;
uniform float uDissipation;
uniform float uDt;
uniform float uWind;
uniform float uIsVelocity;
uniform float uPerturb;
void main() {
    vec2 vel = texture(uVelocity, vUv).xy;
    vec2 back = vUv - vel * uDt * vec2(0.42 / uAspect, 0.42);
    vec4 value = texture(uSource, back) * uDissipation;
    if (uIsVelocity > 0.5) {
        if (vUv.x < uTexel.x * 2.0) value = vec4(uWind, uPerturb, 0.0, 1.0);
        if (vUv.y < uTexel.y || vUv.y > 1.0 - uTexel.y) value.y = 0.0;
    }
    if (solidAt(vUv) > 0.5) value = vec4(0.0);
    outColor = value;
}`,
    clear: COMMON + `
uniform sampler2D uSource;
uniform float uValue;
void main() { outColor = vec4(texture(uSource, vUv).rgb * uValue, 1.0); }`,
    curl: COMMON + `
uniform sampler2D uVelocity;
void main() {
    float l = texture(uVelocity, vUv - vec2(uTexel.x, 0.0)).y;
    float r = texture(uVelocity, vUv + vec2(uTexel.x, 0.0)).y;
    float b = texture(uVelocity, vUv - vec2(0.0, uTexel.y)).x;
    float t = texture(uVelocity, vUv + vec2(0.0, uTexel.y)).x;
    outColor = vec4((r - l - t + b) * 0.5, 0.0, 0.0, 1.0);
}`,
    divergence: COMMON + `
uniform sampler2D uVelocity;
void main() {
    float l = texture(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
    float r = texture(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
    float b = texture(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
    float t = texture(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
    if (solidAt(vUv - vec2(uTexel.x, 0.0)) > 0.5) l = 0.0;
    if (solidAt(vUv + vec2(uTexel.x, 0.0)) > 0.5) r = 0.0;
    if (solidAt(vUv - vec2(0.0, uTexel.y)) > 0.5) b = 0.0;
    if (solidAt(vUv + vec2(0.0, uTexel.y)) > 0.5) t = 0.0;
    outColor = vec4((r - l + t - b) * 0.5, 0.0, 0.0, 1.0);
}`,
    display: COMMON + `
uniform sampler2D uCurl;
uniform sampler2D uDye;
uniform sampler2D uFallback;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec4 uCropRect;
uniform float uHideSolid;
uniform float uLight;
uniform float uMode;
uniform float uTime;
void main() {
    vec2 uv = uCropRect.xy + vUv * uCropRect.zw;
    vec3 darkBg = mix(vec3(0.012, 0.028, 0.058), vec3(0.035, 0.075, 0.130), clamp(uv.y, 0.0, 1.0));
    vec3 lightBg = mix(vec3(0.955, 0.940, 0.905), vec3(0.905, 0.930, 0.945), clamp(uv.y, 0.0, 1.0));
    vec3 col = mix(darkBg, lightBg, uLight);
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        outColor = vec4(col, 1.0);
        return;
    }
    vec2 grid = abs(fract(uv * vec2(32.0, 16.0)) - 0.5);
    float line = 1.0 - smoothstep(0.46, 0.5, max(grid.x, grid.y));
    col += mix(vec3(0.05, 0.12, 0.18), vec3(-0.05, -0.04, -0.02), uLight) * line;
    if (uMode > 3.5) {
        col = texture(uFallback, uv).rgb;
    } else if (uMode < 0.5) {
        vec3 dye = texture(uDye, uv).rgb;
        float glow = clamp(length(dye), 0.0, 1.4);
        vec3 smokeDark = dye * 1.25 + vec3(0.10, 0.55, 0.75) * glow * 0.35;
        vec3 smokeLight = mix(col, vec3(0.02, 0.36, 0.45), clamp(glow, 0.0, 1.0));
        col = mix(col + smokeDark, smokeLight, uLight);
    } else if (uMode < 1.5) {
        float curl = texture(uCurl, uv).r;
        float strength = clamp(abs(curl) * 4.5, 0.0, 1.0);
        vec3 pos = mix(vec3(0.05, 0.85, 1.0), vec3(0.0, 0.42, 0.55), uLight);
        vec3 neg = mix(vec3(1.0, 0.25, 0.85), vec3(0.78, 0.20, 0.28), uLight);
        col = mix(col, curl > 0.0 ? pos : neg, strength);
    } else if (uMode < 2.5) {
        float speed = clamp(length(texture(uVelocity, uv).xy) / 2.4, 0.0, 1.0);
        vec3 ramp = mix(vec3(0.05, 0.20, 0.55), vec3(0.10, 0.90, 0.95), smoothstep(0.0, 0.55, speed));
        ramp = mix(ramp, vec3(1.0, 0.75, 0.25), smoothstep(0.55, 1.0, speed));
        col = mix(col, ramp, 0.25 + speed * 0.75);
    } else {
        float pressure = clamp(texture(uPressure, uv).r * 2.2 + 0.5, 0.0, 1.0);
        vec3 ramp = mix(vec3(0.10, 0.25, 0.85), vec3(0.95, 0.95, 0.90), smoothstep(0.15, 0.55, pressure));
        ramp = mix(ramp, vec3(0.95, 0.30, 0.20), smoothstep(0.55, 0.95, pressure));
        col = mix(col, ramp, 0.82);
    }
    if (uHideSolid < 0.5) {
        float solid = solidAt(uv);
        float edge = 0.0;
        edge = max(edge, abs(solid - solidAt(uv + vec2(uTexel.x, 0.0))));
        edge = max(edge, abs(solid - solidAt(uv - vec2(uTexel.x, 0.0))));
        edge = max(edge, abs(solid - solidAt(uv + vec2(0.0, uTexel.y))));
        edge = max(edge, abs(solid - solidAt(uv - vec2(0.0, uTexel.y))));
        vec3 body = mix(vec3(0.42, 0.55, 0.70), vec3(0.10, 0.16, 0.26), uLight);
        col = mix(col, body, solid * 0.96);
        col = mix(col, mix(vec3(0.25, 0.95, 1.0), vec3(0.0, 0.45, 0.60), uLight), clamp(edge, 0.0, 1.0));
    }
    float vignette = smoothstep(1.15, 0.35, length((vUv - 0.5) * vec2(1.4, 1.0)));
    col *= mix(0.82, 1.0, vignette);
    outColor = vec4(col, 1.0);
}`,
    gradient: COMMON + `
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main() {
    float l = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).r;
    float r = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).r;
    float b = texture(uPressure, vUv - vec2(0.0, uTexel.y)).r;
    float t = texture(uPressure, vUv + vec2(0.0, uTexel.y)).r;
    vec2 vel = texture(uVelocity, vUv).xy - vec2(r - l, t - b) * 0.5;
    if (solidAt(vUv) > 0.5) vel = vec2(0.0);
    outColor = vec4(vel, 0.0, 1.0);
}`,
    pressure: COMMON + `
uniform sampler2D uDivergence;
uniform sampler2D uPressure;
void main() {
    float l = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).r;
    float r = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).r;
    float b = texture(uPressure, vUv - vec2(0.0, uTexel.y)).r;
    float t = texture(uPressure, vUv + vec2(0.0, uTexel.y)).r;
    float div = texture(uDivergence, vUv).r;
    outColor = vec4((l + r + b + t - div) * 0.25, 0.0, 0.0, 1.0);
}`,
    probe: COMMON + `
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec4 uRoi;
void main() {
    vec2 uv = mix(uRoi.xy, uRoi.zw, vUv);
    float p = texture(uPressure, uv).r;
    vec2 vel = texture(uVelocity, uv).xy;
    outColor = vec4(p, vel.x, vel.y, solidAt(uv));
}`,
    remap: COMMON + `
uniform sampler2D uPrev;
uniform vec4 uPrevRect;
uniform vec4 uNextRect;
uniform vec4 uFill;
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
        outColor = uFill;
        return;
    }
    outColor = texture(uPrev, prevUv);
}`,
    splat: COMMON + `
uniform sampler2D uSource;
uniform vec2 uPoint;
uniform vec3 uValue;
uniform float uAspect;
uniform float uRadius;
void main() {
    vec2 delta = (vUv - uPoint) * vec2(uAspect, 1.0);
    float fall = exp(-dot(delta, delta) / uRadius);
    vec3 value = texture(uSource, vUv).rgb + uValue * fall;
    if (solidAt(vUv) > 0.5) value = vec3(0.0);
    outColor = vec4(value, 1.0);
}`,
    vorticity: COMMON + `
uniform sampler2D uCurl;
uniform sampler2D uVelocity;
uniform float uDt;
uniform float uStrength;
void main() {
    float l = texture(uCurl, vUv - vec2(uTexel.x, 0.0)).r;
    float r = texture(uCurl, vUv + vec2(uTexel.x, 0.0)).r;
    float b = texture(uCurl, vUv - vec2(0.0, uTexel.y)).r;
    float t = texture(uCurl, vUv + vec2(0.0, uTexel.y)).r;
    float curl = texture(uCurl, vUv).r;
    vec2 grad = vec2(abs(r) - abs(l), abs(t) - abs(b)) * 0.5;
    vec2 force = vec2(grad.y, -grad.x) / (length(grad) + 0.0001) * curl * uStrength * uDt;
    vec2 vel = texture(uVelocity, vUv).xy + force;
    if (solidAt(vUv) > 0.5) vel = vec2(0.0);
    outColor = vec4(vel, 0.0, 1.0);
}`
};

const
    DISPLAY_MODES    = {pressure: 3, smoke: 0, velocity: 2, vorticity: 1},
    SAMPLER_UNIFORMS = new Set([
        'uCurl', 'uDivergence', 'uDye', 'uFallback', 'uMask', 'uPressure', 'uPrev', 'uSource', 'uVelocity'
    ]);

/**
 * @summary Unified WebGL2 Navier-Stokes GPU solver shared by Aether Tunnel Bench and Across-the-Desk renderers.
 *
 * Owns WebGL2 half-float ping-pong framebuffers, shader compilation, the single tuned semi-Lagrangian
 * advection + vorticity confinement (`* 0.39`) + 20-iteration Jacobi pressure projection step, world-bounds
 * texture remapping (so moving desk windows never shifts in-flight wakes), ROI probing, and cropped display.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver
 * @extends Neo.core.Base
 */
class GpuFluidSolver extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver',
        /**
         * Owning canvas element (or `OffscreenCanvas`) for default-framebuffer viewport sizing.
         * @member {OffscreenCanvas|HTMLCanvasElement|null} canvas=null
         */
        canvas: null,
        /**
         * WebGL2 rendering context owned by the host renderer.
         * @member {WebGL2RenderingContext|null} gl=null
         */
        gl: null,
        /**
         * When `true`, allocates an RGBA8 `fallbackTex` target for CPU-pixel display inside WebGL2.
         * @member {Boolean} withFallbackTex=false
         */
        withFallbackTex: false
    }

    /**
     * @member {Boolean} fallback=true
     */
    fallback = true
    /**
     * @member {Object|null} state=null
     */
    state = null
    /**
     * @member {Number} steps=0
     */
    steps = 0

    /**
     * @summary Binds a WebGL texture target to a texture unit and assigns its sampler uniform.
     * @param {Object} opts
     * @param {Function} opts.set
     * @param {Object} opts.target
     * @param {String} opts.uniform
     * @param {Number} opts.unit
     * @protected
     */
    bindTex({set, target, uniform, unit}) {
        let gl = this.gl;

        set(uniform, unit);
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, target.texture)
    }

    /**
     * @summary Compiles and links one GLSL 300 es program with uniform location caching.
     * @param {String} fragment
     * @returns {Object}
     * @protected
     */
    compile(fragment) {
        let gl   = this.gl,
            make = (type, src) => {
                let shader = gl.createShader(type);

                gl.shaderSource(shader, src);
                gl.compileShader(shader);

                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    throw new Error(gl.getShaderInfoLog(shader))
                }

                return shader
            },
            vs   = make(gl.VERTEX_SHADER, VERTEX),
            fs   = make(gl.FRAGMENT_SHADER, fragment),
            prog = gl.createProgram();

        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);

        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(prog))
        }

        gl.deleteShader(vs);
        gl.deleteShader(fs);

        return {prog, uniforms: {}}
    }

    /**
     * @summary Creates a ping-pong pair of RGBA16F render targets.
     * @param {Object} opts
     * @returns {Object}
     * @protected
     */
    createPair({filter, height, width}) {
        let me = this,
            gl = me.gl;

        return {
            read : me.createTarget({filter, format: gl.RGBA, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
            write: me.createTarget({filter, format: gl.RGBA, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
            swap() {
                let tmp = this.read;

                this.read  = this.write;
                this.write = tmp
            }
        }
    }

    /**
     * @summary Creates one WebGL2 texture and framebuffer target cleared to zero.
     * @param {Object} opts
     * @returns {Object}
     * @protected
     */
    createTarget({filter, format, height, internalFormat, type, width}) {
        let gl      = this.gl,
            texture = gl.createTexture(),
            fbo     = gl.createFramebuffer();

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        return {fbo, height, texture, width}
    }

    /**
     * @summary Disposes GL handles before destroying the Neo instance.
     * @param {...*} args
     */
    destroy(...args) {
        this.dispose();
        super.destroy(...args)
    }

    /**
     * @summary Draws the selected visualization field (or CPU fallback texture) into the default framebuffer.
     * @param {Object} opts
     * @param {Number[]} [opts.crop=[0,0,1,1]]
     * @param {Boolean}  [opts.hideSolid=false]
     * @param {Boolean}  [opts.light=false]
     * @param {String}   [opts.mode='smoke']
     * @param {Number}   opts.now
     */
    display({crop=[0, 0, 1, 1], hideSolid=false, light=false, mode='smoke', now}) {
        let me    = this,
            state = me.state;

        if (!state) {
            return
        }

        me.pass({
            name : 'display',
            setup: set => {
                if (me.fallback && state.fallbackTex) {
                    me.bindTex({set, target: state.fallbackTex, uniform: 'uFallback', unit: 0});
                    me.bindTex({set, target: state.fallbackTex, uniform: 'uCurl',     unit: 1});
                    me.bindTex({set, target: state.fallbackTex, uniform: 'uDye',      unit: 2});
                    me.bindTex({set, target: state.fallbackTex, uniform: 'uPressure', unit: 3});
                    me.bindTex({set, target: state.fallbackTex, uniform: 'uVelocity', unit: 4})
                } else {
                    me.bindTex({set, target: state.dye.read,      uniform: 'uFallback', unit: 0});
                    me.bindTex({set, target: state.curl,          uniform: 'uCurl',     unit: 1});
                    me.bindTex({set, target: state.dye.read,      uniform: 'uDye',      unit: 2});
                    me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 3});
                    me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 4})
                }

                set('uCropRect', crop);
                set('uHideSolid', hideSolid ? 1.0 : 0.0);
                set('uLight', light ? 1.0 : 0.0);
                set('uMode', me.fallback ? 4.0 : DISPLAY_MODES[mode] ?? 0.0);
                set('uTime', now / 1000)
            },
            target: null
        })
    }

    /**
     * @summary Releases all allocated WebGL2 framebuffers, textures, programs, and quad geometry.
     */
    dispose() {
        let me    = this,
            gl    = me.gl,
            state = me.state;

        if (gl && state) {
            [
                state.curl, state.divergence, state.fallbackTex, state.mask, state.probe,
                state.dye?.read, state.dye?.write, state.pressure?.read, state.pressure?.write,
                state.velocity?.read, state.velocity?.write
            ].filter(Boolean).forEach(target => {
                gl.deleteFramebuffer(target.fbo);
                gl.deleteTexture(target.texture)
            });

            Object.values(state.programs || {}).forEach(program => gl.deleteProgram(program.prog));
            state.buf && gl.deleteBuffer(state.buf);
            state.vao && gl.deleteVertexArray(state.vao)
        }

        me.state    = null;
        me.fallback = true
    }

    /**
     * @summary Executes one fullscreen WebGL2 shader pass against `target` or the default framebuffer.
     * @param {Object} opts
     * @param {String} opts.name
     * @param {Function} opts.setup
     * @param {Object|null} opts.target
     */
    pass({name, setup, target}) {
        let me      = this,
            gl      = me.gl,
            state   = me.state,
            program = state.programs[name],
            set     = (uniform, value) => {
                if (!(uniform in program.uniforms)) {
                    program.uniforms[uniform] = gl.getUniformLocation(program.prog, uniform)
                }

                let loc = program.uniforms[uniform];

                if (loc === null) {
                    return
                }

                if (Array.isArray(value)) {
                    if (value.length === 2) gl.uniform2f(loc, value[0], value[1]);
                    else if (value.length === 3) gl.uniform3f(loc, value[0], value[1], value[2]);
                    else gl.uniform4f(loc, value[0], value[1], value[2], value[3])
                } else if (SAMPLER_UNIFORMS.has(uniform)) {
                    gl.uniform1i(loc, value)
                } else {
                    gl.uniform1f(loc, value)
                }
            };

        gl.useProgram(program.prog);
        gl.bindVertexArray(state.vao);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
        gl.viewport(0, 0, target ? target.width : me.canvas.width, target ? target.height : me.canvas.height);
        set('uMask', 7);
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
        set('uTexel', [1 / state.simW, 1 / state.simH]);
        setup(set);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindVertexArray(null)
    }

    /**
     * @summary Remaps in-flight velocity, dye, pressure, and curl textures across a desktop `worldRect` change so wakes stay fixed in physical desktop space.
     * @param {Object} opts
     * @param {{height: Number, width: Number, x: Number, y: Number}} opts.nextWorldRect
     * @param {{height: Number, width: Number, x: Number, y: Number}} opts.prevWorldRect
     * @param {Number} [opts.wind=1]
     */
    remapWorldRect({nextWorldRect, prevWorldRect, wind=1}) {
        let me    = this,
            state = me.state;

        if (me.fallback || !state || !prevWorldRect || !nextWorldRect) {
            return
        }

        if (prevWorldRect.width <= 0 || prevWorldRect.height <= 0 || nextWorldRect.width <= 0 || nextWorldRect.height <= 0) {
            return
        }

        let prevVec   = [prevWorldRect.x, prevWorldRect.y, prevWorldRect.width, prevWorldRect.height],
            nextVec   = [nextWorldRect.x, nextWorldRect.y, nextWorldRect.width, nextWorldRect.height],
            remapPair = (pair, fill) => {
                me.pass({
                    name : 'remap',
                    setup: set => {
                        me.bindTex({set, target: pair.read, uniform: 'uPrev', unit: 0});
                        set('uPrevRect', prevVec);
                        set('uNextRect', nextVec);
                        set('uFill', fill)
                    },
                    target: pair.write
                });
                pair.swap()
            };

        remapPair(state.velocity, [wind, 0, 0, 1]);
        remapPair(state.dye,      [0, 0, 0, 1]);
        remapPair(state.pressure, [0, 0, 0, 1]);

        me.pass({
            name  : 'curl',
            setup : set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}),
            target: state.curl
        })
    }

    /**
     * @summary Clears GPU velocity, dye, pressure, curl, and divergence back to laminar inflow.
     * @param {Number} [wind=1]
     */
    resetFields(wind=1) {
        let me    = this,
            gl    = me.gl,
            state = me.state;

        me.steps = 0;

        if (me.fallback || !gl || !state) {
            return
        }

        [
            state.curl, state.divergence,
            state.dye.read, state.dye.write,
            state.pressure.read, state.pressure.write
        ].forEach(target => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
            gl.viewport(0, 0, target.width, target.height);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT)
        });

        [state.velocity.read, state.velocity.write].forEach(target => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
            gl.viewport(0, 0, target.width, target.height);
            gl.clearColor(wind, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT)
        });

        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }

    /**
     * @summary Downsamples solver pressure and velocity within `roi` into the `probe` float render target.
     * @param {Number[]} roi Normalized `[x0, y0, x1, y1]` (y-up)
     * @param {Object} [size] Corner of the target to fill, defaults to all of it
     * @param {Number} [size.height]
     * @param {Number} [size.width]
     */
    runProbe(roi, {height, width}={}) {
        let me    = this,
            state = me.state;

        if (me.fallback || !state?.probe || !state.pressure?.read || !state.velocity?.read) {
            return
        }

        me.pass({
            name : 'probe',
            setup: set => {
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
                set('uRoi', roi)
            },
            target: {...state.probe, height: height ?? state.probe.height, width: width ?? state.probe.width}
        })
    }

    /**
     * @summary Probes float-FBO support and allocates shared WebGL2 targets and shader programs.
     *
     * `AeroTelemetry` reads surface pressure 0.024 above and below a thin airfoil, over a 0.6 high ROI. The probe rows
     * must sit closer together than that, or the interpolation mixes both sides and the lift cancels out.
     * @param {Object} opts
     * @param {Number} [opts.probeH=32]
     * @param {Number} [opts.probeW=64]
     * @param {Number} opts.simH
     * @param {Number} opts.simW
     * @returns {Boolean} `true` when GPU float-FBO simulation is active, `false` when CPU fallback is required
     */
    setup({probeH=32, probeW=64, simH, simW}={}) {
        let me = this,
            gl = me.gl;

        me.dispose();

        if (!gl) {
            me.fallback = true;
            return false
        }

        let ext = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');

        if (ext) {
            let probe = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, height: 4, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 4});

            gl.bindFramebuffer(gl.FRAMEBUFFER, probe.fbo);

            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                ext = null
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(probe.fbo);
            gl.deleteTexture(probe.texture)
        }

        me.fallback = !ext;

        if (me.fallback && !me.withFallbackTex) {
            return false
        }

        let vao = gl.createVertexArray(),
            buf = gl.createBuffer();

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        me.state = {
            buf,
            curl       : null,
            divergence : null,
            dye        : null,
            fallbackTex: me.withFallbackTex
                ? me.createTarget({filter: gl.LINEAR, format: gl.RGBA, height: 72, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: 144})
                : null,
            mask    : me.createTarget({filter: gl.NEAREST, format: gl.RGBA, height: simH, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: simW}),
            pressure: null,
            probe   : null,
            programs: {},
            simH,
            simW,
            vao,
            velocity: null
        };

        Object.keys(SHADERS).forEach(name => {
            me.state.programs[name] = me.compile(SHADERS[name])
        });

        if (!me.fallback) {
            me.state.curl       = me.createTarget({filter: gl.LINEAR,  format: gl.RGBA, height: simH,   internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.state.divergence = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, height: simH,   internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.state.dye        = me.createPair({filter: gl.LINEAR,    height: simH,    width: simW});
            me.state.pressure   = me.createPair({filter: gl.NEAREST,   height: simH,    width: simW});
            me.state.probe      = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, height: probeH, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: probeW});
            me.state.velocity   = me.createPair({filter: gl.LINEAR,    height: simH,    width: simW})
        }

        return !me.fallback
    }

    /**
     * @summary Adds a Gaussian splat into a ping-pong GPU field.
     * @param {Object} opts
     * @param {Number}   [opts.aspect]
     * @param {Object}   opts.pair
     * @param {Number}   opts.radius
     * @param {Number[]} opts.value
     * @param {Number}   opts.x
     * @param {Number}   opts.y
     */
    splat({aspect, pair, radius, value, x, y}) {
        let me = this;

        me.pass({
            name : 'splat',
            setup: set => {
                me.bindTex({set, target: pair.read, uniform: 'uSource', unit: 0});
                set('uAspect', aspect > 0 ? aspect : me.state.simW / me.state.simH);
                set('uPoint', [x, y]);
                set('uRadius', radius);
                set('uValue', value)
            },
            target: pair.write
        });
        pair.swap()
    }

    /**
     * @summary Advances the unified WebGL2 stable-fluids solver by one fixed step.
     * @param {Object}   opts
     * @param {Function} [opts.applySplats]
     * @param {Number}   [opts.aspect]
     * @param {Number}   [opts.dt=0.016]
     * @param {Number}   [opts.dyeDissipation] Optional per-step smoke retention factor; defaults to the viscosity-coupled Bench curve.
     * @param {Boolean}  [opts.hasCylinder=false]
     * @param {Function} [opts.injectSmoke]
     * @param {Object}   opts.settings
     */
    step({applySplats, aspect, dt=0.016, dyeDissipation, hasCylinder=false, injectSmoke, settings}) {
        let me        = this,
            state     = me.state,
            domAspect = aspect > 0 ? aspect : state.simW / state.simH,
            viscosity = settings.viscosity ?? 0.35,
            vorticity = settings.vorticity ?? 18,
            wind      = settings.wind ?? 1;

        if (me.fallback || !state) {
            return
        }

        applySplats?.();
        me.steps++;

        // A perfectly symmetric laminar start suppresses the Karman instability in a
        // dissipative solver, so a cylinder inflow carries a small alternating transverse
        // trip disturbance for its first 300 steps only; shedding sustains itself thereafter.
        let perturb = hasCylinder && me.steps <= 300
            ? Math.sin(me.steps * 0.035) * wind * 0.1
            : 0;

        me.pass({
            name : 'advect',
            setup: set => {
                me.bindTex({set, target: state.velocity.read, uniform: 'uSource',   unit: 0});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
                set('uAspect', domAspect);
                set('uDissipation', 0.9999 - viscosity * 0.0006);
                set('uDt', dt);
                set('uIsVelocity', 1.0);
                set('uPerturb', perturb);
                set('uWind', wind)
            },
            target: state.velocity.write
        });
        state.velocity.swap();

        me.pass({
            name  : 'curl',
            setup : set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}),
            target: state.curl
        });

        me.pass({
            name : 'vorticity',
            setup: set => {
                me.bindTex({set, target: state.curl,          uniform: 'uCurl',     unit: 0});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
                set('uDt', dt);
                set('uStrength', vorticity * 0.39)
            },
            target: state.velocity.write
        });
        state.velocity.swap();

        me.pass({
            name  : 'divergence',
            setup : set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}),
            target: state.divergence
        });

        me.pass({
            name : 'clear',
            setup: set => {
                me.bindTex({set, target: state.pressure.read, uniform: 'uSource', unit: 0});
                set('uValue', 0.8)
            },
            target: state.pressure.write
        });
        state.pressure.swap();

        for (let i = 0; i < 20; i++) {
            me.pass({
                name : 'pressure',
                setup: set => {
                    me.bindTex({set, target: state.divergence,    uniform: 'uDivergence', unit: 0});
                    me.bindTex({set, target: state.pressure.read, uniform: 'uPressure',   unit: 1})
                },
                target: state.pressure.write
            });
            state.pressure.swap()
        }

        me.pass({
            name : 'gradient',
            setup: set => {
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1})
            },
            target: state.velocity.write
        });
        state.velocity.swap();

        me.pass({
            name : 'advect',
            setup: set => {
                me.bindTex({set, target: state.dye.read,      uniform: 'uSource',   unit: 0});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
                set('uAspect', domAspect);
                set('uDissipation', Number.isFinite(dyeDissipation) ? dyeDissipation : 0.994 - viscosity * 0.004);
                set('uDt', dt);
                set('uIsVelocity', 0.0);
                set('uPerturb', 0);
                set('uWind', wind)
            },
            target: state.dye.write
        });
        state.dye.swap();

        injectSmoke?.()
    }

    /**
     * @summary Uploads a single-channel obstacle mask (`Uint8Array`) into `state.mask`.
     * @param {Uint8Array} mask
     */
    uploadMask(mask) {
        let me    = this,
            gl    = me.gl,
            state = me.state;

        if (!gl || !state?.mask) {
            return
        }

        let rgba = new Uint8Array(state.simW * state.simH * 4);

        for (let i = 0; i < mask.length; i++) {
            let v = mask[i];

            rgba[i * 4]     = v;
            rgba[i * 4 + 1] = v;
            rgba[i * 4 + 2] = v;
            rgba[i * 4 + 3] = 255
        }

        gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, state.simW, state.simH, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }
}

export default Neo.setupClass(GpuFluidSolver);
