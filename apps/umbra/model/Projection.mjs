/**
 * @module Umbra.model.Projection
 * @summary Orthographic drawings in stock units. Every image is constructed in the App worker
 * from the current solid or measured cells and travels as an SVG image to the main thread.
 */
const uri = (width, height, content) =>
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${content}</svg>`);

/**
 * @summary Renders a sheet of measured cells. Rust marks excess stock and blue marks missing
 * material. The outline shows the proposed blade footprint in the same coordinate system.
 * @param {Uint8Array} cells
 * @param {Uint8Array} [target]
 * @param {Object}     [blade]
 * @returns {String}
 */
export function proofImage(cells, target, blade) {
    let paths = ['', '', '', ''];

    for (let row = 0; row < 64; row++) {
        let last  = 0,
            start = 0;

        for (let col = 0; col <= 104; col++) {
            let i     = row * 104 + col,
                color = col === 104 ? 0 : target && target[i] !== cells[i] ? (cells[i] ? 2 : 3) : cells[i];

            if (color !== last) {
                if (last) paths[last] += `M${start + 6} ${row + 6}h${col - start}v1H${start + 6}z`;
                start = col;
                last  = color
            }
        }
    }

    let mark = blade
        ? `<rect x="6" y="${blade.start + 6}" width="${blade.stop + 52}" height="${blade.height}" fill="#b7663720" stroke="#984c29" stroke-width=".45" stroke-dasharray="2 1"/>`
        : '';

    return uri(
        116,
        76,
        '<rect width="116" height="76" fill="#eee3c9"/>' +
            paths
                .slice(1)
                .map((d, i) => `<path fill="${['#302f2a', '#bc653e', '#548995'][i]}" d="${d}"/>`)
                .join('') +
            mark
    )
}

/**
 * @summary Projects the solid at any turntable angle onto a perpendicular screen.
 * @param {Number[][]} solid
 * @param {Number}     angle
 * @returns {String}
 */
export function shadowImage(solid, angle) {
    let t   = (angle * Math.PI) / 180,
        cos = Math.cos(t),
        sin = Math.sin(t),
        d   = solid
            .map(([x0, x1, row, z0, z1]) => {
                let x     = 68 + x0 * cos + z0 * sin,
                    width = (x1 - x0) * cos + (z1 - z0) * sin;

                return `M${x.toFixed(2)} ${row + 8}h${width.toFixed(2)}v1.02H${x.toFixed(2)}z`
            })
            .join('');

    return uri(136, 80, `<rect width="136" height="80" fill="#eee3c9"/><path fill="#302f2a" d="${d}"/>`)
}

/**
 * @summary Draws the visible faces of each prism with an elevated camera offset from the lamp.
 * @param {Number[][]} solid
 * @param {Number}     angle
 * @returns {String}
 */
export function sculptureImage(solid, angle) {
    let az     = (angle * Math.PI) / 180 + 0.6,
        ca     = Math.cos(az),
        sa     = Math.sin(az),
        se     = Math.sin(0.29),
        ce     = Math.cos(0.29),
        faces  = [],
        bronze = light => 'rgb(' + [light + 38, light + 10, light - 29].map(Math.round).join(',') + ')',
        face   = (points, color) => {
            let depth = 0,
                shape = points
                    .map(([x, y, z]) => {
                        let d = -x * sa + z * ca;

                        depth += y * se + d * ce;
                        return (76 + x * ca + z * sa).toFixed(2) + ',' + (44 - y * ce + d * se).toFixed(2)
                    })
                    .join(' ');

            faces.push([depth, `<polygon points="${shape}" fill="${color}" stroke="${color}" stroke-width=".12"/>`])
        };

    for (let [x0, x1, row, z0, z1] of solid) {
        let y0 = 31 - row,
            y1 = y0 + 1,
            x  = sa < 0 ? x1 : x0,
            z  = ca >= 0 ? z1 : z0;

        face(
            [
                [x0, y1, z0],
                [x1, y1, z0],
                [x1, y1, z1],
                [x0, y1, z1]
            ],
            bronze(174 + 2 * Math.sin(row * 0.61))
        );
        face(
            [
                [x, y0, z0],
                [x, y1, z0],
                [x, y1, z1],
                [x, y0, z1]
            ],
            bronze(90 + Math.abs(sa) * 28 + 2 * Math.sin(row * 0.61))
        );
        face(
            [
                [x0, y0, z],
                [x0, y1, z],
                [x1, y1, z],
                [x1, y0, z]
            ],
            bronze(115 + Math.abs(ca) * 26 + 2 * Math.sin(row * 0.61))
        )
    }

    faces.sort((a, b) => a[0] - b[0]);
    return uri(152, 92, '<ellipse cx="76" cy="85" rx="35" ry="3" fill="#151a19"/>' + faces.map(f => f[1]).join(''))
}
