/**
 * @module Neo.util.canvas.PosterExport
 * @summary Pure internal tiled poster renderer for `Neo.canvas.GraphScene`.
 *
 * Partitions an output picture into WebGL2 framebuffer tiles (`<= 2,048` px per side including padding), preserves
 * any active `setView` projection/scaling/label window, enforces a single scene/focus generation boundary across
 * every worker yield, expands lines to screen-space ribbons and large points to instanced billboards above live
 * scale, composites premultiplied tiles over transparent or solid backgrounds, and draws globally placed high-DPI
 * labels once onto the output `OffscreenCanvas` or streaming PNG buffer.
 */

import {encodeAsync} from './PngEncoder.mjs';
import {
    blendSpriteRgba,
    compositeTile,
    computeMaxPointSize,
    computeMaxWorkingSize,
    createPosterError,
    fitText,
    maxPixels,
    maxSide,
    maxTilePadding,
    maxTileSize,
    maxTiles,
    minTileSize,
    packPathSegments,
    packSegments,
    parseBackground,
    planTiles,
    probeMaxAllocatableSize,
    probeMaxFramebufferTileSize,
    resolveTilePadding,
    validateDimensions,
    validateTileOptions
} from './PosterPlan.mjs';

export {
    compositeTile,
    computeMaxPointSize,
    computeMaxWorkingSize,
    createPosterError,
    fitText,
    maxPixels,
    maxSide,
    maxTilePadding,
    maxTileSize,
    maxTiles,
    minTileSize,
    packPathSegments,
    packSegments,
    parseBackground,
    planTiles,
    probeMaxAllocatableSize,
    probeMaxFramebufferTileSize,
    resolveTilePadding,
    validateDimensions,
    validateTileOptions
};

const
    pngAsyncPixels       = 4_000_000,
    ribbonQuad           = new Float32Array([0, -0.5,  1, -0.5,  0, 0.5,  1, 0.5]),
    ribbonScaleThreshold = 1.25,
    segmentChunkSize     = 16_384,
    unitQuad             = new Float32Array([-0.5, -0.5,  0.5, -0.5,  -0.5, 0.5,  0.5, 0.5]);

/**
 * Instanced screen-space circle billboards matching `GraphScene`'s round point SDF without
 * `ALIASED_POINT_SIZE_RANGE` clamping or tile-edge point-centre culling.
 * @type {Object}
 */
const billboardShaders = {
    vertex: `#version 300 es
layout(location = 0) in vec3  aPos;
layout(location = 1) in vec3  aCol;
layout(location = 2) in float aSize;
layout(location = 3) in vec2  aFocus;
layout(location = 4) in vec2  aCorner;
layout(location = 5) in highp float aBirth;
uniform mat4  uMvp;
uniform vec2  uFullSize;
uniform vec4  uTileRect;
uniform float uDim;
uniform float uDist;
uniform float uFloor;
uniform float uFocus;
uniform float uScale;
uniform highp float uTime;
out vec3  vCol;
out float vDepth;
out float vKeep;
out vec2  vLocal;
out highp float vAlive;
void main() {
    vec4 clip = uMvp * vec4(aPos, 1.0);
    if (clip.w <= 0.0 || clip.z < -clip.w || clip.z > clip.w) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    vDepth = clip.w / uDist;
    float diam = max(aSize * uScale, uFloor) / max(vDepth, 0.1);
    vec2 fullPx = vec2((clip.x / clip.w * 0.5 + 0.5) * uFullSize.x, (0.5 - clip.y / clip.w * 0.5) * uFullSize.y);
    vec2 px = fullPx + aCorner * diam;
    vec2 tileNdc = vec2((px.x - uTileRect.x) / uTileRect.z * 2.0 - 1.0, 1.0 - (px.y - uTileRect.y) / uTileRect.w * 2.0);
    gl_Position = vec4(tileNdc, 0.0, 1.0);
    vCol   = aCol;
    vKeep  = mix(1.0, uDim, mix(aFocus.x, aFocus.y, uFocus));
    vLocal = aCorner;
    vAlive = aBirth <= uTime ? 1.0 : 0.0;
}`,
    fragment: `#version 300 es
precision highp float;
in vec3  vCol;
in float vDepth;
in float vKeep;
in vec2  vLocal;
in highp float vAlive;
uniform float uAlpha;
out vec4 outColor;
void main() {
    if (vAlive < 1.0) discard;
    float d2 = dot(vLocal, vLocal);
    if (d2 > 0.25) discard;
    float edge  = smoothstep(0.25, 0.16, d2);
    float alpha = uAlpha * vKeep * edge * clamp(1.6 - vDepth * 0.7, 0.4, 1.0);
    outColor = vec4(vCol * alpha, alpha);
}`
};

/**
 * Instanced screen-space triangle ribbons for upscaled poster edges and paths. Endpoints project in full-picture
 * clip space before mapping into each tile, keeping tile seams mathematically identical.
 * @type {Object}
 */
