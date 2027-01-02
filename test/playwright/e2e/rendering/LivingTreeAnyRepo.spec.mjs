import {expect, test}              from '../../fixtures.mjs';
import fs                          from 'node:fs';
import http                        from 'node:http';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import {decodePng}                 from '../utils/pngPixels.mjs';

/**
 * @summary End-to-end verification of `examples/worker/livingTree` for arbitrary public GitHub repositories:
 * fast 500-issue loads (AC-1), live page-by-page tree growth while later pages are in flight (AC-2), Cache Storage
 * same-day zero-request reuse and later-day single `since=` refresh (AC-3), 403 `X-RateLimit-Reset` partial retention
 * and auto-resume (AC-4), memory-only token hygiene across address/storage/console (AC-5), Open Graph preview card
 * metadata and image resolution (AC-6), evenly-spaced sampling notice, and 404/offline error guidance.
 *
 * Uses a real local HTTP mock GitHub REST server injected via `neo-config.json` (`livingTreeApiBase`) so Chromium's
 * real SharedWorker Data Worker executes real network `fetch()` and real browser Cache Storage with zero network flakes.
 */

const
    baseRoute = '/examples/worker/livingTree/index.html?theme=neo-theme-vega-dark',
    neoConfig = JSON.parse(fs.readFileSync(new URL('../../../../examples/worker/livingTree/neo-config.json', import.meta.url), 'utf8'));

/**
 * @summary Builds a synthetic GitHub REST issue/PR page with chronological dates and realistic authors.
 * @param {Object} data
 * @param {Number} data.count        Number of entries on this page.
 * @param {Number} [data.startDay=0] Offset in days from 2022-01-01.
 * @param {Number} data.startNum     First 1-based issue number on this page.
 * @returns {Object[]}
 */
function buildIssuePage({count, startDay=0, startNum}) {
    const authors = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'],
          origin  = Date.parse('2022-01-01T12:00:00Z'),
          items   = [];

    for (let i = 0; i < count; i++) {
        const num       = startNum + i,
              day       = startDay + Math.floor(i * 1.5),
              createdAt = new Date(origin + day * 864e5).toISOString(),
              isPull    = num % 3 === 0,
              isOpen    = num % 7 === 0,
              closedAt  = isOpen ? null : new Date(origin + (day + 2) * 864e5).toISOString(),
              mergedAt  = isPull && !isOpen && num % 6 !== 0 ? closedAt : null;

        items.push({
            body      : `Body text for issue #${num} that should never be stored`,
            closed_at : closedAt,
            created_at: createdAt,
            number    : num,
            ...(isPull ? {pull_request: {merged_at: mergedAt}} : {}),
            state     : isOpen ? 'open' : 'closed',
            title     : `Issue title #${num} that should never be stored`,
            updated_at: closedAt || createdAt,
            user      : {login: authors[num % authors.length]}
        })
    }

    return items
}

/**
 * @summary Starts a real ephemeral local HTTP server mimicking GitHub REST API responses with full CORS headers.
 * @param {Function} handler Async `(req, res, url) => void` request handler.
 * @returns {Promise<{close: Function, origin: String}>}
 */
