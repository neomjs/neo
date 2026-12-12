/**
 * @module Neo.examples.theme.overprint.Sleeve
 * @summary Two printing plates and a keyline on a square sheet. Preview and download are the same SVG.
 */

// These are the inks in the document. Changing the editor theme must never recolour an edition.
export const inks = [
    {id: 'tide',   text: 'Ultramarine + Flame', paper: '#fff3d4', dark: '#151937', blue: '#183ec7', red: '#ff5325'},
    {id: 'moss',   text: 'Pine + Marigold',     paper: '#fcf2ce', dark: '#112f32', blue: '#076558', red: '#ffae12'},
    {id: 'orchid', text: 'Plum + Peony',        paper: '#ffe6d7', dark: '#2e1637', blue: '#622576', red: '#ff487c'},
    {id: 'night',  text: 'Ice + Persimmon',     paper: '#101932', dark: '#ffefc7', blue: '#65c9ed', red: '#ff683f'}
];

/**
 * @summary Keeps editable copy as XML text, including pasted punctuation.
 * @param {String} value Label text.
 * @returns {String}
 */
function copy(value) {
    return (value || '').toWellFormed().toUpperCase().replace(/[\u0000-\u001f\ufffe\uffff]/g, ' ')
        .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * @summary Fit long lines without stretching a short title across a whole plate.
 * @param {String} value Raw type.
 * @param {Number} width Available line width.
 * @returns {String} Optional SVG length attributes.
 */
function fit(value, width) {
    return value ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : ''
}

/**
 * @summary Carved contours of the sea, peaks, or concentric orbital ellipses.
 * @param {String} scene Plate design.
 * @returns {String}
 */
function contours(scene) {
    if (scene === 'orbit') {
        return Array.from({length: 18}, (_, i) =>
            `<ellipse cx="507" cy="565" rx="${307 + 19 * i}" ry="${85 + i * 9}" transform="rotate(-23 507 565)" fill="none" stroke="currentColor" stroke-width="${3 + i * .31}"/>`
        ).join('')
    }

    return Array.from({length: 28}, (_, i) => {
        let y = 17 * i,
            d = scene === 'peaks'
                ? `M-24 ${656 + y} 209 ${377 + 1.27 * y} 390 ${623 + y} 512 ${495 + y} 608 ${591 + y} 765 ${465 + y} 1024 ${725 + y}`
                : `M-24 ${557 + y} C153 ${369 + y * 1.47} 312 ${419 + y * 1.12} 463 ${558 + y}
                    S802 ${790 + y * .47} 1024 ${491 + y * 1.23}`;

        return `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${7 + i * .36}"/>`
    }).join('')
}

/**
 * @summary Lay out a self-contained, scalable 12-inch jacket in print coordinates.
 * @param {Object} data Press settings.
 * @returns {String} The complete SVG, without the record or workbench.
 */
export function printSleeve({title, artist, ink, scene, offset, screen}) {
    const
        {blue, red, dark, paper} = inks.find(entry => entry.id === ink) || inks[0],
        heading                  = copy(title),
        measure                  = Math.min(905, Array.from(title || '').length * 125),
        name                     = copy(artist),
        shift                    = (Number(offset) || 0) * 1000 / (12 * 72),
        lines                    = contours(scene),
        sun                      = scene === 'orbit'
            ? '<circle cx="502" cy="555" r="234"/>'
            : '<circle cx="654" cy="484" r="223"/>',
        disc                     = `<g transform="translate(${shift} ${-shift / 2})" fill="${red}">${sun}</g>` +
            (screen ? `<g fill="url(#screen)" opacity=".38">${sun}</g>` : ''),
        birds                    = scene === 'orbit' ? '' :
            '<path d="M92 344q32 -24 69 3q22 -45 72 -43q-45 19 -65 70q-38 -30 -76 -30M252 287q22 -8 40 4q13 -24 42 -27q-27 14 -37 45q-25 -20 -45 -22"/>';

    return `<svg xmlns="http://www.w3.org/2000/svg" width="12in" height="12in" viewBox="0 0 1000 1000">
<title>${heading} — ${name}</title>
<defs>
    <pattern id="screen" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(32)">
        <circle cx="4.5" cy="4.5" r="2" fill="${dark}"/>
    </pattern>
    <clipPath id="window"><path d="M0 235h1000v660H0z"/></clipPath>
    <g id="cut">${lines}</g>
    ${scene === 'orbit' ? '<clipPath id="upper"><path d="M0 0H1000V356L0 780Z"/></clipPath>' : ''}
    <g id="star"><path d="M0 -29Q3 -3 25 0Q3 3 0 29Q-3 3 -25 0Q-3 -3 0 -29"/></g>
</defs>
<path fill="${paper}" d="M0 0h1000v1000H0z"/>
<g fill="${dark}" font-family="Arial, Helvetica, sans-serif">
    <g font-family="monospace" font-size="24" font-weight="bold" letter-spacing="3">
        <text x="50" y="58"${name.length > 23 ? fit(name, 545) : ''}>${name}</text>
        <text x="950" y="58" text-anchor="end">STEREO / 33⅓</text>
    </g>
    <path d="M50 79H950" stroke="${dark}" stroke-width="3"/>
    <text x="44" y="226" font-size="182" font-weight="1000" letter-spacing="-8"${fit(title, measure)}>${heading}</text>
    <g clip-path="url(#window)">
        ${disc}
        ${birds}
        <use href="#star" x="401" y="345"/>
        <use href="#star" transform="translate(902 395) scale(.64)"/>
        <use href="#star" transform="translate(359 384) scale(.43)"/>
        ${scene === 'orbit' ? '<circle cx="882" cy="347" r="46"/><circle cx="184" cy="430" r="18"/>' : ''}
        <use href="#cut" color="${red}" x="${shift}" y="${shift / 2}"/>
        <use href="#cut" color="${blue}"/>
        ${scene === 'orbit' ? `<g clip-path="url(#upper)">${disc}</g>` : ''}
    </g>
    <path d="M50 912H950" stroke="${dark}" stroke-width="3"/>
    <g transform="translate(73 951) skewX(-25)" fill="none" stroke="${blue}" stroke-width="5">
        <ellipse rx="19" ry="22"/><ellipse cx="15" rx="19" ry="22"/><ellipse cx="30" rx="19" ry="22"/>
    </g>
    <text x="154" y="961" font-size="28" font-weight="bold" letter-spacing="1">OVERPRINT RECORDS</text>
    <g fill="${dark}" font-family="monospace" font-size="24" font-weight="bold" letter-spacing="2">
        <text x="953" y="960" text-anchor="end">OP—${({waves: '01', peaks: '02', orbit: '03'})[scene]}</text>
    </g>
    <circle cx="759" cy="951" r="14" fill="${red}"/>
    <circle cx="794" cy="951" r="14" fill="${blue}"/>
    <circle cx="829" cy="951" r="14"/>
</g></svg>`
}

/**
 * @summary Print the four-inch centre label using the sleeve's second ink.
 * @param {Object} data Press settings.
 * @returns {String} An independent, round label with a spindle hole.
 */
export function printLabel({artist, ink, title}) {
    const {red, dark, paper} = inks.find(entry => entry.id === ink) || inks[0],
          type               = ink === 'night' ? paper : dark;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="4in" height="4in" viewBox="0 0 400 400">
    <title>${copy(title)} — Side A</title>
    <defs>
        <path id="rim" d="M37 200a163 163 0 1 1 326 0"/>
        <path id="foot" d="M32 200a168 168 0 0 0 336 0"/>
    </defs>
    <path d="M0 200a200 200 0 1 0 400 0a200 200 0 1 0 -400 0M186 200a14 14 0 1 1 28 0a14 14 0 1 1 -28 0" fill="${red}" fill-rule="evenodd"/>
    <g fill="${type}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold">
        <circle cx="200" cy="200" r="189" fill="none" stroke="currentColor" color="${type}" stroke-width="2"/>
        <text font-size="21" letter-spacing="3"><textPath href="#rim" startOffset="50%">OVERPRINT RECORDS</textPath></text>
        <text font-size="19" letter-spacing="4"><textPath href="#foot" startOffset="50%">STEREO  •  33⅓ RPM</textPath></text>
        <text x="200" y="142" font-size="46"${fit(title, Math.min(282, Array.from(title || '').length * 36))}>${copy(title)}</text>
        <path d="M28 178H150M250 178H372M28 222H150M250 222H372" stroke="${type}" stroke-width="3"/>
        <text x="88" y="208" font-size="22">SIDE A</text>
        <text x="312" y="208" font-size="22">12 IN</text>
        <text x="200" y="273" font-size="29"${fit(artist, Math.min(223, Array.from(artist || '').length * 23))}>${copy(artist)}</text>
        <g transform="translate(185 309) skewX(-23)" stroke="${paper}" fill="none" stroke-width="5">
            <ellipse rx="17" ry="19"/><ellipse cx="15" rx="17" ry="19"/><ellipse cx="30" rx="17" ry="19"/>
        </g>
    </g>
</svg>`
}
