import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Rotating `workerGeneration` starts a fresh SharedWorker generation for the reloaded window while the
 * sibling windows keep theirs.
 *
 * A browser keys a `SharedWorker` by its script URL and name, and the worker holds its module graph in memory for as
 * long as one window still holds it. The dev (source) mode has no `buildId` to key by, so a reloaded window used to
 * re-join the worker an open tab keeps alive and kept running the earlier module graph. `workerGeneration` is that
 * key for `development` only: this arm drives the real `/apps/colors` app (the one app shipping
 * `useSharedWorkers: true`) and reads the worker targets the browser actually created.
 *
 * The assertions are on target URLs, not on a timer: a browser reuses the target when URL and name both match, so a
 * second URL means a second worker instance. The negative half pins the default: without a generation the URL must
 * stay exactly the pre-existing one, and two windows must keep sharing a single worker.
 */
const
    APP    = '/apps/colors/index.html',
    VIEW   = '.neo-viewport',
    WORKER = '/worker/App.mjs';

/**
 * @summary Serves the app's `neo-config.json` with the generation the test currently asks for.
 * @param {Object} context The Playwright browser context
 * @param {Object} state Mutable `{generation: String|null}` holder
 * @returns {Promise<void>}
 */
const serveGeneration = (context, state) => context.route('**/apps/colors/neo-config.json', async route => {
    const response = await route.fetch(),
          config   = await response.json();

    if (state.generation === null) {
        delete config.workerGeneration
    } else {
        config.workerGeneration = state.generation
    }

    await route.fulfill({response, json: config})
});

/**
 * @summary Opens the app in one window and waits until its worker round trip has settled.
 * @param {Object} page The Playwright page
 * @returns {Promise<void>}
 */
const boot = async page => {
    await page.goto(APP);
    await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
    await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000})
};

const sharedWorkerUrls = async session => (await session.send('Target.getTargets')).targetInfos
    .filter(target => target.type === 'shared_worker' && target.url.includes(WORKER))
    .map(target => target.url.startsWith('/') ? target.url : new URL(target.url).pathname + new URL(target.url).search)
    .sort();

const generationOf = page => page.evaluate(() => globalThis.Neo?.config?.workerGeneration ?? null);

test.describe('SharedWorker generations in development mode', () => {
    test.setTimeout(180000);

    test('rotating the generation gives the reloaded window a fresh worker without closing the sibling', async ({context, page}) => {
        const state   = {generation: 'gen-alpha'},
              session = await context.newCDPSession(page);

        await serveGeneration(context, state);

        await boot(page);

        const second = await context.newPage();

        await boot(second);

        expect(await generationOf(page), 'the first window runs the generation its config named').toBe('gen-alpha');
        expect(await page.evaluate(() => globalThis.Neo.config.useSharedWorkers), 'the subject app must run a SharedWorker').toBe(true);

        const shared = await sharedWorkerUrls(session);

        expect(shared, 'both windows of one generation must share exactly one App worker').toHaveLength(1);
        expect(shared[0]).toContain('?workerGeneration=gen-alpha');

        // The F5 case: one window reloads with the rotated generation while the other stays open.
        state.generation = 'gen-beta';

        await page.reload();
        await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
        await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

        expect(await generationOf(page), 'the reloaded window runs the rotated generation').toBe('gen-beta');

        await expect.poll(() => sharedWorkerUrls(session), {timeout: 30000})
            .toEqual([
                expect.stringContaining('?workerGeneration=gen-alpha'),
                expect.stringContaining('?workerGeneration=gen-beta')
            ].sort());

        expect(await generationOf(second), 'the untouched window keeps its own generation').toBe('gen-alpha');

        // Once the sibling joins the rotated generation too, the retired worker has no connection left.
        await second.reload();
        await second.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
        await second.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

        await expect.poll(() => sharedWorkerUrls(session), {timeout: 30000}).toHaveLength(1);
        expect((await sharedWorkerUrls(session))[0]).toContain('?workerGeneration=gen-beta')
    });

    test('without a generation the worker URL and the shared window stay exactly as before', async ({context, page}) => {
        const state   = {generation: null},
              session = await context.newCDPSession(page);

        await serveGeneration(context, state);

        await boot(page);

        const second = await context.newPage();

        await boot(second);

        expect(await generationOf(page), 'no generation is configured').toBeNull();

        const shared = await sharedWorkerUrls(session);

        expect(shared, 'two windows still share one App worker').toHaveLength(1);
        expect(shared[0].endsWith(WORKER), `the worker URL carries no query: ${shared[0]}`).toBe(true);

        await page.reload();
        await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
        await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

        const afterReload = await sharedWorkerUrls(session);

        expect(afterReload, 'a reload re-joins the running worker, unchanged by this key').toHaveLength(1)
    })
});
