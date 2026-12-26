import Component from './Base.mjs';
import NeoArray  from '../util/Array.mjs';

/**
 * @summary A simple CSS based clock, used inside form.field.trigger.Time.
 * @class Neo.component.Clock
 * @extends Neo.component.Base
 */
class Clock extends Component {
    static config = {
        /**
         * @member {String} className='Neo.component.Clock'
         * @protected
         */
        className: 'Neo.component.Clock',
        /**
         * @member {String} ntype='clock'
         * @protected
         */
        ntype: 'clock',
        /**
         * @member {String[]} baseCls=['neo-clock']
         */
        baseCls: ['neo-clock'],
        /**
         * Value in px. When left `null`, `beforeSetFontSize` derives it proportionally from numeric `size`
         * (`size / 25`, yielding `20` at `size: 500`, or `20` when `size` is non-numeric). Explicit numeric
         * values from subclass `static config`, instance configs, or runtime sets are preserved as-is.
         * @member {Number|null} fontSize_=null
         * @reactive
         */
        fontSize_: null,
        /**
         * Show a small disc on the center of the clock (above the pointers)
         * @member {Boolean} showDisc_=true
         * @reactive
         */
        showDisc_: true,
        /**
         * Value in px
         * @member {Number|null} size_=500
         * @reactive
         */
        size_: 500,
        /**
         * Format: hh:mm
         * @member {String} time_='00:00'
         * @reactive
         */
        time_: '00:00',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-minutes'], style: {}},
            {cls: ['neo-hours'],   style: {}}
        ]}
    }

    /**
     * @summary Applies the inline `fontSize` in pixels and writes `--neo-clock-hand-scale` from `fontSize / size`
     * for positive numeric sizes (or clears it otherwise).
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetFontSize(value, oldValue) {
        let me      = this,
            {style} = me;

        style.fontSize = `${value}px`;
        style['--neo-clock-hand-scale'] = Neo.isNumber(me.size) && me.size > 0
            ? value / me.size
            : null;
        me.style = style
    }

    /**
     * Triggered after the showDisc config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowDisc(value, oldValue) {
        let {cls} = this;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-show-disc')
        this.cls = cls
    }

    /**
     * @summary Writes the inline `width` and `--neo-clock-hand-scale` for numeric sizes so height follows
     * the square aspect ratio, or clears inline dimensions and hand scale through explicit null overrides.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetSize(value, oldValue) {
        let me      = this,
            {style} = me;

        if (Neo.isNumber(value)) {
            style.height = null;
            style.width = `${value}px`;
            style['--neo-clock-hand-scale'] = value > 0
                ? me.fontSize / value
                : null
        } else {
            style.height = null;
            style.width = null;
            style['--neo-clock-hand-scale'] = null
        }
        me.style = style
    }

    /**
     * Triggered after the time config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTime(value, oldValue) {
        let timeArray    = value.split(':').map(e => Number(e)),
            hoursAngle   = 30 * (timeArray[0] % 12) + .5 * timeArray[1],
            minutesAngle = timeArray[1] * 6,
            vdom         = this.vdom;

        vdom.cn[0].style.transform = `rotate(${minutesAngle}deg)`;
        vdom.cn[1].style.transform = `rotate(${hoursAngle}deg)`;

        this.update()
    }

    /**
     * @summary Resolves an unset (`null`) `fontSize` proportionally from numeric `size` (`size / 25`,
     * defaulting to `20` when `size` is non-numeric) while preserving explicit class, instance, and runtime values.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetFontSize(value, oldValue) {
        if (value === null) {
            let {size} = this;

            return Neo.isNumber(size) ? Number((size / 25).toFixed(2)) : 20
        }

        return value
    }
}

export default Neo.setupClass(Clock);
