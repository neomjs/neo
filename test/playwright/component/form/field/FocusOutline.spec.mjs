import {test, expect} from '@playwright/test';

const activeOutline = '2px solid rgb(217, 119, 6)';

let rootIds = [];

/**
 * @summary Mounts a form field blueprint inside `#component-test-viewport` for focus-outline inspection.
 * @param {import('@playwright/test').Page} page
 * @param {Object} config
 * @returns {Promise<String>} Created component id.
 */
async function mountField(page, config) {
    const result = await page.evaluate(async (cfg) => {
        return Neo.worker.App.createNeoInstance({
            importPath: '../form/field/Text.mjs',
            ntype     : 'textfield',
            parentId  : 'component-test-viewport',
            flex      : 'none',
            labelText : 'Field',
            labelWidth: 80,
            style     : {
                '--neo-textfield-border-radius' : '8px',
                '--neo-textfield-outline-active': '2px solid rgb(217, 119, 6)',
                margin                          : '16px'
            },
            width     : 320,
            ...cfg
        });
    }, config);

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error?.message || result.error}`);
    }

    await page.locator(`#${result.id}`).waitFor({state: 'attached'});
    rootIds.push(result.id);
    return result.id;
}

/**
 * @summary Reads computed outline properties for a field's wrapper and input nodes.
 * @param {import('@playwright/test').Page} page
 * @param {String} id
 * @returns {Promise<Object>}
 */
async function readOutlines(page, id) {
    return page.evaluate((fieldId) => {
        const field   = document.getElementById(fieldId),
              wrapper = field.querySelector(':scope > .neo-input-wrapper'),
              inputs  = [...field.querySelectorAll('.neo-textfield-input')],
              outline = el => {
                  if (!el) return null;
                  const s = getComputedStyle(el);
                  return {
                      cls  : el.className,
                      color: s.outlineColor,
                      style: s.outlineStyle,
                      width: s.outlineWidth
                  };
              };

        return {
            hasFocus: field.classList.contains('neo-focus'),
            wrapper : outline(wrapper),
            inputs  : inputs.map(outline)
        };
    }, id);
}

test.describe('Neo.form.field.Text focus outline ownership', () => {
    test.beforeEach(async ({page}) => {
        rootIds = [];
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
    });

    test.afterEach(async ({page}) => {
        for (const id of rootIds.reverse()) {
            await page.evaluate(async (targetId) => {
                await Neo.worker.App.destroyNeoInstance(targetId);
            }, id);
        }
        rootIds = [];
    });

    test('wrapped TextField paints the active focus outline only on .neo-input-wrapper', async ({page}) => {
        const id    = await mountField(page, {clearable: true, value: 'Wrapped value'}),
              field = page.locator(`#${id}`),
              input = field.locator('.neo-textfield-input');

        await input.focus();
        await expect(field).toHaveClass(/neo-focus/);

        await expect.poll(async () => (await readOutlines(page, id)).wrapper).toMatchObject({
            color: 'rgb(217, 119, 6)',
            style: 'solid',
            width: '2px'
        });

        const state = await readOutlines(page, id);

        expect(state.inputs).toHaveLength(1);
        expect(state.inputs[0].style).toBe('none');
    });

    test('wrapped ComboBox with typeAhead keeps all inner inputs outline-free on focus', async ({page}) => {
        const id = await mountField(page, {
            clearable    : true,
            importPath   : '../form/field/ComboBox.mjs',
            labelPosition: 'top',
            ntype        : 'combobox',
            store        : {
                data       : [{id: 'a', name: 'Alpha'}, {id: 'b', name: 'Beta'}],
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
            },
            typeAhead    : true
        });

        const field = page.locator(`#${id}`),
              input = field.locator('input.neo-textfield-input:not(.neo-typeahead-input)');

        await input.focus();
        await expect(field).toHaveClass(/neo-focus/);

        await expect.poll(async () => (await readOutlines(page, id)).wrapper).toMatchObject({
            color: 'rgb(217, 119, 6)',
            style: 'solid',
            width: '2px'
        });

        const state = await readOutlines(page, id);

        expect(state.inputs.length).toBeGreaterThanOrEqual(2);
        for (const inner of state.inputs) {
            expect(inner.style).toBe('none');
        }
    });

    test('bare TextField without .neo-input-wrapper still paints the active focus outline on the input', async ({page}) => {
        const id    = await mountField(page, {clearable: false, triggers: [], value: 'Bare value'}),
              field = page.locator(`#${id}`),
              input = field.locator('.neo-textfield-input');

        await input.focus();
        await expect(field).toHaveClass(/neo-focus/);

        const state = await readOutlines(page, id);

        expect(state.wrapper).toBeNull();
        expect(state.inputs).toHaveLength(1);
        expect(state.inputs[0].style).toBe('solid');
        expect(state.inputs[0].width).toBe('2px');
        expect(state.inputs[0].color).toBe('rgb(217, 119, 6)');
    });

    test('resting .neo-input-wrapper carries valid outline CSS without nesting the active shorthand variable', async ({page}) => {
        const id = await mountField(page, {
            clearable: true,
            style    : {
                '--neo-textfield-border-radius' : '8px',
                '--neo-textfield-outline-active': activeOutline,
                margin                          : '16px'
            },
            value    : 'Resting'
        });

        const state = await readOutlines(page, id);

        expect(state.hasFocus).toBe(false);
        expect(state.wrapper.style).toBe('none');

        const invalidWrapperOutlineRules = await page.evaluate(() => {
            const hits = [];

            const walk = rules => {
                for (const rule of rules || []) {
                    if (rule.cssText?.includes('0 solid var(--neo-textfield-outline-active)')) {
                        hits.push(rule.cssText);
                    }
                    if (rule.cssRules?.length) {
                        walk(rule.cssRules);
                    }
                }
            };

            for (const sheet of document.styleSheets) {
                try {
                    walk(sheet.cssRules);
                } catch {
                    // Cross-origin sheets are skipped.
                }
            }

            return hits;
        });

        expect(invalidWrapperOutlineRules).toEqual([]);
    });
});
