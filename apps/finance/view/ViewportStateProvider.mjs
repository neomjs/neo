import CompanyStore              from '../store/Companies.mjs';
import {nextQuote, openingQuote} from '../store/quote.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';

const HISTORY_LIMIT = 64, PRINT_LIMIT = 32, OPENING_ROUNDS = 24, TICK_MS = 40;

/**
 * @summary Owns one simulated market, its selected instrument and the bounded quote history and prints its panes observe.
 * @description selectedQuote is the canonical Company record. selectedHistory holds its
 * oldest-first {time, price} observations. prints holds the newest 32 all-market trades.
 * Times are epoch milliseconds, prices USD, and print sizes shares.
 * @class Finance.view.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Finance.view.ViewportStateProvider'
         * @protected
         */
        className: 'Finance.view.ViewportStateProvider',
        /**
         * @member {Object} data
         */
        data: {
            feedRunning    : true,
            prints         : [],
            selectedHistory: [],
            selectedQuote  : null,
            selectedSymbol : 'AAPL',
            totalCount     : 0,
            visibleCount   : 0
        },
        /**
         * @member {Object} formulas
         */
        formulas: {
            statusText: data => `${data.visibleCount} of ${data.totalCount} equities · ${data.feedRunning ? 'Live feed' : 'Paused'}`
        },
        /**
         * @member {Object} stores
         */
        stores: {
            companies: {
                module   : CompanyStore,
                autoLoad : true,
                listeners: {
                    filter: 'onCompaniesStoreFilter',
                    load  : 'onCompaniesStoreLoad'
                }
            }
        }
    }

    /** @member {Map<String, Object[]>} histories Oldest-first observed USD prices per symbol, capped at 64. */
    histories = new Map()
    /** @member {Number|null} intervalId The single producer timer owned by this market. */
    intervalId = null
    /** @member {Number} sequence Strictly increasing print identity within this desk. */
    sequence = 0

    /** @summary Cancels the market timer before releasing its store and pane observations. */
    destroy(...args) {
        clearInterval(this.intervalId);
        this.histories.clear();
        super.destroy(...args)
    }

    /** @summary Publishes search results independently of the market's full universe. */
    onCompaniesStoreFilter() {
        this.setData('visibleCount', this.getStore('companies').getCount())
    }

    /**
     * @summary Replays the opening simulation into one store batch so every first-screen price, trace and print agrees.
     * @param {Object} event Coarse store notification. Presentation-only sort and mutation events do not restart a desk.
     */
    onCompaniesStoreLoad({isSort, isMutation, isLoading}={}) {
        if (isSort || isMutation || isLoading) return;

        const me   = this, store = me.getStore('companies'), population = store.allItems || store,
              rows = [], prints = [];
        let time = Date.now() - population.count * OPENING_ROUNDS * TICK_MS, seed = 41;

        me.histories.clear();
        population.forEach(({symbol}, index) => {
            const values = openingQuote(symbol, index);
            rows.push({key: symbol, values});
            me.histories.set(symbol, [{time, price: values.value}])
        });
        for (let round = 0; round < OPENING_ROUNDS; round++) {
            for (const row of rows) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                const next = nextQuote(row.values, seed / 0x100000000 * 8 - 4);
                time += TICK_MS;
                prints.push(me.recordTick(row.key, row.values.volume, next, time));
                if (prints.length > PRINT_LIMIT) prints.shift();
                row.values = next
            }
        }
        store.updateRows(rows);
        me.setData({prints: prints.reverse(), totalCount: population.count, visibleCount: store.count});
        me.selectSymbol(store.getRow(me.getData('selectedSymbol'))?.symbol || rows[0]?.key);
        if (rows.length && me.getData('feedRunning')) me.start()
    }

    /**
     * @summary Records one observation and returns its tape print. Time is epoch milliseconds, price is USD and size is shares.
     * @param {String} symbol
     * @param {Number} previousVolume
     * @param {Object} quote
     * @param {Number} time
     * @returns {Object}
     */
    recordTick(symbol, previousVolume, quote, time) {
        const history = this.histories.get(symbol), price = quote.value;
        history.push({time, price});
        if (history.length > HISTORY_LIMIT) history.shift();
        return {id: ++this.sequence, time, symbol, price, tickDelta: quote.tickDelta, size: quote.volume - previousVolume}
    }

    /**
     * @summary Publishes the canonical quote and a snapshot of its observed prices, including a symbol hidden by search.
     * @param {String|null} symbol
     */
    selectSymbol(symbol) {
        const quote = this.getStore('companies').getRow(symbol);
        this.setData({
            selectedHistory: this.histories.get(symbol)?.slice() || [],
            selectedQuote  : quote || null,
            selectedSymbol : quote?.symbol || null
        })
    }

    /** @summary Starts or resumes this market once. */
    start() {
        this.setData('feedRunning', true);
        if (this.intervalId === null && this.histories.size) {
            this.intervalId = setInterval(() => this.tick(), TICK_MS)
        }
    }

    /** @summary Pauses prices, history and prints together, retaining the current session. */
    stop() {
        clearInterval(this.intervalId);
        this.intervalId = null;
        this.setData('feedRunning', false)
    }

    /** @summary Samples the full equity universe and commits one price movement and its matching print. */
    tick() {
        const me = this, store = me.getStore('companies'), population = store.allItems || store;
        if (!population.count) return;

        const record = population.getAt(Math.floor(Math.random() * population.count)),
              next   = nextQuote(record, Math.random() * 8 - 4),
              print  = me.recordTick(record.symbol, record.volume, next, Date.now());
        store.updateRows([{key: record.symbol, values: next}]);
        me.setData('prints', [print, ...me.getData('prints').slice(0, PRINT_LIMIT - 1)]);
        if (record.symbol === me.getData('selectedSymbol')) {
            me.setData('selectedHistory', me.histories.get(record.symbol).slice())
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
