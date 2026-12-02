import Component from '../../../src/component/Base.mjs';

/**
 * @summary Repeats a four-by-four weaving draft at any specimen size using four painted rows.
 * The weft runs across the entire sample. A 1 in the draft places a warp thread over it.
 * @class Neo.examples.theme.patternRoom.Swatch
 * @extends Neo.component.Base
 */
class Swatch extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.patternRoom.Swatch'
         * @protected
         */
        className: 'Neo.examples.theme.patternRoom.Swatch',
        /**
         * @member {String[]} cls=['pattern-cloth']
         */
        cls: ['pattern-cloth'],
        /**
         * Four rows of four crossings in reading order.
         * @member {String|null} draft_=null
         * @reactive
         */
        draft_: null,
        /**
         * Yarn spacing in CSS pixels.
         * @member {Number} pitch_=8
         * @reactive
         */
        pitch_: 8,
        /**
         * @member {Boolean} reversed_=false
         * @reactive
         */
        reversed_: false,
        /**
         * @member {String} role='img'
         */
        role: 'img',
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            'aria-label': 'Woven cloth from the current four-by-four draft',
            cn          : Array.from({length: 4}, () => ({tag: 'span', cls: ['pattern-warp-row']}))
        }
    }

    /**
     * @summary A raised thread has a shaded edge and a lit crown. An unraised thread exposes the weft below.
     * @param {String|null} value
     * @protected
     */
    afterSetDraft(value) {
        if (!value) return;

        const rows = {};

        for (let row = 0; row < 4; row++) {
            const stops = [];

            for (let column = 0; column < 4; column++) {
                const start = column * 25,
                      yarn  = column === 3 ? '--pattern-tracer' : '--pattern-warp';

                if (value[row * 4 + column] === '1') {
                    stops.push(
                        `color-mix(in srgb, var(${yarn}) 65%, black) ${start}%`,
                        `var(${yarn}) ${start + 6}%`,
                        `color-mix(in srgb, var(${yarn}) 72%, white) ${start + 12}%`,
                        `var(${yarn}) ${start + 19}%`,
                        `color-mix(in srgb, var(${yarn}) 65%, black) ${start + 25}%`
                    )
                } else {
                    stops.push(`transparent ${start}% ${start + 25}%`)
                }
            }
            rows['--pattern-row-' + row] = `linear-gradient(90deg, ${stops.join(', ')})`
        }
        this.addStyle(rows)
    }

    /**
     * @param {Number} value
     * @protected
     */
    afterSetPitch(value) {
        this.addStyle({'--pattern-pitch': value + 'px'})
    }

    /**
     * @param {Boolean} value
     * @protected
     */
    afterSetReversed(value) {
        this[value ? 'addCls' : 'removeCls']('pattern-yarns-reversed')
    }
}

export default Neo.setupClass(Swatch);
