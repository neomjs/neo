import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Verifies that unmounting a calendar view cancels a pending edit-event form mount.
 *
 * Opening the editor calls `initVnode(true)` on the shared EditEventContainer. When the active
 * view unmounts before that mount completes, the pending mount must be cancelled or it can draw
 * into a view that is already gone.
 */
test.describe('Neo.calendar edit form mount cancellation on view switch (#24806)', () => {
    test('week view cancels a pending edit-form mount and can open the editor again', async ({page, workerErrors}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/test/playwright/component/apps/calendar-basic/index.html');

        const weekView   = page.locator('.neo-calendar-weekcomponent:not(.neo-calendar-daycomponent)');
        const firstEvent = weekView.locator('.neo-event').first();
        const form       = page.locator('.neo-calendar-edit-event-container');

        await expect(firstEvent).toBeVisible();

        let releaseCss;
        const cssHeld        = new Promise(resolve => { releaseCss = resolve; });
        let   cssRequestSeen = false;

        await page.route('**/calendar/view/EditEventContainer.css*', async route => {
            if (cssRequestSeen) {
                await route.continue();
                return
            }

            cssRequestSeen = true;
            await cssHeld;
            await route.continue()
        });

        // AC-1: hold the edit-form stylesheet, then leave Week while the mount is pending.
        await firstEvent.dblclick();
        await expect.poll(() => cssRequestSeen, {message: 'edit-form stylesheet request was intercepted'}).toBe(true);

        await page.getByRole('button', {name: 'Year', exact: true}).click();
        await expect(weekView.first()).toBeHidden();

        const arrived = page.waitForResponse('**/calendar/view/EditEventContainer.css*');
        releaseCss();
        await arrived;

        await expect(form).toBeHidden();

        // AC-3: return to Week and confirm the editor can still open.
        await page.getByRole('button', {name: 'Week', exact: true}).click();
        await expect(weekView.first()).toBeVisible();

        const eventAfterReturn = weekView.locator('.neo-event').first();
        await expect(eventAfterReturn).toBeVisible();
        await eventAfterReturn.dblclick();

        await expect(form).toBeVisible();
        await expect(form.locator('input[name="title"]')).toBeVisible()
    });

    test('month view cancels a pending edit-form mount and can open the editor again', async ({page, workerErrors}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/test/playwright/component/apps/calendar-basic/index.html');

        const monthView = page.locator('.neo-calendar-monthcomponent');

        await page.getByRole('button', {name: 'Month', exact: true}).click();
        await expect(monthView).toBeVisible();

        const firstEvent = monthView.locator('.neo-event').first();
        const form       = page.locator('.neo-calendar-edit-event-container');

        await expect(firstEvent).toBeVisible();

        let releaseCss;
        const cssHeld        = new Promise(resolve => { releaseCss = resolve; });
        let   cssRequestSeen = false;

        await page.route('**/calendar/view/EditEventContainer.css*', async route => {
            if (cssRequestSeen) {
                await route.continue();
                return
            }

            cssRequestSeen = true;
            await cssHeld;
            await route.continue()
        });

        // AC-2: hold the edit-form stylesheet, then leave Month while the mount is pending.
        await firstEvent.dblclick();
        await expect.poll(() => cssRequestSeen, {message: 'edit-form stylesheet request was intercepted'}).toBe(true);

        await page.getByRole('button', {name: 'Year', exact: true}).click();
        await expect(monthView).toBeHidden();

        const arrived = page.waitForResponse('**/calendar/view/EditEventContainer.css*');
        releaseCss();
        await arrived;

        await expect(form).toBeHidden();

        // AC-3: return to Month and confirm the editor can still open.
        await page.getByRole('button', {name: 'Month', exact: true}).click();
        await expect(monthView).toBeVisible();

        const eventAfterReturn = monthView.locator('.neo-event').first();
        await expect(eventAfterReturn).toBeVisible();
        await eventAfterReturn.dblclick();

        await expect(form).toBeVisible();
        await expect(form.locator('input[name="title"]')).toBeVisible()
    })
});