/**
 * @summary The renderer and gesture recognizer use the same wheel centre and feed distance, including on phones.
 * @param {Number} width Available CSS pixels.
 * @param {Number} height Available CSS pixels.
 * @returns {Object} Drawing scale, origin, strip pitch and wheel dimensions in drawing units.
 */
export function layout(width, height) {
    let span  = width < 720 || width / height < 1.65 ? 550 : 1020,
        scale = Math.min(width / span, height / 315);
    return {
        span,
        scale,
        left  : (width - span * scale) / 2,
        top   : (height - 315 * scale) / 2 - 8 * scale,
        wheelX: span * 0.825,
        wheelY: 165,
        radius: span < 700 ? 60 : 72,
        pitch : span < 700 ? 18 : 23
    };
}
