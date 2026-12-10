import {expect, test} from '../../fixtures.mjs';

test('a theme can opt into compact controls in a dialog and its nested editor', async ({page}) => {
    const theme = 'neo-theme-material-light';

    await page.route('**/examples/dialog/neo-config.json', async route => {
        const response = await route.fetch(),
              config   = await response.json();

        config.themes.push(theme);
        await route.fulfill({response, json: config})
    });
    await page.goto(`/examples/dialog/index.html?theme=${theme}`);

    const dialogs = page.locator('.neo-dialog'),
          first   = dialogs.first(),
          action  = dialog => dialog.getByRole('button', {name: 'maximize'});

    await expect(action(first)).toHaveCSS('height', '40px');

    // A derived theme opts in through its per-widget sheet.
    const override = await page.addStyleTag({content: `.${theme} { --neo-dialog-header-button-height: auto }`});

    await expect(action(first)).toHaveCSS('height', '24px');
    await expect(action(first)).toHaveCSS('min-width', 'auto');
    await expect(action(first)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    await first.getByRole('button', {name: 'Edit another contact'}).click();
    await expect(dialogs).toHaveCount(2);

    const nested = action(dialogs.last());

    await expect(nested).toHaveCSS('height', '24px');
    await nested.hover();
    await expect(nested).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.08)');

    await override.evaluate(node => node.remove());
    await expect(nested).toHaveCSS('height', '40px');
    await expect(action(first)).toHaveCSS('height', '40px')
});
