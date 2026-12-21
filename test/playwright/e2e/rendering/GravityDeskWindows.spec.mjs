import {expect, test} from '../../fixtures.mjs';

const url = '/examples/worker/gravityDesk/index.html?theme=neo-theme-neo-dark';

/** @summary Open a desk in this browser context, sharing its App Worker with other desks. */
async function enter(page) {
    await page.setViewportSize({width: 1280, height: 840});
    await page.goto(url);
    await page.locator('.gravity-desk-launch').click();
    await expect(page.locator('.gravity-popups')).toBeVisible()
}

/** @summary Wait for this opener's connected child, rather than the next page in the context. */
async function openRole(page, name) {
    const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('.gravity-popups').getByText(name, {exact: true}).click()
    ]);

    await expect(popup.locator('.gravity-role')).toHaveText(name);
    return popup
}

test('Gravity Desk closes only its companions and the other desk keeps ticking', async ({context, page, neuralLink}) => {
    const other = await context.newPage();

    await enter(page);
    const app  = await neuralLink.connectToApp('Neo.examples.worker.gravityDesk'),
          id   = await page.locator('.gravity-desk-window').getAttribute('id'),
          tick = async () => (await app.getComponent(id, ['status'])).status?.ticks ?? 0;

    const hole = await openRole(page, 'Black Hole');

    await expect.poll(tick).toBeGreaterThan(0);
    await enter(other);
    const star = await openRole(other, 'Star'),
          grid = await openRole(other, 'Ephemeris');

    await expect(grid.locator('body')).toContainText('Star');
    await star.reload();
    await expect(star.locator('.gravity-role')).toHaveText('Star');
    await other.reload();
    await expect.poll(() => star.isClosed() && grid.isClosed()).toBe(true);

    await page.bringToFront();
    const before = await tick();

    await expect.poll(tick).toBeGreaterThan(before);
    await expect(hole.locator('.gravity-desk-status')).toContainText('tracers');
    await page.getByText('Back to simulator', {exact: true}).click();
    await expect.poll(() => hole.isClosed()).toBe(true);
    await expect(page.locator('.gravity-desk-launch')).toBeVisible()
});