const ribbonShaders = {
    vertex: `#version 300 es
layout(location = 0) in vec3 aPosA;
layout(location = 1) in vec3 aPosB;
layout(location = 2) in vec3 aColA;
layout(location = 3) in vec3 aColB;
layout(location = 4) in vec2 aFocusA;
layout(location = 5) in vec2 aFocusB;
layout(location = 6) in vec2 aQuad;
uniform mat4  uMvp;
uniform vec2  uFullSize;
uniform vec4  uTileRect;
uniform float uDim;
uniform float uDist;
uniform float uFocus;
uniform float uLineWidth;
out vec3  vCol;
out float vDepth;
out float vKeep;
out float vAcross;
void main() {
    vec4 clipA = uMvp * vec4(aPosA, 1.0);
    vec4 clipB = uMvp * vec4(aPosB, 1.0);
    vec3 colA  = aColA;
    vec3 colB  = aColB;
    vec2 focA  = aFocusA;
    vec2 focB  = aFocusB;
    float nearA = clipA.z + clipA.w;
    float nearB = clipB.z + clipB.w;
    if (nearA <= 0.0 && nearB <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    if (nearA <= 0.0) {
        float t = nearA / (nearA - nearB);
        clipA = mix(clipA, clipB, t); colA = mix(colA, colB, t); focA = mix(focA, focB, t);
    } else if (nearB <= 0.0) {
        float t = nearA / (nearA - nearB);
        clipB = mix(clipA, clipB, t); colB = mix(colA, colB, t); focB = mix(focA, focB, t);
    }
    vec2 pxA = vec2((clipA.x / clipA.w * 0.5 + 0.5) * uFullSize.x, (0.5 - clipA.y / clipA.w * 0.5) * uFullSize.y);
    vec2 pxB = vec2((clipB.x / clipB.w * 0.5 + 0.5) * uFullSize.x, (0.5 - clipB.y / clipB.w * 0.5) * uFullSize.y);
    vec2 dir = pxB - pxA;
    float len = length(dir);
    if (len < 1e-4) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    vec2 normal = vec2(-dir.y, dir.x) / len;
    float expand = uLineWidth + 1.0;
    vec2 px = mix(pxA, pxB, aQuad.x) + normal * (aQuad.y * expand);
    vec2 tileNdc = vec2((px.x - uTileRect.x) / uTileRect.z * 2.0 - 1.0, 1.0 - (px.y - uTileRect.y) / uTileRect.w * 2.0);
    gl_Position = vec4(tileNdc, 0.0, 1.0);
    vCol    = mix(colA, colB, aQuad.x);
    vDepth  = mix(clipA.w, clipB.w, aQuad.x) / uDist;
    vec2 foc = mix(focA, focB, aQuad.x);
    vKeep   = mix(1.0, uDim, mix(foc.x, foc.y, uFocus));
    vAcross = aQuad.y * expand;
}`,
    fragment: `#version 300 es
precision highp float;
in vec3  vCol;
in float vDepth;
in float vKeep;
in float vAcross;
uniform float uAlpha;
uniform float uLineWidth;
out vec4 outColor;
void main() {
    float dist  = abs(vAcross);
    float halfW = uLineWidth * 0.5;
    float aa    = 1.0 - smoothstep(max(0.0, halfW - 0.5), halfW + 0.5, dist);
    if (aa <= 0.0) discard;
    float alpha = uAlpha * vKeep * aa * clamp(1.6 - vDepth * 0.7, 0.4, 1.0);
    outColor = vec4(vCol * alpha, alpha);
}`
};

/**
 * @summary Creates a temporary instanced VAO pairing a surface's existing GPU point buffers with a unit quad.
 * @param {Object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {WebGLBuffer} options.quadBuffer Unit quad vertex buffer
 * @param {Object} options.surface Uploaded surface `{buffers, count, focus}`
 * @returns {WebGLVertexArrayObject}
 */
function createBillboardVao({gl, quadBuffer, surface}) {
    let vao = gl.createVertexArray();

    gl.bindVertexArray(vao);

    [[0, surface.buffers[0], 3], [1, surface.buffers[1], 3], [2, surface.buffers[2], 1]].forEach(([loc, buf, size]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(loc, 1)
    });

    if (surface.focus) {
        gl.bindBuffer(gl.ARRAY_BUFFER, surface.focus);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(3, 1)
    } else {
        gl.disableVertexAttribArray(3);
        gl.vertexAttrib2f(3, 0, 0)
    }

    if (surface.births) {
        gl.bindBuffer(gl.ARRAY_BUFFER, surface.births);
        gl.enableVertexAttribArray(5);
        gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(5, 1)
    } else {
        gl.disableVertexAttribArray(5);
        gl.vertexAttrib1f(5, 0)
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(4, 0);

    gl.bindVertexArray(null);

    return vao
}

/**
 * @summary Creates a temporary instanced ribbon VAO and dynamic instance buffer for line-segment quads.
 * @param {Object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {WebGLBuffer} options.quadBuffer Ribbon quad vertex buffer
 * @returns {{buffer: WebGLBuffer, vao: WebGLVertexArrayObject}}
 */
function createRibbonVao({gl, quadBuffer}) {
    let buffer = gl.createBuffer(),
        vao    = gl.createVertexArray(),
        stride = 64;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

    [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 3, 36], [4, 2, 48], [5, 2, 56]].forEach(([loc, size, offset]) => {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
        gl.vertexAttribDivisor(loc, 1)
    });

    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(6, 0);

    gl.bindVertexArray(null);

    return {buffer, vao}
}

/**
 * @summary Draws one point surface as either instanced billboard quads or native `gl.POINTS`.
 * @param {Object} options
 * @param {Number} options.alpha Opacity
 * @param {Object|null} options.billboard Compiled billboard program
 * @param {WebGLVertexArrayObject|null} options.billboardVao Instanced VAO for `surface`
 * @param {Number} options.dim Focus dim opacity share
 * @param {Number} options.dist Camera orbit distance
 * @param {Number} options.floor Near-look floor in poster pixels
 * @param {Number} options.focusShare Focus ease share
 * @param {Number[]} options.fullSize `[fullWidth, fullHeight]`
 * @param {WebGL2RenderingContext} options.gl
 * @param {Float32Array} options.MFull Full-picture MVP matrix
 * @param {Float32Array} options.Mtile Tile-cropped MVP matrix
 * @param {Object} options.program Standard `GraphScene` program
 * @param {Number} options.scale Poster point scale
 * @param {Object} options.surface Uploaded surface `{count, vao}`
 * @param {Number[]} options.tileRect `[x, y, width, height]` in full-picture pixels
 * @param {Boolean} options.useBillboards True to draw instanced quad billboards
 */
