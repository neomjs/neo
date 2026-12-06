import {expect, test} from '../../fixtures.mjs';

/**
 * The Themes on Demand guide's live preview runs against the shipped theme contract in the Portal's own window. Moth
 * Light is not part of the Portal's boot, so the first click loads its sheets and commits the theme once they are in.
 * Switching back and forth afterwards fetches nothing.
 */
test('the Themes on Demand live preview loads a theme once and commits it after its sheets', async ({page}) => {
    const sheets = [];

    page.on('request', request => {
        request.url().includes('/css/theme-grace/') && sheets.push(request.url())
    });

    await page.goto('/apps/portal/index.html#/learn/guides/uibuildingblocks/ThemesOnDemand');
    await expect(page.locator('.neo-app-content-component').locator('h1')).toBeVisible();

    const live = page.locator('.neo-code-live-preview').first();

    await expect(live).toBeVisible();
    await live.getByText('Preview', {exact: true}).click();

    const button = live.getByRole('button', {name: 'Switch theme'}),
          status = live.getByText(/^Painted: /);

    await expect(status).toHaveText('Painted: neo-theme-neo-light');

    const before = sheets.length;

    await button.click();
    await expect(status).toHaveText('Painted: neo-theme-grace-light');
    await expect(live.locator('.neo-theme-grace-light').first()).toBeVisible();

    const loaded = sheets.length;

    expect(loaded, 'the first switch fetches Moth Light').toBeGreaterThan(before);

    await button.click();
    await expect(status).toHaveText('Painted: neo-theme-neo-light');
    await button.click();
    await expect(status).toHaveText('Painted: neo-theme-grace-light');
    expect(sheets.length, 'switching to a loaded theme fetches nothing').toBe(loaded)
});
