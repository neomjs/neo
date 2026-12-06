import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Verifies the visible control resize, result classification, and clean reset path of the Hidden Resize example.
 */
test('visible control resize, result readout, and reset path work cleanly', async ({page}) => {
    await page.setViewportSize({width: 1024, height: 768});
    await page.goto('/examples/worker/hiddenResize/index.html?theme=neo-theme-neo-dark');
    await expect(page.getByRole('heading', {name: 'Resize while a tab is hidden'})).toBeVisible();

    const visibleResize = page.getByRole('button', {name: 'Resize now (visible)'}),
          resetButton   = page.getByRole('button', {name: 'Reset'}),
          observedSize  = page.locator('[data-ref="observed-size"]'),
          summary       = page.locator('[data-ref="delivery-summary"]'),
          status        = page.locator('[data-ref="status"]'),
          historyEmpty  = page.locator('[data-ref="history-empty"]'),
          historyItems  = page.locator('[data-ref="history-list"] li');

    await expect(observedSize).toHaveText('Observed size: 240 × 120 px');
    await expect(historyEmpty).toBeVisible();

    // Visible control run
    await visibleResize.click();
    await expect(observedSize).toHaveText('Observed size: 380 × 180 px');
    await expect(summary).toHaveText('Last delivery: Delivered while visible (380 × 180 px)');
    await expect(historyItems).toHaveCount(1);
    await expect(historyItems.first()).toContainText('#1 · 380 × 180 px · Delivered while visible (visibility at callback: visible)');

    // Reset clears history and restores the target size without polluting the log
    await resetButton.click();
    await expect(status).toHaveText('Ready. Arm a resize and switch tabs, or run a visible resize control.');
    await expect(summary).toHaveText('Last delivery: none yet');
    await expect(observedSize).toHaveText('Observed size: 240 × 120 px');
    await expect(historyItems).toHaveCount(0);
    await expect(historyEmpty).toBeVisible();

    // Repeat after reset starts with a clean history
    await visibleResize.click();
    await expect(observedSize).toHaveText('Observed size: 380 × 180 px');
    await expect(historyItems).toHaveCount(1);
    await expect(historyItems.first()).toContainText('#1 · 380 × 180 px · Delivered while visible')
});
