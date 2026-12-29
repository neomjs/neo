import {test, expect} from '@playwright/test';

const directions = ['ltr', 'rtl'];

let rootIds = [];

/**
 * @summary Mounts a form field inside `#component-test-viewport`.
 * @param {import('@playwright/test').Page} page
 * @param {Object} config
 * @returns {Promise<String>} Created component id.
 */
async function mountField(page, config) {
    const result = await page.evaluate(async cfg => Neo.worker.App.createNeoInstance({
        importPath: '../form/field/Text.mjs',
        ntype     : 'textfield',
        parentId  : 'component-test-viewport',
        flex      : 'none',
        labelText : 'Field label',
        labelWidth: 90,
        style     : {margin: '12px'},
        width     : 320,
        ...cfg
    }), config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error?.message || result.error}`)
    }

    await page.locator(`#${result.id}`).waitFor({state: 'attached'});
    rootIds.push(result.id);

    return result.id
}

/**
 * @summary Reads the computed style and box of one element, with its left and right sides named by inline direction.
 * @param {import('@playwright/test').Locator} locator
 * @param {String} dir 'ltr' or 'rtl'
 * @returns {Promise<Object>}
 */
async function readSides(locator, dir) {
    return locator.evaluate((el, dir) => {
        const style         = getComputedStyle(el),
              {left, right} = el.getBoundingClientRect(),
              side          = name => ({
                  borderColor: style[`border${name}Color`],
                  borderWidth: parseFloat(style[`border${name}Width`]),
                  padding    : parseFloat(style[`padding${name}`]),
                  radii      : [style[`borderTop${name}Radius`], style[`borderBottom${name}Radius`]].map(parseFloat)
              }),
              [start, end]  = dir === 'rtl' ? ['Right', 'Left'] : ['Left', 'Right'];

        return {
            center         : (left + right) / 2,
            end            : side(end),
            start          : side(start),
            topColor       : style.borderTopColor,
            bottomColor    : style.borderBottomColor,
            textAlign      : style.textAlign,
            transformOrigin: style.transformOrigin,
            width          : el.offsetWidth
        }
    }, dir)
}

