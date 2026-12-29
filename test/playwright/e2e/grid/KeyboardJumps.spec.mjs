import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Home, End and the page keys move the selection of a grid, stop at its ends and keep the selected row in sight.
 *
 * Fixture for the two selection models: `test/playwright/component/apps/grid-cell-editing`, grid
 * `#grid-cell-editing-pooled` with 400 rows and 40 columns, `c0` locked to the start and `c39` to the end. Every cell
 * shows its place, `r<row>c<column>`. The other grids are the BigData, TreeBigData and `grid-wrap-text` ones.
 *
 * @see Neo.selection.grid.BaseModel#workerKeys
 */
const EDITING = '/test/playwright/component/apps/grid-cell-editing/index.html',
      POOLED  = '#grid-cell-editing-pooled';

/**
 * Sets configs of an App worker instance.
 * @param {import('@playwright/test').Page} page
 * @param {Object} configs The `id` of the instance and its new values
 * @returns {Promise<Boolean>}
 */
const setConfigs = (page, configs) => page.evaluate(configs => Neo.worker.App.setConfigs(configs), configs);

/**
 * Reads the selection off the DOM. Only the rows of the first region name their index, so the others are matched by
 * their record.
 * @param {import('@playwright/test').Page} page
 * @param {String} grid Selector
 * @returns {Promise<Object>} `cells`: the texts of the selected cells. `row`: the number of the selected row, from 1,
 * null without exactly one. `inSight`: every part of the selection lies inside the view's height.
 */
const readSelection = (page, grid) => page.evaluate(grid => {
    const view  = document.querySelector(`${grid} .neo-grid-view`),
          box   = view.getBoundingClientRect(),
          cells = [...view.querySelectorAll('.neo-grid-cell.neo-selected')],
          parts = [...view.querySelectorAll('.neo-grid-row.neo-selected'), ...cells],
          ids   = new Set(parts.map(node => node.closest('.neo-grid-row').dataset.recordId)),
          lead  = ids.size === 1 ? view.querySelector(`.neo-grid-row[aria-rowindex][data-record-id="${[...ids][0]}"]`) : null;

    return {
        cells  : cells.map(cell => cell.textContent),
        inSight: parts.length > 0 && parts.every(node => {
            const {bottom, top} = node.getBoundingClientRect();

            return top >= box.top - 1 && bottom <= box.bottom + 1
        }),
        row: lead ? Number(lead.getAttribute('aria-rowindex')) - 1 : null
    }
}, grid);

/**
 * Presses a key and waits until the expected row is selected and in sight.
 * @param {import('@playwright/test').Page} page
 * @param {String} grid Selector
 * @param {String} key
 * @param {Number} row From 1
 * @returns {Promise<void>}
 */
const pressToRow = async (page, grid, key, row) => {
    await page.keyboard.press(key);
    await expect.poll(async () => {
        const {inSight, row} = await readSelection(page, grid);
        return {inSight, row}
    }, {message: `${key} selects row ${row}, in sight`}).toEqual({inSight: true, row})
};

/**
 * The rows one screen of a grid with fixed-height rows holds.
 * @param {import('@playwright/test').Page} page
 * @param {String} grid Selector
 * @returns {Promise<Number>}
 */
const readPageSize = (page, grid) => page.evaluate(grid => {
    const view = document.querySelector(`${grid} .neo-grid-view`);

    return Math.floor(view.clientHeight / view.querySelector('.neo-grid-row').offsetHeight)
}, grid);

