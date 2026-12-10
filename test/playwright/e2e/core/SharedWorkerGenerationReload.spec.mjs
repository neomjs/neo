import {once} from 'node:events';
import http   from 'node:http';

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
 *
 * The last arm serves the app through a loopback proxy that can edit one module, so the assertion is on the code a
 * worker runs rather than on its URL alone: a reload without a rotated generation keeps the module graph its live
 * worker holds, a rotated generation fetches the edited module, and the sibling converges once it joins.
 */
const
    APP            = '/apps/colors/index.html',
    CONFIG         = '/apps/colors/neo-config.json',
    VIEW           = '.neo-viewport',
    WORKER         = '/worker/App.mjs',
    HEADER_TOOLBAR = '/apps/colors/view/HeaderToolbar.mjs',
    START          = "text   : 'Start'",
    START_V2       = "text   : 'Start v2'";

/**
 * @summary Serves the app's `neo-config.json` with the generation the test currently asks for.
 * @param {Object} context The Playwright browser context
 * @param {Object} state Mutable `{generation: String|null}` holder
 * @returns {Promise<void>}
 */
const serveGeneration = (context, state) => context.route(`**${CONFIG}`, async route => {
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
 * @param {String} [url=APP] The document to open, defaulting to the base URL's copy of the app
 * @returns {Promise<void>}
 */
const boot = async (page, url = APP) => {
    await page.goto(url);
    await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
    await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000})
};

/**
 * @summary Reads the CDP `browserContextId` a page's own session belongs to, so a sibling test's SharedWorker in the
 * same browser can never satisfy this context's assertions.
 * @param {Object} session A CDP session on the page
 * @returns {Promise<String|null>}
 */
const readBrowserContextId = async session => (await session.send('Target.getTargetInfo')).targetInfo.browserContextId;

/**
 * @summary Lists the App Worker targets the page's own context created, as path plus query.
 * @param {Object} session A CDP session on the page
 * @param {String|null} browserContextId The page's context
 * @returns {Promise<String[]>}
 */
const sharedWorkerUrls = async (session, browserContextId) => (await session.send('Target.getTargets')).targetInfos
    .filter(target => target.type === 'shared_worker' &&
        target.browserContextId === browserContextId && target.url.includes(WORKER))
    .map(target => target.url.startsWith('/') ? target.url : new URL(target.url).pathname + new URL(target.url).search)
    .sort();

const generationOf = page => page.evaluate(() => globalThis.Neo?.config?.workerGeneration ?? null);

/**
 * @summary Lists the worker generations the page's own context runs, read off the App Worker URLs.
 * @param {Object} session A CDP session on the page
 * @param {String|null} browserContextId The page's context
 * @returns {Promise<String[]>}
 */
const workerGenerations = async (session, browserContextId) => (await sharedWorkerUrls(session, browserContextId))
    .map(url => new URL(url, 'http://localhost').searchParams.get('workerGeneration'));

/**
 * @summary Starts a loopback proxy in front of the dev server that can serve a rotated `workerGeneration` and an
 * edited copy of one app module without touching the checkout, so a test can observe the module graph a worker runs.
 * @param {Object} options
 * @param {String} options.baseURL The dev server's origin
 * @param {Object} options.state Mutable `{generation: String|null, updatedModule: Boolean}` holder
 * @returns {Promise<Object>} `{close, origin}`
 */
