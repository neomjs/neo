import {expect, test}              from '../../fixtures.mjs';
import fs                          from 'node:fs';
import http                        from 'node:http';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import {decodePng}                 from '../utils/pngPixels.mjs';

/**
 * @summary End-to-end verification of `examples/worker/livingTree` for arbitrary public GitHub repositories:
 * fast 500-issue dual-cursor loads (AC-1), live page-by-page tree growth while later pages are in flight (AC-2),
 * Cache Storage same-day zero-request reuse and later-day single `since=` refresh (AC-3), 403 `X-RateLimit-Reset`
 * partial retention and auto-resume (AC-4), memory-only token hygiene across address/storage/console (AC-5),
 * Open Graph preview card metadata and image resolution (AC-6), dual-cursor partial coverage for large repositories,
 * mid-load incomplete-stop reporting, cross-origin Link refusal, path-traversal rejection, and 404/offline errors.
 *
 * Uses a real local HTTP mock GitHub REST server injected via `neo-config.json` (`livingTreeApiBase`) that enforces
 * GitHub's real `page > 10` 422 wall so Chromium's real SharedWorker Data Worker executes real network `fetch()` and
 * real browser Cache Storage with zero network flakes.
 */

const
    baseRoute = '/examples/worker/livingTree/index.html?theme=neo-theme-vega-dark',
    neoConfig = JSON.parse(fs.readFileSync(new URL('../../../../examples/worker/livingTree/neo-config.json', import.meta.url), 'utf8'));

/**
 * @summary Builds a synthetic GitHub REST issue/PR list with chronological dates and realistic authors.
 * @param {Object} data
 * @param {Number} data.count          Total entries to build.
 * @param {Number} [data.endMs]        Optional explicit end epoch ms for linear date distribution.
 * @param {Number} [data.startDay=0]   Offset in days from 2022-01-01 when `endMs` is omitted.
 * @param {Number} [data.startMs]      Optional explicit start epoch ms for linear date distribution.
 * @param {Number} [data.startNum=1]   First 1-based issue number.
 * @param {String} [data.updatedAt]    Optional shared `updated_at` timestamp.
 * @returns {Object[]}
 */
function buildIssueList({count, endMs=null, startDay=0, startMs=null, startNum=1, updatedAt=null}) {
    const authors = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'],
          origin  = startMs ?? Date.parse('2022-01-01T12:00:00Z'),
          items   = [];

    for (let i = 0; i < count; i++) {
        const num       = startNum + i,
              createdMs = endMs != null && count > 1
                  ? Math.round(origin + (i / (count - 1)) * (endMs - origin))
                  : origin + (startDay + Math.floor(i * 1.5)) * 864e5,
              createdAt = new Date(createdMs).toISOString(),
              isPull    = num % 3 === 0,
              isOpen    = num % 7 === 0,
              closedAt  = isOpen ? null : new Date(createdMs + 2 * 864e5).toISOString(),
              mergedAt  = isPull && !isOpen && num % 6 !== 0 ? closedAt : null;

        items.push({
            body      : `Body text for issue #${num} that should never be stored`,
            closed_at : closedAt,
            created_at: createdAt,
            number    : num,
            ...(isPull ? {pull_request: {merged_at: mergedAt}} : {}),
            state     : isOpen ? 'open' : 'closed',
            title     : `Issue title #${num} that should never be stored`,
            updated_at: updatedAt || closedAt || createdAt,
            user      : {login: authors[num % authors.length]}
        })
    }

    return items
}

/**
 * @summary Serves one cursor-paginated `asc` or `desc` page from an ascending item array with GitHub `Link: rel="next"` headers.
 * @param {Object}   data
 * @param {Object[]} data.items  Ascending chronological list of raw issues.
 * @param {String}   data.origin Mock server origin.
 * @param {String}   data.repo   Repository slug (`owner/name`).
 * @param {Object}   data.res    HTTP response with `sendJson`.
 * @param {URL}      data.url    Parsed request URL.
 * @returns {{direction: String, offset: Number, sliceLength: Number}}
 */
