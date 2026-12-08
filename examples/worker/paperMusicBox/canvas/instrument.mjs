import {columnAt, stepsPerTurn} from '../roll.mjs';
import {layout}                 from '../layout.mjs';

const tau = Math.PI * 2;

function rect(c, x, y, w, h, r, fill, stroke) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    if (fill) {
        c.fillStyle = fill;
        c.fill();
    }
    if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = 1;
        c.stroke();
    }
}

function circle(c, x, y, r, fill, stroke) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    if (fill) {
        c.fillStyle = fill;
        c.fill();
    }
    if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = 1;
        c.stroke();
    }
}

function line(c, x, y, xx, yy, color, width=1) {
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(xx, yy);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
}

function gradient(c, x, y, xx, yy, stops) {
    let g = c.createLinearGradient(x, y, xx, yy);
    stops.forEach(([at, col]) => g.addColorStop(at, col));
    return g;
}

function brass(c, x, y, w, h) {
    return gradient(c, x, y, x + w, y + h, [
        [0, '#493522'],
        [0.12, '#aa8044'],
        [0.26, '#edcf92'],
        [0.42, '#9b7442'],
        [0.61, '#785732'],
        [0.78, '#d7b87a'],
        [0.88, '#f1dca7'],
        [1, '#75542d']
    ]);
}

function screw(c, x, y, r=5, angle=-0.7) {
    circle(c, x + 0.8, y + 1.4, r + 0.9, '#1b211a');
    circle(c, x, y, r, brass(c, x - r, y - r, 2 * r, 2 * r), '#59472a');
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    line(c, -r * 0.63, 0.5, r * 0.63, 0.5, '#edd19a', 1.8);
    line(c, -r * 0.63, 0, r * 0.63, 0, '#503c25', 1.5);
    c.restore();
}

function gear(c, x, y, r, teeth, angle) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.beginPath();
    for (let i = 0; i < teeth * 4; i++) {
        let a = (i * tau) / (teeth * 4),
            v = r * (i % 4 === 0 || i % 4 === 3 ? 0.91 : 1);
        if (!i) {
            c.moveTo(v * Math.cos(a), v * Math.sin(a))
        } else {
            c.lineTo(v * Math.cos(a), v * Math.sin(a))
        }
    }
    c.closePath();
    c.fillStyle = brass(c, -r, -r, r * 2, r * 2);
    c.fill();
    c.strokeStyle = '#594628';
    c.lineWidth = 1.2;
    c.stroke();
    circle(c, 0, 0, r * 0.74, '#3f453a', '#e0bf78');
    circle(c, 0, 0, r * 0.55, brass(c, -r / 2, 0, r, r), '#31382c');
    screw(c, 0, 0, r * 0.16);
    c.restore();
}

/**
 * @summary The walnut plinth, enamel casting and two drive gears beneath the paper and comb.
 */
