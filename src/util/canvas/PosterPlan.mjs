/**
 * @module Neo.util.canvas.PosterPlan
 * @summary Pure validation, device-limit probing, tile planning, geometry packing, and RGBA compositing helpers
 * for `Neo.util.canvas.PosterExport`.
 */

const
    defaultMultiTileSize = 1024,
    invAlpha             = Float32Array.from({length: 256}, (item, alpha) => alpha ? 255 / alpha : 0);

/**
 * Policy ceiling for poster pixel area (64M px, comfortably covering A2 at 300 dpi: 7,016 x 4,961).
 * @type {Number}
 */
export const maxPixels = 67_108_864;

/**
 * Policy ceiling for poster width or height in pixels.
 * @type {Number}
 */
export const maxSide = 16_384;

/**
 * Maximum WebGL framebuffer tile edge length in pixels (including any point-bleed padding).
 * @type {Number}
 */
export const maxTileSize = 2048;

/**
 * Maximum point-bleed padding per side before promoting point rendering to zero-pad instanced billboards.
 * @type {Number}
 */
export const maxTilePadding = 256;

/**
 * Maximum tile count permitted in a single export so public tile options keep worker responsiveness bounded.
 * @type {Number}
 */
export const maxTiles = 1024;

/**
 * Minimum public tile edge length in pixels.
 * @type {Number}
 */
export const minTileSize = 64;

/**
 * @summary Attaches a stable machine-readable code and optional structured metadata onto an `Error`.
 * @param {String} message
 * @param {String} code
 * @param {Object} [details]
 * @returns {Error}
 */
export function createPosterError(message, code, details = null) {
    let error = new Error(message);

    error.code = code;

    if (details) {
        Object.assign(error, details)
    }

    return error
}

/**
 * @summary Computes the largest integer `(width, height)` preserving the requested aspect ratio within
 * `(maxSide, maxPixels)`.
 * @param {Object} options
 * @param {Number} options.height Requested positive height
 * @param {Number} [options.maxPixels=67108864] Maximum pixel area
 * @param {Number} [options.maxSide=16384] Maximum side length
 * @param {Number} options.width Requested positive width
 * @returns {{height: Number, width: Number}}
 */
export function computeMaxWorkingSize({height, maxPixels: pixelLimit = maxPixels, maxSide: sideLimit = maxSide, width}) {
    if (sideLimit < 1 || pixelLimit < 1 || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
        return {height: 0, width: 0}
    }

    let scale = Math.min(1, sideLimit / width, sideLimit / height, Math.sqrt(pixelLimit / (width * height))),
        w     = Math.max(1, Math.min(Math.floor(sideLimit), Math.floor(width  * scale))),
        h     = Math.max(1, Math.min(Math.floor(sideLimit), Math.floor(height * scale)));

    while (w * h > pixelLimit && (w > 1 || h > 1)) {
        if (w >= h && w > 1) {
            w--
        } else if (h > 1) {
            h--
        }
    }

    return w * h <= pixelLimit ? {height: h, width: w} : {height: 0, width: 0}
}

/**
 * @summary Validates poster pixel dimensions as positive integers within the policy and device envelope,
 * throwing with both the policy ceiling and the largest aspect-preserving working size when exceeded.
 * @param {Object} options
 * @param {String} [options.className='Neo.canvas.GraphScene'] Prefix for error messages
 * @param {Number|null} [options.deviceMaxSide=null] Optional device-side ceiling when tighter than policy
 * @param {Number} options.height Requested height in pixels
 * @param {Number} [options.maxPixels=67108864] Policy maximum pixel area
 * @param {Number} [options.maxSide=16384] Policy maximum side length in pixels
 * @param {Number} options.width Requested width in pixels
 * @returns {{height: Number, width: Number}}
 * @throws {Error} when dimensions are not positive integers or exceed the working limit
 */
export function validateDimensions({
    className = 'Neo.canvas.GraphScene', deviceMaxSide = null, height, maxPixels: pixelLimit = maxPixels, maxSide: sideLimit = maxSide, width
}) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw createPosterError(
            `${className}: poster width and height must be positive integers, got ${width}x${height}`,
            'POSTER_INVALID_DIMENSIONS'
        )
    }

    let effectiveMaxSide = deviceMaxSide != null ? Math.min(sideLimit, deviceMaxSide) : sideLimit;

    if (width > effectiveMaxSide || height > effectiveMaxSide || width * height > pixelLimit) {
        let largest = computeMaxWorkingSize({height, maxPixels: pixelLimit, maxSide: effectiveMaxSide, width}),
            reason  = deviceMaxSide != null && deviceMaxSide < sideLimit
                ? `device limit (max side ${deviceMaxSide} px, policy ceiling ${sideLimit} px / ${pixelLimit} px)`
                : `policy ceiling (max side ${sideLimit} px, max area ${pixelLimit} px)`;

        throw createPosterError(
            `${className}: requested poster ${width}x${height} exceeds ${reason}; largest working size is ${largest.width}x${largest.height}`,
            'POSTER_SIZE_EXCEEDED',
            {
                maxWorkingSize: largest,
                policyLimit   : {maxPixels: pixelLimit, maxSide: sideLimit}
            }
        )
    }

    return {height, width}
}

