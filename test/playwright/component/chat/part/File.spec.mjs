import http           from 'node:http';
import {test, expect} from '@playwright/test';

const
    samplePng1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12P4z8DAwMAAABQBAf+x7qIAAAAASUVORK5CYII=',
    samplePng2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12Ng+M/AwMDAwAAUAAH/y7r9AAAAAElFTkSuQmCC',
    samplePdf  = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64')}`,
    scriptSvg  = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">' +
        '<script>window.__svgScriptExecuted = true;</script>' +
        '<rect width="120" height="80" rx="8" fill="#3b82f6"/>' +
        '<circle cx="60" cy="40" r="22" fill="#f8fafc"/>' +
        '</svg>'
    )}`,
    htmlData   = `data:text/html;charset=utf-8,${encodeURIComponent(
        '<script>window.__htmlScriptExecuted = true;</script><button>Fake Button</button>\nLine 2'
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
    test('AC-1 & AC-2: SVG with script executes zero scripts, HTML renders as escaped text, reserved image box shows loading status without layout shift, and broken image shows Not available', async ({page}) => {
        await page.setViewportSize({width: 820, height: 760});

        // Hold a delayed image route to measure height & loading indicator strictly BEFORE bytes resolve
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

        const msgId = await page.evaluate(async ({htmlUrl, svgUrl}) => {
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
                            id      : 'f-html',
                            mimeType: 'text/html',
                            name    : 'snippet.html',
                            size    : 512,
                            type    : 'file',
                            url     : htmlUrl
                        }
                    ],
                    role  : 'assistant',
                    status: 'complete'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, {htmlUrl: htmlData, svgUrl: scriptSvg});
        createdIds.push(msgId);

        const cards       = page.locator(`#${msgId} .neo-chat-part-file`),
              delayedCard = cards.nth(0),
              svgCard     = cards.nth(1),
              brokenCard  = cards.nth(2),
              htmlCard    = cards.nth(3);

        await expect(cards).toHaveCount(4);
        await expect(delayedCard).toBeVisible();

        // Loading status is visibly rendered while image is pending
        await expect(delayedCard.locator('.neo-chat-part-file-loading-status')).toBeVisible();
        await expect(delayedCard.locator('.neo-chat-part-file-loading-status')).toHaveText('Loading preview…');

        // AC-2: measure height of delayed image card BEFORE image bytes arrive
        const heightBeforeLoad = await delayedCard.evaluate(el => el.getBoundingClientRect().height);
        expect(heightBeforeLoad).toBeGreaterThan(180);

        releaseDelayedImage();

        await expect.poll(async () => delayedCard.evaluate(el => {
            const img = el.querySelector('img');
            return Boolean(img && img.complete && img.naturalWidth > 0)
        })).toBe(true);

        await expect(delayedCard.locator('.neo-chat-part-file-loading-status')).toBeHidden();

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
        await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe(triggerId);

        // Opening the image lightbox via Enter on the "Open" button also returns focus to the file on Escape
        const openButton = page.locator(`#${msgId} .neo-chat-part-file`).nth(0).locator('.neo-chat-part-file-details .neo-chat-part-file-open');
        await openButton.focus();
        await page.keyboard.press('Enter');
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe(triggerId)
    });

    test('harmful attachments: HTML behind PDF claim never runs scripts, foreign download preserves app, huge streaming log cancels early, single-line JSON truncates, and bare relative URLs resolve', async ({context, page}) => {
        await page.setViewportSize({width: 860, height: 760});

        // Second origin server on 127.0.0.1 for foreign-origin download + multi-MB streaming log byte count
        let   streamBytesSent = 0;
        const hugeLogBytes    = 256 * 1024 * 1024,
              cancelLimit     = hugeLogBytes / 4,
              logChunk        = Buffer.from('2026-12-29T23:00:00Z INFO worker-heartbeat ok payload=0123456789abcdef\n'.repeat(256)), // ~18 KiB
              pngBytes        = Buffer.from(samplePng1.split(',')[1], 'base64');

        const secondOriginServer = http.createServer((req, res) => {
            if (req.url === '/foreign-picture.png') {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type'               : 'image/png'
                });
                res.end(pngBytes);
                return
            }

            if (req.url === '/huge-stream.log') {
                res.writeHead(200, {
                    'Access-Control-Allow-Origin': '*',
                    'Content-Type'               : 'text/plain; charset=utf-8'
                });

                let   sent     = 0;
                const maxTotal = hugeLogBytes;

                const writeMore = () => {
                    if (res.destroyed || res.writableEnded || sent >= maxTotal) {
                        if (!res.destroyed && !res.writableEnded) {
                            res.end()
                        }
                        return
                    }

                    sent += logChunk.byteLength;
                    streamBytesSent += logChunk.byteLength;

                    if (res.write(logChunk)) {
                        setImmediate(writeMore)
                    } else {
                        res.once('drain', writeMore)
                    }
                };

                writeMore();
                return
            }

            res.writeHead(404);
            res.end('Not found')
        });

        await new Promise(resolve => secondOriginServer.listen(0, '127.0.0.1', resolve));

        const foreignPort = secondOriginServer.address().port,
              foreignBase = `http://127.0.0.1:${foreignPort}`;

        try {
            await page.evaluate(async () => {
                localStorage.removeItem('neo_pdf_blob_xss');

                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '12px', padding: '16px'},
                    theme : 'neo-theme-neo-light'
                })
            });

            // Create both a hostile text/html blob URL and a genuine application/pdf blob URL in the page's origin
            const {evilBlobUrl, realPdfBlobUrl} = await page.evaluate(() => {
                const html = '<!doctype html><html><body><script>localStorage.setItem("neo_pdf_blob_xss", "ran")</script></body></html>',
                      pdf  = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';

                return {
                    evilBlobUrl   : URL.createObjectURL(new Blob([html], {type: 'text/html'})),
                    realPdfBlobUrl: URL.createObjectURL(new Blob([pdf],  {type: 'application/pdf'}))
                }
            });

            const singleLineJsonUrl = `data:application/json;charset=utf-8,${encodeURIComponent(`{"payload":"${'A'.repeat(60_000)}"}`)}`;

            const msgId = await page.evaluate(async ({evilBlobUrl, foreignBase, pdfDataUrl, realPdfBlobUrl, singleLineJsonUrl}) => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/MessageView.mjs',
                    ntype     : 'chat-message-view',
                    parentId  : 'component-test-viewport',
                    record    : {
                        createdAt: '2026-12-29T10:15:00.000Z',
                        id       : 'msg-harmful-1',
                        parts    : [
                            {id: 'pdf-blob',  mimeType: 'application/pdf', name: 'evil-blob.pdf',   size: 120,             type: 'file', url: evilBlobUrl},
                            {id: 'pdf-same',  mimeType: 'application/pdf', name: 'evil-same.pdf',   size: 280,             type: 'file', url: '/test/playwright/component/apps/empty-viewport/index.html'},
                            {id: 'pdf-real',  mimeType: 'application/pdf', name: 'real-blob.pdf',   size: 64,              type: 'file', url: realPdfBlobUrl},
                            {id: 'pdf-data',  mimeType: 'application/pdf', name: 'agent-doc.pdf',   size: 64,              type: 'file', url: pdfDataUrl},
                            {id: 'ext-dl',    mimeType: 'image/png',       name: 'foreign-pic.png', size: 128,             type: 'file', url: `${foreignBase}/foreign-picture.png`},
                            {id: 'huge-log',  mimeType: 'text/plain',      name: 'huge-stream.log', size: 256 * 1024 * 1024, type: 'file', url: `${foreignBase}/huge-stream.log`},
                            {id: 'long-json', mimeType: 'application/json',name: 'one-line.json',   size: 60_014,          type: 'file', url: singleLineJsonUrl},
                            {id: 'bare-rel',  mimeType: 'application/zip', name: 'files.zip',       size: 2048,            type: 'file', url: 'uploads/files.zip'}
                        ],
                        role  : 'assistant',
                        status: 'complete'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            }, {evilBlobUrl, foreignBase, pdfDataUrl: samplePdf, realPdfBlobUrl, singleLineJsonUrl});
            createdIds.push(msgId);

            const cards        = page.locator(`#${msgId} .neo-chat-part-file`),
                  pdfBlobCard  = cards.nth(0),
                  pdfSameCard  = cards.nth(1),
                  pdfRealCard  = cards.nth(2),
                  pdfDataCard  = cards.nth(3),
                  foreignCard  = cards.nth(4),
                  hugeLogCard  = cards.nth(5),
                  longJsonCard = cards.nth(6),
                  bareRelCard  = cards.nth(7);

            await expect(cards).toHaveCount(8);

            // 1. Genuine blob: PDF opens directly without blob copy; data: PDF wraps into owned application/pdf blob: URL
            for (const [card, expectedHref] of [[pdfRealCard, realPdfBlobUrl], [pdfDataCard, null]]) {
                const openLink = card.locator('.neo-chat-part-file-external');
                await expect(openLink).toBeVisible();
                const href = await openLink.getAttribute('href');
                expect(href).toMatch(/^blob:/);

                if (expectedHref) {
                    expect(href).toBe(expectedHref)
                }

                const resolvedType = await page.evaluate(async url => (await (await fetch(url)).blob()).type, href);
                expect(resolvedType).toBe('application/pdf');

                const [popup] = await Promise.all([
                    context.waitForEvent('page'),
                    openLink.click()
                ]);
                await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                await popup.close().catch(() => {})
            }

            // Mislabeled HTML behind blob: or same-origin PDF claims fails content-type probe -> Download only (no Open link, 0 XSS)
            for (const card of [pdfBlobCard, pdfSameCard]) {
                await expect(card.locator('.neo-chat-part-file-external')).toHaveCount(0);
                await expect(card.locator('.neo-chat-part-file-download')).toBeVisible()
            }

            expect(await page.evaluate(() => localStorage.getItem('neo_pdf_blob_xss'))).toBeNull();

            // 2. Cross-origin Download opens a new tab instead of navigating away from the app
            const appUrlBefore = page.url();
            const [dlTab]      = await Promise.all([
                context.waitForEvent('page'),
                foreignCard.locator('.neo-chat-part-file-download').click()
            ]);
            await dlTab.close();
            expect(page.url()).toBe(appUrlBefore);
            await expect(page.locator('#component-test-viewport')).toBeVisible();

            // 3. Streaming 256 MiB log cancels far below full size (quarter-file ceiling covers Linux loopback socket buffers), shows Preview truncated, and opens bounded modal
            await expect(hugeLogCard.locator('.neo-chat-part-file-snippet code')).toContainText('worker-heartbeat ok');
            await expect(hugeLogCard.locator('.neo-chat-part-file-truncated')).toHaveText('Preview truncated');
            expect(streamBytesSent).toBeLessThan(cancelLimit);

            const hugeOpenBtn   = hugeLogCard.locator('.neo-chat-part-file-open'),
                  hugeTriggerId = await hugeOpenBtn.getAttribute('id');

            await hugeOpenBtn.click();
            const textDialog = page.locator('.neo-chat-part-file-dialog');
            await expect(textDialog).toBeVisible();
            await expect(textDialog.locator('.neo-chat-part-file-dialog-notice')).toHaveText('Showing start of file — download to view the rest');
            await expect(textDialog.locator('.neo-chat-part-file-dialog-footer .neo-chat-part-file-action')).toHaveAttribute('target', '_blank');
            expect(streamBytesSent).toBeLessThan(cancelLimit);
            await page.keyboard.press('Escape');
            await expect(textDialog).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe(hugeTriggerId);

            // Opening the text large view with Enter on "Open" also returns focus to the file on Escape
            await hugeOpenBtn.focus();
            await page.keyboard.press('Enter');
            await expect(textDialog).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(textDialog).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? null)).toBe(hugeTriggerId);

            // 4. Single-line 60 KB JSON truncates to <= 4000 chars with caption
            const jsonText = await longJsonCard.locator('.neo-chat-part-file-snippet code').textContent();
            expect(jsonText.length).toBeLessThanOrEqual(4000);
            await expect(longJsonCard.locator('.neo-chat-part-file-truncated')).toHaveText('Preview truncated');

            // 5. Bare relative URL ('uploads/files.zip') keeps Download and resolves against page directory
            const relHref = await bareRelCard.locator('.neo-chat-part-file-download').getAttribute('href');
            expect(relHref).toContain('/test/playwright/component/apps/empty-viewport/uploads/files.zip');
            expect(relHref).not.toContain('/src/worker/')
        } finally {
            await new Promise(resolve => secondOriginServer.close(resolve))
        }
    })
});
