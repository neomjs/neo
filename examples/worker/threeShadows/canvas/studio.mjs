import {paintFoundry} from './foundry.mjs';
import {size}         from '../sculpture.mjs';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * @summary Traces a closed polygon in CSS pixel coordinates into the current canvas path.
 * @param {CanvasRenderingContext2D} ctx    Drawing context.
 * @param {Array}                    points Screen-space polygon vertices.
 */
function trace(ctx, points) {
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) {
        ctx.lineTo(...points[i])
    }
    ctx.closePath()
}

/**
 * @summary Draws a turned metal display plinth with an engraved ring and a thin front lip.
 * @param {CanvasRenderingContext2D} ctx   Drawing context.
 * @param {Function}                 point Orthographic world-to-screen projection.
 * @param {Number}                   scale Pixels per model unit.
 * @param {Number}                   pitch Sine of the elevation angle.
 * @param {Boolean}                  dark  Whether the studio is night-lit.
 */
function plinth(ctx, point, scale, pitch, dark) {
    let [cx, cy] = point([3.5, -0.28, 3.5]),
        rx       = scale * 5.9,
        ry       = Math.max(0.9, rx * Math.abs(pitch)),
        finish   = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    finish.addColorStop(0, dark ? '#4b5656' : '#b6b5a6');
    finish.addColorStop(0.52, dark ? '#263539' : '#d7d4be');
    finish.addColorStop(1, dark ? '#152329' : '#c3c0a9');
    ctx.beginPath();
    ctx.ellipse(cx, cy + scale * 0.14, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = dark ? '#101a1c' : '#797b70';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = finish;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = dark ? '#79817a' : '#9a9a88';
    ctx.stroke();
    if (ry > 5) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx * 0.93, ry * 0.93, 0, 0, Math.PI * 2);
        ctx.strokeStyle = dark ? '#53605e' : '#a6a693';
        ctx.stroke();
    }
}

/**
 * @summary Shades the continuous casting. Coplanar cells share the reflection; only an exposed lip catches light.
 * @param {CanvasRenderingContext2D} ctx   Drawing context.
 * @param {Array}                    faces Visible exterior faces sorted back to front.
 * @param {Function}                 point World-to-screen projection.
 * @param {Number[]}                 eye   Viewing direction.
 * @param {Number}                   scale Pixels per model unit.
 * @param {Number}                   w     Frame width.
 * @param {Number}                   h     Frame height.
 */
function bronze(ctx, faces, point, eye, scale, w, h) {
    let finishes = new Map(),
        light    = [-0.59, 0.77, 0.24];
    for (let f of faces) {
        let n       = f.normal,
            key     = n.join(','),
            corners = f.corners.map(point),
            metal   = finishes.get(key);
        if (!metal) {
            let diffuse = dot(n, light),
                base    = 43 + diffuse * 22,
                sheen   = Math.abs(dot(n, eye)) * 0.09;
            metal = ctx.createLinearGradient(w * 0.21, h * 0.04, w * 0.78, h * 0.94);
            for (let [stop, hue, sat, lift] of [
                [0, 33, 49, 12],
                [0.25, 36, 55, 18],
                [0.43 + sheen, 24, 52, -7],
                [0.61 + sheen, 31, 60, 8],
                [0.8, 20, 47, -9],
                [1, 30, 51, 5]
            ]) {
                metal.addColorStop(stop, 'hsl(' + hue + ' ' + sat + '% ' + (base + lift) + '%)');
            }
            finishes.set(key, metal);
        }
        ctx.beginPath();
        trace(ctx, corners);
        ctx.fillStyle = metal;
        ctx.fill();
        // A hairline in the same material closes antialiasing gaps between coplanar quads.
        ctx.strokeStyle = metal;
        ctx.lineWidth = 0.8;
        ctx.stroke();
        f.edges.forEach((edge, i) => {
            if (edge === 'flat') {
                return
            }
            let a     = corners[i],
                b     = corners[(i + 1) % 4],
                glint = b[0] - a[0] + (b[1] - a[1]) * 0.7;
            ctx.beginPath();
            ctx.moveTo(...a);
            ctx.lineTo(...b);
            ctx.lineWidth = edge === 'crease' ? Math.max(1.2, scale * 0.042) : Math.max(0.8, scale * 0.034);
            ctx.strokeStyle =
                edge === 'crease' ? 'rgba(49,26,17,.51)' : glint >= 0 ? 'rgba(255,230,182,.76)' : 'rgba(72,40,22,.55)';
            ctx.stroke();
        });
    }
}

