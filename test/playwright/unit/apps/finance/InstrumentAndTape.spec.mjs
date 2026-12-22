import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'FinanceInstrumentAndTapeTest'
    }
});

import {test, expect}         from '@playwright/test';
import fs                     from 'node:fs';
import Neo                    from '../../../../../src/Neo.mjs';
import * as core              from '../../../../../src/core/_export.mjs';
import CompaniesStore         from '../../../../../apps/finance/store/Companies.mjs';
import Instrument             from '../../../../../apps/finance/view/Instrument.mjs';
import StateProvider          from '../../../../../src/state/Provider.mjs';
import Tape                   from '../../../../../apps/finance/view/Tape.mjs';
import WorkspaceStateProvider from '../../../../../apps/finance/view/WorkspaceStateProvider.mjs';

const
    COMPANIES_FIXTURES = JSON.parse(fs.readFileSync(new URL('../../../../../apps/finance/resources/data/companies.json', import.meta.url))),
    T0                 = Date.UTC(2026, 11, 2, 14, 30, 0),
    SAMPLE_COMPANIES   = [{
        change       : 4.4,
        changePercent: 2.38,
        name         : 'Apple Inc.',
        priorClose   : 185.0,
        sector       : 'Technology',
        symbol       : 'AAPL',
        tickDelta    : 0.85,
        value        : 189.4,
        volume       : 8_400_000
    }, {
        change       : -12.5,
        changePercent: -1.43,
        name         : 'NVIDIA Corporation',
        priorClose   : 874.5,
        sector       : 'Semiconductors',
        symbol       : 'NVDA',
        tickDelta    : -1.75,
        value        : 862.0,
        volume       : 19_200_000
    }, {
        change       : 0,
        changePercent: 0,
        name         : 'Microsoft Corporation',
        priorClose   : 420.0,
        sector       : 'Technology',
        symbol       : 'MSFT',
        tickDelta    : 0,
        value        : 420.0,
        volume       : 5_100_000
    }];

/**
 * @summary Collects all VDOM nodes matching a predicate across a VDOM subtree.
 * @param {Object|Object[]} root
 * @param {Function} predicate
 * @param {Object[]} [out=[]]
 * @returns {Object[]}
 */
function findVdomNodes(root, predicate, out=[]) {
    if (!root) {
        return out
    }

    if (Array.isArray(root)) {
        for (const child of root) {
            findVdomNodes(child, predicate, out)
        }

        return out
    }

    if (predicate(root)) {
        out.push(root)
    }

    if (Array.isArray(root.cn)) {
        findVdomNodes(root.cn, predicate, out)
    }

    return out
}

/**
 * @summary Creates a root market StateProvider matching the Finance market contract with live `Company` Records.
 * @returns {{destroy: Function, histories: Map, market: Neo.state.Provider, selectCalls: String[], store: Finance.store.Companies}}
 */
function createMarketHarness() {
    const
        store       = Neo.create(CompaniesStore, {autoLoad: false, data: structuredClone(SAMPLE_COMPANIES)}),
        selectCalls = [],
        histories   = new Map([
            ['AAPL', [
                {time: T0,          price: 185.4},
                {time: T0 + 10_000, price: 186.9},
                {time: T0 + 20_000, price: 188.1},
                {time: T0 + 30_000, price: 189.4}
            ]],
            ['NVDA', [
                {time: T0,          price: 872.0},
                {time: T0 + 10_000, price: 868.5},
                {time: T0 + 20_000, price: 865.25},
                {time: T0 + 30_000, price: 862.0}
            ]],
            ['MSFT', [
                {time: T0,          price: 420.0},
                {time: T0 + 10_000, price: 420.0},
                {time: T0 + 20_000, price: 420.0},
                {time: T0 + 30_000, price: 420.0}
            ]]
        ]),
        prints      = [
            {id: 104, time: T0 + 30_000, symbol: 'AAPL', price: 189.4,  tickDelta: 0.85,  size: 10_625},
            {id: 103, time: T0 + 25_000, symbol: 'NVDA', price: 862.0,  tickDelta: -1.75, size: 21_875},
            {id: 102, time: T0 + 18_000, symbol: 'AAPL', price: 188.55, tickDelta: 0,     size: 1_250},
            {id: 101, time: T0 + 12_000, symbol: 'NVDA', price: 863.75, tickDelta: 1.1,   size: 13_750}
        ],
        market      = Neo.create(StateProvider, {
            data: {
                feedRunning    : true,
                prints,
                selectedHistory: histories.get('AAPL').slice(),
                selectedQuote  : store.getRow('AAPL'),
                selectedSymbol : 'AAPL'
            }
        });

    market.selectSymbol = symbol => {
        selectCalls.push(symbol);
        const quote = symbol ? store.getRow(symbol) : null;

        market.setData({
            selectedHistory: symbol && histories.has(symbol) ? histories.get(symbol).slice() : [],
            selectedQuote  : quote || null,
            selectedSymbol : quote?.symbol || null
        })
    };

    return {
        destroy() {
            if (!market.isDestroyed) {
                market.destroy()
            }
            if (!store.isDestroyed) {
                store.destroy()
            }
        },
        histories,
        market,
        selectCalls,
        store
    }
}

