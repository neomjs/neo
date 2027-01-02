import Bugs          from './Bugs.mjs';
import FrameClock    from '../FrameClock.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary The state of the page: one day of the year, one bug, and what follows from them.
 *
 * The slider and the running year both write `date` here, and the canvas, the numbers and the text read it.
 * @class Neo.examples.worker.mendedYear.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.ViewportStateProvider',
        /**
         * `date` and `end` are counted in days from the beginning of the year, and `end` is the day on which the bugs were counted.
         * `cuts` are what they do to the bowl, see `Bugs.createCuts()`. `chosen` and `pointed` are ids, and `bug` is what the page says
         * about the one of them that counts. `found` are the ids a word has found, or null. `hasBowl` is false where a browser can't draw it.
         * @member {Object} data
         */
        data: {
            bug     : {foundText: '', id: null, isMended: false, mendedText: '', title: '', url: ''},
            chosen  : null,
            cuts    : [],
            date    : 0,
            dateText: '',
            days    : 365,
            end     : 365,
            found   : null,
            hasBowl : true,
            mended  : 0,
            open    : 0,
            playing : false,
            pointed : null,
            total   : 0,
            year    : 2026
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            foundText : ({found}) => !found ? '' : !found.length ? 'No bug' : found.length === 1 ? '1 bug. Enter shows it' :
                `${ViewportStateProvider.count(found.length)} bugs. Enter shows the next`,
            halfText  : ({cuts}) => ViewportStateProvider.halfOf(cuts),
            leftText  : ({cuts}) => ViewportStateProvider.count(cuts.filter(({mended}) => mended === null).length),
            mendedText: ({mended}) => ViewportStateProvider.count(mended),
            months    : ({year}) => ViewportStateProvider.monthsOf(year),
            openText  : ({open}) => ViewportStateProvider.count(open),
            totalText : ({total}) => ViewportStateProvider.count(total)
        },
        /**
         * @member {Object} stores
         */
        stores: {
            bugs: {
                module   : Bugs,
                listeners: {load: 'onBugsLoad'}
            }
        }
    }

    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * The days of all findings and of all fixes, each in order.
     * @member {{found: Number[], mended: Number[]}} lists
     * @protected
     */
    lists = {found: [], mended: []}
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * Days that go by in a second while the year runs.
     * @member {Number} pace=26
     */
    pace = 26
    /**
     * The day to which the running year has come. Any other one was set by somebody who wants to lead it.
     * @member {Number|null} ran=null
     * @protected
     */
    ran = null

    /**
     * @param {Number} value
     * @returns {String}
     * @static
     */
    static count(value) {
        return value.toLocaleString('en-US')
    }

    /**
     * @summary The time in which half of all bugs were mended. What is still open counts as an endless wait.
     * @param {Object[]} cuts As `Bugs.createCuts()` works them out
     * @returns {String} In hours, rounded up, so one can say "within" before it
     * @static
     */
    static halfOf(cuts) {
        let waits   = cuts.map(({found, mended}) => (mended ?? Infinity) - found).sort((a, b) => a - b),
            minutes = Math.round((waits[(waits.length - 1) >> 1] ?? 0) * 1440);

        return `${Math.ceil(minutes / 6) / 10} hours`
    }

    /**
     * @param {Number} year
     * @returns {{label: String, value: Number}[]} The day on which each month begins, counted from the beginning of the year
     * @static
     */
    static monthsOf(year) {
        return Array.from({length: 12}, (item, month) => {
            let first = Date.UTC(year, month, 1);

            return {
                label: new Date(first).toLocaleString('en-US', {month: 'short', timeZone: 'UTC'}),
                value: (first - Date.UTC(year, 0, 1)) / 864e5
            }
        })
    }

    /**
     * @param {String} login
     * @returns {String} The AI agents of this repository sign as `neo-…`. Nobody has to guess what that means
     * @static
     */
    static nameOf(login) {
        return login.startsWith('neo-') ? `AI agent ${login}` : login
    }

    /**
     * @param {Number} days
     * @returns {String} As one would say it
     * @static
     */
    static spanOf(days) {
        let minutes = Math.round(days * 1440),
            say     = (value, unit) => `${value} ${unit}${value === 1 ? '' : 's'}`;

        return minutes < 1 ? 'a moment' : minutes < 60 ? say(minutes, 'minute') : minutes < 2880 ? say(Math.round(minutes / 60), 'hour') : say(Math.round(days), 'day')
    }

    /**
     * @param {Number} day
     * @returns {String} As in "25 December"
     */
    dayText(day) {
        return new Date(Date.UTC(this.getData('year'), 0, 1) + day * 864e5).toLocaleString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC'})
    }

    /**
     * @summary Puts into words what was known of a bug on the shown day. Only who wrote the fix has mended it. Where the file knows of no
     * fix, its `mender` was assigned to the bug.
     * @param {Number|null} id
     * @returns {Object} Without a bug the `id` is null
     * @protected
     */
    describe(id) {
        let me               = this,
            {nameOf, spanOf} = me.constructor,
            date             = me.getData('date'),
            row              = id === null ? null : me.getStore('bugs').get(id),
            cut              = me.getData('cuts').find(cut => cut.id === id);

        if (!row || !cut) {
            return {id: null}
        }

        let isMended = cut.mended !== null && cut.mended <= date,
            hand     = !row.mender ? '' : row.fix ? ` by ${nameOf(row.mender)}` : `. It was assigned to ${nameOf(row.mender)}`;

        return {
            foundText : `Found on ${me.dayText(cut.found)} by ${nameOf(row.finder)}`,
            id,
            isMended,
            mendedText: isMended ? `Mended after ${spanOf(cut.mended - cut.found)}${hand}` : `Still open after ${spanOf(date - cut.found)}`,
            title     : row.title,
            url       : `https://github.com/neomjs/neo/issues/${id}`
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        this.clock.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Breaks the bowl with the bugs.
     */
    onBugsLoad() {
        let me                      = this,
            store                   = me.getStore('bugs'),
            {cuts, days, end, year} = Bugs.createCuts(store.items, store.asOf);

        me.lists = {
            found : cuts.map(cut => cut.found).sort((a, b) => a - b),
            mended: cuts.map(cut => cut.mended).filter(day => day !== null).sort((a, b) => a - b)
        };

        // The bowl breaks when it gets the cuts, so everything else is there before
        me.setData({days, end, total: cuts.length, year});
        me.setData('cuts', cuts);
        me.tell()
    }

    /**
     * @param {String} key
     * @param {*}      value
     * @param {*}      oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'date') {
            me.tell();
            me.tellBug();
            value !== me.ran && me.setData('playing', false)
        } else if (key === 'chosen' || key === 'pointed') {
            me.tellBug()
        } else if (key === 'playing') {
            me.lastFrame = null;
            value ? me.clock.request() : me.clock.cancel()
        }
    }

    /**
     * @summary Lets the year run on, up to the day of the count. A hidden page gets no frames, so a long wait counts as a short one.
     * @param {Number} time
     * @protected
     */
    onFrame(time) {
        let me     = this,
            end    = me.getData('end'),
            passed = Math.min(100, time - (me.lastFrame ?? time));

        me.lastFrame = time;
        me.ran       = Math.min(end, me.getData('date') + passed / 1000 * me.pace);
        me.setData('date', me.ran);

        if (me.ran < end) {
            me.clock.request()
        } else {
            me.setData('playing', false)
        }
    }

    /**
     * @summary Counts what is mended and what is open on the day.
     * @protected
     */
    tell() {
        let me   = this,
            date = me.getData('date'),
            upTo = list => {
                let low = 0, high = list.length;

                while (low < high) {
                    let half = (low + high) >> 1;
                    list[half] <= date ? low = half + 1 : high = half
                }

                return low
            },
            mended = upTo(me.lists.mended);

        me.setData({dateText: me.dayText(date), mended, open: upTo(me.lists.found) - mended})
    }

    /**
     * @summary Tells of the bug under the pointer, or else of the chosen one. Before the day on which it was found it has no crack yet,
     * so the page lets it go.
     * @protected
     */
    tellBug() {
        let me    = this,
            date  = me.getData('date'),
            early = ['chosen', 'pointed'].find(name => me.getData('cuts').find(({id}) => id === me.getData(name))?.found > date);

        early ? me.setData(early, null) : me.setData('bug', me.describe(me.getData('pointed') ?? me.getData('chosen')))
    }
}

export default Neo.setupClass(ViewportStateProvider);
