import {attachPageSharedAppWorker}  from '../../sharedWorkerAppWorker.mjs';
import {expect, readWorkerId, test} from '../../fixtures.mjs';
import {activeLaunchArgs}           from '../utils/gpuIntent.mjs';

const
    MATRIX = 'Workstation.view.ScalePane',
    TOOLS  = ['get_component_tree', 'inspect_store', 'list_stores', 'query_component'];

// Keep the experimental API local to this spec. Use the browser's own registry and the shipping read-only boot.
test.use({
    launchOptions: {ignoreDefaultArgs: ['--disable-back-forward-cache'], args: [...activeLaunchArgs(), '--enable-blink-features=WebMCP']},
    viewport     : {width: 1600, height: 960}
});

/**
 * @summary Wait for this document's complete reader set and identify its independently mounted viewport.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function identify(page, names=TOOLS) {
    await expect.poll(() => page.evaluate(async () =>
        (await document.modelContext.getTools()).map(tool => tool.name).sort()
    ), {message: 'the complete opted-in tool set is available', timeout: 15000}).toEqual(names);

    return {
        rootId  : await page.locator('.neo-viewport').getAttribute('id'),
        windowId: await page.evaluate(() => Neo.worker.Manager.windowId)
    }
}

/**
 * @summary Ask the browser to invoke a tool from this document and measure its actual wire result.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 * @param {Object} [input]
 * @returns {Promise<Object>}
 */
async function read(page, name, input = {}) {
    const text = await page.evaluate(async ({name, input}) => {
        const api  = document.modelContext,
              tool = (await api.getTools()).find(entry => entry.name === name);

        return api.executeTool(tool, input)
    }, {name, input});

    expect(text.length, name).toBeLessThanOrEqual(1500);
    return JSON.parse(text)
}

