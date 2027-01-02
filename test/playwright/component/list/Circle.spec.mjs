import {expect, test} from '../../fixtures.mjs';

/**
 * @summary `Neo.list.Circle` on its example page, as a person meets it on a slow line: the style sheet of the circles
 * comes late, and the list gets sorted before.
 */
test.describe('Neo.list.Circle', () => {
    test('a sort keeps every circle while their style sheet is on its way', async ({page}) => {
        const
            names    = page.locator('.neo-circle-list .neo-circle-front .neo-circle-name'),
            released = Promise.withResolvers(),
            sheet    = /\/css\/.*\/component\/Circle\.css/;

        await page.route(sheet, async route => {
            await released.promise;
            await route.continue()
        });

        await Promise.all([page.waitForRequest(sheet), page.goto('/examples/list/circle/index.html')]);
        await page.getByText('DESC', {exact: true}).click();

        // The example shows the name of the first item here, so the list is sorted, and nothing is drawn yet
        await expect(page.locator('input[name="group1"]')).toHaveValue('Yellow');
        await expect(names).toHaveCount(0);

        released.resolve();
        await expect(names).toHaveText(['Yellow', 'Red', 'Pink', 'Orange', 'Green', 'Blue'])
    })
});
