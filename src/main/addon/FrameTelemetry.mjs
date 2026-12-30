import Base from './Base.mjs';

/**
 * @summary Samples main-thread `requestAnimationFrame` intervals and `PerformanceObserver('longtask')` entries.
 *
 * Exposes pull-based remote methods (`start`, `stop`, `reset`, `getSnapshot`) so App Worker views and
 * telemetry panels can display honest main-thread responsiveness metrics (`p50`, `p95`, `max` RAF frame
 * intervals plus Long Task counts and durations) without streaming per-frame worker IPC messages or
 * fabricating zero-jank readings when `longtask` observation is unavailable or zero frames were sampled.
 *
 * No engine default loads it: an app opts in through `mainThreadAddons: ['FrameTelemetry']` in its `neo-config.json`.
 *
 * @class Neo.main.addon.FrameTelemetry
 * @extends Neo.main.addon.Base
 */
class FrameTelemetry extends Base {
    /**
     * Default rolling window size for retained RAF frame intervals.
     * @member {Number} defaultSampleLimit=600
     * @static
     */
    static defaultSampleLimit = 600
    /**
     * Standard Long Task threshold in milliseconds used when accumulating total blocking time.
     * @member {Number} longTaskThresholdMs=50
     * @static
     */
    static longTaskThresholdMs = 50
    /**
     * Maximum rolling sample buffer length accepted by {@link #sampleLimit_}.
     * @member {Number} maxSampleLimit=36000
     * @static
     */
    static maxSampleLimit = 36000
    /**
     * Minimum rolling sample buffer length accepted by {@link #sampleLimit_}.
     * @member {Number} minSampleLimit=10
     * @static
     */
    static minSampleLimit = 10

    static config = {
        /**
         * @member {String} className='Neo.main.addon.FrameTelemetry'
         * @protected
         */
        className: 'Neo.main.addon.FrameTelemetry',
        /**
         * Reactive toggle controlling active main-thread RAF loop and Long Task observation.
         * @member {Boolean} isSampling_=false
         * @reactive
         */
        isSampling_: false,
        /**
         * FrameTelemetry loads no external library files and resolves readiness immediately on construct.
         * @member {Boolean|Number} preloadFilesDelay=false
         * @protected
         */
        preloadFilesDelay: false,
        /**
         * Remote method access for other workers.
         * @member {Object} remote
         * @protected
         * @reactive
         */
        remote: {
            app: [
                'getSnapshot',
                'reset',
                'start',
                'stop'
            ]
        },
        /**
         * Maximum number of RAF frame intervals retained in the rolling sample window.
         * @member {Number} sampleLimit_=600
         * @reactive
         */
        sampleLimit_: 600
    }

    /**
     * Bound animation frame callback reused across ticks.
     * @member {Function|null} #boundOnFrame=null
     * @private
     */
    #boundOnFrame = null
    /**
     * Bound document `visibilitychange` listener clearing the RAF baseline across background pauses.
     * @member {Function|null} #boundOnVisibilityChange=null
     * @private
     */
    #boundOnVisibilityChange = null
    /**
     * Rolling window of positive RAF frame intervals in milliseconds.
     * @member {Number[]} #frameIntervals=[]
     * @private
     */
    #frameIntervals = []
    /**
     * Last observed `requestAnimationFrame` timestamp in milliseconds.
     * @member {Number|null} #lastTimestamp=null
     * @private
     */
    #lastTimestamp = null
    /**
     * Number of observed Long Task entries since the last reset.
     * @member {Number} #longTaskCount=0
     * @private
     */
    #longTaskCount = 0
    /**
     * Active `PerformanceObserver` subscribed to `'longtask'` entries, when supported.
     * @member {PerformanceObserver|null} #longTaskObserver=null
     * @private
     */
    #longTaskObserver = null
    /**
     * Cached runtime support probe for `PerformanceObserver` `'longtask'` observation.
     * @member {Boolean|null} #longTaskSupported=null
     * @private
     */
    #longTaskSupported = null
    /**
     * Longest observed Long Task duration in milliseconds, or `null` when none observed.
     * @member {Number|null} #maxLongTaskMs=null
     * @private
     */
    #maxLongTaskMs = null
    /**
     * Active `requestAnimationFrame` handle, or `null` when stopped.
     * @member {Number|null} #rafId=null
     * @private
     */
    #rafId = null
    /**
     * Accumulated blocking duration above {@link #longTaskThresholdMs} across observed Long Tasks.
     * @member {Number} #totalBlockingMs=0
     * @private
     */
    #totalBlockingMs = 0
    /**
     * Total positive RAF intervals observed since the last reset.
     * @member {Number} #totalFrames=0
     * @private
     */
    #totalFrames = 0