/**
 * @summary Locate the Matrix through the registry and verify its live Store and painted grid in this window.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function openMatrix(page, names=TOOLS) {
    await page.goto('/apps/workstation/index.html');
    const header = page.locator('.neo-tab-header-toolbar').filter({hasText: '100k Matrix'}).first();

    await header.getByText('100k Matrix', {exact: true}).click();
    await expect(page.locator('.workstation-scale-pane')).toBeVisible();

    const owner   = await identify(page, names),
          listing = await read(page, 'list_stores'),
          stores  = listing.stores.filter(store => store.count === 100000),
          pane    = await read(page, 'query_component', {selector: {className: MATRIX}});

    expect(listing).toMatchObject(owner);
    expect(stores).toMatchObject([{...owner, isLoaded: true}]);
    expect(pane.components).toMatchObject([{...owner, className: MATRIX}]);
    const id = pane.components[0].id;

    await expect(page.locator('.workstation-scale-pane')).toHaveAttribute('id', id);
    return {header, id, owner, storeId: stores[0].id}
}

test('a Matrix read follows its pane into a pop-out and stays private to its Workstation', async ({context, page}) => {
    let webMcp = 'read';

    await context.route('**/apps/workstation/neo-config.json*', async route => {
        const response = await route.fetch();

        await route.fulfill({response, json: {...await response.json(), useAiClient: false, webMcp}})
    });

    const {header, id, owner, storeId} = await openMatrix(page),
          worker                       = await readWorkerId(page, 15000),
          input                        = {storeId, limit: 10},
          before                       = await read(page, 'inspect_store', input);

    expect(worker).toBeTruthy();
    expect(before).toMatchObject({...owner, storeId, count: 100000, offset: 0, truncated: true});
    expect(before.items.length).toBeGreaterThan(0);
    expect(before.items.length).toBeLessThan(input.limit);
    expect(before.items[0]).toMatchObject({id: 1, name: 'Atlas 000001'});

    // Both roots run the same application on the same worker. Prove the second can read its own Matrix.
    const other = await context.newPage(),
          peer  = await openMatrix(other);

    expect(await readWorkerId(other, 15000)).toBe(worker);
    expect(peer.owner.rootId).not.toBe(owner.rootId);
    expect(peer.storeId).not.toBe(storeId);
    expect(await read(other, 'inspect_store', {storeId: peer.storeId, limit: 1}))
        .toMatchObject({...peer.owner, count: 100000, storeId: peer.storeId});
    expect(await read(other, 'inspect_store', input)).toEqual({error: 'Unavailable'});

    await page.bringToFront();
    const opening = page.waitForEvent('popup');
    await header.locator('.neo-toolbar-action:has(span[class*="window-restore"])').first().click();
    const popup = await opening;

    try {
        await expect(popup.locator('.workstation-scale-pane')).toHaveAttribute('id', id, {timeout: 30000});
        await expect(page.locator('.workstation-scale-pane')).toHaveCount(0);
        const target = await identify(popup);

        expect(await readWorkerId(popup, 15000)).toBe(worker);
        expect(target.windowId).not.toBe(owner.windowId);
        expect(target.rootId).not.toBe(owner.rootId);
        await expect.poll(async () => (await read(page, 'list_stores')).stores?.find(store => store.id === storeId),
            {message: 'the original reader resolves the new presentation', timeout: 15000}
        ).toMatchObject({...target, count: 100000});

        const moved = await read(page, 'inspect_store', input),
              tree  = {rootId: id, depth: 1};

        expect(moved).toEqual({...before, ...target});
        expect(await read(popup, 'inspect_store', input)).toEqual(moved);
        expect(await read(page, 'get_component_tree', tree)).toMatchObject({
            ...target, sourceRootId: owner.rootId, sourceWindowId: owner.windowId, startId: id,
            nodes: [{id, className: MATRIX, parentId: null}]
        });
        expect(await read(other, 'get_component_tree', tree)).toEqual({error: 'Unavailable'});
        expect(await read(other, 'inspect_store', input)).toEqual({error: 'Unavailable'});
        expect(await read(popup, 'inspect_store', {storeId: peer.storeId})).toEqual({error: 'Unavailable'});

        // A warm reload keeps the pane alive. Its new document chooses whether to share it.
        webMcp = false;
        await popup.reload();
        await expect(popup.locator('.workstation-scale-pane')).toHaveAttribute('id', id, {timeout: 30000});
        await expect(popup.locator('.workstation-scale-pane')).toBeVisible();
        expect(await readWorkerId(popup, 15000)).toBe(worker);
        expect(await popup.evaluate(() => Neo.worker.Manager.windowId)).not.toBe(target.windowId);
        expect(await popup.evaluate(async () => (await document.modelContext.getTools()).map(tool => tool.name))).toEqual([]);
        expect((await read(page, 'list_stores')).stores.map(store => store.id)).not.toContain(storeId);
        expect(await read(page, 'inspect_store', input)).toEqual({error: 'Unavailable'});
        expect(await read(page, 'get_component_tree', tree)).toEqual({error: 'Unavailable'});
        expect((await read(other, 'list_stores')).stores.map(store => store.id)).toContain(peer.storeId)
    } finally {
        await popup.close();
        await other.close()
    }
});

const WRITES = [...TOOLS, 'create_instance', 'remove_component', 'set_instance_properties', 'undo', 'redo'].sort();

async function prepare({browser, context, page}) {
    const options = {appPath: 'test/playwright/e2e/workstation/browserEditApp.mjs', useAiClient: false, webMcp: 'write'};
    await context.route('**/apps/workstation/neo-config.json*', async route => {
        const response = await route.fetch();
        await route.fulfill({response, json: {...await response.json(), ...options}})
    });
    const matrix = await openMatrix(page, WRITES),
          worker = await attachPageSharedAppWorker({browser, page});

    await worker.evaluate(id => {
        const grid = Neo.getComponent(id), rows = grid.store.items;
        globalThis.matrixProof = {
            rows  : rows.map(({id, name, status, value}) => ({id, name, status, value})),
            tokens: rows.map(row => grid.store.captureMembership(row.id))
        };
        grid.add({ntype: 'toolbar', reference: 'approvalFooter', stateProvider: {data: {decision: 'open'}},
            items: [{ntype: 'button', text: 'Clear decision', handler: {set: {decision: 'open'}, on: 'state'}}]})
    }, matrix.id);
    await expect(page.getByText('Clear decision')).toBeVisible();
    return {...matrix, worker, options}
}

