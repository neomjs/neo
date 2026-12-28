import {test, expect} from '@playwright/test';

/**
 * @summary The combo boxes of the toast example get a plain list, and submit the text they display.
 *
 * Run: npm run test-components -- form/field/ComboBoxPlainStore
 */
test('a combo box with a plain list shows the value which code sets', async ({page}) => {
    await page.goto('/examples/component/toast/index.html');

    const input = page.locator('#neo-combobox-1 input.neo-textfield-input:not(.neo-typeahead-input)');

    // The first load of the example can be slow on a busy machine
    await expect(input).toBeVisible({timeout: 15000});

    for (const value of ['top-start', 'bottom-start', 'top-end']) {
        await page.evaluate(value => Neo.worker.App.setConfigs({id: 'neo-combobox-1', value}), value);
        await expect(input).toHaveValue(value)
    }
});