const startProxy = async ({baseURL, state}) => {
    const target = new URL(baseURL);

    const forward = (request, response) => new Promise((resolve, reject) => {
        const upstream = http.request({
            headers : {...request.headers, host: target.host},
            hostname: target.hostname,
            method  : request.method,
            path    : request.url,
            port    : target.port
        }, answer => {
            response.writeHead(answer.statusCode, answer.headers);
            answer.pipe(response).on('finish', resolve)
        });

        upstream.on('error', reject);
        request.pipe(upstream)
    });

    const server = http.createServer(async (request, response) => {
        const {pathname} = new URL(request.url, target.origin);

        try {
            if (pathname === CONFIG) {
                // Fixed upstream path: the proxy never forwards a caller-chosen URL to the dev server.
                const upstream = await fetch(`${target.origin}${CONFIG}`),
                      config   = await upstream.json();

                state.generation === null ? delete config.workerGeneration : config.workerGeneration = state.generation;

                response.writeHead(200, {'cache-control': 'no-store', 'content-type': 'application/json'});
                response.end(JSON.stringify(config));
                return
            }

            if (pathname === HEADER_TOOLBAR) {
                // Fixed upstream path: the proxy never forwards a caller-chosen URL to the dev server.
                const upstream = await fetch(`${target.origin}${HEADER_TOOLBAR}`),
                      source   = await upstream.text(),
                      body     = state.updatedModule ? source.replace(START, START_V2) : source;

                // A silent miss would make the assertion below pass on an unedited module, so the proxy refuses.
                if (state.updatedModule && body === source) {
                    response.writeHead(500, {'content-type': 'text/plain'});
                    response.end(`The proxy found no ${START} label to edit in ${HEADER_TOOLBAR}`);
                    return
                }

                response.writeHead(200, {'cache-control': 'no-store', 'content-type': 'text/javascript'});
                response.end(body);
                return
            }

            await forward(request, response)
        } catch (error) {
            // The response carries no error detail; the server log keeps it for a failing run's reader.
            console.error('SharedWorker generation proxy failed:', error);
            response.writeHead(502, {'content-type': 'text/plain'});
            response.end('The test proxy could not answer this request')
        }
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    return {
        origin: `http://127.0.0.1:${server.address().port}`,
        async close() {
            await new Promise(resolve => server.close(resolve))
        }
    }
};

test.describe('SharedWorker generations in development mode', () => {
    test.setTimeout(180000);

    test('rotating the generation gives the reloaded window a fresh worker without closing the sibling', async ({context, page}) => {
        const state   = {generation: 'gen-alpha'},
              session = await context.newCDPSession(page);

        try {
            const browserContextId = await readBrowserContextId(session);

            await serveGeneration(context, state);

            await boot(page);

            const second = await context.newPage();

            await boot(second);

            expect(await generationOf(page), 'the first window runs the generation its config named').toBe('gen-alpha');
            expect(await page.evaluate(() => globalThis.Neo.config.useSharedWorkers), 'the subject app must run a SharedWorker').toBe(true);

            const shared = await sharedWorkerUrls(session, browserContextId);

            expect(shared, 'both windows of one generation must share exactly one App worker').toHaveLength(1);
            expect(shared[0]).toContain('?workerGeneration=gen-alpha');

            // The F5 case: one window reloads with the rotated generation while the other stays open.
            state.generation = 'gen-beta';

            await page.reload();
            await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
            await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

            expect(await generationOf(page), 'the reloaded window runs the rotated generation').toBe('gen-beta');

            await expect.poll(() => sharedWorkerUrls(session, browserContextId), {timeout: 30000})
                .toEqual([
                    expect.stringContaining('?workerGeneration=gen-alpha'),
                    expect.stringContaining('?workerGeneration=gen-beta')
                ].sort());

            expect(await generationOf(second), 'the untouched window keeps its own generation').toBe('gen-alpha');

            // Once the sibling joins the rotated generation too, the retired worker has no connection left.
            await second.reload();
            await second.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
            await second.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

            await expect.poll(() => sharedWorkerUrls(session, browserContextId), {timeout: 30000}).toHaveLength(1);
            expect((await sharedWorkerUrls(session, browserContextId))[0]).toContain('?workerGeneration=gen-beta')
        } finally {
            await session.detach().catch(() => {})
        }
    });

    test('without a generation the worker URL and the shared window stay exactly as before', async ({context, page}) => {
        const state   = {generation: null},
              session = await context.newCDPSession(page);

        try {
            const browserContextId = await readBrowserContextId(session);

            await serveGeneration(context, state);

            await boot(page);

            const second = await context.newPage();

            await boot(second);

            expect(await generationOf(page), 'no generation is configured').toBeNull();

            const shared = await sharedWorkerUrls(session, browserContextId);

            expect(shared, 'two windows still share one App worker').toHaveLength(1);
            expect(shared[0].endsWith(WORKER), `the worker URL carries no query: ${shared[0]}`).toBe(true);

            await page.reload();
            await page.locator(VIEW).first().waitFor({state: 'attached', timeout: 60000});
            await page.waitForFunction(() => Boolean(globalThis.Neo?.worker?.Manager?.windowId), null, {timeout: 30000});

            const afterReload = await sharedWorkerUrls(session, browserContextId);

            expect(afterReload, 'a reload re-joins the running worker, unchanged by this key').toHaveLength(1)
        } finally {
            await session.detach().catch(() => {})
        }
    });

    test('a rotated generation serves the edited module to the reloaded window while the sibling keeps the old one', async ({baseURL, context}) => {
        const state = {generation: 'gen-one', updatedModule: false},
              proxy = await startProxy({baseURL, state});

        try {
            const page    = await context.newPage(),
                  second  = await context.newPage(),
                  session = await context.newCDPSession(page);

            try {
                const browserContextId = await readBrowserContextId(session),
                      url              = `${proxy.origin}${APP}`,
                      start            = page.getByRole('button', {name: 'Start', exact: true}),
                      startV2          = page.getByRole('button', {name: 'Start v2', exact: true}),
                      secondStart      = second.getByRole('button', {name: 'Start', exact: true}),
                      secondStartV2    = second.getByRole('button', {name: 'Start v2', exact: true});

                await boot(page, url);
                await boot(second, url);

                await expect(start, 'both windows run the unedited module first').toHaveCount(1);
                await expect(secondStart).toHaveCount(1);
                expect(await workerGenerations(session, browserContextId), 'one generation, one App worker').toEqual(['gen-one']);

                // (a) The proxy now serves an edited module, but a reload without a rotated generation re-joins the
                // live worker, so its module graph stays on the copy it already ran.
                state.updatedModule = true;

                await page.reload();
                await boot(page, url);

                await expect(start, 'an unrotated reload keeps the module the worker already runs').toHaveCount(1);
                await expect(startV2).toHaveCount(0);
                expect(await workerGenerations(session, browserContextId), 'the unrotated reload keeps the same worker').toEqual(['gen-one']);

                // (b) Rotating fetches the edited module in the new worker; the sibling's worker keeps the old copy.
                state.generation = 'gen-two';

                await page.reload();
                await boot(page, url);

                await expect(startV2, 'the rotated window runs the edited module').toHaveCount(1);
                await expect(secondStart, 'the sibling keeps the module graph its live worker holds').toHaveCount(1);
                await expect(secondStartV2, 'the sibling has not fetched the edited module').toHaveCount(0);

                await expect.poll(() => workerGenerations(session, browserContextId), {timeout: 30000})
                    .toEqual(['gen-one', 'gen-two']);

                // (c) The sibling joins the rotated generation and converges on the edited module.
                await second.reload();
                await boot(second, url);

                await expect(secondStartV2, 'the sibling runs the edited module once it joins').toHaveCount(1);
                await expect(secondStart, 'the edited module replaced the old label').toHaveCount(0);

                await expect.poll(() => workerGenerations(session, browserContextId), {timeout: 30000})
                    .toEqual(['gen-two'])
            } finally {
                await session.detach().catch(() => {})
            }
        } finally {
            await proxy.close()
        }
    })
});
