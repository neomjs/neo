import {test, expect} from '@playwright/test';
import http           from 'node:http';
import process        from 'node:process';

import {
    CLIP_EPSILON_PX,
    HEADER_RATIO_LIMIT,
    HEADER_SELECTORS,
    evaluateReport,
    probeDisclosures,
    probePage,
    readClippedElements,
    readHeaderRatio
} from '../../../../../buildScripts/util/geometry-probe.mjs';

/**
 * @summary Component suite for `buildScripts/util/geometry-probe.mjs` against real Chromium DOM fixtures:
 * header ratio pass/fail, disclosure `scrollTop > 0` and `summary > code` font-size checks, overflow
 * clipping detection/guards, and clean `'n/a'` fallback reports.
 */
test.describe('geometry-probe — Chromium DOM measurements', () => {
    test('measures headerRatio pass, fail, fontFamily, and n/a fallback', async ({page}) => {
        await page.setViewportSize({width: 1200, height: 800});
        await page.setContent(`
            <style>
                body { margin: 0; font-family: "Courier New", monospace; }
                .plain { height: 100px; }
            </style>
            <div class="plain">No header</div>`);

        expect(await page.evaluate(readHeaderRatio, {
            selectors: HEADER_SELECTORS,
            limit    : HEADER_RATIO_LIMIT
        })).toBe('n/a');

        await page.setContent(`
            <style>
                body { margin: 0; }
                header { height: 80px; font-family: "Courier New", monospace; }
            </style>
            <header>Top Bar</header>`);

        const passing = await page.evaluate(readHeaderRatio, {
            selectors: HEADER_SELECTORS,
            limit    : HEADER_RATIO_LIMIT
        });

        expect(passing).toMatchObject({
            status        : 'pass',
            selector      : 'header',
            height        : 80,
            viewportHeight: 800,
            ratio         : 0.1,
            limit         : HEADER_RATIO_LIMIT
        });
        expect(passing.fontFamily).toContain('Courier New');

        await page.setContent(`
            <style>
                body { margin: 0; }
                .neo-docs-classdetails-headercomponent { height: 520px; font-family: Arial, sans-serif; }
            </style>
            <div class="neo-docs-classdetails-headercomponent">Expanded Header</div>`);

        const failing = await page.evaluate(readHeaderRatio, {
            selectors: HEADER_SELECTORS,
            limit    : HEADER_RATIO_LIMIT
        });

        expect(failing).toMatchObject({
            status        : 'fail',
            selector      : '.neo-docs-classdetails-headercomponent',
            height        : 520,
            viewportHeight: 800,
            ratio         : 0.65,
            limit         : HEADER_RATIO_LIMIT
        })
    });

    test('fails disclosures when summary > code font size is smaller than detail font size', async ({page}) => {
        await page.setContent(`
            <style>
                summary { font-family: sans-serif; font-size: 16px; }
                summary code { font-family: monospace; font-size: 13px; }
                .detail-body { font-family: sans-serif; font-size: 16px; }
            </style>
            <details>
                <summary><code>--neo-button-color</code></summary>
                <div class="detail-body">Declared in button/Base.css</div>
            </details>`);

        const disclosures = await probeDisclosures(page);

        expect(disclosures.status).toBe('fail');
        expect(disclosures.items).toHaveLength(1);
        expect(disclosures.items[0]).toMatchObject({
            status         : 'fail',
            summary        : '--neo-button-color',
            summaryFontSize: 13,
            detailFontSize : 16,
            scrollTop      : 0
        });
        expect(disclosures.items[0].summaryFontFamily).toContain('monospace');
        expect(disclosures.items[0].reasons[0]).toContain('summaryFontSize < detailFontSize')
    });

    test('fails disclosures when opening causes scrollTop > 0 on a scrollable container', async ({page}) => {
        await page.setContent(`
            <style>
                ul.hook-list { height: 80px; overflow: auto; margin: 0; padding: 0; list-style: none; }
                li { min-height: 40px; }
                summary { font-size: 14px; }
                .hook-detail { height: 220px; font-size: 14px; }
            </style>
            <ul class="hook-list">
                <li>
                    <details id="hook-1">
                        <summary>Hook 1</summary>
                        <div class="hook-detail">Details</div>
                    </details>
                </li>
                <li>Spacer item</li>
            </ul>
            <script>
                document.getElementById('hook-1').addEventListener('toggle', () => {
                    document.querySelector('.hook-list').scrollTop = 120;
                });
            </script>`);

        const disclosures = await probeDisclosures(page);

        expect(disclosures.status).toBe('fail');
        expect(disclosures.items[0]).toMatchObject({
            status         : 'fail',
            summary        : 'Hook 1',
            scrollTop      : 120,
            scrollContainer: 'ul.hook-list'
        });
        expect(disclosures.items[0].reasons[0]).toContain('scrollTop > 0')
    });

    test('detects a 48px button clipped inside a 42px header container and ignores non-clipping guards', async ({page}) => {
        await page.setContent(`
            <style>
                body { margin: 0; }
                .neo-grid-header-button { height: 42px; width: 120px; overflow: hidden; display: flex; align-items: center; }
                .neo-button { height: 48px; width: 48px; flex: none; font-family: Arial, sans-serif; }
                .scroll-box { height: 40px; width: 120px; overflow: auto; }
                .scroll-item { height: 100px; }
                .clip-box { height: 30px; width: 100px; overflow: hidden; }
                .ripple { height: 60px; width: 60px; }
                .hidden-child { height: 60px; opacity: 0; }
            </style>
            <div class="neo-grid-header-button">
                <button class="neo-button">&gt;=</button>
            </div>
            <div class="scroll-box">
                <div class="scroll-item">Scrollable content</div>
            </div>
            <div class="clip-box">
                <span class="ripple" aria-hidden="true">ripple</span>
                <span class="hidden-child">ghost</span>
            </div>`);

        const clipped = await page.evaluate(readClippedElements, {epsilon: CLIP_EPSILON_PX});

        expect(clipped).toHaveLength(1);
        expect(clipped[0]).toMatchObject({
            childSelector   : 'button.neo-button',
            childText       : '>=',
            ancestorSelector: 'div.neo-grid-header-button',
            clippedSides    : ['top', 'bottom'],
            clipPx          : 3
        });
        expect(clipped[0].childRect.height).toBe(48);
        expect(clipped[0].ancestorRect.height).toBe(42);
        expect(clipped[0].childFontFamily).toBeTruthy()
    });

    test('passes a clean page with n/a disclosures and records platform and clippingCertified', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 800});
        await page.setContent(`
            <style>
                body { margin: 0; font-family: system-ui, sans-serif; }
                header { height: 56px; }
                .panel { height: 200px; overflow: hidden; padding: 8px; }
                .btn { height: 32px; }
            </style>
            <header>Portal</header>
            <main class="panel"><button class="btn">Save</button></main>`);

        const disclosures  = await probeDisclosures(page),
              headerRatio  = await page.evaluate(readHeaderRatio, {selectors: HEADER_SELECTORS, limit: HEADER_RATIO_LIMIT}),
              clippedItems = await page.evaluate(readClippedElements, {epsilon: CLIP_EPSILON_PX}),
              report       = evaluateReport({
                  url     : 'about:blank',
                  viewport: {width: 1280, height: 800},
                  headerRatio,
                  disclosures,
                  clippedItems
              });

        expect(disclosures).toBe('n/a');
        expect(report.passed).toBe(true);
        expect(report.failures).toEqual([]);
        expect(report.platform).toBe(process.platform);
        expect(report.clippingCertified).toBe(process.platform === 'linux');
        expect(report.clipped).toEqual({
            status   : process.platform === 'linux' ? 'pass' : 'unverified',
            certified: process.platform === 'linux',
            items    : []
        })
    });

    test('fails incomplete coverage on HTTP error status, missing/invisible explicit selectors, and disclosure scan cap with passing controls', async ({page}) => {
        const server = http.createServer((req, res) => {
            if (req.url === '/missing') {
                res.writeHead(404, {'content-type': 'text/html'});
                res.end('<html><body>Not Found</body></html>');
                return
            }

            res.writeHead(200, {'content-type': 'text/html'});
            res.end(`<!doctype html>
                <html><head><style>
                    body { margin: 0; font-family: Arial, sans-serif; }
                    header { height: 56px; }
                    .hidden-header, .hidden-trigger { display: none; }
                    details summary { font-size: 16px; }
                    details .detail { font-size: 14px; }
                </style></head><body>
                    <header>Header</header>
                    <div class="hidden-header">Hidden header</div>
                    <button class="hidden-trigger">Hidden</button>
                    <button class="open-trigger" onclick="document.getElementById('d1').open = true">Open</button>
                    <details id="d1"><summary>One</summary><div class="detail">Body 1</div></details>
                    <details id="d2"><summary>Two</summary><div class="detail">Body 2</div></details>
                    <details id="d3"><summary>Three</summary><div class="detail">Body 3</div></details>
                </body></html>`)
        });

        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const {port} = server.address();

        try {
            const baseUrl = `http://127.0.0.1:${port}`;

            // 1. HTTP 404 fails incomplete coverage; HTTP 200 with visible explicit selectors passes
            const notFound = await probePage(page, {
                url      : `${baseUrl}/missing`,
                platform : 'linux',
                settleMs : 0,
                timeoutMs: 5000
            });

            expect(notFound.httpStatus).toBe(404);
            expect(notFound.coverage.complete).toBe(false);
            expect(notFound.passed).toBe(false);

            const okPassing = await probePage(page, {
                url      : `${baseUrl}/ok`,
                header   : 'header',
                expand   : ['.open-trigger'],
                platform : 'linux',
                settleMs : 0,
                timeoutMs: 5000
            });

            expect(okPassing.httpStatus).toBe(200);
            expect(okPassing.coverage).toEqual({complete: true, reasons: []});
            expect(okPassing.passed).toBe(true);
            expect(okPassing.disclosures.items).toHaveLength(1);
            expect(okPassing.disclosures.truncated).toBe(false);

            // 2. Missing and invisible explicit --header / --expand selectors fail coverage
            const missingAndHidden = await probePage(page, {
                url      : `${baseUrl}/ok`,
                header   : '.hidden-header',
                expand   : ['.does-not-exist', '.hidden-trigger'],
                platform : 'linux',
                settleMs : 0,
                timeoutMs: 300
            });

            expect(missingAndHidden.coverage.complete).toBe(false);
            expect(missingAndHidden.passed).toBe(false);
            expect(missingAndHidden.failures).toEqual([
                'Explicit --header selector ".hidden-header" matched no visible element',
                'Explicit --expand selector ".does-not-exist" matched no visible element',
                'Explicit --expand selector ".hidden-trigger" matched no visible element'
            ]);

            // 3. Disclosure scan limit surfaces incomplete coverage when more eligible disclosures remain,
            //    and passes when maxDisclosures covers all eligible disclosures
            const truncated = await probePage(page, {
                url           : `${baseUrl}/ok`,
                header        : 'header',
                maxDisclosures: 2,
                platform      : 'linux',
                settleMs      : 0,
                timeoutMs     : 5000
            });

            expect(truncated.disclosures.truncated).toBe(true);
            expect(truncated.disclosures.limit).toBe(2);
            expect(truncated.disclosures.remaining).toBe(1);
            expect(truncated.disclosures.status).toBe('incomplete');
            expect(truncated.coverage.complete).toBe(false);
            expect(truncated.passed).toBe(false);

            const exactCap = await probePage(page, {
                url           : `${baseUrl}/ok`,
                header        : 'header',
                maxDisclosures: 3,
                platform      : 'linux',
                settleMs      : 0,
                timeoutMs     : 5000
            });

            expect(exactCap.disclosures.truncated).toBe(false);
            expect(exactCap.disclosures.remaining).toBe(0);
            expect(exactCap.disclosures.items).toHaveLength(3);
            expect(exactCap.coverage).toEqual({complete: true, reasons: []});
            expect(exactCap.passed).toBe(true)
        } finally {
            await new Promise(resolve => server.close(resolve))
        }
    })
});
