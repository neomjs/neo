import {expect, test} from '../../fixtures.mjs';

const route = '/examples/dialog/changeReview/index.html';

/**
 * @summary Navigates to the ChangeReview fixture and waits until the Neo AppWorker has mounted the host and theme.
 * @param {import('@playwright/test').Page} page
 * @param {String} [url=route]
 */
async function gotoFixture(page, url = route) {
    await page.goto(url);
    await expect(page.locator('pre').nth(1)).toContainText('"deal-1"', {timeout: 30000});
    await expect(page.locator('body')).toHaveClass(/neo-theme-/, {timeout: 30000})
}

/**
 * @summary Reads the recorded decision event log from the standalone fixture host.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object[]>}
 */
async function readDecisionLog(page) {
    const raw = await page.locator('pre[role="status"]').textContent();

    return raw && raw.startsWith('[') ? JSON.parse(raw) : []
}

test.describe('Neo.dialog.ChangeReview standalone fixture', () => {
    test('renders conflict and non-conflict deal fixtures, keeps live host editable, and preserves domain Store', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 900});
        await gotoFixture(page);

        const initialStore = await page.locator('pre').nth(1).textContent();

        await page.getByRole('button', {name: 'Open Deal Review (9000 → 7000 Conflict)'}).click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({timeout: 15000});
        await expect(dialog).toContainText('Northwind Renewal');
        await expect(dialog).toContainText('Avery');
        await expect(dialog).toContainText('Morgan');
        await expect(dialog).toContainText('Contoso Expansion');
        await expect(dialog).toContainText('Blake');
        await expect(dialog).toContainText('Amount: 9000 → 7000');
        await expect(dialog).toContainText('Amount fell from 9000 to 7000 below the qualifying threshold for Morgan.');

        // Conflict status disables Accept.
        await expect(dialog.getByRole('button', {name: 'Accept'})).toBeDisabled();

        // Non-modal: live host note input remains editable while dialog is open.
        const hostNote = page.getByRole('textbox', {name: 'Live host note'});
        await hostNote.focus();
        await expect(hostNote).toBeFocused();
        await hostNote.fill('Host updated while dialog open');
        await expect(hostNote).toHaveValue('Host updated while dialog open');

        // Keep-current targets exact entry key and carries reviewId.
        await dialog.getByRole('button', {name: 'Keep current for Contoso Expansion (Owner)'}).click();
        await dialog.getByRole('button', {name: 'Revise for Northwind Renewal (Owner)'}).click();

        await expect.poll(async () => readDecisionLog(page)).toEqual([
            expect.objectContaining({
                comparisonKey: 'string-deal-conflict-1__string-deal-2__string-owner',
                decision     : 'keepCurrent',
                field        : 'owner',
                key          : 'deal-2',
                reviewId     : 'deal-conflict-1'
            }),
            expect.objectContaining({
                comparisonKey: 'string-deal-conflict-1__string-deal-1__string-owner',
                decision     : 'revise',
                field        : 'owner',
                key          : 'deal-1',
                reviewId     : 'deal-conflict-1'
            })
        ]);

        // Domain Store remains untouched.
        expect(await page.locator('pre').nth(1).textContent()).toBe(initialStore)
    });

    test('renders Order Review Desk quantity and reduced limit using the same component', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Order Quantity Review (Reduced Limit)'}).click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({timeout: 15000});
        await expect(dialog).toContainText('Order #408');
        await expect(dialog).toContainText('20');
        await expect(dialog).toContainText('25');
        await expect(dialog).toContainText('Limit: 30 → 18');
        await expect(dialog).toContainText('Order limit was reduced from 30 to 18; proposed quantity 25 exceeds the new limit.');
        await expect(dialog.getByRole('button', {name: 'Accept'})).toBeDisabled()
    });

    test('distinguishes zero, boolean false, and absent values and renders record strings as plain text', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Edge Values & Multi-Field Review'}).click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({timeout: 15000});

        // Two fields on the same key ('item-1') render as two distinct entries.
        await expect(dialog.locator('.neo-change-review-entries .neo-list-item')).toHaveCount(2);

        const firstRow = dialog.locator('.neo-change-review-entries .neo-list-item').nth(0);
        await expect(firstRow.locator('.neo-change-review-value-base')).toHaveText('0');
        await expect(firstRow.locator('.neo-change-review-value-current')).toHaveText('false');
        await expect(firstRow.locator('.neo-change-review-value-proposed')).toHaveText('Not set');

        // HTML-like strings never inject executable/markup HTML elements into the DOM.
        const secondRow = dialog.locator('.neo-change-review-entries .neo-list-item').nth(1);
        await expect(secondRow.locator('.neo-change-review-value-base')).toContainText('alert(1)');
        await expect(secondRow.locator('.neo-change-review-value-current')).toContainText('plain');
        await expect(secondRow.locator('.neo-change-review-reason-text')).toContainText('literal reason');
        await expect(secondRow.locator('script, img, b')).toHaveCount(0);

        // Two fields on same key emit distinct field/comparisonKey identities.
        await dialog.getByRole('button', {name: 'Keep current for Edge Case Item (Quantity)'}).click();
        await dialog.getByRole('button', {name: 'Keep current for Edge Case Item (Note)'}).click();

        await expect.poll(async () => {
            const log = await readDecisionLog(page);
            return log.map(e => ({field: e.field, key: e.key}));
        }).toEqual([
            {field: 'quantity', key: 'item-1'},
            {field: 'note',     key: 'item-1'}
        ])
    });

    test('preserves typed keys, arbitrary field delimiters, and rejects uncorrelated responses', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Identity Collision Review'}).click();

        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.neo-list-item')).toHaveCount(4);

        await dialog.getByRole('button', {name: 'Keep current for 1 (Owner)'}).nth(0).click();
        await dialog.getByRole('button', {name: 'Keep current for 1 (Owner)'}).nth(1).click();
        await dialog.getByRole('button', {name: 'Keep current for Row A::B (Field C)'}).click();
        await dialog.getByRole('button', {name: 'Keep current for Row A (Field B::C)'}).click();

        await expect.poll(async () => {
            const log = await readDecisionLog(page);
            return log.map(e => ({
                field: e.field,
                isNum: typeof e.key === 'number',
                key  : e.key
            }));
        }).toEqual([
            {field: 'owner', isNum: true,  key: 1},
            {field: 'owner', isNum: false, key: '1'},
            {field: 'c',     isNum: false, key: 'a::b'},
            {field: 'b::c',  isNum: false, key: 'a'}
        ]);

        // Uncorrelated response and confirmation without reviewId must be rejected and leave dialog open.
        await page.getByRole('button', {name: 'Test Uncorrelated Responses'}).click();
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('[role="alert"]')).toHaveCount(0);
        await expect.poll(async () => (await readDecisionLog(page)).at(-1)).toMatchObject({
            applied  : false,
            confirmed: false,
            decision : 'uncorrelatedResponse'
        })
    });

    test('guards duplicate Accept, keeps stale refusal visible without color reliance, and closes cleanly on confirmed success', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Deal Review (No Conflict)'}).click();

        const dialog = page.getByRole('dialog'),
              accept = dialog.getByRole('button', {name: 'Accept'});

        await expect(accept).toBeEnabled();
        await accept.click();
        await expect(accept).toBeDisabled();

        // Repeated click while submitting is ignored; dialog stays open until host confirms.
        await expect(dialog).toBeVisible();
        expect(await readDecisionLog(page)).toHaveLength(1);

        // Intervening ordinary review refresh (status: 'ready') must NOT clear #submitting or allow duplicate Accept.
        await page.getByRole('button', {name: 'Refresh Active Review While Pending'}).click();
        await expect(dialog).toContainText('Jordan');
        await expect(accept).toBeDisabled();
        expect(await readDecisionLog(page)).toHaveLength(1);

        // Stale refusal arrives after Accept -> remains visible with non-color alert text.
        await page.getByRole('button', {name: 'Deliver Stale Refusal'}).click();
        const refusal = dialog.locator('[role="alert"]');
        await expect(refusal).toBeVisible();
        await expect(refusal).toContainText('Action refused:');
        await expect(refusal).toContainText('Deal amount changed before acceptance landed.');
        await expect(dialog).toBeVisible();

        // Confirmed success closes dialog without emitting discard.
        await page.getByRole('button', {name: 'Confirm Accepted'}).click();
        await expect(dialog).toHaveCount(0);
        const log = await readDecisionLog(page);
        expect(log.filter(e => e.decision === 'discard')).toHaveLength(0)
    });

    test('preserves pending submission state across hide and show for the same reviewId', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Deal Review (No Conflict)'}).click();

        const dialog = page.getByRole('dialog'),
              accept = dialog.getByRole('button', {name: 'Accept'});

        await expect(accept).toBeEnabled();
        await accept.click();
        await expect(accept).toBeDisabled();

        // Hiding and reopening the same pending reviewId must keep Accept disabled and prevent duplicate Accept.
        await page.getByRole('button', {name: 'Hide & Reopen Active Review'}).click();
        await expect(dialog).toBeVisible();
        await expect(accept).toBeDisabled();
        await expect.poll(async () => (await readDecisionLog(page)).filter(e => e.decision === 'accept')).toHaveLength(1);

        // Correlated completion still closes the reopened review cleanly.
        await page.getByRole('button', {name: 'Confirm Accepted'}).click();
        await expect(dialog).toHaveCount(0)
    });

    test('emits discard exactly once on Escape, close button, and Cancel, and restores focus to opener', async ({page}) => {
        await gotoFixture(page);

        // 1. Escape dismissal + focus restoration
        const opener = page.getByRole('button', {name: 'Open Deal Review (No Conflict)'});
        await opener.focus();
        await expect(opener).toBeFocused();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({timeout: 15000});
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();

        // 2. Header close button (X)
        await opener.click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', {name: 'close'}).click();
        await expect(dialog).toHaveCount(0);

        // 3. Cancel button
        await opener.click();
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', {name: 'Cancel'}).click();
        await expect(dialog).toHaveCount(0);

        const discards = (await readDecisionLog(page)).filter(e => e.decision === 'discard');
        expect(discards).toHaveLength(3);
        expect(discards.every(e => e.reviewId === 'deal-ready-1')).toBe(true);

        // 4. Stale reply after dismissal is rejected (applied === false) and dialog stays closed.
        await page.getByRole('button', {name: 'Test Stale Reply After Dismissal'}).click();
        await expect(dialog).toHaveCount(0);
        await expect.poll(async () => (await readDecisionLog(page)).at(-1)).toMatchObject({
            applied : false,
            decision: 'staleReplyAfterDismissal',
            reviewId: 'deal-ready-1'
        })
    });

    test('preserves focus across row reorder/refresh, announces updates, and rejects stale replacement replies', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Deal Review (9000 → 7000 Conflict)'}).click();

        const dialog    = page.getByRole('dialog'),
              keepDeal2 = dialog.getByRole('button', {name: 'Keep current for Contoso Expansion (Owner)'});

        await keepDeal2.focus();
        await expect(keepDeal2).toBeFocused();

        // Reorder rows (deal-2 moves from index 1 to index 0) and replace reviewId while focus stays in dialog.
        await page.getByRole('button', {name: 'Refresh & Reorder Open Review'}).dispatchEvent('click');

        await expect(dialog.locator('.neo-change-review-announcement')).toHaveText('Review updated.');
        await expect(dialog).toContainText('Amount dropped further to 6500.');

        // Focus remains on Contoso Expansion's Keep current button despite reorder!
        await expect(keepDeal2).toBeFocused();
        await page.keyboard.press('Enter');

        await expect.poll(async () => (await readDecisionLog(page)).at(-1)).toMatchObject({
            comparisonKey: 'string-deal-conflict-2__string-deal-2__string-owner',
            decision     : 'keepCurrent',
            key          : 'deal-2',
            reviewId     : 'deal-conflict-2'
        });

        // Replace review and send late stale reply for previous reviewId -> ignored.
        await page.getByRole('button', {name: 'Replace Review & Send Stale Reply'}).dispatchEvent('click');
        await expect(dialog).toContainText('Fabrikam Expansion');
        await expect(dialog.locator('[role="alert"]')).toHaveCount(0)
    });

    test('supports live locale switch while open and isolates two independent host instances with overrides', async ({page}) => {
        await gotoFixture(page);
        await page.getByRole('button', {name: 'Open Deal Review (No Conflict)'}).click();
        await page.getByRole('button', {name: 'Open Custom Summary Host'}).click();

        const dialogs = page.getByRole('dialog');
        await expect(dialogs).toHaveCount(2);
        await expect(dialogs.nth(1)).toContainText('Custom host summary override');
        await expect(dialogs.nth(1).locator('.neo-change-review-summary.custom-summary-override')).toBeVisible();
        await expect(dialogs.nth(1).locator('.neo-change-review-entries.custom-entries-override')).toBeVisible();
        await expect(dialogs.nth(1).locator('.neo-change-review-actions.custom-actions-override')).toBeVisible();

        // Live locale switch updates mounted dialog labels.
        await page.getByRole('button', {name: 'Switch Locale (de-DE)'}).click();
        await expect(dialogs.nth(0).getByRole('button', {name: 'Übernehmen'})).toBeVisible();
        await expect(dialogs.nth(0).getByRole('button', {name: 'Abbrechen'})).toBeVisible();

        // Switch back to en-US.
        await page.getByRole('button', {name: 'Switch Locale (de-DE)'}).click();
        await expect(dialogs.nth(0).getByRole('button', {name: 'Accept'})).toBeVisible();

        // Decisions on second dialog emit its own reviewId without affecting primary dialog.
        await dialogs.nth(1).getByRole('button', {name: 'Accept'}).click();
        await expect.poll(async () => {
            const log = await readDecisionLog(page);
            return log.at(-1);
        }).toMatchObject({decision: 'accept', reviewId: 'second-host-1'})
    });

    for (const [width, height] of [[1440, 900], [390, 844]]) {
        test(`responsive layout without clipping or page overflow at ${width}x${height} in light and dark themes`, async ({page}, testInfo) => {
            for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
                await page.setViewportSize({width, height});
                await gotoFixture(page, `${route}?theme=${theme}`);
                await page.getByRole('button', {name: 'Open Deal Review (9000 → 7000 Conflict)'}).click();

                const dialog = page.getByRole('dialog');
                await expect(dialog).toBeVisible();
                await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${theme}\\b`));

                let lastBox = null;

                await expect.poll(async () => {
                    const box  = await dialog.boundingBox(),
                          key  = box && `${box.x},${box.y},${box.width},${box.height}`,
                          done = Boolean(box && box.height > 200 && key === lastBox);

                    lastBox = key;
                    return done
                }, {intervals: [100]}).toBe(true);

                const overflow = await page.evaluate(() => ({
                    clientWidth: document.documentElement.clientWidth,
                    scrollWidth: document.documentElement.scrollWidth
                }));
                expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

                const dialogBox = await dialog.boundingBox();
                expect(dialogBox.x).toBeGreaterThanOrEqual(0);
                expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(width);

                for (const label of ['Cancel', 'Accept']) {
                    const btn = dialog.getByRole('button', {name: label});
                    await expect(btn).toBeVisible();
                    const box = await btn.boundingBox();
                    expect(box.x).toBeGreaterThanOrEqual(0);
                    expect(box.x + box.width).toBeLessThanOrEqual(width)
                }

                for (const rowBtn of await dialog.locator('.neo-change-review-row-action').all()) {
                    const box = await rowBtn.boundingBox();
                    expect(box.x).toBeGreaterThanOrEqual(dialogBox.x);
                    expect(box.x + box.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width)
                }

                const shotName = `${width === 1440 ? 'desktop' : 'mobile'}-${theme === 'neo-theme-neo-light' ? 'light' : 'dark'}.png`;
                await testInfo.attach(shotName, {body: await page.screenshot(), contentType: 'image/png'})
            }
        })
    }

    test('supports keyboard-only navigation across list items, row buttons, and footer controls', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 900});
        await gotoFixture(page);

        const opener = page.getByRole('button', {name: 'Open Deal Review (9000 → 7000 Conflict)'});
        await opener.focus();
        await expect(opener).toBeFocused();
        await page.keyboard.press('Enter');

        const dialog    = page.getByRole('dialog'),
              list      = dialog.locator('.neo-change-review-entries'),
              firstRow  = list.locator('.neo-list-item').nth(0),
              secondRow = list.locator('.neo-list-item').nth(1);

        await expect(dialog).toBeVisible();

        // Reach the first comparison entry via sequential Tab navigation (no direct .focus() jump).
        for (let i = 0; i < 10; i++) {
            if (await firstRow.evaluate(el => document.activeElement === el)) {
                break
            }
            await page.keyboard.press('Tab')
        }
        await expect(firstRow).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(secondRow).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(firstRow).toBeFocused();

        // Tab to row decision button and activate via Enter without mouse clicks.
        await page.keyboard.press('Tab');
        const keepFirst = dialog.getByRole('button', {name: 'Keep current for Northwind Renewal (Owner)'});
        await expect(keepFirst).toBeFocused();
        await page.keyboard.press('Enter');

        // Tab through remaining row/footer buttons to Cancel and dismiss via Space.
        const cancelBtn = dialog.getByRole('button', {name: 'Cancel'});
        for (let i = 0; i < 6; i++) {
            if (await cancelBtn.evaluate(el => document.activeElement === el)) {
                break
            }
            await page.keyboard.press('Tab')
        }
        await expect(cancelBtn).toBeFocused();
        await page.keyboard.press('Space');
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();

        const log = await readDecisionLog(page);
        expect(log.map(e => ({decision: e.decision, key: e.key}))).toEqual([
            {decision: 'keepCurrent', key: 'deal-1'},
            {decision: 'discard',     key: undefined}
        ])
    })
});