/**
 * @summary Maps a stencil point to the receiving plane in the same orientation as the carving constraints.
 * @param {Number} axis    Illuminated projection axis.
 * @param {Number} u       Horizontal receiver coordinate.
 * @param {Number} v       Vertical receiver coordinate.
 * @param {Number} [depth] Distance along the receiver normal.
 */
function receiverPoint(axis, u, v, depth=axis === 2 ? -0.22 : -6.5) {
    if (axis === 0) {
        return [u, size - v, depth]
    }
    if (axis === 1) {
        return [depth, size - v, size - u]
    }
    return [u, depth, v]
}

/**
 * @summary Places a ruled receiver beyond the work, perpendicular to the selected parallel light.
 * The top receiver sits on the plinth. Each dark square comes from a projection of the surviving volume.
 * @param {CanvasRenderingContext2D} ctx         Drawing context.
 * @param {Function}                 point       World-to-screen projection.
 * @param {Array}                    projections Cast row masks for each axis.
 * @param {Number}                   axis        Active receiver.
 * @param {Boolean}                  dark        Whether the studio is night-lit.
 * @param {Object}                   palette     Ink and paper resolved for this receiver.
 */
function receiver(ctx, point, projections, axis, dark, palette) {
    if (!projections || !palette) {
        return
    }
    let quad = (x, y, w, h) =>
        [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h]
        ].map(([u, v]) => point(receiverPoint(axis, u, v)));
    ctx.beginPath();
    trace(ctx, quad(-0.34, -0.34, 7.68, 7.68));
    ctx.fillStyle = palette.paper;
    ctx.fill();
    ctx.strokeStyle = dark ? '#e4d1a5' : '#a39574';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = palette.ink;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (!(projections[axis][y] & (1 << x))) {
                continue
            }
            ctx.beginPath();
            trace(ctx, quad(x, y, 1, 1));
            ctx.fill();
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = 0.6;
            ctx.stroke();
        }
    }
    if (axis !== 2) {
        ctx.save();
        ctx.setLineDash([3, 5]);
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = dark ? '#c3ab80' : '#908363';
        for (let [u, v] of [
            [0, 0],
            [7, 7]
        ]) {
            ctx.beginPath();
            ctx.moveTo(...point(receiverPoint(axis, u, v, 0)));
            ctx.lineTo(...point(receiverPoint(axis, u, v)));
            ctx.stroke();
        }
        ctx.restore();
    }
}

/**
 * @summary Paints one exhibition frame into an arbitrary 2D canvas using the same optical receiver and skin as the live view.
 * @param {CanvasRenderingContext2D} ctx   Drawing context.
 * @param {Object}                   scene Geometry, camera, receiver palette and frame dimensions.
 */
