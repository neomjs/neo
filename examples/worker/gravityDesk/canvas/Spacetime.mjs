import Base          from '../../../../src/core/Base.mjs';
import PhysicsEngine from './PhysicsEngine.mjs';

const vertex = `layout(location=0) in vec4 point;
uniform bool ribbon, stream;
uniform int warmStart, shadowCount;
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

const fragment = `uniform int count, selected;
uniform vec4 aim;
uniform vec2 lightSource;
uniform float lens;
uniform bool grid, light, ribbon, aiming, stream;
uniform vec3 ink;
// The palette and geometry the 2D chart shares: SpaceSurface.colors and SpaceSurface.geometry.
uniform vec3 aimColor, cyanColor, focusColor, goldColor, horizonColor, planetLit, planetShade, skyColor, starCore, starsColor;
uniform vec4 shape;    // planet base, star base, marker base, radius exponent
uniform vec3 gridSpec; // spacing, squash, tilt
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
    vec3 cyan = cyanColor;
    vec3 gold = goldColor;
    vec3 glow = vec3(0.), sphere = vec3(0.);
    float cover = 0., horizon = 0., focus = 0.;

    for (int i = 0; i < count; i++) {
        vec4 body = bodies[i];
        vec2 d = p - body.xy;
        float r2 = dot(d, d), r = sqrt(r2);
        float weight = sqrt(body.z / 8000.);
        if (i == selected) {
            float marker = body.w > 1. ? body.w : shape.z + pow(body.z, shape.w);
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
            float radius = shape.y + pow(body.z, shape.w);
            float q = r / radius;
            glow += gold * (exp(-q * .37) + 1.5 * exp(-q * 1.35));
            glow += starCore * (.95 * rays(d / radius) + 1. - smoothstep(.85, 1., q));
        } else {
            float radius = shape.x + pow(body.z, shape.w);
            float q = r / radius;
            glow += cyan * .36 * exp(-abs(q - 1.) * 1.6);
            if (q < 1.1) {
                vec3 normal = vec3(d / radius, sqrt(max(0., 1. - q * q)));
                vec3 sun = normalize(vec3(lightSource - body.xy, 95.));
                float lit = smoothstep(-.18, .98, dot(normal, sun));
                sphere = mix(planetShade, planetLit, lit);
                sphere += vec3(.24,.36,.44) * pow(q, 5.);
                cover = 1. - smoothstep(1. - pixel / radius, 1.05, q);
            }
        }
    }

    float mist = dustLane(source);
    float grain = hash(floor(source)) - .5;
    vec3 sky = skyColor;
    vec3 clouds = mix(vec3(.10,.22,.37), vec3(.48,.29,.18), smoothstep(-.55, .65, sin(source.x * .006)));
    sky += (light ? vec3(-.082,-.074,-.043) : clouds) * mist * (.8 + grain * .34);
    sky += grain * (light ? .026 : .013);

    if (grid) {
        sheet.y = sheet.y * gridSpec.y - 17000. * potential;
        vec2 uv = mat2(cos(gridSpec.z), sin(gridSpec.z), -sin(gridSpec.z), cos(gridSpec.z)) * sheet / gridSpec.x;
        vec2 edge = abs(fract(uv + .5) - .5) / max(fwidth(uv), vec2(.001));
        float line = 1. - smoothstep(.04, 1., min(edge.x, edge.y));
        float strength = clamp(.055 + 25. * potential, .055, .46);
        sky = mix(sky, cyan, line * strength);
    }

    float starlight = stars(source, 14., .76) * (.57 + mist) + stars(source, 51., 1.4);
    starlight += 1.65 * stars(source, 137., 2.1);
    // An aligned background star forms the opening ring. The deflection changes with every orbit.
    starlight += 1.2 * exp(-length(source) * .23);
    sky = mix(sky, starsColor, min(starlight, 1.));
    sky = light ? mix(sky, gold, clamp(glow.r, 0., 1.)) : sky + glow;
    sky = mix(sky, sphere, cover);
    sky = mix(sky, horizonColor, horizon);

    sky = mix(sky, focusColor, focus * .9);

    if (aiming) {
        vec2 delta = p - aim.xy, v = aim.zw;
        vec2 dir = v / max(length(v), .001);
        vec2 tip = delta - v;
        vec2 wing = vec2(dir.y, -dir.x) * 7. * pixel;
        float arrow = min(segment(tip, -dir * 14. * pixel + wing), segment(tip, -dir * 14. * pixel - wing));
        float line = min(arrow, min(segment(delta, v), abs(length(delta) - 8. * pixel)));
        sky = mix(sky, aimColor, 1. - smoothstep(.9, 2., line / pixel));
    }
    color = vec4(sky, 1.);
}`;

/**
 * @summary WebGL2 resources for the lensed star field and tapered world-space orbit ribbons.
 * @class Neo.examples.worker.gravityDesk.canvas.Spacetime
 * @extends Neo.core.Base
 */
class Spacetime extends Base {
    /**
     * The sky-pass colour uniforms and the scene palette role each one takes.
     * @member {Object} paletteUniforms
     * @static
     */
    static paletteUniforms = {
        aimColor    : 'aim',
        cyanColor   : 'cyan',
        focusColor  : 'focus',
        goldColor   : 'gold',
        horizonColor: 'horizon',
        planetLit   : 'planetLit',
        planetShade : 'planetShade',
        skyColor    : 'sky',
        starCore    : 'starCore',
        starsColor  : 'stars'
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.Spacetime'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.Spacetime',
        /** @member {Class} engineClass The simulation class supplying the scene. */
        engineClass: PhysicsEngine,
        /** @member {WebGL2RenderingContext|null} gl=null */
        gl: null
    }

    /** @member {WebGLBuffer|null} buffer=null */
    buffer = null
    /** @member {Float32Array} field */
    field = null
    /** @member {Object|null} inks=null The trail colours of the uploaded palette, as `vec3` floats. */
    inks = null
    /** @member {Object|null} palette=null The scene palette last uploaded to the sky pass. */
    palette = null
    /** @member {Float32Array} path */
    path = null
    /** @member {WebGLBuffer|null} points=null Persistent interleaved stream buffer. */
    points = null
    /** @member {WebGLProgram|null} program=null */
    program = null
    /**
     * @member {Object} uniforms
     */
    uniforms = {}
    /** @member {Float32Array} vertices */
    vertices = null

    /**
     * @summary Links the sky and trail passes and allocates one reusable strip buffer. A program that fails to link
     * destroys this instance before the error leaves, because its creator never receives it.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me                                       = this,
            {engineClass, gl}                        = me,
            {capacity, particleCount, trailCapacity} = engineClass,
            program                                  = me.program = gl.createProgram(),
            header                                   = `#version 300 es
