import {expect, test} from '../../fixtures.mjs';

/**
 * @summary `examples/grid/bigData`: a pointer drags the thumb of the grid's scrollbar from the first row to the last.
 *
 * The rows for each new place come from the App worker, later than the scroll itself. Until they are there,
 * `Neo.main.addon.GridRowScrollPinning` holds the present rows in view, so every frame a person sees has rows in it.
 */
const URL = '/examples/grid/bigData/index.html';

// A headless browser hides its scrollbars by default, and then there is no thumb to drag
test.use({launchOptions: {ignoreDefaultArgs: ['--hide-scrollbars']}});

test.describe('Dragging the thumb of a grid\'s scrollbar', () => {
    test('keeps rows in view on every frame', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(URL);

        // Systems draw different scrollbars, some with arrow buttons above the thumb. This one starts with its thumb
        await page.addStyleTag({content: `
            .neo-grid-vertical-scrollbar::-webkit-scrollbar       {width: 16px}
            .neo-grid-vertical-scrollbar::-webkit-scrollbar-thumb {background: grey; min-height: 30px}
        `});
        await expect(page.locator('.neo-grid-body [role="row"]').first()).toBeVisible({timeout: 30000});

        // The addon registers after the first rows are there, and the drag has to start on the thumb's final place
        await expect.poll(() => page.evaluate(() => {
            const scrollbar = document.querySelector('.neo-grid-vertical-scrollbar');

            return Boolean(Neo.main.addon.GridRowScrollPinning?.registrations.size) &&
                scrollbar.scrollHeight === document.querySelector('.neo-grid-view').scrollHeight
        }), {timeout: 30000}).toBe(true);

        const {height, width, x, y} = await page.locator('.neo-grid-vertical-scrollbar').boundingBox(),
              lastRow               = await page.locator('[role="grid"]').getAttribute('aria-rowcount'),
              middle                = x + width / 2,
              top                   = y + 15;

        await page.evaluate(() => {
            const view = document.querySelector('.neo-grid-view');

            window.frames = [];

            const look = () => {
                const {bottom, top} = view.getBoundingClientRect(),
                      inView        = [...view.querySelectorAll('[role="row"]')].filter(row => {
                          const rect = row.getBoundingClientRect();
                          return rect.bottom > top && rect.top < bottom
                      });

                window.frames.push({rows: inView.length, scrollTop: view.scrollTop});
                requestAnimationFrame(look)
            };

            requestAnimationFrame(look)
        });

        await page.mouse.move(middle, top);
        await page.mouse.down();
        await page.mouse.move(middle, top + height, {steps: 60});
        await page.mouse.up();

        await expect.poll(() => page.evaluate(() => {
            const {clientHeight, scrollHeight, scrollTop} = document.querySelector('.neo-grid-vertical-scrollbar');

            return Math.round(scrollHeight - clientHeight - scrollTop)
        }), 'px between the thumb and the end of its track').toBe(0);
        await expect(page.locator(`.neo-grid-body [aria-rowindex="${lastRow}"]`), 'the last row came into view').toBeInViewport();

        const moving = await page.evaluate(() => window.frames.filter(({scrollTop}, index) => index && scrollTop !== window.frames[index - 1].scrollTop));

        expect(moving.length, 'frames painted on the way').toBeGreaterThan(10);
        expect(moving.filter(({rows}) => !rows), 'frames without a row').toEqual([])
    })
});
