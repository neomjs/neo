import AeroTelemetry      from './AeroTelemetry.mjs';
import Base               from '../../../../src/canvas/Base.mjs';
import FluidSolver        from './FluidSolver.mjs';
import {DEFAULT_SETTINGS} from '../settings.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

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
uniform float uLight;
uniform float uMode;
uniform float uTime;
void main() {
    vec3 darkBg = mix(vec3(0.012, 0.028, 0.058), vec3(0.035, 0.075, 0.130), vUv.y);
    vec3 lightBg = mix(vec3(0.955, 0.940, 0.905), vec3(0.905, 0.930, 0.945), vUv.y);
    vec3 col = mix(darkBg, lightBg, uLight);
    vec2 grid = abs(fract(vUv * vec2(32.0, 16.0)) - 0.5);
    float line = 1.0 - smoothstep(0.46, 0.5, max(grid.x, grid.y));
    col += mix(vec3(0.05, 0.12, 0.18), vec3(-0.05, -0.04, -0.02), uLight) * line;
    if (uMode > 3.5) {
        col = texture(uFallback, vUv).rgb;
    } else if (uMode < 0.5) {
        vec3 dye = texture(uDye, vUv).rgb;
        float glow = clamp(length(dye), 0.0, 1.4);
        vec3 smokeDark = dye * 1.25 + vec3(0.10, 0.55, 0.75) * glow * 0.35;
        vec3 smokeLight = mix(col, vec3(0.02, 0.36, 0.45), clamp(glow, 0.0, 1.0));
        col = mix(col + smokeDark, smokeLight, uLight);
    } else if (uMode < 1.5) {
        float curl = texture(uCurl, vUv).r;
        float strength = clamp(abs(curl) * 4.5, 0.0, 1.0);
        vec3 pos = mix(vec3(0.05, 0.85, 1.0), vec3(0.0, 0.42, 0.55), uLight);
        vec3 neg = mix(vec3(1.0, 0.25, 0.85), vec3(0.78, 0.20, 0.28), uLight);
        col = mix(col, curl > 0.0 ? pos : neg, strength);
    } else if (uMode < 2.5) {
        float speed = clamp(length(texture(uVelocity, vUv).xy) / 2.4, 0.0, 1.0);
        vec3 ramp = mix(vec3(0.05, 0.20, 0.55), vec3(0.10, 0.90, 0.95), smoothstep(0.0, 0.55, speed));
        ramp = mix(ramp, vec3(1.0, 0.75, 0.25), smoothstep(0.55, 1.0, speed));
        col = mix(col, ramp, 0.25 + speed * 0.75);
    } else {
        float pressure = clamp(texture(uPressure, vUv).r * 2.2 + 0.5, 0.0, 1.0);
        vec3 ramp = mix(vec3(0.10, 0.25, 0.85), vec3(0.95, 0.95, 0.90), smoothstep(0.15, 0.55, pressure));
        ramp = mix(ramp, vec3(0.95, 0.30, 0.20), smoothstep(0.55, 0.95, pressure));
        col = mix(col, ramp, 0.82);
    }
    float solid = solidAt(vUv);
    float edge = 0.0;
    edge = max(edge, abs(solid - solidAt(vUv + vec2(uTexel.x, 0.0))));
    edge = max(edge, abs(solid - solidAt(vUv - vec2(uTexel.x, 0.0))));
    edge = max(edge, abs(solid - solidAt(vUv + vec2(0.0, uTexel.y))));
    edge = max(edge, abs(solid - solidAt(vUv - vec2(0.0, uTexel.y))));
    vec3 body = mix(vec3(0.42, 0.55, 0.70), vec3(0.10, 0.16, 0.26), uLight);
    col = mix(col, body, solid * 0.96);
    col = mix(col, mix(vec3(0.25, 0.95, 1.0), vec3(0.0, 0.45, 0.60), uLight), clamp(edge, 0.0, 1.0));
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

/**
 * @summary WebGL2 stable fluids renderer for Aether Tunnel inside Neo.worker.Canvas.
 *
 * Runs semi Lagrangian advection, vorticity confinement, divergence, Jacobi pressure projection
 * and gradient subtraction on ping pong float textures. A CPU solver takes over when float render
 * targets are unavailable, so headless and software environments still show a live tunnel.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class TunnelRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer',
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {
            alpha                : false,
            antialias            : false,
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
                'addSplat',
                'clearGraph',
                'getStats',
                'getTelemetry',
                'initGraph',
                'pause',
                'resetFlow',
                'resume',
                'setSettings',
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
     * @member {Object|null} cpu=null
     * @protected
     */
    cpu = null
    /**
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * @member {Boolean} fallback=false
     * @protected
     */
    fallback = false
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
     * @member {Object|null} glState=null
     * @protected
     */
    glState = null
    /**
     * @member {Number} lastFrameMs=0
     * @protected
     */
    lastFrameMs = 0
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
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}
    /**
     * @member {Number} settingsRevision=0
     * @protected
     */
    settingsRevision = 0
    /**
     * @member {Object[]} splats=[]
     * @protected
     */
    splats = []
    /**
     * @member {Number} steps=0
     * @protected
     */
    steps = 0
    /**
     * @member {Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry|null} telemetry=null
     * @protected
     */
    telemetry = null
    /**
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary Queues a pointer smoke and velocity brush stroke.
     * @param {Object} data Options object
     * @param {Number} data.dx Horizontal brush force
     * @param {Number} data.dy Vertical brush force
     * @param {Number} data.x Tunnel x coordinate
     * @param {Number} data.y Tunnel y coordinate
     */
    addSplat({dx=0, dy=0, x, y}) {
        let me = this;

        me.splats.push({dx, dy, x, y});

        if (!me.settings.playing && me.context) {
            me.renderFrame(performance.now(), true)
        }
    }

    /**
     * @summary Repaints when the theme changes.
     * @param {String} value New value
     * @param {String} oldValue Previous value
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (me.context && me.canvas) {
            me.renderFrame(performance.now(), false)
        }
    }

    /**
     * @summary Applies queued pointer splats to the active solver.
     * @protected
     */
    applySplats() {
        let me = this;

        if (!me.splats.length) {
            return
        }

        if (me.fallback && me.cpu) {
            me.splats.forEach(splat => me.cpu.addSplat({
                amount: 0.9, dx: splat.dx * 2.4, dy: splat.dy * 2.4, radius: 0.045, x: splat.x, y: splat.y
            }))
        } else if (me.glState) {
            me.splats.forEach(splat => {
                me.splatPass({pair: me.glState.velocity, radius: 0.0018, value: [splat.dx * 3.2, splat.dy * 3.2, 0], x: splat.x, y: splat.y});
                me.splatPass({pair: me.glState.dye, radius: 0.0012, value: [0.65, 0.9, 1.0], x: splat.x, y: splat.y})
            })
        }

        me.splats = []
    }

    /**
     * @summary Binds a texture to a unit and assigns its sampler uniform.
     * @param {Object} opts Options object
     * @param {Function} opts.set Uniform setter from pass
     * @param {String} opts.uniform Sampler uniform name
     * @param {Number} opts.unit Texture unit
     * @param {Object} opts.target Render target holding the texture
     * @protected
     */
    bindTex({set, target, uniform, unit}) {
        let gl = this.context;

        set(uniform, unit);
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, target.texture)
    }

    /**
     * @summary Stops the loop and releases solver state when the canvas departs.
     * @param {Object} [data] Options object
     */
    clearGraph(data) {
        let me = this;

        me.stopLoop();
        me.set({cpu: null, drawn: false, glState: null, splats: [], telemetry: null});
        me.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Compiles one shader program and caches its uniform locations.
     * @param {WebGL2RenderingContext} gl WebGL2 context
     * @param {String} fragment Fragment shader source
     * @returns {Object}
     * @protected
     */
    compile(gl, fragment) {
        let make = (type, src) => {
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
     * @summary Creates a ping pong pair of render targets.
     * @param {Object} opts Options object
     * @param {WebGL2RenderingContext} opts.gl WebGL2 context
     * @param {Number} opts.width Width in texels
     * @param {Number} opts.height Height in texels
     * @param {Number} opts.filter Texture filter
     * @returns {Object}
     * @protected
     */
    createPair({filter, gl, height, width}) {
        let pair = {
            read : this.createTarget({filter, format: gl.RGBA, gl, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
            write: this.createTarget({filter, format: gl.RGBA, gl, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
            swap() {
                let tmp = this.read;

                this.read  = this.write;
                this.write = tmp
            }
        };

        return pair
    }

    /**
     * @summary Creates a render target texture and framebuffer.
     * @param {Object} opts Options object
     * @param {WebGL2RenderingContext} opts.gl WebGL2 context
     * @param {Number} opts.width Width in texels
     * @param {Number} opts.height Height in texels
     * @param {Number} opts.internalFormat Internal texture format
     * @param {Number} opts.format Pixel format
     * @param {Number} opts.type Pixel type
     * @param {Number} opts.filter Texture filter
     * @returns {Object}
     * @protected
     */
    createTarget({filter, format, gl, height, internalFormat, type, width}) {
        let texture = gl.createTexture(),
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
     * @summary Draws the selected visualization to the canvas.
     * @param {Number} now Timestamp in milliseconds
     * @protected
     */
    display(now) {
        let me    = this,
            state = me.glState,
            modes = {pressure: 3, smoke: 0, velocity: 2, vorticity: 1};

        me.pass({name: 'display', setup: set => {
            if (me.fallback) {
                me.bindTex({set, target: state.fallbackTex, uniform: 'uFallback', unit: 0});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uCurl', unit: 1});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uDye', unit: 2});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uPressure', unit: 3});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uVelocity', unit: 4})
            } else {
                me.bindTex({set, target: state.dye.read, uniform: 'uFallback', unit: 0});
                me.bindTex({set, target: state.curl, uniform: 'uCurl', unit: 1});
                me.bindTex({set, target: state.dye.read, uniform: 'uDye', unit: 2});
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 3});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 4})
            }

            set('uLight', me.theme === 'light' ? 1 : 0.0);
            set('uMode', me.fallback ? 4.0 : modes[me.settings.mode] ?? 0.0);
            set('uTime', now / 1000)
        }, target: null})
    }

    /**
     * @summary Releases GPU targets and programs from a previous allocation.
     * @protected
     */
    disposeGlState() {
        let me    = this,
            gl    = me.context,
            state = me.glState;

        if (!gl || !state) {
            return
        }

        [state.curl, state.divergence, state.fallbackTex, state.mask, state.probe,
         state.dye?.read, state.dye?.write, state.pressure?.read, state.pressure?.write,
         state.velocity?.read, state.velocity?.write].forEach(target => {
            if (target) {
                gl.deleteFramebuffer(target.fbo);
                gl.deleteTexture(target.texture)
            }
        });
        Object.values(state.programs || {}).forEach(program => gl.deleteProgram(program.prog));
        state.buf && gl.deleteBuffer(state.buf);
        state.vao && gl.deleteVertexArray(state.vao);
        me.glState = null
    }

    /**
     * @summary Maps tunnel studio settings to the `{angle, profile, shape}` payload expected by `FluidSolver`.
     * @returns {Object}
     * @protected
     */
    getObstacleConfig() {
        let {angle, obstacle, profile} = this.settings;

        return {
            angle,
            profile,
            shape: obstacle || 'airfoil'
        }
    }

    /**
     * @summary Returns live renderer statistics for the studio readout.
     * @returns {Object}
     */
    getStats() {
        let me = this;

        return {
            drawn   : me.drawn,
            fallback: me.fallback,
            fps     : Math.round(me.fps),
            frames  : me.frames,
            mode    : me.settings.mode,
            obstacle: me.settings.obstacle,
            playing : me.settings.playing,
            steps   : me.fallback && me.cpu ? me.cpu.steps : me.steps
        }
    }

    /**
     * @summary Returns the latest throttled aerodynamic telemetry and polar curve snapshot.
     * @returns {Object|null}
     */
    getTelemetry() {
        let me = this;

        if (!me.telemetry) {
            return null
        }

        if (!me.telemetry.latest && (me.glState || me.cpu)) {
            return me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : me.glState,
                now             : performance.now(),
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        return me.telemetry.latest
    }

    /**
     * @summary Allocates GPU programs and fields, or selects the CPU fallback.
     * @protected
     */
    initGl() {
        let me = this,
            gl = me.context;

        me.disposeGlState();

        if (!gl) {
            me.fallback = true;
            return
        }

        let simW = 256,
            // Square cells: grid height follows the canvas aspect, so obstacles keep their shape.
            simH = me.canvas?.width && me.canvas?.height
                ? Math.max(64, Math.min(256, Math.round(simW * me.canvas.height / me.canvas.width)))
                : 128,
            // WebGL2 filters half float textures linearly in core. The WebGL1 extension
            // OES_texture_half_float_linear is never exposed here and must not gate this.
            linear = gl.LINEAR,
            ext    = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
            probe  = null;

        if (ext) {
            probe = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: 4, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 4});
            gl.bindFramebuffer(gl.FRAMEBUFFER, probe.fbo);

            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                ext = null
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(probe.fbo);
            gl.deleteTexture(probe.texture)
        }

        me.fallback = !ext;

        let vao = gl.createVertexArray(),
            buf = gl.createBuffer();

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        me.glState = {
            buf,
            curl       : null,
            divergence : null,
            dye        : null,
            fallbackTex: me.createTarget({filter: gl.LINEAR, format: gl.RGBA, gl, height: 72, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: 144}),
            mask       : me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: simW}),
            pressure   : null,
            probe      : null,
            programs   : {},
            simH,
            simW,
            vao,
            velocity   : null
        };

        Object.keys(SHADERS).forEach(name => {
            me.glState.programs[name] = me.compile(gl, SHADERS[name])
        });

        if (!me.fallback) {
            me.glState.curl       = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.glState.divergence = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.glState.dye        = me.createPair({filter: linear, gl, height: simH, width: simW});
            me.glState.pressure   = me.createPair({filter: gl.NEAREST, gl, height: simH, width: simW});
            me.glState.probe      = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: 8, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 16});
            me.glState.velocity   = me.createPair({filter: linear, gl, height: simH, width: simW})
        } else {
            me.cpu = Neo.create(FluidSolver, {height: 72, width: 144})
        }

        if (!me.telemetry) {
            me.telemetry = Neo.create(AeroTelemetry)
        }

        me.uploadMask();
        me.resetFlow()
    }

    /**
     * @summary Injects the left edge smoke ribbons for one frame.
     * @protected
     */
    injectSmoke() {
        let me     = this,
            colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

        if (me.fallback || !me.glState) {
            return
        }

        for (let i=0; i < 9; i++) {
            me.splatPass({pair: me.glState.dye, radius: 0.00035, value: colors[i % 3].map(v => v * 0.02), x: 0.012, y: 0.12 + i * 0.095})
        }
    }

    /**
     * @summary Starts the solver once the canvas context is ready.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        me.initGl();

        if (me.settings.playing) {
            me.startLoop()
        } else {
            me.renderFrame(performance.now(), true)
        }
    }

    /**
     * @summary Runs one fullscreen shader pass into a target or the canvas.
     * @param {Object} opts Options object
     * @param {String} opts.name Program name
     * @param {Object|null} opts.target Render target or null for the canvas
     * @param {Function} opts.setup Uniform setup callback receiving a setter
     * @protected
     */
    pass({name, setup, target}) {
        let me      = this,
            gl      = me.context,
            state   = me.glState,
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
                } else if (['uCurl', 'uDivergence', 'uDye', 'uFallback', 'uMask', 'uPressure', 'uSource', 'uVelocity'].includes(uniform)) {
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
     * @summary Pauses the render loop.
     */
    pause() {
        this.stopLoop()
    }

    /**
     * @summary Paints one frame and advances the solver when requested.
     * @param {Number} now Timestamp in milliseconds
     * @param {Boolean} [advance=false] True to step the solver
     * @protected
     */
    renderFrame(now, advance=false) {
        let me     = this,
            gl     = me.context,
            canvas = me.canvas;

        if (!gl || !canvas || !me.glState || !canvas.width || !canvas.height) {
            return
        }

        let rawDt = me.lastFrameMs ? (now - me.lastFrameMs) / 1000 : 0.016;

        me.lastFrameMs = now;
        me.fps         = rawDt > 0.05 ? me.fps * 0.8 + (1 / rawDt) * 0.2 : me.fps ? me.fps * 0.9 + (1 / Math.max(rawDt, 0.008)) * 0.1 : 1 / Math.max(rawDt, 0.008);

        if (advance) {
            let steps = Math.max(1, Math.min(4, Math.round(rawDt / 0.016)));

            if (me.fallback && me.cpu) {
                me.applySplats();

                for (let i=0; i < steps; i++) {
                    me.cpu.step({
                        dt       : 0.016,
                        viscosity: me.settings.viscosity,
                        vorticity: me.settings.vorticity,
                        wind     : me.settings.wind
                    })
                }

                me.uploadFallback()
            } else {
                for (let i=0; i < steps; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        me.display(now);
        me.frames++;

        if (me.telemetry) {
            me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                gl,
                glState         : me.glState,
                now,
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        if (!me.drawn) {
            me.drawn = true;
            me.resolveWaiters(true)
        }
    }

    /**
     * @summary Clears all fields back to clean laminar inflow and warms up the active obstacle field.
     * @param {Object} [data={}] Optional reset payload with `settingsRevision`
     */
    resetFlow(data={}) {
        let me = this;

        if (Number.isFinite(data?.settingsRevision)) {
            me.settingsRevision = data.settingsRevision
        }

        me.steps = 0;
        me.telemetry?.reset(false);

        if (me.cpu) {
            me.cpu.setObstacle(me.getObstacleConfig());
            me.cpu.reset(me.settings.wind);

            for (let i = 0; i < 4; i++) {
                me.cpu.step({
                    dt       : 0.016,
                    viscosity: me.settings.viscosity,
                    vorticity: me.settings.vorticity,
                    wind     : me.settings.wind
                })
            }

            me.uploadFallback()
        }

        if (me.glState && !me.fallback) {
            let gl = me.context;

            [me.glState.velocity, me.glState.dye, me.glState.pressure].forEach(pair => {
                [pair.read, pair.write].forEach(target => {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
                    gl.viewport(0, 0, target.width, target.height);

                    if (pair === me.glState.velocity) {
                        gl.clearColor(me.settings.wind, 0, 0, 1)
                    } else {
                        gl.clearColor(0, 0, 0, 1)
                    }

                    gl.clear(gl.COLOR_BUFFER_BIT)
                })
            });
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        }

        if (me.glState && !me.fallback) {
            let colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

            for (let i=0; i < 9; i++) {
                for (let x=0.03; x < 0.98; x += 0.018) {
                    me.splatPass({
                        pair  : me.glState.dye,
                        radius: 0.0006,
                        value : colors[i % 3].map(v => v * 0.025),
                        x,
                        y     : 0.12 + i * 0.095
                    })
                }
            }

            for (let i = 0; i < 4; i++) {
                me.stepGpu(0.016)
            }
        }

        if (me.context && me.canvas && me.glState) {
            me.renderFrame(performance.now(), false)
        }
    }

    /**
     * @summary Resolves pending whenDrawn promises.
     * @param {Boolean} value New value
     * @protected
     */
    resolveWaiters(value) {
        let waiters = this.waiters;

        this.waiters = [];
        waiters.forEach(resolve => resolve(value))
    }

    /**
     * @summary Resumes the render loop when playing.
     */
    resume() {
        let me = this;

        if (me.settings.playing) {
            me.startLoop()
        }
    }

    /**
     * @summary Downsamples solver pressure and velocity within the obstacle ROI into a compact 16x8 float target.
     * @param {Number[]} roi Normalized `[x0, y0, x1, y1]` bounds
     * @protected
     */
    runProbePass(roi) {
        let me    = this,
            state = me.glState;

        if (!state?.probe || !state.pressure?.read || !state.velocity?.read) {
            return
        }

        me.pass({name: 'probe', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uRoi', roi)
        }, target: state.probe})
    }

    /**
     * @summary Merges studio settings and rebuilds the obstacle mask when geometry changes.
     * @param {Object} data Settings patch
     */
    setSettings(data={}) {
        let me                                               = this,
            {canvasId, settingsRevision, windowId, ...patch} = data,
            geometry                                         = ['angle', 'obstacle', 'profile'].some(key => key in patch && patch[key] !== me.settings[key]),
            flowChanged                                      = ['viscosity', 'vorticity', 'wind'].some(key => key in patch && patch[key] !== me.settings[key]);

        if (Number.isFinite(settingsRevision)) {
            me.settingsRevision = settingsRevision
        }

        Object.assign(me.settings, patch);

        if (geometry && (me.glState || me.cpu)) {
            me.steps = 0;
            me.telemetry?.reset(false);
            me.uploadMask();

            if (me.cpu) {
                me.cpu.setObstacle(me.getObstacleConfig());
                me.cpu.reset(me.settings.wind);

                for (let i = 0; i < 4; i++) {
                    me.cpu.step({
                        dt       : 0.016,
                        viscosity: me.settings.viscosity,
                        vorticity: me.settings.vorticity,
                        wind     : me.settings.wind
                    })
                }
            } else if (me.glState && !me.fallback) {
                for (let i = 0; i < 4; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        if ((geometry || flowChanged || Number.isFinite(settingsRevision)) && (me.glState || me.cpu)) {
            me.telemetry?.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : me.glState,
                now             : performance.now(),
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        if (me.settings.playing) {
            me.startLoop()
        } else {
            me.stopLoop();

            if (me.context && me.glState) {
                me.renderFrame(performance.now(), false)
            }
        }
    }

    /**
     * @summary Adds a gaussian splat into a ping pong field.
     * @param {Object} opts Options object
     * @param {Object} opts.pair Ping pong field
     * @param {Number[]} opts.value Added value
     * @param {Number} opts.x Tunnel x coordinate
     * @param {Number} opts.y Tunnel y coordinate
     * @param {Number} opts.radius Squared brush radius
     * @protected
     */
    splatPass({pair, radius, value, x, y}) {
        let me = this;

        me.pass({name: 'splat', setup: set => {
            me.bindTex({set, target: pair.read, uniform: 'uSource', unit: 0});
            set('uAspect', me.glState.simW / me.glState.simH);
            set('uPoint', [x, y]);
            set('uRadius', radius);
            set('uValue', value)
        }, target: pair.write});
        pair.swap()
    }

    /**
     * @summary Starts the worker animation loop.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.running || !me.context || !me.glState) {
            return
        }

        me.running = true;

        let tick = now => {
            if (!me.running) {
                return
            }

            me.renderFrame(now, true);
            me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
        };

        me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
    }

    /**
     * @summary Advances the GPU stable fluids pipeline by one frame.
     * @param {Number} dt Time step in seconds
     * @protected
     */
    stepGpu(dt) {
        let me       = this,
            state    = me.glState,
            settings = me.settings,
            aspect   = state.simW / state.simH;

        me.applySplats();
        me.steps++;

        // A perfectly symmetric laminar start suppresses the Karman instability in a
        // dissipative solver, so the cylinder inflow carries a small alternating
        // transverse seed for its first 300 steps only, like the trip disturbance in
        // a real tunnel. After that the shedding has to sustain itself.
        let perturb = settings.obstacle === 'cylinder' && me.steps <= 300
            ? Math.sin(me.steps * 0.035) * settings.wind * 0.1
            : 0;

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.velocity.read, uniform: 'uSource', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', 0.9999 - settings.viscosity * 0.0006);
            set('uDt', dt);
            set('uIsVelocity', 1.0);
            set('uPerturb', perturb);
            set('uWind', settings.wind)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'curl', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.curl});

        me.pass({name: 'vorticity', setup: set => {
            me.bindTex({set, target: state.curl, uniform: 'uCurl', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uDt', dt);
            set('uStrength', settings.vorticity * 0.39)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'divergence', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.divergence});

        me.pass({name: 'clear', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uSource', unit: 0});
            set('uValue', 0.8)
        }, target: state.pressure.write});
        state.pressure.swap();

        for (let i=0; i < 20; i++) {
            me.pass({name: 'pressure', setup: set => {
                me.bindTex({set, target: state.divergence, uniform: 'uDivergence', unit: 0});
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 1})
            }, target: state.pressure.write});
            state.pressure.swap()
        }

        me.pass({name: 'gradient', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1})
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.dye.read, uniform: 'uSource', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', 0.994 - settings.viscosity * 0.004);
            set('uDt', dt);
            set('uIsVelocity', 0.0);
            set('uPerturb', 0);
            set('uWind', settings.wind)
        }, target: state.dye.write});
        state.dye.swap();
        me.injectSmoke()
    }

    /**
     * @summary Stops the worker animation loop.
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
     * @summary Resizes the drawing buffer and repaints.
     * @param {Object} size Canvas size payload
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas,
            dpr    = Math.min(1.75, size.devicePixelRatio || 1);

        me.canvasSize = size;

        if (!canvas || !size.width || !size.height) {
            return
        }

        canvas.width  = Math.max(1, Math.round(size.width * dpr));
        canvas.height = Math.max(1, Math.round(size.height * dpr));

        let desiredSimH = Math.max(64, Math.min(256, Math.round(256 * canvas.height / canvas.width)));

        if (me.glState && Math.abs(desiredSimH - me.glState.simH) > 12) {
            me.initGl()
        }

        me.renderFrame(performance.now(), false)
    }

    /**
     * @summary Uploads CPU fallback pixels into the display texture.
     * @protected
     */
    uploadFallback() {
        let me = this,
            gl = me.context;

        if (!gl || !me.cpu || !me.glState) {
            return
        }

        let pixels = me.cpu.renderPixels({light: me.theme === 'light', mode: me.settings.mode});

        gl.bindTexture(gl.TEXTURE_2D, me.glState.fallbackTex.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, me.cpu.width, me.cpu.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }

    /**
     * @summary Uploads the current obstacle mask texture.
     * @protected
     */
    uploadMask() {
        let me = this,
            gl = me.context;

        if (!gl || !me.glState) {
            return
        }

        let state = me.glState,
            mask  = FluidSolver.buildMask({
                angle  : me.settings.angle,
                height : state.simH,
                profile: me.settings.profile,
                shape  : me.settings.obstacle,
                width  : state.simW
            }),
            rgba  = new Uint8Array(state.simW * state.simH * 4);

        for (let i=0; i < mask.length; i++) {
            rgba[i * 4]     = mask[i];
            rgba[i * 4 + 3] = 255
        }

        gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, state.simW, state.simH, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }

    /**
     * @summary Resolves once a frame has painted.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        if (this.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => this.waiters.push(resolve))
    }
}

export default Neo.setupClass(TunnelRenderer);
