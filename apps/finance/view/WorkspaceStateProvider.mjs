import CompanyStore              from '../store/Companies.mjs';
import {nextQuote, openingQuote} from '../store/quote.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';

const HISTORY_LIMIT = 64, PRINT_LIMIT = 32, OPENING_ROUNDS = 24, TICK_MS = 40;

/**
 * @summary Owns one simulated market, its selected instrument and the bounded quote history and prints its panes observe.
 * @description selectedQuote is the canonical Company record. selectedHistory holds its
 * oldest-first {time, price} observations. prints holds the newest 32 all-market trades.
 * Times are epoch milliseconds, prices USD, and print sizes shares.
 * @class Finance.view.WorkspaceStateProvider
 * @extends Neo.state.Provider
 */
class WorkspaceStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Finance.view.WorkspaceStateProvider'
         * @protected
         */
        className: 'Finance.view.WorkspaceStateProvider',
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

    /**
     * @summary Cancels the market timer before releasing its store and pane observations.
     * @param {...*} args
     */
    destroy(...args) {
        clearInterval(this.intervalId);
        this.histories.clear();
        super.destroy(...args)
    }

    /**
     * @summary Publishes search results independently of the market's full universe.
     */
    onCompaniesStoreFilter() {
        this.setData('visibleCount', this.getStore('companies').getCount())
    }

    /**
     * @summary Replays the opening simulation into one store batch so every first-screen price, trace and print agrees.
     * @param {Object} event Coarse store notification. Presentation-only sort and mutation events do not restart a desk.
     */
    onCompaniesStoreLoad({isSort, isMutation, isLoading}={}) {
        if (isSort || isMutation || isLoading) return;

        let me         = this,
            store      = me.getStore('companies'),
            population = store.allItems || store,
            rows       = [],
            prints     = [],
            time       = Date.now() - population.count * OPENING_ROUNDS * TICK_MS,
            seed       = 41;

        me.histories.clear();
        population.forEach(({symbol}, index) => {
            let values = openingQuote(symbol, index);
            rows.push({key: symbol, values});
            me.histories.set(symbol, [{time, price: values.value}])
        });
        for (let round = 0; round < OPENING_ROUNDS; round++) {
            for (let row of rows) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                let next = nextQuote(row.values, seed / 0x100000000 * 8 - 4);
                time += TICK_MS;
                prints.push(me.recordTick({previousVolume: row.values.volume, quote: next, symbol: row.key, time}));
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
     * @param {Object} data
     * @param {Number} data.previousVolume
     * @param {Object} data.quote
     * @param {String} data.symbol
     * @param {Number} data.time
     * @returns {Object}
     */
    recordTick({previousVolume, quote, symbol, time}) {
        let history = this.histories.get(symbol),
            price   = quote.value;

        history.push({time, price});
        if (history.length > HISTORY_LIMIT) history.shift();
        return {id: ++this.sequence, time, symbol, price, tickDelta: quote.tickDelta, size: quote.volume - previousVolume}
    }

    /**
     * @summary Publishes the canonical quote and a snapshot of its observed prices, including a symbol hidden by search.
     * @param {String|null} symbol
     */
    selectSymbol(symbol) {
        let me    = this,
            quote = me.getStore('companies').getRow(symbol);

        me.setData({
            selectedHistory: me.histories.get(symbol)?.slice() || [],
            selectedQuote  : quote || null,
            selectedSymbol : quote?.symbol || null
        })
    }

    /**
     * @summary Starts or resumes this market once.
     */
    start() {
        let me = this;

        me.setData('feedRunning', true);
        if (me.intervalId === null && me.histories.size) {
            me.intervalId = setInterval(() => me.tick(), TICK_MS)
        }
    }

    /**
     * @summary Pauses prices, history and prints together, retaining the current session.
     */
    stop() {
        let me = this;

        clearInterval(me.intervalId);
        me.intervalId = null;
        me.setData('feedRunning', false)
    }

    /**
     * @summary Samples the full equity universe and commits one price movement and its matching print.
     */
    tick() {
        let me         = this,
            store      = me.getStore('companies'),
            population = store.allItems || store;

        if (!population.count) return;

        let record = population.getAt(Math.floor(Math.random() * population.count)),
            next   = nextQuote(record, Math.random() * 8 - 4),
            print  = me.recordTick({previousVolume: record.volume, quote: next, symbol: record.symbol, time: Date.now()});

        store.updateRows([{key: record.symbol, values: next}]);
        me.setData('prints', [print, ...me.getData('prints').slice(0, PRINT_LIMIT - 1)]);
        if (record.symbol === me.getData('selectedSymbol')) {
            me.setData('selectedHistory', me.histories.get(record.symbol).slice())
        }
    }
}

export default Neo.setupClass(WorkspaceStateProvider);
