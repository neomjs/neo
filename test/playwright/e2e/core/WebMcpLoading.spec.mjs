import fs                           from 'node:fs';
import {expect, readWorkerId, test} from '../../fixtures.mjs';
import {activeLaunchArgs}           from '../utils/gpuIntent.mjs';

test.use({launchOptions: {args: [...activeLaunchArgs(), '--enable-blink-features=WebMCP']}});

const
    board    = 'examples/board/salesPipeline/',
    readers  = ['get_component_tree', 'inspect_store', 'list_stores', 'query_component'],
    statuses = ['discovery', 'proposal', 'negotiation', 'won'],
    opening  = ['$25,000', '$30,000', '$34,000', '$36,000'],
    advanced = ['$25,000', '$12,000', '$52,000', '$36,000'],
    dollars  = value => '$' + value.toLocaleString('en-US'),
    // Source mode always runs. A built mode runs where its page exists, as `npm run build-all` leaves it.
    builds   = ['', 'dist/development/', 'dist/esm/', 'dist/production/']
        .filter(build => !build || fs.existsSync(new URL(`../../../../${build}${board}browserReads/index.html`, import.meta.url)));

/** @summary Opens the page the catalog card launches and records what it loads. */
async function openChoice(page, build, theme='neo-theme-neo-dark') {
    const loaded = {neo: [], sockets: []};

    page.on('request', request => /\/(?:MicroLoader|Main|App)\.mjs$|\/main\.js$/.test(new URL(request.url()).pathname) && loaded.neo.push(request.url()));
    page.on('websocket', socket => loaded.sockets.push(socket.url()));
    await page.goto(`/${build}${board}browserReads/index.html?theme=${theme}`);
    await expect(page.locator('.sales-pipeline-choice')).toBeVisible();
    return loaded
}

/** @summary Names the tools the browser's own registry holds for this document. */
const toolNames = page => page.evaluate(async () => (await document.modelContext.getTools()).map(tool => tool.name).sort());

/** @summary Makes the visitor's choice and waits for the four readers. */
async function allowReads(page) {
    await page.getByRole('button', {name: 'Allow browser reads'}).click();
    await expect(page.locator('.sales-pipeline-advance')).toBeVisible();
    await expect.poll(() => toolNames(page)).toEqual(readers)
}

/** @summary Reads every deal through the registry, advancing by the number of records each reply holds. */
const readDeals = (page, limit) => page.evaluate(async limit => {
    const api = document.modelContext, tools = await api.getTools(), deals = [], replies = [],
          run = async (name, input) => {
              const reply = await api.executeTool(tools.find(tool => tool.name === name), input);
              replies.push(reply.length);
              return JSON.parse(reply)
          },
          {stores} = await run('list_stores', {});
    let count;

    do {
        const page = await run('inspect_store', {storeId: stores[0].id, offset: deals.length, ...limit ? {limit} : {}});
        if (!page.items?.length) throw new Error(JSON.stringify(page));
        count = page.count;
        deals.push(...page.items)
    } while (deals.length < count);

    return {deals, pages: replies.length - 1, replies, stores: stores.length}
}, limit);

/** @summary Reads the deals and requires the stage totals on screen to be their sums. */
async function expectAgreement(page, totals) {
    const summaries = page.locator('.neo-board-column-summary');

    await expect(summaries).toHaveText(totals);

    const read = await readDeals(page);

    expect(read.stores).toBe(1);
    expect(new Set(read.deals.map(deal => deal.id)).size).toBe(9);
    expect(Math.max(...read.replies)).toBeLessThanOrEqual(1500);
    expect(statuses.map(status => dollars(read.deals.filter(deal => deal.status === status).reduce((sum, deal) => sum + deal.amount, 0)))).toEqual(totals);
    return read.deals
}
/**
 * @summary A cold visitor page must load neither WebMCP nor the registry just to discover that it cannot use them.
 * The existing sales board normally asks for a developer socket. Turn that independent option off in every arm.
 */
