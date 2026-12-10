/**
 * @summary The optical bench's small architectural set. The windows, their wet-floor reflections, the annealing
 * furnace and the steel lintel occupy the same world coordinates as the bronze, so they move with the eye.
 * @param {CanvasRenderingContext2D} ctx     Drawing context.
 * @param {Function}                 project Projects world coordinates into the frame.
 * @param {Number[]}                 eye     Unit direction from the casting to the observer.
 * @param {Number}                   scale   Pixels per model unit.
 * @param {Number}                   width   Frame width in CSS pixels.
 * @param {Number}                   height  Frame height in CSS pixels.
 * @param {Boolean}                  dark    Whether the studio is night-lit.
 */
export function paintFoundry(ctx, project, eye, scale, width, height, dark) {
    let fill = (vertices, color) => {
        ctx.beginPath();
        vertices.forEach((v, i) => {
            let [x, y] = project(v);
            if (i) {
                ctx.lineTo(x, y)
            } else {
                ctx.moveTo(x, y)
            }
        });
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill()
    },
        line = (a, b, color, weight=1) => {
        ctx.beginPath();
        ctx.moveTo(...project(a));
        ctx.lineTo(...project(b));
        ctx.strokeStyle = color;
        ctx.lineWidth = weight;
        ctx.stroke();
    },
        glow = (world, radius, from, to) => {
        let [x, y] = project(world),
            r      = radius * scale,
            g      = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, from);
        g.addColorStop(1, to);
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    },
        floor = -0.45,
        farZ    = eye[2] >= 0 ? -8 : 15,
        farX    = eye[0] >= 0 ? -10 : 17,
        wall = (x, y) => [x, y, farZ],
        side   = (z, y) => [farX, y, z],
        panel = (map, x, y, w, h, color) => fill([map(x, y), map(x + w, y), map(x + w, y + h), map(x, y + h)], color);
    ctx.save();
    // The dusk wall fades into the gallery's daylight paper when the scheme changes.
    let haze = ctx.createLinearGradient(0, 0, 0, height);
    haze.addColorStop(0, dark ? '#101d2a' : '#b2b7ad');
    haze.addColorStop(1, dark ? '#344247' : '#c6c7b9');
    panel(wall, -35, floor, 72, 19, haze);
    panel(side, -35, floor, 72, 19, dark ? '#1a272c' : '#b3b4a7');
    let windows = [];
    for (let i = -4; i <= 6; i++) {
        let x = i * 3.2;
        panel(wall, x - 0.1, floor, 0.2, 16, dark ? '#101b21' : '#8c948c');
        let glass = ctx.createLinearGradient(...project(wall(x, 8)), ...project(wall(x, 2)));
        glass.addColorStop(0, dark ? '#628a92' : '#eee7c9');
        glass.addColorStop(0.64, dark ? '#3e5e68' : '#d7dcce');
        glass.addColorStop(1, dark ? '#223440' : '#a9b5b1');
        panel(wall, x + 0.16, 2.1, 2.75, 5.25, glass);
        for (let j = 1; j <= 2; j++) {
            line(
                wall(x + 0.16, 2.1 + j * 1.75),
                wall(x + 2.91, 2.1 + j * 1.75),
                dark ? '#16272f' : '#899792',
                Math.max(1, scale * 0.06)
            )
        }
        line(wall(x + 1.54, 2.1), wall(x + 1.54, 7.35), dark ? '#16272f' : '#899792', Math.max(1, scale * 0.055));
        line(wall(x + 0.12, 2.05), wall(x + 2.95, 2.05), dark ? '#80908b' : '#f1ead4', Math.max(1, scale * 0.05));
        windows.push(x);
    }
    // Lintel, recessed fire door and six firebrick slits. The glow on the floor belongs to that opening.
    panel(side, -3, 0.1, 5.5, 4.1, dark ? '#0c171c' : '#737f7c');
    panel(side, -2.62, 0.35, 4.75, 3.35, dark ? '#70402f' : '#a86d42');
    for (let j = 0; j < 6; j++) {
        let z = -2.43 + j * 0.73;
        panel(side, z, 0.58, 0.47, 2.67, j % 2 ? '#eea054' : '#ffd192');
        panel(side, z, 1.88, 0.47, 0.12, dark ? '#563c2e' : '#8d6743');
    }
    glow(side(-0.2, 2.1), 3.7, dark ? 'rgba(234,117,43,.20)' : 'rgba(255,195,108,.17)', 'rgba(230,125,56,0)');
    for (let y of [8.2, 9.1]) {
        line(wall(-28, y), wall(30, y), dark ? '#0d191e' : '#626e6b', scale * 0.14);
    }
    for (let x = -26; x < 27; x += 2.9) {
        line(wall(x, 8.2), wall(x + 2.9, 9.1), dark ? '#101d23' : '#78817c', scale * 0.09)
    }
    for (let z = -10; z < 22; z += 4.5) {
        line(side(z, 6.2), side(z + 4.5, 6.2), dark ? '#697370' : '#cdd0bc', Math.max(1, scale * 0.07));
        line(side(z, 6.1), side(z, 5.8), dark ? '#172025' : '#828a80', scale * 0.13);
    }
    // A clip in the actual floor plane bounds reflections; each reflection is the matching window reflected in y.
    ctx.save();
    // The two visible walls meet at the back edge of the floor.
    let nearX     = eye[0] >= 0 ? 40 : -36,
        nearZ     = eye[2] >= 0 ? 40 : -36,
        footprint = [
        [farX, floor, farZ],
        [nearX, floor, farZ],
        [nearX, floor, nearZ],
        [farX, floor, nearZ]
    ];
    ctx.beginPath();
    footprint.forEach((v, i) => {
        if (i) {
            ctx.lineTo(...project(v))
        } else {
            ctx.moveTo(...project(v))
        }
    });
    ctx.closePath();
    ctx.clip();
    let slate = ctx.createLinearGradient(0, 0, 0, height);
    slate.addColorStop(0, dark ? '#253238' : '#b2b5a5');
    slate.addColorStop(1, dark ? '#101b22' : '#b9bead');
    ctx.fillStyle = slate;
    ctx.fillRect(0, 0, width, height);
    for (let x of windows) {
        for (let s = 0; s < 8; s++) {
            let y = 2.1 + s * 0.63;
            panel(
                wall,
                x + 0.2,
                2 * floor - y - 0.47,
                2.6,
                0.47,
                dark ? 'rgba(129,175,182,' + (0.1 - s * 0.009) + ')' : 'rgba(245,248,226,' + (0.16 - s * 0.011) + ')'
            );
        }
    }
    for (let s = 0; s < 9; s++) {
        panel(side, -2.48, 2 * floor - 0.7 - s * 0.32, 4.4, 0.15, 'rgba(239,143,69,' + (0.22 - s * 0.019) + ')')
    }
    for (let i = -12; i <= 22; i += 2) {
        line([i, floor, farZ], [i, floor, nearZ], dark ? 'rgba(12,21,24,.35)' : 'rgba(91,104,97,.20)', 0.7)
    }
    ctx.restore();
    // Shafts are projected from the high panes toward the bench, between the room and the displayed work.
    for (let x of [-4.7, 1.7, 8.1]) {
        let endZ     = farZ + (eye[2] >= 0 ? 9 : -9),
            a        = wall(x, 6.95),
            b        = wall(x + 1.15, 6.95),
            gradient = ctx.createLinearGradient(...project(a), ...project([x + 3, floor, endZ]));
        gradient.addColorStop(0, dark ? 'rgba(189,220,220,.10)' : 'rgba(255,248,213,.19)');
        gradient.addColorStop(1, 'rgba(229,234,216,0)');
        fill([a, b, [x + 4.0, floor, endZ], [x + 2.7, floor, endZ]], gradient);
    }
    ctx.restore();
}