precision highp float;
uniform vec2 size;
uniform vec3 camera; // world-space center and units per device pixel
uniform vec4 bodies[${capacity}]; // position, mass, planet (0), star (1) or horizon radius (>1)
`,
            error;

        me.set({
            field   : new Float32Array(capacity * 4),
            path    : new Float32Array(trailCapacity * 3),
            vertices: new Float32Array(trailCapacity * 6)
        });

        for (let [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
            let shader = gl.createShader(type);

            gl.shaderSource(shader, header + source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
            gl.deleteShader(shader)
        }

        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            error = new Error(gl.getProgramInfoLog(program) + gl.getAttachedShaders(program).map(shader => gl.getShaderInfoLog(shader)).join());
            me.destroy();
            throw error
        }

        for (let key of ['aim', 'aimColor', 'aiming', 'bodies', 'camera', 'count', 'cyanColor', 'focusColor', 'goldColor', 'grid',
            'gridSpec', 'horizonColor', 'ink', 'lens', 'light', 'lightSource', 'planetLit', 'planetShade', 'ribbon', 'selected',
            'shadowCount', 'shape', 'size', 'skyColor', 'starCore', 'starsColor', 'stream', 'warmStart']) {
            me.uniforms[key] = gl.getUniformLocation(program, key)
        }

        gl.useProgram(program);
        me.points = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, me.points);
        gl.bufferData(gl.ARRAY_BUFFER, particleCount * 4 * Float32Array.BYTES_PER_ELEMENT, gl.STREAM_DRAW);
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
     * @summary Draws one scene: the lensed sky, the tracer stream, then the orbit ribbons.
     * @param {Object} scene The scene description `SpaceSurface#draw` builds for either renderer
     * @param {OffscreenCanvasRenderingContext2D} [scene.target] Destination of a shared desk crop
     */
    draw(scene) {
        let me              = this,
            {gl}            = me,
            {target}        = scene,
            {height, width} = target?.canvas ?? gl.canvas;

        // Only grow the shared drawing buffer. Every camera renders at its own resolution.
        if (gl.canvas.width < width) {
            gl.canvas.width = width
        }

        if (gl.canvas.height < height) {
            gl.canvas.height = height
        }

        gl.viewport(0, 0, width, height);
        me.usePalette(scene.colors);
        me.drawSky(scene);
        scene.particles && me.drawStream(scene);
        me.drawTrails(scene);

        if (target) {
            target.drawImage(gl.canvas, 0, gl.canvas.height - height, width, height, 0, 0, width, height)
        }
    }

    /**
     * @summary The full-screen sky pass: masses, lensing, the warped grid, horizons and the selection.
     * @param {Object} scene
     * @protected
     */
    drawSky({aim, bodies, camera, geometry, grid, lens, light, pixel, selectedId, target}) {
        let {engineClass, field, gl, uniforms: u} = this,
            {height, width}                       = target?.canvas ?? gl.canvas,
            source;

        for (let i = 0; i < bodies.length; i++) {
            let {mass, type, x, y} = bodies[i];

            if (type !== 'planet' && (!source || mass > source.mass)) {
                source = bodies[i]
            }

            field[i * 4]     = x;
            field[i * 4 + 1] = y;
            field[i * 4 + 2] = mass;
            field[i * 4 + 3] = type === 'planet' ? 0 : type === 'star' ? 1 : engineClass.horizonRadius(mass)
        }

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
        gl.uniform4f(u.shape, geometry.planetBase, geometry.starBase, geometry.markerBase, geometry.radiusExponent);
        gl.uniform3f(u.gridSpec, geometry.gridSpacing, geometry.gridSquash, geometry.gridTilt);
        gl.uniform1i(u.aiming, !!aim);
        aim && gl.uniform4f(u.aim, aim.x, aim.y, aim.vx, aim.vy);
        gl.uniform1i(u.ribbon, false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND)
    }

    /**
     * @summary The tracer disks as blended points, hidden behind black-hole horizons.
     * @param {Object} scene
     * @protected
     */
    drawStream({bodies, camera, light, particles, warmStart}) {
        let me                = this,
            {gl, uniforms: u} = me;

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

    /**
     * @summary Expands the smooth path along its centered tangent with a soft tapered edge.
     * @param {Object} body
     * @param {Object} scene
     */
    drawTrail(body, {pixel}) {
        let {engineClass, gl, inks, path, uniforms, vertices} = this,
            {type, x, y}                                      = body,
            count                                             = engineClass.traceOrbit(body, path),
            planet                                            = type === 'planet',
            lastDx                                            = 0,
            lastDy                                            = 0;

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

        gl.uniform3fv(uniforms.ink, planet ? inks.planet : inks.star);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * 6);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, count * 2)
    }

    /**
     * @summary The tapered orbit ribbons of every body with history, except black holes.
     * @param {Object} scene
     * @protected
     */
    drawTrails(scene) {
        let me = this;

        me.gl.uniform1i(me.uniforms.ribbon, true);

        for (let body of scene.bodies) {
            if (body.samples > 1 && body.type !== 'blackHole') {
                me.drawTrail(body, scene)
            }
        }
    }

    /**
     * @summary Links a sky on `gl`, or returns `null` when its program does not link. The failed instance has
     * already released what it created, and the caller still owns `gl`.
     * @param {WebGL2RenderingContext} gl The context to draw with
     * @param {Class} [engineClass=PhysicsEngine] The owner of the simulation limits
     * @returns {Neo.examples.worker.gravityDesk.canvas.Spacetime|null}
     */
    static link(gl, engineClass=PhysicsEngine) {
        try {
            return Neo.create(this, {engineClass, gl})
        } catch (error) {
            console.error('Gravity Desk: the WebGL sky did not link', error);
            return null
        }
    }

    /**
     * @summary The three floats of a `#rrggbb` colour, as a `vec3` uniform takes them.
     * @param {String} hex
     * @returns {Number[]}
     * @protected
     */
    rgb(hex) {
        return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    }

    /**
     * @summary Uploads the scene palette when it differs from the last one, including the trail inks.
     * @param {Object} colors The resolved palette of the drawing surface (`getColors()`)
     * @protected
     */
    usePalette(colors) {
        let me                = this,
            {gl, uniforms: u} = me;

        if (colors !== me.palette) {
            me.palette = colors;
            me.inks    = {planet: me.rgb(colors.planetTrail), star: me.rgb(colors.starTrail)};

            for (let [uniform, role] of Object.entries(me.constructor.paletteUniforms)) {
                gl.uniform3fv(u[uniform], me.rgb(colors[role]))
            }
        }
    }
}

export default Neo.setupClass(Spacetime);
