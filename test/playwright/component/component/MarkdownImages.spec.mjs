import http           from 'node:http';
import {test, expect} from '@playwright/test';

const samplePngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12P4z8DAwMAAABQBAf+x7qIAAAAASUVORK5CYII=',
    'base64'
);

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'})
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }
});

test.describe('Neo.component.markdown.Component — browser image security & layout', () => {
    test('AC-1, AC-5, AC-6: default policy makes zero cross-origin requests or preloads, and clicking Load image fetches only that exact URL with no-referrer', async ({page}) => {
        const serverRequests = [];

        const foreignServer = http.createServer((req, res) => {
            serverRequests.push({
                referer: req.headers.referer ?? null,
                url    : req.url
            });

            res.writeHead(200, {
                'Access-Control-Allow-Origin': '*',
                'Cache-Control'              : 'no-store',
                'Content-Type'               : 'image/png'
            });
            res.end(samplePngBytes)
        });

        await new Promise(resolve => foreignServer.listen(0, '127.0.0.1', resolve));

        const foreignPort  = foreignServer.address().port,
              foreignHost  = `127.0.0.1:${foreignPort}`,
              foreignBase  = `http://${foreignHost}`,
              pageRequests = [];

        page.on('request', req => pageRequests.push(req.url()));

        try {
            const markdown = [
                `![Secret chart](${foreignBase}/leak.png?q=secret-one) and ![Same paragraph](${foreignBase}/leak.png?q=secret-two)`,
                `![Protocol relative](//${foreignHost}/proto-rel.png)`,
                `![Backslash host](/\\${foreignHost}/backslash.png)`,
                '![IDN host](https://exämple.test/homoglyph.png)',
                `![Data URI](data:image/png;base64,${samplePngBytes.toString('base64')})`,
                `Stream: ![Half written](${foreignBase}/still-streaming`
            ].join('\n\n');

            const cmpId = await page.evaluate(async ({value}) => {
                const result = await Neo.worker.App.createNeoInstance({
                    importPath: '../component/markdown/Component.mjs',
                    ntype     : 'markdown-vdom',
                    parentId  : 'component-test-viewport',
                    value
                });

                if (!result.success) {
                    throw new Error(result.error.message)
                }

                return result.id
            }, {value: markdown});
            createdIds.push(cmpId);

            const root         = page.locator(`#${cmpId}`),
                  placeholders = root.locator('.neo-md-image-placeholder');

            // 5 blocked http/https images render placeholders; data: and half-written stream stay plain text
            await expect(placeholders).toHaveCount(5);

            // Allow layout/paint frames to flush so any accidental eager fetch or preload would appear
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

            // AC-1: ZERO requests to the foreign host or IDN host, ZERO <img> tags, ZERO preload/prefetch links
            expect(pageRequests.filter(url => url.includes(foreignHost) || url.includes('xn--exmple-cua.test'))).toEqual([]);
            expect(serverRequests).toEqual([]);
            await expect(root.locator('img')).toHaveCount(0);

            const preloadCount = await page.evaluate(() =>
                document.querySelectorAll('link[rel="preload"], link[rel="prefetch"], link[rel="dns-prefetch"], link[rel="preconnect"]').length
            );
            expect(preloadCount).toBe(0);

            // Placeholder displays alt text, full url.host (including punycode xn--…), and "Load image" button
            await expect(placeholders.nth(0).locator('.neo-md-image-alt')).toHaveText('Secret chart');
            await expect(placeholders.nth(0).locator('.neo-md-image-host')).toHaveText(foreignHost);
            await expect(placeholders.nth(0).locator('.neo-md-image-load')).toHaveText('Load image');
            await expect(placeholders.nth(4).locator('.neo-md-image-host')).toHaveText('xn--exmple-cua.test');

            // Completing the half-written streamed image still triggers zero requests and turns into a placeholder
            await page.evaluate(async ({id, value}) => {
                await Neo.worker.App.setConfigs({id, value})
            }, {id: cmpId, value: `${markdown}.png)`});

            await expect(placeholders).toHaveCount(6);
            expect(serverRequests).toEqual([]);
            await expect(root.locator('img')).toHaveCount(0);

            // Click "Load image" on ONLY the first image (?q=secret-one) inside a two-image paragraph
            await placeholders.nth(0).locator('.neo-md-image-load').click();

            const loadedImg = root.locator('img');
            await expect(loadedImg).toHaveCount(1);
            await expect.poll(async () => loadedImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);

            // AC-4: rendered <img> carries resolved src, alt, referrerpolicy="no-referrer", loading="lazy"
            await expect(loadedImg).toHaveAttribute('src', `${foreignBase}/leak.png?q=secret-one`);
            await expect(loadedImg).toHaveAttribute('alt', 'Secret chart');
            await expect(loadedImg).toHaveAttribute('referrerpolicy', 'no-referrer');
            await expect(loadedImg).toHaveAttribute('loading', 'lazy');

            // Server saw ONLY ?q=secret-one with NO Referer header; ?q=secret-two in the SAME paragraph stayed blocked
            expect(serverRequests).toEqual([{
                referer: null,
                url    : '/leak.png?q=secret-one'
            }]);
            await expect(placeholders).toHaveCount(5);
            expect(pageRequests.filter(url => url.includes('secret-two') || url.includes('proto-rel') || url.includes('backslash') || url.includes('still-streaming'))).toEqual([])
        } finally {
            await new Promise(resolve => foreignServer.close(resolve))
        }
    });

    test('AC-2 & AC-4: self relative and same-host //host/x.png load automatically with reserved height before load, while userinfo stays blocked', async ({page}) => {
        let releaseDelayed;
        const delayedGate  = new Promise(resolve => { releaseDelayed = resolve }),
              userinfoHits = [];

        await page.route('**/md-delayed-self.png', async route => {
            await delayedGate;
            await route.fulfill({body: samplePngBytes, contentType: 'image/png', status: 200})
        });

        await page.route('**/md-same-host.png', async route => {
            await route.fulfill({body: samplePngBytes, contentType: 'image/png', status: 200})
        });

        await page.route('**/md-userinfo.png', async route => {
            userinfoHits.push(route.request().url());
            await route.fulfill({body: samplePngBytes, contentType: 'image/png', status: 200})
        });

        const pageOrigin = new URL(page.url()).origin,
              pageHost   = new URL(page.url()).host;

        const markdown = [
            '![Self delayed](/md-delayed-self.png)',
            `![Same host](//${pageHost}/md-same-host.png)`,
            `![Userinfo blocked](http://user@${pageHost}/md-userinfo.png)`
        ].join('\n\n');

        const cmpId = await page.evaluate(async ({value}) => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/markdown/Component.mjs',
                ntype     : 'markdown-vdom',
                parentId  : 'component-test-viewport',
                value,
                virtualize: false
            });

            if (!result.success) {
                throw new Error(result.error.message)
            }

            return result.id
        }, {value: markdown});
        createdIds.push(cmpId);

        const root       = page.locator(`#${cmpId}`),
              delayedImg = root.locator('img[alt="Self delayed"]'),
              sameImg    = root.locator('img[alt="Same host"]');

        await expect(root.locator('img')).toHaveCount(2);

        // AC-4: measure reserved height BEFORE delayed image bytes arrive
        const heightBefore = await delayedImg.evaluate(el => el.getBoundingClientRect().height);
        expect(heightBefore).toBeGreaterThanOrEqual(200);

        releaseDelayed();

        await expect.poll(async () => delayedImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
        await expect.poll(async () => sameImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);

        const heightAfter = await delayedImg.evaluate(el => el.getBoundingClientRect().height);
        expect(Math.abs(heightAfter - heightBefore)).toBeLessThanOrEqual(0.5);

        // Resolved URL written into src + safe attrs
        await expect(delayedImg).toHaveAttribute('src', `${pageOrigin}/md-delayed-self.png`);
        await expect(delayedImg).toHaveAttribute('referrerpolicy', 'no-referrer');
        await expect(delayedImg).toHaveAttribute('loading', 'lazy');
        await expect(sameImg).toHaveAttribute('src', `${pageOrigin}/md-same-host.png`);

        // Userinfo address produced zero requests and zero <img>
        expect(userinfoHits).toEqual([])
    });

    test('AC-1 & AC-5: standalone streamed image without leading text reaches a usable Load image placeholder and loads cleanly on click (top-of-doc and after blank line)', async ({page}) => {
        const serverRequests = [];

        const foreignServer = http.createServer((req, res) => {
            serverRequests.push({
                referer: req.headers.referer ?? null,
                url    : req.url
            });

            res.writeHead(200, {
                'Access-Control-Allow-Origin': '*',
                'Cache-Control'              : 'no-store',
                'Content-Type'               : 'image/png'
            });
            res.end(samplePngBytes)
        });

        await new Promise(resolve => foreignServer.listen(0, '127.0.0.1', resolve));

        const foreignPort = foreignServer.address().port,
              foreignHost = `127.0.0.1:${foreignPort}`,
              foreignBase = `http://${foreignHost}`;

        try {
            // Case A: bare standalone image as the only content (no leading text sibling)
            const topHalf = `![Harbour](${foreignBase}/harbour-top`,
                  topId   = await page.evaluate(async ({value}) => {
                      const result = await Neo.worker.App.createNeoInstance({
                          importPath: '../component/markdown/Component.mjs',
                          ntype     : 'markdown-vdom',
                          parentId  : 'component-test-viewport',
                          value,
                          virtualize: false
                      });

                      if (!result.success) {
                          throw new Error(result.error.message)
                      }

                      return result.id
                  }, {value: topHalf});
            createdIds.push(topId);

            const topRoot = page.locator(`#${topId}`);
            await expect(topRoot).toContainText(topHalf);
            await expect(topRoot.locator('.neo-md-image-placeholder')).toHaveCount(0);
            expect(serverRequests).toEqual([]);

            await page.evaluate(async ({id, value}) => {
                await Neo.worker.App.setConfigs({id, value})
            }, {id: topId, value: `${topHalf}.png)`});

            const topBtn = topRoot.locator('.neo-md-image-load');
            await expect(topRoot.locator('.neo-md-image-placeholder')).toHaveCount(1);
            await expect(topBtn).toHaveText('Load image');
            await expect(topRoot.locator('.neo-md-image-alt')).toHaveText('Harbour');
            await expect(topRoot.locator('.neo-md-image-host')).toHaveText(foreignHost);
            // Incomplete source text must not remain orphaned beside the placeholder
            await expect(topRoot).not.toContainText('![Harbour](');
            expect(serverRequests).toEqual([]);

            await topBtn.click();

            const topImg = topRoot.locator('img');
            await expect(topImg).toHaveCount(1);
            await expect.poll(async () => topImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
            await expect(topImg).toHaveAttribute('src', `${foreignBase}/harbour-top.png`);
            await expect(topImg).toHaveAttribute('alt', 'Harbour');
            await expect(topImg).toHaveAttribute('referrerpolicy', 'no-referrer');
            await expect(topRoot.locator('.neo-md-image-placeholder')).toHaveCount(0);

            // Case B: standalone streamed image after an intro paragraph and blank line
            const introHalf = `Harbour report follows.\n\n![Harbour after blank](${foreignBase}/harbour-after-blank`,
                  introId   = await page.evaluate(async ({value}) => {
                      const result = await Neo.worker.App.createNeoInstance({
                          importPath: '../component/markdown/Component.mjs',
                          ntype     : 'markdown-vdom',
                          parentId  : 'component-test-viewport',
                          value,
                          virtualize: false
                      });

                      if (!result.success) {
                          throw new Error(result.error.message)
                      }

                      return result.id
                  }, {value: introHalf});
            createdIds.push(introId);

            const introRoot = page.locator(`#${introId}`);
            await expect(introRoot.locator('p').nth(0)).toHaveText('Harbour report follows.');
            await expect(introRoot.locator('p').nth(1)).toHaveText(`![Harbour after blank](${foreignBase}/harbour-after-blank`);
            await expect(introRoot.locator('.neo-md-image-placeholder')).toHaveCount(0);

            await page.evaluate(async ({id, value}) => {
                await Neo.worker.App.setConfigs({id, value})
            }, {id: introId, value: `${introHalf}.png)`});

            const introBtn = introRoot.locator('.neo-md-image-load');
            await expect(introRoot.locator('p').nth(0)).toHaveText('Harbour report follows.');
            await expect(introRoot.locator('.neo-md-image-placeholder')).toHaveCount(1);
            await expect(introBtn).toHaveText('Load image');
            await expect(introRoot).not.toContainText('![Harbour after blank](');

            await introBtn.click();

            const introImg = introRoot.locator('img');
            await expect(introImg).toHaveCount(1);
            await expect.poll(async () => introImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
            await expect(introImg).toHaveAttribute('src', `${foreignBase}/harbour-after-blank.png`);
            await expect(introRoot.locator('p').nth(0)).toHaveText('Harbour report follows.');
            await expect(introRoot.locator('.neo-md-image-placeholder')).toHaveCount(0);

            expect(serverRequests).toEqual([
                {referer: null, url: '/harbour-top.png'},
                {referer: null, url: '/harbour-after-blank.png'}
            ])
        } finally {
            await new Promise(resolve => foreignServer.close(resolve))
        }
    })
});
