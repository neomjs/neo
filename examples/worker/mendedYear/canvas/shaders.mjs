/**
 * What every surface shares: the room with its lights, and the way from light to a color of the screen. All colors are linear.
 *
 * There's one strong light, a window with bars by day and a round lamp by night, a narrow one behind the bowl that draws its edge,
 * and a pale card at its side: the wall leans outward, so it mirrors what stands on the table and not what hangs above.
 * `room()` is what a mirror sees in a direction, so porcelain and gold show the same room.
 */
const room = `
uniform vec3  uKey;       // toward the strong light
uniform vec3  uKeyColor;
uniform vec3  uKeyShape;  // half its width, half its height, and whether it has bars
uniform vec3  uBack;      // toward the light behind
uniform vec3  uBackColor;
uniform vec3  uCard;      // toward the card
uniform vec3  uCardColor;
uniform vec3  uAbove;     // what comes from the ceiling
uniform vec3  uBelow;     // and from the table

vec2 seenBy(vec3 way, vec3 light) {
    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), light));
    float ahead = dot(way, light);
    return ahead > 0.02 ? vec2(dot(way, side), dot(way, cross(light, side))) / ahead : vec2(1e3);
}

// The share says how much of the strong light, and of the one behind, is in the mirror
vec3 room(vec3 way, float blur, vec2 share) {
    vec3  light = mix(uBelow, uAbove, smoothstep(-0.35, 0.75, way.y));
    float soft  = 0.02 + blur;
    vec2  key   = seenBy(way, uKey);
    vec2  back  = seenBy(way, uBack);
    vec2  pane  = smoothstep(uKeyShape.xy + soft, uKeyShape.xy - soft, abs(key));
    float lamp  = smoothstep(uKeyShape.x + soft, uKeyShape.x - soft, length(key));
    vec2  bars  = smoothstep(vec2(0.0), vec2(0.035 + blur), abs(vec2(key.x, abs(key.y) - uKeyShape.y * 0.34)));
    vec2  strip = smoothstep(vec2(0.10, 0.9) + soft, vec2(0.10, 0.9) - soft, abs(back));
    vec2  card  = seenBy(way, uCard);
    float pale  = exp(-card.x * card.x / (0.34 + blur)) * smoothstep(2.4, 0.2, abs(card.y));

    light += share.x * uKeyColor * mix(lamp, pane.x * pane.y * mix(1.0, bars.x * bars.y, 0.75), uKeyShape.z);
    light += share.y * uBackColor * strip.x * strip.y;
    light += uCardColor * pale;
    return light;
}

vec3 encoded(vec3 light) {
    return mix(light * 12.92, 1.055 * pow(light, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, light));
}

vec3 develop(vec3 light) {
    return encoded(clamp(light * (2.51 * light + 0.03) / (light * (2.43 * light + 0.59) + 0.14), 0.0, 1.0));
}

float noise(vec2 at) {
    vec2 cell = floor(at), part = fract(at);
    part = part * part * (3.0 - 2.0 * part);
    #define DICE(p) fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453)
    return mix(mix(DICE(cell), DICE(cell + vec2(1.0, 0.0)), part.x), mix(DICE(cell + vec2(0.0, 1.0)), DICE(cell + vec2(1.0)), part.x), part.y);
}
`;

/**
 * How much of the strong light reaches a place in or on the bowl, and how much of the room it sees.
 */
const shade = `
// The rim is a circle. Seen from a place inside, the light has to come through it
float throughRim(vec3 at) {
    float rise = max(0.0, 0.95 - at.y);
    vec2  exit = at.xz + uKey.xz / uKey.y * rise;
    float soft = 0.015 + 0.16 * rise;
    return smoothstep(0.952 + soft, 0.952 - soft, length(exit));
}

float openness(float height, float isInside) {
    return mix(mix(0.30, 1.0, smoothstep(0.0, 0.45, height)), mix(0.24, 1.0, smoothstep(0.08, 0.98, height)), isInside);
}
`;

