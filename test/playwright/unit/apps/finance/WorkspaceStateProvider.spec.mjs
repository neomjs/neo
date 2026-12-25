import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'FinanceMarketTest'}});

import {expect, test}            from '@playwright/test';
import {readFileSync}            from 'node:fs';
import Neo                       from '../../../../../src/Neo.mjs';
import * as core                 from '../../../../../src/core/_export.mjs';
import {nextQuote, openingQuote} from '../../../../../apps/finance/store/quote.mjs';
import GridContainer             from '../../../../../apps/finance/view/GridContainer.mjs';
import Market                    from '../../../../../apps/finance/view/WorkspaceStateProvider.mjs';

const fixtures = JSON.parse(readFileSync(new URL('../../../../../apps/finance/resources/data/companies.json', import.meta.url)));

/** @summary Boots the real market through the Companies store load event and freezes its opening session. */
async function openMarket(data=fixtures) {
    const config = Market.config.stores.companies,
          market = Neo.create(Market, {
              component: {getController: () => null},
              stores   : {companies: {...config, listeners: {...config.listeners}, autoLoad: false, data: structuredClone(data), url: null}}
          });
    await expect.poll(() => market.intervalId !== null).toBe(true);
    market.stop();
    return market
}

test('opening quotes and prints are reproducible and both day and tick moves use the actual price', async () => {
    const seed = openingQuote('AAPL', 10);
    expect(seed).toEqual(openingQuote('AAPL', 10));
    expect(seed.value).toBeGreaterThanOrEqual(45);
    expect(seed.volume).toBeGreaterThanOrEqual(2400000);
    expect(nextQuote({priorClose: 10, value: 6.2, volume: 1000}, -4)).toMatchObject({
        value: 5, change: -5, changePercent: -50, tickDelta: -1.2, volume: 16000
    });
    expect(nextQuote({priorClose: 10, value: 20, volume: 0}, -1)).toMatchObject({change: 9, tickDelta: -1});
    expect(GridContainer.config.columns.find(col => col.dataField === 'value').compareField).toBe('tickDelta');

    const market = await openMarket();
    try {
        const quote  = market.getData('selectedQuote'), history = market.getData('selectedHistory'),
              prints = market.getData('prints'), last = prints[0];
        expect(quote.symbol).toBe('AAPL');
        expect(quote.value).toBe(history.at(-1).price);
        expect(quote.change).toBeCloseTo(quote.value - quote.priorClose, 2);
        expect(prints).toHaveLength(32);
        expect(prints[1].id).toBe(last.id - 1);
        expect(market.getStore('companies').getRow(last.symbol).value).toBe(last.price);
        expect(history.map(point => point.time)).toEqual(history.map(point => point.time).sort((a,b) => a-b))
    } finally {market.destroy()}
});

test('watchlist filters, even an empty result, preserve the selected equity and the live market', async () => {
    const market = await openMarket(), store = market.getStore('companies'),
          filter = store.getFilter(null, 'finance-search');
    try {
        expect(market.getData('totalCount')).toBe(fixtures.length);
        filter.value = 'nvidia';
        expect(store.items.map(row => row.symbol)).toEqual(['NVDA']);
        market.selectSymbol('NVDA');
        filter.value = 'no such symbol';
        expect(store.count).toBe(0);
        expect(market.getData('visibleCount')).toBe(0);
        const before = market.getData('prints')[0].id;
        market.tick();
        const print = market.getData('prints')[0];
        expect(print.id).toBe(before + 1);
        expect(market.getData('selectedSymbol')).toBe('NVDA');
        filter.value = '';
        expect(market.getData('visibleCount')).toBe(fixtures.length);
        expect(store.get(print.symbol).value).toBe(print.price);
        store.sort({property: 'name', direction: 'DESC'});
        expect(market.intervalId).toBeNull();
        expect(market.getData('prints')[0].id).toBe(print.id)
    } finally {market.destroy()}
});

test('same-symbol prints stay distinct and bounded, with one timer per independent root', async () => {
    const data = fixtures.filter(row => row.symbol === 'AAPL'),
          a    = await openMarket(data), b = await openMarket(data);
    try {
        const other = b.getData('prints')[0].id;
        for (let i=0; i<90; i++) a.tick();
        const prints = a.getData('prints');
        expect(prints).toHaveLength(32);
        expect(new Set(prints.map(print => print.id)).size).toBe(32);
        expect(a.getData('selectedHistory')).toHaveLength(64);
        expect(a.getData('selectedHistory').at(-1).price).toBe(prints[0].price);
        expect(a.getData('selectedQuote').value).toBe(prints[0].price);
        expect(b.getData('prints')[0].id).toBe(other);
        a.start();
        const timer = a.intervalId;
        a.start();
        expect(a.intervalId).toBe(timer);
        await expect.poll(() => a.getData('prints')[0].id).toBeGreaterThan(prints[0].id);
        a.stop();
        const paused = a.getData('prints')[0].id;
        b.start();
        await expect.poll(() => b.getData('prints')[0].id).toBeGreaterThan(other + 1);
        expect(a.getData('prints')[0].id).toBe(paused)
    } finally {
        a.start();
        const timer = a.intervalId, cleared = [], clear = globalThis.clearInterval;
        globalThis.clearInterval = id => { cleared.push(id); clear(id) };
        try {a.destroy()} finally {globalThis.clearInterval = clear; b.destroy()}
        expect(cleared).toContain(timer)
    }
});