function drawPoints({
    alpha, billboard, billboardVao, dim, dist, floor, focusShare, fullSize,
    gl, MFull, Mtile, program, scale, surface, tileRect, time, useBillboards
}) {
    if (!surface?.count) {
        return
    }

    if (useBillboards) {
        gl.useProgram(billboard.id);
        gl.uniformMatrix4fv(billboard.uMvp, false, MFull);
        gl.uniform2f(billboard.uFullSize, fullSize[0], fullSize[1]);
        gl.uniform4f(billboard.uTileRect, tileRect[0], tileRect[1], tileRect[2], tileRect[3]);
        gl.uniform1f(billboard.uDist, dist);
        gl.uniform1f(billboard.uDim, dim);
        gl.uniform1f(billboard.uFocus, focusShare);
        gl.uniform1f(billboard.uFloor, floor);
        gl.uniform1f(billboard.uScale, scale);
        gl.uniform1f(billboard.uAlpha, alpha);
        gl.uniform1f(billboard.uTime, time ?? 0);
        gl.bindVertexArray(billboardVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, surface.count);
        return
    }

    gl.useProgram(program.id);
    gl.uniformMatrix4fv(program.uMvp, false, Mtile);
    gl.uniform1f(program.uDist, dist);
    gl.uniform1f(program.uDim, dim);
    gl.uniform1f(program.uFocus, focusShare);
    gl.uniform1f(program.uFloor, floor);
    gl.uniform1f(program.uScale, scale);
    gl.uniform1f(program.uRound, 1);
    gl.uniform1f(program.uAlpha, alpha);
    gl.uniform1f(program.uTime, time ?? 0);
    gl.bindVertexArray(surface.vao);
    gl.drawArrays(gl.POINTS, 0, surface.count)
}

/**
 * @summary Streams packed line segments in bounded chunks to the instanced ribbon program.
 * @param {Object} options
 * @param {Number} options.alpha Opacity
 * @param {Float32Array} options.data Packed segment instances (16 floats per segment)
 * @param {Number} options.dim Focus dim opacity share
 * @param {Number} options.dist Camera orbit distance
 * @param {Number} options.focusShare Focus ease share
 * @param {Number[]} options.fullSize `[fullWidth, fullHeight]`
 * @param {WebGL2RenderingContext} options.gl
 * @param {Number} options.lineWidth Ribbon stroke width in poster pixels
 * @param {Float32Array} options.MFull Full-picture MVP matrix
 * @param {Object} options.ribbon `{buffer, program, vao}`
 * @param {Number[]} options.tileRect `[x, y, width, height]` in full-picture pixels
 */
