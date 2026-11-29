import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Pins the timeline's trailing edge across unused width: where the timeline ends before its region does,
 * the header and the body close it with the same frame line at the same x. The edge is paint, not layout, so the arms
 * read screen pixels at the timeline's end in one header row and one body row.
 */
const
    CASES  = [
        {family: 'Gantt chart', url: '/examples/gantt/basic/index.html'},
        {family: 'scheduler',   url: '/examples/scheduler/basic/index.html'}
    ],
    THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-dark', 'neo-theme-cyberpunk'];

// Wide enough that the example's timeline ends inside its region
test.use({viewport: {width: 2600, height: 900}});

/**
 * One screen pixel per point, as `r,g,b`, decoded in the page from a real screenshot.
 * @param {import('@playwright/test').Page} page
 * @param {{x: Number, y: Number}[]} points
 * @returns {Promise<String[]>}
 */
const pixels = async (page, points) => {
    const png = (await page.screenshot()).toString('base64');

    return page.evaluate(async ({png, points}) => {
        const image = new Image();

        image.src = `data:image/png;base64,${png}`;
        await image.decode();

        const context = new OffscreenCanvas(image.width, image.height).getContext('2d');

        context.drawImage(image, 0, 0);

        return points.map(({x, y}) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)].join())
    }, {png, points})
};

test.describe('timeline trailing edge across unused width', () => {
    for (const {family, url} of CASES) for (const theme of THEMES) {
        test(`the header and the body close the ${family} timeline with one edge (${theme})`, async ({page}) => {
            await page.goto(`${url}?theme=${theme}`);
            await page.locator('.neo-grid-row .neo-timeline-cell.neo-last-column').first().waitFor();

            const geo = await page.evaluate(() => {
                const header  = document.querySelector('.neo-timeline-header.neo-grid-header-button'),
                      toolbar = header.parentElement.getBoundingClientRect(),
                      cell    = document.querySelector('.neo-grid-row .neo-timeline-cell.neo-last-column').getBoundingClientRect(),
                      rect    = header.getBoundingClientRect();

                return {
                    bodyY       : Math.round(cell.top + cell.height / 2),
                    cellRight   : Math.round(cell.right),
                    end         : Math.round(rect.right),
                    headerY     : Math.round(rect.top + rect.height * 0.75),
                    toolbarRight: Math.round(toolbar.right)
                }
            });

            // The arm only means something where unused width follows the timeline
            expect(geo.toolbarRight).toBeGreaterThan(geo.end + 4);
            expect(geo.cellRight).toBe(geo.end);

            const [header, body] = await pixels(page, [{x: geo.end, y: geo.headerY}, {x: geo.end, y: geo.bodyY}]);

            expect(header).toBe(body)
        })
    }
});
