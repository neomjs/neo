import Base from '../../core/Base.mjs';

const
    DEFAULT_MULTI_TILE_SIZE = 1024,
    INV_ALPHA               = Float32Array.from({length: 256}, (item, alpha) => alpha ? 255 / alpha : 0),
    MAX_PIXELS              = 67_108_864,
    MAX_SIDE                = 16_384,
    MAX_TILE_SIZE           = 2048,
    PNG_ASYNC_PIXELS        = 4_000_000,
    PNG_SIGNATURE           = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    PNG_STRIP_ROWS          = 128,
    RIBBON_QUAD             = new Float32Array([0, -0.5,  1, -0.5,  0, 0.5,  1, 0.5]),
    RIBBON_SCALE_THRESHOLD  = 1.25,
    SEGMENT_CHUNK_SIZE      = 16_384,
    UNIT_QUAD               = new Float32Array([-0.5, -0.5,  0.5, -0.5,  -0.5, 0.5,  0.5, 0.5]);

/**
 * Instanced screen-space circle billboards matching `GraphScene`'s round point SDF without
 * `ALIASED_POINT_SIZE_RANGE` clamping or tile-edge point-centre culling.
 * @type {Object}
 */
const BILLBOARD_SHADERS = {
    vertex: `#version 300 es
layout(location = 0) in vec3  aPos;
layout(location = 1) in vec3  aCol;
layout(location = 2) in float aSize;
layout(location = 3) in vec2  aFocus;
layout(location = 4) in vec2  aCorner;
uniform mat4  uMvp;
uniform vec2  uFullSize;
uniform vec4  uTileRect;
uniform float uDim;
uniform float uDist;
uniform float uFloor;
uniform float uFocus;
uniform float uScale;
out vec3  vCol;
out float vDepth;
out float vKeep;
out vec2  vLocal;
void main() {
    vec4 clip = uMvp * vec4(aPos, 1.0);
    if (clip.w <= 0.0 || clip.z < -clip.w || clip.z > clip.w) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vCol   = vec3(0.0);
        vDepth = 1.0;
        vKeep  = 0.0;
        vLocal = vec2(1.0);
        return;
    }
    vDepth = clip.w / uDist;
    float diam = max(aSize * uScale, uFloor) / max(vDepth, 0.1);
    vec2 fullPx = vec2(
        (clip.x / clip.w * 0.5 + 0.5) * uFullSize.x,
        (0.5 - clip.y / clip.w * 0.5) * uFullSize.y
    );
    vec2 px = fullPx + aCorner * diam;
    vec2 tileNdc = vec2(
        (px.x - uTileRect.x) / uTileRect.z * 2.0 - 1.0,
        1.0 - (px.y - uTileRect.y) / uTileRect.w * 2.0
    );
    gl_Position = vec4(tileNdc, 0.0, 1.0);
    vCol   = aCol;
    vKeep  = mix(1.0, uDim, mix(aFocus.x, aFocus.y, uFocus));
    vLocal = aCorner;
}`,
    fragment: `#version 300 es
precision highp float;
in vec3  vCol;
in float vDepth;
in float vKeep;
in vec2  vLocal;
uniform float uAlpha;
out vec4 outColor;
void main() {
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
const RIBBON_SHADERS = {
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
        vCol    = vec3(0.0);
        vDepth  = 1.0;
        vKeep   = 0.0;
        vAcross = 1.0;
        return;
    }
    if (nearA <= 0.0) {
        float t = nearA / (nearA - nearB);
        clipA = mix(clipA, clipB, t);
        colA  = mix(colA, colB, t);
        focA  = mix(focA, focB, t);
    } else if (nearB <= 0.0) {
        float t = nearA / (nearA - nearB);
        clipB = mix(clipA, clipB, t);
        colB  = mix(colA, colB, t);
        focB  = mix(focA, focB, t);
    }
    vec2 pxA = vec2(
        (clipA.x / clipA.w * 0.5 + 0.5) * uFullSize.x,
        (0.5 - clipA.y / clipA.w * 0.5) * uFullSize.y
    );
    vec2 pxB = vec2(
        (clipB.x / clipB.w * 0.5 + 0.5) * uFullSize.x,
        (0.5 - clipB.y / clipB.w * 0.5) * uFullSize.y
    );
    vec2 dir = pxB - pxA;
    float len = length(dir);
    if (len < 1e-4) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vCol    = vec3(0.0);
        vDepth  = 1.0;
        vKeep   = 0.0;
        vAcross = 1.0;
        return;
    }
    vec2 normal = vec2(-dir.y, dir.x) / len;
    float expand = uLineWidth + 1.0;
    vec2 px = mix(pxA, pxB, aQuad.x) + normal * (aQuad.y * expand);
    vec2 tileNdc = vec2(
        (px.x - uTileRect.x) / uTileRect.z * 2.0 - 1.0,
        1.0 - (px.y - uTileRect.y) / uTileRect.w * 2.0
    );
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
 * @summary Stateless tiled poster renderer for `Neo.canvas.GraphScene`.
 *
 * Partitions an output picture into WebGL2 framebuffer tiles (`<= 2,048` px per side), yields between tiles so
 * the Canvas Worker stays responsive, expands lines to screen-space ribbons and large points to instanced
 * billboards above live scale, composites premultiplied tiles over transparent or solid backgrounds, and draws
 * globally placed high-DPI labels once onto the output `OffscreenCanvas`.
 *
 * @class Neo.canvas.graphScene.PosterExport
 * @extends Neo.core.Base
 */
class PosterExport extends Base {
    /**
     * Lazy IEEE 802.3 CRC-32 lookup table for chunked PNG assembly.
     * @member {Uint32Array|null} crcTable=null
     * @static
     */
    static crcTable = null
    /**
     * Maximum poster area in pixels (64M px, comfortably covering A2 at 300 dpi: 7,016 x 4,961).
     * @member {Number} maxPixels=67108864
     * @static
     */
    static maxPixels = MAX_PIXELS
    /**
     * Maximum poster width or height in pixels.
     * @member {Number} maxSide=16384
     * @static
     */
    static maxSide = MAX_SIDE
    /**
     * Maximum WebGL framebuffer tile edge length in pixels.
     * @member {Number} maxTileSize=2048
     * @static
     */
    static maxTileSize = MAX_TILE_SIZE

    static config = {
        /**
         * @member {String} className='Neo.canvas.graphScene.PosterExport'
         * @protected
         */
        className: 'Neo.canvas.graphScene.PosterExport'
    }

    /**
     * @summary Flips bottom-up premultiplied WebGL pixels into top-down straight RGBA bytes for a 2D `ImageData`,
     * compositing cleanly over an optional background colour.
     * @param {Object} options
     * @param {Number[]|null} [options.background=null] `[r, g, b, a]` background colour, or `null` for transparent
     * @param {Uint8ClampedArray|Uint8Array} options.dest Destination RGBA buffer
     * @param {Number} [options.destStride=options.width] Row width in pixels of `dest`
     * @param {Number} options.height Tile height in pixels
     * @param {Uint8Array} options.pixels Bottom-up premultiplied RGBA source bytes
     * @param {Number} options.width Tile width in pixels
     */
    static compositeTile({background = null, dest, destStride = null, height, pixels, width}) {
        let stride = destStride ?? width;

        if (!background) {
            for (let row = 0; row < height; row++) {
                let srcRow = row * width * 4,
                    dstRow = (height - 1 - row) * stride * 4;

                for (let x = 0; x < width; x++) {
                    let s = srcRow + x * 4,
                        d = dstRow + x * 4,
                        a = pixels[s + 3];

                    if (a === 0) {
                        dest[d]     = 0;
                        dest[d + 1] = 0;
                        dest[d + 2] = 0;
                        dest[d + 3] = 0
                    } else if (a === 255) {
                        dest[d]     = pixels[s];
                        dest[d + 1] = pixels[s + 1];
                        dest[d + 2] = pixels[s + 2];
                        dest[d + 3] = 255
                    } else {
                        let inv = INV_ALPHA[a];

                        dest[d]     = Math.min(255, Math.round(pixels[s]     * inv));
                        dest[d + 1] = Math.min(255, Math.round(pixels[s + 1] * inv));
                        dest[d + 2] = Math.min(255, Math.round(pixels[s + 2] * inv));
                        dest[d + 3] = a
                    }
                }
            }

            return
        }

        let [bgR, bgG, bgB, bgA] = background;

        if (bgA === 255) {
            for (let row = 0; row < height; row++) {
                let srcRow = row * width * 4,
                    dstRow = (height - 1 - row) * stride * 4;

                for (let x = 0; x < width; x++) {
                    let s = srcRow + x * 4,
                        d = dstRow + x * 4,
                        a = pixels[s + 3];

                    if (a === 0) {
                        dest[d]     = bgR;
                        dest[d + 1] = bgG;
                        dest[d + 2] = bgB;
                        dest[d + 3] = 255
                    } else if (a === 255) {
                        dest[d]     = pixels[s];
                        dest[d + 1] = pixels[s + 1];
                        dest[d + 2] = pixels[s + 2];
                        dest[d + 3] = 255
                    } else {
                        let inv = 1 - a / 255;

                        dest[d]     = Math.min(255, Math.round(pixels[s]     + bgR * inv));
                        dest[d + 1] = Math.min(255, Math.round(pixels[s + 1] + bgG * inv));
                        dest[d + 2] = Math.min(255, Math.round(pixels[s + 2] + bgB * inv));
                        dest[d + 3] = 255
                    }
                }
            }

            return
        }

        let da   = bgA / 255,
            bgRp = bgR * da,
            bgGp = bgG * da,
            bgBp = bgB * da;

        for (let row = 0; row < height; row++) {
            let srcRow = row * width * 4,
                dstRow = (height - 1 - row) * stride * 4;

            for (let x = 0; x < width; x++) {
                let s    = srcRow + x * 4,
                    d    = dstRow + x * 4,
                    sa   = pixels[s + 3] / 255,
                    inv  = 1 - sa,
                    outA = sa + da * inv;

                if (outA <= 0) {
                    dest[d]     = 0;
                    dest[d + 1] = 0;
                    dest[d + 2] = 0;
                    dest[d + 3] = 0
                } else {
                    dest[d]     = Math.min(255, Math.round((pixels[s]     + bgRp * inv) / outA));
                    dest[d + 1] = Math.min(255, Math.round((pixels[s + 1] + bgGp * inv) / outA));
                    dest[d + 2] = Math.min(255, Math.round((pixels[s + 2] + bgBp * inv) / outA));
                    dest[d + 3] = Math.min(255, Math.round(outA * 255))
                }
            }
        }
    }

    /**
     * @summary Computes the maximum drawn point diameter in poster pixels across a set of in-frustum 3D points.
     * @param {Object} options
     * @param {Number} options.dist Camera orbit distance
     * @param {Number} options.floor Near-look floor in poster pixels
     * @param {Float32Array} options.M Full-picture model-view-projection matrix
     * @param {Float32Array} options.positions `x, y, z` per point
     * @param {Number} options.scale Poster point scale
     * @param {Float32Array} options.sizes One size per point
     * @returns {Number}
     */
    static computeMaxPointSize({dist, floor, M, positions, scale, sizes}) {
        let count   = sizes.length,
            maxDiam = 0;

        for (let i = 0; i < count; i++) {
            let x  = positions[i * 3],
                y  = positions[i * 3 + 1],
                z  = positions[i * 3 + 2],
                cz = M[2] * x + M[6] * y + M[10] * z + M[14],
                cw = M[3] * x + M[7] * y + M[11] * z + M[15];

            if (cw > 0 && cz >= -cw && cz <= cw) {
                let depth = cw / dist,
                    diam  = Math.max(sizes[i] * scale, floor) / Math.max(depth, 0.1);

                if (diam > maxDiam) {
                    maxDiam = diam
                }
            }
        }

        return maxDiam
    }

    /**
     * @summary Computes the IEEE 802.3 CRC-32 checksum of a byte slice for PNG chunk framing.
     * @param {Uint8Array} bytes
     * @returns {Number}
     */
    static crc32(bytes) {
        let table = this.crcTable;

        if (!table) {
            table = new Uint32Array(256);

            for (let n = 0; n < 256; n++) {
                let c = n;

                for (let k = 0; k < 8; k++) {
                    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
                }

                table[n] = c >>> 0
            }

            this.crcTable = table
        }

        let crc = 0xffffffff;

        for (let i = 0; i < bytes.length; i++) {
            crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
        }

        return (crc ^ 0xffffffff) >>> 0
    }

    /**
     * @summary Creates a temporary instanced VAO pairing a surface's existing GPU point buffers with a unit quad.
     * @param {Object} options
     * @param {WebGL2RenderingContext} options.gl
     * @param {WebGLBuffer} options.quadBuffer Unit quad vertex buffer
     * @param {Object} options.surface Uploaded surface `{buffers, count, focus}`
     * @returns {WebGLVertexArrayObject}
     * @protected
     */
    static createBillboardVao({gl, quadBuffer, surface}) {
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
     * @protected
     */
    static createRibbonVao({gl, quadBuffer}) {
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
     * @param {Number[]} options.fullSize `[width, height]`
     * @param {WebGL2RenderingContext} options.gl
     * @param {Float32Array} options.M Full-picture MVP matrix
     * @param {Float32Array} options.Mtile Tile-cropped MVP matrix
     * @param {Object} options.program Standard `GraphScene` program
     * @param {Number} options.scale Poster point scale
     * @param {Object} options.surface Uploaded surface `{count, vao}`
     * @param {Number[]} options.tileRect `[x, y, width, height]` in full-picture pixels
     * @param {Boolean} options.useBillboards True to draw instanced quad billboards
     * @protected
     */
    static drawPoints({
        alpha, billboard, billboardVao, dim, dist, floor, focusShare, fullSize,
        gl, M, Mtile, program, scale, surface, tileRect, useBillboards
    }) {
        if (!surface?.count) {
            return
        }

        if (useBillboards) {
            gl.useProgram(billboard.id);
            gl.uniformMatrix4fv(billboard.uMvp, false, M);
            gl.uniform2f(billboard.uFullSize, fullSize[0], fullSize[1]);
            gl.uniform4f(billboard.uTileRect, tileRect[0], tileRect[1], tileRect[2], tileRect[3]);
            gl.uniform1f(billboard.uDist, dist);
            gl.uniform1f(billboard.uDim, dim);
            gl.uniform1f(billboard.uFocus, focusShare);
            gl.uniform1f(billboard.uFloor, floor);
            gl.uniform1f(billboard.uScale, scale);
            gl.uniform1f(billboard.uAlpha, alpha);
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
     * @param {Number[]} options.fullSize `[width, height]`
     * @param {WebGL2RenderingContext} options.gl
     * @param {Number} options.lineWidth Ribbon stroke width in poster pixels
     * @param {Float32Array} options.M Full-picture MVP matrix
     * @param {Object} options.ribbon `{buffer, program, vao}`
     * @param {Number[]} options.tileRect `[x, y, width, height]` in full-picture pixels
     * @protected
     */
    static drawRibbonSegments({alpha, data, dim, dist, focusShare, fullSize, gl, lineWidth, M, ribbon, tileRect}) {
        let total = data.length / 16;

        if (!total) {
            return
        }

        let {buffer, program, vao} = ribbon;

        gl.useProgram(program.id);
        gl.uniformMatrix4fv(program.uMvp, false, M);
        gl.uniform2f(program.uFullSize, fullSize[0], fullSize[1]);
        gl.uniform4f(program.uTileRect, tileRect[0], tileRect[1], tileRect[2], tileRect[3]);
        gl.uniform1f(program.uDist, dist);
        gl.uniform1f(program.uDim, dim);
        gl.uniform1f(program.uFocus, focusShare);
        gl.uniform1f(program.uLineWidth, lineWidth);
        gl.uniform1f(program.uAlpha, alpha);
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

        for (let offset = 0; offset < total; offset += SEGMENT_CHUNK_SIZE) {
            let count = Math.min(SEGMENT_CHUNK_SIZE, total - offset),
                slice = offset === 0 && count === total ? data : data.subarray(offset * 16, (offset + count) * 16);

            gl.bufferData(gl.ARRAY_BUFFER, slice, gl.DYNAMIC_DRAW);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
        }
    }

    /**
     * @summary Encodes a 2D canvas into a lossless RGBA PNG `Blob` in bounded row strips via
     * `CompressionStream('deflate')`, yielding between strips so the worker never blocks past 100 ms.
     * @param {Object} options
     * @param {OffscreenCanvasRenderingContext2D} options.ctx Source 2D canvas context
     * @param {Number} options.height Image height in pixels
     * @param {Number} [options.stripRows=128] Rows processed per worker chunk
     * @param {Number} options.width Image width in pixels
     * @returns {Promise<Blob>}
     */
    static async encodePngAsync({ctx, height, stripRows = PNG_STRIP_ROWS, width}) {
        let me         = this,
            stream     = new CompressionStream('deflate'),
            writer     = stream.writable.getWriter(),
            reader     = stream.readable.getReader(),
            idatChunks = [],
            drain      = (async () => {
                while (true) {
                    let {done, value} = await reader.read();

                    if (done) {
                        break
                    }

                    if (value?.byteLength) {
                        idatChunks.push(me.pngChunk({data: value, type: 'IDAT'}))
                    }
                }
            })(),
            rowBytes   = width * 4,
            stride     = rowBytes + 1;

        for (let y = 0; y < height; y += stripRows) {
            let rows = Math.min(stripRows, height - y),
                rgba = ctx.getImageData(0, y, width, rows).data,
                raw  = new Uint8Array(rows * stride);

            for (let row = 0; row < rows; row++) {
                let dst = row * stride,
                    src = row * rowBytes;

                raw[dst] = 0;
                raw.set(rgba.subarray(src, src + rowBytes), dst + 1)
            }

            await writer.write(raw);
            await me.yieldTask()
        }

        await writer.close();
        await drain;

        let ihdrData = new Uint8Array(13),
            ihdrView = new DataView(ihdrData.buffer);

        ihdrView.setUint32(0, width, false);
        ihdrView.setUint32(4, height, false);
        ihdrData[8] = 8;
        ihdrData[9] = 6;

        let ihdr = me.pngChunk({data: ihdrData, type: 'IHDR'}),
            iend = me.pngChunk({data: new Uint8Array(0), type: 'IEND'});

        return new Blob([PNG_SIGNATURE, ihdr, ...idatChunks, iend], {type: 'image/png'})
    }

    /**
     * @summary Truncates a text string with an ellipsis so its measured width fits within `maxWidth`.
     * @param {Object} options
     * @param {OffscreenCanvasRenderingContext2D} options.context Configured 2D canvas context
     * @param {Number} options.maxWidth Available width in pixels
     * @param {String} options.text Label text
     * @returns {String}
     */
    static fitText({context, maxWidth, text}) {
        if (context.measureText(text).width <= maxWidth) {
            return text
        }

        let chars = [...text],
            low   = 0,
            high  = chars.length;

        while (low < high) {
            let middle = (low + high + 1) >> 1;

            if (context.measureText(chars.slice(0, middle).join('') + '…').width <= maxWidth) {
                low = middle
            } else {
                high = middle - 1
            }
        }

        return chars.slice(0, low).join('') + '…'
    }

    /**
     * @summary Packs a path's consecutive node legs into segment instance floats (`16` floats per leg).
     * @param {Object} options
     * @param {Float32Array} options.colors `r, g, b` per node
     * @param {Float32Array|null} [options.focusDims=null] `from, to` per node
     * @param {Uint32Array} options.path Node index sequence
     * @param {Float32Array} options.positions `x, y, z` per node
     * @returns {Float32Array}
     */
    static packPathSegments({colors, focusDims = null, path, positions}) {
        let legs = Math.max(0, path.length - 1),
            out  = new Float32Array(legs * 16);

        for (let leg = 0; leg < legs; leg++) {
            let a    = path[leg],
                b    = path[leg + 1],
                base = leg * 16;

            out[base]     = positions[a * 3];
            out[base + 1] = positions[a * 3 + 1];
            out[base + 2] = positions[a * 3 + 2];
            out[base + 3] = positions[b * 3];
            out[base + 4] = positions[b * 3 + 1];
            out[base + 5] = positions[b * 3 + 2];
            out[base + 6] = colors[a * 3];
            out[base + 7] = colors[a * 3 + 1];
            out[base + 8] = colors[a * 3 + 2];
            out[base + 9] = colors[b * 3];
            out[base + 10] = colors[b * 3 + 1];
            out[base + 11] = colors[b * 3 + 2];

            if (focusDims) {
                out[base + 12] = focusDims[a * 2];
                out[base + 13] = focusDims[a * 2 + 1];
                out[base + 14] = focusDims[b * 2];
                out[base + 15] = focusDims[b * 2 + 1]
            }
        }

        return out
    }

    /**
     * @summary Packs index-pair segments into ribbon instance floats (`16` floats per segment).
     * @param {Object} options
     * @param {Float32Array} options.colors `r, g, b` per vertex
     * @param {Float32Array|null} [options.focusDims=null] `from, to` per vertex
     * @param {Uint32Array} options.indices Vertex index pairs
     * @param {Number} [options.pairCount] Pairs to pack (defaults to all remaining pairs)
     * @param {Number} [options.pairOffset=0] Starting pair index
     * @param {Float32Array} options.positions `x, y, z` per vertex
     * @returns {Float32Array}
     */
    static packSegments({colors, focusDims = null, indices, pairCount = null, pairOffset = 0, positions}) {
        let totalPairs = Math.floor(indices.length / 2),
            count      = Math.max(0, Math.min(pairCount ?? (totalPairs - pairOffset), totalPairs - pairOffset)),
            out        = new Float32Array(count * 16);

        for (let i = 0; i < count; i++) {
            let idx  = (pairOffset + i) * 2,
                a    = indices[idx],
                b    = indices[idx + 1],
                base = i * 16;

            out[base]      = positions[a * 3];
            out[base + 1]  = positions[a * 3 + 1];
            out[base + 2]  = positions[a * 3 + 2];
            out[base + 3]  = positions[b * 3];
            out[base + 4]  = positions[b * 3 + 1];
            out[base + 5]  = positions[b * 3 + 2];
            out[base + 6]  = colors[a * 3];
            out[base + 7]  = colors[a * 3 + 1];
            out[base + 8]  = colors[a * 3 + 2];
            out[base + 9]  = colors[b * 3];
            out[base + 10] = colors[b * 3 + 1];
            out[base + 11] = colors[b * 3 + 2];

            if (focusDims) {
                out[base + 12] = focusDims[a * 2];
                out[base + 13] = focusDims[a * 2 + 1];
                out[base + 14] = focusDims[b * 2];
                out[base + 15] = focusDims[b * 2 + 1]
            }
        }

        return out
    }

    /**
     * @summary Parses any CSS colour string into `[r, g, b, a]` bytes, or `null` for transparent / omitted ground.
     * @param {String|null|undefined} background
     * @returns {Number[]|null}
     */
    static parseBackground(background) {
        if (background == null || background === '' || background === 'transparent') {
            return null
        }

        let canvas = new OffscreenCanvas(1, 1),
            ctx    = canvas.getContext('2d');

        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, 1, 1);

        let data = ctx.getImageData(0, 0, 1, 1).data;

        return data[3] === 0 ? null : [data[0], data[1], data[2], data[3]]
    }

    /**
     * @summary Partitions a `(width, height)` poster into non-overlapping tiles of at most `maxTileSize` per side,
     * supporting an optional `{x, y}` grid shift (`tileOrigin`) for seam-invariance verification.
     * @param {Object} options
     * @param {Number} options.height Poster height in pixels
     * @param {Number} [options.maxTileSize=2048] Device-capped maximum tile edge length
     * @param {Object|null} [options.tileOrigin=null] Optional `{x, y}` grid origin shift
     * @param {Number|null} [options.tileSize=null] Optional explicit tile edge cap
     * @param {Number} options.width Poster width in pixels
     * @returns {{step: Number, tiles: Array<{height: Number, width: Number, x: Number, y: Number}>}}
     */
    static planTiles({height, maxTileSize = MAX_TILE_SIZE, tileOrigin = null, tileSize = null, width}) {
        let cap   = Math.max(1, Math.min(MAX_TILE_SIZE, Math.floor(maxTileSize))),
            shift = tileOrigin && ((tileOrigin.x ?? 0) !== 0 || (tileOrigin.y ?? 0) !== 0),
            step;

        if (tileSize != null) {
            step = Math.max(1, Math.min(cap, Math.floor(tileSize)))
        } else if (!shift && width <= cap && height <= cap) {
            step = cap
        } else {
            step = Math.min(cap, DEFAULT_MULTI_TILE_SIZE)
        }

        let ox = shift ? ((Math.floor(tileOrigin.x ?? 0) % step) + step) % step : 0,
            oy = shift ? ((Math.floor(tileOrigin.y ?? 0) % step) + step) % step : 0,
            xs = [0],
            ys = [0];

        for (let x = ox || step; x < width; x += step) {
            xs.push(x)
        }

        for (let y = oy || step; y < height; y += step) {
            ys.push(y)
        }

        let tiles = [];

        for (let row = 0; row < ys.length; row++) {
            let ty = ys[row],
                th = (row + 1 < ys.length ? ys[row + 1] : height) - ty;

            for (let col = 0; col < xs.length; col++) {
                let tx = xs[col],
                    tw = (col + 1 < xs.length ? xs[col + 1] : width) - tx;

                tiles.push({height: th, width: tw, x: tx, y: ty})
            }
        }

        return {step, tiles}
    }

    /**
     * @summary Wraps a payload in a standard PNG chunk (`length`, 4-byte ASCII `type`, `data`, CRC-32).
     * @param {Object} options
     * @param {Uint8Array} options.data Chunk payload bytes
     * @param {String} options.type Four-character ASCII chunk type
     * @returns {Uint8Array}
     */
    static pngChunk({data, type}) {
        let out  = new Uint8Array(12 + data.length),
            view = new DataView(out.buffer);

        view.setUint32(0, data.length, false);
        out[4] = type.charCodeAt(0);
        out[5] = type.charCodeAt(1);
        out[6] = type.charCodeAt(2);
        out[7] = type.charCodeAt(3);
        out.set(data, 8);
        view.setUint32(8 + data.length, this.crc32(out.subarray(4, 8 + data.length)), false);

        return out
    }

    /**
     * @summary Places and renders all scene labels and near-look names once globally onto the output 2D context,
     * scaled proportionally by `effectiveRatio` so poster text stays crisp and seamless across tiles.
     * @param {Object} options
     * @param {Object} options.camera Camera snapshot
     * @param {OffscreenCanvasRenderingContext2D} options.ctx Output 2D canvas context
     * @param {Number} options.effectiveRatio Drawing ratio (`devicePixelRatio * posterScale`)
     * @param {Number} options.floor Near-look point floor in poster pixels
     * @param {Float32Array|null} options.focusDims Focus dim pairs snapshot
     * @param {Uint32Array|null} options.focused Focused node indices snapshot
     * @param {Number} options.height Poster height in pixels
     * @param {String} options.level Active LOD level
     * @param {Float32Array} options.M Full-picture MVP matrix
     * @param {Object} options.renderer `GraphScene` instance
     * @param {Number} options.scale Poster point scale
     * @param {Number} options.share Near-look arrival share (`0..1`)
     * @param {Number} options.width Poster width in pixels
     * @protected
     */
    static renderLabels({
        camera, ctx, effectiveRatio, floor, focusDims, focused, height, level, M, renderer, scale, share, width
    }) {
        let {scene} = renderer;

        if (!scene || (!scene.labels?.nodes.length && (!scene.names || share <= 0))) {
            return
        }

        let GraphScene                                      = renderer.constructor,
            {family, gap, lift, max, outline, size, weight} = renderer.labelStyle,
            pad                                             = Math.ceil(outline * effectiveRatio) + 1,
            at                                              = point => GraphScene.project(M, point[0], point[1], point[2], width, height),
            depthOf                                         = ([x, y, z]) => (M[3] * x + M[7] * y + M[11] * z + M[15]) / camera.dist,
            dims                                            = focused?.length ? focusDims : null,
            dimmed                                          = node => dims?.[node * 2 + 1] === 1,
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
                anchors = Array.from(nodes, (node, index) => at(points.subarray(index * 3, index * 3 + 3))),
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
                cellWidth                       = Math.ceil(renderer.nearStyle.width * effectiveRatio) + 2 * pad,
                cellHeight                      = Math.ceil(size * effectiveRatio * 1.3) + 2 * pad,
                room                            = cellWidth - 2 * pad,
                font                            = `${weight} ${size * effectiveRatio}px ${family}`,
                {candidates}                    = renderer.nearStyle,
                named                           = node => texts[node] !== '' && !labelled.has(node),
                nodes                           = GraphScene.nearestNodes({accept: node => named(node) && !dimmed(node), limit: candidates, positions, target: camera.target});

            if (dims) {
                nodes.push(...GraphScene.nearestNodes({accept: node => named(node) && dimmed(node), limit: candidates - nodes.length, positions, target: camera.target}))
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

        let placed  = GraphScene.placeLabels({anchors: candidates.map(label => label.centre), boxes: candidates.map(label => label.box), gap: gap * effectiveRatio, height, max, width}).map(index => candidates[index]),
            scratch = new OffscreenCanvas(1, 1),
            sCtx    = scratch.getContext('2d');

        placed.forEach(({alpha, box: [w, h], centre: [x, y], color, font, room, stroke, text}) => {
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

            let display = room != null ? this.fitText({context: sCtx, maxWidth: room, text}) : text,
                x0      = Math.round(x - w / 2),
                y0      = Math.round(y - h / 2);

            sCtx.strokeText(display, pad, h / 2);
            sCtx.fillText(display, pad, h / 2);

            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.drawImage(scratch, 0, 0, w, h, x0, y0, w, h);
            ctx.restore()
        })
    }

    /**
     * @summary Restores WebGL2 state after rendering one poster tile so the live canvas surface stays untouched.
     * @param {Object} options
     * @param {WebGL2RenderingContext} options.gl
     * @param {Object} options.state Saved GL state snapshot
     * @protected
     */
    static restoreGlState({gl, state}) {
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
     * @protected
     */
    static saveGlState(gl) {
        return {
            blend     : [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(name => gl.getParameter(name)),
            clearColor: gl.getParameter(gl.COLOR_CLEAR_VALUE),
            program   : gl.getParameter(gl.CURRENT_PROGRAM),
            scissor   : gl.isEnabled(gl.SCISSOR_TEST),
            viewport  : gl.getParameter(gl.VIEWPORT)
        }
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
     * @param {Number|null} [options.tileSize=null] Optional tile edge length cap in pixels
     * @param {String} [options.type='image/png'] Output MIME type
     * @param {Number} options.width Output width in pixels
     * @returns {Promise<Blob>}
     */
    static async toBlob(renderer, {background = null, height, quality, tileOrigin = null, tileSize = null, type = 'image/png', width} = {}) {
        let me                             = this,
            {gl, program, scene, surfaces} = renderer;

        if (!gl || renderer.contextLost || !program) {
            throw new Error(`${renderer.className}: cannot export a poster without a live WebGL2 context`)
        }

        let dims = me.validateDimensions({className: renderer.className, height, width}),
            bg   = me.parseBackground(background);

        width  = dims.width;
        height = dims.height;

        let outCanvas, outCtx;

        try {
            outCanvas = new OffscreenCanvas(width, height);
            outCtx    = outCanvas.getContext('2d', {willReadFrequently: true})
        } catch (error) {
            throw new Error(`${renderer.className}: device could not allocate ${width}x${height} poster (max side ${me.maxSide} px, max area ${me.maxPixels} px): ${error.message}`)
        }

        if (!outCtx) {
            throw new Error(`${renderer.className}: device could not create a 2D context for ${width}x${height} poster (max side ${me.maxSide} px, max area ${me.maxPixels} px)`)
        }

        if (!scene || !surfaces) {
            if (bg) {
                outCtx.fillStyle = background;
                outCtx.fillRect(0, 0, width, height)
            }

            return outCanvas.convertToBlob({quality, type})
        }

        let GraphScene                                   = renderer.constructor,
            camera                                       = {...renderer.camera, target: [...renderer.camera.target]},
            picture                                      = renderer.picture,
            baseWidth                                    = Math.max(1, picture.width),
            baseHeight                                   = Math.max(1, picture.height),
            baseRatio                                    = renderer.canvasSize?.devicePixelRatio || 1,
            posterScale                                  = Math.min(width, height) / Math.min(baseWidth, baseHeight),
            effectiveRatio                               = baseRatio * posterScale,
            scale                                        = Math.min(width, height) / 400,
            {level, near}                                = renderer.getLodPlan(),
            share                                        = level === 'far' ? 0 : renderer.getNearShare(),
            floor                                        = level === 'far' ? 0 : renderer.nearFloor() * posterScale,
            {dim}                                        = renderer.focusStyle,
            {focusDims, focused, focusShare, sceneStyle} = renderer,
            M                                            = GraphScene.orbitMatrix(camera, width / height, renderer.fov),
            maxVp                                        = gl.getParameter(gl.MAX_VIEWPORT_DIMS),
            maxFboDim                                    = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), maxVp[0], maxVp[1]),
            glMaxPointSize                               = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1],
            activePositions                              = level === 'far' ? scene.lod.centroids : scene.positions,
            activeSizes                                  = level === 'far' ? scene.lod.sizes     : scene.sizes,
            activeFloor                                  = level === 'far' ? 0                   : floor,
            maxPointSize                                 = me.computeMaxPointSize({dist: camera.dist, floor: activeFloor, M, positions: activePositions, scale, sizes: activeSizes}),
            beadMax                                      = surfaces.beads.count ? me.computeMaxPointSize({
                dist     : camera.dist,
                floor    : 0,
                M,
                positions: GraphScene.sampleLegs({beadsPerLeg: sceneStyle.beadsPerLeg, paths: scene.paths, values: scene.positions, width: 3}),
                scale,
                sizes    : new Float32Array(surfaces.beads.count).fill(sceneStyle.beadSize)
            }) : 0,
            largestPoint      = Math.max(maxPointSize, beadMax),
            useRibbons        = posterScale > RIBBON_SCALE_THRESHOLD,
            useBillboards     = useRibbons || largestPoint > glMaxPointSize,
            shift             = tileOrigin && ((tileOrigin.x ?? 0) !== 0 || (tileOrigin.y ?? 0) !== 0),
            singleTile        = !shift && tileSize == null && width <= Math.min(me.maxTileSize, maxFboDim) && height <= Math.min(me.maxTileSize, maxFboDim),
            pad               = singleTile || useBillboards ? 0 : Math.min(Math.floor((maxFboDim - 64) / 2), Math.ceil(largestPoint / 2) + 4),
            {tiles}           = singleTile
                ? {tiles: [{height, width, x: 0, y: 0}]}
                : me.planTiles({height, maxTileSize: Math.min(me.maxTileSize, maxFboDim - 2 * pad), tileOrigin, tileSize, width}),
            maxTileW          = Math.max(...tiles.map(tile => tile.width)),
            maxTileH          = Math.max(...tiles.map(tile => tile.height)),
            fboW              = maxTileW + 2 * pad,
            fboH              = maxTileH + 2 * pad,
            lineWidth         = Math.max(1, posterScale),
            resources         = {buffers: [], fbo: null, programs: [], texture: null, vaos: []};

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
                throw new Error(`${renderer.className}: offscreen framebuffer ${fboW}x${fboH} is incomplete`)
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);

            let billboard      = null,
                beadsVao       = null,
                pointsVao      = null,
                ribbon         = null,
                bundleSegments = null,
                edgeSegments   = null,
                pathSegments   = null,
                pointsSurface  = level === 'far' ? surfaces.clusters : surfaces.nodes;

            if (useBillboards) {
                let quadBuf = gl.createBuffer();

                gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
                gl.bufferData(gl.ARRAY_BUFFER, UNIT_QUAD, gl.STATIC_DRAW);
                gl.bindBuffer(gl.ARRAY_BUFFER, null);

                billboard = renderer.compile(BILLBOARD_SHADERS, ['uAlpha', 'uDim', 'uDist', 'uFloor', 'uFocus', 'uFullSize', 'uMvp', 'uScale', 'uTileRect']);
                resources.buffers.push(quadBuf);
                resources.programs.push(billboard.id);

                if (surfaces.beads.count) {
                    beadsVao = me.createBillboardVao({gl, quadBuffer: quadBuf, surface: surfaces.beads});
                    resources.vaos.push(beadsVao)
                }

                pointsVao = me.createBillboardVao({gl, quadBuffer: quadBuf, surface: pointsSurface});
                resources.vaos.push(pointsVao)
            }

            if (useRibbons) {
                let ribbonQuadBuf = gl.createBuffer();

                gl.bindBuffer(gl.ARRAY_BUFFER, ribbonQuadBuf);
                gl.bufferData(gl.ARRAY_BUFFER, RIBBON_QUAD, gl.STATIC_DRAW);
                gl.bindBuffer(gl.ARRAY_BUFFER, null);

                let ribbonProgram = renderer.compile(RIBBON_SHADERS, ['uAlpha', 'uDim', 'uDist', 'uFocus', 'uFullSize', 'uLineWidth', 'uMvp', 'uTileRect']),
                    ribbonVao     = me.createRibbonVao({gl, quadBuffer: ribbonQuadBuf});

                ribbon = {...ribbonVao, program: ribbonProgram};
                resources.buffers.push(ribbonQuadBuf, ribbonVao.buffer);
                resources.programs.push(ribbonProgram.id);
                resources.vaos.push(ribbonVao.vao);

                if (level !== 'full') {
                    bundleSegments = me.packSegments({
                        colors   : scene.lod.colors,
                        indices  : scene.lod.bundles,
                        positions: scene.lod.centroids
                    })
                }

                if (level === 'full') {
                    edgeSegments = me.packSegments({
                        colors   : scene.colors,
                        focusDims,
                        indices  : scene.edges,
                        positions: scene.positions
                    })
                } else if (near.length) {
                    let {ranges} = scene.lod,
                        chunks   = near.map(cluster => me.packSegments({
                            colors    : scene.colors,
                            focusDims,
                            indices   : scene.edges,
                            pairCount : ranges[cluster * 2 + 1] / 2,
                            pairOffset: ranges[cluster * 2] / 2,
                            positions : scene.positions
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

                pathSegments = scene.paths.map(path => me.packPathSegments({
                    colors   : scene.colors,
                    focusDims,
                    path,
                    positions: scene.positions
                }))
            }

            let tilePixels = new Uint8Array(maxTileW * maxTileH * 4),
                imgData    = outCtx.createImageData(maxTileW, maxTileH),
                fullSize   = [width, height],
                canFullVp  = !useRibbons && width <= maxVp[0] && height <= maxVp[1];

            if (tiles.length > 1) {
                outCtx.clearRect(0, 0, 1, 1);
                await me.yieldTask()
            }

            for (let index = 0; index < tiles.length; index++) {
                if (renderer.contextLost) {
                    throw new Error(`${renderer.className}: WebGL2 context lost during poster export`)
                }

                let tileStart = performance.now(),
                    tile      = tiles[index],
                    renderW   = tile.width  + 2 * pad,
                    renderH   = tile.height + 2 * pad,
                    px        = tile.x - pad,
                    py        = tile.y - pad,
                    tileRect  = [px, py, renderW, renderH],
                    Mtile     = GraphScene.viewMatrix(M, {full: {height, width}, part: {height: renderH, width: renderW, x: px, y: py}}),
                    pixelView = tilePixels.subarray(0, tile.width * tile.height * 4),
                    glState   = me.saveGlState(gl);

                try {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                    gl.disable(gl.SCISSOR_TEST);
                    gl.viewport(0, 0, renderW, renderH);
                    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT);

                    if (useRibbons) {
                        bundleSegments && me.drawRibbonSegments({
                            alpha: sceneStyle.edgeAlpha, data: bundleSegments, dim, dist: camera.dist, focusShare,
                            fullSize, gl, lineWidth, M, ribbon, tileRect
                        });

                        edgeSegments && me.drawRibbonSegments({
                            alpha: sceneStyle.edgeAlpha, data: edgeSegments, dim, dist: camera.dist, focusShare,
                            fullSize, gl, lineWidth, M, ribbon, tileRect
                        });

                        pathSegments.forEach(segments => me.drawRibbonSegments({
                            alpha: sceneStyle.pathAlpha, data: segments, dim, dist: camera.dist, focusShare,
                            fullSize, gl, lineWidth, M, ribbon, tileRect
                        }))
                    } else {
                        let translate = !singleTile && canFullVp;

                        gl.useProgram(program.id);

                        if (translate) {
                            gl.viewport(-px, renderH + py - height, width, height)
                        }

                        gl.uniformMatrix4fv(program.uMvp, false, translate ? M : Mtile);
                        gl.uniform1f(program.uDist, camera.dist);
                        gl.uniform1f(program.uDim, dim);
                        gl.uniform1f(program.uFocus, focusShare);
                        gl.uniform1f(program.uFloor, 0);
                        gl.uniform1f(program.uScale, scale);
                        gl.uniform1f(program.uRound, 0);
                        gl.uniform1f(program.uAlpha, sceneStyle.edgeAlpha);

                        if (level !== 'full') {
                            gl.bindVertexArray(surfaces.clusters.vao);
                            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surfaces.bundles.buffer);
                            gl.drawElements(gl.LINES, surfaces.bundles.count, gl.UNSIGNED_INT, 0)
                        }

                        gl.bindVertexArray(surfaces.nodes.vao);
                        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surfaces.edges.buffer);

                        if (level === 'full') {
                            gl.drawElements(gl.LINES, surfaces.edges.count, gl.UNSIGNED_INT, 0)
                        } else {
                            near.forEach(cluster => {
                                let {ranges} = scene.lod,
                                    count    = ranges[cluster * 2 + 1];

                                count && gl.drawElements(gl.LINES, count, gl.UNSIGNED_INT, ranges[cluster * 2] * 4)
                            })
                        }

                        gl.uniform1f(program.uAlpha, sceneStyle.pathAlpha);
                        surfaces.paths.forEach(path => {
                            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, path.buffer);
                            gl.drawElements(gl.LINE_STRIP, path.count, gl.UNSIGNED_INT, 0)
                        });

                        if (translate) {
                            gl.viewport(0, 0, renderW, renderH)
                        }
                    }

                    me.drawPoints({
                        alpha: sceneStyle.beadAlpha, billboard, billboardVao: beadsVao, dim, dist: camera.dist,
                        floor: 0, focusShare, fullSize, gl, M, Mtile, program, scale, surface: surfaces.beads,
                        tileRect, useBillboards
                    });

                    me.drawPoints({
                        alpha: sceneStyle.nodeAlpha, billboard, billboardVao: pointsVao, dim, dist: camera.dist,
                        floor: activeFloor, focusShare, fullSize, gl, M, Mtile, program, scale, surface: pointsSurface,
                        tileRect, useBillboards
                    });

                    gl.readPixels(pad, pad, tile.width, tile.height, gl.RGBA, gl.UNSIGNED_BYTE, pixelView)
                } finally {
                    me.restoreGlState({gl, state: glState})
                }

                if (tiles.length > 1 && performance.now() - tileStart > 25) {
                    await me.yieldTask()
                }

                me.compositeTile({
                    background: bg,
                    dest      : imgData.data,
                    destStride: maxTileW,
                    height    : tile.height,
                    pixels    : pixelView,
                    width     : tile.width
                });

                outCtx.putImageData(imgData, tile.x, tile.y, 0, 0, tile.width, tile.height);

                if (tiles.length > 1) {
                    await me.yieldTask()
                }
            }

            me.renderLabels({
                camera, ctx: outCtx, effectiveRatio, floor: activeFloor, focusDims, focused,
                height, level, M, renderer, scale, share, width
            });

            if (tiles.length > 1) {
                await me.yieldTask()
            }

            if (type === 'image/png' && width * height > PNG_ASYNC_PIXELS && typeof CompressionStream === 'function') {
                return await me.encodePngAsync({ctx: outCtx, height, width})
            }

            return outCanvas.convertToBlob({quality, type})
        } finally {
            if (gl && !renderer.contextLost) {
                resources.vaos.forEach(vao => gl.deleteVertexArray(vao));
                resources.buffers.forEach(buffer => gl.deleteBuffer(buffer));
                resources.programs.forEach(id => gl.deleteProgram(id));
                resources.texture && gl.deleteTexture(resources.texture);
                resources.fbo     && gl.deleteFramebuffer(resources.fbo)
            }
        }
    }

    /**
     * @summary Validates poster pixel dimensions as positive integers within the device-supported envelope.
     * @param {Object} options
     * @param {String} [options.className='Neo.canvas.GraphScene'] Prefix for error messages
     * @param {Number} options.height Requested height in pixels
     * @param {Number} [options.maxPixels=67108864] Maximum supported pixel area
     * @param {Number} [options.maxSide=16384] Maximum supported side length in pixels
     * @param {Number} options.width Requested width in pixels
     * @returns {{height: Number, width: Number}}
     * @throws {Error} when dimensions are not positive integers or exceed the maximum working limits
     */
    static validateDimensions({className = 'Neo.canvas.GraphScene', height, maxPixels = MAX_PIXELS, maxSide = MAX_SIDE, width}) {
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
            throw new Error(`${className}: poster width and height must be positive integers, got ${width}x${height}`)
        }

        if (width > maxSide || height > maxSide || width * height > maxPixels) {
            throw new Error(`${className}: requested poster ${width}x${height} exceeds maximum supported size (max side ${maxSide} px, max area ${maxPixels} px)`)
        }

        return {height, width}
    }

    /**
     * @summary Yields one macrotask turn so interactive frames and worker messages interleave between tiles.
     * @returns {Promise<void>}
     */
    static yieldTask() {
        return new Promise(resolve => setTimeout(resolve, 0))
    }
}

export default Neo.setupClass(PosterExport);