function chassis(c, span, wheelX, wheelY, angle) {
    let x      = span * 0.097,
        w      = span * 0.719,
        y      = 55,
        h      = 228,
        pocket = span * 0.54;
    c.save();
    c.shadowColor = '#182019b3';
    c.shadowBlur = 22;
    c.shadowOffsetY = 17;
    rect(c, x + 3, y + 13, w, h + 6, 21, '#543620');
    c.restore();
    rect(
        c,
        x,
        y + 9,
        w,
        h + 10,
        20,
        gradient(c, x, y, x, y + h + 23, [
            [0, '#bd8a58'],
            [0.75, '#915d39'],
            [0.86, '#ab7951'],
            [0.99, '#4e3224'],
            [1, '#916648']
        ]),
        '#5c3c28'
    );
    for (let i = 0; i < 8; i++) {
        c.beginPath();
        c.moveTo(x + 14, y + h + i + 6);
        c.bezierCurveTo(x + w * 0.24, y + h + i + 3, x + w * 0.68, y + h + i + 12, x + w - 12, y + h + i + 5);
        c.strokeStyle = i % 2 ? '#67443266' : '#e0ad764b';
        c.lineWidth = 0.8;
        c.stroke();
    }
    rect(
        c,
        x,
        y,
        w,
        h,
        20,
        gradient(c, x, y, x + w * 0.6, y + h, [
            [0, '#485d4b'],
            [0.25, '#385549'],
            [0.6, '#283f35'],
            [1, '#1b3029']
        ]),
        '#172a22'
    );
    rect(c, x + 4, y + 4, w - 8, h - 8, 17, null, '#8e9c7c');
    rect(c, x + 8, y + 8, w - 16, h - 16, 14, null, '#152c22');
    rect(c, pocket - 8, y + 25, wheelX - pocket + 7, h - 51, 15, '#14231e', '#6e7c63');
    rect(
        c,
        pocket - 4,
        y + 29,
        wheelX - pocket - 1,
        h - 59,
        12,
        gradient(c, pocket, y + 28, wheelX, y + h, [
            [0, '#15221d'],
            [0.6, '#313b2e'],
            [1, '#495040']
        ])
    );
    gear(c, span * 0.72, wheelY - 41, 34, 25, -angle * 1.7);
    gear(c, span * 0.755, wheelY + 12, 26, 17, angle * 2.5);
    for (let [xx, yy, a] of [
        [x + 18, y + 18, 0.3],
        [x + w - 18, y + 18, 1.1],
        [x + 18, y + h - 18, -1],
        [x + w - 18, y + h - 18, -0.4]
    ]) {
        screw(c, xx, yy, 5, a)
    }
    // The specification is engraved into the existing front bearing plate.
    let labelX = x + w * 0.53,
        labelY = y + h - 24;
    rect(c, labelX - 64, labelY - 9, 128, 18, 3, brass(c, labelX - 64, labelY - 6, 128, 15), '#51452e');
    c.font = 'bold 8px monospace';
    c.textAlign = 'center';
    c.fillStyle = '#3a3427';
    c.fillText('C MAJOR  /  EIGHT TINES', labelX, labelY + 2.8);
    screw(c, labelX - 57, labelY, 1.9);
    screw(c, labelX + 57, labelY, 1.9);
}

/**
 * @summary The roll moves through a fixed read line. All eight hole lanes use the actual editable bitmasks.
 */
function paper(c, span, pitch, position, roll) {
    let read   = span * 0.548,
        y      = 100,
        h      = 126,
        end    = span * 0.655,
        start  = span * 0.015,
        bottom = y + h,
        rows   = 8,
        stepY  = 12.3,
        first  = Math.floor(position + (start - read) / pitch) - 1,
        last   = Math.ceil(position + (end - read) / pitch) + 1;
    c.save();
    c.shadowColor = '#13241970';
    c.shadowBlur = 10;
    c.shadowOffsetY = 6;
    rect(c, start, y, end - start, h, 2, '#e6d9ac');
    c.restore();
    c.save();
    c.beginPath();
    c.rect(start, y, end - start, h);
    c.clip();
    c.fillStyle = gradient(c, start, y, end, bottom, [
        [0, '#d4c89e'],
        [0.11, '#ebdfbb'],
        [0.36, '#f7efcf'],
        [0.64, '#e7dcb9'],
        [0.83, '#f2e7c8'],
        [0.97, '#cfbd94'],
        [1, '#9b8867']
    ]);
    c.fillRect(start, y, end - start, h);
    for (let i = 0; i < rows; i++) {
        line(c, start, y + 20 + i * stepY, end, y + 20 + i * stepY, '#8a795237', 0.7)
    }
    line(c, start, y + 8, end, y + 8, '#a791635c');
    line(c, start, bottom - 8, end, bottom - 8, '#a791635c');
    for (let i = first; i <= last; i++) {
        let x    = read + (i - position) * pitch,
            col  = columnAt(i),
            mask = roll[col];
        if (col % 6 === 0) {
            line(c, x, y + 8, x, bottom - 8, '#a18b5f55', 0.8);
            c.fillStyle = '#8c7657';
            c.font = '7px monospace';
            c.textAlign = 'left';
            c.fillText('0' + (col / 6 + 1), x + 3, bottom - 2);
        }
        for (let row = 0; row < 8; row++) {
            if (mask & (1 << row)) {
                let py = y + 20 + (7 - row) * stepY;

                circle(c, x, py + 1, 3.8, '#fff5d5');
                circle(c, x, py, 3.6, '#594e39');
                circle(c, x + 0.2, py + 0.7, 2.7, '#25352b')
            }
        }
        // Perforated feed edges establish tempo and paper movement even through a rest.
        circle(c, x, y + 4.4, 1.3, '#9c8b69');
        circle(c, x, bottom - 4.4, 1.3, '#9c8b69');
    }
    rect(
        c,
        read - 15,
        y,
        15,
        h,
        0,
        gradient(c, read - 15, 0, read, 0, [
            [0, '#7c693500'],
            [1, '#54482e38']
        ])
    );
    c.restore();
    // A curled paper lip and the two steel guides show where the strip feeds under the comb.
    rect(
        c,
        start,
        y + 1,
        14,
        h - 2,
        2,
        gradient(c, start, y, start + 14, y, [
            [0, '#b3a17b'],
            [0.25, '#d7cba4'],
            [0.52, '#fbf2d5'],
            [1, '#f3e8c8']
        ])
    );
    for (let edge of [y - 4, bottom - 1]) {
        rect(c, span * 0.16, edge, 43, 5, 2, brass(c, span * 0.16, edge, 40, 5), '#645333');
        screw(c, span * 0.16 + 6, edge + 2, 1.8);
    }
}

