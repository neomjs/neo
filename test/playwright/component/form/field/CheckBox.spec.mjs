import {test, expect} from '@playwright/test';

let componentId;

/**
 * @param {Object} page
 * @param {Object} config
 * @returns {Promise<String>} the created component's id
 */
async function createCheckBox(page, config) {
    const result = await page.evaluate(async config => Neo.worker.App.createNeoInstance({
        importPath: '../form/field/CheckBox.mjs',
        ntype     : 'checkboxfield',
        parentId  : 'component-test-viewport',
        labelText : 'My checkbox',
        labelWidth: 120,
        width     : 300,
        ...config
    }), config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    return result.id
}

/**
 * What a USER clicks. The native `<input>` is styled to 0x0 inside the field's `<label>`, so the
 * label is the real click target and the only one Playwright can reach.
 * @param {Object} page
 * @param {String} id
 * @returns {Object} the label locator
 */
function clickTarget(page, id) {
    return page.locator(`#${id} label`)
}

/**
 * The DOM `checked` PROPERTY. `checked` is a void attribute, so `Neo.main.DeltaUpdates` applies it
 * as `node.checked = value === 'true'` — a property write, which overrides user interaction. That is
 * why every assertion here reads the property rather than the attribute or the config.
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Boolean>}
 */
function domChecked(page, id) {
    return page.locator(`#${id} input`).evaluate(node => node.checked)
}

/**
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Boolean>}
 */
function configChecked(page, id) {
    return page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'checked'}), id)
}

for (const [type, ntype, emptyGlyph] of [['CheckBox', 'checkboxfield', '\uf0c8'], ['Radio', 'radiofield', '\uf111']]) {
    test('Cyberpunk draws the ' + type + ' state glyphs in the icon font', async ({page}) => {
        const theme = 'neo-theme-cyberpunk';

        await page.route('**/empty-viewport/neo-config.json', async route => {
            const response = await route.fetch();
            await route.fulfill({json: {...await response.json(), themes: [theme]}})
        });
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeAttached();

        const id    = await createCheckBox(page, {importPath: '../form/field/' + type + '.mjs', ntype, checked: false, theme}),
              icon  = page.locator('#' + id + ' .neo-checkbox-icon'),
              paint = () => icon.evaluate(node => {
                  const style = getComputedStyle(node, '::before');
                  return [style.fontFamily, style.content]
              }),
              iconFont = expect.stringContaining('Font Awesome');

        await expect.poll(paint).toEqual([iconFont, expect.stringContaining(emptyGlyph)]);
        await clickTarget(page, id).click();
        await expect(page.locator('#' + id + ' input')).toBeChecked();
        await expect.poll(paint).toEqual([iconFont, expect.stringContaining('\uf00c')])
    })
}

/**
 * @summary A checkbox's checked state, in both directions and under a burst.
 *
 * The engine can write `checked` straight onto the DOM node as a property, so a render landing after
 * a click could in principle overrule the user. It does not, because `onInputValueChange()` assigns
 * `me.checked` from what the DOM reported: the vdom is already in agreement, and the next render
 * diffs a value against itself.
 *
 * What these arms do NOT guard, stated so nobody reads more into them: deleting the vnode-sync line
 * in `onInputValueChange()` leaves both of them green (measured). The vdom assignment on the line
 * below is what suppresses the delta, so the vnode write is not load-bearing for this path and no
 * arm here should pretend to hold it. What is guarded is the round trip in both directions, which
 * had no coverage at all — and the burst arm holds the parity a property write would break, with
 * every click of the burst genuinely inside one render's flight. See that arm for why it drives the
 * mouse directly instead of using `locator.click()`.
 */