export function paintStudio(ctx, {width: w, height: h, yaw, pitch, axis, theme, faces, projections, palette}) {
    if (!w || !h) {
        return
    }
    let dark    = theme === 'dark',
        sy      = Math.sin(yaw),
        cy      = Math.cos(yaw),
        sp      = Math.sin(pitch),
        cp      = Math.cos(pitch),
        eye     = [sy * cp, sp, cy * cp],
        project = ([x, y, z]) => [x * cy - z * sy, (x * sy + z * cy) * sp - y * cp],
        base    = project([3.5, -0.28, 3.5]),
        bounds  = [
            [base[0] - 5.9, base[1] - 5.9 * Math.abs(sp)],
            [base[0] + 5.9, base[1] + 5.9 * Math.abs(sp) + 0.14]
        ];

    for (let x of [0, size]) {
        for (let y of [0, size]) {
            for (let z of [0, size]) {
                bounds.push(project([x, y, z]))
            }
        }
    }
    for (let u of [-0.34, size + 0.34]) {
        for (let v of [-0.34, size + 0.34]) {
            bounds.push(project(receiverPoint(axis, u, v)))
        }
    }
    let xs     = bounds.map((p) => p[0]),
        ys     = bounds.map((p) => p[1]),
        left   = Math.min(...xs),
        right  = Math.max(...xs),
        top    = Math.min(...ys),
        bottom = Math.max(...ys),
        scale  = Math.min((w * 0.87) / (right - left), (h * 0.85) / (bottom - top)),
        point  = (world) => {
            let [x, y] = project(world);
            return [w / 2 + (x - (left + right) / 2) * scale, h / 2 + (y - (top + bottom) / 2) * scale];
        };

    ctx.setTransform(ctx.canvas.width / w, 0, 0, ctx.canvas.height / h, 0, 0);
    let field = ctx.createRadialGradient(w * 0.38, h * 0.29, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    field.addColorStop(0, dark ? '#343e41' : '#f7f1df');
    field.addColorStop(0.64, dark ? '#17242b' : '#d9d3bd');
    field.addColorStop(1, dark ? '#101b23' : '#b5b39f');
    ctx.fillStyle = field;
    ctx.fillRect(0, 0, w, h);

    paintFoundry(ctx, point, eye, scale, w, h, dark);

    // A faint ruled floor fixes the work in space; it disappears when the camera sights along the floor.
    ctx.save();
    ctx.globalAlpha = Math.min(0.16, Math.abs(sp) * 0.4);
    ctx.strokeStyle = dark ? '#8b9b97' : '#8b8977';
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    for (let i = -4; i <= 11; i++) {
        ctx.moveTo(...point([i, -0.04, -4]));
        ctx.lineTo(...point([i, -0.04, 11]));
        ctx.moveTo(...point([-4, -0.04, i]));
        ctx.lineTo(...point([11, -0.04, i]));
    }
    ctx.stroke();
    ctx.restore();

    plinth(ctx, point, scale, sp, dark);
    ctx.save();
    let [px, py] = point([3.5, -0.28, 3.5]);
    ctx.beginPath();
    ctx.ellipse(px, py, scale * 5.9, Math.max(0.9, scale * 5.9 * Math.abs(sp)), 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.beginPath();
    // Fill once, with consistently wound faces, so overlapping shadows don't darken repeatedly.
    for (let face of faces) {
        if (dot(face.normal, [-0.62, 1, 0.42]) > 0) {
            trace(
                ctx,
                face.corners.map(([x, y, z]) => point([x + 0.62 * (y + 0.28), -0.28, z - 0.42 * (y + 0.28)]))
            );
        }
    }
    ctx.fillStyle = dark ? 'rgba(0,8,14,.60)' : 'rgba(60,54,38,.22)';
    ctx.fill();
    ctx.restore();

    receiver(ctx, point, projections, axis, dark, palette);
    let visible = faces.filter((f) => dot(f.normal, eye) > 0.0001).sort((a, b) => dot(a.cell, eye) - dot(b.cell, eye));
    bronze(ctx, visible, point, eye, scale, w, h);

    // A station mark is still visible on the empty table.
    if (!visible.length) {
        ctx.textAlign = 'center';
        ctx.fillStyle = dark ? '#dadbd0' : '#474839';
        ctx.font = '16px Georgia, serif';
        ctx.fillText('No solid remains', w / 2, h / 2);
    }
}