async function pop(page, matrix) {
    const opening = page.waitForEvent('popup');
    await matrix.header.locator('.neo-toolbar-action:has(span[class*="window-restore"])').first().click();
    const popup = await opening;
    await expect(popup.locator('.workstation-scale-pane')).toHaveAttribute('id', matrix.id, {timeout: 30000});
    await identify(popup, WRITES);
    return popup
}

async function commit(page, name, input) {
    const result = await read(page, name, input);
    expect(result, name).toMatchObject({status: 'committed', txId: expect.any(String)});
    return result
}

async function checkRows(page, {worker, storeId}, filtered, sorted) {
    const {valid, first} = await worker.evaluate(({storeId, filtered, sorted}) => {
        const store    = Neo.get(storeId), {rows, tokens} = globalThis.matrixProof,
              visible  = store.items, all = store.allItems || store, population = all.items,
              expected = filtered ? rows.filter(row => row.status === 'healthy') : rows.slice(),
              members  = new Set(population);

        if (sorted) expected.sort((a, b) => b.value - a.value);
        return {
            valid: visible.length === expected.length && visible.every((row, i) => row.id === expected[i].id) &&
                population.length === 100000 && all.map.size === 100000 && all.internalIdMap.size <= 100000 &&
                population.every((row, i) => row.id === rows[i].id && store.hasMembership(row.id, tokens[i])) &&
                [...all.internalIdMap].every(([key, row]) => members.has(row) && all.getByInternalId(key) === row),
            first: expected[0].name
        }
    }, {storeId, filtered, sorted});
    expect(valid).toBe(true);
    const grid   = page.locator('.workstation-scale-pane'),
          header = grid.locator('[role="columnheader"][aria-sort]');
    await expect(grid.getByText(first, {exact: true}).first()).toBeVisible();
    await expect(header).toHaveCount(sorted ? 1 : 0);
    if (sorted) {
        await expect(header).toHaveAttribute('aria-sort', 'descending');
        await expect(header).toContainText('Throughput');
        const glyph = header.locator('.fa-arrow-circle-up').first();
        await expect(glyph).toBeVisible();
        await expect(glyph).toHaveCSS('opacity', '1');
        await expect(glyph).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)');
        expect(await glyph.evaluate(async node => {
            const style = getComputedStyle(node, '::before');
            await document.fonts.ready;
            return style.content !== 'none' && style.fontFamily.includes('Font Awesome') &&
                [...document.fonts].some(font => font.family.includes('Font Awesome') && font.status === 'loaded')
        })).toBe(true)
    }
}

async function clickSaved(page, worker, id, label) {
    const decision = () => worker.evaluate(id => Neo.getComponent(id).getStateProvider().getData('decision'), id);
    await page.getByText('Clear decision').click();
    await expect.poll(decision).toBe('open');
    await page.getByText(label, {exact: true}).click();
    await expect.poll(decision).toBe('approved')
}

