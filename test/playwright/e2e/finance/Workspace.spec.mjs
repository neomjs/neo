import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import {expect, test}              from '../../fixtures.mjs';

const route = '/apps/finance/index.html';

test.use({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});

/** @summary Verifies the settled header, body and pane edges in the catalog's overview frame. */
async function expectOverviewFits(page) {
    const watchlist = page.locator('.finance-grid');
    await expect.poll(() => watchlist.evaluate(grid => {
        const headers = [...grid.querySelectorAll('[role="columnheader"]')].map(el => el.getBoundingClientRect()),
              row     = grid.querySelector('.neo-grid-row'),
              bounds  = grid.getBoundingClientRect();
        return headers.length === 3 && ['symbol', 'value', 'changePercent'].every((field, index) => {
            const cell = row?.querySelector(`[data-field="${field}"]`), rect = cell?.getBoundingClientRect();
            return Boolean(cell?.textContent.trim()) && Math.abs(rect.left - headers[index].left) <= 1 &&
                Math.abs(rect.right - headers[index].right) <= 1 && rect.right <= bounds.right + 1
        })
    }), {message: 'Instrument, Price and Day % align to their headers and stay inside the watchlist'}).toBe(true);

    const instrument = page.locator('.finance-instrument');
    await expect.poll(() => instrument.evaluate(pane => {
        const bounds = pane.getBoundingClientRect(), chart = pane.querySelector('.finance-instrument-chart-wrap').getBoundingClientRect(),
              axis   = pane.querySelector('.finance-instrument-x-axis').getBoundingClientRect(),
              footer = pane.querySelector('.finance-instrument-footer').getBoundingClientRect();
        return axis.height > 0 && axis.bottom <= chart.bottom + 1 && footer.top >= axis.bottom &&
            footer.bottom <= bounds.bottom + 1 && pane.scrollHeight <= pane.clientHeight + 1
    }), {message: 'The time axis and range footer fit without scrolling the instrument'}).toBe(true);

    await expect.poll(() => page.locator('.finance-tape').evaluate(tape => {
        const bounds = tape.getBoundingClientRect();
        return [...tape.querySelectorAll('.finance-tape-row')].filter(row => {
            const rect = row.getBoundingClientRect();
            return rect.height > 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom
        }).length
    }), {message: 'At least three complete prints remain in view'}).toBeGreaterThanOrEqual(3)
}

test('the 1280 × 720 market overview fits its columns, chart axes, range and tape on boot and resize', async ({page}) => {
    const catalogSize = {width: 1280, height: 720};
    await page.setViewportSize(catalogSize);
    await page.goto(route + '?theme=neo-theme-blue-slate-dark');
    await expect(page.locator('.finance-instrument-symbol')).toHaveText('AAPL');
    await page.locator('.finance-search input').fill('Tech');
    await page.getByRole('button', {name: 'Stop', exact: true}).click();
    await expect(page.locator('.finance-status')).toContainText('41 of 101 equities · Paused');
    await expectOverviewFits(page);

    await page.setViewportSize({width: 1440, height: 900});
    await expectOverviewFits(page);
    await page.setViewportSize(catalogSize);
    await expectOverviewFits(page)
});

/** @summary Finds the native window action in the dock tab group that owns the named pane. */
function panePopOut(page, paneName) {
    const tab = page.getByRole('tab', {name: paneName, exact: true});
    return page.locator('.neo-dashboard-dock-tabs').filter({has: tab}).getByRole('button', {name: 'pop out', exact: true})
}

/** @summary Uses the focused instrument header to open a real browser window for this desk. */
async function openInstrument(page, context) {
    await page.getByRole('tab', {name: 'Instrument', exact: true}).click();
    const [child] = await Promise.all([
        context.waitForEvent('page'),
        panePopOut(page, 'Instrument').click()
    ]);
    await expect(child.locator('.finance-instrument')).toBeVisible();
    return child
}

