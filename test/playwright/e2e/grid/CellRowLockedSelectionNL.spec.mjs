/**
 * @file test/playwright/e2e/grid/CellRowLockedSelectionNL.spec.mjs
 * @summary Whitebox E2E regression test verifying that `CellRowModel` and `CellColumnRowModel`
 * paint and clear `.neo-selected` across all three locked-column regions (locked-start, center,
 * locked-end) on both cell click and arrow-key row navigation.
 *
 * @see Neo.selection.grid.CellRowModel
 * @see Neo.selection.grid.CellColumnRowModel
 */
import {expect, test} from '../../fixtures.mjs';

const URL = '/examples/grid/container/index.html';

test.describe('Locked-column 3-region row painting with CellRowModel and CellColumnRowModel', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 1440, height: 900}});

    let pageErrors;

    test.beforeEach(async ({page, neuralLink}) => {
        void neuralLink;
        pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto(URL);
        await expect(page.locator('.neo-grid-cell[aria-selected="true"]')).toHaveCount(1, {timeout: 30000})
    });

    test.afterEach(() => {
        expect(pageErrors, 'no uncaught page errors').toEqual([])
    });

    for (const [radioLabel, expectedNtype] of [
        ['Cell & Row',          'selection-grid-cellrowmodel'],
        ['Cell & Column & Row', 'selection-grid-cellcolumnrowmodel']
    ]) {
        test(`${radioLabel} (${expectedNtype}): click and arrow keys paint and clear all three locked regions`, async ({page, neuralLink}) => {
            const app = await neuralLink.connectToApp('Neo.examples.grid.container');

            const grids  = await app.findInstances({ntype: 'grid-container'}, ['id']),
                  gridId = (Array.isArray(grids) ? grids[0] : grids)?.id;

            expect(gridId, 'grid-container must exist in the App Worker').toBeTruthy();

            const [staffCols, roleCols] = await Promise.all([
                app.findInstances({dataField: 'staff'}, ['id']),
                app.findInstances({dataField: 'role'},  ['id'])
            ]);

            expect(staffCols.length, 'staff column must exist').toBeGreaterThan(0);
            expect(roleCols.length,  'role column must exist').toBeGreaterThan(0);

            // Lock staff to start and role to end so the grid renders all three bodies
            await app.setProperties(staffCols[0].id, {locked: 'start'});
            await app.setProperties(roleCols[0].id,  {locked: 'end'});

            let bodyIds;

            await expect.poll(async () => {
                const props = await app.getComponent(gridId, ['bodyStart.id', 'body.id', 'bodyEnd.id']);

                bodyIds = {
                    start : props['bodyStart.id'],
                    center: props['body.id'],
                    end   : props['bodyEnd.id']
                };

                return Boolean(bodyIds.start && bodyIds.center && bodyIds.end)
            }, {message: 'grid must mount locked-start, center, and locked-end bodies', timeout: 10000}).toBe(true);

            const startBody  = page.locator(`#${bodyIds.start}`),
                  centerBody = page.locator(`#${bodyIds.center}`),
                  endBody    = page.locator(`#${bodyIds.end}`);

            await expect(startBody .locator('.neo-grid-row').first()).toBeVisible();
            await expect(centerBody.locator('.neo-grid-row').first()).toBeVisible();
            await expect(endBody   .locator('.neo-grid-row').first()).toBeVisible();

            const rowIn = (bodyLocator, recordId) => bodyLocator.locator(`.neo-grid-row[data-record-id="${recordId}"]`);

            // Switch to target selection model through the Inspector radio control
            await page.locator('.neo-radiofield').filter({hasText: new RegExp(`^${radioLabel}$`)}).click();

            await expect.poll(async () => {
                const props = await app.getComponent(gridId, ['view.selectionModel.ntype']);
                return props['view.selectionModel.ntype']
            }, {timeout: 5000}).toBe(expectedNtype);

            const row2Center = centerBody.locator('.neo-grid-row').nth(2),
                  row3Center = centerBody.locator('.neo-grid-row').nth(3),
                  recordId2  = await row2Center.getAttribute('data-record-id'),
                  recordId3  = await row3Center.getAttribute('data-record-id');

            expect(recordId2, 'row 2 must carry data-record-id').toBeTruthy();
            expect(recordId3, 'row 3 must carry data-record-id').toBeTruthy();
            expect(recordId3).not.toBe(recordId2);

            // 1. Click a center-region cell on row 2 -> all three regions must paint row 2
            await row2Center.locator('.neo-grid-cell[data-field="mon"]').click();

            await expect(row2Center.locator('.neo-grid-cell[data-field="mon"]')).toHaveAttribute('aria-selected', 'true');
            await expect(rowIn(startBody,  recordId2), 'locked-start row 2 painted after click').toHaveClass(/neo-selected/);
            await expect(rowIn(centerBody, recordId2), 'center row 2 painted after click').toHaveClass(/neo-selected/);
            await expect(rowIn(endBody,    recordId2), 'locked-end row 2 painted after click').toHaveClass(/neo-selected/);

            // Only the ARIA lead region announces aria-selected on the row
            await expect(page.locator(`.neo-grid-row[data-record-id="${recordId2}"][aria-selected="true"]`)).toHaveCount(1);

            const afterClickRows = (await app.getComponent(gridId, ['view.selectionModel.selectedRows']))['view.selectionModel.selectedRows'];
            expect(afterClickRows).toEqual([recordId2]);

            // 2. Press ArrowDown -> row 2 clears and row 3 paints in ALL THREE regions
            await page.keyboard.press('ArrowDown');

            await expect(row3Center.locator('.neo-grid-cell[data-field="mon"]')).toHaveAttribute('aria-selected', 'true');
            await expect(rowIn(startBody,  recordId2), 'locked-start row 2 cleared after ArrowDown').not.toHaveClass(/neo-selected/);
            await expect(rowIn(centerBody, recordId2), 'center row 2 cleared after ArrowDown').not.toHaveClass(/neo-selected/);
            await expect(rowIn(endBody,    recordId2), 'locked-end row 2 cleared after ArrowDown').not.toHaveClass(/neo-selected/);

            await expect(rowIn(startBody,  recordId3), 'locked-start row 3 painted after ArrowDown').toHaveClass(/neo-selected/);
            await expect(rowIn(centerBody, recordId3), 'center row 3 painted after ArrowDown').toHaveClass(/neo-selected/);
            await expect(rowIn(endBody,    recordId3), 'locked-end row 3 painted after ArrowDown').toHaveClass(/neo-selected/);

            await expect(page.locator(`.neo-grid-row[data-record-id="${recordId3}"][aria-selected="true"]`)).toHaveCount(1);

            const afterDownRows = (await app.getComponent(gridId, ['view.selectionModel.selectedRows']))['view.selectionModel.selectedRows'];
            expect(afterDownRows).toEqual([recordId3]);

            // 3. Press ArrowUp -> row 3 clears and row 2 repaints in ALL THREE regions
            await page.keyboard.press('ArrowUp');

            await expect(row2Center.locator('.neo-grid-cell[data-field="mon"]')).toHaveAttribute('aria-selected', 'true');
            await expect(rowIn(startBody,  recordId3), 'locked-start row 3 cleared after ArrowUp').not.toHaveClass(/neo-selected/);
            await expect(rowIn(centerBody, recordId3), 'center row 3 cleared after ArrowUp').not.toHaveClass(/neo-selected/);
            await expect(rowIn(endBody,    recordId3), 'locked-end row 3 cleared after ArrowUp').not.toHaveClass(/neo-selected/);

            await expect(rowIn(startBody,  recordId2), 'locked-start row 2 repainted after ArrowUp').toHaveClass(/neo-selected/);
            await expect(rowIn(centerBody, recordId2), 'center row 2 repainted after ArrowUp').toHaveClass(/neo-selected/);
            await expect(rowIn(endBody,    recordId2), 'locked-end row 2 repainted after ArrowUp').toHaveClass(/neo-selected/)
        })
    }
});
