import {test, expect} from '@playwright/test';

/**
 * @summary `Neo.form.field.Time` in a real browser: its key map replaces the picker field's, so the picker key has to
 * be in it too.
 *
 * Harness: `apps/empty-viewport`, one field created through `Neo.worker.App.createNeoInstance`.
 */
const PICKER = '.neo-picker-container';

let componentId;

test.describe('Neo.form.field.Time', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const result = await page.evaluate(() => Neo.worker.App.createNeoInstance({
            importPath: '../form/field/Time.mjs',
            ntype     : 'timefield',
            parentId  : 'component-test-viewport',
            labelText : 'Time',
            value     : '10:00',
            width     : 300
        }));

        expect(result.success, 'the field was created').toBe(true);
        componentId = result.id
    });

    test.afterEach(async ({page}) => {
        componentId && await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        componentId = null
    });

    test('Alt+ArrowDown opens the picker, and Escape closes it again', async ({page}) => {
        await page.locator(`#${componentId} input`).click();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(page.locator(PICKER)).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(page.locator(PICKER)).toHaveCount(0)
    });

    test('pointer selection with hidePickerOnSelect closes the list, returns focus to the input, and uncovers a field below', async ({page}) => {
        const belowId = await page.evaluate(async () => {
            const res = await Neo.worker.App.createNeoInstance({
                importPath: '../form/field/Text.mjs',
                ntype     : 'textfield',
                parentId  : 'component-test-viewport',
                labelText : 'Services',
                width     : 300
            });
            return res.id
        });

        try {
            const input      = page.locator(`#${componentId} input`),
                  belowInput = page.locator(`#${belowId} input`),
                  trigger    = page.locator(`#${componentId} .neo-timefield-trigger`);

            expect(await page.evaluate(id => Neo.worker.App.getConfigs({id, keys: ['hidePickerOnSelect']}), componentId))
                .toEqual([true]);

            await trigger.click();
            await expect(page.locator(PICKER)).toBeVisible();

            await page.locator(`${PICKER} .neo-list-item`, {hasText: '10:30'}).click();

            await expect(input).toHaveValue('10:30');
            await expect(page.locator(PICKER)).toHaveCount(0);
            await expect(input).toBeFocused();

            await belowInput.click();
            await expect(belowInput).toBeFocused();
            await expect(input).toHaveValue('10:30')
        } finally {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), belowId)
        }
    });

    test('Enter in the open Time list commits the active item, closes the picker without reopening, and keeps focus on the input', async ({page}) => {
        const input = page.locator(`#${componentId} input`);

        await input.click();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(page.locator(PICKER)).toBeVisible();
        await expect(page.locator(`${PICKER} .neo-list-item.neo-navigator-active-item`, {hasText: '10:00'})).toBeVisible();

        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(page.locator(`${PICKER} .neo-list-item.neo-navigator-active-item`, {hasText: '10:10'})).toBeVisible();

        await page.keyboard.press('Enter');

        await expect(input).toHaveValue('10:10');
        await expect(page.locator(PICKER)).toHaveCount(0);
        await expect(input).toBeFocused();

        // Empty Time field: Alt+ArrowDown -> ArrowDown -> Enter commits first slot and closes
        await page.evaluate(id => Neo.worker.App.setConfigs({id, value: null}), componentId);
        await expect(input).toHaveValue('');

        await page.keyboard.press('Alt+ArrowDown');
        await expect(page.locator(PICKER)).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');

        await expect(input).toHaveValue('08:00');
        await expect(page.locator(PICKER)).toHaveCount(0);
        await expect(input).toBeFocused()
    });

    test('hidePickerOnSelect: false keeps the Time list open after selection, and Date preserves false by default', async ({page}) => {
        await page.evaluate(id => Neo.worker.App.setConfigs({id, hidePickerOnSelect: false}), componentId);

        const input  = page.locator(`#${componentId} input`),
              dateId = await page.evaluate(async () => {
                  const res = await Neo.worker.App.createNeoInstance({
                      importPath: '../form/field/Date.mjs',
                      ntype     : 'datefield',
                      parentId  : 'component-test-viewport',
                      width     : 300
                  });
                  return res.id
              });

        try {
            expect(await page.evaluate(id => Neo.worker.App.getConfigs({id, keys: ['hidePickerOnSelect']}), dateId))
                .toEqual([false]);

            await page.locator(`#${componentId} .neo-timefield-trigger`).click();
            await expect(page.locator(PICKER)).toBeVisible();

            await page.locator(`${PICKER} .neo-list-item`, {hasText: '10:15'}).click();
            await expect(input).toHaveValue('10:15');
            await expect(page.locator(PICKER)).toBeVisible();

            await page.locator(`#${componentId} input`).focus();
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Enter');
            await expect(input).toHaveValue('10:20');
            await expect(page.locator(PICKER)).toBeVisible()
        } finally {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), dateId)
        }
    })
});