test.describe('Neo.form.field.CheckBox', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        if (componentId) {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
            componentId = null
        }
    });

    test('a click reaches the config, and a config change reaches the DOM property', async ({page}) => {
        componentId = await createCheckBox(page, {checked: false});

        expect(await domChecked(page, componentId),    'starts unchecked in the DOM').toBe(false);
        expect(await configChecked(page, componentId), 'and in its config').toBe(false);

        await clickTarget(page, componentId).click();

        await expect.poll(() => configChecked(page, componentId), {message: 'the click reached the App Worker'}).toBe(true);
        expect(await domChecked(page, componentId), 'and the DOM holds what the user did').toBe(true);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, checked: false}), componentId);

        await expect.poll(() => domChecked(page, componentId), {message: 'and a config change reaches the DOM property'}).toBe(false)
    });

    for (const [type, ntype] of [['CheckBox', 'checkboxfield'], ['Radio', 'radiofield'], ['Switch', 'switchfield']]) {
        test(`${type} projects disabled onto its input and restores user interaction on re-enable`, async ({page}) => {
            componentId = await createCheckBox(page, {
                importPath: `../form/field/${type}.mjs`,
                ntype,
                checked   : false,
                disabled  : true,
                value     : 'selected'
            });

            const field = page.locator(`#${componentId}`),
                  input = field.locator('input');

            await expect(field).toHaveClass(/neo-disabled/);
            await expect(input).toBeDisabled();
            await expect(input).toHaveAttribute('disabled');

            await field.evaluate(el => {
                const before = document.createElement('button'),
                      after  = document.createElement('button');
                before.textContent = 'Before field';
                after.textContent  = 'After field';
                el.before(before);
                el.after(after)
            });

            const before = page.getByRole('button', {name: 'Before field'}),
                  after  = page.getByRole('button', {name: 'After field'});

            await before.focus();
            await page.keyboard.press('Tab');
            await expect(after).toBeFocused();
            await input.evaluate(el => el.focus());
            await expect(input).not.toBeFocused();
            await page.keyboard.press('Space');

            const box = await clickTarget(page, componentId).boundingBox();
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(input).not.toBeChecked();
            expect(await configChecked(page, componentId)).toBe(false);

            await page.evaluate(id => Neo.worker.App.setConfigs({id, checked: true}), componentId);
            await expect(input).toBeChecked();
            await expect(input).toBeDisabled();

            const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));
            expect(await appWorker.evaluate(id => Neo.getComponent(id).getSubmitValue(), componentId)).toBe('selected');

            await page.evaluate(id => Neo.worker.App.setConfigs({id, checked: false, disabled: false}), componentId);
            await expect(input).toBeEnabled();
            await expect(input).not.toHaveAttribute('disabled');
            await expect(field).not.toHaveClass(/neo-disabled/);
            await expect(input).not.toBeChecked();
            await before.focus();
            await page.keyboard.press('Tab');
            await expect(input).toBeFocused();
            await page.keyboard.press('Space');
            await expect(input).toBeChecked();
            await expect.poll(() => configChecked(page, componentId)).toBe(true);

            await page.evaluate(id => Neo.worker.App.setConfigs({id, disabled: true}), componentId);
            await expect(input).toBeDisabled();
            await expect(input).not.toBeFocused();
            await page.keyboard.press('Space');
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await expect(input).toBeChecked();
            expect(await configChecked(page, componentId)).toBe(true);

            await page.evaluate(id => Neo.worker.App.setConfigs({id, checked: false, disabled: false}), componentId);
            await expect(input).toBeEnabled();
            await expect(input).not.toBeChecked();
            await clickTarget(page, componentId).click();
            await expect(input).toBeChecked();
            await expect.poll(() => configChecked(page, componentId)).toBe(true)
        });
    }

    test('a burst of clicks leaves the DOM on the user\'s last state, with the config agreeing', async ({page}) => {
        componentId = await createCheckBox(page, {checked: false});

        const box = await clickTarget(page, componentId).boundingBox(),
              x   = box.x + box.width  / 2,
              y   = box.y + box.height / 2;

        // Raw mouse events, not `locator.click()`. The locator waits for actionability first — the
        // element has to hold still for two animation frames — which is about one render round trip,
        // so a burst built from it arrives BETWEEN renders and tests almost nothing. Measured on this
        // head: locator clicks land at 26/59/90/125/157ms against renders at 56/105/123/156/189ms,
        // while the raw burst below lands at 3/4/5/5/6ms against a single coalesced render at 34ms.
        //
        // That is the window worth holding: every click after the first is inside the first render's
        // flight, so a render writing its own `checked` on landing would win over the user — it is a
        // property write — and the document would come to rest on the wrong parity.
        for (let i = 0; i < 5; i++) {
            await page.mouse.click(x, y)
        }

        await expect.poll(() => domChecked(page, componentId), {message: 'five clicks from unchecked end checked'}).toBe(true);
        await expect.poll(() => configChecked(page, componentId), {message: 'and the config agrees with the document'}).toBe(true);

        for (let i = 0; i < 3; i++) {
            await page.mouse.click(x, y)
        }

        await expect.poll(() => domChecked(page, componentId), {message: 'three more, an odd count, end unchecked'}).toBe(false);
        await expect.poll(() => configChecked(page, componentId), {message: 'config still agreeing'}).toBe(false)
    });

    test('a required group shows one error below its last choice and clears it when a choice is checked', async ({page}) => {
        const result = await page.evaluate(async () => {
            await Neo.worker.App.loadModule({path: '../form/field/CheckBox.mjs'});
            return Neo.worker.App.createNeoInstance({
                importPath: '../form/Container.mjs',
                ntype     : 'form-container',
                parentId  : 'component-test-viewport',
                flex      : 'none',
                width     : 400,
                items     : [0, 1, 2].map(index => ({
                    ntype  : 'checkboxfield', id: `group-check-${index}`, name: 'fruit', groupRequired: true,
                    checked: index === 0, value: index, valueLabel: `Choice ${index}`, labelText: '', flex: 'none'
                }))
            })
        });
        expect(result.success).toBe(true);
        componentId = result.id;

        await clickTarget(page, 'group-check-0').click();
        const errors = page.locator(`#${componentId} .neo-error`);
        await expect(errors).toHaveCount(1);
        await expect(page.locator('#group-check-2 .neo-error')).toHaveText('Please check at least one item of the group: fruit');
        for (let index = 0; index < 3; index++) {
            await expect(page.locator(`#group-check-${index}`)).toHaveClass(/neo-invalid/)
        }

        const inputBox = await clickTarget(page, 'group-check-2').boundingBox(),
              errorBox = await errors.boundingBox();
        expect(errorBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);
        await page.locator(`#${componentId}`).screenshot({path: test.info().outputPath('required-checkbox-group.png')});

        await clickTarget(page, 'group-check-1').click();
        await expect(errors).toHaveCount(0);
        await expect.poll(() => configChecked(page, 'group-check-1')).toBe(true)
    });

    test('the public form example places its group error without per-choice suppression flags', async ({page}) => {
        await page.goto('/apps/form/index.html');
        await page.getByText('Preferences', {exact: true}).click();
        // the two topics checked by default: unchecking both leaves the required group empty
        for (const topic of ['Data grids', 'Forms']) {
            await page.locator('.neo-checkboxfield').filter({hasText: topic}).locator('label').click()
        }
        const last = page.locator('.neo-checkboxfield').filter({hasText: 'Planning tools'});
        await expect(page.locator('.neo-error:visible')).toHaveCount(1);
        await expect(last.locator('.neo-error')).toHaveText('Please check at least one item of the group: topics');
        await page.screenshot({path: test.info().outputPath('form-checkbox-group.png')});
        await last.locator('label').click();
        await expect(page.locator('.neo-error:visible')).toHaveCount(0)
    });
});
