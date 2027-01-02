import {test, expect} from '../../fixtures.mjs';

const PAGE = '/examples/worker/dependencyGalaxy/index.html';

test.describe('Dependency Galaxy', () => {
    test.use({viewport: {width: 1440, height: 900}});

    test('loads a local lockfile without network requests', async ({page}) => {
        await page.goto(PAGE);

        await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

        // wall-clock-under-test: Allow initial background requests to settle before recording.
        await page.waitForTimeout(1000);

        const requests = [];

        page.context().on('request', request => requests.push(request.url()));

        await page.locator('input[type=file]').setInputFiles(
            'test/playwright/unit/examples/dependencyGalaxy/fixtures/duplicates-v3.json'
        );

        await expect(page.getByText('4 packages · 6 dependencies')).toBeVisible();

        // wall-clock-under-test: Observe whether local lockfile processing triggers delayed requests.
        await page.waitForTimeout(1000);

        expect(requests).toEqual([])
    });

    test('moves the galaxy into a second window and back', async ({page, context}) => {
        await page.goto(PAGE);

        await expect(page.getByText('235 packages · 415 dependencies')).toBeVisible();

        const tab = page.locator('.neo-tab-header-button', {hasText: 'Galaxy'});

        await tab.click();

        const popOut = page.locator(
            '.neo-toolbar-action:has(.fa-window-restore)'
        ).filter({visible: true});

        await expect(popOut).toHaveCount(1);

        const [vessel] = await Promise.all([
            context.waitForEvent('page'),
            popOut.click()
        ]);

        await vessel.waitForURL(/[?&]tearout=galaxy\b/);

        await expect(vessel.locator('.tear-out-target')).toHaveCount(1);
        await expect(vessel.locator('canvas').first()).toBeVisible();
        await expect(tab).toHaveCount(0);

        await page.getByRole('gridcell', {
            name : '@colordx/core',
            exact: true
        }).first().click();

        await page.getByRole('tab', {
            name: 'Dependency paths'
        }).click();

        await expect(page.getByText(/→.*@colordx\/core/)).toBeVisible();

        await vessel.close({runBeforeUnload: true});

        await expect(tab).toBeVisible()
    })
});