const head = `#version 300 es
precision highp float;
`;

/**
 * The bowl and the wheel stand on one table, seen through one lens. `uTurn` is the cosine and the sine of the angle by which the wheel
 * is turned, `uShift` moves the picture on the canvas.
 */
const lens = `
uniform mat4 uLens;
uniform vec2 uShift;
uniform vec2 uTurn;

vec3 turned(vec3 v) {
    return vec3(v.x * uTurn.x - v.z * uTurn.y, v.y, v.x * uTurn.y + v.z * uTurn.x);
}

vec4 onScreen(vec3 at) {
    vec4 screen = uLens * vec4(at, 1.0);
    screen.xy += uShift * screen.w;
    return screen;
}
`;

/**
 * The table behind everything: the ground of the page, with the light that falls on it and the shadow of the wheel.
 */
export const table = {
    vertex: `${head}
layout(location = 0) in vec2 aCorner;
out vec2 vCorner;
void main() {
    vCorner     = aCorner;
    gl_Position = vec4(aCorner, 0.999, 1.0);
}`,
    fragment: `${head}
in vec2 vCorner;
uniform vec2  uShift;
uniform vec3  uEye, uRight, uOver, uAhead;
uniform vec2  uWide;
uniform vec3  uGround;     // as the page has it, not linear
uniform vec3  uPool;
uniform vec3  uKey;
uniform float uDark;
out vec4 color;

void main() {
    vec2  spot = (vCorner - uShift) * uWide;
    vec3  way  = normalize(uAhead + uRight * spot.x + uOver * spot.y);
    vec3  tone = uGround;

    if (way.y < -0.001) {
        vec3  at    = uEye + way * ((-0.16 - uEye.y) / way.y);
        float far   = length(at.xz);
        vec2  off   = at.xz + uKey.xz / uKey.y * 0.16;
        float wheel = smoothstep(1.73, 1.25, length(off));
        float fade  = smoothstep(9.0, 2.0, far);

        tone += uPool * exp(-far * far / 3.0) * fade;
        tone *= 1.0 - uDark * wheel * fade;
    }

    // Half a step of the screen, scattered, so the soft light shows no rings
    tone += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    color = vec4(tone, 1.0);
}`
};

/**
 * The wheel: a disc that turns once in a year, with the months around its edge.
 */
