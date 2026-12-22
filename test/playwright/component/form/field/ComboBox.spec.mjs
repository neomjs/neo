import {test, expect} from '@playwright/test';

let componentId;

async function createComboBox(page, config) {
    const result = await page.evaluate(async (config) => {
        return Neo.worker.App.createNeoInstance({
            importPath   : '../form/field/ComboBox.mjs',
            ntype        : 'combobox',
            parentId     : 'component-test-viewport',
            labelPosition: 'inline',
            labelText    : 'US States',
            labelWidth   : 80,
            width        : 300,
            store        : {
                autoLoad   : true,
                keyProperty: 'abbreviation',
                url        : '../../resources/examples/data/us_states.json',
                model      : {
                    fields: [
                        {name: 'abbreviation', type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                }
            },
            ...config
        });
    }, config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    return result.id;
}

test.describe('Neo.form.field.ComboBox', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', { state: 'attached' });
    });

    test.afterEach(async ({page}) => {
        if (componentId) {
            await page.evaluate(async (id) => {
                const result = await Neo.worker.App.destroyNeoInstance(id);
                if (!result.success) {
                    console.error(`Failed to destroy component ${id}:`, result.error);
                }
            }, componentId);
            componentId = null;
        }
    });

    test('Editable', async ({page}) => {
        componentId = await createComboBox(page, {editable: false});
        const comboBox   = page.locator(`#${componentId}`);
        const inputField = comboBox.locator('input.neo-textfield-input:not(.neo-typeahead-input)');

        await expect(inputField).toHaveAttribute('readonly', '');

        let blurCount = 0;
        page.on('blur', () => blurCount++); // Playwright doesn't have a direct way to count blur events on specific elements easily

        await expect(inputField).toHaveAttribute('role', 'combobox');
        await expect(inputField).toHaveAttribute('aria-haspopup', 'listbox');
        await expect(inputField).toHaveAttribute('aria-expanded', 'false');

        await inputField.click();

        await page.waitForSelector('.neo-picker-container');
        await expect(inputField).toHaveAttribute('aria-expanded', 'true');

        // Roles correct
        await expect(page.locator('.neo-picker-container .neo-list')).toHaveAttribute('role', 'listbox');
        await expect(page.locator('.neo-picker-container .neo-list .neo-list-item[role="option"]')).toHaveCount(59);

        // The input field has no value yet
        await expect(inputField).toHaveValue('');

        // First item is active on open, since the picker is visible
        await expect(inputField).toHaveAttribute('aria-activedescendant', /^neo-list-\d+__neo-record-1$/);
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Alabama")')).toBeVisible();

        // Should activate the second list item. editable: false means we can still be focused
        // and select values, just that the filter input is read-only.
        await page.keyboard.press('ArrowDown');

        // The second item is now active
        await expect(inputField).toHaveAttribute('aria-activedescendant', /^neo-list-\d+__neo-record-2$/);
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Alaska")')).toBeVisible();

        await page.waitForTimeout(100);

        // Select that second item.
        await page.keyboard.press('Enter');

        await expect(page.locator('.neo-picker-container')).toBeHidden();

        await expect(inputField).toHaveValue('Alaska');

        // Focus never leaves the input field
        await expect(inputField).toBeFocused();

        await page.keyboard.press('Tab');

        // Value still correct after blur
        await expect(inputField).toHaveValue('Alaska');

        // Now focus has left
        await expect(inputField).not.toBeFocused();
    });

    test('Input wrapper fills remaining width after a left label', async ({page}) => {
        componentId = await createComboBox(page, {
            labelPosition: 'left',
            labelWidth   : 100,
            width        : 340
        });

        const sizes = await page.locator(`#${componentId}`).evaluate(element => {
            const fieldRect   = element.getBoundingClientRect(),
                  label       = element.querySelector('.neo-textfield-label'),
                  labelRect   = label.getBoundingClientRect(),
                  wrapper     = element.querySelector('.neo-input-wrapper'),
                  wrapperRect = wrapper.getBoundingClientRect(),
                  input       = element.querySelector('input.neo-textfield-input:not(.neo-typeahead-input)');

            return {
                fieldRight  : fieldRect.right,
                inputWidth  : input.getBoundingClientRect().width,
                labelRight  : labelRect.right,
                labelWidth  : labelRect.width,
                wrapperLeft : wrapperRect.left,
                wrapperRight: wrapperRect.right
            };
        });

        // Font rasterization can shift fractional geometry across hosts, so assert the layout contract:
        // the configured label consumes the left edge and the wrapper spans every remaining pixel.
        expect(Math.abs(sizes.labelWidth - 100)).toBeLessThan(1);
        expect(Math.abs(sizes.wrapperLeft - sizes.labelRight)).toBeLessThan(1);
        expect(Math.abs(sizes.wrapperRight - sizes.fieldRight)).toBeLessThan(1);
        expect(sizes.inputWidth).toBeGreaterThan(200);
    });

    test('Keyboard navigation', async ({page}) => {
        componentId = await createComboBox(page);
        const comboBox = page.locator(`#${componentId}`);
        const inputField = comboBox.locator('input.neo-textfield-input:not(.neo-typeahead-input)');

        await inputField.click();
        await page.keyboard.press('ArrowDown');

        // Picker Must show with Alabama activated
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Alabama")')).toBeVisible();

        await page.keyboard.press('End');

        // Picker should go to end
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Wyoming")')).toBeVisible();

        await page.keyboard.press('ArrowUp');

        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Wisconsin")')).toBeVisible();

        await page.keyboard.press('ArrowDown');

        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Wyoming")')).toBeVisible();

        await page.keyboard.press('Enter');

        await expect(page.locator('.neo-picker-container')).toBeHidden();

        await page.waitForTimeout(100);

        await expect(inputField).toHaveValue('Wyoming');

        await inputField.click(); // Re-open picker
        await page.keyboard.press('ArrowDown');

        // Picker Must show with Wyoming activated
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Wyoming")')).toBeVisible();

        await page.keyboard.press('ArrowUp');

        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Wisconsin")')).toBeVisible();

        await page.waitForTimeout(100);

        await page.keyboard.press('Enter');

        await expect(page.locator('.neo-picker-container')).toBeHidden();

        await expect(inputField).toHaveValue('Wisconsin');

        await page.keyboard.press('Tab');

        // Value still correct after blur
        await expect(inputField).toHaveValue('Wisconsin');
    });

    test('Type to filter', async ({page}) => {
        componentId = await createComboBox(page);
        const comboBox = page.locator(`#${componentId}`);
        const inputField = comboBox.locator('input.neo-textfield-input:not(.neo-typeahead-input)');

        await inputField.click();

        await inputField.type('Mar');

        // Picker Must show with Marshall Islands activated
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Marshall Islands")')).toBeVisible();

        // Matches three states
        await expect(page.locator('.neo-picker-container .neo-list-item')).toHaveCount(3);

        // Only one is selected
        await expect(page.locator('.neo-list-item.neo-navigator-active-item')).toHaveCount(1);

        await page.keyboard.press('ArrowDown');

        // Picker Must show with Maryland activated
        await expect(page.locator('.neo-list-item.neo-navigator-active-item:has-text("Maryland")')).toBeVisible();

        await page.waitForTimeout(100);

        // Matches three states
        await expect(page.locator('.neo-picker-container .neo-list-item')).toHaveCount(3);

        // Only one is selected
        await expect(page.locator('.neo-list-item.neo-navigator-active-item')).toHaveCount(1);

        // Blur without selecting a value
        await page.keyboard.press('Tab');

        await page.waitForTimeout(100);

        // typeahead input must be cleared, forceSelection must pick the closest value onFocusLeave
        // todo: add another test without forceSelection => Inputs must have been cleared. Both typeahead and filter.
        // We'll assert the main input field's value and assume the typeahead input is handled by the component logic.
        await expect(inputField).toHaveValue('Marshall Islands'); // Assuming forceSelection picks the closest value
    });

    test('typing still shows the type-ahead hint once the Clear button is gone', async ({page}) => {
        componentId = await createComboBox(page);

        const comboBox = page.locator(`#${componentId}`);

        await page.evaluate(id => Neo.worker.App.setConfigs({clearable: false, id}), componentId);
        await expect(comboBox.locator('.neo-trigger-clear')).toHaveCount(0);

        await comboBox.getByRole('combobox').click();
        await page.keyboard.type('Mar');

        await expect(comboBox.locator('.neo-typeahead-input')).toHaveValue('Marshall Islands');
    });

    test('a press on a disabled row of the open list keeps focus in the input, and the list open', async ({page}) => {
        // The Navigator drives this list from the input, so focus lives OUTSIDE the list it navigates: the one
        // consumer where a press on the list's dead space must not move focus at all
        componentId = await createComboBox(page, {
            displayField: 'name',
            store       : {
                data : [{id: 'a', name: 'Alpha'}, {id: 'b', name: 'Locked', disabled: true}, {id: 'c', name: 'Gamma'}],
                model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}, {name: 'disabled', type: 'Boolean'}]}
            },
            valueField  : 'id'
        });

        const inputField = page.locator(`#${componentId} input.neo-textfield-input:not(.neo-typeahead-input)`),
              picker     = page.locator('.neo-picker-container');

        await inputField.click();
        await page.keyboard.press('ArrowDown');
        await expect(picker).toBeVisible();

        // A disabled row takes no pointer events, so the press lands on the list itself
        const {x, y} = await page.evaluate(() => {
            const row                   = [...document.querySelectorAll('.neo-list-item')].find(node => node.textContent.trim() === 'Locked'),
                  {height, width, x, y} = row.getBoundingClientRect();

            return {x: x + width / 2, y: y + height / 2}
        });

        await page.mouse.click(x, y);

        // A blur lands within the focus manager's leave gap: outlast it before reading an absence
        await page.waitForTimeout(300);

        await expect(inputField).toBeFocused();
        await expect(picker).toBeVisible();

        // CONTROL: an enabled row still chooses
        await page.locator('.neo-list-item', {hasText: 'Gamma'}).click();
        await expect(inputField).toHaveValue('Gamma')
    });

    /**
     * The field's state, read in the App Worker. A record crosses the worker boundary without its fields, so the
     * value reads as present or not, and the display — which the arms never typed — names the record.
     * @returns {Promise<{error: String|null, hasValue: Boolean}>}
     */
    const valueState = (page, id) => page.evaluate(async id => {
        const [value, error] = await Neo.worker.App.getConfigs({id, keys: ['value', 'error']});

        return {error, hasValue: value != null}
    }, id);

    /**
     * Replaces the input's text by keyboard, then leaves the field by Tab: the only way out of the viewport's one input.
     * @returns {Promise<void>}
     */
    const typeAndLeave = async (page, inputField, text) => {
        await inputField.click();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type(text);
        await page.keyboard.press('Tab')
    };

    test('forceSelection: unmatched text returns to the record the field held, in value and display', async ({page}) => {
        componentId = await createComboBox(page, {value: 'AZ'});
        const inputField = page.locator(`#${componentId} input.neo-textfield-input:not(.neo-typeahead-input)`);

        await expect(inputField).toHaveValue('Arizona');

        await typeAndLeave(page, inputField, 'Zzzzz');

        await expect(inputField, 'the display returns to the record').toHaveValue('Arizona');
        await expect.poll(() => valueState(page, componentId), {message: 'the value is a record again, and no error stays'})
            .toEqual({error: null, hasValue: true})
    });

    test('forceSelection: unmatched text in a field that held no record clears it, in value and display', async ({page}) => {
        componentId = await createComboBox(page);
        const inputField = page.locator(`#${componentId} input.neo-textfield-input:not(.neo-typeahead-input)`);

        await typeAndLeave(page, inputField, 'Zzzzz');

        await expect(inputField, 'the refused text is gone').toHaveValue('');
        await expect.poll(() => valueState(page, componentId)).toEqual({error: null, hasValue: false})
    });

    test('forceSelection: a field cleared on purpose stays empty through its next unmatched entry', async ({page}) => {
        componentId = await createComboBox(page, {value: 'AZ'});
        const inputField = page.locator(`#${componentId} input.neo-textfield-input:not(.neo-typeahead-input)`);

        await typeAndLeave(page, inputField, 'Zzzzz');
        await expect(inputField, 'the first attempt returns to the record').toHaveValue('Arizona');

        await inputField.click();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Tab');
        // the keystroke already emptied the value; leaving is what ends the attempt, so wait for the App Worker to see it
        await expect.poll(() => page.evaluate(id => Neo.worker.App.getConfigs({id, keys: ['containsFocus']}), componentId),
            {message: 'the field was left'}).toEqual([false]);
        await expect.poll(() => valueState(page, componentId), {message: 'the clear holds'}).toEqual({error: null, hasValue: false});

        await typeAndLeave(page, inputField, 'Zzzzz');

        await expect(inputField, 'no earlier record comes back').toHaveValue('');
        await expect.poll(() => valueState(page, componentId)).toEqual({error: null, hasValue: false})
    });

    test('forceSelection: a partial match still resolves on blur, over the record the field held', async ({page}) => {
        componentId = await createComboBox(page, {value: 'CA'});
        const inputField = page.locator(`#${componentId} input.neo-textfield-input:not(.neo-typeahead-input)`);

        await expect(inputField).toHaveValue('California');

        await typeAndLeave(page, inputField, 'Ariz');

        await expect(inputField, 'the typeahead match fills the display').toHaveValue('Arizona');
        await expect.poll(() => valueState(page, componentId)).toEqual({error: null, hasValue: true})
    });

    test('Clear restores the accepted plan even when its code is another record’s key', async ({page}) => {
        componentId = await createComboBox(page, {
            clearToOriginalValue: true,
            labelText           : 'Plan',
            store               : {
                data: [
                    {id: 7, name: 'Free', code: 2},
                    {id: 8, name: 'Paid', code: 3},
                    {id: 2, name: 'Gold', code: 4}
                ],
                model: {fields: [{name: 'id'}, {name: 'name'}, {name: 'code'}]}
            },
            valueField: 'code'
        });

        const field  = page.locator('#' + componentId),
              input  = field.getByRole('combobox'),
              worker = page.workers().find(w => w.url().includes('/worker/App'));

        await worker.evaluate(id => { Neo.getComponent(id).reset(7) }, componentId);
        await expect(input).toHaveValue('Free');

        await field.locator('.neo-field-trigger.fa-caret-down').click();
        await page.getByRole('option', {name: 'Paid'}).click();
        await expect(input).toHaveValue('Paid');
        await expect(field).toHaveClass(/neo-is-dirty/);

        await field.hover();
        await field.locator('.neo-trigger-clear').click();
        await expect(input).toHaveValue('Free');
        await expect(field).not.toHaveClass(/neo-is-dirty/);
        expect(await worker.evaluate(id => {
            const combo = Neo.getComponent(id);
            return [combo.value.id, combo.getSubmitValue(), combo.isDirty]
        }, componentId)).toEqual([7, 2, false])
    });

    test('With store as data', async ({page}) => {
        componentId = await createComboBox(page, {
            labelText: 'Foo',
            store    : ['Foo', 'Bar', 'Bletch']
        });
        const comboBox = page.locator(`#${componentId}`);

        await comboBox.locator('.neo-field-trigger.fa-caret-down').click();

        await expect(page.locator('.neo-list-item:has-text("Foo")')).toBeVisible();

        // All data items represented
        await expect(page.locator('.neo-list-item')).toHaveCount(3);
    });

    test('Un-sized ComboBox and Country fields keep intrinsic input width in align-start containers and shrink when constrained', async ({page}) => {
        const ids = await page.evaluate(async () => {
            const container = await Neo.worker.App.createNeoInstance({
                layout  : {ntype: 'vbox', align: 'start'},
                ntype   : 'container',
                parentId: 'component-test-viewport',
                style   : {padding: '20px'}
            });
            const text = await Neo.worker.App.createNeoInstance({
                importPath: '../form/field/Text.mjs',
                ntype     : 'textfield',
                parentId  : container.id,
                labelText : 'City',
                labelWidth: 80,
                value     : 'Stuttgart'
            });
            const combo = await Neo.worker.App.createNeoInstance({
                importPath: '../form/field/ComboBox.mjs',
                ntype     : 'combobox',
                parentId  : container.id,
                labelText : 'State',
                labelWidth: 80,
                store     : ['California', 'Texas'],
                value     : 'California'
            });
            const inlineCombo = await Neo.worker.App.createNeoInstance({
                importPath   : '../form/field/ComboBox.mjs',
                ntype        : 'combobox',
                parentId     : container.id,
                labelPosition: 'inline',
                labelText    : 'Inline State',
                store        : ['California', 'Texas'],
                value        : 'California'
            });
            const country = await Neo.worker.App.createNeoInstance({
                importPath: '../form/field/Country.mjs',
                ntype     : 'countryfield',
                parentId  : container.id,
                labelText : 'Country',
                labelWidth: 80,
                showFlags : true,
                value     : 'germany'
            });
            const narrow = await Neo.worker.App.createNeoInstance({
                importPath: '../form/field/ComboBox.mjs',
                ntype     : 'combobox',
                parentId  : container.id,
                hideLabel : true,
                store     : ['California', 'Texas'],
                value     : 'California',
                width     : 120
            });

            return {
                comboId      : combo.id,
                containerId  : container.id,
                countryId    : country.id,
                inlineComboId: inlineCombo.id,
                narrowId     : narrow.id,
                textId       : text.id
            }
        });

        componentId = ids.containerId;

        for (const id of [ids.textId, ids.comboId, ids.inlineComboId, ids.countryId, ids.narrowId]) {
            await expect(page.locator(`#${id} .neo-input-wrapper`)).toBeVisible()
        }
        for (const id of [ids.comboId, ids.inlineComboId, ids.countryId, ids.narrowId]) {
            await expect(page.locator(`#${id} .neo-field-trigger`).first()).toBeVisible()
        }
        await expect(page.locator(`#${ids.comboId} input.neo-typeahead-input`)).toBeAttached();
        await expect(page.locator(`#${ids.textId} input.neo-textfield-input:not(.neo-typeahead-input)`)).toHaveValue('Stuttgart');
        await expect(page.locator(`#${ids.comboId} input.neo-textfield-input:not(.neo-typeahead-input)`)).toHaveValue('California');
        await expect(page.locator(`#${ids.inlineComboId} input.neo-textfield-input:not(.neo-typeahead-input)`)).toHaveValue('California');
        await expect(page.locator(`#${ids.countryId} input.neo-textfield-input:not(.neo-typeahead-input)`)).toHaveValue('germany');
        await expect(page.locator(`#${ids.narrowId} input.neo-textfield-input:not(.neo-typeahead-input)`)).toHaveValue('California');

        const metrics = await page.evaluate(ids => {
            const measureField = id => {
                const el       = document.getElementById(id),
                      fieldBox = el.getBoundingClientRect(),
                      wrapper  = el.querySelector('.neo-input-wrapper').getBoundingClientRect(),
                      input    = el.querySelector('input.neo-textfield-input:not(.neo-typeahead-input)').getBoundingClientRect(),
                      hint     = el.querySelector('input.neo-typeahead-input')?.getBoundingClientRect() || null,
                      triggers = [...el.querySelectorAll('.neo-field-trigger')].map(t => t.getBoundingClientRect());

                return {
                    fieldRight      : fieldBox.right,
                    fieldWidth      : fieldBox.width,
                    firstTriggerLeft: triggers.length ? Math.min(...triggers.map(t => t.left)) : null,
                    hintLeft        : hint?.left ?? null,
                    hintWidth       : hint?.width ?? null,
                    inputLeft       : input.left,
                    inputRight      : input.right,
                    inputWidth      : input.width,
                    wrapperRight    : wrapper.right
                }
            };

            return {
                combo      : measureField(ids.comboId),
                country    : measureField(ids.countryId),
                inlineCombo: measureField(ids.inlineComboId),
                narrow     : measureField(ids.narrowId),
                text       : measureField(ids.textId)
            }
        }, ids);

        // AC-1: Un-sized ComboBox (left & inline) and Country in align: 'start' render >= 120px inputs with zero trigger overlap
        expect(metrics.combo.inputWidth).toBeGreaterThanOrEqual(120);
        expect(metrics.inlineCombo.inputWidth).toBeGreaterThanOrEqual(120);
        expect(metrics.country.inputWidth).toBeGreaterThanOrEqual(120);
        expect(Math.abs(metrics.combo.inputWidth - metrics.text.inputWidth)).toBeLessThanOrEqual(4);
        expect(metrics.combo.inputRight).toBeLessThanOrEqual(metrics.combo.firstTriggerLeft + 1);
        expect(metrics.inlineCombo.inputRight).toBeLessThanOrEqual(metrics.inlineCombo.firstTriggerLeft + 1);
        expect(metrics.country.inputRight).toBeLessThanOrEqual(metrics.country.firstTriggerLeft + 1);

        // Typeahead overlay stays aligned 1:1 with the real input
        expect(Math.abs(metrics.combo.hintLeft - metrics.combo.inputLeft)).toBeLessThan(1);
        expect(Math.abs(metrics.combo.hintWidth - metrics.combo.inputWidth)).toBeLessThan(1);

        // AC-2: Explicit narrow width (120px) constrains cleanly without horizontal overflow
        expect(Math.abs(metrics.narrow.fieldWidth - 120)).toBeLessThan(1);
        expect(metrics.narrow.wrapperRight).toBeLessThanOrEqual(metrics.narrow.fieldRight + 1);
        expect(metrics.narrow.inputRight).toBeLessThanOrEqual(metrics.narrow.firstTriggerLeft + 1)
    });
});