/** @summary Captures live object identity at the root and compares it after the same pane changes windows. */
async function readIdentity(worker, {rootId, remember=false}) {
    return worker.evaluate(({rootId, remember}) => {
        const desk   = Neo.get(rootId).down({className: 'Finance.view.Workspace'}),
              market = desk.stateProvider, pane = Neo.get(desk.getPaneDeclaration('instrument').id);
        if (remember) globalThis.financeDeskWitness = {pane, market, store: market.getStore('companies')};
        const saved = globalThis.financeDeskWitness;
        return {
            instrument: market.getData('selectedSymbol'),
            sameMarket: saved.market === pane.market && saved.store === pane.market.getStore('companies'),
            samePane  : saved.pane === pane,
            windowId  : pane.windowId
        }
    }, {rootId, remember})
}

test('a live instrument keeps its identity and new home through a perspective switch, save and native return', async ({browser, context, page}) => {
    await page.goto(route + '?theme=neo-theme-teal-alloy-dark');
    await page.getByRole('gridcell', {name: /^ADBE\b/}).click();
    const rootId = await page.locator('.finance-viewport').getAttribute('id'),
          worker = await attachPageSharedAppWorker({browser, page});
    expect(worker).toBeTruthy();
    try {
        const start = await readIdentity(worker, {rootId, remember: true});
        expect(start).toMatchObject({instrument: 'ADBE', samePane: true, sameMarket: true});
        const tab   = page.getByRole('tab', {name: 'Instrument', exact: true});
        const child = await openInstrument(page, context);
        await expect(child.locator('body')).toHaveClass(/neo-theme-teal-alloy-dark/);
        await expect(child.locator('.finance-workspace')).toHaveCount(0);
        await expect(tab).toHaveCount(0);
        await page.getByRole('gridcell', {name: /^AMD\b/}).click();
        await expect.poll(() => readIdentity(worker, {rootId})).toMatchObject({
            instrument: 'AMD', samePane: true, sameMarket: true, windowId: expect.not.stringMatching('^' + start.windowId + '$')
        });
        await expect(child.locator('.finance-instrument')).toContainText('AMD');
        await page.getByRole('button', {name: 'Instrument research', exact: true}).click();
        await page.getByRole('button', {name: 'Save layout', exact: true}).click();
        await expect(page.getByText('Layout saved', {exact: true})).toBeVisible();
        await page.getByRole('button', {name: 'Market overview', exact: true}).click();
        await page.getByRole('button', {name: 'My layout', exact: true}).click();
        await expect(page.getByText('Layout restored', {exact: true})).toBeVisible();
        await expect(tab).toHaveCount(0);
        await child.close({runBeforeUnload: true});
        await expect(tab).toBeVisible();
        await expect.poll(() => readIdentity(worker, {rootId})).toEqual({...start, instrument: 'AMD'})
    } finally {await worker.close()}
    await page.reload();
    await page.getByRole('button', {name: 'My layout', exact: true}).click();
    await expect(page.getByText('Layout restored', {exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Instrument research', exact: true})).toHaveAttribute('aria-pressed', 'true')
});

test('a reload of the desk keeps a detached watchlist on its market, in both directions', async ({context, page}) => {
    await page.goto(route + '?theme=neo-theme-teal-alloy-dark');

    const search = page.locator('.finance-search input'), tab = page.getByRole('tab', {name: 'Watchlist', exact: true});
    await search.fill('Information');
    await tab.click();

    const [list] = await Promise.all([context.waitForEvent('page'), panePopOut(page, 'Watchlist').click()]),
          prices = () => list.locator('.finance-grid [data-field="value"]').allTextContents();
    await expect(list.locator('.finance-grid .neo-grid-row').first()).toBeVisible();

    await page.reload();

    await expect(search, 'the desk comes back as it was').toHaveValue('Information');
    await expect(tab).toHaveCount(0);

    const before = await prices();
    await expect.poll(prices, 'prices keep moving in the detached watchlist').not.toEqual(before);

    await list.getByRole('gridcell', {name: /^AMD\b/}).click();
    await expect(page.locator('.finance-instrument-symbol')).toHaveText('AMD');

    await page.getByRole('button', {name: 'Stop', exact: true}).click();
    await expect(page.locator('.finance-status')).toContainText('Paused');
    const print  = page.locator('.finance-tape-row:not([data-symbol="AMD"])').first(),
          symbol = await print.getAttribute('data-symbol');
    await print.press('Enter');
    await expect(page.locator('.finance-instrument-symbol')).toHaveText(symbol);
    // Narrow by company name so short tickers like ON (78 matches) still mount their selected row.
    await search.fill(await page.locator('.finance-instrument-name').textContent());
    await expect(list.locator('.finance-grid .neo-grid-row.neo-selected strong')).toHaveText(symbol);

    await page.getByRole('button', {name: 'Theme: Teal Alloy Dark', exact: true}).click();
    await page.locator('.neo-themeswitcher-menu:visible').getByText('Teal Alloy Light', {exact: true}).click();
    await expect(page.locator('body')).toHaveClass(/neo-theme-teal-alloy-light/);
    await expect(list.locator('body')).toHaveClass(/neo-theme-teal-alloy-light/);

    await list.close({runBeforeUnload: true});
    await expect(tab).toBeVisible()
});

test('a real tab drag opens a native instrument and a refused popup keeps the pane usable', async ({context, page}) => {
    await page.goto(route);
    const tab = page.getByRole('tab', {name: 'Instrument', exact: true});
    await expect(tab).toBeVisible();
    const rect = await tab.boundingBox(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 18, y + 3, {steps: 5});
    const [child] = await Promise.all([context.waitForEvent('page'), page.mouse.move(x + 26, 3, {steps: 14})]);
    await page.mouse.up();
    await expect(child.locator('.finance-instrument')).toBeVisible();
    await expect(tab).toHaveCount(0);
    await child.close({runBeforeUnload: true});
    await expect(tab).toBeVisible();
    await page.evaluate(() => {window.open = () => null});
    await tab.click();
    await panePopOut(page, 'Instrument').click();
    await expect(page.getByText('Window unavailable.', {exact: false})).toBeVisible();
    await expect(page.locator('.finance-instrument')).toBeVisible();
    expect(context.pages()).toHaveLength(1)
});

test('a saved personal layout restores the trader’s splitter position', async ({page}) => {
    await page.goto(route);
    const watchlist = page.locator('.finance-grid'), splitter = page.locator('.neo-dashboard-dock-splitter-horizontal').first();
    await expect(watchlist).toBeVisible();
    const before = (await watchlist.boundingBox()).width, rect = await splitter.boundingBox(),
          x      = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 95, y, {steps: 12});
    await page.mouse.up();
    await expect.poll(async () => (await watchlist.boundingBox()).width).toBeGreaterThan(before + 60);
    const personal = (await watchlist.boundingBox()).width;
    await page.getByRole('button', {name: 'Save layout', exact: true}).click();
    await expect(page.getByText('Layout saved', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Instrument research', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Instrument research', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await watchlist.boundingBox()).width).toBeLessThan(before);
    await expect.poll(() => watchlist.evaluate(el => {
        const row = el.querySelector('.neo-grid-row'), cell = row?.querySelector('[data-field="changePercent"]');
        return Boolean(cell?.textContent.trim()) && cell.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1
    })).toBe(true);
    await page.getByRole('button', {name: 'My layout', exact: true}).click();
    await expect.poll(async () => Math.abs((await watchlist.boundingBox()).width - personal)).toBeLessThan(3)
});

test('a compact desk opens on its instrument and keeps the watchlist, tape and layout controls reachable', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route + '?theme=neo-theme-maryam-light');
    await expect(page.locator('.finance-instrument')).toBeVisible();
    await page.getByRole('tab', {name: 'Watchlist', exact: true}).click();
    await page.locator('.finance-search input').fill('Nvidia');
    await page.getByRole('gridcell', {name: /^NVDA\b/}).click();
    await page.getByRole('tab', {name: 'Instrument', exact: true}).click();
    await expect(page.locator('.finance-instrument')).toContainText('NVDA');
    await page.getByRole('tab', {name: 'Time & sales', exact: true}).click();
    await expect(page.locator('.finance-tape')).toBeVisible();
    for (const name of ['Market overview', 'Instrument research', 'Save layout', 'My layout']) {
        await expect(page.getByRole('button', {name, exact: true})).toBeInViewport()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391)
});