test.describe('Finance.view.Instrument and Finance.view.Tape', () => {
    let harness,
        panes;

    test.beforeEach(() => {
        harness = createMarketHarness();
        panes   = []
    });

    test.afterEach(() => {
        for (const pane of panes) {
            if (pane && !pane.isDestroyed) {
                pane.destroy()
            }
        }

        harness?.destroy();
        harness = null;
        panes   = []
    });

    test('renders signed header, real USD/UTC SVG trace, and reacts to in-place Company Record mutations', () => {
        const instrument = Neo.create(Instrument, {market: harness.market});
        panes.push(instrument);

        const
            symbolNode = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-symbol'))[0],
            nameNode   = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-name'))[0],
            priceNode  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-price'))[0],
            deltaNode  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-delta'))[0],
            svgNode    = findVdomNodes(instrument.vdom, n => n.tag === 'svg')[0],
            lineNode   = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-line'))[0],
            lastLabel  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-last-label'))[0],
            priorLabel = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-prior-label'))[0],
            xTicks     = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-axis-x'));

        expect(symbolNode.text).toBe('AAPL');
        expect(nameNode.text).toBe('Apple Inc.');
        expect(priceNode.text).toBe('$189.40');
        expect(deltaNode.text).toBe('▲ +$4.40 (+2.38%)');
        expect(deltaNode.cls).toContain('finance-tone-positive');
        expect(svgNode.role).toBe('img');
        expect(svgNode['aria-label']).toContain('AAPL');
        expect(svgNode['aria-label']).toContain('4 observations');
        expect(lineNode.d).not.toContain('NaN');
        expect(lastLabel.text).toBe('$189.40');
        expect(priorLabel.text).toBe('Prev $185.00');
        expect(xTicks.map(t => t.text)).toEqual(['14:30:00', '14:30:15', '14:30:30']);

        // In-place Company Record mutation via store.updateRows must update Instrument even without changing selectedHistory
        harness.store.updateRows([{
            key   : 'AAPL',
            values: {
                change       : 6.25,
                changePercent: 3.38,
                tickDelta    : 1.85,
                value        : 191.25,
                volume       : 12_500_000
            }
        }]);

        const
            updatedPrice = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-price'))[0],
            updatedDelta = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-delta'))[0],
            updatedMeta  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-meta'))[0];

        expect(updatedPrice.text).toBe('$191.25');
        expect(updatedDelta.text).toBe('▲ +$6.25 (+3.38%)');
        expect(updatedMeta.text).toContain('12.5M sh');

        // Negative move flips non-color arrow, sign, and semantic tone
        harness.store.updateRows([{
            key   : 'AAPL',
            values: {
                change       : -3.5,
                changePercent: -1.89,
                tickDelta    : -9.75,
                value        : 181.5
            }
        }]);

        const
            downDelta = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-delta'))[0],
            footer    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-stat'));

        expect(downDelta.text).toBe('▼ −$3.50 (−1.89%)');
        expect(downDelta.cls).toContain('finance-tone-negative');
        expect(footer[1].text).toContain('Down 1.89% vs prior close');
    });

    test('aligns the center X-axis tick with the 50% elapsed-time midpoint for irregular and two-observation histories', () => {
        const instrument = Neo.create(Instrument, {market: harness.market});
        panes.push(instrument);

        // Irregularly spaced observations: index midpoint (T0 + 4s) plots at x = 8.4, while 50% is T0 + 30s
        const irregular = [
            {time: T0,          price: 185.0},
            {time: T0 + 4_000,  price: 186.0},
            {time: T0 + 10_000, price: 187.5},
            {time: T0 + 60_000, price: 189.0}
        ];

        harness.market.setData('selectedHistory', irregular);

        const
            irregularGeometry = instrument.computeChartGeometry(irregular, harness.store.getRow('AAPL')),
            irregularTicks    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-axis-x'));

        expect(irregularGeometry.points[1].x).toBe(8.4);
        expect(irregularGeometry.ticksX[1].x).toBe(50);
        expect(irregularTicks.map(t => t.text)).toEqual(['14:30:00', '14:30:30', '14:31:00']);

        // Two-observation history: center tick must show the halfway time rather than repeating firstT
        harness.market.setData('selectedHistory', [
            {time: T0,          price: 185.0},
            {time: T0 + 30_000, price: 190.0}
        ]);

        const twoPointTicks = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-axis-x'));
        expect(twoPointTicks.map(t => t.text)).toEqual(['14:30:00', '14:30:15', '14:30:30']);

        // Uneven three-point live-like span (00:01:09 .. 00:02:43 -> midpoint 00:01:56, not middle sample 00:01:54)
        const baseLive = Date.UTC(2026, 11, 3, 0, 1, 9);

        harness.market.setData('selectedHistory', [
            {time: baseLive,          price: 185.0},
            {time: baseLive + 45_000, price: 187.0},
            {time: baseLive + 94_000, price: 189.0}
        ]);

        const liveTicks = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-axis-x'));
        expect(liveTicks.map(t => t.text)).toEqual(['00:01:09', '00:01:56', '00:02:43'])
    });

    test('selecting a symbol from Tape updates Instrument history and survives watchlist filter changes', () => {
        const
            instrument = Neo.create(Instrument, {market: harness.market}),
            tape       = Neo.create(Tape, {market: harness.market}),
            filter     = harness.store.getFilter(null, 'finance-search');

        panes.push(instrument, tape);

        // Hide AAPL and NVDA via watchlist filter; active instrument must remain bound
        filter.value = 'microsoft';
        expect(harness.store.getCount()).toBe(1);
        expect(instrument.selectedSymbol).toBe('AAPL');

        // Native DOM click payload from a Tape print row selects NVDA on the root market
        tape.onRowClick({
            path: [
                {cls: ['finance-tape-cell', 'is-symbol']},
                {data: {symbol: 'NVDA'}, tagName: 'BUTTON'}
            ]
        });

        expect(harness.selectCalls).toEqual(['NVDA']);
        expect(instrument.selectedSymbol).toBe('NVDA');

        const
            priceNode    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-price'))[0],
            deltaNode    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-delta'))[0],
            lastLabel    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-last-label'))[0],
            rowsCmp      = tape.getReference('rows'),
            selectedRows = findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('is-selected'));

        expect(priceNode.text).toBe('$862.00');
        expect(deltaNode.text).toBe('▼ −$12.50 (−1.43%)');
        expect(lastLabel.text).toBe('$862.00');
        expect(selectedRows).toHaveLength(2);
        expect(selectedRows.every(row => row.data.symbol === 'NVDA' && row['aria-current'] === 'true')).toBe(true);
        expect(tape.getReference('scope-selected-btn').text).toBe('Selected (NVDA)');
    });

    test('renders honest single-observation, flat, empty, and paused states with Instrument and Tape in agreement', () => {
        const
            instrument = Neo.create(Instrument, {market: harness.market}),
            tape       = Neo.create(Tape, {market: harness.market});

        panes.push(instrument, tape);

        // Single observation: vertical stem + marker dot, no solid line, explicit 1-observation note
        harness.market.setData('selectedHistory', [{time: T0, price: 189.4}]);

        const
            singleStem   = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-single-stem')),
            singleMarker = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-last-marker')),
            singleLine   = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-line')),
            singleNote   = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-chart-note'))[0];

        expect(singleStem).toHaveLength(1);
        expect(singleMarker).toHaveLength(1);
        expect(singleLine).toHaveLength(0);
        expect(singleNote.text).toContain('1 observation ($189.40 at 14:30:00 UTC)');

        // Flat series: solid line with finite coordinates and explicit flat note
        harness.market.selectSymbol('MSFT');

        const
            flatLine = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-chart-line'))[0],
            flatNote = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-chart-note'))[0],
            flatDir  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-delta'))[0];

        expect(flatLine.d).not.toContain('NaN');
        expect(flatNote.text).toBe('Flat at $420.00 across 4 observations.');
        expect(flatDir.text).toBe('▬ $0.00 (0.00%)');

        // Empty history: explicit waiting status instead of broken SVG
        harness.market.setData('selectedHistory', []);
        const emptyNode = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-empty'))[0];
        expect(emptyNode.role).toBe('status');
        expect(findVdomNodes(instrument.vdom, n => n.tag === 'svg')).toHaveLength(0);

        // Pause and resume agree across Instrument and Tape
        harness.market.setData('feedRunning', false);

        const
            pausedBadge  = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-feed'))[0],
            pausedStatus = tape.getReference('status-label').text;

        expect(pausedBadge.cls).toContain('is-paused');
        expect(pausedBadge.text).toBe('❚❚ Paused');
        expect(pausedStatus).toContain('Paused');

        harness.market.setData('feedRunning', true);

        const liveBadge = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-feed'))[0];
        expect(liveBadge.cls).toContain('is-live');
        expect(liveBadge.text).toBe('● Live');
        expect(tape.getReference('status-label').text).toContain('Live');
    });

    test('switches Tape scope explicitly between all-market and selected-symbol without mutating source prints', () => {
        const
            tape    = Neo.create(Tape, {market: harness.market}),
            rowsCmp = tape.getReference('rows');

        panes.push(tape);

        expect(tape.scope).toBe('all');
        expect(tape.getReference('scope-all-btn').pressed).toBe(true);
        expect(tape.getReference('scope-selected-btn').pressed).toBe(false);
        expect(tape.getReference('status-label').text).toBe('All market · 4 prints · Live');

        const allRows = findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('finance-tape-row'));
        expect(allRows).toHaveLength(4);
        expect(allRows[0].data.symbol).toBe('AAPL');
        expect(allRows[0]['aria-label']).toContain('Up +$0.85');
        expect(allRows[1]['aria-label']).toContain('Down −$1.75');
        expect(allRows[2]['aria-label']).toContain('Flat $0.00');

        // Filter to selected symbol (AAPL)
        tape.onScopeSelectedClick();

        expect(tape.scope).toBe('selected');
        expect(tape.getReference('scope-all-btn').pressed).toBe(false);
        expect(tape.getReference('scope-selected-btn').pressed).toBe(true);
        expect(tape.getReference('status-label').text).toBe('Selected: AAPL · 2 prints · Live');

        const aaplRows = findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('finance-tape-row'));
        expect(aaplRows).toHaveLength(2);
        expect(aaplRows.every(row => row.data.symbol === 'AAPL')).toBe(true);
        expect(harness.market.getData('prints')).toHaveLength(4);

        // Select a symbol with zero recent prints in the bounded window
        harness.market.selectSymbol('MSFT');

        const emptySelected = findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('finance-tape-empty'))[0];
        expect(emptySelected.text).toBe('No recent prints for MSFT in the last 4 simulated market events.');

        // Clearing selectedSymbol in selected scope stays empty rather than falling back to all-market prints
        harness.market.selectSymbol(null);
        expect(tape.getVisiblePrints()).toEqual([]);
        expect(tape.getReference('scope-selected-btn').disabled).toBe(true);
    });

    test('keeps root market alive across pane teardown, survives window reparenting, and supports [mergeFrom]', () => {
        const
            instrument = Neo.create(Instrument, {market: harness.market}),
            tape       = Neo.create(Tape, {
                headerConfig : {cls: ['custom-tape-header']},
                rowsConfig   : {cls: ['custom-tape-rows']},
                stateProvider: {parent: harness.market}
            });

        panes.push(instrument, tape);

        // Pane-owned child providers parented to the borrowed root market
        expect(instrument.getStateProvider()).not.toBe(harness.market);
        expect(instrument.getStateProvider().getParent()).toBe(harness.market);
        expect(tape.getStateProvider()).not.toBe(harness.market);
        expect(tape.getStateProvider().getParent()).toBe(harness.market);

        // [mergeFrom] customization preserves base classes while layering consumer hooks
        expect(tape.getReference('header').cls).toContain('finance-tape-header');
        expect(tape.getReference('header').cls).toContain('custom-tape-header');
        expect(tape.getReference('rows').cls).toContain('finance-tape-body');
        expect(tape.getReference('rows').cls).toContain('custom-tape-rows');

        // Tape without direct `market` config still resolves selectSymbol through stateProvider.parent
        tape.onRowClick({path: [{data: {symbol: 'NVDA'}}]});
        expect(harness.selectCalls).toEqual(['NVDA']);

        // Cross-window reparenting keeps bindings live and live set() updates cleanly
        instrument.windowId = 'detached-window-2';
        tape.windowId       = 'detached-window-2';
        tape.set({scope: 'selected', timeZone: 'UTC'});

        harness.market.setData('feedRunning', false);
        expect(instrument.feedRunning).toBe(false);
        expect(tape.feedRunning).toBe(false);

        // Destroying panes destroys only child providers; borrowed root market remains intact
        const
            instrumentProvider = instrument.getStateProvider(),
            tapeProvider       = tape.getStateProvider();

        instrument.destroy();
        tape.destroy();

        expect(instrumentProvider.isDestroyed).toBe(true);
        expect(tapeProvider.isDestroyed).toBe(true);
        expect(harness.market.isDestroyed).toBeFalsy();
        harness.market.setData('feedRunning', true);
        expect(harness.market.getData('feedRunning')).toBe(true);
        expect(harness.market.getData('selectedSymbol')).toBe('NVDA')
    });

    test('integrates live with Finance.view.WorkspaceStateProvider across ticks, selection, pause/resume, and teardown', async () => {
        const
            storeConfig = WorkspaceStateProvider.config.stores.companies,
            market      = Neo.create(WorkspaceStateProvider, {
                component: {getController: () => null},
                stores   : {
                    companies: {
                        ...storeConfig,
                        autoLoad : false,
                        data     : structuredClone(COMPANIES_FIXTURES.slice(0, 4)),
                        listeners: {...storeConfig.listeners},
                        url      : null
                    }
                }
            });

        await expect.poll(() => market.intervalId !== null).toBe(true);
        market.stop();

        const
            instrument = Neo.create(Instrument, {market}),
            tape       = Neo.create(Tape, {market});

        try {
            const
                openingQuote = market.getData('selectedQuote'),
                priceNode    = findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-price'))[0],
                rowsCmp      = tape.getReference('rows'),
                firstRow     = findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('finance-tape-row'))[0],
                otherSymbol  = COMPANIES_FIXTURES.slice(0, 4).find(item => item.symbol !== openingQuote.symbol).symbol;

            expect(instrument.selectedSymbol).toBe(openingQuote.symbol);
            expect(priceNode.text).toBe(`$${openingQuote.value.toFixed(2)}`);
            expect(firstRow.data.symbol).toBe(market.getData('prints')[0].symbol);
            expect(tape.getReference('status-label').text).toBe('All market · 32 prints · Paused');

            // Select a second equity through Tape click delegation
            tape.onRowClick({path: [{data: {symbol: otherSymbol}}]});
            expect(instrument.selectedSymbol).toBe(otherSymbol);
            expect(market.getData('selectedSymbol')).toBe(otherSymbol);

            // Live tick on the real WorkspaceStateProvider updates Tape and keeps Instrument synced
            const prevTopId = market.getData('prints')[0].id;
            market.tick();
            expect(market.getData('prints')[0].id).toBe(prevTopId + 1);
            expect(findVdomNodes(rowsCmp.vdom, n => n.cls?.includes('finance-tape-row'))[0].id).toContain(`__print-${prevTopId + 1}`);

            // Resume & pause propagate to both panes
            market.start();
            expect(findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-feed'))[0].text).toBe('● Live');
            expect(tape.getReference('status-label').text).toBe('All market · 32 prints · Live');

            market.stop();
            expect(findVdomNodes(instrument.vdom, n => n.cls?.includes('finance-instrument-feed'))[0].text).toBe('❚❚ Paused');

            // Destroying panes preserves the root WorkspaceStateProvider
            instrument.destroy();
            tape.destroy();
            expect(market.isDestroyed).toBeFalsy();
            expect(market.getData('selectedSymbol')).toBe(otherSymbol)
        } finally {
            if (!instrument.isDestroyed) {
                instrument.destroy()
            }
            if (!tape.isDestroyed) {
                tape.destroy()
            }
            if (!market.isDestroyed) {
                market.destroy()
            }
        }
    })
});