test.describe('Grid keys: Home, End, PageUp and PageDown', () => {
    test.use({viewport: {width: 1400, height: 900}});

    test.describe('with locked columns', () => {
        test.beforeEach(async ({page}) => {
            await page.goto(EDITING);
            await page.waitForSelector(`${POOLED} .neo-grid-cell[data-field="c39"]`, {state: 'visible', timeout: 30000})
        });

        test('RowModel: each key selects its row in every region, and the arrows go on from there', async ({page}) => {
            const viewId = await page.locator(`${POOLED} .neo-grid-view`).getAttribute('id'),
                  size   = await readPageSize(page, POOLED);

            await setConfigs(page, {id: viewId, selectionModel: {ntype: 'selection-grid-rowmodel'}});
            await page.locator(`${POOLED} .neo-grid-cell`).getByText('r3c3', {exact: true}).click();
            await expect.poll(async () => (await readSelection(page, POOLED)).row).toBe(3);

            for (const [key, row] of [
                ['End',          400],
                ['ArrowUp',      399],
                ['Home',         1],
                ['ArrowDown',    2],
                ['PageUp',       1], // Stops at the first row
                ['PageDown',     1 + size],
                ['PageDown',     1 + 2 * size],
                ['ArrowUp',      2 * size],
                ['PageUp',       size],
                ['Control+End',  400],
                ['PageDown',     400], // Stops at the last row
                ['ArrowUp',      399],
                ['PageUp',       399 - size],
                ['Control+Home', 1]
            ]) {
                await pressToRow(page, POOLED, key, row)
            }

            await expect(page.locator(`${POOLED} .neo-grid-row.neo-selected`), 'one row in three regions').toHaveCount(3)
        });

        test('CellModel: Home and End stay in the row, with Ctrl they leave it, and the page keys keep the column', async ({page}) => {
            const size = await readPageSize(page, POOLED);

            await page.locator(`${POOLED} .neo-grid-cell`).getByText('r3c3', {exact: true}).click();

            for (const [key, row, column] of [
                ['End',          3,            39],
                ['ArrowLeft',    3,            38],
                ['Home',         3,            0],
                ['ArrowRight',   3,            1],
                ['PageDown',     3 + size,     1],
                ['PageDown',     3 + 2 * size, 1],
                ['ArrowUp',      2 + 2 * size, 1],
                ['Control+End',  400,          39],
                ['PageDown',     400,          39], // Stops at the last row
                ['ArrowUp',      399,          39],
                ['PageUp',       399 - size,   39],
                ['Control+Home', 1,            0],
                ['PageUp',       1,            0], // Stops at the first row
                ['ArrowDown',    2,            0]
            ]) {
                await page.keyboard.press(key);
                await expect.poll(() => readSelection(page, POOLED), {message: `${key} selects r${row}c${column}, in sight`})
                    .toEqual({cells: [`r${row}c${column}`], inSight: true, row})
            }
        });

        test('a cell editor keeps Home and End', async ({page}) => {
            const editor     = page.locator(`${POOLED} .neo-grid-editor input`),
                  readScroll = () => page.locator(`${POOLED} .neo-grid-view`).evaluate(node => node.scrollTop);

            await page.locator(`${POOLED} .neo-grid-cell`).getByText('r3c3', {exact: true}).dblclick();
            await expect(editor).toBeFocused();
            await expect(editor).toHaveValue('r3c3');

            await page.keyboard.press('Home');
            await page.keyboard.type('<');
            await page.keyboard.press('End');
            await page.keyboard.type('>');

            // macOS never moves the caret of an input with these keys
            process.platform !== 'darwin' && await expect(editor).toHaveValue('<r3c3>');

            await expect(editor, 'the edit goes on').toBeFocused();
            expect(await readScroll(), 'the grid holds still').toBe(0)
        });

        test('the page around a grid scrolls with End and Home while the focus is outside of the grid', async ({page}) => {
            const readScroll = () => page.evaluate(() => document.scrollingElement.scrollTop);

            await page.locator(`${POOLED} .neo-grid-cell`).getByText('r3c3', {exact: true}).click();

            // The fixture fills the window: room below it makes the page scroll. Neo fixes the html tag with an inline style
            await page.addStyleTag({content: `
                html, body.neo-body-viewport {display: block; height: auto; overflow: visible; position: static !important}
                body.neo-body-viewport       {padding-bottom: 3000px}
                body > .neo-viewport         {height: 800px}
            `});
            await page.locator('#grid-cell-editing-outside').focus();

            await page.keyboard.press('End');
            await expect.poll(readScroll, {message: 'the page scrolls down'}).toBeGreaterThan(1000);

            await page.keyboard.press('Home');
            await expect.poll(readScroll, {message: 'and back'}).toBe(0);

            expect((await readSelection(page, POOLED)).cells, 'the selection stays').toEqual(['r3c3'])
        })
    });

    test.describe('BigData', () => {
        const GRID = '.neo-grid-container';

        let viewId;

        test.beforeEach(async ({page}) => {
            await page.goto('/examples/grid/bigData/index.html');
            await page.waitForSelector(`${GRID} .neo-grid-row[aria-rowindex="2"]`, {state: 'visible', timeout: 30000});

            viewId = await page.locator(`${GRID} .neo-grid-view`).getAttribute('id')
        });

        const selectFirstRow = page =>
            page.locator(`${GRID} .neo-grid-row[aria-rowindex="2"] .neo-grid-cell[data-field="firstname"]`).click();

        test('thirty PageDowns in 50,000 rows end where they should, with the selected row always in sight', async ({page}) => {
            // The settings sit in a drawer over the grid
            await page.locator('.controls-container-button').click();
            await page.locator('label:has-text("Amount Rows")').locator('..').locator('.neo-textfield-input').last().click();
            await page.getByRole('option', {exact: true, name: '50000'}).click();
            await expect(page.locator('[role="grid"]')).toHaveAttribute('aria-rowcount', '50001', {timeout: 30000});
            await page.locator('.controls-container-button').click();

            const size = await readPageSize(page, GRID);

            await selectFirstRow(page);

            for (let i = 1; i <= 30; i++) {
                await pressToRow(page, GRID, 'PageDown', 1 + i * size)
            }

            // Held down, a key repeats faster than the grid draws
            for (let i = 0; i < 30; i++) {
                page.keyboard.press('PageUp')
            }

            await pressToRow(page, GRID, 'ArrowDown', 2)
        });

        test('in scroll pages', async ({page}) => {
            const size = await readPageSize(page, GRID);

            // 20,000 rows are 640,000 px: a lower cap starts the pages, which take 1,000,000 rows otherwise
            await setConfigs(page, {id: viewId, maxScrollHeight: 100000});
            await expect.poll(async () => (await page.evaluate(id => Neo.worker.App.getConfigs({id, keys: ['paged']}), viewId))[0]).toBe(true);
            await selectFirstRow(page);

            for (const [key, row] of [
                ['End',      20000],
                ['ArrowUp',  19999],
                ['PageUp',   19999 - size],
                ['PageDown', 19999],
                ['Home',     1],
                ['PageDown', 1 + size],
                ['PageUp',   1]
            ]) {
                await pressToRow(page, GRID, key, row)
            }
        });

        for (const [name, selectionModel] of [
            ['no selection model', null],
            ['a ColumnModel',      {ntype: 'selection-grid-columnmodel'}]
        ]) {
            test(`with ${name}, the browser scrolls the grid`, async ({page}) => {
                const view       = page.locator(`#${viewId}`),
                      readScroll = () => view.evaluate(node => node.scrollTop);

                await expect(view).toHaveAttribute('data-neo-worker-keys', /\bEnd\b/);
                await setConfigs(page, {id: viewId, selectionModel});
                await expect(view).not.toHaveAttribute('data-neo-worker-keys');

                await selectFirstRow(page);
                await page.keyboard.press('End');
                await expect.poll(readScroll, {message: 'End scrolls down'}).toBeGreaterThan(600000);

                await page.keyboard.press('Home');
                await expect.poll(readScroll, {message: 'Home scrolls up'}).toBe(0)
            })
        }
    });

    test('with content-sized rows, the page keys move by the rows one screen holds', async ({page}) => {
        const GRID = '#grid-wrap-text';

        await page.goto('/test/playwright/component/apps/grid-wrap-text/index.html');
        await page.waitForSelector(`${GRID} .neo-grid-cell-text`, {state: 'visible', timeout: 30000});
        await page.locator(`${GRID} .neo-grid-row[aria-rowindex="2"] .neo-grid-cell`).first().click();

        await pressToRow(page, GRID, 'End',       300);
        await pressToRow(page, GRID, 'ArrowUp',   299);
        await pressToRow(page, GRID, 'Home',      1);
        await pressToRow(page, GRID, 'ArrowDown', 2);
        await pressToRow(page, GRID, 'PageUp',    1);

        for (const [key, direction] of [['PageDown', 1], ['PageDown', 1], ['PageDown', 1], ['PageUp', -1], ['PageUp', -1]]) {
            const {row} = await readSelection(page, GRID);
            let next;

            await page.keyboard.press(key);
            await expect.poll(async () => {
                next = await readSelection(page, GRID);
                return next.inSight && Math.sign(next.row - row)
            }, {message: `${key} from row ${row} moves the selection, in sight`}).toBe(direction);

            // The rows between the two fill the screen: one more would not have fit
            expect(Math.abs(next.row - row), `${key} from row ${row}`).toBeGreaterThan(1)
        }
    });

    test('in a tree grid', async ({page}) => {
        const GRID = '.neo-grid-container';

        await page.goto('/examples/grid/treeBigData/index.html');
        await page.waitForSelector(`${GRID} .neo-grid-row[aria-rowindex="2"]`, {state: 'visible', timeout: 30000});
        await page.locator(`${GRID} .neo-grid-row[aria-rowindex="2"] .neo-grid-cell[data-field="role"]`).click();

        const size  = await readPageSize(page, GRID),
              count = Number(await page.locator('[role="treegrid"]').getAttribute('aria-rowcount')) - 1;

        expect(count, 'more than one screen of open nodes').toBeGreaterThan(size);

        for (const [key, row] of [
            ['End',      count],
            ['ArrowUp',  count - 1],
            ['PageUp',   Math.max(1, count - 1 - size)],
            ['Home',     1],
            ['PageDown', 1 + size]
        ]) {
            await pressToRow(page, GRID, key, row)
        }
    })
});