test('two root desks keep their own selection, pause state and appearance', async ({context, page}) => {
    await page.goto(route + '?theme=neo-theme-sophie-dark');
    await page.getByRole('gridcell', {name: /^ADBE\b/}).click();
    await page.getByRole('button', {name: 'Stop', exact: true}).click();
    const second = await context.newPage();
    await second.goto(route + '?theme=neo-theme-euclid-light');
    await expect(second.locator('.finance-instrument')).toContainText('AAPL');
    await expect(second.getByRole('button', {name: 'Stop', exact: true})).toBeEnabled();
    await second.getByRole('gridcell', {name: /^AMD\b/}).click();
    await expect(page.locator('.finance-instrument')).toContainText('ADBE');
    await expect(page.locator('.finance-status')).toContainText('Paused');
    await expect(page.locator('body')).toHaveClass(/neo-theme-sophie-dark/);
    await expect(second.locator('body')).toHaveClass(/neo-theme-euclid-light/);
    const [firstWindow] = await Promise.all([
        context.waitForEvent('page'), page.getByRole('button', {name: 'Open chart window', exact: true}).click()
    ]);
    await expect(panePopOut(second, 'Watchlist')).toHaveCount(1);
    const secondWindow = await openInstrument(second, context);
    await expect(firstWindow.locator('.finance-instrument')).toContainText('ADBE');
    await expect(secondWindow.locator('.finance-instrument')).toContainText('AMD');
    await expect(firstWindow.locator('body')).toHaveClass(/neo-theme-sophie-dark/);
    await expect(secondWindow.locator('body')).toHaveClass(/neo-theme-euclid-light/);
    await firstWindow.close({runBeforeUnload: true});
    await secondWindow.close({runBeforeUnload: true});
    await second.close()
});