test('one browser history follows the Matrix home', async ({browser, context, page}) => {
    const matrix            = await prepare({browser, context, page}),
          {worker, storeId} = matrix;
    try {
        const popup    = await pop(page, matrix),
              store    = (await read(page, 'list_stores')).stores.find(s => s.view === MATRIX),
              footer   = await read(page, 'query_component', {rootId: store.viewId, selector: {reference: 'approvalFooter'}}),
              parentId = footer.components[0].id,
              create   = await commit(page, 'create_instance', {parentId, reference: 'approval'}),
              {id}     = create,
              query    = () => read(page, 'query_component', {selector: {id}});
        expect([0, 1]).toContain((await query()).count);
        await expect.poll(async () => (await query()).count).toBe(1);
        await clickSaved(popup, worker, id, 'Approve');
        const filter = await commit(page, 'set_instance_properties', {id: storeId, properties: {filters: [{property: 'status', value: 'healthy'}]}}),
              rename = await commit(page, 'set_instance_properties', {id, properties: {text: 'Review offer'}}),
              sort   = await commit(page, 'set_instance_properties', {id: storeId, properties: {sorters: [{property: 'value', direction: 'DESC'}]}}),
              remove = await commit(page, 'remove_component', {id}),
              edits  = [create, filter, rename, sort, remove];
        await checkRows(popup, matrix, true, true);
        await popup.close();
        await expect(page.getByText('Clear decision')).toBeVisible();
        for (let cycle = 0; cycle < 2; cycle++) {
            for (const action of ['undo', 'redo']) {
                for (const edit of action === 'undo' ? edits.toReversed() : edits) {
                    expect((await commit(page, action)).txId).toBe(edit.txId);
                    const step = edits.indexOf(edit) + Number(action === 'redo');
                    await checkRows(page, matrix, step >= 2, step >= 4);
                    if (step > 0 && step < 5) await clickSaved(page, worker, id, step >= 3 ? 'Review offer' : 'Approve');
                    else await expect(page.locator('#'+id)).toHaveCount(0)
                }
            }
        }
        await commit(page, 'undo');
        await commit(page, 'set_instance_properties', {id: storeId, properties: {sorters: [{property: 'value', direction: 'ASC'}]}});
        await commit(page, 'undo');
        expect(await worker.evaluate(({windowId, gone}) => {
            const client            = Neo.ai.Client, visit = client.webMcpVisits.get(windowId),
                  {committed, redo} = client.transactionService.stackOf({id: visit.writer});
            return !visit.evidence.has(gone) && ![...committed, ...redo].some(tx => tx.txId === gone)
        }, {windowId: matrix.owner.windowId, gone: remove.txId})).toBe(true);
        expect((await commit(page, 'undo')).txId).toBe(sort.txId);
        expect((await commit(page, 'undo')).txId).toBe(rename.txId);
        await clickSaved(page, worker, id, 'Approve')
    } finally {
        await worker.close()
    }
});

test('closing the opener retires its edits while the popup and sibling keep working', async ({browser, context, page}) => {
    const matrix                   = await prepare({browser, context, page}),
          {worker, owner, storeId} = matrix,
          other                    = await context.newPage();
    try {
        const sibling = await openMatrix(other, WRITES);
        await page.bringToFront();
        const popup = await pop(page, matrix),
              {id}  = await createApproval(page, matrix);
        await commit(page, 'set_instance_properties', {id: storeId, properties: filterOnly});
        await commit(page, 'set_instance_properties', {id, properties: {text: 'Confirm'}});
        await commit(page, 'set_instance_properties', {id: storeId, properties: sortOnly});
        const writer = await worker.evaluate(windowId => Neo.ai.Client.webMcpVisits.get(windowId).writer, owner.windowId);
        expect((await read(other, 'set_instance_properties', {id: storeId, properties: filterOnly})).status).toBe('refused');
        expect((await read(other, 'undo')).reason).toBe('Empty history');
        await page.close();
        await expect.poll(() => worker.evaluate(id => Neo.ai.Client.transactionService.stackOf({id}).committed.length, writer)).toBe(0);
        await clickSaved(popup, worker, id, 'Confirm');
        await checkRows(popup, matrix, true, true);
        expect((await read(other, 'inspect_store', {storeId: sibling.storeId})).count).toBe(100000);
        await popup.close()
    } finally {
        await other.close();
        await worker.close()
    }
});

test('an intervening filter wins and an interrupted call creates no cursor', async ({browser, context, page}) => {
    const matrix            = await prepare({browser, context, page}),
          {worker, storeId} = matrix;
    try {
        await worker.evaluate(id => {
            const store     = Neo.get(id);
            const intervene = () => {
                store.un('filter', intervene, store);
                store.filters = [{property: 'status', value: 'queued'}]
            };
            store.on('filter', intervene, store)
        }, storeId);
        const result = await read(page, 'set_instance_properties', {id: storeId, properties: {...filterOnly, ...sortOnly}});
        expect(result.status).toBe('interrupted');
        expect((await read(page, 'undo')).reason).toBe('Empty history');
        expect(await worker.evaluate(id => {
            const store = Neo.get(id);
            return store.count === 25000 && !store.sorters.length && store.items.every(row => row.status === 'queued')
        }, storeId)).toBe(true)
    } finally {
        await worker.close()
    }
});