/**
 * @summary Each spring-steel tine meets one row of holes. A strike leaves a short decaying vibration.
 */
function comb(c, span, now, struck) {
    let tip    = span * 0.548,
        bridge = span * 0.667,
        y      = 88;
    rect(c, bridge - 7, y + 3, 20, 151, 5, '#141e19');
    rect(c, bridge - 4, y, 20, 151, 5, brass(c, bridge - 7, y, 22, 148), '#423a27');
    for (let row = 0; row < 8; row++) {
        let lane    = 120 + (7 - row) * 12.3,
            elapsed = Math.max(0, now - (struck[row] ?? -100000)),
            bend    = Math.exp(-elapsed / 120) * Math.sin(elapsed * 0.11) * 4.3,
            base    = bridge - 3,
            head    = tip - 1;
        c.save();
        c.shadowColor = '#151c17aa';
        c.shadowBlur = 2;
        c.shadowOffsetY = 2.2;
        c.beginPath();
        c.moveTo(base, lane - 3.6);
        c.lineTo(head + 2, lane - 1.6 + bend);
        c.quadraticCurveTo(head - 2, lane + bend, head + 2, lane + 1.5 + bend);
        c.lineTo(base, lane + 3.4);
        c.closePath();
        c.fillStyle = gradient(c, head, lane - 4, base, lane + 3, [
            [0, '#d1c9a1'],
            [0.16, '#f5edcd'],
            [0.42, '#9caa9b'],
            [0.83, '#546259'],
            [1, '#c7c6a4']
        ]);
        c.fill();
        c.restore();
        line(c, head + 4, lane - 1 + bend, base, lane - 2.8, '#fff5d779', 0.7);
        if (elapsed < 275) {
            c.globalAlpha = 0.6 * Math.exp(-elapsed / 130);
            circle(c, head, lane + bend, 5, '#eab445');
            c.globalAlpha = 1;
        }
    }
    screw(c, bridge + 6, y + 9, 4);
    screw(c, bridge + 6, y + 141, 4, 0.9);
    line(c, tip, 92, tip, 101, '#b35039', 2);
    line(c, tip, 226, tip, 234, '#b35039', 2);
}

/**
 * @summary A cast-brass flywheel with three counterweighted spokes and a rotating walnut grip.
 */