function sendCursorPage({items, origin, repo, res, url}) {
    const direction = url.searchParams.get('direction') === 'desc' ? 'desc' : 'asc',
          perPage   = Math.max(1, Number(url.searchParams.get('per_page') || 100)),
          after     = url.searchParams.get('after'),
          since     = url.searchParams.get('since'),
          offset    = after ? Number(after.replace(/^(?:asc|desc)-/, '')) : 0,
          source    = since ? items.filter(item => (item.updated_at || item.created_at || '') >= since) : items,
          ordered   = direction === 'desc' ? [...source].reverse() : source,
          slice     = ordered.slice(offset, offset + perPage),
          nextOff   = offset + slice.length,
          headers   = {};

    if (nextOff < ordered.length) {
        const sinceQuery = since ? `&since=${encodeURIComponent(since)}` : '';

        headers.link = `<${origin}/repos/${repo}/issues?direction=${direction}&per_page=${perPage}&sort=created&state=all${sinceQuery}&after=${direction}-${nextOff}>; rel="next"`
    }

    res.sendJson({body: slice, headers});

    return {direction, offset, sliceLength: slice.length}
}

/**
 * @summary Starts a real ephemeral local HTTP server mimicking GitHub REST API responses with CORS and `page > 10` 422 enforcement.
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

        const pageParam = Number(url.searchParams.get('page') || 0),
              cursor    = url.searchParams.get('after') || url.searchParams.get('before');

        if (pageParam > 10 && !cursor) {
            res.sendJson({
                body  : {message: 'Pagination with the page parameter is not supported for large datasets, please use cursor based pagination'},
                status: 422
            });
            return
        }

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
        const items    = buildIssueList({count: 500}),
              requests = [];

        mockServer = await startMockGitHub((req, res, url) => {
            requests.push({
                direction: url.searchParams.get('direction'),
                page     : Number(url.searchParams.get('page') || 0),
                sort     : url.searchParams.get('sort')
            });

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/five-hundred', res, url})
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
        expect(requests[0].direction).toBe('asc');
        expect(requests[1].direction).toBe('desc');
        expect(requests.every(r => r.sort === 'created' && r.page === 0)).toBe(true)
    });

    test('AC-2: tree visibly grows page-by-page while later pages are still in flight', async ({browser, page}) => {
        const items = buildIssueList({count: 300});
        let releasePage2, releasePage3;
        const page2Gate = new Promise(resolve => {releasePage2 = resolve}),
              page3Gate = new Promise(resolve => {releasePage3 = resolve});

        mockServer = await startMockGitHub(async (req, res, url) => {
            const direction = url.searchParams.get('direction'),
                  after     = url.searchParams.get('after');

            if (direction === 'desc' && !after) {
                await page2Gate
            } else if (direction === 'asc' && after === 'asc-100') {
                await page3Gate
            }

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/progressive', res, url})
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
        const items    = buildIssueList({count: 150}),
              requests = [];

        mockServer = await startMockGitHub((req, res, url) => {
            requests.push(url.href);

            if (url.searchParams.has('since')) {
                res.sendJson({body: buildIssueList({count: 1, startDay: 500, startNum: 151})});
                return
            }

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/cached', res, url})
        });

        await routeNeoConfig(page, mockServer.origin);

        // 1. Initial load fetches 2 dual-cursor pages (1 asc + 1 overlapping desc) and populates Cache Storage
        await page.goto(`${baseRoute}&repo=acme/cached`);
        await expect(page.locator('.living-tree-count')).toContainText('150 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-progress')).toBeHidden({timeout: 15000});
        expect(requests).toHaveLength(2);

        // 2. Reload on the same UTC day -> ZERO requests to GitHub
        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('150 lights', {timeout: 15000});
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
        await expect(page.locator('.living-tree-count')).toContainText('151 lights', {timeout: 15000});
        expect(requests, 'later-day reload must make exactly 1 request').toHaveLength(1);
        expect(requests[0]).toContain('since=')
    });

    test('AC-4: rate-limited 403 keeps partial tree visible, displays resume time, and resumes after reset', async ({browser, page}) => {
        const items        = buildIssueList({count: 150});
        let   descAttempts = 0;

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.searchParams.get('direction') === 'desc') {
                descAttempts++;

                if (descAttempts === 1) {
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
            }

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/rate-limited', res, url})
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

        // Once the near-term reset time passes, loading resumes automatically and completes all 150 lights
        await expect(page.locator('.living-tree-count')).toContainText('150 lights', {timeout: 15000});
        await expect(warning).toBeHidden({timeout: 15000});
        expect(descAttempts).toBe(2)
    });

    test('AC-5: personal token authorizes requests in memory only and never appears in URL, storage, or console', async ({page}) => {
        const secretToken  = 'ghp_E2eMemoryOnlySecretToken424242',
              consoleLines = [],
              seenAuth     = [];

        page.on('console', msg => consoleLines.push(msg.text()));

        mockServer = await startMockGitHub((req, res) => {
            seenAuth.push(req.headers.authorization || null);
            res.sendJson({body: buildIssueList({count: 40})})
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

    test('grows a large repository from both ends via alternating cursors without page > 10 and reports actionable 404/offline errors', async ({browser, page}) => {
        const giantItems = buildIssueList({
                  count    : 6500,
                  endMs    : Date.parse('2026-12-01T12:00:00Z'),
                  startMs  : Date.parse('2019-01-01T12:00:00Z'),
                  updatedAt: '2026-12-15T00:00:00Z'
              }),
              giantRequests = [];

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.pathname.includes('/acme/giant/')) {
                giantRequests.push({
                    direction: url.searchParams.get('direction'),
                    page     : Number(url.searchParams.get('page') || 0)
                });
                sendCursorPage({items: giantItems, origin: mockServer.origin, repo: 'acme/giant', res, url});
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

        // 1. Giant 6,500-entry repo alternates 30 asc + 30 desc cursors, loads first 3,000 + last 3,000 across 2019–2026
        await page.goto(`${baseRoute}&repo=acme/giant`);
        await expect(page.locator('.living-tree-count')).toContainText('6,000 lights', {timeout: 25000});
        await expect(page.locator('.living-tree-notice')).toContainText('Partial history: 6,000 loaded — first 3,000 and last 3,000 (2019–2026)', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).not.toContainText('every ');
        await expect(page.locator('.living-tree-retry-button')).toContainText('Load remaining');

        expect(giantRequests).toHaveLength(60);
        expect(giantRequests.every(r => r.page === 0)).toBe(true);
        expect(giantRequests.filter(r => r.direction === 'asc')).toHaveLength(30);
        expect(giantRequests.filter(r => r.direction === 'desc')).toHaveLength(30);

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
                lastDate       : items.at(-1)?.createdAt || '',
                lastId         : items.at(-1)?.id || 0
            }
        });

        expect(retained.count).toBe(6000);
        expect(retained.firstId).toBe(1);
        expect(retained.lastId).toBe(6500);
        expect(retained.firstDate.startsWith('2019-')).toBe(true);
        expect(retained.lastDate.startsWith('2026-')).toBe(true);
        expect(retained.colMatchesItems).toBe(true);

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

                res.sendJson({body: buildIssueList({count: 2})});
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

                res.sendJson({body: buildIssueList({count: 2})})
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

            payload.fetchedDay = '2024-06-10';
            payload.since      = '2024-06-05T09:00:00Z';
            await cache.put(key, new Response(JSON.stringify(payload), {headers: {'content-type': 'application/json'}}))
        });

        const refreshStartedBefore = new Date().toISOString();

        requests.length = 0;
        await page.reload();
        await expect(page.locator('.living-tree-count')).toContainText('103 lights', {timeout: 15000});
        expect(requests).toHaveLength(2);

        const committedCache = await page.evaluate(async () => {
            const cache = await caches.open('neo-living-tree-github-v1');

            return (await cache.match('https://living-tree.cache/v1/repos/acme/paged-since')).json()
        });

        expect(committedCache.items).toHaveLength(103);
        expect(committedCache.items.some(item => item.n === 103)).toBe(true);
        expect(committedCache.since >= refreshStartedBefore).toBe(true);
        expect(committedCache.refreshIncomplete).toBe(false);

        // 2. Budget-exhausted incremental refresh surfaces incomplete status, keeps prior cursor, and recovers remaining rows
        await page.goto(`${baseRoute}&repo=acme/refresh-budget`);
        await expect(page.locator('.living-tree-count')).toContainText('2 lights', {timeout: 15000});

        await page.evaluate(async () => {
            const cache   = await caches.open('neo-living-tree-github-v1'),
                  key     = 'https://living-tree.cache/v1/repos/acme/refresh-budget',
                  payload = await (await cache.match(key)).json();

            payload.fetchedDay = '2024-06-10';
            payload.since      = '2024-06-05T09:00:00Z';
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

        expect(pausedCache.since).toBe('2024-06-05T09:00:00Z');
        expect(pausedCache.refreshIncomplete).toBe(true);
        expect(pausedCache.pendingRefreshUrl).toContain('after=61');

        // Continuing loads page 61, reaches all 124 lights, clears the notice, and commits freshness
        requests.length = 0;
        await page.locator('.living-tree-retry-button').click();
        await expect(page.locator('.living-tree-count')).toContainText('124 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).toBeHidden({timeout: 15000});
        expect(requests).toHaveLength(1)
    });

    test('publishes page 1 before a rate-limited desc cursor, renders canvas during pause, resumes without duplicates, reports mid-load errors, and clears date on empty repo', async ({browser, page}) => {
        const items        = buildIssueList({count: 105});
        let   descAttempts = 0;

        mockServer = await startMockGitHub((req, res, url) => {
            if (url.pathname.includes('/acme/empty-repo/')) {
                res.sendJson({body: []});
                return
            }

            if (url.pathname.includes('/acme/mid-break/')) {
                if (url.searchParams.get('direction') === 'desc') {
                    req.socket.destroy();
                    return
                }

                res.sendJson({
                    body   : buildIssueList({count: 100}),
                    headers: {link: `<${mockServer.origin}/repos/acme/mid-break/issues?direction=asc&per_page=100&sort=created&state=all&after=asc-100>; rel="next"`}
                });
                return
            }

            if (url.searchParams.get('direction') === 'desc') {
                descAttempts++;

                if (descAttempts === 1) {
                    const resetSec = Math.ceil((Date.now() + 2500) / 1000);

                    res.sendJson({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    });
                    return
                }
            }

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/probe-limited', res, url})
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(`${baseRoute}&repo=acme/probe-limited`);

        const warning = page.locator('.living-tree-warning');

        await expect(warning).toBeVisible({timeout: 15000});
        await expect(warning).toContainText('Showing 100 lights so far');
        await expect(page.locator('.living-tree-count')).toContainText('100 lights');

        appWorker = await attachPageSharedAppWorker({browser, page});

        // During the pause, both Store and Canvas Worker already hold and present page 1's 100 rows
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
        expect(descAttempts).toBe(2);

        const afterResume = await appWorker.evaluate(() => {
            const rows = Neo.examples.worker.livingTree.TreeState.stores.tickets.items;

            return {
                count : rows.length,
                unique: new Set(rows.map(row => row.id)).size
            }
        });

        expect(afterResume).toEqual({count: 105, unique: 105});
        await expect(page.locator('.living-tree-date')).not.toHaveText('');

        // Mid-load network drop on page 2 keeps page 1's 100 lights visible and reports incomplete stop
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/mid-break');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-count')).toContainText('100 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-error')).toContainText('100 loaded — stopped early', {timeout: 15000});
        await expect(page.locator('.living-tree-error')).toContainText('remaining items were not loaded');

        // Switching to an empty repository clears the previous date readout alongside counts
        await repoInput.fill('acme/empty-repo');
        await repoInput.press('Enter');
        await expect(page.locator('.living-tree-error')).toContainText('has no public issues or pull requests yet', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toBeHidden();
        await expect(page.locator('.living-tree-date')).toHaveText('')
    });

    test('persists a rate-limit pause, keeps stage across wrong token/Clear/reopen, discovers mid-gap issues via first-request since, and separates slider year labels', async ({page}) => {
        const items = [
                  ...buildIssueList({count: 200, endMs: Date.parse('2020-11-15T12:00:00Z'), startMs: Date.parse('2014-08-29T12:00:00Z'), startNum: 1, updatedAt: '2020-12-01T00:00:00Z'}),
                  ...buildIssueList({count: 200, endMs: Date.parse('2022-11-15T12:00:00Z'), startMs: Date.parse('2021-01-15T12:00:00Z'), startNum: 201, updatedAt: '2022-12-01T00:00:00Z'}),
                  ...buildIssueList({count: 200, endMs: Date.parse('2026-12-01T12:00:00Z'), startMs: Date.parse('2023-02-01T12:00:00Z'), startNum: 401, updatedAt: '2026-12-15T00:00:00Z'})
              ],
              requests = [];
        let   unauthHits = 0;

        mockServer = await startMockGitHub((req, res, url) => {
            const auth = req.headers.authorization || '';

            requests.push({auth, offset: Number((url.searchParams.get('after') || '').replace(/^(?:asc|desc)-/, '') || 0), since: url.searchParams.get('since'), url: url.href});

            if (auth === 'Bearer ghp_WrongTokenE2E') {
                res.sendJson({body: {message: 'Bad credentials'}, status: 401});
                return
            }

            if (!auth) {
                unauthHits++;

                if (unauthHits === 5) {
                    const resetSec = Math.ceil((Date.now() + 3600000) / 1000);

                    res.sendJson({
                        body   : {message: 'API rate limit exceeded'},
                        headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec)},
                        status : 403
                    });
                    return
                }
            }

            sendCursorPage({items, origin: mockServer.origin, repo: 'acme/pause-flow', res, url})
        });

        await routeNeoConfig(page, mockServer.origin);
        await page.goto(`${baseRoute}&repo=acme/pause-flow`);

        const warning = page.locator('.living-tree-warning');

        await expect(warning).toBeVisible({timeout: 15000});
        await expect(page.locator('.living-tree-count')).toContainText('400 lights');

        // 1. Slider year labels never overlap even while the 2021–2022 middle is missing
        const labelBoxes = await page.locator('.living-tree-controls .neo-slider-mark-label').evaluateAll(els =>
            els.map(el => {
                const rect = el.getBoundingClientRect();

                return {left: rect.left, right: rect.right, text: el.textContent}
            }).sort((a, b) => a.left - b.left)
        );

        expect(labelBoxes.length).toBeGreaterThanOrEqual(4);

        for (let i = 1; i < labelBoxes.length; i++) {
            expect(labelBoxes[i].left, `label ${labelBoxes[i].text} must not overlap ${labelBoxes[i - 1].text}`).toBeGreaterThan(labelBoxes[i - 1].right)
        }

        // 2. Mistyped token leaves all 400 lights on stage and reports token refusal
        const tokenInput = page.getByLabel('Personal GitHub token');

        await expect(tokenInput).toBeVisible();
        await tokenInput.fill('ghp_WrongTokenE2E');
        await page.locator('.living-tree-token-apply').click();
        await expect(page.locator('.living-tree-error')).toContainText('400 loaded — stopped early (GitHub rejected that token)', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toContainText('400 lights');

        // 3. Pressing Clear keeps all 400 lights on stage with 0 requests and restores partial notice
        requests.length = 0;
        await page.locator('.living-tree-token-clear').click();
        await expect(page.locator('.living-tree-error')).toBeHidden({timeout: 15000});
        await expect(page.locator('.living-tree-notice')).toContainText('Partial history: 400 loaded', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toContainText('400 lights');
        expect(requests).toHaveLength(0);

        // 4. Going back to Neo.mjs and reopening acme/pause-flow restores all 400 lights from Cache Storage with 0 requests
        await page.locator('.living-tree-reset-button').click();
        await expect(page.locator('h1')).toHaveText('The Living Tree', {timeout: 15000});

        requests.length = 0;
        const repoInput = page.getByLabel('GitHub repository');

        await repoInput.fill('acme/pause-flow');
        await repoInput.press('Enter');
        await expect(page.locator('h1')).toHaveText('acme/pause-flow', {timeout: 15000});
        await expect(page.locator('.living-tree-count')).toContainText('400 lights', {timeout: 15000});
        expect(requests).toHaveLength(0);

        // 5. File a new entry between the two halves (after T0), then enter a valid token -> bridges ONLY middle + discovers entry 601 via since=
        const midGapTime = new Date(Date.now() + 60000).toISOString();

        items.push({
            body      : 'Filed between halves',
            closed_at : null,
            created_at: midGapTime,
            number    : 601,
            state     : 'open',
            title     : 'Filed between halves',
            updated_at: midGapTime,
            user      : {login: 'grace'}
        });

        requests.length = 0;
        await tokenInput.fill('ghp_RightTokenE2E');
        await page.locator('.living-tree-token-apply').click();
        await expect(page.locator('.living-tree-count')).toContainText('601 lights', {timeout: 15000});
        await expect(page.locator('.living-tree-notice')).toBeHidden({timeout: 15000});

        const cursorReqs  = requests.filter(r => !r.since),
              refreshReqs = requests.filter(r => Boolean(r.since));

        expect(cursorReqs.every(r => r.offset >= 200)).toBe(true);
        expect(refreshReqs).toHaveLength(1);

        // 6. Applying another valid token on the now-complete tree makes 0 requests
        requests.length = 0;
        await tokenInput.fill('ghp_ExtraValidTokenE2E');
        await page.locator('.living-tree-token-apply').click();
        await page.waitForTimeout(300);
        expect(requests).toHaveLength(0);
        await expect(page.locator('.living-tree-count')).toContainText('601 lights')
    })
});
