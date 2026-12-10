import {expect, test} from '@playwright/test';

const inlinePath = 'examples/grid/orderReviewDesk/orderData.mjs';
const fencedLine = 'FENCED_LONG_MARKER_'.repeat(30);
const markdown   = [
    'The sample records come from `' + inlinePath + '`.',
    ['```text', fencedLine, '```'].join('\n')
].join('\n\n');

for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 900}]) {
    test(`inline code fits at ${viewport.width}px while fenced code scrolls`, async ({page}) => {
        await page.setViewportSize(viewport);
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const id = await page.evaluate(async value => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/Markdown.mjs',
                ntype     : 'markdown',
                parentId  : 'component-test-viewport',
                value
            });

            if (!result.success) {
                throw new Error(`Component creation failed: ${result.error.message}`)
            }

            return result.id
        }, markdown);

        try {
            const article = page.locator(`#${id}`);
            const inline  = article.locator('p code');
            const fence   = article.locator('pre.hljs');

            await expect(inline).toHaveText(inlinePath);
            await expect(fence).toHaveText(fencedLine);
            await page.evaluate(() => document.fonts.ready);

            const scroll = await fence.evaluate(pre => {
                const {overflowX, whiteSpace} = getComputedStyle(pre);
                pre.scrollLeft = pre.scrollWidth;

                return {overflowX, whiteSpace, clientWidth: pre.clientWidth,
                    scrollWidth: pre.scrollWidth, scrollLeft: pre.scrollLeft}
            });

            expect(scroll.overflowX).toBe('scroll');
            expect(scroll.whiteSpace).toBe('pre');
            expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
            expect(scroll.scrollLeft).toBeGreaterThan(0);

            const geometry = await inline.evaluate(code => {
                const paragraph = code.closest('p').getBoundingClientRect();
                const range     = document.createRange();
                range.selectNodeContents(code);

                const rects = [...range.getClientRects()].filter(rect => rect.width && rect.height);

                return {
                    lines    : new Set(rects.map(rect => Math.round(rect.top))).size,
                    rightEdge: Math.max(...rects.map(rect => rect.right)),
                    available: paragraph.right
                }
            });

            expect(geometry.rightEdge).toBeLessThanOrEqual(geometry.available + 1);
            expect(geometry.lines).toBe(viewport.width === 390 ? 2 : 1)
        } finally {
            await page.evaluate(componentId => Neo.worker.App.destroyNeoInstance(componentId), id)
        }
    })
}
