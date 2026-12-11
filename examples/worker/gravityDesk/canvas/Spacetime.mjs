import Base          from '../../../../src/core/Base.mjs';
import PhysicsEngine from './PhysicsEngine.mjs';

const vertex = `#version 300 es
layout(location=0) in vec3 point;
uniform vec2 size;
uniform bool ribbon;
out float fade;

void main() {
    fade = point.z;
    // One oversized triangle covers the sky. Ribbons use the same centered world as the lens.
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    vec2 pos = ribbon ? point.xy * vec2(1., -1.) * min(size.x, size.y) / (500. * size) : corner * 2. - 1.;
    gl_Position = vec4(pos, 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec4 bodies[${PhysicsEngine.capacity}]; // position, mass, kind
uniform int count;
uniform vec4 aim;
uniform float lens;
uniform bool grid, light, ribbon, aiming;
uniform vec3 ink;
in float fade;
out vec4 color;

float hash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(.1031, .1030, .0973));
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z);
}

float noiseAt(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
               mix(hash(i + vec2(0,1)), hash(i + 1.), f.x), f.y);
}

float stars(vec2 p, float spacing, float radius) {
    vec2 tile = floor(p / spacing);
    vec2 center = .1 + .8 * vec2(hash(tile), hash(tile + 31.));
    vec2 d = (fract(p / spacing) - center) * spacing;
    return hash(tile + 17.) * exp(-dot(d, d) / (radius * radius));
}

float segment(vec2 p, vec2 v) {
    return length(p - v * clamp(dot(p, v) / max(.001, dot(v, v)), 0., 1.));
}

void main() {
    if (ribbon) {
        color = vec4(ink, fade);
        return;
    }
    float pixel = 1000. / min(size.x, size.y);
    vec2 p = (gl_FragCoord.xy - size * .5) * vec2(pixel, -pixel);
    vec2 source = p, sheet = p;
    float potential = 0.;
    vec3 cyan = light ? vec3(.10,.25,.51) : vec3(.20,.86,1.);
    vec3 gold = light ? vec3(.65,.28,.04) : vec3(1.,.57,.18);
    vec3 glow = vec3(0.);
    float horizon = 0.;

    for (int i = 0; i < count; i++) {
        vec4 body = bodies[i];
        vec2 d = p - body.xy;
        float r2 = dot(d, d), r = sqrt(r2);
        float weight = sqrt(body.z / 8000.);
        // Thin-lens equation: aligned sources image onto a circle at r² = lens * mass.
        source -= lens * body.z * d / max(r2, 1.);
        float well = weight * inversesqrt(r2 + 4900.);
        potential += well;
        sheet += d * (105. * well);
        if (body.w > 1.5) {
            float radius = 16. + 37. * weight;
            float q = r / radius;
            horizon = max(horizon, 1. - smoothstep(.96, 1., q));
            glow += gold * (.68 * exp(-abs(q - 1.) * 3.) + 1.2 * exp(-abs(q - 1.) * 42.));
            // Foreshortened accretion disk with hot, finely separated bands.
            vec2 disk = mat2(.97, .24, -.24, .97) * d / radius;
            float band = length(disk * vec2(1., 4.5));
            float dust = noiseAt(vec2(band * 14., disk.x * 1.5));
            glow += gold * (.2 + dust) * exp(-abs(band - 1.85) * 1.35) * smoothstep(.85, 1.25, band);
        } else {
            float radius = (body.w > .5 ? 9. : 6.) + pow(body.z, .33);
            float q = r / radius;
            vec3 tint = body.w > .5 ? gold : cyan;
            glow += tint * (.7 * exp(-q * .42) + 1.3 * exp(-q * 1.45));
            glow += (light ? tint : vec3(1.)) * (1. - smoothstep(.82, 1., q));
        }
    }

    vec2 gas = source * .003;
    float cloud = noiseAt(gas) + .5 * noiseAt(gas * 3.) + .25 * noiseAt(gas * 9.);
    float mist = exp(-abs(gas.y + .52 * gas.x + cloud - .88) * 2.2) * cloud;
    float starlight = stars(source, 22., .88) * .64 + stars(source, 61., 1.4) * 1.1;
    // A bright fixed source lies behind the opening black hole, so its ring moves with the lens.
    starlight += 1.4 * exp(-length(source) * .19);
    vec3 sky = light ? vec3(.978,.957,.898) : vec3(.016,.027,.064);
    sky += (light ? vec3(-.09,-.09,-.03) : vec3(.048,.12,.20)) * mist;
    sky = mix(sky, light ? cyan : vec3(.79,.9,1.), min(starlight, 1.));

    if (grid) {
        sheet.y = sheet.y * 1.5 - 10300. * potential;
        vec2 uv = mat2(.94, .342, -.342, .94) * sheet / 65.;
        vec2 edge = abs(fract(uv + .5) - .5) / max(fwidth(uv), vec2(.001));
        float lines = 1. - smoothstep(.05, 1.1, min(edge.x, edge.y));
        sky = mix(sky, cyan, lines * (.18 + 19. * potential));
    }
    sky = light ? mix(sky, gold, clamp(glow.r, 0., 1.)) : sky + glow;
    if (light) sky = mix(sky, cyan, clamp(glow.b - glow.r * .06, 0., 1.));
    sky = mix(sky, light ? vec3(.095,.12,.24) : vec3(.004,.005,.012), horizon);

    if (aiming) {
        vec2 delta = p - aim.xy, v = aim.zw;
        vec2 dir = v / max(length(v), .001);
        vec2 tip = delta - v;
        vec2 wing = vec2(dir.y, -dir.x) * 7. * pixel;
        float arrow = min(segment(tip, -dir * 14. * pixel + wing), segment(tip, -dir * 14. * pixel - wing));
        float line = min(arrow, min(segment(delta, v), abs(length(delta) - 8. * pixel)));
        sky = mix(sky, light ? cyan : vec3(1.), 1. - smoothstep(.9, 2., line / pixel));
    }
    color = vec4(sky, 1.);
}`;