function drawRibbonSegments({alpha, data, dim, dist, focusShare, fullSize, gl, lineWidth, MFull, ribbon, tileRect}) {
    let total = data.length / 16;

    if (!total) {
        return
    }

    let {buffer, program, vao} = ribbon;

    gl.useProgram(program.id);
    gl.uniformMatrix4fv(program.uMvp, false, MFull);
    gl.uniform2f(program.uFullSize, fullSize[0], fullSize[1]);
    gl.uniform4f(program.uTileRect, tileRect[0], tileRect[1], tileRect[2], tileRect[3]);
    gl.uniform1f(program.uDist, dist);
    gl.uniform1f(program.uDim, dim);
    gl.uniform1f(program.uFocus, focusShare);
    gl.uniform1f(program.uLineWidth, lineWidth);
    gl.uniform1f(program.uAlpha, alpha);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

    for (let offset = 0; offset < total; offset += segmentChunkSize) {
        let count = Math.min(segmentChunkSize, total - offset),
            slice = offset === 0 && count === total ? data : data.subarray(offset * 16, (offset + count) * 16);

        gl.bufferData(gl.ARRAY_BUFFER, slice, gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
    }
}

/**
 * @summary Places and renders all snapshotted scene labels and near-look names globally across the full picture,
 * then clips and draws the active view crop onto the output 2D context or flat RGBA buffer.
 * @param {Object} options
 * @param {Function} options.assertValid Generation guard invoked after every yield
 * @param {Object} options.camera Camera snapshot
 * @param {Number} options.cropX Full-picture crop left offset in poster pixels
 * @param {Number} options.cropY Full-picture crop top offset in poster pixels
 * @param {OffscreenCanvasRenderingContext2D|null} [options.ctx=null] Output 2D canvas context
 * @param {Number} options.effectiveRatio Drawing ratio (`devicePixelRatio * posterScale`)
 * @param {Number} options.floor Near-look point floor in poster pixels
 * @param {Float32Array|null} options.focusDims Focus dim pairs snapshot
 * @param {Uint32Array|null} options.focused Focused node indices snapshot
 * @param {Number} options.fullHeight Full picture height in poster pixels
 * @param {Number} options.fullWidth Full picture width in poster pixels
 * @param {Function} options.GraphScene Static math constructor
 * @param {Number} options.height Output poster height in pixels
 * @param {Object} options.labelStyle Snapshotted label style
 * @param {String} options.level Active LOD level
 * @param {Float32Array} options.MFull Full-picture MVP matrix
 * @param {Object} options.nearStyle Snapshotted near-look style
 * @param {Uint8ClampedArray|null} [options.rgba=null] Optional flat poster RGBA destination buffer
 * @param {Number} options.scale Poster point scale
 * @param {Object} options.scene Snapshotted scene object (never re-read from the live renderer)
 * @param {Number} options.share Near-look arrival share (`0..1`)
 * @param {Number} [options.time=null] The shown moment in scene-relative units, or `null` for all
 * @param {Number} options.width Output poster width in pixels
 * @param {Function|null} [options.yieldTask=null] Optional async yield invoked between label chunks
 * @returns {Promise<void>}
 */
async function renderLabels({
    assertValid, camera, cropX, cropY, ctx = null, effectiveRatio, floor, focusDims, focused,
    fullHeight, fullWidth, GraphScene, height, labelStyle, level, MFull, nearStyle, rgba = null,
    scale, scene, share, time = null, width, yieldTask
}) {
    if (!scene || (!scene.labels?.nodes.length && (!scene.names || share <= 0))) {
        return
    }

    let {family, gap, lift, max, outline, size, weight} = labelStyle,
        pad                                             = Math.ceil(outline * effectiveRatio) + 1,
        at                                              = point => GraphScene.project(MFull, point[0], point[1], point[2], fullWidth, fullHeight),
        depthOf                                         = ([x, y, z]) => (MFull[3] * x + MFull[7] * y + MFull[11] * z + MFull[15]) / camera.dist,
        dims                                            = focused?.length ? focusDims : null,
        dimmed                                          = node => dims?.[node * 2 + 1] === 1,
        born                                            = node => {
            let {births, lod} = scene, relative = scene.births && time !== null ? time : null;

            if (relative === null) {
                return true
            }

            if (level === 'far' && lod?.births) {
                return lod.births[lod.clusterOf[node]] <= relative
            }

            return !births || births[node] <= relative
        },
        measureCanvas                                   = new OffscreenCanvas(1, 1),
        measureCtx                                      = measureCanvas.getContext('2d'),
        own                                             = [],
        names                                           = [];

    if (scene.labels?.nodes.length) {
        let {color, nodes, outline: stroke, sizes, texts} = scene.labels,
            fonts                                         = Array.from(sizes, fontSize => `${weight} ${fontSize * effectiveRatio}px ${family}`),
            boxes                                         = texts.map((text, index) => {
                measureCtx.font = fonts[index];

                return [Math.ceil(measureCtx.measureText(text).width) + 2 * pad, Math.ceil(sizes[index] * effectiveRatio * 1.3) + 2 * pad]
            }),
            points  = GraphScene.labelAnchors({lod: level === 'far' ? scene.lod : null, nodes, positions: scene.positions}),
            anchors = Array.from(nodes, (node, index) => born(node) ? at(points.subarray(index * 3, index * 3 + 3)) : null),
            radii   = floor > 0 ? Array.from(nodes, (node, index) => floor / Math.max(depthOf(points.subarray(index * 3, index * 3 + 3)), 0.1) / 2) : null,
            centres = GraphScene.labelCentres({anchors, boxes, lift: lift * effectiveRatio, radii});

        nodes.forEach((node, index) => own.push({
            alpha : 1,
            box   : boxes[index],
            centre: centres[index],
            color,
            font  : fonts[index],
            node,
            stroke,
            text  : texts[index]
        }))
    }

    if (share > 0 && scene.names) {
        let {positions, sizes}              = scene,
            {color, outline: stroke, texts} = scene.names,
            labelled                        = new Set(scene.labels?.nodes),
            cellWidth                       = Math.ceil(nearStyle.width * effectiveRatio) + 2 * pad,
            cellHeight                      = Math.ceil(size * effectiveRatio * 1.3) + 2 * pad,
            room                            = cellWidth - 2 * pad,
            font                            = `${weight} ${size * effectiveRatio}px ${family}`,
            {candidates}                    = nearStyle,
            named                           = node => texts[node] !== '' && !labelled.has(node),
            nodes                           = GraphScene.nearestNodes({accept: node => named(node) && born(node) && !dimmed(node), limit: candidates, positions, target: camera.target});

        if (dims) {
            nodes.push(...GraphScene.nearestNodes({accept: node => named(node) && born(node) && dimmed(node), limit: candidates - nodes.length, positions, target: camera.target}))
        }

        measureCtx.font = font;

        let widths  = nodes.map(node => measureCtx.measureText(texts[node]).width),
            anchors = nodes.map(node => at(positions.subarray(node * 3, node * 3 + 3))),
            boxes   = widths.map(textWidth => [Math.min(cellWidth, Math.ceil(textWidth) + 2 * pad), cellHeight]),
            radii   = nodes.map(node => GraphScene.pointSize({depth: depthOf(positions.subarray(node * 3, node * 3 + 3)), floor, scale, size: sizes[node]}) / 2),
            centres = GraphScene.labelCentres({anchors, boxes, lift: lift * effectiveRatio, radii});

        nodes.forEach((node, index) => names.push({
            alpha : share,
            box   : boxes[index],
            centre: centres[index],
            color,
            font,
            node,
            room,
            stroke,
            text  : texts[node]
        }))
    }

    let candidates = [...own, ...names];

    dims && (candidates = [...candidates.filter(label => !dimmed(label.node)), ...candidates.filter(label => dimmed(label.node))]);

    let placed = GraphScene.placeLabels({
        anchors: candidates.map(label => label.centre),
        boxes  : candidates.map(label => label.box),
        gap    : gap * effectiveRatio,
        height : fullHeight,
        max,
        width  : fullWidth
    }).map(index => candidates[index]);

    if (cropX || cropY || fullWidth !== width || fullHeight !== height) {
        placed = placed.filter(({box: [w, h], centre}) => {
            centre[0] -= cropX;
            centre[1] -= cropY;

            let left = Math.round(centre[0] - w / 2),
                top  = Math.round(centre[1] - h / 2);

            return left < width && top < height && left + w > 0 && top + h > 0
        })
    }

    let scratch    = new OffscreenCanvas(1, 1),
        sCtx       = scratch.getContext('2d'),
        chunkStart = performance.now();

    for (let {alpha, box: [w, h], centre: [x, y], color, font, room, stroke, text} of placed) {
        if (yieldTask && performance.now() - chunkStart > 16) {
            await yieldTask();
            assertValid();
            chunkStart = performance.now()
        }

        if (scratch.width < w || scratch.height < h) {
            scratch.width  = Math.max(scratch.width, w);
            scratch.height = Math.max(scratch.height, h)
        }

        sCtx.clearRect(0, 0, w, h);
        sCtx.fillStyle    = color;
        sCtx.font         = font;
        sCtx.lineJoin     = 'round';
        sCtx.lineWidth    = 2 * outline * effectiveRatio;
        sCtx.strokeStyle  = stroke;
        sCtx.textBaseline = 'middle';

        let display = room != null ? fitText({context: sCtx, maxWidth: room, text}) : text,
            x0      = Math.round(x - w / 2),
            y0      = Math.round(y - h / 2);

        sCtx.strokeText(display, pad, h / 2);
        sCtx.fillText(display, pad, h / 2);

        if (rgba) {
            blendSpriteRgba({
                alpha,
                dest      : rgba,
                destHeight: height,
                destWidth : width,
                h,
                src       : sCtx.getImageData(0, 0, w, h).data,
                w,
                x0,
                y0
            })
        } else {
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.drawImage(scratch, 0, 0, w, h, x0, y0, w, h);
            ctx.restore()
        }
    }
}

/**
 * @summary Restores WebGL2 state after rendering one poster tile so the live canvas surface stays untouched.
 * @param {Object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {Object} options.state Saved GL state snapshot
 */
function restoreGlState({gl, state}) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    gl.viewport(state.viewport[0], state.viewport[1], state.viewport[2], state.viewport[3]);
    gl.blendFuncSeparate(state.blend[0], state.blend[1], state.blend[2], state.blend[3]);
    gl.clearColor(state.clearColor[0], state.clearColor[1], state.clearColor[2], state.clearColor[3]);
    state.scissor ? gl.enable(gl.SCISSOR_TEST) : gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(state.program)
}

