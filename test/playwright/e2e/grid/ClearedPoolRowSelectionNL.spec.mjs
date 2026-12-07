/**
 * @file test/playwright/e2e/grid/ClearedPoolRowSelectionNL.spec.mjs
 * @summary Verifies in live Chromium DOM (App + VDom workers) that cleared pooled grid rows
 * hold no `.neo-selected` or `[aria-selected="true"]` under Row, Cell, and Column-after-shrink.
 *
 * @see Neo.grid.Row#createVdom
 * @see Neo.selection.grid.BaseModel#applyCellSelection
 * @see Neo.selection.grid.BaseModel#updateColumns
 */
import {expect, test} from '../../fixtures.mjs';

const URL = '/examples/grid/container/index.html';

const SHRUNK_RECORDS = [
    {id: 'c01', staff: 'Amara Okafor',     unit: 'ICU',       role: 'Charge RN', mon: '07–15', tue: '07–15', wed: '07–15', thu: '07–15', fri: 'Off',   sat: 'Off',   sun: '07–15'},
    {id: 'c02', staff: 'Henrik Lindqvist', unit: 'Emergency', role: 'Attending', mon: '15–23', tue: '15–23', wed: 'Off',   thu: '15–23', fri: '15–23', sat: '15–23', sun: 'Off'}
];

/**
 * @summary Reads selection state across all hidden (`display: none`) pooled `.neo-grid-row` elements in the live DOM.
 * @param {Object} page Playwright page
 * @returns {Promise<Object>}
 */
function readHiddenSelection(page) {
    return page.evaluate(() => {
        const hiddenRows = [...document.querySelectorAll('.neo-grid-row')].filter(row => row.style.display === 'none');

        return {
            hiddenAriaSelectedCells: hiddenRows.reduce((sum, row) => sum + row.querySelectorAll('.neo-grid-cell[aria-selected="true"]').length, 0),
            hiddenAriaSelectedRows : hiddenRows.filter(row => row.getAttribute('aria-selected') === 'true').length,
            hiddenRowCount         : hiddenRows.length,
            hiddenSelectedCells    : hiddenRows.reduce((sum, row) => sum + row.querySelectorAll('.neo-grid-cell.neo-selected').length, 0),
            hiddenSelectedRows     : hiddenRows.filter(row => row.classList.contains('neo-selected')).length
        }
    })
}

/**
 * @summary Opens the grid selection modes example, waits for first paint, and returns its Neural Link app and store.
 * @param {Object} page
 * @param {Object} neuralLink
 * @returns {Promise<{app: Object, chooseRadio: Function, store: Object}>}
 */
async function openSelectionGrid(page, neuralLink) {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(URL);

    const app         = await neuralLink.connectToApp('Neo.examples.grid.container'),
          chooseRadio = label => page.locator('.neo-radiofield').filter({hasText: new RegExp(`^${label}$`)}).click();

    await expect(page.locator('.neo-grid-cell[aria-selected="true"]')).toHaveCount(1, {timeout: 30000});

    const [store] = await app.findInstances({className: 'Neo.examples.grid.container.MainStore'}, ['id']);
    expect(store?.id, 'MainStore instance resolved via Neural Link').toBeTruthy();

    return {app, chooseRadio, store}
}

test.describe('Cleared pooled grid row DOM selection cleanup (Neural Link)', () => {
    test('RowModel: shrinking the store removes .neo-selected and aria-selected from hidden pool rows in the DOM', async ({page, neuralLink}) => {
        const {app, chooseRadio, store} = await openSelectionGrid(page, neuralLink);

        await chooseRadio('Row');
        const targetRow = page.locator('.neo-grid-row').nth(3);
        await targetRow.click();
        await expect(targetRow).toHaveClass(/neo-selected/);
        await expect(targetRow).toHaveAttribute('aria-selected', 'true');

        await app.setProperties(store.id, {data: SHRUNK_RECORDS});

        await expect.poll(async () => (await readHiddenSelection(page)).hiddenRowCount, {timeout: 10000}).toBeGreaterThan(0);
        await expect.poll(() => readHiddenSelection(page), {timeout: 10000}).toMatchObject({
            hiddenAriaSelectedCells: 0,
            hiddenAriaSelectedRows : 0,
            hiddenSelectedCells    : 0,
            hiddenSelectedRows     : 0
        })
    });

    test('CellModel: shrinking the store removes .neo-selected and aria-selected from hidden pooled cells in the DOM', async ({page, neuralLink}) => {
        const {app, store} = await openSelectionGrid(page, neuralLink);

        const targetCell = page.locator('.neo-grid-row').nth(3).locator('.neo-grid-cell[data-field="tue"]');
        await targetCell.click();
        await expect(targetCell).toHaveClass(/neo-selected/);
        await expect(targetCell).toHaveAttribute('aria-selected', 'true');

        await app.setProperties(store.id, {data: SHRUNK_RECORDS});

        await expect.poll(async () => (await readHiddenSelection(page)).hiddenRowCount, {timeout: 10000}).toBeGreaterThan(0);
        await expect.poll(() => readHiddenSelection(page), {timeout: 10000}).toMatchObject({
            hiddenAriaSelectedCells: 0,
            hiddenAriaSelectedRows : 0,
            hiddenSelectedCells    : 0,
            hiddenSelectedRows     : 0
        })
    });

    test('ColumnModel: selecting a column after shrinking the store paints visible rows only and leaves hidden pool rows clean', async ({page, neuralLink}) => {
        const {app, chooseRadio, store} = await openSelectionGrid(page, neuralLink);

        await app.setProperties(store.id, {data: SHRUNK_RECORDS});
        await expect.poll(async () => (await readHiddenSelection(page)).hiddenRowCount, {timeout: 10000}).toBeGreaterThan(0);

        await chooseRadio('Column');
        const visibleMonCell = page.locator('.neo-grid-row').first().locator('.neo-grid-cell[data-field="mon"]');
        await expect(visibleMonCell).toHaveClass(/neo-selected/, {timeout: 10000});

        await page.keyboard.press('ArrowRight');
        const visibleTueCell = page.locator('.neo-grid-row').first().locator('.neo-grid-cell[data-field="tue"]');
        await expect(visibleTueCell).toHaveClass(/neo-selected/, {timeout: 10000});

        const hidden = await readHiddenSelection(page);
        expect(hidden.hiddenRowCount).toBeGreaterThan(0);
        expect(hidden).toMatchObject({
            hiddenAriaSelectedCells: 0,
            hiddenAriaSelectedRows : 0,
            hiddenSelectedCells    : 0,
            hiddenSelectedRows     : 0
        })
    })
});
