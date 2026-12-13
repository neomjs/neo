import Base                        from '../../../../src/core/Base.mjs';
import PhysicsEngine               from './PhysicsEngine.mjs';
import {traceOrbit, trailCapacity} from './trail.mjs';

const vertex = `#version 300 es
layout(location=0) in vec4 point;
uniform vec2 size;
uniform vec3 camera; // world-space center and units per device pixel
uniform bool ribbon, stream;
uniform int warmStart, shadowCount;
uniform vec4 bodies[${PhysicsEngine.capacity}];
out float fade, heat, disk, side;

void main() {
    fade = point.z;
    side = (gl_VertexID & 1) == 0 ? -1. : 1.;
    heat = stream ? smoothstep(55., 520., length(point.zw)) : 0.;
    disk = step(float(warmStart), float(gl_VertexID));
    gl_PointSize = mix(2.4, 4.2, heat) * clamp(1000. / (camera.z * 620.), .63, 1.2);
    // One oversized triangle covers the sky. Ribbons use the same centered world as the lens.
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    vec2 pos = ribbon || stream ? (point.xy - camera.xy) * vec2(2., -2.) / (camera.z * size) : corner * 2. - 1.;
    bool hidden = false;
    if (stream) {
        for (int i = 0; i < shadowCount; i++) {
            vec4 body = bodies[i];
            if (body.w > 1. && distance(point.xy, body.xy) < body.w) {
                hidden = true;
                break;
            }
        }
    }
    gl_Position = vec4(pos, hidden ? 2. : 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec3 camera; // world-space center and units per device pixel
uniform vec4 bodies[${PhysicsEngine.capacity}]; // position, mass, planet (0), star (1) or horizon radius (>1)
uniform int count, selected;
uniform vec4 aim;
uniform vec2 lightSource;
uniform float lens;
uniform bool grid, light, ribbon, aiming, stream;
uniform vec3 ink;
in float fade, heat, disk, side;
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

// Uneven dust lanes along an oblique galactic plane. Sample in lensed source space.
float dustLane(vec2 p) {
    vec2 uv = mat2(.86, .51, -.51, .86) * p * vec2(.0028, .005);
    float cloud = 0., amplitude = .5;
    vec2 q = uv;

    for (int i = 0; i < 6; i++) {
        cloud += amplitude * (noiseAt(q) - .5);
        q = mat2(1.7, -1.23, 1.23, 1.7) * q + 13.65;
        amplitude *= .57;
    }

    float distanceToPlane = abs(uv.y + cloud + .22);
    return exp(-distanceToPlane * 1.6) * smoothstep(-.21, .27, cloud + .08)
         * (.3 + .7 * smoothstep(.01, .2, abs(uv.y - cloud)));
}

float stars(vec2 p, float spacing, float radius) {
    vec2 tile = floor(p / spacing);
    vec2 center = .12 + .76 * vec2(hash(tile), hash(tile + 31.));
    vec2 d = (fract(p / spacing) - center) * spacing;
    float power = hash(tile + 17.);
    float dist = dot(d, d) / (radius * radius);
    return power * power * (exp(-dist) + .12 * exp(-dist * .1));
}

// Sharp diffraction rays around a compact luminous source.
float rays(vec2 d) {
    vec2 a = abs(d);
    return exp(-min(a.x, a.y) * 7. - max(a.x, a.y) * .55);
}

vec3 accretion(vec2 d, float q, vec3 gold) {
    vec2 disk = mat2(.97, .24, -.24, .97) * d;
    float band = length(disk * vec2(1., 5.2));
    float dust = noiseAt(vec2(band * 17., disk.x * 2.));
    float streaks = (.25 + dust) * exp(-abs(band - 1.75) * 1.18) * smoothstep(.8, 1.3, band);
    float rim = abs(q - 1.);
    vec3 hot = mix(gold, vec3(1., .94, .74), .45);
    return gold * (.36 * exp(-rim * 1.75) + streaks * (1.3 - .24 * disk.x))
         + hot * (1.5 * exp(-rim * 34.) + .6 * exp(-abs(band - 1.65) * 10.));
}

float segment(vec2 p, vec2 v) {
    return length(p - v * clamp(dot(p, v) / max(.001, dot(v, v)), 0., 1.));
}

void main() {
    if (stream) {
        vec2 point = gl_PointCoord * 2. - 1.;
        float strength = exp(-dot(point, point) * 3.6);
        vec3 cold = light ? vec3(.07,.22,.42) : vec3(.18,.63,1.);
        vec3 warm = light ? vec3(.61,.20,.04) : vec3(1.,.44,.11);
        vec3 tint = mix(mix(cold, warm, disk), light ? vec3(.13,.08,.23) : vec3(1.,.95,.86), heat);
        color = vec4(tint, strength * ((light ? .68 : .34) + .28 * heat));
        return;
    }
    if (ribbon) {
        // Interpolated strip coordinates keep the edge soft even without multisampling.
        float edge = max(.001, length(vec2(dFdx(side), dFdy(side))));
        color = vec4(ink, fade * smoothstep(0., 1.2 * edge, 1. - abs(side)));
        return;
    }
    float pixel = camera.z;
    vec2 p = camera.xy + (gl_FragCoord.xy - size * .5) * vec2(pixel, -pixel);
    vec2 source = p, sheet = p;
    float potential = 0.;
    vec3 cyan = light ? vec3(.10,.25,.51) : vec3(.35,.81,1.);
    vec3 gold = light ? vec3(.65,.28,.04) : vec3(1.,.51,.16);
    vec3 glow = vec3(0.), sphere = vec3(0.);
    float cover = 0., horizon = 0., focus = 0.;

    for (int i = 0; i < count; i++) {
        vec4 body = bodies[i];
        vec2 d = p - body.xy;
        float r2 = dot(d, d), r = sqrt(r2);
        float weight = sqrt(body.z / 8000.);
        if (i == selected) {
            float marker = body.w > 1. ? body.w : 12. + pow(body.z, .33);
            focus = 1. - smoothstep(.4, 1.5, abs((r - marker) / pixel - 8.));
        }
        // Thin-lens equation: aligned sources image onto a circle at r² = lens * mass.
        source -= lens * body.z * d / max(r2, 1.);
        float well = weight * inversesqrt(r2 + 4900.);
        potential += well;
        sheet += d * (135. * well);
        if (body.w > 1.) {
            float radius = body.w;
            float q = r / radius;
            horizon = max(horizon, 1. - smoothstep(.96, 1., q));
            if (q < 9.) glow += accretion(d / radius, q, gold);
        } else if (body.w > .5) {
            float radius = 8. + pow(body.z, .33);
            float q = r / radius;
            glow += gold * (exp(-q * .37) + 1.5 * exp(-q * 1.35));
            glow += vec3(1.,.86,.66) * (.95 * rays(d / radius) + 1. - smoothstep(.85, 1., q));
        } else {
            float radius = 11. + pow(body.z, .33);
            float q = r / radius;
            glow += cyan * .36 * exp(-abs(q - 1.) * 1.6);
            if (q < 1.1) {
                vec3 normal = vec3(d / radius, sqrt(max(0., 1. - q * q)));
                vec3 sun = normalize(vec3(lightSource - body.xy, 95.));
                float lit = smoothstep(-.18, .98, dot(normal, sun));
                sphere = mix(vec3(.026,.064,.14), vec3(.47,.85,1.), lit);
                sphere += vec3(.24,.36,.44) * pow(q, 5.);
                cover = 1. - smoothstep(1. - pixel / radius, 1.05, q);
            }
        }
    }

    float mist = dustLane(source);
    float grain = hash(floor(source)) - .5;
    vec3 sky = light ? vec3(.978,.957,.898) : vec3(.015,.022,.048);
    vec3 clouds = mix(vec3(.10,.22,.37), vec3(.48,.29,.18), smoothstep(-.55, .65, sin(source.x * .006)));
    sky += (light ? vec3(-.082,-.074,-.043) : clouds) * mist * (.8 + grain * .34);
    sky += grain * (light ? .026 : .013);

    if (grid) {
        sheet.y = sheet.y * 1.58 - 17000. * potential;
        vec2 uv = mat2(.94, .342, -.342, .94) * sheet / 81.;
        vec2 edge = abs(fract(uv + .5) - .5) / max(fwidth(uv), vec2(.001));
        float line = 1. - smoothstep(.04, 1., min(edge.x, edge.y));
        float strength = clamp(.055 + 25. * potential, .055, .46);
        sky = mix(sky, cyan, line * strength);
    }

    float starlight = stars(source, 14., .76) * (.57 + mist) + stars(source, 51., 1.4);
    starlight += 1.65 * stars(source, 137., 2.1);
    // An aligned background star forms the opening ring. The deflection changes with every orbit.
    starlight += 1.2 * exp(-length(source) * .23);
    sky = mix(sky, light ? cyan : vec3(.91,.94,1.), min(starlight, 1.));
    sky = light ? mix(sky, gold, clamp(glow.r, 0., 1.)) : sky + glow;
    sky = mix(sky, sphere, cover);
    sky = mix(sky, light ? vec3(.095,.12,.24) : vec3(.004,.005,.012), horizon);

    sky = mix(sky, light ? vec3(.07,.11,.28) : vec3(1.), focus * .9);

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
    /** @member {Float32Array} path */
    path = new Float32Array(trailCapacity * 3)
    /** @member {WebGLBuffer|null} points=null Persistent interleaved stream buffer. */
    points = null
    /** @member {WebGLProgram|null} program=null */
    program = null
    /**
     * @member {Object} uniforms
     */
    uniforms = {}
    /** @member {Float32Array} vertices */
    vertices = new Float32Array(trailCapacity * 6)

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

        for (let key of ['aim', 'aiming', 'bodies', 'camera', 'count', 'grid', 'ink', 'lens', 'light', 'lightSource', 'ribbon', 'selected', 'shadowCount', 'size', 'stream', 'warmStart']) {
            me.uniforms[key] = gl.getUniformLocation(program, key)
        }

        gl.useProgram(program);
        me.points = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, me.points);
        gl.bufferData(gl.ARRAY_BUFFER, PhysicsEngine.particleCount * 4 * Float32Array.BYTES_PER_ELEMENT, gl.STREAM_DRAW);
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

        gl.deleteBuffer(this.points);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        super.destroy()
    }

    /**
     * @summary Sends the current masses and lens parameters to the sky pass, then blends the trails.
     * @param {Object} scene
     * @param {OffscreenCanvasRenderingContext2D} [scene.target] Destination of a shared desk crop
     */
    draw({aim, bodies, camera, grid, lens, light, particles, selectedId, target, warmStart}) {
        let me                       = this,
            {field, gl, uniforms: u} = me,
            {width, height}          = target?.canvas ?? gl.canvas,
            pixel                    = camera?.pixel ?? 1000 / Math.min(width, height),
            source;

        for (let i = 0; i < bodies.length; i++) {
            let {mass, type, x, y} = bodies[i];

            if (type !== 'planet' && (!source || mass > source.mass)) {
                source = bodies[i]
            }

            field[i * 4]     = x;
            field[i * 4 + 1] = y;
            field[i * 4 + 2] = mass;
            field[i * 4 + 3] = type === 'planet' ? 0 : type === 'star' ? 1 : PhysicsEngine.horizonRadius(mass)
        }

        // Only grow the shared drawing buffer. Every camera renders at its own resolution.
        if (gl.canvas.width < width) {
            gl.canvas.width = width
        }

        if (gl.canvas.height < height) {
            gl.canvas.height = height
        }

        gl.viewport(0, 0, width, height);
        gl.disable(gl.BLEND);
        gl.uniform2f(u.size, width, height);
        gl.uniform3f(u.camera, camera?.x ?? 0, camera?.y ?? 0, pixel);
        gl.uniform1i(u.count, bodies.length);
        gl.uniform1i(u.selected, selectedId == null ? -1 : bodies.findIndex(body => body.id === selectedId));
        gl.uniform4fv(u.bodies, field);
        gl.uniform1i(u.light, light);
        gl.uniform2f(u.lightSource, source?.x ?? -400, source?.y ?? -600);
        gl.uniform1i(u.grid, grid);
        gl.uniform1f(u.lens, lens);
        gl.uniform1i(u.aiming, !!aim);
        aim && gl.uniform4f(u.aim, aim.x, aim.y, aim.vx, aim.vy);
        gl.uniform1i(u.ribbon, false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND);

        if (particles) {
            gl.bindBuffer(gl.ARRAY_BUFFER, me.points);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, particles);
            gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
            gl.uniform1i(u.shadowCount, camera ? bodies.length : 0);
            gl.uniform1i(u.warmStart, warmStart);
            gl.uniform1i(u.stream, true);
            gl.blendFunc(gl.SRC_ALPHA, light ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
            gl.drawArrays(gl.POINTS, 0, particles.length / 4);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.uniform1i(u.stream, false);
            gl.bindBuffer(gl.ARRAY_BUFFER, me.buffer);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
        }

        gl.uniform1i(u.ribbon, true);

        for (let body of bodies) {
            if (body.samples > 1 && body.type !== 'blackHole') {
                me.drawTrail(body, {light, pixel})
            }
        }

        if (target) {
            target.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, 0, 0, width, height)
        }
    }

    /**
     * @summary Expands the smooth path along its centered tangent with a soft tapered edge.
     * @param {Object} body
     * @param {Object} view
     */
    drawTrail(body, {light, pixel}) {
        let {gl, path, uniforms, vertices} = this,
            {type, x, y}                   = body,
            count                          = traceOrbit(body, path),
            planet                         = type === 'planet',
            lastDx                         = 0,
            lastDy                         = 0;

        if (!count) {
            return
        }

        for (let i = 0; i < count; i++) {
            let index = i * 3,
                prev  = Math.max(0, index - 3),
                next  = Math.min(count - 1, i + 1) * 3,
                px    = path[index],
                py    = path[index + 1],
                dx    = path[next] - path[prev],
                dy    = path[next + 1] - path[prev + 1],
                fade  = path[index + 2],
                alpha = fade * Math.min(1, Math.hypot(x - px, y - py) / 18),
                pos   = i * 6;

            // Keep the two sides of the strip in order across a reversal.
            if (!dx && !dy) {
                dx = px - path[prev];
                dy = py - path[prev + 1]
            }

            if (dx * lastDx + dy * lastDy < 0) {
                dx = -dx;
                dy = -dy
            }

            let scale = pixel * (.9 + 1.25 * fade) / (Math.hypot(dx, dy) || 1);

            lastDx = dx;
            lastDy = dy;

            vertices[pos]     = px - dy * scale;
            vertices[pos + 1] = py + dx * scale;
            vertices[pos + 2] = alpha;
            vertices[pos + 3] = px + dy * scale;
            vertices[pos + 4] = py - dx * scale;
            vertices[pos + 5] = alpha
        }

        if (light) {
            gl.uniform3f(uniforms.ink, planet ? .12 : .67, .26, planet ? .55 : .04)
        } else {
            gl.uniform3f(uniforms.ink, planet ? .17 : 1, planet ? .86 : .6, planet ? 1 : .24)
        }

        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * 6);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, count * 2)
    }
}

export default Neo.setupClass(Spacetime);