const filterOnly = {filters: [{property: 'status', value: 'healthy'}]},
      sortOnly   = {sorters: [{property: 'value', direction: 'DESC'}]};

async function createApproval(page, matrix) {
    const footer = await read(page, 'query_component', {rootId: matrix.id, selector: {reference: 'approvalFooter'}});
    return commit(page, 'create_instance', {parentId: footer.components[0].id, reference: 'approval'})
}

for (const mode of ['write', 'read', false, 'restart', 'direct']) for (const action of ['undo', 'redo']) {
    test(action+' of the fifth step after presentation change '+mode, async ({browser, context, page}) => {
        const matrix                     = await prepare({browser, context, page}),
              {worker, storeId, options} = matrix;
        try {
            const {id} = await createApproval(page, matrix),
                  set  = (id, properties) => commit(page, 'set_instance_properties', {id, properties});
            await set(id, {text: 'Review offer'});
            await set(storeId, filterOnly);
            const fourth = await set(storeId, sortOnly),
                  popup  = await pop(page, matrix),
                  fifth  = await set(id, {text: 'Confirm'});
            if (action === 'redo') await commit(page, 'undo');
            if (mode !== 'direct') {
                if (mode === 'restart') {
                    await popup.evaluate(() => {
                        const addon = Neo.main.addon.WebMcp;
                        addon.close();
                        addon.open()
                    })
                } else {
                    options.webMcp = mode;
                    await popup.reload()
                }
                await expect(popup.getByText('Clear decision')).toBeVisible();
                await identify(popup, mode === false ? [] : mode === 'read' ? TOOLS : WRITES);
                expect((await read(page, action)).status).toBe('refused')
            }
            await popup.close();
            await expect(page.getByText('Clear decision')).toBeVisible();
            expect(await read(page, action)).toMatchObject({status: mode === 'direct' ? 'committed' : 'expired', txId: fifth.txId});
            await checkRows(page, matrix, true, true);
            if (mode === 'direct') {
                if (action === 'redo') expect((await commit(page, 'undo')).txId).toBe(fifth.txId)
            } else {
                await expect(page.getByText(action === 'redo' ? 'Review offer' : 'Confirm', {exact: true})).toBeVisible();
                expect(await worker.evaluate(({windowId, txId}) => {
                    const client            = Neo.ai.Client, visit = client.webMcpVisits.get(windowId),
                          {committed, redo} = client.transactionService.stackOf({id: visit.writer});
                    return !visit.evidence.has(txId) && ![...committed, ...redo].some(tx => tx.txId === txId)
                }, {windowId: matrix.owner.windowId, txId: fifth.txId})).toBe(true)
            }
            expect((await commit(page, 'undo')).txId).toBe(fourth.txId);
            await checkRows(page, matrix, true, false)
        } finally {
            await worker.close()
        }
    })
}

