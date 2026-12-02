import Component from '../../../src/component/Base.mjs';

const
    PLOT_BOTTOM = 94,
    PLOT_LEFT   = 2,
    PLOT_RIGHT  = 98,
    PLOT_TOP    = 6;

/**
 * @summary Selected-instrument header and reactive SVG price trace for the Finance market desk.
 *
 * Reads the desk's shared market observations through a pane-owned `Neo.state.Provider` parented to the
 * borrowed root `market` provider so declarative bindings survive native cross-window reparenting without
 * transferring provider ownership. Renders signed non-color movement cues, responsive non-scaling SVG plot
 * geometry paired with crisp HTML USD/UTC axes and last-value callout, and honest empty, single-sample,
 * flat, and paused states.
 *
 * @class Finance.view.Instrument
 * @extends Neo.component.Base
 */
class Instrument extends Component {
    static config = {
        /**
         * @member {String} className='Finance.view.Instrument'
         * @protected
         */
        className: 'Finance.view.Instrument',
        /**
         * @member {String} ntype='finance-instrument'
         * @protected
         */
        ntype: 'finance-instrument',
        /**
         * @member {String[]} baseCls=['finance-instrument']
         */
        baseCls: ['finance-instrument'],
        /**
         * Declarative bindings resolved through the pane-owned child provider to the borrowed root market.
         * @member {Object} bind
         */
        bind: {
            feedRunning    : data => data.feedRunning,
            selectedHistory: data => data.selectedHistory,
            selectedQuote  : data => {
                const quote = data.selectedQuote;

                if (!quote) {
                    return null
                }

                return {
                    change       : data['selectedQuote.change']        ?? quote.change,
                    changePercent: data['selectedQuote.changePercent'] ?? quote.changePercent,
                    name         : data['selectedQuote.name']          ?? quote.name,
                    priorClose   : data['selectedQuote.priorClose']    ?? quote.priorClose,
                    sector       : data['selectedQuote.sector']        ?? quote.sector,
                    symbol       : data['selectedQuote.symbol']        ?? quote.symbol,
                    tickDelta    : data['selectedQuote.tickDelta']     ?? quote.tickDelta,
                    value        : data['selectedQuote.value']         ?? quote.value,
                    volume       : data['selectedQuote.volume']        ?? quote.volume
                }
            },
            selectedSymbol : data => data.selectedSymbol
        },
        /**
         * Whether the desk's simulated market feed is actively ticking.
         * @member {Boolean} feedRunning_=true
         * @reactive
         */
        feedRunning_: true,
        /**
         * Borrowed root `Finance.view.ViewportStateProvider` reference; never destroyed by this pane.
         * @member {Neo.state.Provider|null} market=null
         */
        market: null,
        /**
         * Oldest-first bounded array of `{time, price}` samples (epoch ms and USD) for the active equity.
         * @member {Object[]|null} selectedHistory_=null
         * @reactive
         */
        selectedHistory_: null,
        /**
         * Latest quote snapshot or canonical `Finance.model.Company` record for the active equity
         * (`symbol`, `name`, `sector`, `value`, `priorClose`, `change`, `changePercent`, `tickDelta`, `volume`).
         * @member {Object|null} selectedQuote_=null
         * @reactive
         */
        selectedQuote_: null,
        /**
         * Active ticker symbol selected in the desk.
         * @member {String|null} selectedSymbol_=null
         * @reactive
         */
        selectedSymbol_: null,
        /**
         * IANA time zone used for axis and update timestamps (`'UTC'` by default for deterministic labels).
         * @member {String} timeZone_='UTC'
         * @reactive
         */
        timeZone_: 'UTC'
    }

    /**
     * @summary Ensures a pane-owned child `stateProvider` parented to `market` when constructed standalone.
     * @param {Object} config
     */
    construct(config) {
        if (config.market && !config.stateProvider) {
            config.stateProvider = {parent: config.market}
        }

        super.construct(config)
    }