/**
 * @summary Captures the mutable WebGL2 state that poster tile rendering touches.
 * @param {WebGL2RenderingContext} gl
 * @returns {Object}
 */
function saveGlState(gl) {
    return {
        blend     : [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(name => gl.getParameter(name)),
        clearColor: gl.getParameter(gl.COLOR_CLEAR_VALUE),
        program   : gl.getParameter(gl.CURRENT_PROGRAM),
        scissor   : gl.isEnabled(gl.SCISSOR_TEST),
        viewport  : gl.getParameter(gl.VIEWPORT)
    }
}

/**
 * @summary Yields one macrotask turn so interactive frames and worker messages interleave between tiles.
 * @returns {Promise<void>}
 */
export function yieldTask() {
    return new Promise(resolve => setTimeout(resolve, 0))
}

/**
 * @summary Allocates either a flat RGBA buffer for streaming PNG or a 2D `OffscreenCanvas`, throwing an actionable
 * device-size error with the probed largest allocatable size on failure.
 * @param {Object} options
 * @param {String} options.className Prefix for error messages
 * @param {Number} options.height Output height in pixels
 * @param {Boolean} options.useStreamingPng True when allocating a flat RGBA byte buffer
 * @param {Number} options.width Output width in pixels
 * @returns {{outCanvas: OffscreenCanvas|null, outCtx: OffscreenCanvasRenderingContext2D|null, outRgba: Uint8ClampedArray|null}}
 */
function allocatePosterSurface({className, height, useStreamingPng, width}) {
    let outCanvas = null,
        outCtx    = null,
        outRgba   = null,
        cause     = null;

    try {
        if (useStreamingPng) {
            outRgba = new Uint8ClampedArray(width * height * 4)
        } else {
            outCanvas = new OffscreenCanvas(width, height);
            outCtx    = outCanvas.getContext('2d', {willReadFrequently: true})
        }
    } catch (error) {
        cause = error
    }

    if (cause || (!useStreamingPng && !outCtx)) {
        let working = probeMaxAllocatableSize({
            canAllocate(w, h) {
                if (useStreamingPng) {
                    new Uint8ClampedArray(w * h * 4);
                    return true
                }

                let probe = new OffscreenCanvas(w, h),
                    ctx   = probe.getContext('2d', {willReadFrequently: true});

                probe.width  = 0;
                probe.height = 0;

                return Boolean(ctx)
            },
            height,
            width
        });

        throw createPosterError(
            `${className}: device could not allocate ${width}x${height} poster (policy ceiling ${maxSide} px / ${maxPixels} px); largest working size on this device is ${working.width}x${working.height}${cause ? ` (${cause.message})` : ''}`,
            'POSTER_ALLOCATION_FAILED',
            {
                maxWorkingSize: working,
                policyLimit   : {maxPixels, maxSide}
            }
        )
    }

    return {outCanvas, outCtx, outRgba}
}

/**
 * @summary Renders a `Neo.canvas.GraphScene` into a tiled offscreen poster `Blob` without mutating the visible
 * canvas, camera, view, frame count, or live WebGL2 state.
 * @param {Neo.canvas.GraphScene} renderer
 * @param {Object} [options={}]
 * @param {String|null} [options.background=null] CSS background colour, or `null` for transparent ground
 * @param {Number} options.height Output height in pixels
 * @param {Number} [options.quality] Encoder quality for lossy formats
 * @param {Object|null} [options.tileOrigin=null] Optional `{x, y}` tile grid offset in pixels
 * @param {Number|null} [options.tileSize=null] Optional tile edge length cap in pixels (`64..2048`)
 * @param {String} [options.type='image/png'] Output MIME type
 * @param {Number} options.width Output width in pixels
 * @returns {Promise<Blob>}
 */
export async function exportPosterBlob(renderer, {background = null, height, quality, tileOrigin = null, tileSize = null, type = 'image/png', width} = {}) {
    let {gl, program, scene, surfaces} = renderer;

    if (renderer.isDestroyed || !gl || renderer.contextLost || gl.isContextLost?.() || !program) {
        throw createPosterError(`${renderer.className}: cannot export a poster without a live WebGL2 context`, 'EXPORT_ABORTED')
    }

    validateTileOptions({className: renderer.className, tileOrigin, tileSize});

    let maxVp     = gl.getParameter(gl.MAX_VIEWPORT_DIMS),
        maxFboDim = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), maxVp[0], maxVp[1]),
        tileCap   = Math.min(maxTileSize, Math.floor(maxFboDim));

    if (tileCap < minTileSize) {
        throw createPosterError(
            `${renderer.className}: WebGL2 device framebuffer limit (${maxFboDim} px) is below minimum tile size (${minTileSize} px); largest working size is 0x0`,
            'POSTER_FRAMEBUFFER_INCOMPLETE',
            {maxWorkingSize: {height: 0, width: 0}, maxWorkingTileSize: 0}
        )
    }

    let deviceMaxSide   = Math.min(maxSide, tileCap * Math.floor(Math.sqrt(maxTiles))),
        dims            = validateDimensions({className: renderer.className, deviceMaxSide, height, width}),
        bg              = parseBackground(background),
        useStreamingPng = type === 'image/png' && dims.width * dims.height > pngAsyncPixels && typeof CompressionStream === 'function';

    width  = dims.width;
    height = dims.height;

    let startGeneration = renderer.sceneGeneration ?? 0,
        startScene      = scene,
        startSurfaces   = surfaces,
        startProgram    = program;

    const assertValid = () => {
        if (renderer.isDestroyed || !renderer.gl || renderer.gl !== gl || renderer.contextLost || gl.isContextLost?.() || renderer.program !== startProgram) {
            throw createPosterError(
                `${renderer.className}: poster export aborted because the renderer was torn down or lost its WebGL2 context`,
                'EXPORT_ABORTED'
            )
        }

        if ((renderer.sceneGeneration ?? 0) !== startGeneration || renderer.scene !== startScene || renderer.surfaces !== startSurfaces) {
            throw createPosterError(
                `${renderer.className}: poster export aborted because the scene or focus changed during export`,
                'EXPORT_SUPERSEDED'
            )
        }
    };

    let {outCanvas, outCtx, outRgba} = allocatePosterSurface({className: renderer.className, height, useStreamingPng, width});

    if (!startScene || !startSurfaces) {
        if (useStreamingPng) {
            bg && new Uint32Array(outRgba.buffer).fill((bg[0] | (bg[1] << 8) | (bg[2] << 16) | (bg[3] << 24)) >>> 0);
            return await encodeAsync({height, rgba: outRgba, width, yieldTask})
        }

        bg && (outCtx.fillStyle = background, outCtx.fillRect(0, 0, width, height));
        return outCanvas.convertToBlob({quality, type})
    }

    let GraphScene     = renderer.constructor,
        camera         = {...renderer.camera, target: [...renderer.camera.target]},
        activeView     = renderer.view ? {...renderer.view} : null,
        picture        = renderer.picture,
        canvasW        = Math.max(1, gl.canvas.width),
        canvasH        = Math.max(1, gl.canvas.height),
        baseRatio      = renderer.canvasSize?.devicePixelRatio || 1,
        sx             = width  / canvasW,
        sy             = height / canvasH,
        posterScale    = Math.min(width, height) / Math.min(canvasW, canvasH),
        effectiveRatio = baseRatio * posterScale,
        fullWidth      = activeView ? picture.width  * sx : width,
        fullHeight     = activeView ? picture.height * sy : height,
        cropX          = activeView ? picture.x      * sx : 0,
        cropY          = activeView ? picture.y      * sy : 0,
        scale          = Math.min(fullWidth, fullHeight) / 400,
        {level, near}  = renderer.getLodPlan(),
        nearList       = [...near],
        share          = level === 'far' ? 0 : renderer.getNearShare(),
        floor          = level === 'far' ? 0 : renderer.nearFloor() * posterScale,
        {dim}          = renderer.focusStyle,
        focusDims      = renderer.focusDims ? new Float32Array(renderer.focusDims) : null,
        focused        = renderer.focused   ? new Uint32Array(renderer.focused)    : null,
        focusShare     = renderer.focusShare,
        relativeTime   = renderer.getRelativeTime?.() ?? null,
        time           = relativeTime === null ? (startScene.birthMax ?? 0) : relativeTime,
        labelStyle     = {...renderer.labelStyle},
        nearStyle      = {...renderer.nearStyle},
        sceneStyle     = {...renderer.sceneStyle},
        MFull          = GraphScene.orbitMatrix(camera, fullWidth / fullHeight, renderer.fov),
        MView          = activeView
            ? GraphScene.viewMatrix(MFull, {
                full: {height: fullHeight, width: fullWidth},
                part: {height, width, x: cropX, y: cropY}
            })
            : MFull,
        glMaxPointSize  = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1],
        activePositions = level === 'far' ? startScene.lod.centroids : startScene.positions,
        activeSizes     = level === 'far' ? startScene.lod.sizes     : startScene.sizes,
        activeFloor     = level === 'far' ? 0                        : floor,
        maxPointSize    = computeMaxPointSize({dist: camera.dist, floor: activeFloor, M: MView, positions: activePositions, scale, sizes: activeSizes}),
        beadMax         = startSurfaces.beads.count ? computeMaxPointSize({
            dist     : camera.dist,
            floor    : 0,
            M        : MView,
            positions: GraphScene.sampleLegs({beadsPerLeg: sceneStyle.beadsPerLeg, paths: startScene.paths, values: startScene.positions, width: 3}),
            scale,
            sizes    : new Float32Array(startSurfaces.beads.count).fill(sceneStyle.beadSize)
        }) : 0,
        largestPoint    = Math.max(maxPointSize, beadMax),
        useRibbons      = posterScale > ribbonScaleThreshold,
        shift           = tileOrigin && ((tileOrigin.x ?? 0) !== 0 || (tileOrigin.y ?? 0) !== 0),
        singleTile      = !shift && tileSize == null && width <= tileCap && height <= tileCap,
        paddingPlan     = resolveTilePadding({
            largestPoint,
            maxFboDim,
            singleTile,
            useBillboards: useRibbons || largestPoint > glMaxPointSize
        }),
        pad             = paddingPlan.pad,
        useBillboards   = paddingPlan.useBillboards,
        {tiles}         = singleTile
            ? {tiles: [{height, width, x: 0, y: 0}]}
            : planTiles({className: renderer.className, height, maxTileSize: paddingPlan.maxTileInner, tileOrigin, tileSize, width}),
        maxTileW        = Math.max(...tiles.map(tile => tile.width)),
        maxTileH        = Math.max(...tiles.map(tile => tile.height)),
        fboW            = maxTileW + 2 * pad,
        fboH            = maxTileH + 2 * pad,
        lineWidth       = Math.max(1, posterScale),
        resources       = {buffers: [], fbo: null, programs: [], texture: null, vaos: []};

    if (useStreamingPng) {
        await yieldTask();
        assertValid()
    }

    try {
        let fbo = gl.createFramebuffer(),
            tex = gl.createTexture();

        resources.fbo     = fbo;
        resources.texture = tex;

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fboW, fboH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, null);

        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            let workingAttachment = probeMaxFramebufferTileSize({fbo, gl, maxCandidate: Math.max(fboW, fboH) - 1, tex}),
                workingMax        = {height: 0, width: 0},
                workingTile       = 0;

            if (workingAttachment >= minTileSize) {
                let tiledPadAtRequest = resolveTilePadding({
                        largestPoint,
                        maxFboDim,
                        singleTile   : false,
                        useBillboards: useRibbons || largestPoint > glMaxPointSize
                    }).pad,
                    defaultCandidate  = shift
                        ? {height: 0, width: 0}
                        : computeMaxWorkingSize({
                            height,
                            maxPixels,
                            maxSide: Math.min(maxSide, workingAttachment),
                            width
                        }),
                    reducedRatio      = defaultCandidate.width > 0
                        ? Math.max(defaultCandidate.width / width, defaultCandidate.height / height)
                        : 0,
                    tiledPadAtReduced = reducedRatio > 0
                        ? resolveTilePadding({
                            largestPoint : largestPoint * reducedRatio + 1,
                            maxFboDim,
                            singleTile   : false,
                            useBillboards: false
                        }).pad
                        : 0,
                    requiredPad       = Math.max(tiledPadAtRequest, tiledPadAtReduced),
                    innerCandidate    = workingAttachment - 2 * requiredPad;

                workingTile = innerCandidate >= minTileSize ? Math.min(maxTileSize, innerCandidate) : 0;
                workingMax  = shift
                    ? (workingTile >= minTileSize
                        ? computeMaxWorkingSize({height, maxPixels, maxSide: Math.min(maxSide, workingTile), width})
                        : {height: 0, width: 0})
                    : defaultCandidate
            }

            let tileHint = workingTile >= minTileSize
                ? `, largest working tile size is ${workingTile}x${workingTile}`
                : '';

            throw createPosterError(
                `${renderer.className}: offscreen framebuffer ${fboW}x${fboH} is incomplete on this WebGL2 device; largest working size is ${workingMax.width}x${workingMax.height}${tileHint}`,
                'POSTER_FRAMEBUFFER_INCOMPLETE',
                {maxWorkingSize: workingMax, maxWorkingTileSize: workingTile}
            )
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        if (tiles.length > 1) {
            await yieldTask();
            assertValid()
        }

        let billboard      = null,
            beadsVao       = null,
            pointsVao      = null,
            ribbon         = null,
            bundleSegments = null,
            edgeSegments   = null,
            pathSegments   = null,
            pointsSurface  = level === 'far' ? startSurfaces.clusters : startSurfaces.nodes;

        if (useBillboards) {
            let quadBuf = gl.createBuffer();

            gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
            gl.bufferData(gl.ARRAY_BUFFER, unitQuad, gl.STATIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);

            billboard = renderer.compile(billboardShaders, ['uAlpha', 'uDim', 'uDist', 'uFloor', 'uFocus', 'uFullSize', 'uMvp', 'uScale', 'uTileRect', 'uTime']);
            resources.buffers.push(quadBuf);
            resources.programs.push(billboard.id);

            if (startSurfaces.beads.count) {
                beadsVao = createBillboardVao({gl, quadBuffer: quadBuf, surface: startSurfaces.beads});
                resources.vaos.push(beadsVao)
            }

            pointsVao = createBillboardVao({gl, quadBuffer: quadBuf, surface: pointsSurface});
            resources.vaos.push(pointsVao);

            if (tiles.length > 1) {
                await yieldTask();
                assertValid()
            }
        }

        if (useRibbons) {
            let ribbonQuadBuf = gl.createBuffer();

            gl.bindBuffer(gl.ARRAY_BUFFER, ribbonQuadBuf);
            gl.bufferData(gl.ARRAY_BUFFER, ribbonQuad, gl.STATIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);

            let ribbonProgram = renderer.compile(ribbonShaders, ['uAlpha', 'uDim', 'uDist', 'uFocus', 'uFullSize', 'uLineWidth', 'uMvp', 'uTileRect']),
                ribbonVao     = createRibbonVao({gl, quadBuffer: ribbonQuadBuf});

            ribbon = {...ribbonVao, program: ribbonProgram};
            resources.buffers.push(ribbonQuadBuf, ribbonVao.buffer);
            resources.programs.push(ribbonProgram.id);
            resources.vaos.push(ribbonVao.vao);

            if (tiles.length > 1) {
                await yieldTask();
                assertValid()
            }

            if (level !== 'full') {
                bundleSegments = packSegments({
                    births   : startScene.lod.births,
                    colors   : startScene.lod.colors,
                    indices  : startScene.lod.bundles,
                    positions: startScene.lod.centroids,
                    time
                })
            }

            if (level === 'full') {
                edgeSegments = packSegments({
                    births   : startScene.births,
                    colors   : startScene.colors,
                    focusDims,
                    indices  : startScene.edges,
                    positions: startScene.positions,
                    time
                })
            } else if (nearList.length) {
                let {ranges} = startScene.lod,
                    chunks   = nearList.map(cluster => packSegments({
                        births    : startScene.births,
                        colors    : startScene.colors,
                        focusDims,
                        indices   : startScene.edges,
                        pairCount : ranges[cluster * 2 + 1] / 2,
                        pairOffset: ranges[cluster * 2] / 2,
                        positions : startScene.positions,
                        time
                    })),
                    totalLen = chunks.reduce((sum, chunk) => sum + chunk.length, 0),
                    merged   = new Float32Array(totalLen),
                    cursor   = 0;

                chunks.forEach(chunk => {
                    merged.set(chunk, cursor);
                    cursor += chunk.length
                });

                edgeSegments = merged
            }

            pathSegments = startScene.paths.map(path => packPathSegments({
                births   : startScene.births,
                colors   : startScene.colors,
                focusDims,
                path,
                positions: startScene.positions,
                time
            }));

            if (tiles.length > 1) {
                await yieldTask();
                assertValid()
            }
        }

        let tilePixels = new Uint8Array(maxTileW * maxTileH * 4),
            imgData    = outCtx ? outCtx.createImageData(maxTileW, maxTileH) : null,
            fullSize   = [fullWidth, fullHeight],
            canFullVp  = !useRibbons && fullWidth <= maxVp[0] && fullHeight <= maxVp[1];

        for (let index = 0; index < tiles.length; index++) {
            assertValid();

            let tile      = tiles[index],
                renderW   = tile.width  + 2 * pad,
                renderH   = tile.height + 2 * pad,
                px        = tile.x - pad,
                py        = tile.y - pad,
                fullTileX = cropX + px,
                fullTileY = cropY + py,
                tileRect  = [fullTileX, fullTileY, renderW, renderH],
                Mtile     = GraphScene.viewMatrix(MFull, {
                    full: {height: fullHeight, width: fullWidth},
                    part: {height: renderH, width: renderW, x: fullTileX, y: fullTileY}
                }),
                pixelView = tilePixels.subarray(0, tile.width * tile.height * 4),
                glState   = saveGlState(gl);

            try {
                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                gl.disable(gl.SCISSOR_TEST);
                gl.viewport(0, 0, renderW, renderH);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);

                if (useRibbons) {
                    bundleSegments && drawRibbonSegments({
                        alpha: sceneStyle.edgeAlpha, data: bundleSegments, dim, dist: camera.dist, focusShare,
                        fullSize, gl, lineWidth, MFull, ribbon, tileRect
                    });

                    edgeSegments && drawRibbonSegments({
                        alpha: sceneStyle.edgeAlpha, data: edgeSegments, dim, dist: camera.dist, focusShare,
                        fullSize, gl, lineWidth, MFull, ribbon, tileRect
                    });

                    pathSegments.forEach(segments => drawRibbonSegments({
                        alpha: sceneStyle.pathAlpha, data: segments, dim, dist: camera.dist, focusShare,
                        fullSize, gl, lineWidth, MFull, ribbon, tileRect
                    }))
                } else {
                    let translate = (Boolean(activeView) || !singleTile) && canFullVp;

                    gl.useProgram(startProgram.id);

                    if (translate) {
                        gl.viewport(-fullTileX, renderH + fullTileY - fullHeight, fullWidth, fullHeight)
                    }

                    gl.uniformMatrix4fv(startProgram.uMvp, false, translate ? MFull : Mtile);
                    gl.uniform1f(startProgram.uDist, camera.dist);
                    gl.uniform1f(startProgram.uDim, dim);
                    gl.uniform1f(startProgram.uFocus, focusShare);
                    gl.uniform1f(startProgram.uFloor, 0);
                    gl.uniform1f(startProgram.uScale, scale);
                    gl.uniform1f(startProgram.uRound, 0);
                    gl.uniform1f(startProgram.uAlpha, sceneStyle.edgeAlpha);
                    gl.uniform1f(startProgram.uTime, time);

                    if (level !== 'full') {
                        gl.bindVertexArray(startSurfaces.clusters.vao);
                        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, startSurfaces.bundles.buffer);
                        gl.drawElements(gl.LINES, startSurfaces.bundles.count, gl.UNSIGNED_INT, 0)
                    }

                    gl.bindVertexArray(startSurfaces.nodes.vao);
                    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, startSurfaces.edges.buffer);

                    if (level === 'full') {
                        gl.drawElements(gl.LINES, startSurfaces.edges.count, gl.UNSIGNED_INT, 0)
                    } else {
                        nearList.forEach(cluster => {
                            let {ranges} = startScene.lod,
                                count    = ranges[cluster * 2 + 1];

                            count && gl.drawElements(gl.LINES, count, gl.UNSIGNED_INT, ranges[cluster * 2] * 4)
                        })
                    }

                    gl.uniform1f(startProgram.uAlpha, sceneStyle.pathAlpha);
                    startSurfaces.paths.forEach(path => {
                        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, path.buffer);
                        gl.drawElements(gl.LINE_STRIP, path.count, gl.UNSIGNED_INT, 0)
                    });

                    if (translate) {
                        gl.viewport(0, 0, renderW, renderH)
                    }
                }

                drawPoints({
                    alpha: sceneStyle.beadAlpha, billboard, billboardVao: beadsVao, dim, dist: camera.dist,
                    floor: 0, focusShare, fullSize, gl, MFull, Mtile, program: startProgram, scale, surface: startSurfaces.beads,
                    tileRect, time, useBillboards
                });

                drawPoints({
                    alpha: sceneStyle.nodeAlpha, billboard, billboardVao: pointsVao, dim, dist: camera.dist,
                    floor: activeFloor, focusShare, fullSize, gl, MFull, Mtile, program: startProgram, scale, surface: pointsSurface,
                    tileRect, time, useBillboards
                });

                if (tiles.length === 1) {
                    gl.readPixels(pad, pad, tile.width, tile.height, gl.RGBA, gl.UNSIGNED_BYTE, pixelView)
                } else {
                    gl.flush()
                }
            } finally {
                restoreGlState({gl, state: glState})
            }

            if (tiles.length > 1) {
                await yieldTask();
                assertValid();

                let readState = saveGlState(gl);

                try {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                    gl.readPixels(pad, pad, tile.width, tile.height, gl.RGBA, gl.UNSIGNED_BYTE, pixelView)
                } finally {
                    restoreGlState({gl, state: readState})
                }

                await yieldTask();
                assertValid()
            }

            if (outRgba) {
                compositeTile({
                    background: bg,
                    dest      : outRgba,
                    destOffset: (tile.y * width + tile.x) * 4,
                    destStride: width,
                    height    : tile.height,
                    pixels    : pixelView,
                    width     : tile.width
                })
            } else {
                compositeTile({
                    background: bg,
                    dest      : imgData.data,
                    destStride: maxTileW,
                    height    : tile.height,
                    pixels    : pixelView,
                    width     : tile.width
                });

                outCtx.putImageData(imgData, tile.x, tile.y, 0, 0, tile.width, tile.height)
            }

            if (tiles.length > 1) {
                await yieldTask();
                assertValid()
            }
        }

        await renderLabels({
            assertValid, camera, cropX, cropY, ctx: outCtx, effectiveRatio, floor: activeFloor, focusDims, focused,
            fullHeight, fullWidth, GraphScene, height, labelStyle, level, MFull, nearStyle, rgba: outRgba,
            scale, scene: startScene, share, time: relativeTime, width,
            yieldTask: tiles.length > 1 ? yieldTask : null
        });

        if (tiles.length > 1) {
            await yieldTask();
            assertValid()
        }

        if (useStreamingPng) {
            let blob = await encodeAsync({height, rgba: outRgba, width, yieldTask});

            assertValid();
            return blob
        }

        let blob = await outCanvas.convertToBlob({quality, type});

        assertValid();
        return blob
    } finally {
        if (gl && !renderer.contextLost && !gl.isContextLost?.()) {
            resources.vaos.forEach(vao => gl.deleteVertexArray(vao));
            resources.buffers.forEach(buffer => gl.deleteBuffer(buffer));
            resources.programs.forEach(id => gl.deleteProgram(id));
            resources.texture && gl.deleteTexture(resources.texture);
            resources.fbo     && gl.deleteFramebuffer(resources.fbo)
        }
    }
}