for (const cached of [true, false]) {
    test.describe('Back with cache '+cached, () => {
        // Keep the feed running for the eviction control.

        test('Back retires the old writer and preserves the other application', async ({browser, context, page}) => {
            await context.addInitScript(() => {
                window.documentToken = crypto.randomUUID();
                window.addEventListener('pageshow', event => window.wasCached = event.persisted)
            });
            const matrix          = await prepare({browser, context, page}),
                  {worker, owner} = matrix,
                  sibling         = await context.newPage();
            try {
                const peer  = await openMatrix(sibling, WRITES),
                      token = await page.evaluate(() => window.documentToken),
                      {id}  = await createApproval(page, matrix);
                await expect(page.getByText('Approve', {exact: true})).toBeVisible();
                await worker.evaluate(({source, other, cached}) => {
                    const client = Neo.ai.Client, visit = client.webMcpVisits.get(source);
                    globalThis.oldWriter = visit.writer;
                    globalThis.siblingVisit = client.webMcpVisits.get(other);
                    if (cached) client.browserTools.getDock(visit).owner.getStateProvider().getStore('feed').stop()
                }, {source: owner.windowId, other: peer.owner.windowId, cached});
                if (cached) {
                    await page.evaluate(async id => {
                        const manager = Neo.worker.Manager, send = manager.promiseMessage,
                              held    = Promise.withResolvers(), ready = Promise.withResolvers(),
                              api     = document.modelContext, tool = (await api.getTools()).find(t => t.name === 'set_instance_properties');
                        manager.promiseMessage = async function(destination, data, ...rest) {
                            const result = await send.call(this, destination, data, ...rest);
                            if (data?.name === tool.name) {
                                manager.promiseMessage = send;
                                ready.resolve();
                                await held.promise
                            }
                            return result
                        };
                        window.releaseReply = held.resolve;
                        window.lateReply = api.executeTool(tool, {id, properties: {text: 'Review offer'}});
                        await ready.promise
                    }, id);
                    await expect(page.getByText('Review offer')).toBeVisible()
                }
                await page.bringToFront();
                await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
                await page.goto('/CONTRIBUTING.md');
                if (!cached) {
                    await expect.poll(() => worker.evaluate(id => Neo.worker.App.isWindowDeparted(id), owner.windowId)).toBe(true)
                }
                await expect.poll(() => worker.evaluate(() => {
                    const client = Neo.ai.Client;
                    return client.transactionService.stackOf({id: globalThis.oldWriter}).committed.length
                })).toBe(0);
                await page.goBack({waitUntil: 'commit'});
                await identify(page, WRITES);
                expect(await page.evaluate(() => window.wasCached)).toBe(cached);
                expect(await page.evaluate(() => window.documentToken === undefined)).toBe(false);
                expect(await page.evaluate(old => window.documentToken === old, token)).toBe(cached);
                expect((await read(page, 'undo')).reason).toBe('Empty history');
                expect(await worker.evaluate(other => Neo.ai.Client.webMcpVisits.get(other) === globalThis.siblingVisit,
                    peer.owner.windowId)).toBe(true);
                if (cached) {
                    await commit(page, 'set_instance_properties', {id, properties: {text: 'Confirm'}});
                    expect(await page.evaluate(async () => {
                        window.releaseReply();
                        return JSON.parse(await window.lateReply)
                    })).toEqual({error: 'Tool unavailable'});
                    await commit(page, 'undo');
                    await expect(page.getByText('Review offer')).toBeVisible();
                    expect((await read(page, 'undo')).reason).toBe('Empty history')
                }
            } finally {
                await sibling.close();
                await worker.close()
            }
        })
    })
}

test('discover native schemas, combine in either order and recheck destination grants', async ({browser, context, page}) => {
    const matrix            = await prepare({browser, context, page}),
          {worker, storeId} = matrix;
    try {
        const popup = await pop(page, matrix),
              tools = await page.evaluate(async () => (await document.modelContext.getTools()).map(({name, description, inputSchema}) =>
                  ({name, description, inputSchema}))),
              set = tools.find(tool => tool.name === 'set_instance_properties'),
              create = tools.find(tool => tool.name === 'create_instance'),
              fields = set.inputSchema.properties.properties.properties,
              filters = fields.filters.enum.find(([item]) => item.value === 'healthy'),
              sorters = fields.sorters.enum.find(([item]) => item.direction === 'DESC'),
              store = (await read(page, 'list_stores')).stores.find(s => set.description.includes(s.view)),
              reference = create.description.match(/selector reference (\w+)/)[1],
              parent = (await read(page, 'query_component', {rootId: store.viewId, selector: {reference}})).components[0],
              args = {parentId: parent.id, reference: create.inputSchema.properties.reference.enum[0]};
        expect(tools.every(tool => tool.description.length <= 500)).toBe(true);
        expect(store.id).toBe(storeId);
        const results = await Promise.all([read(page, create.name, args), read(page, create.name, args)]);
        expect(results.map(r => r.status).sort()).toEqual(['committed', 'refused']);
        await clickSaved(popup, worker, results.find(r => r.status === 'committed').id, 'Approve');
        await commit(page, 'undo');
        expect((await read(page, 'undo')).reason).toBe('Empty history');

        const target = parent.windowId,
              grant  = verbs => worker.evaluate(({target, verbs}) => Neo.apps[target].actionGrants.agent = verbs, {target, verbs}),
              input  = {id: storeId, properties: {filters, sorters}};
        for (const properties of [{filters, sorters}, {sorters, filters}]) {
            const edit = await commit(page, set.name, {id: storeId, properties});
            await checkRows(popup, matrix, true, true);
            await grant([]);
            expect((await read(page, 'undo')).status).toBe('refused');
            await grant(['set', 'create', 'remove']);
            expect((await commit(page, 'undo')).txId).toBe(edit.txId);
            await checkRows(popup, matrix, false, false);
            expect((await commit(page, 'redo')).txId).toBe(edit.txId);
            await checkRows(popup, matrix, true, true);
            await commit(page, 'undo')
        }
        await grant([]);
        expect((await read(page, set.name, input)).status).toBe('refused');
        expect((await read(page, create.name, args)).status).toBe('refused');
        await checkRows(popup, matrix, false, false);
        await popup.close()
    } finally {
        await worker.close()
    }
});

