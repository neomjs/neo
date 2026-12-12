/**
 * @summary Shared WebGL2 GLSL 300 es Navier-Stokes shader sources for Aether Tunnel bench and desk renderers.
 *
 * Extracted so single-window {@link Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer} and multi-window
 * {@link Neo.examples.worker.aetherTunnel.canvas.DeskRenderer} execute identical advection, vorticity confinement,
 * divergence, Jacobi pressure projection, gradient subtraction, probe readback, and display passes.
 */

export const VERTEX = `#version 300 es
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

export const SHADERS = {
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

const SAMPLER_UNIFORMS = new Set([
    'uCurl', 'uDivergence', 'uDye', 'uFallback', 'uMask', 'uPressure', 'uSource', 'uVelocity'
]);

/**
 * @summary Binds a WebGL texture target to a texture unit and assigns its sampler uniform.
 * @param {WebGL2RenderingContext} gl
 * @param {Object} opts
 */
export function bindGlTex(gl, {set, target, uniform, unit}) {
    set(uniform, unit);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, target.texture)
}

/**
 * @summary Compiles and links one GLSL 300 es program with uniform location caching.
 * @param {WebGL2RenderingContext} gl
 * @param {String} fragment
 * @returns {Object}
 */
export function compileGlProgram(gl, fragment) {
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
 * @summary Creates a ping-pong pair of RGBA16F render targets.
 * @param {Object} opts
 * @returns {Object}
 */
export function createGlPair({filter, gl, height, width}) {
    return {
        read : createGlTarget({filter, format: gl.RGBA, gl, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
        write: createGlTarget({filter, format: gl.RGBA, gl, height, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width}),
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
 */
export function createGlTarget({filter, format, gl, height, internalFormat, type, width}) {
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
 * @summary Executes one fullscreen WebGL2 shader pass against `target` or the default framebuffer.
 * @param {Object} opts
 */
export function runGlPass({canvas, gl, name, setup, state, target}) {
    let program = state.programs[name],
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
    gl.viewport(0, 0, target ? target.width : canvas.width, target ? target.height : canvas.height);
    set('uMask', 7);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
    set('uTexel', [1 / state.simW, 1 / state.simH]);
    setup(set);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null)
}