    /**
     * @summary Re-renders when live/paused feed state changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFeedRunning(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderContent()
        }
    }

    /**
     * @summary Re-renders when observed price samples change.
     * @param {Object[]|null} value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetSelectedHistory(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderContent()
        }
    }

    /**
     * @summary Re-renders when the active quote snapshot updates.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetSelectedQuote(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderContent()
        }
    }

    /**
     * @summary Re-renders when the selected ticker symbol changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSelectedSymbol(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderContent()
        }
    }

    /**
     * @summary Re-renders when the display time zone changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTimeZone(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderContent()
        }
    }

    /**
     * @summary Builds the responsive SVG plot with crisp HTML axes, non-colliding legend, and accessible summary.
     * @param {Object} geometry Output of {@link #computeChartGeometry}.
     * @param {Object|null} quote
     * @param {String} tone Semantic tone (`'positive'`, `'negative'`, or `'flat'`).
     * @returns {Object}
     * @protected
     */
    buildChartVdom(geometry, quote, tone) {
        let me = this;

        if (geometry.mode === 'empty') {
            const symbol = quote?.symbol || me.selectedSymbol;

            return {
                cls : ['finance-instrument-empty'],
                role: 'status',
                cn  : [{
                    cls : ['finance-instrument-empty-title'],
                    text: symbol ? `Waiting for opening observations for ${symbol}` : 'Select an equity to inspect'
                }, {
                    cls : ['finance-instrument-empty-copy'],
                    text: symbol
                        ? 'Observed simulated USD quotes will plot here as soon as the first sample arrives.'
                        : 'Choose any row in the watchlist or tape to follow its simulated price trace.'
                }]
            }
        }

        const
            {lastPoint, mode, priorCloseY, ticksX, ticksY} = geometry,
            badgePct                                       = Math.max(8, Math.min(92, lastPoint.y)),
            svgNodes                                       = [],
            yAxisNodes                                     = [];

        for (const tick of ticksY) {
            const hideMid = tick.isMid && Math.abs(tick.y - badgePct) < 12;

            if (!hideMid) {
                svgNodes.push({
                    tag            : 'line',
                    cls            : ['finance-chart-gridline'],
                    'vector-effect': 'non-scaling-stroke',
                    x1             : 0,
                    x2             : 100,
                    y1             : tick.y,
                    y2             : tick.y
                });

                yAxisNodes.push({
                    tag  : 'span',
                    cls  : ['finance-chart-axis-y'],
                    style: {top: `${tick.y}%`},
                    text : tick.label
                })
            }
        }

        if (priorCloseY != null) {
            svgNodes.push({
                tag            : 'line',
                cls            : ['finance-chart-prior-close'],
                'vector-effect': 'non-scaling-stroke',
                x1             : 0,
                x2             : 100,
                y1             : priorCloseY,
                y2             : priorCloseY
            })
        }

        if (geometry.areaPath) {
            svgNodes.push({
                tag: 'path',
                cls: ['finance-chart-area', `finance-tone-${tone}`],
                d  : geometry.areaPath
            })
        }

        if (geometry.linePath) {
            svgNodes.push({
                tag            : 'path',
                cls            : ['finance-chart-line', `finance-tone-${tone}`],
                'vector-effect': 'non-scaling-stroke',
                d              : geometry.linePath
            })
        }

        if (mode === 'single') {
            svgNodes.push({
                tag            : 'line',
                cls            : ['finance-chart-single-stem', `finance-tone-${tone}`],
                'vector-effect': 'non-scaling-stroke',
                x1             : lastPoint.x,
                x2             : lastPoint.x,
                y1             : lastPoint.y,
                y2             : PLOT_BOTTOM
            })
        }

        yAxisNodes.push({
            tag  : 'span',
            cls  : ['finance-chart-last-label', `finance-tone-${tone}`],
            style: {top: `${badgePct}%`},
            text : me.formatPrice(lastPoint.price)
        });

        const
            symbol    = quote?.symbol || me.selectedSymbol || 'Equity',
            ariaLabel = `${symbol} simulated price trace (${mode}). `
                + `${geometry.count} observation${geometry.count === 1 ? '' : 's'}, `
                + `range ${me.formatPrice(geometry.minPrice)} to ${me.formatPrice(geometry.maxPrice)} USD, `
                + `last ${me.formatPrice(lastPoint.price)} at ${me.formatTime(lastPoint.time)} ${me.timeZone}.`,
            modeLabel = mode === 'single'
                ? 'Single observation'
                : mode === 'flat'
                    ? 'Flat trace'
                    : 'Observed price trace',
            legendBar = {
                cls: ['finance-instrument-chart-bar'],
                cn : [{
                    tag: 'span',
                    cls: ['finance-chart-legend-item'],
                    cn : [{
                        tag: 'span',
                        cls: ['finance-chart-legend-swatch', `finance-tone-${tone}`]
                    }, {
                        tag : 'span',
                        text: modeLabel
                    }]
                }, ...(priorCloseY != null ? [{
                    tag: 'span',
                    cls: ['finance-chart-legend-item', 'is-prior'],
                    cn : [{
                        tag: 'span',
                        cls: ['finance-chart-prior-swatch']
                    }, {
                        tag : 'span',
                        cls : ['finance-chart-prior-label'],
                        text: `Prev ${me.formatPrice(quote.priorClose)}`
                    }]
                }] : [])]
            };

        return {
            cls: ['finance-instrument-chart-wrap'],
            cn : [
                legendBar,
                {
                    cls: ['finance-instrument-chart-grid'],
                    cn : [{
                        cls: ['finance-instrument-plot-area'],
                        cn : [{
                            tag                : 'svg',
                            cls                : ['finance-instrument-chart'],
                            preserveAspectRatio: 'none',
                            viewBox            : '0 0 100 100',
                            role               : 'img',
                            'aria-label'       : ariaLabel,
                            cn                 : svgNodes
                        }, {
                            cls  : ['finance-chart-last-marker', `finance-tone-${tone}`],
                            style: {left: `${lastPoint.x}%`, top: `${lastPoint.y}%`}
                        }]
                    }, {
                        cls          : ['finance-instrument-y-axis'],
                        'aria-hidden': 'true',
                        cn           : yAxisNodes
                    }, {
                        cls          : ['finance-instrument-x-axis', ...(mode === 'single' ? ['is-single'] : [])],
                        'aria-hidden': 'true',
                        cn           : ticksX.map(tick => ({
                            tag : 'span',
                            cls : ['finance-chart-axis-x'],
                            text: tick.label
                        }))
                    }]
                },
                ...(geometry.note ? [{
                    cls : ['finance-instrument-chart-note'],
                    text: geometry.note
                }] : [])
            ]
        }
    }

