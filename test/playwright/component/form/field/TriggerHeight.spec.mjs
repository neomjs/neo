import {test, expect} from '@playwright/test';

let rootIds = [];

/**
 * @summary Mounts a Neo component blueprint inside `#component-test-viewport` for geometry inspection.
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
            labelText : 'Field label',
            labelWidth: 90,
            style     : {margin: '12px'},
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
 * @summary Reads outer, inner-wrapper, input, label, and trigger DOM geometry for a mounted field.
 * @param {import('@playwright/test').Page} page
 * @param {String} id
 * @returns {Promise<Object>}
 */
async function readFieldGeometry(page, id) {
    return page.evaluate((fieldId) => {
        const field        = document.getElementById(fieldId),
              wrapper      = field.querySelector(':scope > .neo-input-wrapper') || field.querySelector('.neo-input-wrapper'),
              input        = field.querySelector('.neo-textfield-input'),
              label        = field.querySelector('.neo-textfield-label'),
              labelWrapper = field.querySelector(':scope > .neo-label-wrapper'),
              triggers     = [...field.querySelectorAll('.neo-field-trigger')],
              spins        = [...field.querySelectorAll('.neo-spin-button')],
              boxOf        = el => {
                  if (!el) return null;
                  const r = el.getBoundingClientRect(),
                        s = getComputedStyle(el);
                  return {
                      x           : r.x,
                      y           : r.y,
                      width       : r.width,
                      height      : r.height,
                      clientHeight: el.clientHeight,
                      borderTop   : parseFloat(s.borderTopWidth)    || 0,
                      borderBottom: parseFloat(s.borderBottomWidth) || 0,
                      borderLeft  : parseFloat(s.borderLeftWidth)   || 0,
                      borderRight : parseFloat(s.borderRightWidth)  || 0,
                      bg          : s.backgroundColor
                  };
              };

        return {
            field       : boxOf(field),
            wrapper     : boxOf(wrapper),
            input       : boxOf(input),
            label       : boxOf(label),
            labelWrapper: boxOf(labelWrapper),
            triggers    : triggers.map(el => ({
                cls   : el.className,
                ...boxOf(el),
                before: (() => {
                    const b = getComputedStyle(el, '::before');
                    return {lineHeight: b.lineHeight, fontSize: b.fontSize};
                })()
            })),
            spins       : spins.map(el => ({cls: el.className, ...boxOf(el)}))
        };
    }, id);
}

