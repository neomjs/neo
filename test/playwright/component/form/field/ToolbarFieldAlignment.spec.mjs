import {test, expect} from '@playwright/test';

let rootIds = [];

/**
 * @summary Mounts a Neo component blueprint inside `#component-test-viewport`.
 * @param {import('@playwright/test').Page} page
 * @param {Object} config
 * @returns {Promise<String>} Created component id.
 */
async function mount(page, config) {
    const result = await page.evaluate(cfg => Neo.worker.App.createNeoInstance({
        parentId: 'component-test-viewport',
        flex    : 'none',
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
 * @summary Preloads component modules used across the alignment matrix.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
async function preloadModules(page) {
    await page.evaluate(async () => {
        for (const modulePath of [
            '../container/Base.mjs',
            '../toolbar/Base.mjs',
            '../button/Base.mjs',
            '../form/field/Text.mjs',
            '../form/field/Select.mjs',
            '../form/field/CheckBox.mjs'
        ]) {
            await Neo.worker.App.loadModule({path: modulePath})
        }
    })
}

test.describe('Toolbar and form field height and top-label alignment (#25410)', () => {
    test.afterEach(async ({page}) => {
        for (const id of rootIds.reverse()) {
            await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id)
        }
        rootIds = []
    });

    for (const theme of ['neo-theme-blue-slate-light', 'neo-theme-blue-slate-dark']) {
        test(`aligns Button, Text, Select, and CheckBox across Toolbar and Form rows at compact/default/comfortable density (${theme})`, async ({page}) => {
            await page.route('**/empty-viewport/neo-config.json', async route => {
                const response = await route.fetch();
                await route.fulfill({json: {...await response.json(), themes: [theme]}})
            });

            await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
            await page.waitForSelector('#component-test-viewport', {state: 'attached'});
            await preloadModules(page);

            const makeRowItems = prefix => ([
                {ntype: 'button',        id: `${prefix}-btn`,            text: 'Action'},
                {ntype: 'textfield',     id: `${prefix}-text-top`,       labelPosition: 'top', labelText: 'Search', value: 'Query', width: 150},
                {ntype: 'selectfield',   id: `${prefix}-select-top`,     labelPosition: 'top', labelText: 'Status', options: ['Open', 'Closed'], value: 'Open', width: 140},
                {ntype: 'textfield',     id: `${prefix}-text-unlabeled`, hideLabel: true, value: 'Alpha', width: 140},
                {ntype: 'checkboxfield', id: `${prefix}-checkbox`,       labelPosition: 'top', labelText: 'Active', valueLabel: 'Enabled', checked: true, width: 110}
            ]);

            const densities = [
                {key: 'compact',     cls: ['neo-density-compact'],     expectedHeight: 26},
                {key: 'default',     cls: [],                          expectedHeight: 32},
                {key: 'comfortable', cls: ['neo-density-comfortable'], expectedHeight: 44}
            ];

            await mount(page, {
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                theme,
                layout    : {ntype: 'vbox', align: 'stretch', gap: '12px'},
                width     : 960,
                items     : densities.map(d => ({
                    ntype : 'container',
                    cls   : [...d.cls],
                    flex  : 'none',
                    layout: {ntype: 'vbox', align: 'stretch', gap: '8px'},
                    items : [
                        {
                            ntype: 'toolbar',
                            id   : `tb-${d.key}`,
                            flex : 'none',
                            items: makeRowItems(`tb-${d.key}`)
                        },
                        {
                            ntype : 'container',
                            id    : `fm-${d.key}`,
                            flex  : 'none',
                            layout: {ntype: 'hbox', align: 'end'},
                            style : {gap: '12px'},
                            items : makeRowItems(`fm-${d.key}`)
                        }
                    ]
                }))
            });

            await page.waitForSelector('#fm-comfortable-checkbox .neo-checkbox-icon', {state: 'visible'});
            await page.evaluate(() => document.fonts.ready);

            const measurements = await page.evaluate(densityList => {
                const box = el => {
                    const r = el.getBoundingClientRect();
                    return {top: r.top, bottom: r.bottom, height: r.height, midY: r.top + r.height / 2}
                };

                const results = [];

                for (const kind of ['tb', 'fm']) {
                    for (const {key, expectedHeight} of densityList) {
                        const prefix = `${kind}-${key}`;

                        results.push({
                            row         : `${kind}:${key}`,
                            expectedHeight,
                            btn         : box(document.getElementById(`${prefix}-btn`)),
                            textTop     : box(document.querySelector(`#${prefix}-text-top .neo-input-wrapper`)),
                            selectTop   : box(document.querySelector(`#${prefix}-select-top .neo-selectfield-input`)),
                            textUnlab   : box(document.querySelector(`#${prefix}-text-unlabeled .neo-input-wrapper`)),
                            cbIcon      : box(document.querySelector(`#${prefix}-checkbox .neo-checkbox-icon`)),
                            cbValueLabel: box(document.querySelector(`#${prefix}-checkbox .neo-checkbox-value-label`)),
                            textLabel   : box(document.querySelector(`#${prefix}-text-top .neo-textfield-label`)),
                            selectLabel : box(document.querySelector(`#${prefix}-select-top .neo-selectfield-label`)),
                            cbLabel     : box(document.querySelector(`#${prefix}-checkbox > .neo-checkbox-label > .neo-checkbox-label`))
                        })
                    }
                }

                return results
            }, densities);

            for (const m of measurements) {
                for (const control of [m.btn, m.textTop, m.selectTop, m.textUnlab]) {
                    expect(Math.abs(control.height - m.expectedHeight), `${m.row} height`).toBeLessThanOrEqual(0.5);
                    expect(Math.abs(control.top    - m.btn.top),        `${m.row} top edge`).toBeLessThanOrEqual(0.5);
                    expect(Math.abs(control.bottom - m.btn.bottom),     `${m.row} bottom edge`).toBeLessThanOrEqual(0.5)
                }

                // CheckBox icon keeps its natural glyph box while centering vertically on the shared control midline
                expect(m.cbIcon.height, `${m.row} checkbox icon stays compact`).toBeLessThan(m.expectedHeight - 6);
                expect(Math.abs(m.cbIcon.midY       - m.btn.midY), `${m.row} checkbox icon midY`).toBeLessThanOrEqual(0.5);
                expect(Math.abs(m.cbValueLabel.midY - m.btn.midY), `${m.row} checkbox valueLabel midY`).toBeLessThanOrEqual(0.5);

                // Top labels share the same vertical band
                expect(Math.abs(m.selectLabel.top - m.textLabel.top), `${m.row} select label top`).toBeLessThanOrEqual(0.5);
                expect(Math.abs(m.cbLabel.top     - m.textLabel.top), `${m.row} checkbox label top`).toBeLessThanOrEqual(0.5)
            }
        })
    }

    test('keeps top-labeled wrapped and triggerless Text inputs at 32px with 0px jump on validation error', async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await preloadModules(page);

        await mount(page, {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            layout    : {ntype: 'hbox', align: 'start'},
            style     : {gap: '12px'},
            width     : 720,
            items     : [
                {ntype: 'textfield',     id: 'err-wrapped',     clearable: true,  labelPosition: 'top', labelText: 'Wrapped',     value: 'Val', width: 160},
                {ntype: 'textfield',     id: 'err-triggerless', clearable: false, labelPosition: 'top', labelText: 'Triggerless', value: 'Val', width: 160},
                {ntype: 'selectfield',   id: 'err-neighbor',    labelPosition: 'top', labelText: 'Neighbor', options: ['One', 'Two'], value: 'One', width: 150},
                {ntype: 'checkboxfield', id: 'err-checkbox',    labelPosition: 'top', labelText: 'Flag', checked: true, width: 90}
            ]
        });

        const readHeights = () => page.evaluate(() => {
            const rect = sel => document.querySelector(sel).getBoundingClientRect();
            return {
                wrapped    : rect('#err-wrapped .neo-input-wrapper'),
                triggerless: rect('#err-triggerless .neo-textfield-input'),
                neighbor   : rect('#err-neighbor .neo-selectfield-input'),
                cbIcon     : rect('#err-checkbox .neo-checkbox-icon'),
                cbLabel    : rect('#err-checkbox > .neo-checkbox-label > .neo-checkbox-label'),
                tfLabel    : rect('#err-wrapped .neo-textfield-label')
            }
        });

        const before = await readHeights();

        expect(before.wrapped.height).toBeCloseTo(32, 0);
        expect(before.triggerless.height).toBeCloseTo(32, 0);
        expect(before.neighbor.height).toBeCloseTo(32, 0);
        expect(Math.abs(before.wrapped.top     - before.neighbor.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(before.triggerless.top - before.neighbor.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(before.cbLabel.top     - before.tfLabel.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs((before.cbIcon.top + before.cbIcon.height / 2) - (before.neighbor.top + before.neighbor.height / 2))).toBeLessThanOrEqual(0.5);

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({id: 'err-wrapped',     clean: false, error: 'Required'});
            await Neo.worker.App.setConfigs({id: 'err-triggerless', clean: false, error: 'Required'})
        });

        await expect(page.locator('#err-wrapped .neo-textfield-error')).toBeVisible();
        await expect(page.locator('#err-triggerless .neo-textfield-error')).toBeVisible();

        const after = await readHeights();

        expect(Math.abs(after.wrapped.height     - before.wrapped.height)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after.triggerless.height - before.triggerless.height)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after.neighbor.height    - before.neighbor.height)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after.wrapped.top        - before.wrapped.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(after.triggerless.top    - before.triggerless.top)).toBeLessThanOrEqual(0.5)
    });

    test('aligns explicit align:end toolbars and preserves align:center for single-row toolbars', async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await preloadModules(page);

        await mount(page, {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            layout    : {ntype: 'vbox', align: 'stretch', gap: '12px'},
            width     : 760,
            items     : [
                {
                    ntype : 'toolbar',
                    id    : 'tb-explicit-end',
                    flex  : 'none',
                    layout: {ntype: 'flexbox', align: 'end', direction: 'row', pack: 'start'},
                    items : [
                        {ntype: 'button',      id: 'tb-end-btn',  text: 'Apply'},
                        {ntype: 'textfield',   id: 'tb-end-text', labelPosition: 'top', labelText: 'Filter', value: 'Row', width: 150},
                        {ntype: 'selectfield', id: 'tb-end-sel',  labelPosition: 'top', labelText: 'Type', options: ['All', 'New'], value: 'All', width: 140}
                    ]
                },
                {
                    ntype: 'toolbar',
                    id   : 'tb-single-row',
                    flex : 'none',
                    items: [
                        {ntype: 'button',        id: 'tb-sr-btn',  text: 'Go'},
                        {ntype: 'textfield',     id: 'tb-sr-text', hideLabel: true, value: 'Query', width: 150},
                        {ntype: 'selectfield',   id: 'tb-sr-sel',  hideLabel: true, options: ['All', 'New'], value: 'All', width: 140},
                        {ntype: 'checkboxfield', id: 'tb-sr-cb',   hideLabel: true, valueLabel: 'Exact', checked: true, width: 90}
                    ]
                }
            ]
        });

        const metrics = await page.evaluate(() => {
            const box = sel => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return {top: r.top, bottom: r.bottom, height: r.height, midY: r.top + r.height / 2}
            };
            return {
                endBtn        : box('#tb-end-btn'),
                endText       : box('#tb-end-text .neo-input-wrapper'),
                endSel        : box('#tb-end-sel .neo-selectfield-input'),
                singleRowAlign: getComputedStyle(document.getElementById('tb-single-row')).alignItems,
                srBtn         : box('#tb-sr-btn'),
                srText        : box('#tb-sr-text .neo-input-wrapper'),
                srSel         : box('#tb-sr-sel .neo-selectfield-input'),
                srCbIcon      : box('#tb-sr-cb .neo-checkbox-icon')
            }
        });

        expect(Math.abs(metrics.endText.bottom - metrics.endBtn.bottom)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(metrics.endSel.bottom  - metrics.endBtn.bottom)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(metrics.endText.top    - metrics.endBtn.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(metrics.endSel.top     - metrics.endBtn.top)).toBeLessThanOrEqual(0.5);

        expect(metrics.singleRowAlign).toBe('center');
        expect(Math.abs(metrics.srText.top    - metrics.srBtn.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(metrics.srSel.top     - metrics.srBtn.top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(metrics.srCbIcon.midY - metrics.srBtn.midY)).toBeLessThanOrEqual(0.5)
    });

    test('preserves intentional theme height overrides (Cyberpunk, Material) while Mnemosyne and Vega inherit base medium', async ({page}) => {
        const cases = [
            ['neo-theme-mnemosyne-light', 32],
            ['neo-theme-vega-light',      32],
            ['neo-theme-cyberpunk',       28],
            ['neo-theme-material-light',  56]
        ];

        await page.route('**/empty-viewport/neo-config.json', async route => {
            const response = await route.fetch();
            await route.fulfill({json: {...await response.json(), themes: cases.map(([t]) => t)}})
        });

        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await preloadModules(page);

        for (const [theme, expectedHeight] of cases) {
            const id = await mount(page, {
                importPath   : '../form/field/Text.mjs',
                ntype        : 'textfield',
                labelPosition: 'top',
                labelText    : theme,
                theme,
                value        : 'Sample',
                width        : 200
            });

            await expect.poll(
                () => page.locator(`#${id} .neo-input-wrapper`).evaluate(el => el.getBoundingClientRect().height),
                {message: `${theme} wrapper height`}
            ).toBeCloseTo(expectedHeight, 0)
        }
    });

    test('keeps Grid cell editors inside their row height at default and compact density', async ({page}) => {
        await page.goto('/examples/grid/cellEditing/index.html');
        await page.waitForSelector('.neo-grid-container .neo-grid-cell[data-field="item"]', {state: 'visible', timeout: 30000});

        for (const [label, compact, rowHeight] of [['default', false, 32], ['compact', true, 26]]) {
            await page.evaluate(async ({isCompact, nextRowHeight}) => {
                const gridEl = document.querySelector('.neo-grid-container');
                gridEl.classList.toggle('neo-density-compact', isCompact);
                await Neo.worker.App.setConfigs({id: gridEl.id, rowHeight: nextRowHeight})
            }, {isCompact: compact, nextRowHeight: rowHeight});

            const cell = page.locator('.neo-grid-container .neo-grid-cell[data-field="item"]').first();
            await cell.dblclick();
            await expect(page.locator('.neo-grid-editor')).toBeVisible();

            const geom = await page.evaluate(() => {
                const editor = document.querySelector('.neo-grid-editor'),
                      row    = editor.closest('.neo-grid-row'),
                      wrap   = editor.querySelector('.neo-input-wrapper') || editor.querySelector('.neo-textfield-input'),
                      eRect  = editor.getBoundingClientRect(),
                      rRect  = row.getBoundingClientRect(),
                      wRect  = wrap.getBoundingClientRect();
                return {
                    rowTop      : rRect.top,
                    rowBottom   : rRect.bottom,
                    rowHeight   : rRect.height,
                    editorTop   : eRect.top,
                    editorBottom: eRect.bottom,
                    editorHeight: eRect.height,
                    wrapHeight  : wRect.height
                }
            });

            expect(geom.rowHeight,    `${label} row height`).toBeCloseTo(rowHeight, 0);
            expect(geom.editorTop,    `${label} editor top within row`).toBeGreaterThanOrEqual(geom.rowTop - 0.5);
            expect(geom.editorBottom, `${label} editor bottom within row`).toBeLessThanOrEqual(geom.rowBottom + 0.5);
            expect(geom.wrapHeight,   `${label} wrapper fits inside row`).toBeLessThanOrEqual(geom.rowHeight - 2);

            await page.keyboard.press('Escape');
            await expect(page.locator('.neo-grid-editor')).toHaveCount(0)
        }
    });

    for (const scenario of [
        {
            label            : 'desktop default toolbar (1280, Blue Slate Light)',
            theme            : 'neo-theme-blue-slate-light',
            viewport         : {width: 1280, height: 720},
            width            : 1200,
            countryWidth     : 210,
            nameWidth        : 150,
            unlabeledWidth   : 140,
            errorTextRequired: undefined,
            layout           : undefined
        },
        {
            label            : 'wrapped phone align:end toolbar (390, Blue Slate Dark)',
            theme            : 'neo-theme-blue-slate-dark',
            viewport         : {width: 390, height: 844},
            width            : 370,
            countryWidth     : 210,
            nameWidth        : 150,
            unlabeledWidth   : 140,
            errorTextRequired: undefined,
            layout           : {ntype: 'flexbox', align: 'end', direction: 'row', pack: 'start', wrap: 'wrap'}
        },
        {
            label            : 'wrapped phone align:end toolbar with multi-line Required error (390, Blue Slate Dark)',
            theme            : 'neo-theme-blue-slate-dark',
            viewport         : {width: 390, height: 844},
            width            : 380,
            countryWidth     : 150,
            nameWidth        : 180,
            unlabeledWidth   : 180,
            errorTextRequired: 'Required. Please enter the full name you want shown on the badge before you search.',
            layout           : {ntype: 'flexbox', align: 'end', direction: 'row', pack: 'start', wrap: 'wrap'}
        }
    ]) {
        test(`keeps visible toolbar controls aligned within 0.5px through Required error and correction on ${scenario.label}`, async ({page}) => {
            await page.setViewportSize(scenario.viewport);
            await page.route('**/empty-viewport/neo-config.json', async route => {
                const response = await route.fetch();
                await route.fulfill({json: {...await response.json(), themes: [scenario.theme]}})
            });

            await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
            await page.waitForSelector('#component-test-viewport', {state: 'attached'});
            await preloadModules(page);

            await mount(page, {
                importPath: '../toolbar/Base.mjs',
                ntype     : 'toolbar',
                id        : 'tb-val-row',
                theme     : scenario.theme,
                width     : scenario.width,
                ...(scenario.layout ? {layout: scenario.layout} : {}),
                items     : [
                    {ntype: 'button',      id: 'tb-val-add',       text: 'Add'},
                    {ntype: 'selectfield', id: 'tb-val-country',   labelPosition: 'top', labelText: 'Country', options: ['Germany', 'Spain'], value: 'Germany', width: scenario.countryWidth},
                    {ntype: 'textfield',   id: 'tb-val-name',      labelPosition: 'top', labelText: 'Name', required: true, ...(scenario.errorTextRequired ? {errorTextRequired: scenario.errorTextRequired} : {}), value: '', width: scenario.nameWidth},
                    {ntype: 'textfield',   id: 'tb-val-unlabeled', hideLabel: true, value: 'Notes', width: scenario.unlabeledWidth},
                    {ntype: 'button',      id: 'tb-val-search',    text: 'Search'}
                ]
            });

            await page.waitForSelector('#tb-val-name input', {state: 'visible'});
            await page.evaluate(() => document.fonts.ready);

            const measure = () => page.evaluate(() => {
                const box = el => {
                    const r = el.getBoundingClientRect();
                    return {top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), left: +r.left.toFixed(2), right: +r.right.toFixed(2), height: +r.height.toFixed(2)}
                };

                const errorEl = document.querySelector('#tb-val-name .neo-textfield-error');

                return {
                    toolbar     : box(document.getElementById('tb-val-row')),
                    add         : box(document.getElementById('tb-val-add')),
                    country     : box(document.querySelector('#tb-val-country .neo-selectfield-input')),
                    countryLabel: box(document.querySelector('#tb-val-country .neo-selectfield-label')),
                    name        : box(document.querySelector('#tb-val-name .neo-input-wrapper')),
                    nameLabel   : box(document.querySelector('#tb-val-name .neo-textfield-label')),
                    unlabeled   : box(document.querySelector('#tb-val-unlabeled .neo-input-wrapper')),
                    search      : box(document.getElementById('tb-val-search')),
                    error       : errorEl ? {...box(errorEl), text: errorEl.textContent.trim()} : null
                }
            });

            const assertSameLineAligned = (snapshot, phase) => {
                const controls = [
                    ['add',       snapshot.add],
                    ['country',   snapshot.country],
                    ['name',      snapshot.name],
                    ['unlabeled', snapshot.unlabeled],
                    ['search',    snapshot.search]
                ];

                for (const [key, rect] of controls) {
                    expect(Math.abs(rect.height - 32), `${scenario.label} ${phase} ${key} height`).toBeLessThanOrEqual(0.5)
                }

                // Group controls sharing a visual flex line (within half a control height of Name / each other)
                // and verify every pair on the same line matches top & bottom within 0.5 px.
                for (let i = 0; i < controls.length; i++) {
                    for (let j = i + 1; j < controls.length; j++) {
                        const [kA, rA] = controls[i],
                              [kB, rB] = controls[j];

                        if (Math.abs(rA.top - rB.top) < 24) {
                            expect(Math.abs(rA.top    - rB.top),    `${scenario.label} ${phase} ${kA}/${kB} top`).toBeLessThanOrEqual(0.5);
                            expect(Math.abs(rA.bottom - rB.bottom), `${scenario.label} ${phase} ${kA}/${kB} bottom`).toBeLessThanOrEqual(0.5)
                        }
                    }
                }
            };

            const clean = await measure();
            assertSameLineAligned(clean, 'clean');

            // Real interaction: focus empty required Name input, then Tab out to trigger Required error
            const nameInput = page.locator('#tb-val-name input');
            await nameInput.click();
            await page.keyboard.press('Tab');
            await expect(page.locator('#tb-val-name .neo-textfield-error')).toBeVisible();
            await expect(page.locator('#tb-val-name .neo-textfield-error')).toContainText('Required');

            const invalid = await measure();
            assertSameLineAligned(invalid, 'invalid');

            // Every control sharing Name's clean line must remain aligned with Name while Required is visible
            for (const key of ['add', 'country', 'unlabeled', 'search']) {
                if (Math.abs(clean[key].top - clean.name.top) < 1) {
                    expect(Math.abs(invalid[key].top    - invalid.name.top),    `${scenario.label} invalid ${key} vs name top`).toBeLessThanOrEqual(0.5);
                    expect(Math.abs(invalid[key].bottom - invalid.name.bottom), `${scenario.label} invalid ${key} vs name bottom`).toBeLessThanOrEqual(0.5)
                }
            }

            // Error text must be readable, inside the toolbar bounds, and not overlap any control or label on any line
            expect(invalid.error?.height, `${scenario.label} error height`).toBeGreaterThan(scenario.errorTextRequired ? 30 : 8);
            expect(invalid.error.top,     `${scenario.label} error sits below Name input`).toBeGreaterThanOrEqual(invalid.name.bottom - 0.5);
            expect(invalid.error.bottom,  `${scenario.label} error stays inside toolbar bounds`).toBeLessThanOrEqual(invalid.toolbar.bottom + 0.5);

            for (const labelKey of ['countryLabel', 'nameLabel']) {
                expect(invalid[labelKey].top, `${scenario.label} ${labelKey} stays inside toolbar top`).toBeGreaterThanOrEqual(invalid.toolbar.top - 0.5)
            }

            for (const key of ['add', 'country', 'countryLabel', 'name', 'nameLabel', 'unlabeled', 'search']) {
                const r        = invalid[key],
                      overlaps = invalid.error.left < r.right && invalid.error.right > r.left &&
                                 invalid.error.top  < r.bottom && invalid.error.bottom > r.top;

                expect(overlaps, `${scenario.label} error must not overlap ${key}`).toBe(false)
            }

            if (scenario.errorTextRequired) {
                expect(invalid.search.top, `${scenario.label} Search wraps below multi-line error`).toBeGreaterThan(invalid.error.bottom + 2)
            }

            // Real interaction: correct Name and Tab out -> Required clears and clean alignment holds
            await nameInput.click();
            await nameInput.fill('Ada');
            await page.keyboard.press('Tab');
            await expect(page.locator('#tb-val-name .neo-textfield-error')).toHaveCount(0);

            const corrected = await measure();
            assertSameLineAligned(corrected, 'corrected');

            for (const key of ['add', 'country', 'name', 'unlabeled', 'search']) {
                expect(Math.abs(corrected[key].top - clean[key].top), `${scenario.label} corrected ${key} top restores`).toBeLessThanOrEqual(0.5)
            }
        })
    }
});
