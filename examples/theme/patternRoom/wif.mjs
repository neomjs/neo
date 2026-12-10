/**
 * @module examples/theme/patternRoom/wif
 * @summary Encodes the editor's one four-end, four-pick repeat as a WIF 1.1 rising-shed draft.
 * Straight threading assigns each column its own shaft. Treadle n lifts the shafts marked in row n,
 * so a single treadle reproduces each pick even when two rows have the same tie-up.
 * @param {Object} data
 * @param {String} data.draft Sixteen crossings in pick-major order (1 = warp raised).
 * @param {Array<Number[]>} data.palette Opaque sRGB triples for the primary, secondary and tracer yarns.
 * @param {Boolean} data.reversed Whether the primary and secondary yarns exchange warp and weft roles.
 * @param {String} data.title Draft name supplied by the editor.
 * @returns {String} A CRLF-delimited weaving information file.
 */
export function createWif({draft, palette, reversed, title}) {
    let straight = ['1=1', '2=2', '3=3', '4=4'],
        tieup    = [],
        warp     = reversed ? 2 : 1,
        weft     = reversed ? 1 : 2,
        sections, lines;

    for (let pick = 0; pick < 4; pick++) {
        let shafts = [];
        for (let end = 0; end < 4; end++) {
            if (draft[pick * 4 + end] === '1') shafts.push(end + 1)
        }
        // An omitted tie-up key means no shafts are tied. TREADLING still includes this pick.
        if (shafts.length) tieup.push(`${pick + 1}=${shafts.join(',')}`)
    }

    sections = {
        TEXT           : ['Title=' + title],
        WEAVING        : ['Shafts=4', 'Treadles=4', 'Rising Shed=true'],
        'COLOR PALETTE': ['Entries=3', 'Range=0,255'],
        'COLOR TABLE'  : palette.map((rgb, i) => `${i + 1}=${rgb.join(',')}`),
        WARP           : ['Threads=4', 'Units=centimeters', 'Color=' + warp],
        WEFT           : ['Threads=4', 'Units=centimeters', 'Color=' + weft],
        THREADING      : straight,
        TIEUP          : tieup,
        TREADLING      : straight,
        'WARP COLORS'  : [`1=${warp}`, `2=${warp}`, `3=${warp}`, '4=3'],
        NOTES          : ['1=One repeat. In Pattern Room, end 1 is the left column and pick 1 is the top row.',
            '2=Choose yarn size and sett for your loom. Screen thread spacing is a preview setting.']
    };

    lines = [
        '[WIF]', 'Version=1.1', 'Date=April 20, 1997', 'Developers=wif@mhsoft.com',
        'Source Program=Neo Pattern Room', '', '[CONTENTS]',
        ...Object.keys(sections).map(section => section + '=true')
    ];

    for (let [section, entries] of Object.entries(sections)) {
        lines.push('', '[' + section + ']', ...entries)
    }
    return lines.join('\r\n') + '\r\n'
}
