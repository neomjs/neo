import {expect, test} from '../../fixtures.mjs';

/**
 * @summary On a phone the workbench stage shows its example at the size the example configured: a component wider
 * than the stage fits the stage's width, a taller one keeps its height while the stage scrolls, and the Inspector
 * keeps its controls and code in view below.
 */

test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});

/**
 * @summary Finds the stage's example component and reads its configured size in the App worker.
 * @param {Object} page The Playwright page.
 * @param {Object} app  The connected Neural Link app.
 * @returns {Promise<Object>} Its `id`, and its `height` and `width` as configured.
 */
async function findExample(page, app) {
    const node = page.locator('.neo-example-container > *').first();

    await expect(node).toBeVisible({timeout: 15000});

    const id = await node.getAttribute('id');

    return {id, ...await app.getComponent(id, ['height', 'width'])}
}

/**
 * @summary Measures a stage item against the stage's content box, which excludes the stage's padding.
 * @param {Object} page The Playwright page.
 * @param {String} id   The stage item's DOM id.
 * @returns {Promise<Object>}
 */
function measure(page, id) {
    return page.evaluate(id => {
        const
            box   = document.querySelector('.neo-example-container'),
            style = getComputedStyle(box),
            rect  = box.getBoundingClientRect(),
            item  = document.getElementById(id).getBoundingClientRect();

        return {
            contentLeft : rect.left  + parseFloat(style.paddingLeft),
            contentRight: rect.right - parseFloat(style.paddingRight),
            height      : item.height,
            left        : item.left,
            right       : item.right,
            scrollsX    : box.scrollWidth > box.clientWidth
        }
    }, id)
}

test.describe('Workbench stage on a phone', () => {
    test('date/selectorContainer shows the selector at its configured 300 px, so every week of the month is in reach', async ({neuralLink, page}) => {
        await page.goto('/examples/date/selectorContainer/index.html');

        const
            app      = await neuralLink.connectToApp('Neo.examples.date.selectorContainer'),
            selector = await findExample(page, app);

        expect(selector.height).toBe(300);

        await expect.poll(async () => (await measure(page, selector.id)).height, {
            message: 'the stage keeps the configured height instead of squeezing the selector into its own',
            timeout: 15000
        }).toBe(300)
    });

    test('tab/container fits its 500 px tab container into the stage width and keeps its height', async ({neuralLink, page}) => {
        await page.goto('/examples/tab/container/index.html');

        const
            app  = await neuralLink.connectToApp('Neo.examples.tab.container'),
            tabs = await findExample(page, app);

        expect(tabs.width).toBe(500);

        await expect(async () => {
            const geometry = await measure(page, tabs.id);

            expect(geometry.height).toBe(300);
            expect(geometry.left).toBeGreaterThanOrEqual(geometry.contentLeft);
            expect(geometry.right).toBeLessThanOrEqual(geometry.contentRight);
            expect(geometry.scrollsX, 'nothing on the stage reaches past its width').toBe(false)
        }).toPass({timeout: 15000})
    });

    test('a short phone keeps the Inspector controls and code in view below a tall component', async ({neuralLink, page}) => {
        await page.setViewportSize({width: 375, height: 667});
        await page.goto('/examples/functional/nestedComponents/index.html');

        const app = await neuralLink.connectToApp('Neo.examples.functional.nestedComponents');

        await expect.poll(async () => [].concat(await app.queryComponent({reference: 'code-panel'}, ['id']) ?? []).length, {
            message: 'the Inspector renders its code panel',
            timeout: 15000
        }).toBe(1);

        await Promise.all([
            expect(page.locator('.neo-configuration-panel-body')).toBeVisible({timeout: 15000}),
            expect(page.locator('.neo-workbench-code-panel')).toBeVisible({timeout: 15000}),
            expect(page.locator('.neo-workbench-stage')).toBeVisible({timeout: 15000})
        ]);

        await expect(async () => {
            const layout = await page.evaluate(() => {
                const rect = selector => document.querySelector(selector).getBoundingClientRect();

                return {
                    bodyHeight : rect('.neo-configuration-panel-body').height,
                    codeBottom : rect('.neo-workbench-code-panel').bottom,
                    stageBottom: rect('.neo-workbench-stage').bottom,
                    viewport   : innerHeight
                }
            });

            expect(layout.bodyHeight, 'two rows of controls').toBeGreaterThanOrEqual(110);
            expect(layout.codeBottom, 'the code panel ends inside the viewport').toBeLessThanOrEqual(layout.viewport);
            expect(layout.stageBottom).toBeLessThan(layout.codeBottom)
        }).toPass({timeout: 15000})
    })
});