test('selecting a trade on the tape follows its symbol through chart and watchlist', async ({browser, page}) => {
    await page.goto(route);
    await page.getByRole('button', {name: 'Stop', exact: true}).click();
    await expect(page.locator('.finance-status')).toContainText('101 of 101 equities · Paused');
    await expect(page.locator('.finance-instrument-symbol')).toHaveText('AAPL');

    const symbol = 'ON', rootId = await page.locator('.finance-viewport').getAttribute('id'),
          worker = await attachPageSharedAppWorker({browser, page});
    expect(worker).toBeTruthy();
    try {
        // Fix the input to the journey without changing selection. At 40 ms per tick, the opening
        // Onsemi print can rotate out before the desk pauses on a slow runner.
        await worker.evaluate(({rootId, symbol}) => {
            const market = Neo.get(rootId).down({className: 'Finance.view.Workspace'}).stateProvider,
                  quote  = market.getStore('companies').getRow(symbol),
                  print  = market.recordTick({previousVolume: quote.volume - 1, quote, symbol, time: Date.now()});
            market.setData('prints', [print, ...market.getData('prints').slice(0, -1)])
        }, {rootId, symbol})
    } finally {await worker.close()}

    const print  = page.locator(`.finance-tape-row[data-symbol="${symbol}"]`).first(),
          search = page.locator('.finance-search input');
    await print.focus();
    await print.press('Enter');
    await expect(page.locator('.finance-instrument-symbol')).toHaveText(symbol);
    await search.fill(symbol);
    await expect(page.locator('.finance-status')).toContainText('78 of 101 equities · Paused');
    // Narrow the real watchlist so the virtual grid mounts Onsemi's already-selected row.
    await search.fill('Onsemi');
    await expect(page.locator('.finance-grid .neo-grid-row.neo-selected strong')).toHaveText(symbol)
});
