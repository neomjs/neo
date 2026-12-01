import {test, expect} from '@playwright/test';
import process        from 'node:process';

import {
    CLIP_EPSILON_PX,
    HEADER_RATIO_LIMIT,
    HEADER_SELECTORS,
    evaluateReport,
    probeDisclosures,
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
            status   : 'pass',
            certified: process.platform === 'linux',
            items    : []
        })
    })
});