export const wheel = {
    vertex: `${head}${lens}
layout(location = 0) in vec3 aPoint;
layout(location = 1) in vec3 aNormal;
out vec3 vPoint;
out vec3 vNormal;
out vec2 vFlat;
void main() {
    vPoint      = turned(aPoint);
    vNormal     = turned(aNormal);
    vFlat       = aPoint.xz;
    gl_Position = onScreen(vPoint);
}`,
    fragment: `${head}${room}
in vec3 vPoint;
in vec3 vNormal;
in vec2 vFlat;
uniform vec3      uEye;
uniform vec3      uWood;
uniform vec3      uInk;
uniform sampler2D uMonths;
uniform sampler2D uDay;     // the day of the hand, in words
uniform vec3      uBand;    // the inner and the outer edge of the months, and the day of the hand as a part of the year
out vec4 color;

// A shadow of the bowl: from here toward the light, does the way lead through one of its circles?
float bowlShade(vec3 at) {
    float shade = 0.0;
    for (int i = 0; i < 9; i++) {
        float part   = float(i) / 8.0;
        float height = 0.02 + 0.93 * part;
        float radius = mix(0.42, 1.0, 1.0 - pow(1.0 - part, 2.3));
        float soft   = 0.02 + 0.22 * height;
        shade = max(shade, smoothstep(radius + soft, radius - soft, length(at.xz + uKey.xz / uKey.y * height)));
    }
    return shade;
}

void main() {
    vec3  normal = normalize(vNormal);
    vec3  toEye  = normalize(uEye - vPoint);
    float far    = length(vFlat);
    float angle  = atan(vFlat.x, vFlat.y) / 6.2831853;
    // Both halves have the same grain, so it closes where the angle jumps
    float grain  = noise(vec2(far * 90.0, abs(angle) * 6.0)) * 0.6 + noise(vec2(far * 310.0, abs(angle) * 14.0)) * 0.4;
    vec3  tone   = uWood * (0.86 + 0.28 * grain);
    float isTop  = step(0.9, normal.y);
    float inBand = (far - uBand.x) / (uBand.y - uBand.x);

    // The angle jumps at one place of the wheel, and a coarser text would be taken there. So the jump is left out of its steps
    vec2  spot   = vec2(angle, inBand);
    vec2  across = dFdx(spot);
    vec2  down   = dFdy(spot);

    across.x -= round(across.x);
    down.x   -= round(down.x);

    float ink    = isTop * step(0.0, inBand) * step(inBand, 1.0) * textureGrad(uMonths, spot, across, down).a;

    // The hand comes from under the bowl, where it goes on up the wall. The name of its day stands on the edge below
    float off    = (fract(angle - uBand.z + 0.5) - 0.5) * 6.2831853 * far;
    vec2  name   = vec2(off / 1.04 + 0.5, -vPoint.y / 0.16);
    float hand   = 0.6 * isTop * smoothstep(0.007, 0.003, abs(off)) * step(0.4, far) * step(inBand, -0.05);

    hand = max(hand, (1.0 - isTop) * step(0.0, name.x) * step(name.x, 1.0) * step(name.y, 1.0) * texture(uDay, name).a);
    float lit    = max(0.0, dot(normal, uKey)) * (1.0 - bowlShade(vPoint) * isTop);
    float near   = mix(1.0, smoothstep(0.32, 1.15, far) * 0.75 + 0.25, isTop);
    vec3  light  = uKeyColor * 0.16 * lit + mix(uBelow, uAbove, normal.y * 0.5 + 0.5) * near;
    float fresnel = 0.03 + 0.5 * pow(1.0 - max(0.0, dot(normal, toEye)), 5.0);

    tone  = mix(tone, uInk, ink * 0.92);
    light = tone * light + room(reflect(-toEye, normal), 0.35, vec2(1.0)) * fresnel * 0.35 * near;
    light = mix(light, uInk, hand);
    color = vec4(develop(light), 1.0);
}`
};

/**
 * The glazed wall. The hand of the potter is in the normal, faint rings as a wheel leaves them, and the mark lies at the bottom, where
 * only those find it who look into the bowl.
 */
