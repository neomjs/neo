import {test, expect} from '../../fixtures.mjs';

test.use({viewport: {width: 1400, height: 850}});

const rows = [
    {id: 101, state: 'open', title: 'Falcon', summary: 'retry waits', area: 'grid'},
    {id: 102, state: 'closed', title: 'Falcon', summary: 'retry needs', area: 'grid'},
    {id: 103, state: 'open', title: 'falcon retry', summary: 'stale note', area: 'Store'},
    {id: 104, state: 'open', title: 'Worker', summary: 'Falcon retry', area: 'Store'},
    {id: 105, state: 'open', title: 'Queue', summary: 'ordinary work', area: 'grid'}
].map(row => ({type: 'Bug', author: 'fixture', created: '2026-01-01T00:00:00Z', comments: 0, ...row}));

/** @summary Binds the page's own worker and discovers the grid's live toolbar/Store identities. */
async function open(page, neuralLink, bigData=false) {
    await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}));
    // The issues example loads its rows from another host
    await page.route('**/resources_pub/data/neo_issues.json*', route => route.fulfill({
        json: [...rows, {...rows[4], id: 106, title: 'Header menus count values'}]
    }));
    await page.goto(`/examples/grid/${bigData ? 'bigData' : 'issues'}/index.html`);
    const app = await neuralLink.connectToApp(`Neo.examples.grid.${bigData ? 'bigData' : 'issues'}`);
    let grid;
    await expect.poll(async () => {
        [grid] = await app.queryComponent({className: bigData ? 'Neo.examples.grid.bigData.GridContainer' : 'Neo.grid.Container'}, ['id']);
        return Boolean(grid)
    }).toBe(true);
    const props = await app.getComponent(grid.id, ['store.id', 'searchToolbar.id']);
    await expect.poll(async () => (await app.getComponent(props['store.id'], ['count'])).count).toBeGreaterThan(0);
    return {app, gridId: grid.id, storeId: props['store.id'], toolbarId: props['searchToolbar.id']}
}

/** @summary Reads the actual filtered records rather than the virtualized row pool. */
async function ids(state) {
    const items = await state.app.callMethod(state.storeId, 'getRange', [0, 100]);
    return items.map(item => item.id).sort((a, b) => a - b)
}

/** @summary The overlay follows the actual row viewport, including chrome that changes height at runtime. */
async function expectScrollbarBounds(page, gridId) {
    await expect.poll(() => page.locator(`#${gridId}`).evaluate(grid => {
        const view = grid.querySelector('.neo-grid-view').getBoundingClientRect(),
              bar  = grid.querySelector('.neo-grid-vertical-scrollbar').getBoundingClientRect();
        return Math.max(Math.abs(view.top - bar.top), Math.abs(view.bottom - bar.bottom))
    })).toBeLessThanOrEqual(1)
}

