import {expect, readWorkerId, test} from '../../fixtures.mjs';
import {activeLaunchArgs}           from '../utils/gpuIntent.mjs';

const
    MATRIX = 'Workstation.view.ScalePane',
    TOOLS  = ['get_component_tree', 'inspect_store', 'list_stores', 'query_component'];

// Keep the experimental API local to this spec. Use the browser's own registry and the shipping read-only boot.
test.use({
    launchOptions: {args: [...activeLaunchArgs(), '--enable-blink-features=WebMCP']},
    viewport     : {width: 1600, height: 960}
});

/**
 * @summary Wait for this document's complete reader set and identify its independently mounted viewport.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function identify(page) {
    await expect.poll(() => page.evaluate(async () =>
        (await document.modelContext.getTools()).map(tool => tool.name).sort()
    ), {message: 'only the four registered readers are available', timeout: 15000}).toEqual(TOOLS);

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
async function openMatrix(page) {
    await page.goto('/apps/workstation/index.html');
    const header = page.locator('.neo-tab-header-toolbar').filter({hasText: '100k Matrix'}).first();

    await header.getByText('100k Matrix', {exact: true}).click();
    await expect(page.locator('.workstation-scale-pane')).toBeVisible();

    const owner   = await identify(page),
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
