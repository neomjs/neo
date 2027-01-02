import Bodies        from './Bodies.mjs';
import FrameClock    from '../FrameClock.mjs';
import Orbit         from './Orbit.mjs';
import SolarGeometry from './SolarGeometry.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary The state of the solar system page: the shown day, whether it runs, the distance scale and the selection.
 *
 * The slider, the keyboard, the running clock and the canvas all write `day` here. `dayText`, `scaleNote` and
 * `selectedText` are formulas of that state; the bodies live in a `Neo.data.Store` of their JPL elements. A
 * background tab pauses the clock and resumes from the day that is shown.
 *
 * @class Neo.examples.worker.solarSystem.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.ViewportStateProvider',
        /**
         * `bodies` is the Store's rows, `day` the shown Julian Day within JPL's 1800-2050 window, `sun` the shared
         * desk point and `hasSun` true once the first window fixed the Sun.
         * @member {Object} data
         */
        data: {
            bodies    : [],
            day       : Orbit.julianDay(new Date()),
            from      : Orbit.range.from,
            hasSun    : false,
            playing   : false,
            scaleMode : 'visible',
            selectedId: null,
            sun       : {x: 0, y: 0},
            to        : Orbit.range.to
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            dayText  : ({day}) => Orbit.formatJulianDay(day),
            introText: () => 'One solar system on one desk. Drag a window outwards to find Neptune, or open another window beside this one.',
            scaleNote: ({scaleMode}) => scaleMode === 'true'
                ? 'Distances from the Sun are true; the Sun, planets and moons are not to scale.'
                : 'Distances are squeezed onto one screen; the Sun, planets and moons are not to scale.',
            selectedText: ({bodies, day, selectedId}) => ViewportStateProvider.describeSelection({bodies, day, selectedId})
        },
        /**
         * @member {Object} stores
         */
        stores: {
            bodies: {
                module: Bodies
            }
        }
    }

    /**
     * The multi-window coordinator this provider reports shared changes to, once attached.
     * @member {Neo.examples.worker.solarSystem.DeskCoordinator|null} desk=null
     * @protected
     */
    desk = null
    /**
     * Visibility of each window showing this provider's state, keyed by `windowId`.
     * @member {Map<String, Boolean>} visibility
     * @protected
     */
    visibility = new Map()
    /**
     * Pixels per square-root AU in the visible distance mode.
     * @member {Number} visibleScale=32
     */
    visibleScale = 32

    /**
     * @summary The clock driving the running day.
     * @member {Neo.examples.worker.FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * Days that pass in a second while the day runs: one year per second.
     * @member {Number} daysPerSecond=365.25
     */
    daysPerSecond = 365.25
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * The day to which the run has brought the system. Any other value was set by somebody who wants to lead it.
     * @member {Number|null} walked=null
     * @protected
     */
    walked = null

    /**
     * @summary Formats the selected planet's distance from Earth and the Sun, and how long its light takes to us.
     * @param {Object} options
     * @param {Object[]} options.bodies Body rows
     * @param {Number} options.day Julian Day
     * @param {String|null} options.selectedId Selected planet id
     * @returns {String}
     * @static
     */
    static describeSelection({bodies, day, selectedId}) {
        if (!selectedId || selectedId === 'sun') {
            return ''
        }

        let body  = bodies.find(item => item.id === selectedId),
            earth = bodies.find(item => item.id === 'earth');

        if (!body || !earth) {
            return ''
        }

        let position  = Orbit.position(body, day),
            origin    = Orbit.position(earth, day),
            fromSun   = Orbit.distance(position),
            fromEarth = Orbit.distance(Orbit.vectorBetween(position, origin)),
            light     = Orbit.lightSeconds(fromEarth);

        return `${body.name} is ${fromSun.toFixed(2)} AU from the Sun and ${fromEarth.toFixed(2)} AU from Earth. Its light reaches us in ${Orbit.formatDuration(light)}.`
    }

    /**
     * @summary Clamps a Julian Day into JPL's Table 1 validity window.
     * @param {Number} day Julian Day
     * @returns {Number} Clamped Julian Day
     */
    clamp(day) {
        return Math.min(this.getData('to'), Math.max(this.getData('from'), day))
    }

    /**
     * @summary Whether every window showing this provider is hidden. No window registered yet counts as visible.
     * @returns {Boolean}
     * @protected
     */
    isAllHidden() {
        let values = [...this.visibility.values()];

        return values.length > 0 && values.every(Boolean)
    }

    /**
     * @summary The date alone for the slider's readout.
     * @param {Number} day Julian Day
     * @returns {String}
     */
    describeDay(day) {
        return Orbit.formatJulianDay(day)
    }

    /**
     * @summary Stops the clock and detaches the Store load listener before tearing down.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.clock.destroy();
        me.getStore('bodies')?.un('load', me.syncBodies, me);
        super.destroy(...args)
    }

    /**
     * @summary Copies the Store rows into data.bodies once the Store is ready, and listens for a later load.
     * @protected
     */
    onConstructed() {
        let me    = this,
            store = me.getStore('bodies');

        if (store?.isLoaded) {
            me.syncBodies()
        } else {
            store?.on('load', me.syncBodies, me)
        }

        super.onConstructed()
    }

    /**
     * @summary Ends the run when somebody else sets the day; starts or stops the clock with `playing`.
     * @param {String} key Changed data key
     * @param {*} value New value
     * @param {*} oldValue Previous value
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'day') {
            value !== me.walked && me.setData('playing', false);
            me.desk?.onProviderChange(key)
        } else if (key === 'playing') {
            me.lastFrame = null;

            if (value && !me.isAllHidden()) {
                me.clock.request()
            } else {
                me.clock.cancel()
            }
        } else if (key === 'bodies' || key === 'scaleMode' || key === 'selectedId' || key === 'sun') {
            me.desk?.onProviderChange(key)
        }
    }

    /**
     * @summary Advances the day by one frame of wall time, capped so a hidden tab continues from the shown day.
     * @param {Number} time Frame timestamp in milliseconds
     */
    onFrame(time) {
        let me     = this,
            last   = me.getData('to'),
            passed = Math.min(100, time - (me.lastFrame ?? time));

        if (me.isAllHidden()) {
            me.clock.cancel();
            return
        }

        me.lastFrame = time;
        me.walked    = Math.min(last, me.getData('day') + passed / 1000 * me.daysPerSecond);
        me.setData('day', me.walked);

        if (me.walked < last && me.getData('playing')) {
            me.clock.request()
        } else if (me.walked >= last) {
            me.setData('playing', false)
        }
    }

    /**
     * @summary Selects the planet under a desk point, or clears the selection on empty space or the Sun.
     * @param {Object} point
     * @param {Number} point.x Desk x in CSS pixels
     * @param {Number} point.y Desk y in CSS pixels
     * @returns {String|null} The selected planet id
     */
    pick({x, y}) {
        let me        = this,
            positions = SolarGeometry.positions(me.getData('bodies') || [], me.getData('day'), {
                scaleMode   : me.getData('scaleMode'),
                sun         : me.getData('sun'),
                visibleScale: this.visibleScale
            }),
            id        = SolarGeometry.pick({positions, x, y});

        id = id && id !== 'sun' ? id : null;
        me.setData('selectedId', id);
        return id
    }

    /**
     * @summary Forgets a window that closed, so its hidden state cannot keep the run paused.
     * @param {String} windowId
     */
    forgetWindow(windowId) {
        this.visibility?.delete(windowId);

        if (!this.isDestroyed && this.getData('playing') && !this.isAllHidden()) {
            this.lastFrame = null;
            this.clock.request()
        }
    }

    /**
     * @summary Records a window's visibility; the clock pauses when every window is hidden and resumes from the shown day.
     * @param {Object} data
     * @param {Boolean} data.hidden
     * @param {String} data.windowId
     */
    setVisibility({hidden, windowId='default'}) {
        let me = this;

        me.visibility.set(windowId, Boolean(hidden));

        if (me.isAllHidden()) {
            me.clock.cancel();
            me.lastFrame = null
        } else if (me.getData('playing')) {
            me.lastFrame = null;
            me.clock.request()
        }
    }

    /**
     * @summary Moves the shown day by a number of days, held within JPL's valid interval.
     * @param {Number} days Days to add or subtract
     */
    stepDays(days) {
        this.setData('day', this.clamp(this.getData('day') + days))
    }

    /**
     * @summary Moves the shown day by calendar months, held within JPL's valid interval.
     * @param {Number} months Months to add or subtract
     */
    stepMonths(months) {
        this.setData('day', this.clamp(Orbit.addMonths(this.getData('day'), months)))
    }

    /**
     * @summary Moves the shown day by calendar years, held within JPL's valid interval.
     * @param {Number} years Years to add or subtract
     */
    stepYears(years) {
        this.setData('day', this.clamp(Orbit.addYears(this.getData('day'), years)))
    }

    /**
     * @summary Hands the Store rows to the formulas and the canvas.
     */
    syncBodies() {
        let me    = this,
            store = me.getStore('bodies');

        if (store?.items?.length) {
            me.setData('bodies', store.items.map(item => item.toJSON ? item.toJSON() : {...item}))
        }
    }

    /**
     * @summary Brings the day back to today, held within JPL's valid interval.
     */
    today() {
        this.setData('day', this.clamp(Orbit.julianDay(new Date())))
    }

    /**
     * @summary Starts or pauses the run; from the last day it starts again at the first.
     */
    togglePlaying() {
        let me      = this,
            playing = !me.getData('playing');

        if (playing) {
            me.walked = null;
            me.getData('day') >= me.getData('to') && me.setData('day', me.getData('from'));
            me.setData('playing', true)
        } else {
            me.setData('playing', false)
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
