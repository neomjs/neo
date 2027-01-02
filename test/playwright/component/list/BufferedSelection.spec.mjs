import {test, expect} from '../../fixtures.mjs';

/**
 * @file test/playwright/component/list/BufferedSelection.spec.mjs
 * @summary A buffered list with its default internal ids selects clicked and keyboard-focused records
 * and keeps arrow navigation on the next record, fully in view, across recycled rows.
 *
 * The list uses `useInternalId: true` (the default) and an `Integer` key. Its rows are slot-owned in
 * the DOM while records rebind across recycling, so click and navigation resolve the record through
 * `getItemRecordId()`. Canonicalizing the internal id (`neo-record-N`) as an Integer key collapses
 * every lookup to null: clicks and Enter select nothing and focus skips records after recycling.
 */

const
    FIXTURE = 'test/playwright/component/apps/buffered-list/index.html',
    LIST_ID = 'buffered-list-under-test';

const rows = page => page.locator(`#${LIST_ID} > li.neo-list-item`);

/**
 * Reads the focused row's record, whether it sits completely inside the list viewport,
 * and the current scroll position.
 * @param {Object} page
 * @returns {Promise<{recordId: String|null, text: String|null, inView: Boolean, scrollTop: Number}>}
 */
const focusedRow = page => page.evaluate(listId => {
    const list       = document.getElementById(listId),
          active     = document.activeElement,
          row        = active?.closest?.(`#${listId} > li.neo-list-item`) || null,
          listRect   = list.getBoundingClientRect(),
          rowRect    = row?.getBoundingClientRect(),
          focusedId  = row?.dataset.recordId ?? null,
          focusedTxt = row?.textContent?.trim() ?? null;

    return {
        recordId : focusedId,
        text     : focusedTxt,
        inView   : Boolean(rowRect && rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1),
        scrollTop: list.scrollTop
    }
}, LIST_ID);

const workerState = page => page.evaluate(
    listId => Neo.worker.App.getConfigs({id: listId, keys: ['focusedRecordId', 'isVdomUpdating', 'needsVdomUpdate']}),
    LIST_ID
);

test.describe('Neo.list.Buffered — selection and arrow navigation with internal ids', () => {
    test.beforeEach(async ({page}) => {
        await page.goto(FIXTURE);
        await expect(rows(page).nth(0)).toContainText('Record 0');
        await page.evaluate(id => Neo.worker.App.setConfigs({id, selectionModel: {}}), LIST_ID)
    });

    test('a click selects its record and Enter selects the focused record', async ({page}) => {
        await expect(rows(page).nth(2)).toContainText('Record 2');

        await rows(page).nth(2).click();

        await expect(rows(page).nth(2)).toHaveClass(/neo-selected/);
        await expect(rows(page).nth(2)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator(`#${LIST_ID} > li.neo-selected`)).toHaveCount(1);

        // ArrowDown moves focus to the next record; Enter on that focused row selects it.
        await page.keyboard.press('ArrowDown');
        await expect.poll(async () => (await focusedRow(page)).text).toBe('Record 3');

        await page.keyboard.press('Enter');

        await expect(rows(page).nth(3)).toHaveClass(/neo-selected/);
        await expect(rows(page).nth(2)).not.toHaveClass(/neo-selected/)
    });

    test('thirty ArrowDown and thirty ArrowUp presses land on the next record, fully in view', async ({page}) => {
        test.setTimeout(180000);

        await rows(page).nth(0).click();
        await expect(rows(page).nth(0)).toHaveClass(/neo-selected/);

        const walk = async (key, range) => {
            for (const index of range) {
                await page.keyboard.press(key);

                let previousScrollTop = null;

                await expect.poll(async () => {
                    const
                        focused                                            = await focusedRow(page),
                        [focusedRecordId, isVdomUpdating, needsVdomUpdate] = await workerState(page),
                        scrollStable                                       = focused.scrollTop === previousScrollTop;

                    previousScrollTop = focused.scrollTop;

                    return {
                        recordId   : focused.recordId,
                        text       : focused.text,
                        inView     : focused.inView,
                        focusedRecordId,
                        isVdomUpdating,
                        needsVdomUpdate,
                        focusSynced: focusedRecordId === focused.recordId,
                        scrollStable
                    }
                }, {message: `${key} -> Record ${index} focused, fully in view, focus synced and scroll settled`}).toMatchObject({
                    text           : `Record ${index}`,
                    inView         : true,
                    isVdomUpdating : false,
                    needsVdomUpdate: false,
                    focusSynced    : true,
                    scrollStable   : true
                })
            }
        };

        await walk('ArrowDown', Array.from({length: 30}, (_, i) => i + 1));
        await walk('ArrowUp', Array.from({length: 30}, (_, i) => 29 - i))
    })
});
