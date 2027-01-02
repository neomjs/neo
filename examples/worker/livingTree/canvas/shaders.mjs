/**
 * The program of everything that shines. A vertex brings its three colour values as `TreeLayout#grow()` packs them: what it's made of
 * plus the time at which it's done, its strength, and the time of its birth. So winding the tree back or forth changes one uniform and
 * uploads nothing. Until it's done, a light has the ink for open work.
 *
 * While the time moves, `uWake` is 1, and what was just born unfolds and flares up. It falls to 0 once the time rests, so then exactly
 * those lights are there that are born by now.
 *
 * A chosen light comes with its day: `aFocus` says what steps back, `uLift` how far that has come, and `uChosen` is the light itself.
 *
 * A theme changes the inks only. By night they are light, and by day what the paper swallows, see `finish`.
 * @type {Object}
 */
export const growing = {
    vertex: `#version 300 es
layout(location = 0) in vec3  aPos;
layout(location = 1) in vec3  aCol;
layout(location = 2) in float aSize;
layout(location = 3) in vec2  aFocus;
uniform mat4  uMvp;
uniform vec3  uInks[6];   // wood, ticket, pull request, file, whatever is open, and the names
uniform int   uChosen;
uniform float uDim;
uniform float uDist;
uniform float uFlare;
uniform float uFloor;
uniform float uFocus;
uniform float uFork;
uniform float uLift;
uniform float uNow;
uniform float uRound;
uniform float uScale;
uniform float uWake;
out vec3  vCol;
out float vDepth;

// A young trunk is thin, and thinnest at its tip. The further something is from the axis, the less it moves
vec3 grown(vec3 place) {
    vec2  axis  = vec2(0.03 * sin(2.1 * place.y), 0.03 * cos(1.7 * place.y) - 0.03);
    vec2  aside = place.xz - axis;
    float tip   = 0.6 * min(uNow / uFork, 1.0);
    float girth = mix(0.24, 1.0, smoothstep(0.0, 0.95, pow(uNow, 0.8)));

    girth *= mix(1.0 - 0.8 * smoothstep(tip - 0.24, tip + 0.01, place.y), 1.0, smoothstep(0.9 * uFork, 1.2 * uFork, uNow));
    aside *= mix(girth, 1.0, smoothstep(0.06, 0.42, length(aside)));

    return vec3(axis.x + aside.x, place.y, axis.y + aside.y);
}

void main() {
    float done  = fract(aCol.x);
    float age   = uNow - aCol.z;
    float born  = smoothstep(0.0, 1e-6 + 0.006 * uWake, age);
    float fresh = born * exp(-42.0 * max(age, 0.0)) * uWake;
    float open  = done > 0.9995 ? 1.0 : 1.0 - smoothstep(-0.004, 0.004, uNow - done);
    int   kind  = int(aCol.x);

    // Many strands lie on each other, and teal and amber would make a grey
    open *= kind == 0 ? 0.35 : 1.0;

    gl_Position  = uMvp * vec4(grown(aPos), 1.0);
    vDepth       = gl_Position.w / uDist;
    vCol         = mix(uInks[kind], uInks[4], open) * aCol.y * born * (1.0 + uFlare * fresh);

    // What belongs to the chosen light gets brighter while the rest steps back
    float back   = mix(aFocus.x, aFocus.y, uFocus);
    vCol        *= mix(1.0, uDim, back) * (1.0 + uLift * (1.0 - back) * (kind == 0 ? 9.0 : 0.5));

    // What is smaller than a pixel and a half keeps that size and gets darker instead, or it would flicker while the tree turns
    float size   = max(aSize * uScale, uFloor) * mix(0.2, 1.0, born) * (1.0 + 0.9 * fresh) / max(vDepth, 0.1);

    if (uRound > 0.5 && gl_VertexID == uChosen) {
        size  = max(size * 1.6, 4.5 * uScale);
        vCol *= 3.0;
    }

    // A joint is only drawn as a point if it's a pearl on the strand of the chosen light, and there one is like the other
    if (uRound > 0.5 && aSize == 0.0) {
        vCol = uInks[open > 0.0 ? 4 : 5] * 6.0 * uLift;
    }

    gl_PointSize = max(size, 1.5);

    if (uRound > 0.5) {
        vCol *= pow(min(size / 1.5, 1.0), 2.0);
    }
}`,
    fragment: `#version 300 es
precision highp float;
in vec3  vCol;
in float vDepth;
uniform float uAlpha;
uniform float uRound;
out vec4 outColor;

void main() {
    float edge = 1.0;

    if (uRound > 0.5) {
        vec2 aside = gl_PointCoord * 2.0 - 1.0;
        edge = max(0.0, 1.0 - dot(aside, aside));
        edge *= edge;
    }

    // What is behind the trunk is a little darker than what is before it
    outColor = vec4(vCol * uAlpha * edge * clamp(1.75 - 0.8 * vDepth, 0.3, 1.15), 1.0);
}`
};

