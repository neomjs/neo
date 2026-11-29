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

/**
 * The timeline's end, read once the example has rendered its last column, with one header and one body point on it.
 * The arms only mean something where unused width follows the timeline, so this asserts that first.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{x: Number, headerY: Number, bodyY: Number}>}
 */
const trailingEdge = async page => {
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

    expect(geo.toolbarRight).toBeGreaterThan(geo.end + 4);
    expect(geo.cellRight).toBe(geo.end);

    return {x: geo.end, headerY: geo.headerY, bodyY: geo.bodyY}
};

test.describe('timeline trailing edge across unused width', () => {
    for (const {family, url} of CASES) for (const theme of THEMES) {
        test(`the header and the body close the ${family} timeline with one edge (${theme})`, async ({page}) => {
            await page.goto(`${url}?theme=${theme}`);

            const {x, headerY, bodyY} = await trailingEdge(page),
                  [header, body]      = await pixels(page, [{x, y: headerY}, {x, y: bodyY}]);

            expect(header).toBe(body)
        })
    }

    // The built-in themes give the frame and the header's dividers one colour; the Meridian example gives them two.
    // The edge across unused width is the frame, so a split pair must leave both rows in the frame colour
    test('the header closes the timeline in the frame colour where the divider colour differs', async ({page}) => {
        await page.goto(`${CASES[0].url}?theme=neo-theme-neo-dark`);
        await page.addStyleTag({content: `.neo-gantt, .neo-gantt * {
            --neo-grid-container-border-color          : rgb(255 0 0);
            --neo-grid-header-button-border-right-color: rgb(0 0 255);
        }`});

        const {x, headerY, bodyY} = await trailingEdge(page);

        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        const [header, body] = await pixels(page, [{x, y: headerY}, {x, y: bodyY}]);

        expect(body).toBe('255,0,0');
        expect(header).toBe(body)
    })
});
