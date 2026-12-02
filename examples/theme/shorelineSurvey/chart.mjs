/**
 * @module examples/theme/shorelineSurvey/chart
 * @summary Deterministic survey chart and depth profiles for the shoreline workbench.
 */

export const TRANSECTS = [
    {id: 'A', name: 'North Shelf',     from: [392, 125], to: [785, 88],  depths: [0, 4, 9, 15, 21, 28]},
    {id: 'B', name: 'Inlet Approach',  from: [334, 223], to: [805, 190], depths: [0, 7, 16, 24, 31, 39]},
    {id: 'C', name: 'Mid Reach',       from: [255, 325], to: [820, 325], depths: [0, 6, 12, 19, 28, 36]},
    {id: 'D', name: 'South Bank',      from: [160, 425], to: [745, 485], depths: [0, 3, 8, 17, 26, 34]}
];

const GRID = [
    ...Array.from({length: 15}, (_, index) => 'M ' + (index + 1) * 60 + ' 0 V 560'),
    ...Array.from({length: 9}, (_, index) => 'M 0 ' + (index + 1) * 60 + ' H 960')
].join(' ');

const SOUNDINGS = [
    [480, 66, 8], [550, 108, 12], [650, 63, 18], [710, 134, 24],
    [425, 202, 9], [510, 175, 16], [620, 223, 25], [755, 245, 34],
    [370, 288, 10], [460, 254, 15], [570, 290, 23], [695, 370, 31],
    [320, 380, 11], [420, 345, 17], [530, 405, 24], [650, 445, 32],
    [275, 458, 8], [370, 486, 15], [535, 500, 27], [850, 410, 38]
];

/**
 * @summary Returns the coastal survey as an SVG string using the selected transect.
 * @param {Number} index Selected transect index.
 * @param {Boolean} showSoundings Whether to show chart soundings.
 * @returns {String}
 */
export function chartMarkup(index = 1, showSoundings = true) {
    const lines = TRANSECTS.map((transect, i) => {
        const [x1, y1] = transect.from,
              [x2, y2] = transect.to;

        return `<line class="shore-transect${i === index ? ' shore-transect-selected' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><circle class="shore-transect-origin${i === index ? ' shore-transect-selected' : ''}" cx="${x1}" cy="${y1}" r="4"/>`
    }).join(''),
          soundings = showSoundings ? SOUNDINGS.map(([x, y, depth]) =>
              `<text class="shore-sounding" x="${x}" y="${y}">${depth}</text>`
          ).join('') : '';

    return `<svg class="shore-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 560" role="img" aria-label="Coastal survey chart with four transects">
        <rect class="shore-water" width="960" height="560"/>
        <g class="shore-contours">
            <path d="M 505 -20 C 500 65 437 115 412 172 C 383 239 346 253 309 310 C 274 367 225 390 191 441 C 157 490 108 527 45 570"/>
            <path d="M 535 -20 C 529 70 466 125 440 183 C 411 250 373 266 337 324 C 302 380 253 405 219 455 C 183 507 136 541 78 575"/>
            <path d="M 565 -20 C 558 75 495 135 469 194 C 439 261 402 279 365 338 C 330 395 282 420 247 470 C 213 521 166 552 110 580"/>
            <path d="M 595 -20 C 586 80 524 145 498 205 C 468 272 431 292 394 352 C 359 409 311 435 276 485 C 243 533 197 563 145 585"/>
            <path d="M 625 -20 C 615 85 553 155 527 216 C 497 283 460 305 423 366 C 388 423 340 450 305 500 C 273 546 230 574 180 590"/>
        </g>
        <path class="shore-land" d="M 0 0 H 475 C 455 75 395 105 376 158 C 350 226 310 235 278 294 C 250 348 197 370 164 420 C 130 470 82 500 0 515 Z"/>
        <path class="shore-chart-grid" d="${GRID}"/>
        <path class="shore-coast" d="M 475 0 C 455 75 395 105 376 158 C 350 226 310 235 278 294 C 250 348 197 370 164 420 C 130 470 82 500 0 515"/>
        <g class="shore-soundings">${soundings}</g>
        <g class="shore-transects">${lines}</g>
        <text class="shore-map-label" x="78" y="100">NORTH REACH</text>
        <text class="shore-map-caption" x="78" y="120">COASTAL SURVEY</text>
        <text class="shore-water-label" x="690" y="31">OPEN WATER</text>
        <g class="shore-compass" transform="translate(905 100)"><path d="M 0 -21 L 0 18 M -6 -11 L 0 -21 L 6 -11"/><text x="0" y="-29">N</text></g>
        <g class="shore-scale" transform="translate(540 531)"><path d="M 0 0 H 120 M 0 -5 V 5 M 60 -5 V 5 M 120 -5 V 5"/><text x="0" y="20">0</text><text x="60" y="20">1</text><text x="120" y="20">2 km</text></g>
    </svg>`
}

/**
 * @summary Returns a fixed 0–40 m depth profile for the selected transect.
 * @param {Number} index Selected transect index.
 * @returns {String}
 */
export function profileMarkup(index = 1) {
    const transect = TRANSECTS[index] || TRANSECTS[1],
          points   = transect.depths.map((depth, i) => [48 + i * 64, 24 + depth * 3]),
          path     = points.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' '),
          dots     = points.map(([x, y]) => `<circle class="shore-profile-point" cx="${x}" cy="${y}" r="3"/>`).join('');

    return `<svg class="shore-profile" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 180" role="img" aria-label="Depth profile for ${transect.name}, zero to forty metres">
        <path class="shore-profile-grid" d="M 48 24 H 368 M 48 84 H 368 M 48 144 H 368"/>
        <path class="shore-profile-area" d="${path} L 368 144 H 48 Z"/>
        <path class="shore-profile-line" d="${path}"/>
        ${dots}
        <g class="shore-profile-label"><text x="44" y="28" text-anchor="end">0 m</text><text x="44" y="88" text-anchor="end">20</text><text x="44" y="148" text-anchor="end">40 m</text><text x="48" y="168">SHORE</text><text x="368" y="168" text-anchor="end">OFFSHORE</text></g>
    </svg>`
}
