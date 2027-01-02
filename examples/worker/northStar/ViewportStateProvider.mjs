import FrameClock    from '../FrameClock.mjs';
import Sky           from './Sky.mjs';
import Stars         from './Stars.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary The state of the page: one year, and what follows from it.
 *
 * The canvas, the slider, the names, the buttons and the running clock all write `year` here, and what the page says is worked out
 * from it: who is north, how far from the pole, and what is told of that time.
 * @class Neo.examples.worker.northStar.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    /**
     * What is told of a time: the first entry whose years hold the chosen one. Most years have none.
     *
     * Pytheas, by Hipparchus' commentary on Aratus: at the pole lies no star, but an empty space. Hipparchus, by the Almagest
     * VII 2: his places of the stars against those of Timocharis. Columbus, journal of 17 September 1492, in Markham's words.
     * @member {Object[]} chronicle
     * @static
     */
    static chronicle = [
        {from: -13000, text: 'Nobody writes it down.',                                                                    to: -11000},
        {from:  -2700, text: 'Egypt builds its pyramids under this pole.',                                                to: -2500},
        {from:   -360, text: 'There is no star at the pole, writes Pytheas. The place is empty.',                         to: -280},
        {from:   -160, text: 'Hipparchus compares his sky with notes a century and a half old, and finds the pole has moved.', to: -100},
        {from:   1470, text: '“The star makes the movement, and not the needles”, notes Columbus.',                       to: 1515},
        {from:   1950, text: 'Polaris is still drawing closer, until AD 2102.',                                          to: 2090},
        {from:   2090, text: 'As close as Polaris gets.',                                                                 to: 2115},
        {from:  13000, text: 'Vega is north again, 25,600 years later.',                                                 to: 14000}
    ]

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.ViewportStateProvider',
        /**
         * `ages` are the times at which a star is north and closest, see `createAge()`. `exposure` is in hours. `frame` is where the
         * picture lies on the page, see `Sky.frameOf()`.
         * @member {Object} data
         */
        data: {
            ages    : [],
            exposure: '4',
            frame   : {scale: 0, x: 0, y: 0},
            from    : 0,
            isDay   : false,
            north   : {distance: 0, isNorth: false, name: ''},
            playing : false,
            to      : 0,
            year    : 2026
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            distanceText: ({north: {distance, isNorth, name}}) =>
                !name ? '' : isNorth ? `${distance.toFixed(1)}° from the pole` : `${name} is closest, ${distance.toFixed(1)}° away`,
            northText: ({north: {isNorth, name}}) => !name ? '' : isNorth ? `${name} is north` : 'No star is north',
            fromText : ({from}) => `Vega · ${ViewportStateProvider.formatYear(from)}`,
            noteText : ({year}) => ViewportStateProvider.chronicle.find(entry => year >= entry.from && year < entry.to)?.text || '',
            toText   : ({to}) => `Vega · ${ViewportStateProvider.formatYear(to)}`,
            yearText : ({year}) => ViewportStateProvider.formatYear(year)
        },
        /**
         * @member {Object} stores
         */
        stores: {
            stars: {
                module   : Stars,
                listeners: {load: 'onStarsLoad'}
            }
        }
    }

    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * Years that go by in a second while the pole walks on its own.
     * @member {Number} pace=420
     */
    pace = 420
    /**
     * Before the catalogue is there it knows Vega alone. She is all it takes to find the first and the last year.
     * @member {Neo.examples.worker.northStar.Sky} sky
     */
    sky = Neo.create(Sky, {stars: [Sky.vega]})
    /**
     * The year to which the walk has brought the pole. Any other one was set by somebody who wants to lead it.
     * @member {Number|null} walked=null
     * @protected
     */
    walked = null

    /**
     * @param {Number} year The astronomical year
     * @returns {String} As people count
     * @static
     */
    static formatYear(year) {
        let whole = Math.round(year),
            count = Math.abs(whole > 0 ? whole : 1 - whole),
            text  = count < 10000 ? String(count) : count.toLocaleString('en-US');

        return whole > 0 ? `AD ${text}` : `${text} BC`
    }

    /**
     * @param {Object} passage      As `Sky#passages()` names it
     * @param {Object} passage.star
     * @param {Number} passage.year
     * @returns {{id: Number, name: String, out: Number, value: Number, x: Number, y: Number}} `value` is the year, as a mark of the
     * slider has it. `x` and `y` are the place of the star in the flat picture. The pole of that year stands `out` times as far from
     * the middle
     * @protected
     */
    createAge({star, year}) {
        let place = Sky.project(Sky.placeOf(star, year)),
            pole  = Sky.project(Sky.poleAt(year));

        return {id: star.id, name: star.name, out: Math.hypot(pole.x, pole.y) / Math.hypot(place.x, place.y), value: year, ...place}
    }

    /**
     * @param {Number} year
     * @returns {String} The year and its north star, for those who hear the slider
     */
    describe(year) {
        let me     = this,
            {sky}  = me,
            {name} = me.getData('north') || {},
            text   = me.constructor.formatYear(year);

        if (!name) {
            return text
        }

        sky.year = year;

        return `${text}, ${sky.north.isNorth ? `${sky.north.star.name} is north` : 'no star is north'}`
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        this.clock.destroy();
        this.sky.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Asks the sky of the year who is north.
     * @protected
     */
    lookUp() {
        let me = this,
            distance, isNorth, star;

        if (me.getStore('stars')?.isLoaded) {
            me.sky.year                 = me.getData('year');
            ({distance, isNorth, star} = me.sky.north);

            me.setData('north', {distance, isNorth, name: star.name})
        }
    }

    /**
     * @summary The page runs from one passage of Vega to her next.
     */
    onConstructed() {
        let me            = this,
            [first, last] = me.sky.passages({from: -14000, to: 16000});

        me.setData({from: first.year, to: last.year, year: new Date().getFullYear()});
        super.onConstructed()
    }

    /**
     * @param {String} key
     * @param {*}      value
     * @param {*}      oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'year') {
            me.lookUp();
            value !== me.walked && me.setData('playing', false)
        } else if (key === 'playing') {
            me.lastFrame = null;
            value ? me.clock.request() : me.clock.cancel()
        }
    }

    /**
     * @summary Lets the pole walk on, up to the last year. A hidden page gets no frames, so a long wait counts as a short one, and
     * the pole goes on from where it was.
     * @param {Number} time
     * @protected
     */
    onFrame(time) {
        let me     = this,
            last   = me.getData('to'),
            passed = Math.min(100, time - (me.lastFrame ?? time));

        me.lastFrame = time;
        me.walked    = Math.min(last, me.getData('year') + passed / 1000 * me.pace);
        me.setData('year', me.walked);

        if (me.walked < last) {
            me.clock.request()
        } else {
            me.setData('playing', false)
        }
    }

    /**
     * @summary Hands the catalogue to the sky and marks the ages of the north stars. Who is north comes first: with its marks the
     * slider says it, too.
     */
    onStarsLoad() {
        let me = this;

        me.sky.stars = me.getStore('stars').items;
        me.lookUp();

        me.setData('ages', me.sky.passages({from: me.getData('from') - 500, to: me.getData('to') + 500})
            .map(passage => me.createAge(passage)))
    }
}

export default Neo.setupClass(ViewportStateProvider);
