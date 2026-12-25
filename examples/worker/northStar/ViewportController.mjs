import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary What the buttons of the page do.
 * @class Neo.examples.worker.northStar.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.ViewportController'
    }

    /**
     * @summary Opens the shutter for as long as chosen.
     * @param {Object} data
     * @param {String} data.value In hours
     */
    onExposureChange({value}) {
        this.setState('exposure', value)
    }

    /**
     * @summary Calls the pole to a star, to the closer of her times. Vega has two, and a second click goes to the other.
     * @param {Object}   data
     * @param {Object}   data.component
     * @param {Number[]} data.component.years The years in which the star is north and closest
     */
    onNameClick({component: {years}}) {
        let year   = this.getState('year'),
            others = years.filter(value => Math.round(year) !== value);

        if (others.length) {
            others.sort((a, b) => Math.abs(a - year) - Math.abs(b - year));
            this.setState('year', others[0])
        }
    }

    /**
     * @summary Lets the pole walk, or holds it. From the last year it starts over at the first.
     */
    onPlayClick() {
        let me      = this,
            playing = !me.getState('playing');

        if (playing && me.getState('year') >= me.getState('to')) {
            me.setState('year', me.getState('from'))
        }

        me.setState('playing', playing)
    }

    /**
     * @summary Brings the pole back to where it stands now.
     */
    onTodayClick() {
        this.setState('year', new Date().getFullYear())
    }
}

export default Neo.setupClass(ViewportController);
