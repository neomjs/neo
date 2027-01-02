import FrameClock    from '../FrameClock.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Tickets       from './Tickets.mjs';

/**
 * @summary What all windows of the tree share: the history, and how far the tree has grown.
 *
 * The slider and the growing tree both write `time` here, and every window reads it. So the day, the number of lights and the tree
 * itself always tell of the same moment, whichever window moved it.
 * @class Neo.examples.worker.livingTree.TreeState
 * @extends Neo.state.Provider
 * @singleton
 */
class TreeState extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.TreeState'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.TreeState',
        /**
         * `time` goes from 0 to 1, and every light takes the same moment of it. `count` are the lights that are born by then, `open` are
         * those that weren't done yet on that day, and `pulls`
         * the pull requests among them. `chosen` is the place of a row, or null, and `ticket` is what the page says about it.
         * `isBlocked` is true once a browser didn't let another window open.
         * @member {Object} data
         */
        data: {
            asOf     : '',
            chosen   : null,
            count    : 0,
            dateText : '',
            isBlocked: false,
            isGrowing: false,
            isLoaded : false,
            marks    : [],
            open     : 0,
            pulls    : 0,
            ticket   : {id: null, isOpen: false, openedText: '', stateText: '', title: '', url: ''},
            time     : 0
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            countText : ({count}) => TreeState.count(count),
            openText  : ({open}) => TreeState.count(open),
            pullText  : ({pulls}) => TreeState.count(pulls),
            ticketText: ({count, pulls}) => TreeState.count(count - pulls)
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {Object} stores
         */
        stores: {
            tickets: Tickets
        }
    }

    /**
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * The times at which a light was done, in order.
     * @member {Number[]} closings=[]
     * @protected
     */
    closings = []
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * The milliseconds in which the tree grows up.
     * @member {Number} pace=11000
     */
    pace = 11000
    /**
     * How many of the first rows are pull requests, by the number of rows.
     * @member {Number[]} pulls=[0]
     * @protected
     */
    pulls = [0]
    /**
     * The time to which the growing tree has come. Any other one was set by somebody who wants to lead it.
     * @member {Number|null} reached=null
     * @protected
     */
    reached = null

    /**
     * @param {Number} value
     * @returns {String}
     * @static
     */
    static count(value) {
        return value.toLocaleString('en-US')
    }

    /**
     * What a mark of the file means, if the row is done.
     * @member {Object} states={I: 'Closed', M: 'Merged', P: 'Closed without a merge'}
     * @static
     */
    static states = {I: 'Closed', M: 'Merged', P: 'Closed without a merge'}

    /**
     * @summary Marks every second year on the slider. Since the fork a year has so many lights that it's every second month.
     * @returns {{label: String, value: Number}[]}
     * @protected
     */
    createMarks() {
        let {tickets}           = this.stores,
            {asOf, first, fork} = tickets.columns,
            forkYear            = Number(fork.slice(0, 4)),
            marks               = [],
            mark                = (date, label) => ({label, value: tickets.timeOf((date - Date.parse(first)) / 864e5 - 1)}),
            date, month, year;

        for (year = forkYear; year > Number(first.slice(0, 4)); year -= 2) {
            marks.unshift(mark(Date.UTC(year, 0, 1), String(year)))
        }

        for (month = new Date(fork).getUTCMonth() + 2; (date = Date.UTC(forkYear, month, 1)) < Date.parse(asOf); month += 2) {
            marks.push(mark(date, new Date(date).toLocaleDateString('en-US', {month: 'short', timeZone: 'UTC'})))
        }

        return marks
    }

    /**
     * @param {Number} time
     * @returns {String} As in "25 December 2026"
     */
    dateText(time) {
        let {tickets} = this.stores;

        return tickets.isLoaded ? this.dayText(tickets.dayAt(time)) : ''
    }

    /**
     * @param {Number} day Counted from the first one
     * @returns {String} As in "25 December 2026"
     */
    dayText(day) {
        let date = new Date(Date.parse(this.stores.tickets.columns.first) + day * 864e5);

        return date.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', year: 'numeric'})
    }

    /**
     * @summary Puts a row into words.
     * @param {Number|null} index
     * @returns {Object} Without a row the `id` is null
     * @protected
     */
    describe(index) {
        let me        = this,
            {tickets} = me.stores,
            row       = index === null ? null : tickets.getAt(index),
            days, isOpen, isPull, name;

        if (!row) {
            return {id: null}
        }

        days   = row.closed - row.opened;
        isOpen = row.closed === null;
        isPull = !['I', 'i'].includes(row.state);
        name   = tickets.columns.team[row.author];

        return {
            id        : row.id,
            isOpen,
            openedText: `Opened by ${name ? `${name}, an AI maintainer,` : row.author} on ${me.dayText(row.opened)}`,
            stateText : isOpen ? 'Still open' : `${TreeState.states[row.state]} ${days ? `after ${TreeState.count(days)} day${days > 1 ? 's' : ''}` : 'on the same day'}`,
            title     : `${isPull ? 'Pull request' : 'Ticket'} #${row.id}${row.subs ? `, split into ${row.subs}` : ''}`,
            url       : `https://github.com/neomjs/neo/${isPull ? 'pull' : 'issues'}/${row.id}`
        }
    }

    /**
     * @summary Lets the tree grow, from the seed if it's grown up. Whoever wants no motion gets the whole tree.
     */
    grow() {
        let me = this;

        me.setData('chosen', null);

        if (Neo.config.prefersReducedMotion) {
            me.setData('time', 1)
        } else {
            me.getData('time') >= 1 && me.setData('time', 0);
            me.reached = me.getData('time');
            me.setData('isGrowing', true)
        }
    }

    /**
     * @protected
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.stores.tickets.on('load', me.onTicketsLoad, me)
    }

    /**
     * @param {String} key
     * @param {*}      value
     * @param {*}      oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'time') {
            me.tell();
            value !== me.reached && me.setData('isGrowing', false);
            // Before its day there is no light
            me.getData('chosen') >= me.getData('count') && me.setData('chosen', null)
        } else if (key === 'chosen') {
            me.setData('ticket', me.describe(value))
        } else if (key === 'isGrowing') {
            me.lastFrame = null;
            value ? me.clock.request() : me.clock.cancel()
        }
    }

    /**
     * @summary Lets the tree grow on. A hidden page gets no frames, so a long wait counts as a short one.
     * @param {Number} now
     * @protected
     */
    onFrame(now) {
        let me     = this,
            passed = Math.min(100, now - (me.lastFrame ?? now));

        me.lastFrame = now;
        me.reached   = Math.min(1, me.getData('time') + passed / me.pace);
        me.setData('time', me.reached);

        if (me.reached < 1) {
            me.clock.request()
        } else {
            me.setData('isGrowing', false)
        }
    }

    /**
     * @summary Reads the history once it's there.
     */
    onTicketsLoad() {
        let me        = this,
            {tickets} = me.stores;

        me.closings = tickets.items.filter(({closed}) => closed !== null).map(({closed}) => tickets.timeOf(closed)).sort((a, b) => a - b);

        me.pulls    = tickets.items.reduce((list, {state}, i) => {list.push(list[i] + !['I', 'i'].includes(state)); return list}, [0]);

        me.setData({asOf: me.dateText(1), isLoaded: true, marks: me.createMarks()});
        me.tell()
    }

    /**
     * @summary Goes from the chosen light to the one that was born before or after it. Without one it starts at the last light.
     * @param {Number} by
     */
    step(by) {
        let me     = this,
            chosen = me.getData('chosen'),
            count  = me.getData('count');

        count && me.setData('chosen', chosen === null ? count - 1 : Math.min(count - 1, Math.max(0, chosen + by)))
    }

    /**
     * @summary Counts the lights, and those that weren't done yet.
     * @protected
     */
    tell() {
        let me        = this,
            {tickets} = me.stores,
            time      = me.getData('time'),
            count     = Math.round(time * tickets.count),
            done      = me.closings.findIndex(closing => closing > time);

        me.setData({count, dateText: me.dateText(time), open: count - (done < 0 ? me.closings.length : done), pulls: me.pulls[count]})
    }
}

export default Neo.setupClass(TreeState);