async function startMockGitHub(handler) {
    const corsHeaders = {
        'access-control-allow-headers' : 'Accept, Authorization',
        'access-control-allow-methods' : 'GET, OPTIONS',
        'access-control-allow-origin'  : '*',
        'access-control-expose-headers': 'Link, Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset'
    };

    const server = http.createServer(async (req, res) => {
        if (req.method === 'OPTIONS') {
            res.writeHead(204, corsHeaders);
            res.end();
            return
        }

        const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);

        res.sendJson = ({body, headers={}, status=200}) => {
            res.writeHead(status, {...corsHeaders, 'content-type': 'application/json', ...headers});
            res.end(JSON.stringify(body))
        };

        await handler(req, res, url)
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    const {port} = server.address();

    return {
        close : () => new Promise(resolve => server.close(resolve)),
        origin: `http://127.0.0.1:${port}`
    }
}

/**
 * @summary Points the Living Tree example's Data Worker `GitHubConnection` at the local mock GitHub server.
 * @param {import('@playwright/test').Page} page
 * @param {String} apiBase
 * @returns {Promise<void>}
 */
async function routeNeoConfig(page, apiBase) {
    await page.route('**/examples/worker/livingTree/neo-config.json*', async route => {
        await route.fulfill({
            body       : JSON.stringify({...neoConfig, livingTreeApiBase: apiBase}),
            contentType: 'application/json',
            status     : 200
        })
    })
}

/**
 * @summary Reads the live WebGL renderer statistics from the SharedWorker's canvas carrier.
 * @param {Object} appWorker
 * @returns {Promise<Object>}
 */
const readStats = appWorker => appWorker.evaluate(() => {
    const desk    = Neo.examples.worker.livingTree.DeskCoordinator,
          carrier = desk.getCarrierWindow();

    return carrier?.canvas?.renderer?.getStats?.({canvasId: desk.sceneId, windowId: carrier.windowId}) ?? null
});

test.describe('examples/worker/livingTree — any public repository', () => {
    test.setTimeout(60000);
    test.use({contextOptions: {reducedMotion: 'reduce'}});

    let appWorker, mockServer;

    test.afterEach(async () => {
        await appWorker?.close();
        appWorker = null;
        await mockServer?.close();
        mockServer = null
    });

    test('AC-1: loads and presents a 500-issue repository via ?repo=owner/name through canvas settlement', async ({browser, page}, testInfo) => {
        const requests = [];

        mockServer = await startMockGitHub((req, res, url) => {
            const pageNum = Number(url.searchParams.get('page') || 1);

            requests.push({direction: url.searchParams.get('direction'), page: pageNum, sort: url.searchParams.get('sort')});

            res.sendJson({
                body   : buildIssuePage({count: 100, startDay: (pageNum - 1) * 160, startNum: (pageNum - 1) * 100 + 1}),
                headers: {link: `<${mockServer.origin}/repos/acme/five-hundred/issues?page=5>; rel="last"`}
            })
        });

        await routeNeoConfig(page, mockServer.origin);

        const startedAt = Date.now();

        await page.goto(`${baseRoute}&repo=acme/five-hundred`);
        await expect(page.locator('h1')).toHaveText('acme/five-hundred', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toContainText('500 lights', {timeout: 15000});

        const counterElapsedMs = Date.now() - startedAt;

        appWorker = await attachPageSharedAppWorker({browser, page});
        await expect.poll(async () => {
            const stats = await readStats(appWorker);

            return Boolean(
                stats
                && stats.rows === 500
                && (stats.uploaded?.nodes ?? 0) >= 500
                && stats.frames > 0
                && !stats.owed
                && (stats.windows?.[0]?.copies ?? 0) > 0
            )
        }, {timeout: 20000}).toBe(true);

        const presentedElapsedMs = Date.now() - startedAt,
              finalStats         = await readStats(appWorker);

        testInfo.annotations.push({
            description: `counter=${counterElapsedMs}ms, presented=${presentedElapsedMs}ms, rows=${finalStats.rows}, uploadedNodes=${finalStats.uploaded.nodes}, frames=${finalStats.frames}, copies=${finalStats.windows[0].copies}`,
            type       : 'loopback-500-row-timing'
        });
        console.log(`[LivingTreeAnyRepo] 500-row loopback timing: counter=${counterElapsedMs}ms, presented=${presentedElapsedMs}ms, rows=${finalStats.rows}, uploadedNodes=${finalStats.uploaded.nodes}, frames=${finalStats.frames}, copies=${finalStats.windows[0].copies}`);

        expect(presentedElapsedMs, '500-issue repo loads and presents on canvas within deterministic CI budget').toBeLessThan(20000);
        expect(requests.map(r => r.page)).toEqual([1, 2, 3, 4, 5]);
        expect(requests.every(r => r.sort === 'created' && r.direction === 'asc')).toBe(true)
    });

    test('AC-2: tree visibly grows page-by-page while later pages are still in flight', async ({browser, page}) => {
        let releasePage2, releasePage3;
        const page2Gate = new Promise(resolve => {releasePage2 = resolve}),
              page3Gate = new Promise(resolve => {releasePage3 = resolve});

        mockServer = await startMockGitHub(async (req, res, url) => {
            const pageNum = Number(url.searchParams.get('page') || 1);

            if (pageNum === 2) {
                await page2Gate
            } else if (pageNum === 3) {
                await page3Gate
            }

            res.sendJson({
                body   : buildIssuePage({count: 100, startDay: (pageNum - 1) * 180, startNum: (pageNum - 1) * 100 + 1}),
                headers: {link: `<${mockServer.origin}/repos/acme/progressive/issues?page=3>; rel="last"`}
            })
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(`${baseRoute}&repo=acme/progressive`);
        await expect(page.locator('canvas.living-tree-canvas')).toBeVisible({timeout: 20000});
        appWorker = await attachPageSharedAppWorker({browser, page});

        // While page 2 is still blocked in flight, page 1 is already rendered in the 3D scene
        await expect(page.locator('.living-tree-count')).toContainText('100 lights', {timeout: 15000});
        await expect.poll(async () => (await readStats(appWorker)).uploaded?.nodes ?? 0, {timeout: 15000}).toBeGreaterThanOrEqual(100);
        const nodesAfterPage1 = (await readStats(appWorker)).uploaded.nodes;

        // Release page 2 while page 3 remains in flight -> nodeCount grows strictly
        releasePage2();
        await expect(page.locator('.living-tree-count')).toContainText('200 lights', {timeout: 15000});
        await expect.poll(async () => (await readStats(appWorker)).uploaded?.nodes ?? 0, {timeout: 15000}).toBeGreaterThan(nodesAfterPage1);
        const nodesAfterPage2 = (await readStats(appWorker)).uploaded.nodes;

        // Release page 3 -> tree finishes at 300 lights with strictly more rendered nodes
        releasePage3();
        await expect(page.locator('.living-tree-count')).toContainText('300 lights', {timeout: 15000});
        await expect.poll(async () => (await readStats(appWorker)).uploaded?.nodes ?? 0, {timeout: 15000}).toBeGreaterThan(nodesAfterPage2)
    });

    test('AC-3: same-day reload makes 0 API requests; later-day reload makes 1 request with since=', async ({page}) => {
        const requests = [];

        mockServer = await startMockGitHub((req, res, url) => {
            requests.push(url.href);

            if (url.searchParams.has('since')) {
                res.sendJson({body: buildIssuePage({count: 1, startDay: 500, startNum: 201})});
                return
            }

            const pageNum = Number(url.searchParams.get('page') || 1);

            res.sendJson({
                body   : buildIssuePage({count: 100, startDay: (pageNum - 1) * 180, startNum: (pageNum - 1) * 100 + 1}),
                headers: {link: `<${mockServer.origin}/repos/acme/cached/issues?page=2>; rel="last"`}
            })
        });

        await routeNeoConfig(page, mockServer.origin);

        // 1. Initial load fetches 2 pages and populates Cache Storage
        await page.goto(`${baseRoute}&repo=acme/cached`);
        await expect(page.locator('.living-tree-count')).toContainText('200 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-progress')).toBeHidden({timeout: 15000});
        expect(requests).toHaveLength(2);

        // 2. Reload on the same UTC day -> ZERO requests to GitHub
        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('200 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-progress')).toBeHidden({timeout: 15000});
        expect(requests, 'same-day reload must make 0 GitHub API requests').toHaveLength(0);

        // 3. Age the cached entry's fetchedDay to simulate a later UTC day
        const aged = await page.evaluate(async () => {
            const cache = await caches.open('neo-living-tree-github-v1'),
                  key   = 'https://living-tree.cache/v1/repos/acme/cached',
                  hit   = await cache.match(key);

            if (!hit) return false;

            const payload = await hit.json();

            payload.fetchedDay = '2025-01-01';
            await cache.put(key, new Response(JSON.stringify(payload), {headers: {'content-type': 'application/json'}}));
            return true
        });

        expect(aged).toBe(true);

        // 4. Reload on the simulated later day -> exactly 1 request carrying `since=`, merging the new entry
        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('201 lights', {timeout: 15000});
        expect(requests, 'later-day reload must make exactly 1 request').toHaveLength(1);
        expect(requests[0]).toContain('since=')
    });

    test('AC-4: rate-limited 403 keeps partial tree visible, displays resume time, and resumes after reset', async ({browser, page}) => {
        let page2Attempts = 0;

        mockServer = await startMockGitHub((req, res, url) => {
            const pageNum = Number(url.searchParams.get('page') || 1);

            if (pageNum === 1) {
                res.sendJson({
                    body   : buildIssuePage({count: 100, startDay: 0, startNum: 1}),
                    headers: {link: `<${mockServer.origin}/repos/acme/rate-limited/issues?page=2>; rel="last"`}
                });
                return
            }

            page2Attempts++;

            if (page2Attempts === 1) {
                const resetSec = Math.ceil((Date.now() + 2500) / 1000);

                res.sendJson({
                    body   : {message: 'API rate limit exceeded'},
                    headers: {
                        'x-ratelimit-remaining': '0',
                        'x-ratelimit-reset'    : String(resetSec)
                    },
                    status: 403
                });
                return
            }

            res.sendJson({body: buildIssuePage({count: 100, startDay: 200, startNum: 101})})
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(`${baseRoute}&repo=acme/rate-limited`);
        await expect(page.locator('.living-tree-count')).toContainText('100 lights', {timeout: 15000});

        // Partial tree stays visible while the rate-limit banner shows the resume time from X-RateLimit-Reset
        const warning = page.locator('.living-tree-warning');

        await expect(warning).toBeVisible({timeout: 15000});
        await expect(warning).toContainText('rate limit reached');
        await expect(warning).toContainText('100 lights');
        await expect(warning).toContainText('UTC');

        appWorker = await attachPageSharedAppWorker({browser, page});
        await expect.poll(async () => (await readStats(appWorker)).uploaded?.nodes ?? 0, {timeout: 15000}).toBeGreaterThanOrEqual(100);

        // Once the near-term reset time passes, loading resumes automatically and completes all 200 lights
        await expect(page.locator('.living-tree-count')).toContainText('200 lights', {timeout: 15000});
        await expect(warning).toBeHidden({timeout: 15000});
        expect(page2Attempts).toBe(2)
    });

    test('AC-5: personal token authorizes requests in memory only and never appears in URL, storage, or console', async ({page}) => {
        const secretToken  = 'ghp_E2eMemoryOnlySecretToken424242',
              consoleLines = [],
              seenAuth     = [];

        page.on('console', msg => consoleLines.push(msg.text()));

        mockServer = await startMockGitHub((req, res) => {
            seenAuth.push(req.headers.authorization || null);
            res.sendJson({body: buildIssuePage({count: 40, startDay: 0, startNum: 1})})
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(baseRoute);
        await expect(page.locator('canvas.living-tree-canvas')).toBeVisible({timeout: 20000});

        // Open the optional token panel and enter the token
        await page.getByRole('button', {name: 'GitHub token for larger repositories'}).click();
        const tokenInput = page.getByLabel('Personal GitHub token');

        await expect(tokenInput).toBeVisible();
        await tokenInput.fill(secretToken);
        await page.locator('.living-tree-token-apply').click();
        await expect(page.locator('.living-tree-token-note')).toContainText('active in memory only');

        // Enter a repository and submit via Enter
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/token-check');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-count')).toContainText('40 lights', {timeout: 15000});

        // Verify the Data Worker actually sent the Bearer header
        expect(seenAuth).toContain(`Bearer ${secretToken}`);

        // 1. Address bar contains ?repo=acme/token-check and NEVER contains the token
        expect(page.url()).toContain('repo=acme/token-check');
        expect(page.url()).not.toContain(secretToken);

        // 2. Storage (localStorage, sessionStorage, Cache Storage, DOM) NEVER contains the token
        const storageAudit = await page.evaluate(async secret => {
            const localDump   = JSON.stringify(localStorage),
                  sessionDump = JSON.stringify(sessionStorage),
                  domDump     = document.documentElement.outerHTML,
                  cacheChunks = [];

            for (const name of await caches.keys()) {
                const cache = await caches.open(name);

                for (const req of await cache.keys()) {
                    const res = await cache.match(req);

                    cacheChunks.push(req.url, res ? await res.text() : '')
                }
            }

            const cacheDump = cacheChunks.join('\n');

            return {
                inCache  : cacheDump.includes(secret),
                inDom    : domDump.includes(secret),
                inLocal  : localDump.includes(secret),
                inSession: sessionDump.includes(secret)
            }
        }, secretToken);

        expect(storageAudit).toEqual({inCache: false, inDom: false, inLocal: false, inSession: false});

        // 3. Console logs NEVER contain the token
        expect(consoleLines.join('\n')).not.toContain(secretToken)
    });

    test('AC-6: Open Graph and Twitter social preview metadata are present and og:image resolves cleanly', async ({page}) => {
        await page.goto(baseRoute);

        const meta = await page.evaluate(() => {
            const get = selector => document.head.querySelector(selector)?.getAttribute('content') || '';

            return {
                description       : get('meta[name="description"]'),
                ogDescription     : get('meta[property="og:description"]'),
                ogImage           : get('meta[property="og:image"]'),
                ogTitle           : get('meta[property="og:title"]'),
                ogType            : get('meta[property="og:type"]'),
                title             : document.title,
                twitterCard       : get('meta[name="twitter:card"]'),
                twitterDescription: get('meta[name="twitter:description"]'),
                twitterImage      : get('meta[name="twitter:image"]'),
                twitterTitle      : get('meta[name="twitter:title"]')
            }
        });

        expect(meta.title).toContain('The Living Tree');
        expect(meta.ogTitle).toContain('The Living Tree');
        expect(meta.ogDescription.length).toBeGreaterThan(30);
        expect(meta.ogType).toBe('website');
        expect(meta.ogImage).toMatch(/^https:\/\/.+\/living-tree-preview\.png$/);
        expect(meta.twitterCard).toBe('summary_large_image');
        expect(meta.twitterTitle).toContain('The Living Tree');
        expect(meta.twitterDescription.length).toBeGreaterThan(20);
        expect(meta.twitterImage).toBe(meta.ogImage);

        const previewPath = new URL(meta.ogImage).pathname,
              response    = await page.request.get(previewPath);

        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toContain('image/png');

        const png = decodePng(await response.body());

        expect(png.width).toBe(1200);
        expect(png.height).toBe(630)
    });

    test('displays evenly-spaced sampling notice above 6,000 entries and actionable errors on 404 and offline', async ({page}) => {
        const sampledPages = [];

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.pathname.includes('/acme/giant/')) {
                const pageNum = Number(url.searchParams.get('page') || 1);

                sampledPages.push(pageNum);
                res.sendJson({
                    body   : buildIssuePage({count: 2, startDay: (pageNum - 1) * 10, startNum: (pageNum - 1) * 100 + 1}),
                    headers: {link: `<${mockServer.origin}/repos/acme/giant/issues?page=240>; rel="last"`}
                });
                return
            }

            if (url.pathname.includes('/acme/missing/')) {
                res.sendJson({body: {message: 'Not Found'}, status: 404});
                return
            }

            // Simulate offline/network failure by abruptly closing the socket
            req.socket.destroy()
        });

        await routeNeoConfig(page, mockServer.origin);

        // 1. Giant 24,000-entry repo samples 60 evenly-spaced whole pages and shows "every 4th of 24,000"
        await page.goto(`${baseRoute}&repo=acme/giant`);
        await expect(page.locator('.living-tree-notice')).toContainText('every 4th of 24,000', {timeout: 20000});
        expect(sampledPages).toHaveLength(60);
        expect(sampledPages[0]).toBe(1);
        expect(sampledPages.at(-1)).toBe(240);

        // 2. Private or unknown 404 repo renders a clear sentence and concrete next step
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/missing');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-error')).toContainText('Could not find acme/missing, or it is private', {timeout: 15000});

        // 3. Offline / network error renders a clear sentence and concrete next step
        await repoInput.fill('acme/offline');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-error')).toContainText('Could not reach GitHub', {timeout: 15000})
    });

    test('follows paginated incremental since= responses and recovers budget-paused refreshes without missing rows', async ({page}) => {
        const requests      = [],
              row3Updated   = '2025-02-10T12:00:00Z',
              row103Updated = '2025-02-09T12:00:00Z',
              page1Changes  = Array.from({length: 100}, (_, index) => {
                  const num = index + 3;

                  return {
                      closed_at : null,
                      created_at: `2025-01-${String((index % 28) + 1).padStart(2, '0')}T10:00:00Z`,
                      number    : num,
                      state     : 'open',
                      updated_at: num === 3 ? row3Updated : '2025-02-01T10:00:00Z',
                      user      : {login: 'alice'}
                  }
              }),
              page2Changes  = [{
                  closed_at : null,
                  created_at: '2025-02-08T10:00:00Z',
                  number    : 103,
                  state     : 'open',
                  updated_at: row103Updated,
                  user      : {login: 'bob'}
              }];

        mockServer = await startMockGitHub((req, res, url) => {
            requests.push(url.href);

            if (url.pathname.includes('/acme/paged-since/')) {
                if (url.searchParams.get('after') === 'p2') {
                    res.sendJson({body: page2Changes});
                    return
                }

                if (url.searchParams.get('since') === row3Updated) {
                    res.sendJson({body: []});
                    return
                }

                if (url.searchParams.has('since')) {
                    res.sendJson({
                        body   : page1Changes,
                        headers: {link: `<${mockServer.origin}/repos/acme/paged-since/issues?state=all&sort=created&direction=asc&per_page=100&since=2024-06-05T09%3A00%3A00Z&after=p2>; rel="next"`}
                    });
                    return
                }

                res.sendJson({body: buildIssuePage({count: 2, startDay: 0, startNum: 1})});
                return
            }

            // 61-page incremental refresh exceeding the 60-request unauthenticated budget
            if (url.pathname.includes('/acme/refresh-budget/')) {
                if (url.searchParams.has('since') || url.searchParams.has('after')) {
                    const batch = Number(url.searchParams.get('after') || 1),
                          start = 3 + (batch - 1) * 2,
                          body  = [
                              {
                                  closed_at : null,
                                  created_at: '2025-01-05T00:00:00Z',
                                  number    : start,
                                  state     : 'open',
                                  updated_at: batch === 1 ? row3Updated : '2025-02-01T00:00:00Z',
                                  user      : {login: 'alice'}
                              },
                              {
                                  closed_at : null,
                                  created_at: '2025-01-06T00:00:00Z',
                                  number    : start + 1,
                                  state     : 'open',
                                  updated_at: batch === 61 ? row103Updated : '2025-02-01T00:00:00Z',
                                  user      : {login: 'bob'}
                              }
                          ],
                          next  = batch < 61
                              ? `<${mockServer.origin}/repos/acme/refresh-budget/issues?state=all&sort=created&direction=asc&per_page=100&after=${batch + 1}>; rel="next"`
                              : null;

                    res.sendJson({body, headers: next ? {link: next} : {}});
                    return
                }

                res.sendJson({body: buildIssuePage({count: 2, startDay: 0, startNum: 1})})
            }
        });

        await routeNeoConfig(page, mockServer.origin);

        // 1. Multi-page incremental refresh completes within budget and keeps row 103
        await page.goto(`${baseRoute}&repo=acme/paged-since`);
        await expect(page.locator('.living-tree-count')).toContainText('2 lights', {timeout: 15000});

        await page.evaluate(async () => {
            const cache   = await caches.open('neo-living-tree-github-v1'),
                  key     = 'https://living-tree.cache/v1/repos/acme/paged-since',
                  payload = await (await cache.match(key)).json();

            payload.fetchedDay    = '2024-06-10';
            payload.lastUpdatedAt = '2024-06-05T09:00:00Z';
            await cache.put(key, new Response(JSON.stringify(payload), {headers: {'content-type': 'application/json'}}))
        });

        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('103 lights', {timeout: 15000});
        expect(requests).toHaveLength(2);

        // Verify cache committed row 3's updated_at only after page 2 completed and retained row 103
        const committedCache = await page.evaluate(async () => {
            const cache = await caches.open('neo-living-tree-github-v1');

            return (await cache.match('https://living-tree.cache/v1/repos/acme/paged-since')).json()
        });

        expect(committedCache.items).toHaveLength(103);
        expect(committedCache.items.some(item => item.n === 103)).toBe(true);
        expect(committedCache.lastUpdatedAt).toBe(row3Updated);
        expect(committedCache.refreshIncomplete).toBe(false);

        // 2. Budget-exhausted incremental refresh surfaces incomplete status, keeps prior cursor, and recovers remaining rows
        await page.goto(`${baseRoute}&repo=acme/refresh-budget`);
        await expect(page.locator('.living-tree-count')).toContainText('2 lights', {timeout: 15000});

        await page.evaluate(async () => {
            const cache   = await caches.open('neo-living-tree-github-v1'),
                  key     = 'https://living-tree.cache/v1/repos/acme/refresh-budget',
                  payload = await (await cache.match(key)).json();

            payload.fetchedDay    = '2024-06-10';
            payload.lastUpdatedAt = '2024-06-05T09:00:00Z';
            await cache.put(key, new Response(JSON.stringify(payload), {headers: {'content-type': 'application/json'}}))
        });

        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('122 lights', {timeout: 20000});
        await expect(page.locator('.living-tree-notice')).toContainText('Incremental refresh paused at the request limit', {timeout: 15000});
        await expect(page.locator('.living-tree-retry-button')).toContainText('Load remaining');
        expect(requests).toHaveLength(60);

        const pausedCache = await page.evaluate(async () => {
            const cache = await caches.open('neo-living-tree-github-v1');

            return (await cache.match('https://living-tree.cache/v1/repos/acme/refresh-budget')).json()
        });

        expect(pausedCache.lastUpdatedAt).toBe('2024-06-05T09:00:00Z');
        expect(pausedCache.refreshIncomplete).toBe(true);
        expect(pausedCache.pendingRefreshUrl).toContain('after=61');

        // Continuing loads page 61, reaches all 124 lights, clears the notice, and commits freshness
        requests.length = 0;
        await page.locator('.living-tree-retry-button').click();
        await expect(page.locator('.living-tree-count')).toContainText('124 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).toBeHidden({timeout: 15000});
        expect(requests).toHaveLength(1);
    });

    test('samples bulk-updated 6,100-entry cursor repos across creation years and identifies partial coverage when capped', async ({browser, page}) => {
        const originMs      = Date.parse('2019-01-01T12:00:00Z'),
              endMs         = Date.parse('2026-12-01T12:00:00Z'),
              sharedUpdated = '2026-12-15T00:00:00Z',
              totalEntries  = 6100,
              bulkRequests  = [],
              makeEntry     = num => {
                  const ratio     = (num - 1) / (totalEntries - 1),
                        createdAt = new Date(Math.round(originMs + ratio * (endMs - originMs))).toISOString();

                  return {
                      closed_at : null,
                      created_at: createdAt,
                      number    : num,
                      state     : 'open',
                      updated_at: sharedUpdated,
                      user      : {login: `dev${num % 6}`}
                  }
              },
              makeSlice     = pageNum => {
                  const start = (pageNum - 1) * 100 + 1,
                        end   = Math.min(totalEntries, start + 99),
                        rows  = [];

                  for (let n = start; n <= end; n++) {
                      rows.push(makeEntry(n))
                  }

                  return rows
              };

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.pathname.includes('/acme/bulk-updated/')) {
                bulkRequests.push(url.href);

                if (url.searchParams.get('direction') === 'desc') {
                    res.sendJson({body: [makeEntry(totalEntries)]});
                    return
                }

                const pageNum = Number(url.searchParams.get('page') || 1),
                      next    = pageNum < 61
                          ? `<${mockServer.origin}/repos/acme/bulk-updated/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-${pageNum + 1}>; rel="next"`
                          : null;

                res.sendJson({body: makeSlice(pageNum), headers: next ? {link: next} : {}});
                return
            }

            if (url.pathname.includes('/acme/opaque-capped/')) {
                if (url.searchParams.get('direction') === 'desc') {
                    res.sendJson({body: [makeEntry(totalEntries)]});
                    return
                }

                if (url.searchParams.has('after') || Number(url.searchParams.get('page') || 1) > 1) {
                    res.sendJson({body: {message: 'Pagination limit reached'}, status: 422});
                    return
                }

                res.sendJson({
                    body   : makeSlice(1),
                    headers: {link: `<${mockServer.origin}/repos/acme/opaque-capped/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-2>; rel="next"`}
                })
            }
        });

        await routeNeoConfig(page, mockServer.origin);

        // 1. Bulk-updated 6,100-entry cursor repo samples across 2019–2026 in strict chronological order
        await page.goto(`${baseRoute}&repo=acme/bulk-updated`);
        await expect(page.locator('.living-tree-count')).toContainText('5,900 lights', {timeout: 25000});
        await expect(page.locator('.living-tree-notice')).toContainText('Sampled: 5,900 of 6,100 across 2019–2026', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).not.toContainText('every 2nd');
        expect(bulkRequests.length).toBeLessThanOrEqual(60);

        appWorker = await attachPageSharedAppWorker({browser, page});
        const retained = await appWorker.evaluate(() => {
            const tickets = Neo.examples.worker.livingTree.TreeState.stores.tickets,
                  items   = tickets.items;

            let   running = 0;
            const colIds  = tickets.columns.numbers.map(gap => running += gap);

            return {
                colMatchesItems: colIds.length === items.length && colIds.every((id, i) => id === items[i].id),
                count          : tickets.count,
                firstDate      : items[0]?.createdAt || '',
                firstId        : items[0]?.id || 0,
                hasMiddle      : items.some(row => row.id >= 2900 && row.id <= 3200),
                lastDate       : items.at(-1)?.createdAt || '',
                lastId         : items.at(-1)?.id || 0
            }
        });

        expect(retained.count).toBe(5900);
        expect(retained.firstId).toBe(1);
        expect(retained.hasMiddle).toBe(true);
        expect(retained.lastId).toBe(6100);
        expect(retained.firstDate.startsWith('2019-')).toBe(true);
        expect(retained.lastDate.startsWith('2026-')).toBe(true);
        expect(retained.colMatchesItems).toBe(true);

        // 2. Capped cursor endpoint visibly identifies partial history and never claims "every Kth"
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/opaque-capped');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-count')).toContainText('100 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).toContainText('Partial history: showing 100 of ~6,100 (2019)', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).not.toContainText('every ')
    });

    test('publishes page 1 before a rate-limited size probe, renders canvas during pause, resumes without duplicates, and clears date on empty repo', async ({browser, page}) => {
        let probeAttempts = 0;

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.pathname.includes('/acme/empty-repo/')) {
                res.sendJson({body: []});
                return
            }

            if (url.searchParams.get('direction') === 'desc') {
                probeAttempts++;

                if (probeAttempts === 1) {
                    const resetSec = Math.ceil((Date.now() + 2500) / 1000);

                    res.sendJson({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    });
                    return
                }

                res.sendJson({body: buildIssuePage({count: 1, startDay: 260, startNum: 105})});
                return
            }

            if (url.searchParams.get('after') === 'cursor-p2') {
                res.sendJson({body: buildIssuePage({count: 5, startDay: 200, startNum: 101})});
                return
            }

            res.sendJson({
                body   : buildIssuePage({count: 100, startDay: 0, startNum: 1}),
                headers: {link: `<${mockServer.origin}/repos/acme/probe-limited/issues?state=all&sort=created&direction=asc&per_page=100&after=cursor-p2>; rel="next"`}
            })
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(`${baseRoute}&repo=acme/probe-limited`);

        const warning = page.locator('.living-tree-warning');

        await expect(warning).toBeVisible({timeout: 15000});
        await expect(warning).toContainText('Showing 100 lights so far');
        await expect(page.locator('.living-tree-count')).toContainText('100 lights');

        appWorker = await attachPageSharedAppWorker({browser, page});

        // During the probe pause, both Store and Canvas Worker already hold and present page 1's 100 rows
        const duringPause = await appWorker.evaluate(() => ({
            storeCount: Neo.examples.worker.livingTree.TreeState.stores.tickets.count
        }));

        expect(duringPause.storeCount).toBe(100);
        await expect.poll(async () => {
            const stats = await readStats(appWorker);

            return Boolean(stats && stats.rows >= 100 && (stats.uploaded?.nodes ?? 0) >= 100 && stats.frames > 0)
        }, {timeout: 15000}).toBe(true);

        // Automatic continuation after reset reaches 105 unique lights with zero duplicates
        await expect(page.locator('.living-tree-count')).toContainText('105 lights', {timeout: 15000});
        await expect(warning).toBeHidden({timeout: 15000});
        expect(probeAttempts).toBe(2);

        const afterResume = await appWorker.evaluate(() => {
            const items = Neo.examples.worker.livingTree.TreeState.stores.tickets.items;

            return {
                count : items.length,
                unique: new Set(items.map(row => row.id)).size
            }
        });

        expect(afterResume).toEqual({count: 105, unique: 105});
        await expect(page.locator('.living-tree-date')).not.toHaveText('');

        // Switching to an empty repository clears the previous date readout alongside counts
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/empty-repo');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-error')).toContainText('has no public issues or pull requests yet', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toBeHidden();
        await expect(page.locator('.living-tree-date')).toHaveText('')
    })
});