export const clay = {
    vertex: `${head}${lens}
layout(location = 0) in vec3 aPoint;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aInside;
out vec3  vPoint;
out vec3  vNormal;
out vec3  vOwn;
out float vInside;
void main() {
    vPoint      = turned(aPoint);
    vNormal     = turned(aNormal);
    vOwn        = aPoint;
    vInside     = aInside;
    gl_Position = onScreen(vPoint);
}`,
    fragment: `${head}${room}${shade}
in vec3  vPoint;
in vec3  vNormal;
in vec3  vOwn;
in float vInside;
uniform vec3 uEye;
uniform vec3 uGlaze;
uniform vec3 uInk;
uniform vec2 uGloss;   // how much of the room the glaze mirrors, and how much light goes through thin clay
uniform vec2 uWell;    // the radius and the height of the flat bottom
uniform vec3 uBand;    // its last part is the day of the hand as a part of the year
uniform vec2 uReach;   // the height to which the hand goes up on the outside, and down on the inside
uniform sampler2D uSign;
out vec4 color;

void main() {
    float angle   = atan(vOwn.x, vOwn.z);
    float rings   = sin(vOwn.y * 74.0 + 1.8 * sin(angle) + 0.9 * sin(3.0 * angle + 1.0)) + 0.6 * sin(vOwn.y * 41.0 - 1.3 * sin(2.0 * angle));
    vec3  normal  = normalize(vNormal + vec3(0.0, 0.011 * rings, 0.0));
    vec3  toEye   = normalize(uEye - vPoint);
    float facing  = max(0.0, dot(normal, toEye));
    float open    = openness(vOwn.y, vInside);
    float reach   = mix(1.0, throughRim(vPoint), vInside);
    float lit     = max(0.0, dot(normal, uKey) * 0.86 + 0.14) * reach;
    float thin    = smoothstep(0.55, 0.97, vOwn.y) * uGloss.y;
    vec3  soft    = (mix(uBelow, uAbove, normal.y * 0.5 + 0.5) + uGlaze * uKeyColor * 0.15 * vInside) * open;
    vec3  tone    = uGlaze * (0.965 + 0.07 * noise(vec2(abs(angle) * 9.0, vOwn.y * 14.0)));
    float sign_   = vInside * step(vOwn.y, uWell.y) * texture(uSign, vOwn.xz / uWell.x / 1.6 + 0.5).a;

    // The hand goes up the wall to the rim: this far the year has come. With a chosen bug it ends in a dot, where its crack passes the
    // day on which it was found. On the inside of the wall it comes down to it
    float off     = (fract(angle / 6.2831853 - uBand.z + 0.5) - 0.5) * 6.2831853 * length(vOwn.xz);
    float past    = vOwn.y - mix(uReach.x, uReach.y, vInside);
    float hand    = smoothstep(0.007, 0.003, abs(off)) * step(0.1, vOwn.y) * step(mix(past, -past, vInside), 0.0);

    hand = max(hand * mix(0.4, 0.6, uGloss.y), step(uReach.x, 0.94) * smoothstep(0.021, 0.017, length(vec2(off, past))));

    tone = mix(tone, uInk * 0.6, sign_ * mix(0.5, 0.35, uGloss.y));
    float fresnel = 0.045 + 0.955 * pow(1.0 - facing, 5.0);
    // Inside and on the rim, a light in the mirror would be taken for a thing
    vec3  mirror  = room(reflect(-toEye, normal), 0.03, vec2(0.0, (1.0 - vInside) * smoothstep(0.97, 0.93, vOwn.y))) * mix(open, 1.0, 0.25) * mix(1.0, 0.35 + 0.65 * reach, vInside);

    vec3 light = tone * (uKeyColor * 0.30 * lit + soft + uKeyColor * thin * 0.05) + mirror * fresnel * uGloss.x;
    color = vec4(develop(mix(light, uInk, hand)), 1.0);
}`
};

/**
 * The seams: a crack while the bug is open, and a bead of gold from its fix on. `aSeam` holds the way along the crack (0 to 1), the
 * side of the bead (-1 or 1), and the days of the finding and the fix.
 */
