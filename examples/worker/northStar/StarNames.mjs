import Button                from '../../../src/button/Base.mjs';
import Container             from '../../../src/container/Base.mjs';
import ViewportStateProvider from './ViewportStateProvider.mjs';

/**
 * @summary The names of the north stars around the ring, like the hours of a clock. Each one calls the pole to its star.
 *
 * A name stands outside of the ring on the side of its star. The stylesheet turns the place in the flat picture into one on the
 * page. Vega comes by twice, and has one name for both times.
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
        let [{name}] = ages,
            x        = ages.reduce((sum, age) => sum + age.x, 0) / ages.length,
            y        = ages.reduce((sum, age) => sum + age.y, 0) / ages.length,
            away     = Math.hypot(x, y),
            years    = ages.map(({value}) => ViewportStateProvider.formatYear(value));

        return {
            module : Button,
            bind   : {pressed: ({north}) => north.isNorth && north.name === name},
            cls    : ['north-star-name'],
            handler: 'onNameClick',
            style  : {'--away-x': x / away, '--away-y': y / away, '--x': x, '--y': y},
            text   : `${name}\n${years.join(' · ')}`,
            years  : ages.map(({value}) => value)
        }
    }
}

export default Neo.setupClass(StarNames);
