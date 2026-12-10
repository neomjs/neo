import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Waits for the dedicated App Worker and evaluates `fn` inside it.
 * @param {import('@playwright/test').Page} page
 * @param {Function} fn
 * @param {*} [arg]
 * @returns {Promise<*>}
 */
async function evalInAppWorker(page, fn, arg) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(fn, arg)
}

/**
 * @summary Measures each summary bar's label and bracket from the top of its timeline cell, in CSS pixels.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>} One `{id, cellHeight, labelTop, labelBottom, bracketTop}` per rendered summary bar
 */
function measureSummaries(page) {
    return page.evaluate(() => [...document.querySelectorAll('.neo-gantt-bar-summary')].map(bar => {
        const
            cell    = bar.closest('.neo-timeline-cell').getBoundingClientRect(),
            label   = bar.querySelector('.neo-timeline-bar-label').getBoundingClientRect(),
            bracket = bar.querySelector('.neo-gantt-summary-bracket').getBoundingClientRect();

        return {
            id         : bar.dataset.eventId,
            cellHeight : Math.round(cell.height),
            labelTop   : label.top    - cell.top,
            labelBottom: label.bottom - cell.top,
            bracketTop : bracket.top  - cell.top
        }
    }))
}

/**
 * @summary Waits until the given summary bars render in rows of `rowHeight`, then asserts each label lies inside its
 * cell and, in rows of 34px and more, still rests 1px above its bracket.
 * @param {import('@playwright/test').Page} page
 * @param {String[]} ids
 * @param {Number} rowHeight
 */
async function expectLabelsInCells(page, ids, rowHeight) {
    await expect.poll(async () => (await measureSummaries(page)).map(({cellHeight, id}) => `${id}:${cellHeight}`))
        .toEqual(ids.map(id => `${id}:${rowHeight}`));

    for (const {bracketTop, id, labelBottom, labelTop} of await measureSummaries(page)) {
        expect(labelTop,    `${id}: label top`).toBeGreaterThanOrEqual(-0.5);
        expect(labelBottom, `${id}: label bottom`).toBeLessThanOrEqual(rowHeight + 0.5);

        if (rowHeight >= 34) {
            expect(Math.abs(labelBottom - (bracketTop - 1)), `${id}: label rests 1px above the bracket`).toBeLessThanOrEqual(0.5)
        }
    }
}

for (const rowHeight of [19, 26, 29, 36, 44]) {
    test(`a summary label stays inside its ${rowHeight}px row`, async ({page}) => {
        await page.goto('/examples/gantt/basic/index.html');
        await expect(page.locator('.neo-gantt-bar-summary')).toHaveCount(3);

        await evalInAppWorker(page, height => {
            [...globalThis.Neo.manager.Instance.items.values()].find(item => item.className === 'Neo.gantt.Container').rowHeight = height
        }, rowHeight);

        await expectLabelsInCells(page, ['phase', 'phase-water', 'phase-plant'], rowHeight)
    })
}

// The planning dashboard compacts its rows from 29px to 19px when the window is 640px tall or less
for (const [height, rowHeight] of [[900, 29], [640, 19]]) {
    test(`the planning dashboard's summary labels stay inside its ${rowHeight}px rows`, async ({page}) => {
        await page.setViewportSize({width: 1440, height});
        await page.goto('/examples/dashboard/planning/index.html');

        await expectLabelsInCells(page, ['install', 'welcome'], rowHeight)
    })
}