    /**
     * @summary Computes normalized `0..100` plot coordinates, axis ticks, and SVG paths for observed samples.
     * @param {Object[]|null} history Oldest-first array of `{time, price}` objects.
     * @param {Object|null} quote Active quote snapshot for optional prior-close baseline.
     * @returns {Object}
     */
    computeChartGeometry(history, quote) {
        let me      = this,
            samples = Array.isArray(history)
                ? history.filter(item => item && Number.isFinite(item.price) && Number.isFinite(item.time))
                : [];

        if (samples.length === 0) {
            return {count: 0, mode: 'empty'}
        }

        const
            prices        = samples.map(item => item.price),
            minPrice      = Math.min(...prices),
            maxPrice      = Math.max(...prices),
            count         = samples.length,
            isSingle      = count === 1,
            isFlat        = !isSingle && maxPrice === minPrice,
            mode          = isSingle ? 'single' : isFlat ? 'flat' : 'varying',
            hasPriorClose = Boolean(quote && Number.isFinite(quote.priorClose) && quote.priorClose > 0),
            nearPrior     = hasPriorClose && Math.abs(quote.priorClose - minPrice) <= Math.max(5, minPrice * 0.05),
            scaleMin      = isSingle && nearPrior ? Math.min(minPrice, quote.priorClose) : minPrice,
            scaleMax      = isSingle && nearPrior ? Math.max(maxPrice, quote.priorClose) : maxPrice,
            span          = scaleMax - scaleMin,
            pad           = span > 0 ? Math.max(0.15, span * 0.22) : Math.max(0.25, Number((minPrice * 0.002).toFixed(2))),
            domainLo      = Math.max(0, scaleMin - pad),
            domainHi      = scaleMax + pad,
            yRange        = domainHi - domainLo || 1,
            plotW         = PLOT_RIGHT - PLOT_LEFT,
            plotH         = PLOT_BOTTOM - PLOT_TOP,
            mapY          = price => Number((PLOT_BOTTOM - ((price - domainLo) / yRange) * plotH).toFixed(2)),
            firstT        = samples[0].time,
            lastT         = samples[count - 1].time,
            tSpan         = lastT - firstT,
            mapX          = (sample, index) => {
                if (isSingle) {
                    return 50
                }

                const ratio = tSpan > 0 ? (sample.time - firstT) / tSpan : index / (count - 1);

                return Number((PLOT_LEFT + ratio * plotW).toFixed(2))
            },
            points        = samples.map((sample, index) => ({
                price: sample.price,
                time : sample.time,
                x    : mapX(sample, index),
                y    : mapY(sample.price)
            })),
            lastPoint     = points[points.length - 1],
            midPrice      = (domainLo + domainHi) / 2,
            ticksY        = [
                {isMid: false, label: me.formatPrice(domainHi), price: domainHi, y: mapY(domainHi)},
                {isMid: true,  label: me.formatPrice(midPrice), price: midPrice, y: mapY(midPrice)},
                {isMid: false, label: me.formatPrice(domainLo), price: domainLo, y: mapY(domainLo)}
            ];

        let linePath    = null,
            areaPath    = null,
            priorCloseY = null,
            ticksX      = [];

        if (!isSingle) {
            linePath = points.map((pt, index) => `${index === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`).join(' ');
            areaPath = `${linePath} L${lastPoint.x} ${PLOT_BOTTOM} L${points[0].x} ${PLOT_BOTTOM} Z`;

            const midSample = samples[Math.floor((count - 1) / 2)];

            ticksX = [{
                anchor: 'start',
                label : me.formatTime(firstT),
                x     : PLOT_LEFT
            }, {
                anchor: 'middle',
                label : me.formatTime(midSample.time),
                x     : 50
            }, {
                anchor: 'end',
                label : me.formatTime(lastT),
                x     : PLOT_RIGHT
            }]
        } else {
            ticksX = [{
                anchor: 'middle',
                label : me.formatTime(firstT),
                x     : 50
            }]
        }

        if (hasPriorClose && quote.priorClose >= domainLo && quote.priorClose <= domainHi) {
            priorCloseY = mapY(quote.priorClose)
        }

        const note = isSingle
            ? `1 observation (${me.formatPrice(lastPoint.price)} at ${me.formatTime(lastPoint.time)} ${me.timeZone}) — awaiting next simulated tick.`
            : isFlat
                ? `Flat at ${me.formatPrice(minPrice)} across ${count} observations.`
                : null;

        return {
            areaPath,
            count,
            domainHi,
            domainLo,
            lastPoint,
            linePath,
            maxPrice,
            minPrice,
            mode,
            note,
            points,
            priorCloseY,
            ticksX,
            ticksY
        }
    }

