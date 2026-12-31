import {expect, test}           from '../../fixtures.mjs';
import {attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';

const
    EXAMPLE = '/examples/worker/earthquakes/index.html?theme=neo-theme-neo-dark',
    DAY     = Date.UTC(2026, 11, 1, 12),
    quakes  = [
        {depth: 5,   id: 'q-alaska-25',    lat:  61.2, lon: -149.8, mag: 2.5, place: '52 km SSE of Denali National Park, Alaska', time: DAY + 1 * 36e5, title: 'M 2.5 - 52 km SSE of Denali National Park, Alaska'},
        {depth: 8,   id: 'q-quito-30',     lat:  -0.2, lon:  -78.5, mag: 3.0, place: 'Near the coast of Ecuador',                 time: DAY + 2 * 36e5, title: 'M 3.0 - Near the coast of Ecuador'},
        {depth: 20,  id: 'q-capetown-45',  lat: -33.9, lon:   18.4, mag: 4.5, place: 'South of Africa',                            time: DAY + 3 * 36e5, title: 'M 4.5 - South of Africa'},
        {depth: 600, id: 'q-tonga-50',     lat: -17.8, lon:  179.9, mag: 5.0, place: 'Tonga region',                               time: DAY + 4 * 36e5, title: 'M 5.0 - Tonga region'},
        {depth: 10,  id: 'q-reykjavik-55', lat:  64.1, lon:  -21.9, mag: 5.5, place: 'Iceland region',                             time: DAY + 5 * 36e5, title: 'M 5.5 - Iceland region'},
        {depth: 300, id: 'q-japan-60',     lat:  35.7, lon:  139.7, mag: 6.0, place: 'Near the east coast of Honshu, Japan',        time: DAY + 6 * 36e5, title: 'M 6.0 - Near the east coast of Honshu, Japan'},
        {depth: 30,  id: 'q-quito-65',     lat:  -0.3, lon:  -78.6, mag: 6.5, place: 'Ecuador',                                    time: DAY + 7 * 36e5, title: 'M 6.5 - Ecuador'},
        {depth: 80,  id: 'q-japan-70',     lat:  35.8, lon:  139.8, mag: 7.0, place: 'Off the east coast of Honshu, Japan',        time: DAY + 8 * 36e5, title: 'M 7.0 - Off the east coast of Honshu, Japan'}
    ],
    feed = {
        features: quakes.map(({depth, id, lat, lon, mag, place, time, title}) => ({
            geometry  : {coordinates: [lon, lat, depth], type: 'Point'},
            id,
            properties: {mag, place, time, title, url: `https://example.invalid/${id}`},
            type      : 'Feature'
        })),
        metadata: {generated: DAY, title: 'Fixture USGS feed'},
        type    : 'FeatureCollection'
    },
    thresholds = [2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7];

/**
 * @summary Answers the SharedWorker's USGS request through the browser's Fetch domain: the page's route handlers do
 * not see a SharedWorker's fetch, so the fixture is served (or failed) here.
 * @param {import('@playwright/test').Browser} browser
 * @param {Boolean} [fail=false] Fail the feed request as if offline
 * @returns {Promise<import('@playwright/test').CDPSession>}
 */
async function interceptFeed(browser, fail = false) {
    const cdp = await browser.newBrowserCDPSession();

    await cdp.send('Fetch.enable', {patterns: [{urlPattern: '*earthquake.usgs.gov*'}]});
    cdp.on('Fetch.requestPaused', async event => {
        try {
            if (fail) {
                await cdp.send('Fetch.failRequest', {errorReason: 'InternetDisconnected', requestId: event.requestId})
            } else {
                await cdp.send('Fetch.fulfillRequest', {
                    body           : Buffer.from(JSON.stringify(feed)).toString('base64'),
                    requestId      : event.requestId,
                    responseCode   : 200,
                    responseHeaders: [
                        {name: 'Access-Control-Allow-Origin', value: '*'},
                        {name: 'Content-Type', value: 'application/json'}
                    ]
                })
            }
        } catch {
            // The session detached after the test ended
        }
    });

    return cdp
}

/**
 * @summary Attaches to the page's SharedWorker once it has booted.
 * @param {Object} browser
 * @param {String} name `'app'` or `'canvas'`
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function sharedWorker(browser, name, page) {
    let worker = null;

    await expect.poll(async () => worker = await attachPageSharedWorker({browser, name, page}), {
        message: `the ${name} SharedWorker is attached`, timeout: 30000
    }).toBeTruthy();

    return worker
}

/**
 * @summary The business ids of the grid rows currently on screen, mapped through the grid's own identity mode.
 * @param {import('@playwright/test').Page} page
 * @param {Object} app
 * @returns {Promise<String[]>}
 */
async function gridRecordIds(page, app) {
    const rowIds = await page.locator('.neo-grid-row').evaluateAll(rows =>
        rows.filter(row => row.offsetParent && row.dataset.recordId).map(row => row.dataset.recordId)
    );

    return app.evaluate(ids => {
        const grid = Neo.manager.Instance.find({className: 'Neo.examples.worker.earthquakes.QuakeGrid'})[0];

        return ids.map(id => grid.getRecordById(id)?.id).filter(Boolean).sort()
    }, rowIds)
}

/**
 * @summary What the provider, the globe scene and the renderer hold right now.
 * @param {Object} app
 * @param {Object} canvas
 * @returns {Promise<Object>}
 */
async function views(app, canvas) {
    const provider = await app.evaluate(() => {
        const viewport = Object.values(Neo.apps)[0].mainView,
              p        = viewport.getStateProvider(),
              scene    = p.getData('scene');

        return {
            coastCount: scene?.coastCount ?? 0,
            count     : p.getData('count'),
            indexIds  : (scene?.indexById ?? []).map(([id]) => String(id)).sort(),
            sceneCount: scene?.scene?.sizes?.length ?? 0,
            total     : p.getData('total')
        }
    });
    const stats = await canvas.evaluate(() => Neo.examples.worker.earthquakes.canvas.GlobeRenderer.getStats());

    return {...provider, born: stats.born, nodes: stats.counts?.nodes ?? 0}
}

test.describe('examples/worker/earthquakes', () => {
    test.describe('desktop 1440 × 900', () => {
        test.use({viewport: {width: 1440, height: 900}});

        test('AC-1, AC-5, AC-6: grid and globe hold the same filtered records, name both sources, and rest silently', async ({browser, page}) => {
            const cdp = await interceptFeed(browser);

            let app, canvas;

            try {
                await page.goto(EXAMPLE);
                await expect(page.locator('canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
                await expect(page.locator('.earthquakes-foot-count')).toHaveText(`${quakes.length} earthquakes`);

                // AC-5: both data sets and their licences are named on the page
                await expect(page.locator('.earthquakes-source')).toContainText('(public domain)');
                await expect(page.locator('.earthquakes-source')).toContainText('Natural Earth 1:110m (public domain)');

                app    = await sharedWorker(browser, 'app', page);
                canvas = await sharedWorker(browser, 'canvas', page);

                const strength = page.getByRole('slider', {name: 'Strength: magnitude and above'});

                await strength.focus();
                await page.keyboard.press('Home');

                for (const [index, threshold] of thresholds.entries()) {
                    if (index) {
                        await page.keyboard.press('ArrowRight')
                    }

                    const expected = quakes.filter(quake => quake.mag >= threshold).map(quake => quake.id).sort();

                    await expect(page.locator('.earthquakes-foot-count'), `at magnitude ${threshold}`)
                        .toHaveText(index === 0 ? `${quakes.length} earthquakes` : `${expected.length} of ${quakes.length} earthquakes`);
                    await expect.poll(() => gridRecordIds(page, app), {message: `grid rows at magnitude ${threshold}`})
                        .toEqual(expected);
                    await expect.poll(() => views(app, canvas), {message: `globe scene at magnitude ${threshold}`})
                        .toMatchObject({
                            count   : expected.length,
                            indexIds: expected
                        });

                    const now = await views(app, canvas);

                    expect(now.coastCount, 'the coastlines are drawn').toBeGreaterThan(1000);
                    expect(now.sceneCount, `globe scene nodes at magnitude ${threshold}`).toBe(now.coastCount + expected.length);
                    expect(now.nodes, `globe nodes at magnitude ${threshold}`).toBe(now.sceneCount);
                    expect(now.born, `globe born nodes at magnitude ${threshold}`).toBe(now.nodes);
                    expect(now.total, 'the timeline keeps the whole month').toBe(quakes.length)
                }

                // AC-6: while the moment rests and nothing new arrives, no frame is drawn and no ring glows
                await expect(page.locator('canvas[data-drawn="true"]')).toBeVisible({timeout: 10000});
                await expect.poll(async () => (await canvas.evaluate(() => Neo.examples.worker.earthquakes.canvas.GlobeRenderer.getStats())).owed,
                    {message: 'the last filter frame lands'}).toBe(false);

                const before = await canvas.evaluate(() => {
                    const {frames, glows, owed} = Neo.examples.worker.earthquakes.canvas.GlobeRenderer.getStats();
                    return {frames, glows, owed}
                });

                // wall-clock-under-test: any frame owed to the resting moment or glow would land within many frames here
                await page.waitForTimeout(1200);

                const after = await canvas.evaluate(() => {
                    const {frames, glows, owed} = Neo.examples.worker.earthquakes.canvas.GlobeRenderer.getStats();
                    return {frames, glows, owed}
                });

                expect(after).toEqual(before);
                expect(after.glows, 'nothing new arrived').toBe(0);
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow').toBe(true)
            } finally {
                await app?.close();
                await canvas?.close();
                await cdp.detach().catch(() => {})
            }
        });
    });

    test.describe('multi-window', () => {
        test.use({viewport: {width: 1440, height: 900}});

        test('a grid popped out into its own window keeps the same records and filter, and returns on close', async ({browser, context, page}) => {
            const cdp = await interceptFeed(browser);

            try {
                await page.goto(EXAMPLE);
                await expect(page.locator('canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
                await expect(page.locator('.earthquakes-foot-count')).toHaveText(`${quakes.length} earthquakes`);

                const header = page.locator('.neo-tab-header-toolbar').filter({
                    has: page.getByRole('tab', {name: 'Earthquakes', exact: true})
                });

                await header.getByRole('tab', {name: 'Earthquakes', exact: true}).click();

                const action = header.locator('.neo-toolbar-action:has(.fa-window-restore)').filter({visible: true});

                await expect(action, 'tear-out button visible for Earthquakes').toHaveCount(1, {timeout: 8000});

                const [popup] = await Promise.all([
                    context.waitForEvent('page', {timeout: 25000}),
                    action.click({timeout: 10000})
                ]);

                await popup.waitForURL(/[?&]tearout=grid(?:&|#|$)/);
                await expect(popup.locator('.earthquakes-grid .neo-grid-row').first()).toBeVisible({timeout: 20000});
                await expect(popup.locator('.earthquakes-grid .neo-grid-row').first()).toContainText('Alaska');

                await popup.close();

                await expect(page.locator('.earthquakes-grid .neo-grid-row').first()).toBeVisible({timeout: 20000});
                await expect(page.locator('.earthquakes-foot-count')).toHaveText(`${quakes.length} earthquakes`)
            } finally {
                await cdp.detach().catch(() => {})
            }
        });
    });

    test.describe('offline', () => {
        test.use({viewport: {width: 1440, height: 900}});

        test('AC-4: without a network the page shows the saved sample and names its day', async ({browser, page}) => {
            const cdp = await interceptFeed(browser, true);

            try {
                await page.goto(EXAMPLE);
                await expect(page.locator('canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
                await expect(page.locator('.earthquakes-foot-count')).toContainText('saved sample from 31 December 2026');
                await expect(page.locator('.earthquakes-foot-count')).toHaveText(/^67 earthquakes · saved sample from 31 December 2026$/);
                await expect(page.locator('.earthquakes-source')).toContainText('Saved sample of the USGS feed (public domain) from 31 December 2026');
                await expect(page.locator('.earthquakes-source')).toContainText('Coastlines: Natural Earth 1:110m (public domain)');
                await expect(page.locator('.neo-grid-row').first()).toBeVisible();
                await expect(page.locator('.neo-grid-row').first()).not.toBeEmpty()
            } finally {
                await cdp.detach().catch(() => {})
            }
        });
    });

    test.describe('phone 390 × 844', () => {
        test.use({viewport: {width: 390, height: 844}});

        test('the example fits a phone as tabs: globe first, grid on its tab, no horizontal overflow', async ({browser, page}) => {
            const cdp = await interceptFeed(browser);

            try {
                await page.goto(EXAMPLE);
                await expect(page.locator('canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
                await expect(page.getByRole('tab', {name: 'Globe', exact: true})).toBeVisible();
                await expect(page.getByRole('tab', {name: 'Earthquakes', exact: true})).toBeVisible();

                await page.getByRole('tab', {name: 'Earthquakes', exact: true}).click();
                await expect(page.locator('.earthquakes-grid .neo-grid-row').first()).toBeVisible({timeout: 10000});
                await expect(page.locator('.earthquakes-foot-count')).toHaveText(`${quakes.length} earthquakes`);
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow').toBe(true)
            } finally {
                await cdp.detach().catch(() => {})
            }
        });
    })
});
