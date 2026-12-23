import {expect, test} from '../../fixtures.mjs';

const CHILD = '**/childapps/preview/index.html*';

test('the preview of a Learn page keeps its state in its own window, and the button works after an early end', async ({page}) => {
    const editor = page.locator('.neo-code-live-preview').first(),
          button = editor.getByRole('button', {name: 'Open preview in a separate window'}),
          tab    = editor.getByRole('tab', {name: 'Preview'}),
          hold   = () => {};

    await page.goto('/learn/gettingstarted/Events');
    await tab.click();
    await page.context().route(CHILD, hold);

    const [early] = await Promise.all([page.waitForEvent('popup'), button.click()]);

    await early.close();
    await page.context().unroute(CHILD, hold);

    const [popup] = await Promise.all([page.waitForEvent('popup'), button.click()]),
          field   = popup.getByRole('textbox', {name: 'First name'});

    await field.fill('Ada');
    await expect(button).toBeHidden();

    await popup.reload();
    await expect(field).toHaveValue('Ada');

    await popup.close();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(editor.getByRole('textbox', {name: 'First name'})).toHaveValue('Ada');
    await expect(button).toBeEnabled()
});