    /**
     * @summary Classifies a signed numeric delta into a semantic tone, arrow glyph, and screen-reader word.
     * @param {Number} delta
     * @returns {{arrow: String, tone: String, word: String}}
     */
    describeDirection(delta) {
        if (delta > 0) {
            return {arrow: '▲', tone: 'positive', word: 'Up'}
        }

        if (delta < 0) {
            return {arrow: '▼', tone: 'negative', word: 'Down'}
        }

        return {arrow: '▬', tone: 'flat', word: 'Unchanged'}
    }

    /**
     * @summary Formats a signed USD price change with explicit `+` / `−` prefix.
     * @param {Number} value
     * @returns {String}
     */
    formatDelta(value) {
        if (!Number.isFinite(value) || value === 0) {
            return '$0.00'
        }

        const prefix = value > 0 ? '+' : '−';

        return `${prefix}$${Math.abs(value).toFixed(2)}`
    }

    /**
     * @summary Formats a signed percentage move with explicit `+` / `−` prefix.
     * @param {Number} value
     * @returns {String}
     */
    formatPercent(value) {
        if (!Number.isFinite(value) || value === 0) {
            return '0.00%'
        }

        const prefix = value > 0 ? '+' : '−';

        return `${prefix}${Math.abs(value).toFixed(2)}%`
    }

    /**
     * @summary Formats a USD price value with two decimal places.
     * @param {Number} value
     * @returns {String}
     */
    formatPrice(value) {
        return Number.isFinite(value) ? `$${value.toFixed(2)}` : '—'
    }

    /**
     * @summary Formats an epoch-ms timestamp as `HH:MM:SS` in {@link #timeZone}.
     * @param {Number} epochMs
     * @returns {String}
     */
    formatTime(epochMs) {
        if (!Number.isFinite(epochMs)) {
            return '—'
        }

        const date = new Date(epochMs);

        if (this.timeZone === 'UTC') {
            const
                hh = String(date.getUTCHours()).padStart(2, '0'),
                mm = String(date.getUTCMinutes()).padStart(2, '0'),
                ss = String(date.getUTCSeconds()).padStart(2, '0');

            return `${hh}:${mm}:${ss}`
        }

        return date.toLocaleTimeString('en-GB', {
            hour    : '2-digit',
            hour12  : false,
            minute  : '2-digit',
            second  : '2-digit',
            timeZone: this.timeZone
        })
    }