function wheel(c, x, y, r, a) {
    let knobX = x + Math.cos(a) * r * 0.85,
        knobY = y + Math.sin(a) * r * 0.85;
    c.save();
    c.translate(x, y);
    // The flywheel is open between its spokes: the bench really shows through the rim.
    c.beginPath();
    c.arc(2, 7, r - 5, 0, tau);
    c.strokeStyle = '#25302699';
    c.lineWidth = 12;
    c.stroke();
    c.beginPath();
    c.arc(0, 3, r - 5, 0, tau);
    c.strokeStyle = '#71542f';
    c.lineWidth = 10;
    c.stroke();
    for (let layer of [
        [0, 0, '#312a1e', 11],
        [0, 2, '#8d6a39', 9],
        [-1, -1, brass(c, -r, -r, 2 * r, 2 * r), 8]
    ]) {
        c.beginPath();
        c.arc(layer[0], layer[1], r - 5, 0, tau);
        c.strokeStyle = layer[2];
        c.lineWidth = layer[3];
        c.stroke();
    }
    c.save();
    c.rotate(a);
    for (let i = 0; i < 3; i++) {
        c.rotate(tau / 3);
        c.beginPath();
        c.moveTo(-2, -9);
        c.bezierCurveTo(r * 0.29, -13, r * 0.49, -2, r * 0.89, -7);
        c.lineTo(r * 0.93, 2);
        c.bezierCurveTo(r * 0.6, 0, r * 0.37, 7, 0, 10);
        c.closePath();
        c.fillStyle = brass(c, 0, -12, r, 13);
        c.fill();
        c.strokeStyle = '#81623c';
        c.lineWidth = 1;
        c.stroke();
    }
    c.restore();
    circle(c, 0, 0, r * 0.23, brass(c, -r * 0.2, -r * 0.2, r * 0.4, r * 0.4), '#58482e');
    screw(c, 0, 0, r * 0.105, 1.2 + a);
    c.restore();
    c.save();
    c.shadowColor = '#1d211bb0';
    c.shadowBlur = 5;
    c.shadowOffsetX = 2;
    c.shadowOffsetY = 5;
    circle(c, knobX + 2, knobY + 3, 13, '#392e21');
    circle(c, knobX, knobY, 12.5, '#694a2e');
    c.restore();
    let g = c.createRadialGradient(knobX - 4, knobY - 5, 1, knobX, knobY, 12);
    g.addColorStop(0, '#ca9663');
    g.addColorStop(0.4, '#a57648');
    g.addColorStop(0.8, '#785032');
    g.addColorStop(1, '#533523');
    circle(c, knobX, knobY, 12.5, g, '#493721');
}

/**
 * @summary Paints the working mechanism and paper at the exact position shared with the audio transport.
 * @param {CanvasRenderingContext2D} c Canvas Worker drawing context.
 * @param {Object} frame CSS dimensions, appearance, current paper and ringing tines.
 */
export function paintInstrument(c, {width, height, roll, position, struck, now, palette}) {
    let l                                                       = layout(width, height),
        {span, scale, left, top, wheelX, wheelY, radius, pitch} = l,
        angle                                                   = (position * tau) / stepsPerTurn - 0.75,
        base                                                    = palette?.bench || '#c4b998',
        edge                                                    = palette?.edge || '#a49371',
        wash                                                    = c.createRadialGradient(width * 0.43, height * 0.24, 1, width * 0.48, height * 0.47, width * 0.73);
    wash.addColorStop(0, base);
    wash.addColorStop(1, edge);
    c.fillStyle = wash;
    c.fillRect(0, 0, width, height);
    c.save();
    c.translate(left, top);
    c.scale(scale, scale);
    // Fine ruled work-mat and rubbed fibres give the moving paper a stationary frame of reference.
    for (let x = -30; x < span + 30; x += 18) {
        line(c, x, -40, x, 390, '#513c2810', 0.7)
    }
    for (let y = -26; y < 390; y += 18) {
        line(c, -90, y, span + 90, y, '#513c2810', 0.7)
    }
    chassis(c, span, wheelX, wheelY, angle);
    paper(c, span, pitch, position, roll);
    comb(c, span, now, struck);
    wheel(c, wheelX, wheelY, radius, angle);
    // Opposing engraved arrows mark the two useful crank directions. They stay stationary under the moving grip.
    let ar = radius + 13;
    c.strokeStyle = palette?.mark || '#425549';
    c.fillStyle = c.strokeStyle;
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(wheelX, wheelY, ar, -0.73, 0.67);
    c.stroke();
    for (let sign of [-1, 1]) {
        let a  = sign < 0 ? -0.73 : 0.67,
            xx = wheelX + ar * Math.cos(a),
            yy = wheelY + ar * Math.sin(a);
        c.save();
        c.translate(xx, yy);
        c.rotate(a + (sign * Math.PI) / 2);
        c.beginPath();
        c.moveTo(3.2, 0);
        c.lineTo(-4, -2.5);
        c.lineTo(-4, 2.5);
        c.closePath();
        c.fill();
        c.restore();
    }
    c.textAlign = 'center';
    if (span < 700) {
        rect(c, wheelX - 72, wheelY + radius + 28, 144, 25, 4, '#30483b', '#a69d76');
        c.fillStyle = '#fff2d6';
        c.font = '600 15px monospace';
        c.fillText('TURN EITHER WAY', wheelX, wheelY + radius + 45);
    } else {
        c.font = '600 10px monospace';
        c.fillText('CRANK', wheelX + radius * 0.42, wheelY + radius + 26);
    }
    c.restore();
}
