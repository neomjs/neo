import Button                from '../../../src/button/Base.mjs';
import Container             from '../../../src/container/Base.mjs';
import ViewportStateProvider from './ViewportStateProvider.mjs';

/**
 * @summary The names of the north stars around the ring, like the hours of a clock. Each one calls the pole to its star.
 *
 * A name stands beside its star, on the side away from the pole that comes by, so it covers neither. The stylesheet turns the place
 * in the flat picture into one on the page. Vega comes by twice, and has one name for both times.
 * @class Neo.examples.worker.northStar.StarNames
 * @extends Neo.container.Base
 */
class StarNames extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.StarNames'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.StarNames',
        /**
         * The times of the north stars.
         * @member {Object[]} ages_=[]
         * @reactive
         */
        ages_: [],
        /**
         * @member {String[]} cls=['north-star-names']
         * @reactive
         */
        cls: ['north-star-names'],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {String} tag='nav'
         * @reactive
         */
        tag: 'nav',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {'aria-label': 'North stars', cn: []}
    }

    /**
     * Triggered after the ages config got changed
     * @param {Object[]}      value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetAges(value, oldValue) {
        let me    = this,
            stars = new Map();

        value.forEach(age => stars.set(age.id, [...(stars.get(age.id) || []), age]));

        if (stars.size) {
            me.removeAll();
            me.add([...stars.values()].map(ages => me.createName(ages)))
        }
    }

    /**
     * @param {Object[]} ages The times of one star
     * @returns {Object} The config of its button
     * @protected
     */
    createName(ages) {
        let [{name, out}] = ages,
            x             = ages.reduce((sum, age) => sum + age.x, 0) / ages.length,
            y             = ages.reduce((sum, age) => sum + age.y, 0) / ages.length,
            // The longer side counts, so the box of a name meets the square around its star, and not a circle inside of it
            away          = Math.max(Math.abs(x), Math.abs(y)),
            years         = ages.map(({value}) => ViewportStateProvider.formatYear(value)).join(' · ');

        return {
            module : Button,
            bind   : {pressed: ({north}) => north.isNorth && north.name === name},
            cls    : ['north-star-name'],
            handler: 'onNameClick',
            style  : {'--away-x': x / away, '--away-y': y / away, '--out': Math.max(1, out), '--side': out > 1 ? -1 : 1, '--x': x, '--y': y},
            text   : [{cls: ['north-star-name-star'], tag: 'span', text: name}, {cls: ['north-star-name-years'], tag: 'span', text: years}],
            years  : ages.map(({value}) => value)
        }
    }
}

export default Neo.setupClass(StarNames);