    /**
     * @summary Starts or stops the RAF loop and Long Task observer when {@link #isSampling_} toggles.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsSampling(value, oldValue) {
        let me = this;

        if (value) {
            me.startLongTaskObserver();
            me.startRafLoop()
        } else {
            me.stopRafLoop();
            me.stopLongTaskObserver()
        }
    }

    /**
     * @summary Trims retained RAF intervals when {@link #sampleLimit_} shrinks below the current buffer length.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetSampleLimit(value, oldValue) {
        let intervals = this.#frameIntervals;

        if (intervals.length > value) {
            this.#frameIntervals = intervals.slice(intervals.length - value)
        }
    }

    /**
     * @summary Clamps {@link #sampleLimit_} to a finite integer within `[minSampleLimit, maxSampleLimit]`.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetSampleLimit(value, oldValue) {
        let {defaultSampleLimit, maxSampleLimit, minSampleLimit} = this.constructor;

        if (!Number.isFinite(value)) {
            return Number.isFinite(oldValue) ? oldValue : defaultSampleLimit
        }

        return Math.min(maxSampleLimit, Math.max(minSampleLimit, Math.floor(value)))
    }

    /**
     * @summary Computes the nearest-rank percentile on a non-empty ascending numeric array, rounded to 2 decimals.
     * @param {Number[]} sortedValues Ascending finite frame intervals in milliseconds
     * @param {Number}   percentile   Percentile in `(0, 100]`
     * @returns {Number|null}
     * @protected
     */
    calculatePercentile(sortedValues, percentile) {
        if (!sortedValues.length) {
            return null
        }

        let rank  = Math.ceil((percentile / 100) * sortedValues.length),
            index = Math.min(sortedValues.length - 1, Math.max(0, rank - 1));

        return Math.round(sortedValues[index] * 100) / 100
    }

    /**
     * @summary Stops active RAF and Long Task subscriptions before destroying this addon instance.
     * @param {...*} args
     */
    destroy(...args) {
        this.isSampling = false;
        super.destroy(...args)
    }

