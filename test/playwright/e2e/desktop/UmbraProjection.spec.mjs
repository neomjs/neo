/* global umbraInstrument */
import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

test.use({viewport: {width: 1280, height: 840}});

test('a shadow instrument tears out by title, controls its own desk and returns with identity intact', async ({
    browser,
    page,
    context
}) => {
    const url      = '/apps/umbra/index.html',
        instrument = page.locator('.umbra-projection');
    await page.goto(url + '#/studio/cats-ear');
    await page.getByRole('button', {name: 'Open projection'}).click();
    await expect(instrument).toBeVisible();
    const id   = await instrument.getAttribute('id'),
        worker = await attachPageSharedAppWorker({browser, page});
    try {
        await worker.evaluate((id) => {
            const widget = Neo.getComponent(id);
            globalThis.umbraInstrument = {widget, desk: widget.getStateProvider().parent, dialog: widget.up('dialog')};
        }, id);
        const title = page.locator('.neo-desktop-app-window .neo-header-toolbar.neo-draggable'),
            rect    = await title.boundingBox(),
            x       = rect.x + Math.min(100, rect.width / 3),
            y       = rect.y + rect.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 18, y, {steps: 5});
        await expect(page.locator('.neo-dragproxy')).toBeVisible();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.mouse.move(1580, y + 22, {steps: 40})]);
        const hosted  = popup.locator('.umbra-projection');
        await expect(hosted).toHaveAttribute('id', id);
        await page.mouse.up();
        await expect.poll(() => worker.evaluate(() => umbraInstrument.dialog.tearOut.committed)).toBe(true);
        await expect(instrument).toHaveCount(0);
        await popup.getByRole('button', {name: 'Follow turntable'}).click();
        const knob = popup.getByRole('slider', {name: /Projection angle/});
        await knob.focus();
        await popup.keyboard.press('End');
        await expect(page.getByRole('slider', {name: /Turntable/})).toHaveAttribute('aria-valuenow', '90');
        await page.getByRole('button', {name: 'Cat', exact: true}).click();
        await expect(knob).toHaveAttribute('aria-valuenow', '0');
        await popup.getByRole('button', {name: 'Pinned plate'}).click();
        await page.getByRole('slider', {name: /Blade tip/}).focus();
        await page.keyboard.press('End');
        await page.getByRole('slider', {name: /Cut depth/}).focus();
        await page.keyboard.press('End');
        await expect(hosted.getByRole('status')).not.toContainText('· 0 changed cells');
        await expect(page.getByRole('button', {name: 'Apply cut'})).toBeDisabled();
        await page.getByRole('button', {name: 'Align blade to brief'}).click();
        await expect(hosted.getByRole('status')).toContainText('· 0 changed cells');
        const other = await context.newPage();
        await other.goto(url + '#/studio/short-spout');
        await expect(other.locator('.umbra-studio h2')).toHaveText('The shorter spout');
        await expect(hosted.locator('.umbra-register')).toContainText('The clipped ear');
        await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', {name: 'Back to desktop'}).click()]);
        await expect(instrument).toHaveAttribute('id', id);
        await expect(instrument.getByRole('button', {name: 'Pinned plate'})).toHaveAttribute('aria-pressed', 'true');
        expect(
            await worker.evaluate((id) => {
                const widget = Neo.getComponent(id);
                return widget === umbraInstrument.widget && widget.getStateProvider().parent === umbraInstrument.desk;
            }, id)
        ).toBe(true);
    } finally {
        await worker.close();
    }
});
