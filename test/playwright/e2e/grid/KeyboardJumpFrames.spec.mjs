import {expect, test} from '../../fixtures.mjs';

/**
 * @summary A key that moves the grid far away shows the rows of the new place, not an empty view.
 *
 * The BigData example holds 20,000 rows, 640,000 px, of which about 30 are in the DOM. A view that scrolls before
 * its rows are there is empty until the App worker has rendered them. Rows and scroll offset therefore arrive in one
 * update, and this spec looks at what each frame draws on the way.
 *
 * @see Neo.grid.RowScroll#planScrollToOffset
 */
const lastRow = 19999,
      VIEW    = '.neo-grid-view';

/**
 * Records every drawn frame from the next keydown on, for 600 ms.
 *
 * An animation callback runs before its frame is drawn, and the main thread writes its deltas in one as well. The
 * sample is therefore taken in a task that follows it: by then the frame is out and nothing has changed since.
 * A frame counts as empty when no row covers the view at 10, 50 or 90 % of its height.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
const recordFrames = page => page.evaluate(selector => {
    const view           = document.querySelector(selector),
          {port1, port2} = new MessageChannel(),
          sampleNext     = () => requestAnimationFrame(() => port2.postMessage(null)),
          frames         = [];

    let start;

    window.keyFrames = new Promise(resolve => {
        port1.onmessage = () => {
            const box  = view.getBoundingClientRect(),
                  time = Math.round(performance.now() - start),
                  rows = [...view.querySelectorAll('.neo-grid-row')].map(row => ({
                      index: Number(row.getAttribute('aria-rowindex')) - 2,
                      rect : row.getBoundingClientRect()
                  })).filter(({rect}) => rect.height > 0 && rect.bottom > box.top && rect.top < box.bottom);

            frames.push({
                first  : Math.min(...rows.map(row => row.index)),
                isEmpty: [.1, .5, .9].some(share => {
                    const y = box.top + box.height * share;
                    return !rows.some(({rect}) => rect.top <= y && rect.bottom > y)
                }),
                last: Math.max(...rows.map(row => row.index)),
                time
            });

            time < 600 ? sampleNext() : resolve(frames)
        }
    });

    window.addEventListener('keydown', () => {
        start = performance.now();
        sampleNext()
    }, {capture: true, once: true})
}, VIEW);

test.describe('Grid keys which move far draw no empty view', () => {
    test.use({viewport: {width: 1400, height: 900}});

    test.beforeEach(async ({page}) => {
        await page.goto('/examples/grid/bigData/index.html');
        await page.waitForSelector(`${VIEW} .neo-grid-row[aria-rowindex="2"]`, {state: 'visible', timeout: 30000})
    });

    for (const {before, configs, covers, key, mode = '', owner} of [
        {key: 'End',      covers: lastRow},
        {key: 'Home',     covers: 0, before: 'End'},
        {key: 'ArrowUp',  covers: lastRow}, // From the first row: the arrows wrap
        {key: 'PageDown', covers: 40, before: 'PageDown'},
        {key: 'End',      covers: lastRow, mode: ' in scroll pages', owner: VIEW, configs: {maxScrollHeight: 100000}},
        {key: 'End',      covers: lastRow, mode: ' without row scroll pinning', owner: '.neo-grid-container', configs: {useRowScrollPinning: false}}
    ]) {
        test(`${key}${mode} draws at most one empty frame`, async ({page}, testInfo) => {
            configs && await page.evaluate(({configs, owner}) =>
                Neo.worker.App.setConfigs({id: document.querySelector(owner).id, ...configs}), {configs, owner});

            await page.locator(`${VIEW} .neo-grid-row[aria-rowindex="2"] .neo-grid-cell[data-field="firstname"]`).click();
            await expect(page.locator(`${VIEW} .neo-grid-row.neo-selected`)).toHaveAttribute('aria-rowindex', '2');

            if (before) {
                await recordFrames(page);
                await page.keyboard.press(before);
                await page.evaluate(() => window.keyFrames)
            }

            await recordFrames(page);
            await page.keyboard.press(key);

            const frames  = await page.evaluate(() => window.keyFrames),
                  empty   = frames.filter(frame => frame.isEmpty),
                  arrived = frames.find((frame, index) => frames.slice(index).every(({first, isEmpty, last}) =>
                      !isEmpty && first <= covers && last >= covers));

            await testInfo.attach('frames', {body: JSON.stringify(frames, null, 2), contentType: 'application/json'});

            expect(frames.length, 'the frames got sampled').toBeGreaterThan(10);
            expect(arrived, `row ${covers} came into view and stayed`).toBeDefined();
            expect(empty.length, `empty frames, at ${empty.map(frame => frame.time)} ms`).toBeLessThanOrEqual(1)
        })
    }
});