/**
 * @summary Validates public `tileSize` and `tileOrigin` options strictly before tile planning.
 * @param {Object} options
 * @param {String} [options.className='Neo.canvas.GraphScene'] Prefix for error messages
 * @param {Number} [options.maxTileSize=2048] Maximum permitted tile side
 * @param {Number} [options.minTileSize=64] Minimum permitted tile side
 * @param {Object|null} [options.tileOrigin=null] Optional `{x, y}` tile grid origin shift
 * @param {Number|null} [options.tileSize=null] Optional explicit tile edge length
 * @throws {Error} when tile options are non-finite, malformed, or outside `[minTileSize, maxTileSize]`
 */
export function validateTileOptions({
    className = 'Neo.canvas.GraphScene', maxTileSize: maxTileLimit = maxTileSize, minTileSize: minTileLimit = minTileSize, tileOrigin = null, tileSize = null
} = {}) {
    if (tileSize !== null && tileSize !== undefined) {
        if (!Number.isInteger(tileSize) || tileSize < minTileLimit || tileSize > maxTileLimit) {
            throw createPosterError(
                `${className}: tileSize must be an integer between ${minTileLimit} and ${maxTileLimit}, got ${tileSize}`,
                'POSTER_INVALID_TILE_OPTIONS'
            )
        }
    }

    if (tileOrigin !== null && tileOrigin !== undefined) {
        if (typeof tileOrigin !== 'object' || Array.isArray(tileOrigin)) {
            throw createPosterError(
                `${className}: tileOrigin must be an object with finite numeric x/y offsets`,
                'POSTER_INVALID_TILE_OPTIONS'
            )
        }

        if (tileOrigin.x != null && !Number.isFinite(tileOrigin.x)) {
            throw createPosterError(
                `${className}: tileOrigin.x must be a finite number, got ${tileOrigin.x}`,
                'POSTER_INVALID_TILE_OPTIONS'
            )
        }

        if (tileOrigin.y != null && !Number.isFinite(tileOrigin.y)) {
            throw createPosterError(
                `${className}: tileOrigin.y must be a finite number, got ${tileOrigin.y}`,
                'POSTER_INVALID_TILE_OPTIONS'
            )
        }
    }
}

/**
 * @summary Computes FBO tile padding and billboard promotion so `tile + 2 * pad` never exceeds `min(2048, maxFboDim)`.
 * @param {Object} options
 * @param {Number} options.largestPoint Largest projected point diameter in poster pixels
 * @param {Number} options.maxFboDim Device maximum WebGL2 framebuffer edge length
 * @param {Boolean} options.singleTile True when rendering the full poster in one unshifted tile
 * @param {Boolean} options.useBillboards True when instanced billboards are already required
 * @returns {{maxTileInner: Number, pad: Number, tileCap: Number, useBillboards: Boolean}}
 */
export function resolveTilePadding({largestPoint, maxFboDim, singleTile, useBillboards}) {
    let tileCap = Math.min(maxTileSize, Math.floor(maxFboDim));

    if (tileCap < minTileSize) {
        return {maxTileInner: tileCap, pad: 0, tileCap, useBillboards}
    }

    if (singleTile || useBillboards) {
        return {maxTileInner: tileCap, pad: 0, tileCap, useBillboards}
    }

    let neededPad  = Math.ceil(largestPoint / 2) + 4,
        allowedPad = Math.min(maxTilePadding, Math.floor((tileCap - minTileSize) / 2));

    if (neededPad > allowedPad) {
        return {maxTileInner: tileCap, pad: 0, tileCap, useBillboards: true}
    }

    return {
        maxTileInner : tileCap - 2 * neededPad,
        pad          : neededPad,
        tileCap,
        useBillboards: false
    }
}

