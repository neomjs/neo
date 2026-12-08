import {size} from './sculpture.mjs';

// Three samples across a cube face; a thirteen-unit aperture also includes diagonal casts outside the stencil.
const samples = 3,
    aperture  = 13;
export const resolution = aperture * samples;

/**
 * @summary Projects the actual exposed quads at an arbitrary orientation and samples their union on the receiver.
 * @param {Array}  faces Exterior faces of the casting.
 * @param {Number} yaw   Horizontal angle in radians.
 * @param {Number} pitch Elevation angle in radians.
 */
export function castAt(faces, yaw, pitch) {
    let sinY   = Math.sin(yaw),
        cosY   = Math.cos(yaw),
        sinP   = Math.sin(pitch),
        cosP   = Math.cos(pitch),
        eye    = [sinY * cosP, sinP, cosY * cosP],
        raster = new Uint8Array(resolution ** 2);
    for (let {normal, corners} of faces) {
        if (normal[0] * eye[0] + normal[1] * eye[1] + normal[2] * eye[2] <= 1e-8) {
            continue
        }
        let points = corners.map(([vx, vy, vz]) => {
            let x = vx - size / 2,
                y = vy - size / 2,
                z = vz - size / 2;
            return [
                (x * cosY - z * sinY + aperture / 2) * samples,
                ((x * sinY + z * cosY) * sinP - y * cosP + aperture / 2) * samples
            ]
        }),
            xs     = points.map(p => p[0]),
            ys     = points.map(p => p[1]),
            left   = Math.max(0, Math.ceil(Math.min(...xs) - 0.5)),
            right  = Math.min(resolution - 1, Math.floor(Math.max(...xs) - 0.5)),
            top    = Math.max(0, Math.ceil(Math.min(...ys) - 0.5)),
            bottom = Math.min(resolution - 1, Math.floor(Math.max(...ys) - 0.5));

        for (let y = top; y <= bottom; y++) {
            for (let x = left; x <= right; x++) {
                let index = y * resolution + x;
                if (raster[index]) {
                    continue
                }
                let positive = false,
                    negative = false;
                for (let i = 0; i < 4; i++) {
                    let a    = points[i],
                        b    = points[(i + 1) % 4],
                        side = (b[0] - a[0]) * (y + 0.5 - a[1]) - (b[1] - a[1]) * (x + 0.5 - a[0]);

                    if (side > 1e-7) {
                        positive = true
                    }
                    if (side < -1e-7) {
                        negative = true
                    }
                }
                if (!(positive && negative)) {
                    raster[index] = 1
                }
            }
        }
    }
    return raster;
}

/**
 * @summary Registers a target cast on the same aperture as the freely rotated sculpture.
 * @param {Number[]} rows Target stencil row masks.
 */
export function targetPlate(rows) {
    let data   = new Uint8Array(resolution ** 2),
        offset = ((aperture - size) * samples) / 2;
    for (let y = 0; y < size * samples; y++) {
        for (let x = 0; x < size * samples; x++) {
            data[(offset + y) * resolution + offset + x] =
                (rows[Math.floor(y / samples)] >> Math.floor(x / samples)) & 1
        }
    }
    return data;
}

/**
 * @summary Scores intersection over union, penalizing both missing metal and shadows cast outside the target.
 * @param {Uint8Array} actual Projected occupied samples.
 * @param {Uint8Array} target Reference occupied samples.
 */
export function overlap(actual, target) {
    let both   = 0,
        either = 0;
    actual.forEach((value, i) => {
        both += value & target[i];
        either += value | target[i];
    });
    return either ? both / either : 0;
}

/**
 * @summary Encodes the receiver proof as three runs of colour: cast on target, extra cast and uncovered target.
 * @param {Uint8Array} actual  Projected occupied samples.
 * @param {Uint8Array} target  Reference occupied samples.
 * @param {Object}     palette Resolved paper, cast, target and spill colors.
 */
export function proofImage(actual, target, {paper, ink, target: guide, spill}) {
    let paths = ['', '', '', ''];
    for (let y = 0; y < resolution; y++) {
        let x = 0;
        while (x < resolution) {
            let start = x,
                i     = y * resolution + x,
                kind  = actual[i] + target[i] * 2;
            x++;
            while (x < resolution && actual[y * resolution + x] + target[y * resolution + x] * 2 === kind) {
                x++
            }
            if (kind) {
                paths[kind] += 'M' + start + ' ' + y + 'h' + (x - start) + 'v1h-' + (x - start) + 'z'
            }
        }
    }
    let svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
        resolution +
        ' ' +
        resolution +
        '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="' + paper + '"/>' +
        [spill, guide, ink]
            .map((color, i) => '<path fill="' + color + '" d="' + paths[i + 1] + '"/>')
            .join('') +
        '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
