import Component from '../../../src/component/Base.mjs';

/**
 * @summary A thread's readings as a line, with its limit as a rule to read them against.
 *
 * The drawing is plain SVG, so every stroke takes its colour from the sheet and a theme reaches all of it. The
 * limit is part of the scale: a reading on the wrong side of it is seen on the wrong side of the rule.
 *
 * @class Neo.examples.theme.middleWatch.Trend
 * @extends Neo.component.Base
 */
class Trend extends Component {
    /**
     * The drawing's box, and the part of it the line may use. The right side stays free for the last value.
     * @member {Object} box
     * @static
     */
    static box = {bottom: 86, height: 104, left: 12, right: 196, top: 18, width: 268}

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.Trend'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.Trend',
        /**
         * @member {String[]} cls=['mw-trend-chart']
         */
        cls: ['mw-trend-chart'],
        /**
         * The limit the readings are held against, or null for none.
         * @member {Number|null} limit_=null
         * @reactive
         */
        limit_: null,
        /**
         * When each reading was taken, in minutes on any clock. Without them the readings are spaced evenly.
         * @member {Number[]|null} times_=null
         * @reactive
         */
        times_: null,
        /**
         * The readings, oldest first.
         * @member {Number[]|null} values_=null
         * @reactive
         */
        values_: null
    }

    /**
     * Triggered after the limit config got changed
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetLimit(value, oldValue) {
        this.draw()
    }

    /**
     * Triggered after the times config got changed
     * @param {Number[]|null} value
     * @param {Number[]|null} oldValue
     * @protected
     */
    afterSetTimes(value, oldValue) {
        this.draw()
    }

    /**
     * Triggered after the values config got changed
     * @param {Number[]|null} value
     * @param {Number[]|null} oldValue
     * @protected
     */
    afterSetValues(value, oldValue) {
        this.draw()
    }

    /**
     * @summary Draws the limit's rule, the line through the readings, and a dot per reading, the last one marked.
     * Fewer than two readings draw nothing.
     * @protected
     */
    draw() {
        let me                                        = this,
            {limit, times, values}                    = me,
            {bottom, height, left, right, top, width} = Trend.box,
            nodes                                     = [],
            max, min, points, scale, span;

        if (values?.length > 1) {
            max    = Math.max(...values, limit ?? -Infinity);
            min    = Math.min(...values, limit ?? Infinity);
            scale  = value => max === min ? (top + bottom) / 2 : bottom - (value - min) / (max - min) * (bottom - top);
            // A reading sits where its time puts it; without usable times the readings are spaced evenly
            span   = times?.length === values.length ? times.at(-1) - times[0] : 0;
            points = values.map((value, index) => [
                Math.round(left + (span > 0 ? (times[index] - times[0]) / span : index / (values.length - 1)) * (right - left)),
                Math.round(scale(value) * 10) / 10
            ]);

            if (limit != null) {
                nodes.push({tag: 'line', cls: ['mw-trend-rule'], x1: 0, x2: width, y1: scale(limit), y2: scale(limit)})
            }

            nodes.push({tag: 'polyline', cls: ['mw-trend-line'], points: points.map(point => point.join(',')).join(' ')});

            points.forEach(([x, y], index) => {
                nodes.push({
                    tag: 'line',
                    cls: index === points.length - 1 ? ['mw-trend-dot', 'mw-trend-dot-last'] : ['mw-trend-dot'],
                    x1 : x,
                    x2 : x,
                    y1 : y,
                    y2 : y
                })
            })
        }

        me.getVdomRoot().cn = nodes.length < 1 ? [] : [{
            tag                : 'svg',
            'aria-hidden'      : 'true',
            preserveAspectRatio: 'none',
            viewBox            : `0 0 ${width} ${height}`,
            cn                 : nodes
        }];

        me.update()
    }
}

export default Neo.setupClass(Trend);