test.describe('WebMCP cold boot', () => {
    for (const [label, mode] of [['omitted'], ['off', false], ['unknown', 'all'], ['write API unavailable', 'write'], ['API unavailable', 'read']]) {
        test(label, async ({context, page}) => {
            const requests = [];
            context.on('request', request => {
                if (/\/(?:main\/addon\/WebMcp|ai\/Client|ai\/client\/BrowserTools)\.mjs$/.test(new URL(request.url()).pathname)) {
                    requests.push(request.url())
                }
            });
            page.on('websocket', socket => requests.push(socket.url()));

            if (['read', 'write'].includes(mode)) {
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

test('write without app authorization exposes only readers', async ({page}) => {
    const sockets = [];
    page.on('websocket', socket => sockets.push(socket.url()));
    await page.route('**/examples/board/salesPipeline/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({response, json: {...await response.json(), useAiClient: false, useSharedWorkers: false, webMcp: 'write'}})
    });
    await page.goto('/examples/board/salesPipeline/index.html');
    await expect(page.locator('.sales-pipeline-advance')).toBeVisible();
    await expect.poll(() => toolNames(page)).toEqual(readers);
    expect(sockets).toEqual([])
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

/**
 * @summary The page the Examples card launches, with nothing intercepted: the link alone shares nothing, the visitor's
 * choice shares the live board, and the answers follow the deals a person moves.
 */
for (const build of builds) {
    test.describe(`Sales Pipeline browser reads (${build || 'source'})`, () => {
        test('the link, a reload and Stop sharing all lead to the choice with no tools', async ({context, page}) => {
            const loaded = await openChoice(page, build), url = page.url();

            expect(await toolNames(page)).toEqual([]);
            expect(page.workers()).toHaveLength(0);
            expect(loaded.neo).toEqual([]);

            await allowReads(page);
            expect(page.url(), 'the address carries no consent').toBe(url);

            const copied = await context.newPage();
            await openChoice(copied, build);
            expect(await toolNames(copied)).toEqual([]);
            expect(copied.workers()).toHaveLength(0);
            await copied.close();

            await page.reload();
            await expect(page.locator('.sales-pipeline-choice')).toBeVisible();
            expect(await toolNames(page)).toEqual([]);

            await allowReads(page);
            await page.getByRole('button', {name: 'Stop sharing'}).click();
            await expect(page.locator('.sales-pipeline-choice')).toBeVisible();
            expect(await toolNames(page)).toEqual([]);
            expect(page.workers()).toHaveLength(0);
            expect(loaded.sockets).toEqual([])
        });

        test('the three answers come from the live deals and match the stage totals', async ({page}, testInfo) => {
            await page.setViewportSize({width: 1440, height: 900});
            const {sockets} = await openChoice(page, build);
            await allowReads(page);

            const harbor  = deals => deals.find(deal => deal.id === 'harbor-museum'),
                  advance = page.getByRole('button', {name: 'Advance Harbor Museum'}),
                  reset   = page.getByRole('button', {name: 'Reset', exact: true});

            expect(harbor(await expectAgreement(page, opening))).toMatchObject({owner: 'Casey', amount: 18000, status: 'proposal'});
            expect((await readDeals(page, 10)).pages, 'all nine opening deals fit in one reply').toBe(1);
            await testInfo.attach('opening', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'});

            await advance.focus();
            await page.keyboard.press('Enter');
            await expect(reset).toBeFocused();
            expect(harbor(await expectAgreement(page, advanced)).status).toBe('negotiation');
            await expect(page.locator('[id$="__live"]')).toContainText('$52,000');
            await testInfo.attach('advanced', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'});

            await page.keyboard.press('Enter');
            await expect(advance).toBeFocused();
            expect(harbor(await expectAgreement(page, opening)).status).toBe('proposal');

            // A different move first: Cedar Library goes to Proposal by a real drag, then Harbor Museum advances
            const from = await page.locator('[id$="__card__cedar-library"]').boundingBox(),
                  to   = await page.locator('[id$="__col__proposal"]').boundingBox();
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + 5, {steps: 4});
            await expect(page.locator('.neo-dragproxy')).toBeVisible();
            await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 12});
            await expect(page.locator('[id$="__col__proposal"] [id$="__card__cedar-library"]')).toHaveCount(1);
            await page.mouse.up();
            await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
            await expectAgreement(page, ['$15,000', '$40,000', '$34,000', '$36,000']);
            await advance.click();
            await expectAgreement(page, ['$15,000', '$22,000', '$52,000', '$36,000']);
            expect(sockets).toEqual([])
        });

        test('declining and an unsupported browser keep the ordinary board usable', async ({context, page}) => {
            await openChoice(page, build, 'neo-theme-neo-light');
            await page.getByRole('link', {name: 'Open without sharing'}).click();
            await expect(page).toHaveURL(new RegExp(`${board}index\\.html\\?theme=neo-theme-neo-light$`));
            await page.locator('.sales-pipeline-advance').click();
            await expect(page.locator('.neo-board-column-summary')).toHaveText(advanced);
            await expect(page.locator('.sales-pipeline-viewport')).toHaveClass(/neo-theme-neo-light/);
            expect(await toolNames(page)).toEqual([]);

            const unsupported = await context.newPage();
            await unsupported.addInitScript(() => Object.defineProperty(document, 'modelContext', {value: undefined}));
            await openChoice(unsupported, build);
            await expect(unsupported.getByRole('button', {name: 'Allow browser reads'})).toBeHidden();
            await expect(unsupported.getByRole('status')).toContainText('This browser offers no page tools');
            await unsupported.getByRole('link', {name: 'Open without sharing'}).click();
            await unsupported.locator('.sales-pipeline-advance').click();
            await expect(unsupported.locator('.neo-board-column-summary')).toHaveText(advanced);
            await unsupported.locator('.sales-pipeline-reset').click();
            await expect(unsupported.locator('.neo-board-column-summary')).toHaveText(opening)
        });

        for (const theme of ['neo-theme-neo-dark', 'neo-theme-neo-light']) {
            test(`360 × 740 in ${theme}: the moved deal and all totals stay in view, and a question copies`, async ({context, page}, testInfo) => {
                await context.grantPermissions(['clipboard-read', 'clipboard-write']);
                await page.setViewportSize({width: 360, height: 740});
                await openChoice(page, build, theme);
                await expect(page.getByRole('button', {name: 'Allow browser reads'})).toBeInViewport({ratio: 1});
                await expect(page.getByRole('link', {name: 'Open without sharing'})).toBeInViewport({ratio: 1});
                await testInfo.attach('choice', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'});
                await allowReads(page);

                await page.locator('.sales-pipeline-advance').click();
                await expectAgreement(page, advanced);
                await expect(page.locator('[id$="__card__harbor-museum"]')).toBeInViewport({ratio: 1});
                for (const summary of await page.locator('.neo-board-column-summary').all()) {
                    await expect(summary).toBeInViewport({ratio: 1})
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
                await testInfo.attach('advanced', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'});

                await page.getByRole('button', {name: 'Show questions'}).click();
                await page.getByRole('button', {name: 'How many deals are in this pipeline?'}).click();
                await expect(page.locator('.sales-pipeline-guide').getByRole('status')).toHaveText('Copied: How many deals are in this pipeline?');
                expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('How many deals are in this pipeline?');
                await expect(page.locator('.sales-pipeline-guide-hint')).toBeInViewport({ratio: 1});
                await testInfo.attach('questions', {body: await page.screenshot({fullPage: true}), contentType: 'image/png'})
            })
        }
    })
}