test.describe('Neo.form.field trigger and input-box height stretching (#22505)', () => {
    test.beforeEach(async ({page}) => {
        rootIds = [];
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
    });

    test.afterEach(async ({page}) => {
        for (const id of rootIds.reverse()) {
            await page.evaluate(async ( targetId ) => {
                await Neo.worker.App.destroyNeoInstance(targetId);
            }, id);
        }
        rootIds = [];
    });

    for (const labelPosition of ['left', 'right', 'top', 'bottom', 'inline']) {
        test(`stretches start/end triggers and input box to explicit taller height (${labelPosition})`, async ({page}) => {
            const targetHeight = (labelPosition === 'top' || labelPosition === 'bottom') ? 76 : 52,
                  id           = await mountField(page, {
                      clearable: true,
                      height   : targetHeight,
                      labelPosition,
                      triggers : [{ntype: 'trigger', align: 'start', iconCls: 'fa fa-magnifying-glass', type: 'lead'}],
                      value    : 'Taller value'
                  });

            const field = page.locator(`#${id}`);
            await expect(field.locator('.neo-trigger-clear')).toBeVisible();

            const g = await readFieldGeometry(page, id);

            expect(g.field.height).toBeCloseTo(targetHeight, 0);
            expect(g.wrapper).not.toBeNull();

            if (labelPosition === 'left' || labelPosition === 'right' || labelPosition === 'inline') {
                expect(g.wrapper.height).toBeCloseTo(targetHeight, 0);
            } else {
                expect(g.wrapper.height).toBeGreaterThanOrEqual(46);
            }

            if (labelPosition === 'left' || labelPosition === 'right') {
                const labelMidY   = g.label.y + g.label.height / 2,
                      wrapperMidY = g.wrapper.y + g.wrapper.height / 2;
                expect(Math.abs(labelMidY - wrapperMidY)).toBeLessThan(2);
            }

            if (labelPosition === 'inline') {
                expect(g.labelWrapper).not.toBeNull();
                expect(g.labelWrapper.height).toBeCloseTo(targetHeight, 0);
            }

            expect(g.input.height).toBeCloseTo(g.wrapper.clientHeight, 0);
            expect(g.triggers).toHaveLength(2);

            for (const trigger of g.triggers) {
                expect(trigger.height).toBeCloseTo(g.wrapper.clientHeight, 0);
                const wrapperInnerTop    = g.wrapper.y + g.wrapper.borderTop,
                      wrapperInnerBottom = g.wrapper.y + g.wrapper.height - g.wrapper.borderBottom;
                expect(Math.abs(trigger.y - wrapperInnerTop)).toBeLessThan(1);
                expect(Math.abs((trigger.y + trigger.height) - wrapperInnerBottom)).toBeLessThan(1);
            }

            // Hover fill covers the full stretched trigger box
            const clearTrigger = field.locator('.neo-trigger-clear');
            await clearTrigger.hover();
            const hovered = await readFieldGeometry(page, id),
                  clearG  = hovered.triggers.find(t => t.cls.includes('neo-trigger-clear'));
            expect(clearG.height).toBeCloseTo(hovered.wrapper.clientHeight, 0);
            expect(clearG.bg).not.toBe('rgba(0, 0, 0, 0)');
        });

        test(`stretches direct triggerless input to explicit taller height (${labelPosition})`, async ({page}) => {
            const targetHeight = (labelPosition === 'top' || labelPosition === 'bottom') ? 76 : 52,
                  id           = await mountField(page, {
                      clearable: false,
                      height   : targetHeight,
                      labelPosition,
                      value    : 'Plain input'
                  });

            await expect(page.locator(`#${id} input`)).toBeVisible();
            const g = await readFieldGeometry(page, id);

            expect(g.wrapper).toBeNull();
            expect(g.field.height).toBeCloseTo(targetHeight, 0);

            if (labelPosition === 'left' || labelPosition === 'right' || labelPosition === 'inline') {
                expect(g.input.height).toBeCloseTo(targetHeight, 0);
            } else {
                expect(g.input.height).toBeGreaterThanOrEqual(46);
            }
        });
    }

    test('stretches NumberField 50%/50% spin buttons, ComboBox, PickerField, and flex-stretched TextField triggers', async ({page}) => {
        const numId = await mountField(page, {
            importPath   : '../form/field/Number.mjs',
            ntype        : 'numberfield',
            clearable    : true,
            height       : 58,
            labelPosition: 'left',
            value        : 42
        });
        const numTopDefaultId = await mountField(page, {
            importPath   : '../form/field/Number.mjs',
            ntype        : 'numberfield',
            clearable    : true,
            labelPosition: 'top',
            value        : 7
        });
        const comboId = await mountField(page, {
            importPath   : '../form/field/ComboBox.mjs',
            ntype        : 'combobox',
            height       : 50,
            labelPosition: 'left',
            store        : {data: [{id: '1', name: 'Alpha'}]},
            value        : '1'
        });
        const pickerId = await mountField(page, {
            importPath   : '../form/field/Picker.mjs',
            ntype        : 'pickerfield',
            height       : 50,
            labelPosition: 'inline',
            value        : 'Picked'
        });

        // Flex-stretched TextField inside a fixed-height hbox container with align: 'stretch'
        const hostRes = await page.evaluate(async () => {
            const res = await Neo.worker.App.createNeoInstance({
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                parentId  : 'component-test-viewport',
                flex      : 'none',
                height    : 64,
                width     : 320,
                layout    : {ntype: 'hbox', align: 'stretch'},
                items     : [{
                    ntype    : 'textfield',
                    clearable: true,
                    flex     : 1,
                    hideLabel: true,
                    style    : {margin: 0},
                    value    : 'Flex stretched'
                }]
            });
            return res;
        });
        expect(hostRes.success).toBe(true);
        rootIds.push(hostRes.id);
        const flexFieldId = await page.locator(`#${hostRes.id} .neo-textfield`).getAttribute('id');

        const numG = await readFieldGeometry(page, numId);
        expect(numG.wrapper.height).toBeCloseTo(58, 0);
        for (const trigger of numG.triggers) {
            expect(trigger.height).toBeCloseTo(numG.wrapper.clientHeight, 0);
        }
        expect(numG.spins).toHaveLength(2);
        const [upSpin, downSpin] = numG.spins;
        expect(upSpin.height + downSpin.height).toBeCloseTo(numG.wrapper.clientHeight, 0);
        expect(Math.abs(upSpin.height - numG.wrapper.clientHeight / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(downSpin.height - numG.wrapper.clientHeight / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs((downSpin.y + downSpin.height) - (numG.wrapper.y + numG.wrapper.height - numG.wrapper.borderBottom))).toBeLessThan(1);

        const numTopDefaultG = await readFieldGeometry(page, numTopDefaultId);
        expect(numTopDefaultG.wrapper.height).toBeCloseTo(32, 0);
        expect(numTopDefaultG.wrapper.clientHeight).toBeCloseTo(30, 0);
        expect(numTopDefaultG.spins).toHaveLength(2);
        expect(numTopDefaultG.spins[0].height + numTopDefaultG.spins[1].height).toBeCloseTo(numTopDefaultG.wrapper.clientHeight, 0);
        expect(numTopDefaultG.spins[0].height).toBeGreaterThanOrEqual(11);
        expect(numTopDefaultG.spins[1].height).toBeGreaterThanOrEqual(11);

        for (const targetId of [comboId, pickerId, flexFieldId]) {
            const g = await readFieldGeometry(page, targetId);
            expect(g.triggers.length).toBeGreaterThan(0);
            for (const trigger of g.triggers) {
                expect(trigger.height).toBeCloseTo(g.wrapper.clientHeight, 0);
            }
        }
    });

    test('preserves default heights, in-flow counter/error rows, and Material asymmetric focus-border geometry', async ({page}) => {
        const defaultLeftId   = await mountField(page, {labelPosition: 'left', value: 'Default'}),
              defaultBottomId = await mountField(page, {labelPosition: 'bottom', value: 'Bottom'}),
              chipId          = await mountField(page, {
                  importPath: '../form/field/Chip.mjs',
                  ntype     : 'chipfield',
                  labelText : 'Tags'
              }),
              gridInlineId    = await mountField(page, {
                  clearable         : true,
                  error             : 'Check value',
                  height            : 96,
                  labelPosition     : 'inline',
                  maxLength         : 40,
                  showCharacterCount: true,
                  value             : 'Counted'
              }),
              materialSimId   = await mountField(page, {
                  clearable    : true,
                  labelPosition: 'left',
                  style        : {
                      margin                                      : '12px',
                      '--neo-textfield-input-height'              : '56px',
                      '--neo-textfield-border-top-width'          : '0px',
                      '--neo-textfield-border-bottom-width'       : '1px',
                      '--neo-textfield-border-bottom-width-active': '2px',
                      height                                      : '56px'
                  },
                  value        : 'Material control'
              });

        const defLeft   = await readFieldGeometry(page, defaultLeftId),
              defBottom = await readFieldGeometry(page, defaultBottomId),
              chipG     = await readFieldGeometry(page, chipId);

        expect(defLeft.field.height).toBeCloseTo(32, 0);
        expect(defLeft.wrapper.clientHeight).toBeCloseTo(30, 0);
        expect(defLeft.triggers[0].height).toBeCloseTo(30, 0);

        // ChipField preserves its 36px padded wrapper height rather than clamping to 32px
        expect(chipG.wrapper.height).toBeCloseTo(36, 0);

        // Bottom-labelled default field contains both its 32px outer input wrapper and its bottom label without clipping
        expect(defBottom.wrapper.height).toBeCloseTo(32, 0);
        expect(defBottom.triggers[0].height).toBeCloseTo(defBottom.wrapper.clientHeight, 0);
        expect(defBottom.field.height).toBeGreaterThanOrEqual(defBottom.wrapper.height + defBottom.label.height);

        // Grid inline field with counter + error keeps labelWrapper and trigger confined to the 1fr input row
        await page.evaluate(id => Neo.worker.App.setConfigs({id, clean: false, error: 'Check value'}), gridInlineId);
        const counter = page.locator(`#${gridInlineId} .neo-textfield-character-count`);
        await expect(counter).toBeVisible();
        const gridG      = await readFieldGeometry(page, gridInlineId),
              counterBox = await counter.boundingBox();
        expect(gridG.labelWrapper.height).toBeCloseTo(gridG.wrapper.height, 0);
        expect(gridG.triggers[0].height).toBeCloseTo(gridG.wrapper.clientHeight, 0);
        expect(counterBox.y).toBeGreaterThanOrEqual(gridG.wrapper.y + gridG.wrapper.height - 1);

        // Material-style 56px outer box: 55px inner unfocused -> 54px inner focused (2px bottom border)
        const matUnfocused = await readFieldGeometry(page, materialSimId);
        expect(matUnfocused.wrapper.height).toBeCloseTo(56, 0);
        expect(matUnfocused.wrapper.clientHeight).toBeCloseTo(55, 0);
        expect(matUnfocused.triggers[0].height).toBeCloseTo(55, 0);

        await page.locator(`#${materialSimId} input`).focus();
        await expect(page.locator(`#${materialSimId}`)).toHaveClass(/neo-focus/);
        const matFocused = await readFieldGeometry(page, materialSimId);
        expect(matFocused.wrapper.height).toBeCloseTo(56, 0);
        expect(matFocused.wrapper.clientHeight).toBeCloseTo(54, 0);
        expect(matFocused.triggers[0].height).toBeCloseTo(54, 0);
    });

    test('gives every trigger segment the theme\'s trigger width: 24 px by default, 48 px where a theme sets it', async ({page}) => {
        const
            dateField = style => mountField(page, {importPath: '../form/field/Date.mjs', ntype: 'datefield', style, value: '2026-12-02'}),
            defaultId = await dateField({margin: '12px'}),
            wideId    = await dateField({margin: '12px', '--neo-trigger-width': '48px'}),
            numberId  = await mountField(page, {importPath: '../form/field/Number.mjs', ntype: 'numberfield', clearable: true, value: 7});

        await expect(page.locator(`#${defaultId} .neo-trigger-clear`)).toBeVisible();

        for (const [id, width] of [[defaultId, 24], [wideId, 48]]) {
            const {triggers} = await readFieldGeometry(page, id);

            expect(triggers).toHaveLength(2);
            triggers.forEach(t => expect(t.width).toBeCloseTo(width, 0))
        }

        // The spinner's buttons fill their segment
        const num = await readFieldGeometry(page, numberId);

        num.spins.forEach(s => expect(s.width).toBeCloseTo(num.triggers.find(t => t.cls.includes('neo-spin-buttons')).width, 0))
    });

    // Material's theme sheets do not load in this harness, so its row geometry comes in as the variables they set
    for (const [geometry, style] of [
        ['Neo', {margin: '12px'}],
        ['Material', {
            margin                                      : '12px',
            '--neo-chipfield-flow-padding-block'        : '12px',
            '--neo-chipfield-flow-padding-inline'       : '12px',
            '--neo-chipfield-input-min-height'          : '30px',
            '--neo-textfield-border-bottom-width'       : '1px',
            '--neo-textfield-border-bottom-width-active': '2px',
            '--neo-textfield-border-top-width'          : '0px',
            '--neo-textfield-input-height'              : '56px'
        }]
    ]) {
        test(`docks the ChipField trigger strip in its first row: the whole field at one row, closed below once chips wrap (${geometry})`, async ({page}) => {
            const
                store     = {data: Array.from({length: 8}, (_, i) => ({id: String(i + 1), name: `Tag ${i + 1}`}))},
                // Wide enough that one chip and the input share a row beside Material's 48 px triggers
                chipField = value => mountField(page, {importPath: '../form/field/Chip.mjs', ntype: 'chipfield', labelText: 'Tags', store, style, value, width: 420}),
                emptyId   = await chipField([]),
                oneId     = await chipField(['1']),
                wrapId    = await chipField(['1', '2', '3', '4', '5', '6', '7', '8']),
                inner     = g => ({
                    bottom: g.wrapper.y + g.wrapper.height - g.wrapper.borderBottom,
                    right : g.wrapper.x + g.wrapper.width  - g.wrapper.borderRight,
                    top   : g.wrapper.y + g.wrapper.borderTop
                }),
                shown     = g => g.triggers.filter(t => t.width > 1);

            // One row, with or without a chip: the strip spans the field as in every field. With a chip, its edge lies
            // under the field's own border, where the wrapper's clip hides it
            for (const id of [emptyId, oneId]) {
                const g = await readFieldGeometry(page, id);

                for (const t of shown(g)) {
                    expect(Math.abs(t.y - inner(g).top)).toBeLessThan(1);
                    expect(Math.abs((t.y + t.height - t.borderBottom) - inner(g).bottom)).toBeLessThanOrEqual(1)
                }
            }

            const
                one   = await readFieldGeometry(page, oneId),
                wrap  = await readFieldGeometry(page, wrapId),
                strip = shown(wrap),
                chip  = await page.evaluate(id => {
                    const r = document.querySelector(`#${id} .neo-chip-field-values > *`).getBoundingClientRect();
                    return {height: r.height, y: r.y}
                }, wrapId);

            // The control arm: the chips did wrap
            expect(wrap.wrapper.height).toBeGreaterThan(one.wrapper.height * 1.5);
            expect(strip).toHaveLength(2);

            // Wrapped, the strip keeps the box of one row: flush with the field's top and end, its segments meeting,
            // closed below by an edge, and its glyphs on the first chip line
            strip.forEach((t, i) => {
                expect(Math.abs(t.y - inner(wrap).top)).toBeLessThan(1);
                expect(t.height).toBeCloseTo(shown(one)[i].height, 0);
                expect(t.borderBottom).toBeGreaterThan(0);
                expect(t.y + t.height).toBeLessThan(inner(wrap).bottom - 10);
                expect(Math.abs((t.y + (t.height - t.borderBottom) / 2) - (chip.y + chip.height / 2))).toBeLessThanOrEqual(1)
            });

            expect(Math.abs(strip[0].x + strip[0].width - strip[1].x)).toBeLessThan(1);
            expect(Math.abs(strip[1].x + strip[1].width - inner(wrap).right)).toBeLessThan(1);

            // Focus may thicken the field's bottom border; the strip and its glyphs stay where they are
            await page.locator(`#${wrapId} input`).focus();
            await expect(page.locator(`#${wrapId}`)).toHaveClass(/neo-focus/);

            shown(await readFieldGeometry(page, wrapId)).forEach((t, i) => {
                expect(t.y).toBeCloseTo(strip[i].y, 0);
                expect(t.height).toBeCloseTo(strip[i].height, 0)
            })
        });
    }

    test('docks a TextArea trigger strip in its first row, beside the first line, closed below', async ({page}) => {
        const
            id    = await mountField(page, {
                importPath   : '../form/field/TextArea.mjs',
                ntype        : 'textarea',
                clearable    : true,
                height       : 104,
                labelPosition: 'left',
                value        : 'Multi-line\ncontent\nthird line'
            }),
            token = await page.evaluate(fieldId => {
                const field = document.getElementById(fieldId),
                      probe = document.createElement('div');

                probe.style.height   = 'var(--neo-textfield-input-height)';
                probe.style.position = 'absolute';
                field.appendChild(probe);

                const value = parseFloat(getComputedStyle(probe).height);

                probe.remove();
                return value
            }, id);

        await expect(page.locator(`#${id} .neo-trigger-clear`)).toBeVisible();

        const
            g    = await readFieldGeometry(page, id),
            t    = g.triggers.at(-1),
            line = await page.evaluate(fieldId => {
                const area = document.querySelector(`#${fieldId} textarea`),
                      s    = getComputedStyle(area);
                return area.getBoundingClientRect().y + parseFloat(s.borderTopWidth) + parseFloat(s.paddingTop) + parseFloat(s.lineHeight) / 2
            }, id);

        // One row's box below the field's top edge, then the edge that closes it
        expect(t.height - t.borderBottom).toBeCloseTo(token - g.wrapper.borderTop - g.wrapper.borderBottom, 0);
        expect(Math.abs(t.y - (g.wrapper.y + g.wrapper.borderTop))).toBeLessThan(1);
        expect(t.borderBottom).toBeGreaterThan(0);
        expect(t.y + t.height).toBeLessThan(g.wrapper.y + g.wrapper.height - token);
        expect(Math.abs(t.x + t.width - (g.wrapper.x + g.wrapper.width - g.wrapper.borderRight))).toBeLessThan(1);

        // The first line of text sits beside the strip
        expect(Math.abs((t.y + (t.height - t.borderBottom) / 2) - line)).toBeLessThanOrEqual(1.5)
    });

    for (const labelPosition of ['top', 'bottom']) {
        test(`grows a ${labelPosition}-labelled ChipField's wrapper around chips that wrap, clear of its label (#22685)`, async ({page}) => {
            const
                store = {data: Array.from({length: 8}, (_, i) => ({id: String(i + 1), name: `Tag ${i + 1}`}))},
                id    = await mountField(page, {
                    importPath: '../form/field/Chip.mjs',
                    ntype     : 'chipfield',
                    labelPosition,
                    labelText : 'Tags',
                    store,
                    value     : ['1', '2', '3', '4', '5', '6', '7', '8']
                }),
                g     = await readFieldGeometry(page, id),
                flow  = await page.evaluate(fieldId => {
                    const r = document.querySelector(`#${fieldId} .neo-chipfield-flow`).getBoundingClientRect();
                    return {bottom: r.bottom, top: r.top}
                }, id);

            // The wrapper holds the wrapped chips and the input
            expect(flow.top).toBeGreaterThanOrEqual(g.wrapper.y - 0.5);
            expect(flow.bottom).toBeLessThanOrEqual(g.wrapper.y + g.wrapper.height + 0.5);

            // The label keeps its own row instead of lying under the chips
            if (labelPosition === 'top') {
                expect(g.label.y + g.label.height).toBeLessThanOrEqual(g.wrapper.y + 0.5)
            } else {
                expect(g.label.y).toBeGreaterThanOrEqual(g.wrapper.y + g.wrapper.height - 0.5)
            }

            // One row: the wrapper takes the padded height a left-labelled chip field already has
            const
                rowId  = await mountField(page, {importPath: '../form/field/Chip.mjs', ntype: 'chipfield', labelPosition, labelText: 'Tags', store}),
                leftId = await mountField(page, {importPath: '../form/field/Chip.mjs', ntype: 'chipfield', labelText: 'Tags', store});

            expect((await readFieldGeometry(page, rowId)).wrapper.height).toBeCloseTo((await readFieldGeometry(page, leftId)).wrapper.height, 0)
        });
    }

    test('theme-equality stage cells disable vbox flex-1 vertical stretching', async ({page}) => {
        await page.goto('/test/playwright/component/apps/theme-equality/index.html');
        await page.waitForSelector('#theme-equality-viewport[data-ready="true"]', {timeout: 30000});

        const stageMetrics = await page.evaluate(() => {
            const tfInline = document.querySelector('#eq-cell-textfield-inline .neo-textfield'),
                  btnCell  = document.querySelector('#eq-cell-button-default'),
                  btn      = btnCell.querySelector('.neo-button');

            return {
                tfInlineFlex : tfInline.style.flex,
                btnFlex      : btn.style.flex,
                btnCellHeight: btnCell.getBoundingClientRect().height,
                btnHeight    : btn.getBoundingClientRect().height
            };
        });

        expect(stageMetrics.tfInlineFlex).toBe('0 0 auto');
        expect(stageMetrics.btnFlex).toBe('0 0 auto');
        expect(stageMetrics.btnCellHeight).toBeGreaterThanOrEqual(160);
        expect(stageMetrics.btnHeight).toBeLessThan(60);
    });

    for (const labelPosition of ['top', 'bottom']) {
        test(`keeps ${labelPosition}-labelled sibling inputs at normal height when a grid neighbor shows an in-flow validation error (#24023)`, async ({page}) => {
            const grid = await page.evaluate(() => Neo.worker.App.createNeoInstance({
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                parentId  : 'component-test-viewport',
                flex      : 'none',
                layout    : {ntype: 'grid'},
                style     : {
                    gap                : '12px 16px',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    padding            : '16px',
                    width              : '520px'
                }
            }));

            expect(grid.success).toBe(true);
            rootIds.push(grid.id);

            const requiredId = await mountField(page, {
                clearable: false,
                labelPosition,
                labelText: 'Name',
                parentId : grid.id,
                required : true,
                style    : {},
                width    : null
            });

            const optionalId = await mountField(page, {
                clearable: false,
                labelPosition,
                labelText: 'Tax ID',
                parentId : grid.id,
                style    : {},
                width    : null
            });

            const wrappedId = await mountField(page, {
                clearable: true,
                labelPosition,
                labelText: 'Reference',
                parentId : grid.id,
                style    : {},
                value    : 'REF-42',
                width    : null
            });

            const wrappedReqId = await mountField(page, labelPosition === 'top' ? {
                importPath   : '../form/field/Select.mjs',
                ntype        : 'selectfield',
                labelPosition: 'top',
                labelText    : 'Country',
                parentId     : grid.id,
                required     : true,
                store        : {data: [{id: 'SI', name: 'Slovenia'}]},
                style        : {},
                width        : null
            } : {
                clearable: true,
                labelPosition,
                labelText: 'Code',
                parentId : grid.id,
                required : true,
                style    : {},
                width    : null
            });

            const beforeOptional = await readFieldGeometry(page, optionalId),
                  beforeWrapped  = await readFieldGeometry(page, wrappedId),
                  beforeRequired = await readFieldGeometry(page, requiredId);

            await page.evaluate(async ([id1, id2]) => {
                await Neo.worker.App.setConfigs({id: id1, clean: false, error: 'Required'});
                await Neo.worker.App.setConfigs({id: id2, clean: false, error: 'Required'});
            }, [requiredId, wrappedReqId]);

            const req2ErrorSelector = labelPosition === 'top' ? `#${wrappedReqId} .neo-selectfield-error` : `#${wrappedReqId} .neo-textfield-error`;

            await expect(page.locator(`#${requiredId} .neo-textfield-error`)).toBeVisible();
            await expect(page.locator(req2ErrorSelector)).toBeVisible();

            const afterRequired = await readFieldGeometry(page, requiredId),
                  afterOptional = await readFieldGeometry(page, optionalId),
                  afterWrapped  = await readFieldGeometry(page, wrappedId);

            // Errored fields grow to host their in-flow validation message
            expect(afterRequired.field.height).toBeGreaterThan(beforeRequired.field.height + 10);

            // Valid neighbors in the same CSS Grid rows keep their normal input & wrapper heights
            expect(afterOptional.input.height).toBeCloseTo(beforeOptional.input.height, 0);
            expect(afterOptional.field.height).toBeCloseTo(beforeOptional.field.height, 0);
            expect(afterWrapped.wrapper.height).toBeCloseTo(beforeWrapped.wrapper.height, 0);
            expect(afterWrapped.input.height).toBeCloseTo(beforeWrapped.input.height, 0);
            expect(afterWrapped.field.height).toBeCloseTo(beforeWrapped.field.height, 0);
        });

        test(`preserves explicit HBox align: 'stretch' fill for ${labelPosition}-labelled fields with no validation message (#24023)`, async ({page}) => {
            const host = await page.evaluate(() => Neo.worker.App.createNeoInstance({
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                parentId  : 'component-test-viewport',
                flex      : 'none',
                height    : 96,
                width     : 480,
                layout    : {ntype: 'hbox', align: 'stretch', gap: '12px'}
            }));

            expect(host.success).toBe(true);
            rootIds.push(host.id);

            const stretchedId = await mountField(page, {
                clearable: true,
                flex     : 1,
                labelPosition,
                labelText: 'Stretched',
                parentId : host.id,
                style    : {margin: 0},
                value    : 'Fill height',
                width    : null
            });

            const fixedId = await mountField(page, {
                clearable: true,
                flex     : 1,
                height   : 72,
                labelPosition,
                labelText: 'Fixed',
                parentId : host.id,
                style    : {margin: 0},
                value    : 'Configured height',
                width    : null
            });

            await expect(page.locator(`#${stretchedId} .neo-trigger-clear`)).toBeVisible();
            await expect(page.locator(`#${fixedId} .neo-trigger-clear`)).toBeVisible();

            const stretched = await readFieldGeometry(page, stretchedId),
                  fixed     = await readFieldGeometry(page, fixedId);

            // Unconfigured field fills the explicit 96px align: 'stretch' HBox; triggers span wrapper height
            expect(stretched.field.height).toBeCloseTo(96, 0);
            expect(stretched.wrapper.height).toBeGreaterThanOrEqual(70);
            expect(stretched.triggers[0].height).toBeCloseTo(stretched.wrapper.clientHeight, 0);

            // Explicit child height stays respected inside the same HBox
            expect(fixed.field.height).toBeCloseTo(72, 0);
            expect(fixed.wrapper.height).toBeGreaterThanOrEqual(46);
            expect(fixed.triggers[0].height).toBeCloseTo(fixed.wrapper.clientHeight, 0);
        });
    }
});