/**
 * @summary WebGL2 resources for the lensed star field and tapered world-space orbit ribbons.
 * @class Neo.examples.worker.gravityDesk.canvas.Spacetime
 * @extends Neo.core.Base
 */
class Spacetime extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.Spacetime'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.Spacetime',
        /** @member {WebGL2RenderingContext|null} gl=null */
        gl: null
    }

    /** @member {WebGLBuffer|null} buffer=null */
    buffer = null
    /** @member {Float32Array} field */
    field = new Float32Array(PhysicsEngine.capacity * 4)
    /** @member {WebGLProgram|null} program=null */
    program = null
    /**
     * @member {Object} uniforms
     */
    uniforms = {}
    /** @member {Float32Array} vertices */
    vertices = new Float32Array(PhysicsEngine.trailLength * 6)

    /**
     * @summary Links the sky and trail passes and allocates one reusable strip buffer.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {gl}    = me,
            program = me.program = gl.createProgram();

        for (let [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
            let shader = gl.createShader(type);

            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader)
        }

        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program) + gl.getAttachedShaders(program).map(shader => gl.getShaderInfoLog(shader)).join())
        }

        for (let key of ['aim', 'aiming', 'bodies', 'count', 'grid', 'ink', 'lens', 'light', 'ribbon', 'size']) {
            me.uniforms[key] = gl.getUniformLocation(program, key)
        }

        gl.useProgram(program);
        me.buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, me.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, me.vertices.byteLength, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    }

    /**
     * @summary Releases resources when a transferred canvas departs.
     */
    destroy() {
        let {gl, buffer, program} = this;

        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        super.destroy()
    }

    /**
     * @summary Sends the current masses and lens parameters to the sky pass, then blends the trails.
     * @param {Object} scene
     */
    draw({aim, bodies, grid, lens, light}) {
        let me                       = this,
            {field, gl, uniforms: u} = me,
            {width, height}          = gl.canvas;

        for (let i = 0; i < bodies.length; i++) {
            let {mass, type, x, y} = bodies[i];

            field[i * 4]     = x;
            field[i * 4 + 1] = y;
            field[i * 4 + 2] = mass;
            field[i * 4 + 3] = type === 'planet' ? 0 : type === 'star' ? 1 : 2
        }

        gl.viewport(0, 0, width, height);
        gl.disable(gl.BLEND);
        gl.uniform2f(u.size, width, height);
        gl.uniform1i(u.count, bodies.length);
        gl.uniform4fv(u.bodies, field);
        gl.uniform1i(u.light, light);
        gl.uniform1i(u.grid, grid);
        gl.uniform1f(u.lens, lens);
        gl.uniform1i(u.aiming, !!aim);
        aim && gl.uniform4f(u.aim, aim.x, aim.y, aim.vx, aim.vy);
        gl.uniform1i(u.ribbon, false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND);
        gl.uniform1i(u.ribbon, true);

        for (let body of bodies) {
            if (body.samples > 1 && body.type !== 'blackHole') {
                me.drawTrail(body, light)
            }
        }
    }

    /**
     * @summary Walks a wrapped trail oldest first, expanding each point along the path normal.
     * @param {Object} body
     * @param {Boolean} light
     */
    drawTrail({cursor, samples, trail, type, x, y}, light) {
        let {gl, uniforms, vertices} = this,
            index                    = (cursor + trail.length - samples * 2) % trail.length,
            planet                   = type === 'planet',
            width                    = 1800 / Math.min(gl.canvas.width, gl.canvas.height);

        for (let i = 0; i < samples; i++) {
            let px    = trail[index],
                py    = trail[index + 1],
                next  = (index + 2) % trail.length,
                dx    = (i + 1 === samples ? x : trail[next]) - px,
                dy    = (i + 1 === samples ? y : trail[next + 1]) - py,
                fade  = i / samples,
                scale = width * (.25 + fade) / (Math.hypot(dx, dy) || 1),
                pos   = i * 6;

            vertices[pos]     = px - dy * scale;
            vertices[pos + 1] = py + dx * scale;
            vertices[pos + 2] = fade * .82;
            vertices[pos + 3] = px + dy * scale;
            vertices[pos + 4] = py - dx * scale;
            vertices[pos + 5] = fade * .82;
            index             = next
        }

        if (light) {
            gl.uniform3f(uniforms.ink, planet ? .12 : .67, .26, planet ? .55 : .04)
        } else {
            gl.uniform3f(uniforms.ink, planet ? .17 : 1, planet ? .86 : .6, planet ? 1 : .24)
        }

        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, samples * 6);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, samples * 2)
    }
}

export default Neo.setupClass(Spacetime);