/**
 * @summary Partitions a `(width, height)` poster into non-overlapping tiles of at most `maxTileSize` per side,
 * rejecting malformed tile options and excessive tile counts before rendering.
 * @param {Object} options
 * @param {String} [options.className='Neo.canvas.GraphScene'] Prefix for error messages
 * @param {Number} options.height Poster height in pixels
 * @param {Number} [options.maxTiles=1024] Maximum permitted tile count
 * @param {Number} [options.maxTileSize=2048] Device-and-padding-capped maximum tile edge length
 * @param {Object|null} [options.tileOrigin=null] Optional `{x, y}` grid origin shift
 * @param {Number|null} [options.tileSize=null] Optional explicit tile edge cap
 * @param {Number} options.width Poster width in pixels
 * @returns {{step: Number, tiles: Array<{height: Number, width: Number, x: Number, y: Number}>}}
 */
export function planTiles({
    className = 'Neo.canvas.GraphScene', height, maxTiles: tileLimit = maxTiles, maxTileSize: maxTileLimit = maxTileSize, tileOrigin = null, tileSize = null, width
}) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw createPosterError(
            `${className}: poster width and height must be positive integers, got ${width}x${height}`,
            'POSTER_INVALID_DIMENSIONS'
        )
    }

    validateTileOptions({className, tileOrigin, tileSize});

    if (!Number.isFinite(maxTileLimit) || maxTileLimit < 1) {
        throw createPosterError(
            `${className}: maxTileSize must be a positive finite number, got ${maxTileLimit}`,
            'POSTER_INVALID_TILE_OPTIONS'
        )
    }

    let cap   = Math.max(1, Math.min(maxTileSize, Math.floor(maxTileLimit))),
        shift = tileOrigin && ((tileOrigin.x ?? 0) !== 0 || (tileOrigin.y ?? 0) !== 0),
        step;

    if (tileSize != null) {
        step = Math.max(1, Math.min(cap, Math.floor(tileSize)))
    } else if (!shift && width <= cap && height <= cap) {
        step = cap
    } else {
        step = Math.min(cap, defaultMultiTileSize)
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

    let totalTiles = xs.length * ys.length;

    if (totalTiles > tileLimit) {
        throw createPosterError(
            `${className}: poster ${width}x${height} with tileSize ${step} requires ${totalTiles} tiles (max ${tileLimit}); increase tileSize up to ${cap}`,
            'POSTER_TOO_MANY_TILES',
            {maxTiles: tileLimit, tileCount: totalTiles, tileSize: step}
        )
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
 * @summary Binary-searches along the requested aspect ratio for the largest output size this device can allocate.
 * @param {Object} options
 * @param {Function} options.canAllocate Predicate `(width, height) => Boolean` that tests and releases an allocation
 * @param {Number} options.height Failed requested height
 * @param {Number} options.width Failed requested width
 * @returns {{height: Number, width: Number}}
 */
export function probeMaxAllocatableSize({canAllocate, height, width}) {
    let low   = 0,
        high  = Math.max(width, height) - 1,
        bestW = 0,
        bestH = 0;

    for (let step = 0; step < 14 && low <= high; step++) {
        let mid = Math.floor((low + high) / 2);

        if (mid < 1) {
            low = 1;
            continue
        }

        let scale = mid / Math.max(width, height),
            w     = Math.max(1, Math.min(width,  Math.floor(width  * scale))),
            h     = Math.max(1, Math.min(height, Math.floor(height * scale))),
            ok    = false;

        try {
            ok = Boolean(canAllocate(w, h))
        } catch {
            ok = false
        }

        if (ok) {
            bestW = w;
            bestH = h;
            low   = mid + 1
        } else {
            high = mid - 1
        }
    }

    return {height: bestH, width: bestW}
}

/**
 * @summary Binary-searches for the largest square WebGL2 offscreen framebuffer edge length that reports
 * `FRAMEBUFFER_COMPLETE` on the active context.
 * @param {Object} options
 * @param {WebGLFramebuffer} options.fbo Bound or existing framebuffer object
 * @param {WebGL2RenderingContext} options.gl Active WebGL2 context
 * @param {Number} options.maxCandidate Upper bound (exclusive) below the failed framebuffer side
 * @param {WebGLTexture} options.tex Backing color texture
 * @returns {Number} Largest working square tile side in pixels, or `0` if none completed
 */
export function probeMaxFramebufferTileSize({fbo, gl, maxCandidate, tex}) {
    let low  = minTileSize,
        high = Math.min(maxTileSize, Math.floor(maxCandidate)),
        best = 0;

    if (high < low) {
        return 0
    }

    for (let step = 0; step < 12 && low <= high; step++) {
        let mid = Math.floor((low + high) / 2);

        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, mid, mid, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, null);

        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
            best = mid;
            low  = mid + 1
        } else {
            high = mid - 1
        }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return best
}

/**
 * @summary Flips bottom-up premultiplied WebGL pixels into top-down straight RGBA bytes,
 * compositing cleanly over an optional background colour.
 * @param {Object} options
 * @param {Number[]|null} [options.background=null] `[r, g, b, a]` background colour, or `null` for transparent
 * @param {Uint8ClampedArray|Uint8Array} options.dest Destination RGBA buffer
 * @param {Number} [options.destOffset=0] Starting byte offset into `dest`
 * @param {Number|null} [options.destStride=null] Row width in pixels of `dest` (defaults to `width`)
 * @param {Number} options.height Tile height in pixels
 * @param {Uint8Array} options.pixels Bottom-up premultiplied RGBA source bytes
 * @param {Number} options.width Tile width in pixels
 */
export function compositeTile({background = null, dest, destOffset = 0, destStride = null, height, pixels, width}) {
    let stride = destStride ?? width;

    if (!background) {
        for (let row = 0; row < height; row++) {
            let srcRow = row * width * 4,
                dstRow = destOffset + (height - 1 - row) * stride * 4;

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
                    let inv = invAlpha[a];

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
                dstRow = destOffset + (height - 1 - row) * stride * 4;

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
            dstRow = destOffset + (height - 1 - row) * stride * 4;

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
 * @param {Float32Array} options.M Model-view-projection matrix
 * @param {Float32Array} options.positions `x, y, z` per point
 * @param {Number} options.scale Poster point scale
 * @param {Float32Array} options.sizes One size per point
 * @returns {Number}
 */
export function computeMaxPointSize({dist, floor, M, positions, scale, sizes}) {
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
 * @summary Truncates a text string with an ellipsis so its measured width fits within `maxWidth`.
 * @param {Object} options
 * @param {OffscreenCanvasRenderingContext2D} options.context Configured 2D canvas context
 * @param {Number} options.maxWidth Available width in pixels
 * @param {String} options.text Label text
 * @returns {String}
 */
export function fitText({context, maxWidth, text}) {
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
 * @summary Writes one segment's endpoints, colours, and optional focus dims into a packed 16-float ribbon slot.
 * @param {Float32Array} out Destination buffer
 * @param {Number} base Starting float index
 * @param {Number} a Start vertex index
 * @param {Number} b End vertex index
 * @param {Float32Array} positions Vertex `x, y, z` array
 * @param {Float32Array} colors Vertex `r, g, b` array
 * @param {Float32Array|null} focusDims Optional vertex `from, to` focus dims
 */
function writeSegment(out, base, a, b, positions, colors, focusDims) {
    out[base]     = positions[a * 3];     out[base + 1]  = positions[a * 3 + 1]; out[base + 2]  = positions[a * 3 + 2];
    out[base + 3] = positions[b * 3];     out[base + 4]  = positions[b * 3 + 1]; out[base + 5]  = positions[b * 3 + 2];
    out[base + 6] = colors[a * 3];        out[base + 7]  = colors[a * 3 + 1];    out[base + 8]  = colors[a * 3 + 2];
    out[base + 9] = colors[b * 3];        out[base + 10] = colors[b * 3 + 1];    out[base + 11] = colors[b * 3 + 2];

    if (focusDims) {
        out[base + 12] = focusDims[a * 2]; out[base + 13] = focusDims[a * 2 + 1];
        out[base + 14] = focusDims[b * 2]; out[base + 15] = focusDims[b * 2 + 1]
    }
}

/**
 * @summary Whether a vertex has appeared at `time`; a node without a birth value is always born, and `time` of
 * `null` shows everything.
 * @param {Float32Array|null} births One birth per vertex, or `null`
 * @param {Number} index Vertex index
 * @param {Number|null} time The shown moment
 * @returns {Boolean}
 */
function isBorn(births, index, time) {
    return !births || time === null || births[index] <= time
}

/**
 * @summary Packs a path's consecutive node legs into segment instance floats (`16` floats per leg). A leg whose
 * later end has not appeared at `time` is left out.
 * @param {Object} options
 * @param {Float32Array|null} [options.births=null] One birth per node
 * @param {Float32Array} options.colors `r, g, b` per node
 * @param {Float32Array|null} [options.focusDims=null] `from, to` per node
 * @param {Uint32Array} options.path Node index sequence
 * @param {Float32Array} options.positions `x, y, z` per node
 * @param {Number|null} [options.time=null] The shown moment; `null` admits every leg
 * @returns {Float32Array}
 */
export function packPathSegments({births = null, colors, focusDims = null, path, positions, time = null}) {
    let legs = Math.max(0, path.length - 1),
        out  = new Float32Array(legs * 16),
        used = 0;

    for (let leg = 0; leg < legs; leg++) {
        let a = path[leg], b = path[leg + 1];

        if (isBorn(births, a, time) && isBorn(births, b, time)) {
            writeSegment(out, used * 16, a, b, positions, colors, focusDims);
            used++
        }
    }

    return used === legs ? out : out.slice(0, used * 16)
}

/**
 * @summary Packs index-pair segments into ribbon instance floats (`16` floats per segment). A pair whose either end
 * has not appeared at `time` is left out.
 * @param {Object} options
 * @param {Float32Array|null} [options.births=null] One birth per vertex
 * @param {Float32Array} options.colors `r, g, b` per vertex
 * @param {Float32Array|null} [options.focusDims=null] `from, to` per vertex
 * @param {Uint32Array} options.indices Vertex index pairs
 * @param {Number|null} [options.pairCount=null] Pairs to pack (defaults to all remaining pairs)
 * @param {Number} [options.pairOffset=0] Starting pair index
 * @param {Float32Array} options.positions `x, y, z` per vertex
 * @param {Number|null} [options.time=null] The shown moment; `null` admits every pair
 * @returns {Float32Array}
 */
export function packSegments({births = null, colors, focusDims = null, indices, pairCount = null, pairOffset = 0, positions, time = null}) {
    let totalPairs = Math.floor(indices.length / 2),
        count      = Math.max(0, Math.min(pairCount ?? (totalPairs - pairOffset), totalPairs - pairOffset)),
        out        = new Float32Array(count * 16),
        used       = 0;

    for (let i = 0; i < count; i++) {
        let idx = (pairOffset + i) * 2,
            a   = indices[idx],
            b   = indices[idx + 1];

        if (isBorn(births, a, time) && isBorn(births, b, time)) {
            writeSegment(out, used * 16, a, b, positions, colors, focusDims);
            used++
        }
    }

    return used === count ? out : out.slice(0, used * 16)
}

/**
 * @summary Parses any CSS colour string into `[r, g, b, a]` bytes, or `null` for transparent / omitted ground.
 * @param {String|null|undefined} background
 * @returns {Number[]|null}
 */
export function parseBackground(background) {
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
 * @summary Alpha-blends a straight-RGBA label sprite onto a flat poster RGBA buffer (`source-over`).
 * @param {Object} options
 * @param {Number} options.alpha Layer opacity (`0..1`)
 * @param {Uint8ClampedArray} options.dest Destination poster RGBA buffer
 * @param {Number} options.destHeight Poster height in pixels
 * @param {Number} options.destWidth Poster width in pixels
 * @param {Number} options.h Sprite height in pixels
 * @param {Uint8ClampedArray} options.src Sprite RGBA pixels
 * @param {Number} options.w Sprite width in pixels
 * @param {Number} options.x0 Destination left coordinate
 * @param {Number} options.y0 Destination top coordinate
 */
export function blendSpriteRgba({alpha, dest, destHeight, destWidth, h, src, w, x0, y0}) {
    let startX = Math.max(0, -x0),
        startY = Math.max(0, -y0),
        endX   = Math.min(w, destWidth  - x0),
        endY   = Math.min(h, destHeight - y0);

    for (let sy = startY; sy < endY; sy++) {
        let srcRow = sy * w * 4,
            dstRow = ((y0 + sy) * destWidth + x0) * 4;

        for (let sx = startX; sx < endX; sx++) {
            let s  = srcRow + sx * 4,
                sa = (src[s + 3] / 255) * alpha;

            if (sa <= 0) {
                continue
            }

            let d = dstRow + sx * 4;

            if (sa >= 1) {
                dest[d]     = src[s];
                dest[d + 1] = src[s + 1];
                dest[d + 2] = src[s + 2];
                dest[d + 3] = 255
            } else {
                let da   = dest[d + 3] / 255,
                    inv  = 1 - sa,
                    outA = sa + da * inv;

                if (outA > 0) {
                    dest[d]     = Math.min(255, Math.round((src[s]     * sa + dest[d]     * da * inv) / outA));
                    dest[d + 1] = Math.min(255, Math.round((src[s + 1] * sa + dest[d + 1] * da * inv) / outA));
                    dest[d + 2] = Math.min(255, Math.round((src[s + 2] * sa + dest[d + 2] * da * inv) / outA));
                    dest[d + 3] = Math.min(255, Math.round(outA * 255))
                }
            }
        }
    }
}