    /**
     * @summary Formats cumulative share volume with explicit units.
     * @param {Number} volume
     * @returns {String}
     */
    formatVolume(volume) {
        if (!Number.isFinite(volume) || volume <= 0) {
            return '0 sh'
        }

        if (volume >= 1e6) {
            return `${(volume / 1e6).toFixed(1)}M sh`
        }

        if (volume >= 1e3) {
            return `${(volume / 1e3).toFixed(1)}K sh`
        }

        return `${Math.round(volume)} sh`
    }

    /**
     * @summary Renders the initial VDOM once construction completes.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.renderContent()
    }

    /**
     * @summary Rebuilds the Instrument pane VDOM from current reactive quote, history, and feed state.
     */
    renderContent() {
        let me          = this,
            quote       = me.selectedQuote,
            history     = me.selectedHistory,
            symbol      = quote?.symbol || me.selectedSymbol,
            change      = quote?.change ?? 0,
            pct         = quote?.changePercent ?? 0,
            dir         = me.describeDirection(change),
            geometry    = me.computeChartGeometry(history, quote),
            feedState   = me.feedRunning ? 'Live simulated' : 'Paused',
            feedGlyph   = me.feedRunning ? '●' : '❚❚',
            lastTime    = geometry.lastPoint ? `${me.formatTime(geometry.lastPoint.time)} ${me.timeZone}` : '—',
            moveSummary = change === 0
                ? 'Unchanged vs prior close'
                : `${dir.word} ${Math.abs(pct).toFixed(2)}% vs prior close`,
            vdom        = me.getVdomRoot();

        vdom.cn = [{
            tag: 'header',
            cls: ['finance-instrument-header'],
            cn : [{
                cls: ['finance-instrument-identity'],
                cn : [{
                    cls: ['finance-instrument-badges'],
                    cn : [{
                        tag : 'span',
                        cls : ['finance-instrument-symbol'],
                        text: symbol || 'No symbol'
                    }, ...(quote?.sector ? [{
                        tag : 'span',
                        cls : ['finance-instrument-sector'],
                        text: quote.sector
                    }] : []), {
                        tag : 'span',
                        cls : ['finance-instrument-feed', me.feedRunning ? 'is-live' : 'is-paused'],
                        text: `${feedGlyph} ${feedState}`
                    }]
                }, {
                    tag : 'h2',
                    cls : ['finance-instrument-name'],
                    text: quote?.name || (symbol ? 'Loading equity profile…' : 'Simulated market instrument')
                }]
            }, {
                cls: ['finance-instrument-quote'],
                cn : [{
                    cls : ['finance-instrument-price'],
                    text: quote ? me.formatPrice(quote.value) : '—'
                }, {
                    cls : ['finance-instrument-delta', `finance-tone-${dir.tone}`],
                    text: quote ? `${dir.arrow} ${me.formatDelta(change)} (${me.formatPercent(pct)})` : '—'
                }, {
                    cls : ['finance-instrument-meta'],
                    text: quote
                        ? `Prior close ${me.formatPrice(quote.priorClose)} · Vol ${me.formatVolume(quote.volume)} · ${lastTime}`
                        : 'Simulated USD feed'
                }]
            }]
        }, me.buildChartVdom(geometry, quote, dir.tone), {
            tag: 'footer',
            cls: ['finance-instrument-footer'],
            cn : [{
                cls : ['finance-instrument-stat'],
                text: geometry.count > 0
                    ? `Range ${me.formatPrice(geometry.minPrice)}–${me.formatPrice(geometry.maxPrice)} USD`
                    : 'Range —'
            }, {
                cls : ['finance-instrument-stat'],
                text: geometry.count > 0
                    ? `Last ${me.formatPrice(geometry.lastPoint.price)} · ${geometry.count} sample${geometry.count === 1 ? '' : 's'}`
                    : '0 samples'
            }, {
                cls : ['finance-instrument-stat'],
                text: quote
                    ? `${moveSummary} · Simulated USD (${me.timeZone})`
                    : `Simulated USD (${me.timeZone})`
            }]
        }];

        me.update()
    }
}

export default Neo.setupClass(Instrument);
