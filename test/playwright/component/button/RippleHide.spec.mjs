import {test, expect} from '@playwright/test';

/**
 * @summary A click whose handler hides the parent toolbar logs no missing parent error.
 *
 * The button lives in a toolbar with hideMode removeDom and its handler hides that toolbar.
 * The ripple of the same click must then stay out of the DOM. Before the guard in
 * Neo.button.Base the ripple insert reached the Main thread after its parent node was gone
 * and logged insertNode: Parent not found there. The fixture app is
 * apps/button-ripple-hide/app.mjs.
 */
test.describe('Neo.button.Base ripple beside a hiding parent', () => {
    test('clicking a button whose handler hides its toolbar logs no missing parent error', async ({page}) => {
        const missingParentErrors = [];

        page.on('console', message => {
            if (message.text().includes('insertNode: Parent not found')) {
                missingParentErrors.push(message.text())
            }
        });

        await page.goto('test/playwright/component/apps/button-ripple-hide/index.html');

        const button = page.locator('#button-ripple-hide-button');

        await expect(button).toBeVisible();
        await button.click();

        await expect(page.locator('#button-ripple-hide-toolbar')).toHaveCount(0);

        // Past the full ripple duration so a late ripple insert would have logged by now
        await page.waitForTimeout(600);

        expect(missingParentErrors).toEqual([])
    })
});
