/**
 * @file test/playwright/e2e/grid/ActionCellDeleteScroll.spec.mjs
 * @summary Verifies clicking "Delete" inside a scrolled grid's container action cell deletes the exact row it stands in.
 * @see Neo.container.Base#afterSetItems
 * @see Neo.grid.column.Component#cellRenderer
 */
import {expect, test} from '../../fixtures.mjs';

test.use({viewport: {width: 900, height: 360}});

test.describe('Grid container action cell delete after scroll (#25320)', () => {
    test('AC-7: clicking Delete in a scrolled grid deletes the row it stands in, never a stale recycled record', async ({page}) => {
        await page.goto('/test/playwright/e2e/grid/fixtures/action-cell-scroll/index.html');
        await page.waitForSelector('.neo-grid-body [role="row"] .action-delete-btn', {timeout: 30000});

        const readVisibleRows = () => page.evaluate(() => {
            const view     = document.querySelector('.neo-grid-view'),
                  viewRect = view.getBoundingClientRect();

            return [...document.querySelectorAll('.neo-grid-body [role="row"]')]
                .map(row => {
                    const rect   = row.getBoundingClientRect(),
                          cells  = [...row.children],
                          idText = cells[0]?.textContent.trim(),
                          name   = cells[1]?.textContent.trim(),
                          btn    = row.querySelector('.action-delete-btn');

                    return {
                        btnId   : btn?.id || null,
                        btnText : btn?.textContent.trim() || null,
                        id      : Number(idText),
                        inView  : rect.bottom > viewRect.top + 10 && rect.top < viewRect.bottom - 10,
                        name,
                        recordId: row.dataset.recordId
                    }
                })
                .filter(row => row.inView && Number.isFinite(row.id))
                .sort((a, b) => a.id - b.id)
        });

        // Precondition at top: rows 0..3 match their Delete button labels
        const atTop = await readVisibleRows();
        expect(atTop.length).toBeGreaterThan(2);
        expect(atTop[0].id).toBe(0);
        atTop.forEach(row => expect(row.btnText).toBe(`Delete ${row.id}`));

        // Scroll past the row pool buffer to row ~90
        await page.evaluate(() => {
            const view = document.querySelector('.neo-grid-view');
            view.scrollTop = 90 * 40
        });

        await expect.poll(async () => {
            const rows = await readVisibleRows();
            return rows.length > 0 && rows[0].id >= 85
        }, {timeout: 10000}).toBe(true);

        // Wait for scrolled labels to reconcile with their recycled rows
        await expect.poll(async () => {
            const rows = await readVisibleRows();
            return rows.every(row => row.btnText === `Delete ${row.id}`)
        }, {timeout: 10000}).toBe(true);

        const scrolledRows = await readVisibleRows(),
              targetRow    = scrolledRows[1];

        expect(targetRow.id).toBeGreaterThanOrEqual(86);
        expect(targetRow.btnText).toBe(`Delete ${targetRow.id}`);

        // Click the actual Delete button in the DOM for `targetRow`
        await page.locator(`#${targetRow.btnId}`).click();

        // Verify inside the App worker that `targetRow.id` was deleted — and row 0 is still intact!
        const worker = page.workers().find(w => w.url().includes('/worker/App'));

        await expect.poll(async () => worker.evaluate(targetId => {
            const grid  = Neo.getComponent('action-cell-grid'),
                  store = grid?.store;

            return {
                count       : store?.getCount(),
                deleted     : [...(globalThis.__actionCellDeleted || [])],
                hasRow0     : Boolean(store?.get(0)),
                hasTargetRow: Boolean(store?.get(targetId))
            }
        }, targetRow.id), {timeout: 10000}).toEqual({
            count       : 149,
            deleted     : [targetRow.id],
            hasRow0     : true,
            hasTargetRow: false
        })
    })
});