test('showcase searches Title and Summary, scopes, and clears only grid-owned predicates', async ({page, neuralLink}, testInfo) => {
    const state   = await open(page, neuralLink), {app, gridId, toolbarId} = state;
    const toolbar = page.locator(`#${toolbarId}`), input = toolbar.locator('input'),
          initialCount = (await app.getComponent(state.storeId, ['count'])).count;
    await expect(toolbar.getByRole('button', {name: 'Grid columns', exact: true})).toBeVisible();
    await expect(toolbar.getByRole('button', {name: 'Clear filters', exact: true})).toBeHidden();
    await input.fill('header menus');
    await expect.poll(async () => (await app.getComponent(state.storeId, ['count'])).count).toBeLessThan(initialCount);
    expect((await app.getComponent(state.storeId, ['count'])).count).toBeGreaterThan(0);
    await expect(input).toHaveValue('header menus');
    await expect(toolbar.locator('.neo-grid-filter-summary')).toBeHidden();
    await expect(toolbar.getByRole('button', {name: 'Remove search', exact: true})).toHaveCount(0);
    await expect(toolbar.getByRole('button', {name: 'Clear filters', exact: true})).toBeHidden();
    await page.screenshot({path: testInfo.outputPath('real-showcase-search.png')});
    await toolbar.locator('.neo-trigger-clear').click();
    await expect(input).toHaveValue('');
    await expect.poll(async () => (await app.getComponent(state.storeId, ['count'])).count).toBe(initialCount);
    await app.setProperties(state.storeId, {
        data   : rows,
        filters: [{property: 'state', operator: '===', value: 'open'}]
    });
    await expect(input).toBeVisible();
    await input.fill('Falcon retry');
    await expect.poll(() => ids(state)).toEqual([101, 103, 104]);
    await expect(toolbar).toContainText('Application restriction: State');
    await toolbar.getByRole('button', {name: 'Match case', exact: true}).click();
    await expect.poll(() => ids(state)).toEqual([101, 104]);
    await toolbar.getByRole('button', {name: 'Grid columns', exact: true}).click();
    const scopeMenu = page.getByRole('listbox', {name: 'Grid columns', exact: true});
    await expect(scopeMenu.getByRole('option', {name: 'Grid columns', exact: true})).toHaveAttribute('aria-selected', 'true');
    await expect(scopeMenu).toContainText('All record fields includes values outside this grid');
    await expect(scopeMenu.locator('.neo-list-item').filter({hasText: /^Opened \(not searchable\)$/})).toHaveClass(/neo-disabled/);
    const scopeState = await app.getComponent(await scopeMenu.getAttribute('id'), ['items']);
    expect(scopeState.items.find(item => item.id === 'field:created')).toMatchObject({
        text: 'Opened (not searchable)', disabled: true
    });
    await scopeMenu.getByText('Title', {exact: true}).click();
    await expect.poll(() => app.callMethod(toolbarId, 'getSearchFields')).toEqual(['title']);
    await expect.poll(() => ids(state)).toEqual([]);
    await toolbar.getByRole('button', {name: 'Match case', exact: true}).click();
    await expect.poll(() => ids(state)).toEqual([103]);
    await app.setProperties(state.storeId, {filters: [
        {property: 'state', operator: '===', value: 'open'},
        {property: 'area', operator: 'typedIncluded', value: ['Store'], ownerRole: 'header-picker'},
        {property: 'title', operator: 'like', value: 'falcon', ownerRole: 'header-inline'}]});
    await app.callMethod(toolbarId, 'writeSearch', [{value: 'Falcon retry', fields: ['title']}]);
    await expect.poll(() => ids(state)).toEqual([103]);
    await toolbar.getByRole('button', {name: 'Clear filters', exact: true}).click();
    await expect.poll(() => ids(state)).toEqual([101, 103, 104, 105]);
    expect((await app.getComponent(state.storeId, ['filters'])).filters).toHaveLength(1);
    await expect(input).toHaveValue('');
    await expect(toolbar).toContainText('Application restriction: State');
    await testInfo.attach('search-showcase.png', {body: await page.screenshot(), contentType: 'image/png'})
});

