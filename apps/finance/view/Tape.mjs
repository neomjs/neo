import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import Label                     from '../../../src/component/Label.mjs';
import Toolbar                   from '../../../src/toolbar/Base.mjs';

/**
 * @summary Time-ordered simulated market print tape with explicit scope switching and click/keyboard selection.
 *
 * Consumes the desk's bounded `prints`, `selectedSymbol`, and `feedRunning` keys via a pane-owned
 * `Neo.state.Provider` parented to the borrowed root `market` provider, keeping bindings live across
 * native window reparenting while never taking ownership of the root provider.
 *
 * @class Finance.view.Tape
 * @extends Neo.container.Base
 */
class Tape extends Container {
    /**
     * Valid tape scope filter modes.
     * @member {String[]} scopes=['all','selected']
     * @protected
     * @static
     */
    static scopes = ['all', 'selected']

    static config = {
        /**
         * @member {String} className='Finance.view.Tape'
         * @protected
         */
        className: 'Finance.view.Tape',
        /**
         * @member {String} ntype='finance-tape'
         * @protected
         */
        ntype: 'finance-tape',
        /**
         * @member {String[]} baseCls=['finance-tape','neo-container']
         */
        baseCls: ['finance-tape', 'neo-container'],
        /**
         * Declarative bindings resolved through the pane-owned child provider to the borrowed root market.
         * @member {Object} bind
         */
        bind: {
            feedRunning   : data => data.feedRunning,
            prints        : data => data.prints,
            selectedSymbol: data => data.selectedSymbol
        },
        /**
         * Whether the desk's simulated market feed is actively ticking.
         * @member {Boolean} feedRunning_=true
         * @reactive
         */
        feedRunning_: true,
        /**
         * Optional merge-through customization config for the tape header toolbar.
         * @member {Object|null} headerConfig_=null
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Declarative keyed child composition supporting `[mergeFrom]` specialization.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Toolbar,
                    [mergeFrom]: 'headerConfig',
                    baseCls    : ['finance-tape-header', 'neo-toolbar'],
                    flex       : 'none',
                    layout     : {ntype: 'flexbox', align: 'center', direction: 'row', pack: 'start', wrap: 'wrap'},
                    reference  : 'header',
                    items      : [{
                        module   : Button,
                        cls      : ['finance-tape-scope-btn'],
                        handler  : 'up.onScopeAllClick',
                        pressed  : true,
                        reference: 'scope-all-btn',
                        text     : 'All market',
                        ui       : 'secondary'
                    }, {
                        module   : Button,
                        cls      : ['finance-tape-scope-btn'],
                        handler  : 'up.onScopeSelectedClick',
                        pressed  : false,
                        reference: 'scope-selected-btn',
                        text     : 'Selected',
                        ui       : 'secondary'
                    }, {
                        module   : Label,
                        cls      : ['finance-tape-status'],
                        reference: 'status-label',
                        text     : 'All market · 0 prints · Live simulated'
                    }]
                },
                rows: {
                    module      : Component,
                    [mergeFrom] : 'rowsConfig',
                    baseCls     : ['finance-tape-body'],
                    domListeners: [{click: 'up.onRowClick'}],
                    flex        : 1,
                    reference   : 'rows'
                }
            }
        },
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Borrowed root `Finance.view.ViewportStateProvider` reference; never destroyed by this pane.
         * @member {Neo.state.Provider|null} market=null
         */
        market: null,
        /**
         * Newest-first bounded array of `{id, time, symbol, price, tickDelta, size}` market prints.
         * @member {Object[]|null} prints_=null
         * @reactive
         */
        prints_: null,
        /**
         * Optional merge-through customization config for the tape rows component.
         * @member {Object|null} rowsConfig_=null
         * @reactive
         */
        rowsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Controls whether the tape renders `'all'` market prints or only `'selected'` symbol prints.
         * @member {String} scope_='all'
         * @reactive
         */
        scope_: 'all',
        /**
         * Active ticker symbol selected in the desk.
         * @member {String|null} selectedSymbol_=null
         * @reactive
         */
        selectedSymbol_: null,
        /**
         * IANA time zone used for print timestamps (`'UTC'` by default for deterministic output).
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
            this.renderTape()
        }
    }

    /**
     * @summary Re-renders when the observed market prints array updates.
     * @param {Object[]|null} value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetPrints(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderTape()
        }
    }

    /**
     * @summary Syncs toggle buttons and rows when switching between all-market and selected-symbol scope.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetScope(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderTape()
        }
    }

    /**
     * @summary Re-renders highlight and filtered scope when the active symbol changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetSelectedSymbol(value, oldValue) {
        if (oldValue !== undefined) {
            this.renderTape()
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
            this.renderTape()
        }
    }

    /**
     * @summary Validates {@link #scope} against {@link #scopes}.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetScope(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'scope')
    }

    /**
     * @summary Classifies a print's tick delta into a semantic tone, arrow glyph, and screen-reader word.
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

        return {arrow: '▬', tone: 'flat', word: 'Flat'}
    }

    /**
     * @summary Formats a signed tick price delta with explicit `+` / `−` prefix.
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
     * @summary Formats a print price in USD.
     * @param {Number} value
     * @returns {String}
     */
    formatPrice(value) {
        return Number.isFinite(value) ? `$${value.toFixed(2)}` : '—'
    }

    /**
     * @summary Formats simulated share print size with explicit `sh` unit.
     * @param {Number} size
     * @returns {String}
     */
    formatSize(size) {
        if (!Number.isFinite(size) || size <= 0) {
            return '0 sh'
        }

        if (size >= 1e6) {
            return `${(size / 1e6).toFixed(1)}M sh`
        }

        if (size >= 1e3) {
            return `${(size / 1e3).toFixed(1)}K sh`
        }

        return `${Math.round(size)} sh`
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
     * @summary Resolves the desk's root market provider from `market` or the child `stateProvider` hierarchy.
     * @returns {Neo.state.Provider|null}
     */
    getMarketProvider() {
        const
            me        = this,
            provider  = me.getStateProvider(),
            candidate = me.market || provider?.getParent?.() || provider;

        return typeof candidate?.selectSymbol === 'function' ? candidate : null
    }

    /**
     * @summary Returns the prints matching the active {@link #scope} without mutating the source array.
     * @returns {Object[]}
     */
    getVisiblePrints() {
        let me     = this,
            prints = Array.isArray(me.prints) ? me.prints : [];

        if (me.scope === 'selected') {
            return me.selectedSymbol ? prints.filter(entry => entry?.symbol === me.selectedSymbol) : []
        }

        return prints
    }

    /**
     * @summary Renders initial tape state after child items are materialized.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.renderTape()
    }

    /**
     * @summary Selects the clicked/activated print row's ticker on the borrowed root market provider.
     * @param {Object} data Native DOM click payload serialized by `Neo.main.DomEvents`.
     * @protected
     */
    onRowClick(data) {
        const
            pathEntry = (data?.path || []).find(node => node?.data?.symbol),
            symbol    = pathEntry?.data?.symbol || data?.target?.data?.symbol || null;

        if (symbol) {
            this.selectSymbol(symbol)
        }
    }

    /**
     * @summary Switches the tape to all-market scope.
     * @protected
     */
    onScopeAllClick() {
        this.scope = 'all'
    }

    /**
     * @summary Switches the tape to selected-symbol scope.
     * @protected
     */
    onScopeSelectedClick() {
        this.scope = 'selected'
    }

    /**
     * @summary Synchronizes header buttons, explicit scope/status copy, and dense print rows.
     */
    renderTape() {
        let me          = this,
            allBtn      = me.getReference('scope-all-btn'),
            selectedBtn = me.getReference('scope-selected-btn'),
            statusLabel = me.getReference('status-label'),
            rowsCmp     = me.getReference('rows'),
            allPrints   = Array.isArray(me.prints) ? me.prints : [],
            visible     = me.getVisiblePrints(),
            isSelected  = me.scope === 'selected',
            scopeText   = isSelected
                ? (me.selectedSymbol ? `Selected: ${me.selectedSymbol}` : 'Selected symbol')
                : 'All market',
            feedText    = me.feedRunning ? 'Live simulated' : 'Paused';

        if (allBtn) {
            allBtn.pressed = !isSelected
        }

        if (selectedBtn) {
            selectedBtn.set({
                disabled: !me.selectedSymbol,
                pressed : isSelected,
                text    : me.selectedSymbol ? `Selected (${me.selectedSymbol})` : 'Selected'
            })
        }

        if (statusLabel) {
            statusLabel.text = `${scopeText} · ${visible.length} print${visible.length === 1 ? '' : 's'} · ${feedText}`
        }

        if (!rowsCmp) {
            return
        }

        const
            headerRow = {
                cls : ['finance-tape-columns'],
                role: 'presentation',
                cn  : [
                    {cls: ['finance-tape-col', 'is-time'],   text: `Time (${me.timeZone})`},
                    {cls: ['finance-tape-col', 'is-symbol'], text: 'Symbol'},
                    {cls: ['finance-tape-col', 'is-price'],  text: 'Price'},
                    {cls: ['finance-tape-col', 'is-delta'],  text: 'Move'},
                    {cls: ['finance-tape-col', 'is-size'],   text: 'Size'}
                ]
            },
            bodyNodes = visible.length > 0
                ? visible.map(entry => {
                    const
                        dir        = me.describeDirection(entry.tickDelta),
                        isActive   = Boolean(me.selectedSymbol && entry.symbol === me.selectedSymbol),
                        timeLabel  = me.formatTime(entry.time),
                        priceLabel = me.formatPrice(entry.price),
                        deltaLabel = `${dir.arrow} ${me.formatDelta(entry.tickDelta)}`,
                        sizeLabel  = me.formatSize(entry.size);

                    return {
                        tag           : 'button',
                        type          : 'button',
                        id            : `${rowsCmp.id}__print-${entry.id}`,
                        cls           : ['finance-tape-row', ...(!isSelected && isActive ? ['is-selected'] : [])],
                        'aria-current': isActive ? 'true' : undefined,
                        'aria-label'  : `${timeLabel} ${me.timeZone} ${entry.symbol} ${priceLabel} ${dir.word} ${me.formatDelta(entry.tickDelta)} ${sizeLabel}`,
                        data          : {symbol: entry.symbol},
                        cn            : [
                            {tag: 'span', cls: ['finance-tape-cell', 'is-time'],                              text: timeLabel},
                            {tag: 'span', cls: ['finance-tape-cell', 'is-symbol'],                            text: entry.symbol},
                            {tag: 'span', cls: ['finance-tape-cell', 'is-price'],                             text: priceLabel},
                            {tag: 'span', cls: ['finance-tape-cell', 'is-delta', `finance-tone-${dir.tone}`], text: deltaLabel},
                            {tag: 'span', cls: ['finance-tape-cell', 'is-size'],                              text: sizeLabel}
                        ]
                    }
                })
                : [{
                    cls : ['finance-tape-empty'],
                    role: 'status',
                    text: isSelected && me.selectedSymbol && allPrints.length > 0
                        ? `No recent prints for ${me.selectedSymbol} in the last ${allPrints.length} simulated market events.`
                        : me.feedRunning
                            ? 'Waiting for simulated market prints…'
                            : 'Feed paused — no simulated prints recorded yet.'
                }];

        rowsCmp.getVdomRoot().cn = [
            headerRow,
            {
                cls         : ['finance-tape-list'],
                role        : 'region',
                'aria-label': `${scopeText} simulated prints`,
                cn          : bodyNodes
            },
            {
                tag : 'footer',
                cls : ['finance-tape-footer'],
                text: `Select any print row to follow its equity · Simulated USD (${me.timeZone})`
            }
        ];
        rowsCmp.update()
    }

    /**
     * @summary Delegates symbol selection to the borrowed root market provider.
     * @param {String} symbol
     */
    selectSymbol(symbol) {
        const market = this.getMarketProvider();

        if (symbol && market) {
            market.selectSymbol(symbol)
        }
    }
}

export default Neo.setupClass(Tape);