test.describe('Neo.form.field inline direction (#22965)', () => {
    test.beforeEach(async ({page}) => {
        rootIds = [];
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        for (const id of rootIds.reverse()) {
            await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id)
        }

        rootIds = []
    });

    for (const dir of directions) {
        test.describe(dir, () => {
            test.beforeEach(async ({page}) => {
                await page.evaluate(value => {document.documentElement.dir = value}, dir)
            });

            test('SearchField keeps its text clear of the magnifying glass', async ({page}) => {
                const id = await mountField(page, {
                          importPath: '../form/field/Search.mjs',
                          ntype     : 'searchfield'
                      }),
                      input = await readSides(page.locator(`#${id} .neo-textfield-input`), dir);

                expect(input.start.padding).toBe(25);
                expect(input.end.padding).toBeLessThan(25)
            });

            test('triggers paint their divider between themselves and the input', async ({page}) => {
                await page.evaluate(() => Neo.worker.App.loadModule({path: '../form/field/trigger/CopyToClipboard.mjs'}));

                const id = await mountField(page, {
                          clearable    : true,
                          labelPosition: 'left',
                          triggers     : [
                              {ntype: 'trigger', align: 'start', iconCls: 'fa fa-magnifying-glass', type: 'lead'},
                              {ntype: 'trigger-copytoclipboard'}
                          ],
                          value        : 'Value'
                      }),
                      field   = page.locator(`#${id}`),
                      input   = await readSides(field.locator('.neo-textfield-input'), dir),
                      forward = dir === 'rtl' ? -1 : 1;

                await expect(field.locator('.neo-trigger-clear')).toBeVisible();

                for (const selector of ['.neo-trigger-clear', '.neo-trigger-clipboard']) {
                    const trigger = await readSides(field.locator(selector), dir);

                    expect((trigger.center - input.center) * forward, `${selector} follows the input`).toBeGreaterThan(0);
                    expect(trigger.start.borderWidth, `${selector} divider`).toBeGreaterThan(0);
                    expect(trigger.end.borderWidth, `${selector} outer edge`).toBe(0)
                }

                const lead = await readSides(field.locator('.neo-field-trigger.neo-align-start'), dir);

                expect((lead.center - input.center) * forward, 'the start trigger precedes the input').toBeLessThan(0);
                expect(lead.end.borderWidth).toBeGreaterThan(0);
                expect(lead.start.borderWidth).toBe(0)
            });

            test('hidden triggers make their divider transparent', async ({page}) => {
                await page.evaluate(() => Neo.worker.App.loadModule({path: '../form/field/trigger/CopyToClipboard.mjs'}));

                // The default Clear is end-aligned. An authored start-aligned Clear takes its place.
                // Test both hidden divider edges on separate fields without requiring two Clear buttons.
                const defaultId = await mountField(page, {
                          labelPosition: 'left',
                          triggers     : [
                              {ntype: 'trigger-copytoclipboard', align: 'start'},
                              {ntype: 'trigger-copytoclipboard'}
                          ]
                      }),
                      authoredId = await mountField(page, {
                          labelPosition: 'left',
                          triggers     : [{ntype: 'trigger-clear', align: 'start'}]
                      }),
                      defaultField  = page.locator(`#${defaultId}`),
                      authoredField = page.locator(`#${authoredId}`);

                await expect(defaultField.locator('.neo-trigger-clear')).toHaveCount(1);
                await expect(authoredField.locator('.neo-trigger-clear')).toHaveCount(1);

                for (const [field, selector, edge] of [
                    [defaultField,  '.neo-trigger-clear:not(.neo-align-start)',     'start'],
                    [authoredField, '.neo-trigger-clear.neo-align-start',          'end'],
                    [defaultField,  '.neo-trigger-clipboard:not(.neo-align-start)', 'start'],
                    [defaultField,  '.neo-trigger-clipboard.neo-align-start',       'end']
                ]) {
                    const locator = field.locator(selector);

                    await expect(locator).toHaveClass(/neo-is-hidden/);

                    const divider = (await readSides(locator, dir))[edge];

                    expect(divider.borderWidth, `${selector} divider`).toBeGreaterThan(0);
                    expect(divider.borderColor, `${selector} divider`).toBe('rgba(0, 0, 0, 0)')
                }
            });

            for (const [state, config] of Object.entries({
                default : {},
                disabled: {disabled: true},
                focus   : {},
                hover   : {},
                invalid : {error: 'Check value'},
                readonly: {readOnly: true}
            })) {
                test(`an inline label keeps the notched outline closed at both ends (${state})`, async ({page}) => {
                    const id    = await mountField(page, {clearable: false, labelPosition: 'inline', value: 'Value', ...config}),
                          field = page.locator(`#${id}`);

                    state === 'focus' && await field.locator('.neo-textfield-input').focus();
                    state === 'hover' && await field.hover();
                    state === 'focus' && await expect(field).toHaveClass(/neo-focus/);

                    const first = await readSides(field.locator('.neo-left-border'),  dir),
                          last  = await readSides(field.locator('.neo-right-border'), dir);

                    // The outer edges are painted in the color of the edge they meet
                    expect(first.start.borderWidth).toBeGreaterThan(0);
                    expect(first.start.borderColor).toBe(first.bottomColor);
                    expect(last.end.borderWidth).toBeGreaterThan(0);
                    expect(last.end.borderColor).toBe(last.bottomColor);

                    // No seam inside the notch
                    expect(first.end.borderWidth).toBe(0);
                    expect(last.start.borderWidth).toBe(0);

                    // Only the outer corners are rounded
                    expect(Math.min(...first.start.radii)).toBeGreaterThan(0);
                    expect(first.end.radii).toEqual([0, 0]);
                    expect(Math.min(...last.end.radii)).toBeGreaterThan(0);
                    expect(last.start.radii).toEqual([0, 0])
                })
            }

            test('an inline label and its input text start at the inline start', async ({page}) => {
                const id    = await mountField(page, {clearable: false, labelPosition: 'inline'}),
                      input = await readSides(page.locator(`#${id} .neo-textfield-input`), dir),
                      label = await readSides(page.locator(`#${id} .neo-textfield-label`), dir);

                expect(input.start.padding).toBe(16);
                expect(input.end.padding).toBeLessThan(16);
                expect(parseFloat(label.transformOrigin)).toBeCloseTo(dir === 'rtl' ? label.width : 0, 0)
            });

            test('NumberField spin buttons paint their divider next to the input', async ({page}) => {
                const id = await mountField(page, {
                          importPath   : '../form/field/Number.mjs',
                          ntype        : 'numberfield',
                          clearable    : false,
                          labelPosition: 'left',
                          value        : 42
                      }),
                      field   = page.locator(`#${id}`),
                      trigger = await readSides(field.locator('.neo-spin-buttons'), dir);

                expect(trigger.start.borderWidth).toBe(0);
                expect(trigger.end.borderWidth).toBe(0);

                for (const selector of ['.neo-spin-button.neo-up', '.neo-spin-button.neo-down']) {
                    const button = await readSides(field.locator(selector), dir);

                    expect(button.start.borderWidth, selector).toBe(1);
                    expect(button.end.borderWidth,   selector).toBe(0)
                }
            });

            test('ColorField and CountryField inset their inline text at the inline start', async ({page}) => {
                const colorId = await mountField(page, {
                          importPath   : '../form/field/Color.mjs',
                          ntype        : 'colorfield',
                          labelPosition: 'inline'
                      }),
                      countryId = await mountField(page, {
                          importPath   : '../form/field/Country.mjs',
                          ntype        : 'countryfield',
                          labelPosition: 'inline'
                      }),
                      color     = page.locator(`#${colorId} .neo-textfield-input`).last(),
                      country   = page.locator(`#${countryId} .neo-textfield-input`).last(),
                      fontSize  = await color.evaluate(el => parseFloat(getComputedStyle(el).fontSize));

                expect((await readSides(color,   dir)).start.padding).toBeCloseTo(fontSize * .2, 1);
                expect((await readSides(country, dir)).start.padding).toBe(5)
            });
        })
    }
});
