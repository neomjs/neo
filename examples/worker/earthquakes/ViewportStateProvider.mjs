import Catalog           from './Catalog.mjs';
import Earthquakes       from './Earthquakes.mjs';
import FrameClock        from '../FrameClock.mjs';
import GeoJsonNormalizer from './GeoJsonNormalizer.mjs';
import Globe             from './Globe.mjs';
import StateProvider     from '../../../src/state/Provider.mjs';

const
    dayMs     = 864e5,
    minMag    = 2.5,
    dayFormat = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', year: 'numeric'});

/**
 * @summary The state of the page: the earthquakes of the month, the shown moment, the strength filter and the one
 * chosen quake. The globe, the grid, the slider and the buttons all read and write these, and what the page says is
 * worked out from them.
 *
 * The moment is in the feed's own milliseconds. A quake is shown once the moment has reached its time, so the month
 * grows from the oldest quake to the newest; the slider rests at the newest. The filter is the store's own `filters`
 * entry, so both views read the same filtered rows.
 * @class Neo.examples.worker.earthquakes.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.ViewportStateProvider',
        /**
         * `scene` is what the globe draws as `Globe.buildScene` works it out. `coast` is the Natural Earth coastline
         * file. `asOf` is the feed's generation time, `end` the newest quake's time and `from` the oldest quake's
         * time less an hour, so the slider opens at the first quake. `isSample` is true while the page shows the
         * saved sample instead of the live feed; `sampleDay` is that sample's day. `live` is true when the feed was
         * reached. `chosen` is the chosen quake's id, `newIds` the quakes that arrived since the last scene, and
         * `announcement` the polite line for those who hear it.
         * @member {Object} data
         */
        data: {
            announcement  : '',
            asOf          : null,
            chosen        : null,
            chosenText    : '',
            coast         : null,
            count         : 0,
            countText     : 'Loading earthquakes…',
            total         : 0,
            end           : 0,
            from          : 0,
            isSample      : false,
            live          : false,
            minMagnitude  : minMag,
            moment        : 0,
            momentFraction: 0,
            momentText    : '',
            newIds        : [],
            playing       : false,
            sampleDay     : null,
            scene         : null,
            sourceText    : 'Earthquakes: U.S. Geological Survey (public domain) · Coastlines: Natural Earth 1:110m (public domain)'
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            momentFraction: ({end, from, moment}) => end > from ? Math.min(1, Math.max(0, (moment - from) / (end - from))) : 0,
            momentText    : ({from: start, moment}) => ViewportStateProvider.formatMoment(moment, start)
        },
        /**
         * @member {Object} stores
         */
        stores: {
            quakes: {
                module   : Earthquakes,
                listeners: {filter: 'onQuakesFilter', load: 'onQuakesLoad'}
            }
        }
    }

    /**
     * @member {Catalog} catalog
     */
    catalog = Neo.create(Catalog)
    /**
     * @member {FrameClock} clock
     */
    clock = Neo.create(FrameClock, {onFrame: this.onFrame.bind(this)})
    /**
     * The ids the last feed poll knew, or null before the first read, so a poll that finds new quakes can say so.
     * @member {Set.<String>|null} knownIds=null
     * @protected
     */
    knownIds = null
    /**
     * @member {Number|null} lastFrame=null
     * @protected
     */
    lastFrame = null
    /**
     * The moment the running month has reached. Any other one was set by somebody who wants to lead it.
     * @member {Number|null} wound=null
     * @protected
     */
    wound = null
    /**
     * The seconds the page spends winding from the first quake to the last.
     * @member {Number} runSeconds=20
     */
    runSeconds = 20

    /**
     * @param {Number} at    Milliseconds since 1970
     * @param {Number} start The oldest quake's time less an hour
     * @returns {String} A moment as people read it, with its day count from the start of the month
     * @static
     */
    static formatMoment(at, start) {
        let text = new Date(at).toLocaleString('en-GB', {day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short', timeZone: 'UTC'}),
            day  = Math.max(0, Math.round((at - start) / dayMs));

        return day ? `${text} · day ${day}` : `${text} · start of the month`
    }

    /**
     * @summary Puts the chosen quake into words: its title, depth and moment, or nothing when none is chosen.
     * @param {String|null} id
     * @returns {String}
     * @protected
     */
    describe(id) {
        let me    = this,
            store = me.getStore('quakes'),
            row   = id === null ? null : store.get(id);

        return row ? `${row.title} · ${row.depth.toFixed(1)} km deep · ${ViewportStateProvider.formatMoment(row.time, me.getData('from'))}` : ''
    }
    /**
     * @summary Releases the clock and the catalogue.
     * @param {...*} args
     */
    destroy(...args) {
        this.clock.destroy();
        this.catalog.destroy();
        super.destroy(...args)
    }
    /**
     * @summary Loads the coastlines and the live feed; without a network, the saved sample, and names the day it is
     * from.
     * @returns {Promise<void>}
     */
    async load() {
        let me    = this,
            store = me.getStore('quakes');

        try {
            let [coast, sample] = await Promise.all([me.catalog.readCoastlines(), me.catalog.readSample()]);

            if (me.isDestroyed) return;

            me.setData('coast', coast);

            let rows = null;

            try {
                rows = await store.load()
            } catch (error) {
                if (error === Neo.isDestroyed) return
            }

            if (me.isDestroyed) return;

            if (rows?.length) {
                me.knownIds = new Set(rows.map(row => String(row.id)));
                me.setData({isSample: false, live: true});
                me.setData('sourceText', `${store.meta?.title ?? 'USGS earthquake feed'} (public domain), generated ${dayFormat.format(store.asOf ?? Date.now())} · Coastlines: Natural Earth 1:110m (public domain) · Depth exaggerated ${Globe.depthExaggeration}×`)
            } else if (sample) {
                me.onSample(sample)
            } else {
                me.setData('countText', 'The live feed could not be read and no saved sample was found.')
            }
        } catch (error) {
            if (error !== Neo.isDestroyed && !me.isDestroyed) {
                console.error('earthquakes: the data could not be read', error)
            }
        }
    }
    /**
     * @param {String} key
     * @param {*}      value
     * @param {*}      oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        let me = this;

        if (key === 'moment') {
            value !== me.wound && me.setData('playing', false)
        } else if (key === 'playing') {
            me.lastFrame = null;
            value ? me.clock.request() : me.clock.cancel()
        } else if (key === 'chosen') {
            me.setData('chosenText', me.describe(value))
        }
    }
    /**
     * @summary One frame of the running month: a twentieth of the month a second, up to the newest quake.
     * A hidden page gets no frames, so a long wait counts as a short one.
     * @param {Number} time
     * @protected
     */
    onFrame(time) {
        let me     = this,
            end    = me.getData('end'),
            passed = Math.min(100, time - (me.lastFrame ?? time)),
            pace   = end - me.getData('from');

        me.lastFrame = time;
        me.wound     = Math.min(end, me.getData('moment') + passed / 1000 / me.runSeconds * pace);
        me.setData('moment', me.wound);

        if (me.wound < end) {
            me.clock.request()
        } else {
            me.setData('playing', false)
        }
    }
    /**
     * @summary Keeps the count line and the globe's scene in step with the rows the strength filter keeps.
     * @protected
     */
    onQuakesFilter() {
        let me     = this,
            store  = me.getStore('quakes'),
            all    = store.allItems?.items ?? store.items,
            chosen = me.getData('chosen');

        if (chosen && !store.items.some(row => String(row.id) === String(chosen))) {
            me.setData('chosen', null)
        }

        all.length && me.getData('coast') ? me.syncScene(all) : me.updateCountText()
    }
    /**
     * @summary Builds the globe's scene and the slider bounds from the rows the store holds, and tells the page.
     * @protected
     */
    onQuakesLoad() {
        let me    = this,
            store = me.getStore('quakes'),
            all   = store.allItems?.items ?? store.items,
            coast = me.getData('coast');

        if (!all.length || !coast) {
            return
        }

        me.syncScene(all)
    }
    /**
     * @summary Shows the saved sample without a network, and names the day it is from.
     * @param {Object} sample The saved GeoJSON FeatureCollection
     */
    onSample(sample) {
        let me         = this,
            store      = me.getStore('quakes'),
            normalizer = Neo.create(GeoJsonNormalizer),
            generated  = sample.metadata?.generated ?? null;

        store.pipeline = null;
        store.autoLoad = false;
        store.clear();

        store.meta = sample.metadata;
        store.asOf = generated;
        store.add(normalizer.normalize(sample).data);
        normalizer.destroy();

        me.knownIds = new Set(store.items.map(row => String(row.id)));
        me.setData({isSample: true, live: false, sampleDay: generated});
        me.setData('sourceText', `Saved sample of the USGS feed (public domain) from ${generated ? dayFormat.format(generated) : 'an earlier day'} · Coastlines: Natural Earth 1:110m (public domain) · Depth exaggerated ${Globe.depthExaggeration}×`);
        me.onQuakesLoad()
    }
    /**
     * @summary Sets the strength the store keeps, which both the grid and the globe follow.
     * @param {Number|String} value
     */
    setMinMagnitude(value) {
        let me      = this,
            store   = me.getStore('quakes'),
            minimum = Math.max(minMag, Number(value) || minMag);

        me.setData('minMagnitude', minimum);

        if (store) {
            store.setFilter({operator: '>=', ownerRole: 'strength', property: 'mag', value: minimum})
        }
    }
    /**
     * @summary Winds the month to a share of it the moment slider names, from the oldest quake to the newest.
     * @param {Number|String} share From 0 to 1
     */
    setMomentFraction(share) {
        let me    = this,
            from  = me.getData('from'),
            end   = me.getData('end'),
            piece = Math.min(1, Math.max(0, Number(share) || 0));

        piece >= 1 ? me.setData('moment', end) : me.setData('moment', Math.round(from + piece * (end - from)))
    }
    /**
     * @summary Starts or stops the month running.
     * @param {Boolean} playing
     */
    setPlaying(playing) {
        let me = this;

        if (playing && me.getData('moment') >= me.getData('end')) {
            me.wound = me.getData('from');
            me.setData('moment', me.wound)
        }

        me.setData('playing', playing)
    }
    /**
     * @summary Rebuilds the globe's scene from the filtered rows while the timeline keeps the whole month's
     * bounds, so the strength slider narrows both views without moving the moment.
     * @param {Object[]} all Every quake the store holds, before the strength filter
     * @protected
     */
    syncScene(all) {
        let me         = this,
            store      = me.getStore('quakes'),
            rows       = store.items,
            coast      = me.getData('coast'),
            prevEnd    = me.getData('end'),
            prevMoment = me.getData('moment'),
            earliest   = all.reduce((low, row) => Math.min(low, row.time), Infinity),
            latest     = all.reduce((high, row) => Math.max(high, row.time), -Infinity),
            from       = earliest - 36e5,
            moment     = prevEnd > 0 && prevMoment < prevEnd ? Math.min(prevMoment, latest) : latest,
            result     = Globe.buildScene({
                coastlines: coast,
                coastBirth: earliest,
                colors    : {coast: '#5b7a9e', deep: '#ff6b3d', shallow: '#ffe08a'},
                quakes    : rows
            });

        me.setData({
            asOf  : store.asOf ?? store.meta?.generated ?? null,
            count : rows.length,
            end   : latest,
            from,
            moment,
            newIds: [],
            scene : {coastCount: result.coastCount, indexById: [...result.indexById], scene: result.scene},
            total : all.length
        });

        me.updateCountText();
        me.setData('chosenText', me.describe(me.getData('chosen')))
    }
    /**
     * @summary Says how many quakes the current filter keeps, out of the month, and whether they are the sample.
     * @protected
     */
    updateCountText() {
        let me     = this,
            store  = me.getStore('quakes'),
            shown  = store?.count ?? 0,
            total  = me.getData('total'),
            sample = me.getData('isSample'),
            day    = sample && me.getData('sampleDay') ? dayFormat.format(me.getData('sampleDay')) : null;

        me.setData('countText', (shown === total
            ? `${total.toLocaleString('en-US')} earthquake${total === 1 ? '' : 's'}`
            : `${shown.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} earthquakes`) +
            (sample ? ` · saved sample from ${day}` : ''))
    }
    /**
     * @summary Polls the live feed while the page is open, and lights up the quakes that are new.
     * @returns {Promise<void>}
     */
    async watch() {
        let me    = this,
            store = me.getStore('quakes');

        while (!me.isDestroyed && me.getData('live')) {
            await me.timeout(60000).catch(() => {});

            if (me.isDestroyed || !me.getData('live')) {
                return
            }

            try {
                await store.load();

                if (me.isDestroyed || !me.getData('live')) {
                    return
                }

                let fresh = store.items.filter(row => !me.knownIds.has(String(row.id)));

                if (fresh.length) {
                    fresh.forEach(row => me.knownIds.add(String(row.id)));
                    me.setData('announcement', fresh.length === 1
                        ? `New earthquake: ${fresh[0].title}`
                        : `${fresh.length} new earthquakes arrived`);
                    me.setData('newIds', fresh.map(row => String(row.id)))
                }
            } catch (error) {
                if (error === Neo.isDestroyed) return
            }
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
