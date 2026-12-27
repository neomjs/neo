import {expect, readWorkerId, test} from '../../fixtures.mjs';
import {activeLaunchArgs}           from '../utils/gpuIntent.mjs';

test.use({launchOptions: {args: [...activeLaunchArgs(), '--enable-blink-features=WebMCP']}});

/**
 * @summary A cold visitor page must load neither WebMCP nor the registry just to discover that it cannot use them.
 * The existing sales board normally asks for a developer socket. Turn that independent option off in every arm.
 */
test.describe('WebMCP cold boot', () => {
    for (const [label, mode] of [['omitted'], ['off', false], ['unknown', 'all'], ['write unavailable', 'write'], ['API unavailable', 'read']]) {
        test(label, async ({context, page}) => {
            const requests = [];
            context.on('request', request => {
                if (/\/(?:main\/addon\/WebMcp|ai\/Client|ai\/client\/BrowserTools)\.mjs$/.test(new URL(request.url()).pathname)) {
                    requests.push(request.url())
                }
            });
            page.on('websocket', socket => requests.push(socket.url()));

            if (mode === 'read') {
                await page.addInitScript(() => Object.defineProperty(document, 'modelContext', {value: undefined}))
            }
            await page.route('**/examples/board/salesPipeline/neo-config.json', async route => {
                const response = await route.fetch(), config = await response.json();

                config.useAiClient = false;
                config.useSharedWorkers = false;
                if (mode !== undefined) config.webMcp = mode;
                if (mode === 'all') config.mainThreadAddons.push('WebMcp');
                await route.fulfill({response, json: config})
            });

            await page.goto('/examples/board/salesPipeline/index.html');
            await expect(page.locator('.sales-pipeline-advance')).toBeVisible();
            const worker = page.workers().find(item => item.url().includes('/worker/App'));

            expect(await worker.evaluate(() => Boolean(Neo.ai?.Client || Neo.ai?.client?.BrowserTools))).toBe(false);
            expect(await page.evaluate(() => Boolean(Neo.main.addon.WebMcp))).toBe(false);
            expect(requests).toEqual([])
        })
    }
});

test('a visit closed during the first reader import stays closed until the document returns', async ({context, page}) => {
    const
        release = Promise.withResolvers(),
        sockets = [],
        names   = () => page.evaluate(async () => (await document.modelContext.getTools()).map(tool => tool.name).sort());

    let imports = 0;

    page.on('websocket', socket => sockets.push(socket.url()));
    await page.route('**/examples/board/salesPipeline/neo-config.json', async route => {
        const response = await route.fetch();

        await route.fulfill({response, json: {...await response.json(), useAiClient: false, useSharedWorkers: false, webMcp: 'read'}})
    });
    await context.route('**/src/ai/client/BrowserTools.mjs*', async route => {
        imports++;
        await release.promise;
        await route.continue()
    });

    try {
        await page.goto('/examples/board/salesPipeline/index.html');
        await expect(page.locator('.sales-pipeline-advance')).toBeVisible();
        await expect.poll(() => imports, {message: 'the cold reader import is pending'}).toBe(1);
        expect(await names()).toEqual([]);

        // The worker round trip puts the close ahead of the import completing on the same connection.
        await page.evaluate(() => window.dispatchEvent(new window.PageTransitionEvent('pagehide', {persisted: true})));
        expect(await readWorkerId(page, 15000)).toBeTruthy()
    } finally {
        release.resolve()
    }

    const worker = page.workers().find(item => item.url().includes('/worker/App'));

    await expect.poll(() => worker.evaluate(() => Boolean(Neo.ai?.client?.BrowserTools && Neo.ai.Client))).toBe(true);
    expect(await worker.evaluate(() => Neo.ai.Client.webMcpVisits.size)).toBe(0);
    expect(await names()).toEqual([]);

    await page.evaluate(() => window.dispatchEvent(new window.PageTransitionEvent('pageshow', {persisted: true})));
    await expect.poll(names).toEqual(['get_component_tree', 'inspect_store', 'list_stores', 'query_component']);

    const result = await page.evaluate(async () => {
        const api      = document.modelContext, tools = await api.getTools(),
              run      = async (name, data) => JSON.parse(await api.executeTool(tools.find(tool => tool.name === name), data)),
              {stores} = await run('list_stores', {});

        return run('inspect_store', {storeId: stores[0].id, limit: 1})
    });

    expect(result.items).toMatchObject([{id: 'cedar-library', title: 'Cedar Library'}]);
    expect(imports).toBe(1);
    expect(sockets).toEqual([])
});