test('two Issues grids share filtered records while only one hides Type', async ({page, neuralLink}) => {
    const state  = await open(page, neuralLink), {app, gridId, storeId, toolbarId} = state,
          worker = page.workers().find(item => item.url().includes('/worker/App'));
    const otherId = await worker.evaluate(id => {
        const grid = Neo.get(id);
        return grid.parent.add({module: grid.constructor, columns: grid.originalConfig.columns, store: grid.store,
            columnMenu: true, flex: 1}).id
    }, gridId);
    const {['columns.id']: columnsId} = await app.getComponent(gridId, ['columns.id']),
          type                        = await app.callMethod(columnsId, 'get', ['type']),
          typeCells                   = id => page.locator(`#${id} .neo-grid-cell[data-field="type"]:visible`);
    await app.setProperties(storeId, {data: rows.map(row => ({...row, type: row.id === 101 ? 'Bug' : 'Feature'})),
        filters: [{property: 'type', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Bug']}]});
    await app.callMethod(toolbarId, 'writeSearch', [{fields: ['title'], value: 'Falcon'}]);
    await expect.poll(() => ids(state)).toEqual([101]);
    expect((await app.getComponent(otherId, ['store.id']))['store.id']).toBe(storeId);
    await app.setProperties(type.id, {hidden: true});
    await expect(page.locator(`#${gridId}`).getByRole('columnheader', {name: 'Type', exact: true})).toHaveCount(0);
    await expect(typeCells(gridId)).toHaveCount(0);
    await expect(typeCells(otherId).first()).toHaveText('Bug');
    expect(await app.callMethod(toolbarId, 'getSearchFields')).toEqual(['title']);
    await expect.poll(() => ids(state)).toEqual([101]);
    await app.setProperties(type.id, {hidden: false});
    await expect(typeCells(gridId).first()).toHaveText('Bug');
    await page.locator(`#${toolbarId}`).getByRole('button', {name: 'Clear filters', exact: true}).click();
    await expect.poll(() => ids(state)).toEqual(rows.map(row => row.id))
});

test('narrow toolbar keeps every summary and reset reachable', async ({page, neuralLink}, testInfo) => {
    const {app, gridId, toolbarId, storeId} = await open(page, neuralLink);
    await app.setProperties(storeId, {
        data   : [{...rows[0], title: 'a long searchable title'}],
        filters: [{property: 'state', value: 'open'}, {property: 'title', value: 'long', ownerRole: 'header-inline'}]
    });
    await app.setProperties(gridId, {width: 320, flex: 'none'});
    const toolbar = page.locator(`#${toolbarId}`);
    const input   = toolbar.locator('input');
    await input.fill('searchable title');
    await expect(input).toHaveValue('searchable title');
    await expect(toolbar.getByRole('button', {name: 'Remove search', exact: true})).toHaveCount(0);
    await expect(toolbar.getByRole('button', {name: 'Remove Title filter', exact: true})).toBeVisible();
    await expect(toolbar).toContainText('Application restriction');
    await expect(toolbar.getByRole('button', {name: 'Clear filters', exact: true})).toBeVisible();
    await toolbar.getByRole('button', {name: 'Grid columns', exact: true}).click();
    const menu = page.locator('.neo-grid-search-scope-menu').filter({visible: true});
    await expect(menu).toBeVisible();
    await expect.poll(async () => {
        const menuBox = await menu.boundingBox(), gridBox = await page.locator(`#${gridId}`).boundingBox();
        return menuBox && menuBox.x >= gridBox.x - 1 && menuBox.y >= gridBox.y - 1 &&
            menuBox.x + menuBox.width <= gridBox.x + gridBox.width + 1 &&
            menuBox.y + menuBox.height <= gridBox.y + gridBox.height + 1
    }).toBe(true);
    await testInfo.attach('search-narrow-scope.png', {body: await page.screenshot(), contentType: 'image/png'});
    await menu.getByText('All record fields', {exact: true}).click();
    await expect(toolbar.getByRole('button', {name: 'All record fields', exact: true})).toBeVisible();
    await expectScrollbarBounds(page, gridId);
    await expect.poll(async () => toolbar.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return [...el.querySelectorAll('button')].filter(button => button.getBoundingClientRect().bottom > bounds.bottom + 1)
            .map(button => ({text: button.textContent, bottom: button.getBoundingClientRect().bottom, toolbarBottom: bounds.bottom}))
    })).toEqual([]);
    const geometry = await toolbar.evaluate(el => ({client: el.clientWidth, scroll: el.scrollWidth,
        children: [...el.querySelectorAll('button')].map(button => ({width: button.getBoundingClientRect().width,
            right: button.getBoundingClientRect().right - el.getBoundingClientRect().left}))}));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
    expect(geometry.children.every(button => button.width > 0 && button.right <= geometry.client + 1)).toBe(true);
    await testInfo.attach('search-narrow.png', {body: await toolbar.screenshot(), contentType: 'image/png'})
});

test('optional toolbar is absent by default and records 100k-row typing response', async ({page, neuralLink}, testInfo) => {
    const state = await open(page, neuralLink, true), {app, gridId, storeId} = state;
    expect(state.toolbarId).toBeFalsy();
    await expect(page.locator('.neo-grid-search-toolbar')).toHaveCount(0);
    await app.setProperties(storeId, {amountRows: 100000});
    await expect.poll(async () => (await app.getComponent(storeId, ['count'])).count).toBe(100000);
    await app.setProperties(gridId, {searchToolbar: {}});
    state.toolbarId = (await app.getComponent(gridId, ['searchToolbar.id']))['searchToolbar.id'];
    const input = page.locator(`#${state.toolbarId} input`), samples = [];
    await expect(input).toBeVisible();
    await expectScrollbarBounds(page, gridId);
    let value = '';
    for (const character of 'Amanda') {
        value += character;
        const start = performance.now();
        await input.press(character);
        const inputMs = performance.now() - start;
        await expect.poll(async () => (await app.callMethod(state.toolbarId, 'getSearchFilter'))?.value).toBe(value);
        await expect.poll(async () => (await app.getComponent(storeId, ['count'])).count).toBeLessThan(100000);
        const workerResponseMs = performance.now() - start;
        await expect.poll(async () => {
            const texts = await page.locator(`#${gridId} .neo-grid-row`).allTextContents();
            return texts.length > 0 && texts.every(text => text.toLowerCase().includes(value.toLowerCase()))
        }).toBe(true);
        samples.push({value, inputMs, workerResponseMs, rowResponseMs: performance.now() - start,
            count: (await app.getComponent(storeId, ['count'])).count})
    }
    expect(samples.at(-1).count).toBeGreaterThan(0);
    await expectScrollbarBounds(page, gridId);
    await input.fill('');
    await expect.poll(async () => (await app.getComponent(storeId, ['count'])).count).toBe(100000);
    await expectScrollbarBounds(page, gridId);
    await app.setProperties(gridId, {searchToolbar: null});
    await expect(page.locator('.neo-grid-search-toolbar')).toHaveCount(0);
    await expectScrollbarBounds(page, gridId);
    await testInfo.attach('search-100k-latency.json', {body: Buffer.from(JSON.stringify({rows: 100000, samples})), contentType: 'application/json'})
});