/**
 * One triangle that covers the picture.
 * @type {String}
 */
const cover = `#version 300 es
out vec2 vUv;
void main() {
    vUv         = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * Halves a picture, step by step, for the glow around the lights.
 * @type {Object}
 */
export const shrink = {
    vertex  : cover,
    fragment: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;
uniform vec2      uTexel;
out vec4 outColor;

void main() {
    vec3 sum = texture(uMap, vUv).rgb * 4.0;

    sum += texture(uMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture(uMap, vUv + uTexel * vec2(1.0, -1.0)).rgb;
    sum += texture(uMap, vUv + uTexel * vec2(-1.0,  1.0)).rgb + texture(uMap, vUv + uTexel * vec2(1.0,  1.0)).rgb;

    outColor = vec4(sum / 8.0, 1.0);
}`
};

/**
 * And the way back: each step is added to the one before, so the glow is bright close to a light and reaches far.
 * @type {Object}
 */
export const spread = {
    vertex  : cover,
    fragment: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uMap;
uniform vec2      uTexel;
uniform float     uGain;
out vec4 outColor;

void main() {
    vec3 sum = texture(uMap, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture(uMap, vUv + uTexel * vec2(2.0, 0.0)).rgb
             + texture(uMap, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture(uMap, vUv + uTexel * vec2(0.0, 2.0)).rgb;

    sum += 2.0 * (texture(uMap, vUv + uTexel * vec2(-1.0,  1.0)).rgb + texture(uMap, vUv + uTexel * vec2(1.0,  1.0)).rgb
                + texture(uMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture(uMap, vUv + uTexel * vec2(1.0, -1.0)).rgb);

    outColor = vec4(sum / 12.0 * uGain, 1.0);
}`
};

/**
 * From the sum of all lights to the colours of the screen.
 *
 * By night the sum is light before a dark sky. It keeps its hue while it rises, and only the hottest cores turn white. By day the sum
 * is ink on paper: what the strands and the leaves swallow of the white adds up, as it does with real ink.
 * @type {Object}
 */
export const finish = {
    vertex  : cover,
    fragment: `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uGlow;
uniform sampler2D uMap;
uniform vec4      uFrame;      // the place of the tree in the picture: its middle, and one over its size
uniform vec3      uGround;
uniform vec3      uHaze;
uniform float     uExposure;
uniform float     uGlowing;
uniform float     uIsDay;
out vec4 outColor;

float grain(vec2 place) {
    return fract(sin(dot(place, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
}

void main() {
    vec2 aside  = (gl_FragCoord.xy - uFrame.xy) * uFrame.zw;
    vec3 sum    = texture(uMap, vUv).rgb * uExposure + texture(uGlow, vUv).rgb * uGlowing;
    vec3 ground = uGround + uHaze * exp(-3.2 * dot(aside, aside));
    vec3 color;

    float peak = max(sum.r, max(sum.g, sum.b));

    if (uIsDay > 0.5) {
        // However much ink there is, it never gets darker than itself
        color = ground * exp(-sum / (1.0 + 0.3 * peak));
    } else {
        float rolled = peak / (1.0 + 0.92 * peak);

        color = sum * (rolled / max(peak, 1e-5));
        color = ground + mix(color, rolled * vec3(1.0, 0.93, 0.8), 0.72 * smoothstep(1.2, 9.0, peak));
    }

    // The grain is less than one step of a colour: without it the ground would show rings
    outColor = vec4(pow(color, vec3(1.0 / 2.2)) + grain(gl_FragCoord.xy) / 255.0, 1.0);
}`
};
