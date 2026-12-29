import {test, expect} from '@playwright/test';

const
    samplePng1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12P4z8DAwMAAABQBAf+x7qIAAAAASUVORK5CYII=',
    samplePng2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12Ng+M/AwMDAwAAUAAH/y7r9AAAAAElFTkSuQmCC',
    scriptSvg  = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">' +
        '<script>window.__svgScriptExecuted = true;</script>' +
        '<rect width="120" height="80" rx="8" fill="#3b82f6"/>' +
        '<circle cx="60" cy="40" r="22" fill="#f8fafc"/>' +
        '</svg>'
    )}`;

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }
});

test.describe('Neo.chat.part.File browser contract', () => {
    test('AC-1 & AC-2: SVG with script executes zero scripts, HTML renders as escaped text, reserved image box prevents list shift, and broken image shows Not available', async ({page}) => {
        await page.setViewportSize({width: 820, height: 760});

        // Hold a delayed image route to measure height strictly BEFORE the image resolves
        let releaseDelayedImage;
        const delayedGate = new Promise(resolve => {
            releaseDelayedImage = resolve
        });

        await page.route('**/delayed-preview-test.png', async route => {
            await delayedGate;
            const pngBytes = Buffer.from(samplePng1.split(',')[1], 'base64');
            await route.fulfill({body: pngBytes, contentType: 'image/png', status: 200})
        });

        await page.route('**/broken-preview-test.png', async route => {
            await route.fulfill({body: 'not found', contentType: 'text/plain', status: 404})
        });

        await page.evaluate(async () => {
            window.__svgScriptExecuted  = false;
            window.__htmlScriptExecuted = false;

            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const msgId = await page.evaluate(async ({svgUrl}) => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/MessageView.mjs',
                ntype     : 'chat-message-view',
                parentId  : 'component-test-viewport',
                record    : {
                    createdAt: '2026-12-29T10:15:00.000Z',
                    id       : 'msg-file-browser-1',
                    parts    : [
                        {
                            id      : 'f-delayed',
                            mimeType: 'image/png',
                            name    : 'delayed-shot.png',
                            size    : 1_200_000,
                            type    : 'file',
                            url     : '/delayed-preview-test.png'
                        },
                        {
                            id      : 'f-svg',
                            mimeType: 'image/svg+xml',
                            name    : 'diagram.svg',
                            size    : 240,
                            type    : 'file',
                            url     : svgUrl
                        },
                        {
                            id      : 'f-broken',
                            mimeType: 'image/png',
                            name    : 'missing.png',
                            size    : 4800,
                            type    : 'file',
                            url     : '/broken-preview-test.png'
                        },
                        {
                            content : '<script>window.__htmlScriptExecuted = true;</script><button>Fake Button</button>\nLine 2',
                            id      : 'f-html',
                            mimeType: 'text/html',
                            name    : 'snippet.html',
                            size    : 512,
                            type    : 'file'
                        }
                    ],
                    role  : 'assistant',
                    status: 'complete'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, {svgUrl: scriptSvg});
        createdIds.push(msgId);

        const cards       = page.locator(`#${msgId} .neo-chat-part-file`),
              delayedCard = cards.nth(0),
              svgCard     = cards.nth(1),
              brokenCard  = cards.nth(2),
              htmlCard    = cards.nth(3);

        await expect(cards).toHaveCount(4);
        await expect(delayedCard).toBeVisible();

        // AC-2: measure height of delayed image card BEFORE image bytes arrive
        const heightBeforeLoad = await delayedCard.evaluate(el => el.getBoundingClientRect().height);
        expect(heightBeforeLoad).toBeGreaterThan(180);

        releaseDelayedImage();

        await expect.poll(async () => delayedCard.evaluate(el => {
            const img = el.querySelector('img');
            return Boolean(img && img.complete && img.naturalWidth > 0)
        })).toBe(true);

        const heightAfterLoad = await delayedCard.evaluate(el => el.getBoundingClientRect().height);
        expect(Math.abs(heightAfterLoad - heightBeforeLoad)).toBeLessThanOrEqual(0.5);

        // AC-3: localized size reads "1.2 MB"
        await expect(delayedCard.locator('.neo-chat-part-file-info')).toContainText('1.2 MB');

        // AC-1: SVG with embedded <script> renders strictly as <img> and executes ZERO scripts
        await expect(svgCard.locator('img')).toBeVisible();
        await expect(svgCard.locator('svg')).toHaveCount(0);
        await expect(htmlCard.locator('.neo-chat-part-file-snippet code')).toContainText('<script>window.__htmlScriptExecuted = true;</script>');
        await expect(htmlCard.locator('.neo-chat-part-file-snippet button')).toHaveCount(0);
        expect(await page.evaluate(() => ({
            htmlRan: window.__htmlScriptExecuted,
            svgRan : window.__svgScriptExecuted
        }))).toEqual({htmlRan: false, svgRan: false});

        // Broken image transitions cleanly to its name + "Not available" fallback
        await expect(brokenCard.locator('.neo-chat-part-file-fallback-name')).toHaveText('missing.png');
        await expect(brokenCard.locator('.neo-chat-part-file-fallback-status')).toHaveText('Not available')
    });

    test('AC-4: large image lightbox navigates sibling images with Arrow keys, closes on Escape, and returns focus to the file', async ({page}) => {
        await page.setViewportSize({width: 820, height: 720});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const msgId = await page.evaluate(async ({img1, img2}) => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/MessageView.mjs',
                ntype     : 'chat-message-view',
                parentId  : 'component-test-viewport',
                record    : {
                    createdAt: '2026-12-29T10:15:00.000Z',
                    id       : 'msg-gallery-1',
                    parts    : [
                        {id: 'img-1', mimeType: 'image/png', name: 'first.png',  size: 1200, type: 'file', url: img1},
                        {id: 'img-2', mimeType: 'image/png', name: 'second.png', size: 2400, type: 'file', url: img2}
                    ],
                    role  : 'assistant',
                    status: 'complete'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, {img1: samplePng1, img2: samplePng2});
        createdIds.push(msgId);

        const firstTrigger = page.locator(`#${msgId} .neo-chat-part-file`).nth(0).locator('.neo-chat-part-file-image-trigger'),
              triggerId    = await firstTrigger.getAttribute('id');

        await firstTrigger.click();

        const dialog = page.locator('.neo-chat-part-file-dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.neo-chat-part-file-nav-counter')).toHaveText('1 / 2');
        await expect(dialog.locator('.neo-chat-part-file-lightbox-image')).toHaveAttribute('alt', 'first.png');

        // ArrowRight advances to the second image of the same message
        await page.keyboard.press('ArrowRight');
        await expect(dialog.locator('.neo-chat-part-file-nav-counter')).toHaveText('2 / 2');
        await expect(dialog.locator('.neo-chat-part-file-lightbox-image')).toHaveAttribute('alt', 'second.png');

        // ArrowLeft returns to the first image
        await page.keyboard.press('ArrowLeft');
        await expect(dialog.locator('.neo-chat-part-file-nav-counter')).toHaveText('1 / 2');

        // Escape closes the large view and returns focus back to the file trigger
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe(triggerId)
    })
});