    /**
     * @summary Returns a plain-JSON snapshot of current main-thread RAF and Long Task telemetry.
     *
     * Never fabricates zero-jank values: `raf` metrics are `null` until at least one positive frame
     * interval has been measured, and `longTasks` counts/durations are `null` when `'longtask'`
     * observation is unsupported by the host browser.
     * @returns {Object}
     */
    getSnapshot() {
        let me        = this,
            intervals = me.#frameIntervals,
            sorted    = intervals.length ? [...intervals].sort((a, b) => a - b) : [],
            supported = me.#longTaskSupported !== null ? me.#longTaskSupported : me.isLongTaskSupported();

        return {
            isSampling: me.isSampling,
            longTasks : {
                count        : supported ? me.#longTaskCount : null,
                maxDurationMs: supported && me.#maxLongTaskMs !== null
                    ? Math.round(me.#maxLongTaskMs * 100) / 100
                    : null,
                supported,
                totalBlockingMs: supported ? Math.round(me.#totalBlockingMs * 100) / 100 : null
            },
            raf        : {
                maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : null,
                p50Ms: me.calculatePercentile(sorted, 50),
                p95Ms: me.calculatePercentile(sorted, 95)
            },
            sampleCount: intervals.length,
            totalFrames: me.#totalFrames
        }
    }

    /**
     * @summary Probes whether the host main thread supports `PerformanceObserver` `'longtask'` entries.
     * @returns {Boolean}
     * @protected
     */
    isLongTaskSupported() {
        return typeof PerformanceObserver === 'function'
            && Array.isArray(PerformanceObserver.supportedEntryTypes)
            && PerformanceObserver.supportedEntryTypes.includes('longtask')
    }

    /**
     * @summary Records one main-thread `requestAnimationFrame` timestamp and schedules the next tick while sampling.
     * @param {Number} timestamp High-resolution frame timestamp in milliseconds
     * @protected
     */
    onAnimationFrame(timestamp) {
        let me = this;

        me.#rafId = null;

        if (!me.isSampling || me.isDestroyed) {
            return
        }

        if (typeof document !== 'undefined' && document.hidden === true) {
            me.#lastTimestamp = null
        } else if (Number.isFinite(timestamp)) {
            if (me.#lastTimestamp !== null) {
                let delta = timestamp - me.#lastTimestamp;

                if (delta >= 0) {
                    let intervals = me.#frameIntervals;

                    intervals.push(delta);

                    if (intervals.length > me.sampleLimit) {
                        intervals.shift()
                    }

                    me.#totalFrames++
                }
            }

            me.#lastTimestamp = timestamp
        }

        if (typeof requestAnimationFrame === 'function') {
            me.#rafId = requestAnimationFrame(me.#boundOnFrame)
        }
    }

    /**
     * @summary Accumulates observed `'longtask'` entries into count, max duration, and total blocking time.
     * @param {PerformanceEntry[]} entries Observed long-task entries
     * @protected
     */
    onLongTaskEntries(entries) {
        let me        = this,
            threshold = me.constructor.longTaskThresholdMs;

        if (!Array.isArray(entries) || me.isDestroyed) {
            return
        }

        for (const entry of entries) {
            let duration = entry?.duration;

            if (!Number.isFinite(duration) || duration < 0) {
                continue
            }

            me.#longTaskCount++;

            if (me.#maxLongTaskMs === null || duration > me.#maxLongTaskMs) {
                me.#maxLongTaskMs = duration
            }

            if (duration > threshold) {
                me.#totalBlockingMs += duration - threshold
            }
        }
    }

    /**
     * @summary Clears the previous RAF timestamp on page visibility changes so backgrounded tab pauses
     * never register as a giant single-frame stall upon returning to the foreground.
     * @protected
     */
    onVisibilityChange() {
        this.#lastTimestamp = null
    }

    /**
     * @summary Clears all retained RAF intervals and Long Task counters while preserving active sampling state.
     * @returns {Object} Fresh telemetry snapshot
     */
    reset() {
        let me = this;

        me.#frameIntervals  = [];
        me.#lastTimestamp   = null;
        me.#longTaskCount   = 0;
        me.#maxLongTaskMs   = null;
        me.#totalBlockingMs = 0;
        me.#totalFrames     = 0;

        return me.getSnapshot()
    }

    /**
     * @summary Starts main-thread RAF and Long Task sampling with optional buffer limit and reset controls.
     * @param {Object}  [data={}]
     * @param {Boolean} [data.reset=false]      True to clear previously accumulated counters before starting
     * @param {Number}  [data.sampleLimit]      Optional rolling RAF window size override
     * @returns {Object} Current telemetry snapshot
     */
    start(data={}) {
        let me = this;

        if (data?.sampleLimit !== undefined) {
            me.sampleLimit = data.sampleLimit
        }

        if (data?.reset === true) {
            me.reset()
        }

        me.isSampling = true;

        return me.getSnapshot()
    }

    /**
     * @summary Subscribes a `PerformanceObserver` for `'longtask'` entries when supported by the runtime.
     * @protected
     */
    startLongTaskObserver() {
        let me = this;

        if (me.#longTaskObserver) {
            return
        }

        let supported = me.isLongTaskSupported();

        me.#longTaskSupported = supported;

        if (!supported) {
            return
        }

        try {
            let observer = new PerformanceObserver(list => {
                me.onLongTaskEntries(list?.getEntries?.() || [])
            });

            observer.observe({buffered: false, type: 'longtask'});
            me.#longTaskObserver = observer
        } catch {
            me.#longTaskObserver  = null;
            me.#longTaskSupported = false
        }
    }

    /**
     * @summary Arms the main-thread `requestAnimationFrame` loop once when available.
     * @protected
     */
    startRafLoop() {
        let me = this;

        if (me.#rafId !== null || typeof requestAnimationFrame !== 'function') {
            return
        }

        me.#lastTimestamp = null;

        if (!me.#boundOnFrame) {
            me.#boundOnFrame = me.onAnimationFrame.bind(me)
        }

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            if (!me.#boundOnVisibilityChange) {
                me.#boundOnVisibilityChange = me.onVisibilityChange.bind(me)
            }

            document.addEventListener('visibilitychange', me.#boundOnVisibilityChange)
        }

        me.#rafId = requestAnimationFrame(me.#boundOnFrame)
    }

    /**
     * @summary Stops main-thread RAF and Long Task sampling and returns the final snapshot.
     * @returns {Object} Final telemetry snapshot
     */
    stop() {
        this.isSampling = false;
        return this.getSnapshot()
    }

    /**
     * @summary Disconnects and clears any active `'longtask'` `PerformanceObserver`.
     * @protected
     */
    stopLongTaskObserver() {
        let me = this;

        if (me.#longTaskObserver) {
            try {
                me.#longTaskObserver.disconnect()
            } catch {}

            me.#longTaskObserver = null
        }
    }

    /**
     * @summary Cancels any pending `requestAnimationFrame` callback and resets the frame baseline timestamp.
     * @protected
     */
    stopRafLoop() {
        let me = this;

        if (me.#rafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(me.#rafId)
        }

        if (me.#boundOnVisibilityChange && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', me.#boundOnVisibilityChange)
        }

        me.#rafId         = null;
        me.#lastTimestamp = null
    }
}

export default Neo.setupClass(FrameTelemetry);