test('refuse stale targets and full budgets without consuming history', async ({browser, context, page}) => {
    const matrix            = await prepare({browser, context, page}),
          {worker, storeId} = matrix,
          name              = 'set_instance_properties';
    try {
        const {id}       = await createApproval(page, matrix),
              change     = text => commit(page, name, {id, properties: {text}}),
              first      = await change('Review offer'),
              projection = await commit(page, name, {id: storeId, properties: filterOnly}),
              second     = await change('Confirm');
        await worker.evaluate(id => Neo.getComponent(id).text = 'Local', id);
        expect((await read(page, 'undo')).status).toBe('refused');
        await expect(page.getByText('Local', {exact: true})).toBeVisible();
        await worker.evaluate(id => Neo.getComponent(id).text = 'Confirm', id);
        expect((await commit(page, 'undo')).txId).toBe(second.txId);
        await expect(page.getByText('Review offer')).toBeVisible();
        expect((await commit(page, 'undo')).txId).toBe(projection.txId);
        await checkRows(page, matrix, false, false);
        expect((await commit(page, 'undo')).txId).toBe(first.txId);
        await clickSaved(page, worker, id, 'Approve');

        const limit = await worker.evaluate(() => {
            const history = Neo.ai.Client.transactionService, limit = history.maxOpPayloadBytes;
            history.maxOpPayloadBytes = 1;
            return limit
        });
        expect((await read(page, name, {id: storeId, properties: filterOnly})).status).toBe('refused');
        await checkRows(page, matrix, false, false);
        await worker.evaluate(limit => Neo.ai.Client.transactionService.maxOpPayloadBytes = limit, limit);
        await worker.evaluate(windowId => {
            const app = Neo.apps[windowId];
            app.webMcp.writer = 'remote';
            app.actionGrants = {person: ['set'], remote: ['set']}
        }, matrix.owner.windowId);
        const remote = await change('Confirm');
        await worker.evaluate(windowId => Neo.apps[windowId].webMcp.writer = 'agent', matrix.owner.windowId);
        expect((await read(page, 'undo')).status).toBe('refused');
        await worker.evaluate(windowId => Neo.apps[windowId].webMcp.writer = 'remote', matrix.owner.windowId);
        expect((await commit(page, 'undo')).txId).toBe(remote.txId);
        await change('Confirm');
        await worker.evaluate(id => {
            const old = Neo.getComponent(id), parent = old.parent, {handler, reference, text} = old;
            parent.remove(old);
            parent.add({id, ntype: 'button', reference, text, handler})
        }, id);
        expect((await read(page, 'undo')).status).toBe('refused');
        await expect(page.getByText('Confirm', {exact: true})).toBeVisible();
        await change('Review offer');
        await commit(page, 'undo');
        await clickSaved(page, worker, id, 'Confirm')
    } finally {
        await worker.close()
    }
});
