import {test, expect} from '@playwright/test';

let componentId;

const MIN = 0, MAX = 10

test.beforeEach(async ({page}) => {
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', { state: 'attached' });

    componentId = await page.evaluate(async ({MIN, MAX}) => {
        const result = await Neo.worker.App.createNeoInstance({
            importPath     : '../form/field/Number.mjs',
            ntype          : 'numberfield',
            parentId       : 'component-test-viewport',
            labelText      : 'My Number',
            width          : 300,
            triggerPosition: 'right',
            useSpinButtons : true,
            minValue       : MIN,
            maxValue       : MAX,
            value          : MIN
        });
        if (!result.success) {
            throw new Error(`Component creation failed: ${result.error.message}`);
        }
        return result.id;
    }, {MIN, MAX});
});

test.afterEach(async ({page}) => {
    if (componentId) {
        await page.evaluate((id) => {
            return Neo.worker.App.destroyNeoInstance(id);
        }, componentId);
    }
});


test.describe('Neo.form.field.Number', () => {
    test('should create a number field', async ({page}) => {
        const numberField = page.locator(`#${componentId}`);
        await expect(numberField).toHaveClass(/neo-numberfield/);

        const input = numberField.locator('input');
        await expect(input).toHaveAttribute('type', 'number');
    });

    test('should increment and decrement value with spin buttons', async ({page}) => {
        const numberField = page.locator(`#${componentId}`);
        const input = numberField.locator('input');

        await expect(input).toHaveValue('0');

        const spinUp = numberField.locator('.neo-spin-button.neo-up');
        await spinUp.click({ force: true });
        await expect(input).toHaveValue('1');

        const spinDown = numberField.locator('.neo-spin-button.neo-down');
        await spinDown.click({ force: true });
        await expect(input).toHaveValue('0');
    });


    test('should wrap around when exceeding maxValue', async ({page}) => {
        const numberField = page.locator(`#${componentId}`);
        const input = numberField.locator('input');
        const spinUp = numberField.locator('.neo-spin-button.neo-up');

        const NEW_MIN = 0, NEW_MAX = 1;

        await page.evaluate(({id, maxValue, minValue}) => {
            return Neo.worker.App.setConfigs({id, maxValue, minValue});
        }, {id: componentId, minValue: NEW_MIN, maxValue: NEW_MAX});

        // Click up to reach maxValue
        await spinUp.click({ force: true });
        await expect(input).toHaveValue('1');

        // Click up again to wrap around to minValue (default is 0)
        await spinUp.click({ force: true });
        await expect(input).toHaveValue('0');
    });

    test('should wrap around when falling below minValue', async ({page}) => {
        const numberField = page.locator(`#${componentId}`);
        const input = numberField.locator('input');
        const spinDown = numberField.locator('.neo-spin-button.neo-down');

        const NEW_MIN = 0, NEW_MAX = 1;

        await page.evaluate(({id, maxValue, minValue}) => {
            return Neo.worker.App.setConfigs({id, maxValue, minValue});
        }, {id: componentId, minValue: NEW_MIN, maxValue: NEW_MAX});

        // Click down to reach wrap around to maxValue
        await spinDown.click({ force: true });
        await expect(input).toHaveValue('1');
    });

    test('should stop both spin buttons at their bounds when wrapValue is false', async ({page}) => {
        const numberField = page.locator(`#${componentId}`),
              input       = numberField.locator('input'),
              spinDown    = numberField.locator('.neo-spin-button.neo-down'),
              spinUp      = numberField.locator('.neo-spin-button.neo-up'),
              readValue   = () => page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'value'}), componentId);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, maxValue: 1, wrapValue: false}), componentId);

        await spinUp.click();
        await expect(input).toHaveValue('1');
        await spinUp.click();
        expect(await readValue()).toBe(1);
        await expect(input).toHaveValue('1');

        await spinDown.click();
        await expect(input).toHaveValue('0');
        await spinDown.click();
        expect(await readValue()).toBe(0);
        await expect(input).toHaveValue('0');
    });

    test('the spin buttons keep working when they change their place, go and come back', async ({page}) => {
        const numberField = page.locator(`#${componentId}`),
              input       = numberField.locator('input'),
              triggers    = numberField.locator('.neo-field-trigger:not(.neo-trigger-clear)'),
              setConfigs  = configs => page.evaluate(configs => Neo.worker.App.setConfigs(configs), {id: componentId, ...configs});

        await setConfigs({triggerPosition: 'sides'});
        await expect(triggers).toHaveCount(2);
        await triggers.last().click();
        await expect(input).toHaveValue('1');

        await setConfigs({triggerPosition: 'right'});
        await expect(triggers).toHaveCount(1);
        await numberField.locator('.neo-spin-button.neo-up').click();
        await expect(input).toHaveValue('2');

        await setConfigs({useSpinButtons: false});
        await expect(triggers).toHaveCount(0);

        await setConfigs({triggerPosition: 'sides', useSpinButtons: true});
        await expect(triggers).toHaveCount(2);
        await triggers.first().click();
        await expect(input).toHaveValue('1');
    });

    test('text that is no number is an error once the field is left, and a value from code clears it', async ({page}) => {
        const numberField = page.locator(`#${componentId}`),
              input       = numberField.locator('input'),
              error       = numberField.locator('.neo-textfield-error'),
              hidesText   = () => input.evaluate(node => node.validity.badInput),
              getValue    = () => page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'value'}), componentId),
              setConfigs  = configs => page.evaluate(configs => Neo.worker.App.setConfigs(configs), {id: componentId, ...configs}),
              type        = async text => {
                  await input.focus();
                  await input.press('ControlOrMeta+a');
                  await input.press('Backspace');
                  await input.pressSequentially(text)
              };

        await setConfigs({minValue: -10, stepSize: 0.5, value: null});

        // `5.` isn't in the list: an English browser reads it as 5, one with a decimal comma can't
        for (const text of ['5-', '5+']) {
            await type(text);
            await expect.poll(getValue, text).toBeNull();
            await expect(error, text).toHaveCount(0);

            await input.press('Tab');
            await expect(error, text).toHaveText('Invalid number');
            expect(await hidesText(), text).toBe(true);

            // The value is null already, and the text goes all the same
            await setConfigs({value: null});
            await expect(error, text).toHaveCount(0);
            await expect.poll(hidesText, text).toBe(false)
        }

        // On the way to a number nothing complains
        for (const [text, value] of [['5.5', 5.5], ['-5', -5]]) {
            await type(text);
            await expect.poll(getValue, text).toBe(value);
            await expect(error, text).toHaveCount(0);
            await input.press('Tab');
            await expect(input, text).toHaveValue(text);
            await expect(error, text).toHaveCount(0)
        }
    });
});