export const seam = {
    vertex: `${head}${lens}
layout(location = 0) in vec3 aPoint;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aSide;
layout(location = 3) in vec4 aSeam;
layout(location = 4) in vec3 aBug;     // half the width, the number of the crack, and whether it runs inside
layout(location = 5) in vec2 aEnds;    // the days on which the cracks open that this one ends on
uniform float     uPixel;              // the length of a pixel at the distance 1
uniform float     uDate;
uniform vec2      uPace;               // the days in which a crack opens, and in which gold fills it
uniform float     uChosen;
uniform float     uHalo;               // pixels of light around a seam. 0 draws the seams themselves
uniform float     uMeant;              // the pixels to either side that a seam that is meant has at least
uniform vec3      uEye;
uniform float     uFocus;              // how far everything steps back behind the seams that are meant
uniform float     uSearch;             // whether a word is searched
uniform sampler2D uFound;              // 1 for each crack the word finds
out vec3  vPoint;
out vec3  vNormal;
out vec3  vSide;
out vec3  vSeam;
out vec3  vTime;
out float vCover;
out float vInside;
out float vOn;
out float vHeight;
out float vGrain;
out float vCore;
void main() {
    int   number = int(aBug.y + 0.5);
    float chosen = float(abs(aBug.y - uChosen) < 0.5);
    float found  = uSearch * texelFetch(uFound, ivec2(number % 128, number / 128), 0).r;
    vec3  at     = turned(aPoint);
    vec3  normal = turned(aNormal);
    vec3  side   = turned(aSide);
    vec3  look   = normalize(uEye - at);

    // Where one sees the wall from the side, a pixel of the screen takes more of it
    float along  = dot(cross(side, normal), look);
    float pixel  = uPixel * onScreen(at).w;
    float slant  = max(0.12, abs(dot(normal, look)) / sqrt(max(1e-4, 1.0 - along * along)));
    vec2  gone   = (uDate - aSeam.zw + 0.001) / uPace * 1.02 - aSeam.x;     // how far the crack and the gold are past this spot
    float least  = 0.6 * pixel / slant;
    float half_  = aBug.x;

    // A crack that has nothing to end on yet runs out in a tip
    vec2  loose  = step(uDate, aEnds);
    half_ *= mix(1.0, smoothstep(0.0, 0.4, aSeam.x), loose.x) * mix(1.0, smoothstep(0.0, 0.4, 1.0 - aSeam.x), loose.y);
    half_  = max(half_, pixel / slant * uMeant * uFocus * max(chosen, found));

    // Beside the bead there's room for its soft edge. Its light lies on the wall, so it gets narrower with it
    float core   = max(half_, least);
    float unit   = uHalo > 0.0 ? pixel : pixel / slant;
    float wide   = core + max(1.0, uHalo) * unit;

    // On the rim one sees a bead from its side, and a high one would look like a pin
    vPoint      = at + normal * min(half_, 0.006) * mix(0.55, 0.1, smoothstep(0.93, 0.955, aPoint.y));
    vNormal     = normal;
    vSide       = side;
    vTime       = vec3(gone, uDate - aSeam.w);
    vCover      = min(1.0, half_ / least);
    vCore       = core / unit;
    vGrain      = smoothstep(1.5, 5.0, half_ / least);
    vInside     = aBug.z;
    vOn         = max(found, chosen);
    vHeight     = aPoint.y;

    // The light goes on around both ends, so the shortest seam has some, too
    float tip = uHalo > 0.0 ? step(1.0, aSeam.x) - step(aSeam.x, 0.0) : 0.0;

    vSeam       = vec3(aSeam.x, aSeam.y * wide / core, tip * wide / core);
    gl_Position = onScreen(vPoint + (side * aSeam.y + cross(side, normal) * tip) * wide);

    // Light has a seam that is meant, and a crack as long as it's open. However thin that one is, it's red and not pink
    float isOpen = step(aSeam.z, uDate) * step(uDate, aSeam.w);
    vCover = max(vCover, isOpen);
    if (uHalo > 0.0 && max(vOn, isOpen) < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
    fragment: `${head}${room}${shade}
in vec3  vPoint;
in vec3  vNormal;
in vec3  vSide;
in vec3  vSeam;     // the way along the crack, and how far beside its middle and beyond its end, where 1 is the edge of the bead
in vec3  vTime;     // how far the crack and the gold are past this spot, and the days since the fix
in float vCover;
in float vInside;
in float vOn;
in float vHeight;
in float vGrain;    // a thin seam is too narrow for its grains
in float vCore;     // half the width of the bead, in pixels
uniform vec3  uEye;
uniform vec3  uGold;
uniform vec3  uBreak;
uniform vec2  uGloss;
uniform float uFocus;
uniform float uHalo;
out vec4 color;

void main() {
    if (vTime.x < 0.0) discard;

    float across = vSeam.y;
    float isGold = smoothstep(0.0, 0.02, vTime.y);
    vec3  own    = mix(uBreak, uGold, isGold);

    if (uHalo > 0.0) {
        float off  = length(vec2(max(0.0, abs(across) - 1.0), vSeam.z)) * vCore / uHalo;
        // Where one is meant, no other has light
        float glow = exp(-off * off * 5.0) * smoothstep(1.0, 0.7, off) * mix(mix(0.55, 0.35, uGloss.y), vOn * 0.5, uFocus);

        color = vec4(encoded(own), 1.0) * glow;
        return;
    }

    float bend   = clamp(across, -0.97, 0.97);
    vec3  normal = normalize(vNormal * sqrt(1.0 - bend * bend) + vSide * bend * 0.92);
    vec3  toEye  = normalize(uEye - vPoint);
    float open   = openness(vHeight, vInside);
    float reach  = mix(1.0, throughRim(vPoint), vInside);

    // Gold is laid on by hand and as powder: its bead is uneven, and grains of it catch the light
    vec2  spot   = vec2(dot(vPoint, normalize(cross(vNormal, vSide))), across * 0.012) * 260.0;
    vec3  rough  = normal + (vec3(noise(spot), noise(spot + 31.0), noise(spot + 67.0)) - 0.5) * 0.5 * vGrain;
    vec3  mirror = room(reflect(-toEye, normalize(rough)), 0.24, vec2(1.0));
    float lit    = max(0.0, dot(normal, uKey)) * reach;
    vec3  soft   = mix(uBelow, uAbove, normal.y * 0.5 + 0.5) * open;
    float fresh  = exp(-max(0.0, vTime.z) / 5.0);
    vec3  seen   = mirror * mix(open, 1.0, 0.4) * mix(1.0, mix(mix(0.4, 0.65, uGloss.y), 1.0, reach), vInside) + 0.30 * uKeyColor * lit + (0.35 + 0.6 * (1.0 - reach) * uGloss.y) * soft;
    float bright = dot(seen, vec3(0.3, 0.6, 0.1));
    vec3  metal  = uGold * seen * 0.52;

    // Where it's brightest, gold is nearly white
    metal += vec3(1.0, 0.78, 0.45) * 0.30 * smoothstep(0.7, 2.6, bright);
    metal += uGold * fresh * 0.30;
    metal *= mix(1.0, 0.35, smoothstep(0.70, 1.0, abs(across)));
    metal *= mix(1.0, mix(0.50, 0.92, vGrain), uGloss.y);    // on white a thin seam needs weight
    metal *= mix(1.0, 0.62, vInside * (1.0 - uGloss.y));     // by night the far wall is darker than the near one

    // A crack is a groove: one edge in the light, the other one in its own shade. It glows, so what is open can't be missed
    vec3  groove = uBreak * (0.10 * uKeyColor * lit + soft + mix(1.0, 0.45, uGloss.y)) * mix(0.75, 1.3, smoothstep(-1.0, 1.0, across * sign(dot(vSide, uKey))));
    vec3  light  = mix(groove, metal, isGold);
    float cover  = vCover * clamp((1.0 - abs(across)) * vCore + 0.5, 0.0, 1.0);

    // What is meant shows its own color, whatever the light, and everything else steps back
    vec3  plain  = encoded(own * mix(1.0, 0.62, uGloss.y) * (0.7 + 0.3 * sqrt(1.0 - bend * bend)));
    vec3  tone   = develop(light * mix(1.0, vOn > 0.5 ? 1.0 : 0.9, uFocus));

    tone   = mix(tone, plain, vOn > 0.5 ? 0.85 * uFocus : 0.0);
    cover *= mix(1.0, vOn > 0.5 ? 1.0 : mix(0.7, 0.5, uGloss.y), uFocus);
    color  = vec4(tone, 1.0) * cover;
}`
};
