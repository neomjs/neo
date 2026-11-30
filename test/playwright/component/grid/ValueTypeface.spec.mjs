import {test, expect} from '@playwright/test';

/**
 * @summary Installs light and dark opt-in mono-value themes derived from Theme Neo roles plus a per-column cellCls rule.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
async function installMonoValueThemes(page) {
    await page.evaluate(async () => {
        if (document.getElementById('value-typeface-test-themes')) {
            return
        }

        const [rolesCss, lightGlobalCss, darkGlobalCss] = await Promise.all([
            fetch('/dist/development/css/theme-neo/Global.css').then(r => r.text()),
            fetch('/dist/development/css/theme-neo-light/Global.css').then(r => r.text()),
            fetch('/dist/development/css/theme-neo-dark/Global.css').then(r => r.text())
        ]);

        const retarget = css => css
            .replaceAll('neo-theme-neo-light', 'neo-theme-mono-light')
            .replaceAll('neo-theme-neo-dark', 'neo-theme-mono-dark');

        for (const href of [
            '/dist/development/css/theme-neo/Global.css',
            '/dist/development/css/theme-neo-light/Global.css',
            '/dist/development/css/theme-neo-dark/Global.css'
        ]) {
            const link = document.createElement('link');
            link.rel   = 'stylesheet';
            link.href  = href;
            await new Promise((resolve, reject) => {
                link.onload  = resolve;
                link.onerror = reject;
                document.head.appendChild(link)
            })
        }

        const style = document.createElement('style');
        style.id          = 'value-typeface-test-themes';
        style.textContent = [
            retarget(rolesCss),
            retarget(lightGlobalCss),
            retarget(darkGlobalCss),
            `@layer neo.theme {
                .neo-theme-mono-light,
                .neo-theme-mono-dark {
                    --neo-combobox-option-font-family  : var(--neo-font-family-mono);
                    --neo-grid-cell-font-family        : var(--neo-font-family-mono);
                    --neo-selectfield-input-font-family: var(--neo-font-family-mono);
                    --neo-textfield-input-font-family  : var(--neo-font-family-mono);
                }
            }`,
            `.neo-grid-body .neo-grid-cell.order-mono-cell {
                --neo-grid-cell-font-family: var(--neo-font-family-mono);
            }`
        ].join('\n');

        document.head.appendChild(style);
        document.body.classList.remove('neo-theme-light');
        document.body.classList.add('neo-theme-neo-light')
    })
}

test.describe('Grid value and picker option typeface hooks', () => {
    let rootIds = [];

    test.beforeEach(async ({page}) => {
        rootIds = [];
        await page.setViewportSize({width: 1400, height: 900});
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await installMonoValueThemes(page)
    });

    test.afterEach(async ({page}) => {
        if (rootIds.length) {
            await page.evaluate(async ids => {
                for (const id of ids) {
                    await Neo.worker.App.destroyNeoInstance(id)
                }
            }, rootIds)
        }
    });

    for (const scheme of [
        {expectedScheme: 'light', themeCls: 'neo-theme-mono-light'},
        {expectedScheme: 'dark',  themeCls: 'neo-theme-mono-dark'}
    ]) {
        test(`${scheme.expectedScheme} scheme: mono grid cells, inputs, Select, and opened ComboBox options keep headers, labels, buttons, lists, menus, icons, and cell components on their own fonts`, async ({page}) => {
            const ids = await page.evaluate(async ({themeCls}) => {
                const host = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    cls     : [themeCls],
                    layout  : {ntype: 'vbox', align: 'stretch'},
                    parentId: 'component-test-viewport',
                    style   : {gap: '10px', padding: '16px'},
                    width   : 960
                });

                // Instantiate Button in the App Worker first so ntype: 'button' is registered for the component column
                const button = await Neo.worker.App.createNeoInstance({
                    importPath: '../button/Base.mjs',
                    ntype     : 'button',
                    parentId  : host.id,
                    text      : 'iiiiiiiiii WWWWWWWWWW',
                    width     : 240
                });

                const grid = await Neo.worker.App.createNeoInstance({
                    importPath: '../grid/Container.mjs',
                    ntype     : 'grid-container',
                    height    : 160,
                    parentId  : host.id,
                    width     : 900,
                    store     : {
                        keyProperty: 'id',
                        model      : {
                            fields: [
                                {name: 'id',     type: 'String'},
                                {name: 'probe',  type: 'String'},
                                {name: 'status', type: 'String'},
                                {name: 'action', type: 'String'}
                            ]
                        },
                        data: [
                            {id: 'narrow', probe: 'iiiiiiiiii', status: 'fa fa-check-circle', action: 'Inspect'},
                            {id: 'wide',   probe: 'WWWWWWWWWW', status: 'fa fa-bolt',         action: 'Inspect'}
                        ]
                    },
                    columns: [
                        {dataField: 'probe',  text: 'iiiiiiiiii WWWWWWWWWW', width: 240},
                        {dataField: 'status', text: 'Icon', type: 'icon',    width: 90},
                        {
                            dataField: 'action',
                            text     : 'Action',
                            type     : 'component',
                            width    : 260,
                            component: {
                                className: 'Neo.button.Base',
                                text     : 'iiiiiiiiii WWWWWWWWWW'
                            }
                        }
                    ]
                });

                const textField = await Neo.worker.App.createNeoInstance({
                    importPath: '../form/field/Text.mjs',
                    ntype     : 'textfield',
                    labelText : 'iiiiiiiiii WWWWWWWWWW',
                    labelWidth: 200,
                    parentId  : host.id,
                    value     : 'ORD-2026-4410',
                    width     : 420
                });

                const selectField = await Neo.worker.App.createNeoInstance({
                    importPath: '../form/field/Select.mjs',
                    ntype     : 'selectfield',
                    labelText : 'Channel',
                    parentId  : host.id,
                    value     : 'edi',
                    width     : 320,
                    options   : [
                        {id: 'edi', name: 'iiiiiiiiii'},
                        {id: 'api', name: 'WWWWWWWWWW'}
                    ]
                });

                const combo = await Neo.worker.App.createNeoInstance({
                    importPath  : '../form/field/ComboBox.mjs',
                    ntype       : 'combobox',
                    displayField: 'name',
                    editable    : false,
                    labelText   : 'Warehouse',
                    labelWidth  : 110,
                    listConfig  : {useCheckBoxes: true},
                    parentId    : host.id,
                    value       : 'narrow',
                    valueField  : 'id',
                    width       : 360,
                    store       : {
                        data : [
                            {id: 'narrow', name: 'iiiiiiiiii'},
                            {id: 'wide',   name: 'WWWWWWWWWW'}
                        ],
                        model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                    }
                });

                const navList = await Neo.worker.App.createNeoInstance({
                    importPath  : '../list/Base.mjs',
                    ntype       : 'list',
                    displayField: 'name',
                    height      : 72,
                    parentId    : host.id,
                    width       : 260,
                    store       : {
                        data : [
                            {id: 'n1', name: 'iiiiiiiiii'},
                            {id: 'n2', name: 'WWWWWWWWWW'}
                        ],
                        model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                    }
                });

                const menuList = await Neo.worker.App.createNeoInstance({
                    importPath  : '../menu/List.mjs',
                    ntype       : 'menu-list',
                    displayField: 'text',
                    parentId    : host.id,
                    items       : [
                        {iconCls: 'fa fa-compass',     text: 'iiiiiiiiii'},
                        {iconCls: 'fa fa-layer-group', text: 'WWWWWWWWWW'}
                    ]
                });

                return {
                    buttonId  : button.id,
                    comboId   : combo.id,
                    gridId    : grid.id,
                    hostId    : host.id,
                    menuListId: menuList.id,
                    navListId : navList.id,
                    selectId  : selectField.id,
                    textId    : textField.id
                }
            }, scheme);

            rootIds.push(ids.hostId);

            await expect(page.locator(`#${ids.gridId} .neo-grid-cell[data-field="probe"]`).first()).toBeVisible();
            await expect(page.locator(`#${ids.gridId} .neo-grid-cell[data-field="action"] .neo-button-text`).first()).toBeVisible();
            await page.locator(`#${ids.comboId} .neo-field-trigger.fa-caret-down`).click();
            await expect(page.locator(`#${ids.comboId}__picker .neo-combobox-list .neo-list-item[role="option"]`)).toHaveCount(2);

            const reading = await page.evaluate(ids => {
                const measureTextNodeAdvance = el => {
                    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                        acceptNode: node => node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
                    });
                    const textNode = walker.nextNode();
                    if (!textNode) return null;
                    const range = document.createRange();
                    range.selectNodeContents(textNode);
                    return range.getBoundingClientRect().width
                };

                const measureTokenPair = el => {
                    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                        acceptNode: node => node.nodeValue.includes('iiiiiiiiii') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
                    });
                    const textNode = walker.nextNode();
                    const text     = textNode.nodeValue;
                    const iStart   = text.indexOf('iiiiiiiiii');
                    const wStart   = text.indexOf('WWWWWWWWWW');
                    const rI       = document.createRange();
                    const rW       = document.createRange();
                    rI.setStart(textNode, iStart);
                    rI.setEnd(textNode, iStart + 10);
                    rW.setStart(textNode, wStart);
                    rW.setEnd(textNode, wStart + 10);
                    return {
                        iWidth: rI.getBoundingClientRect().width,
                        wWidth: rW.getBoundingClientRect().width
                    }
                };

                const hostEl        = document.getElementById(ids.hostId),
                      gridEl        = document.getElementById(ids.gridId),
                      pickerEl      = document.getElementById(`${ids.comboId}__picker`),
                      comboEl       = document.getElementById(ids.comboId),
                      textEl        = document.getElementById(ids.textId),
                      selectEl      = document.getElementById(ids.selectId),
                      buttonEl      = document.getElementById(ids.buttonId),
                      navListEl     = document.getElementById(ids.navListId),
                      menuListEl    = document.getElementById(ids.menuListId),
                      probeCells    = [...gridEl.querySelectorAll('.neo-grid-cell[data-field="probe"]')],
                      actionBtn     = gridEl.querySelector('.neo-grid-cell[data-field="action"] .neo-button-text'),
                      iconGlyph     = gridEl.querySelector('.neo-grid-cell[data-field="status"] .neo-icon'),
                      headerText    = gridEl.querySelector('.neo-grid-header-button .neo-button-text'),
                      optionItems   = [...pickerEl.querySelectorAll('.neo-combobox-list .neo-list-item[role="option"]')],
                      navItems      = [...navListEl.querySelectorAll('.neo-list-item')],
                      menuItems     = [...menuListEl.querySelectorAll('.neo-list-item .neo-content')],
                      menuIcon      = menuListEl.querySelector('.neo-menu-icon'),
                      textLabel     = textEl.querySelector('.neo-textfield-label'),
                      textInput     = textEl.querySelector('input.neo-textfield-input'),
                      comboInput    = comboEl.querySelector('input.neo-textfield-input:not(.neo-typeahead-input)'),
                      comboHint     = comboEl.querySelector('input.neo-typeahead-input'),
                      selectLabel   = selectEl.querySelector('.neo-selectfield-label'),
                      selectInput   = selectEl.querySelector('select.neo-selectfield-input'),
                      selectOption  = selectInput.querySelector('option'),
                      standaloneBtn = buttonEl.querySelector('.neo-button-text');

                const fontOf = el => getComputedStyle(el).fontFamily;

                return {
                    actionBtnAdvance: measureTokenPair(actionBtn),
                    actionBtnFont   : fontOf(actionBtn),
                    buttonAdvance   : measureTokenPair(standaloneBtn),
                    buttonFont      : fontOf(standaloneBtn),
                    checkIconFont   : getComputedStyle(optionItems[0], '::before').fontFamily,
                    comboHintFont   : fontOf(comboHint),
                    comboInputFont  : fontOf(comboInput),
                    gridCellAdvance : {
                        iWidth: measureTextNodeAdvance(probeCells[0]),
                        wWidth: measureTextNodeAdvance(probeCells[1])
                    },
                    gridCellFont : fontOf(probeCells[0]),
                    gridIconFont : fontOf(iconGlyph),
                    headerAdvance: measureTokenPair(headerText),
                    headerFont   : fontOf(headerText),
                    hostScheme   : getComputedStyle(hostEl).colorScheme,
                    menuAdvance  : {
                        iWidth: measureTextNodeAdvance(menuItems[0]),
                        wWidth: measureTextNodeAdvance(menuItems[1])
                    },
                    menuFont    : fontOf(menuItems[0]),
                    menuIconFont: fontOf(menuIcon),
                    navAdvance  : {
                        iWidth: measureTextNodeAdvance(navItems[0]),
                        wWidth: measureTextNodeAdvance(navItems[1])
                    },
                    navFont      : fontOf(navItems[0]),
                    optionAdvance: {
                        iWidth: measureTextNodeAdvance(optionItems[0]),
                        wWidth: measureTextNodeAdvance(optionItems[1])
                    },
                    optionFont      : fontOf(optionItems[0]),
                    pickerClasses   : [...pickerEl.classList],
                    pickerParentTag : pickerEl.parentElement.tagName,
                    pickerScheme    : getComputedStyle(pickerEl).colorScheme,
                    selectInputFont : fontOf(selectInput),
                    selectLabelFont : fontOf(selectLabel),
                    selectOptionFont: fontOf(selectOption),
                    textInputFont   : fontOf(textInput),
                    textLabelAdvance: measureTokenPair(textLabel),
                    textLabelFont   : fontOf(textLabel)
                }
            }, ids);

            expect(reading.hostScheme).toBe(scheme.expectedScheme);
            expect(reading.pickerParentTag).toBe('BODY');
            expect(reading.pickerClasses).toContain(scheme.themeCls);
            expect(reading.pickerScheme).toBe(scheme.expectedScheme);

            // Value surfaces resolve to the mono family and rasterize at fixed character advance
            for (const font of [
                reading.gridCellFont,
                reading.optionFont,
                reading.textInputFont,
                reading.comboInputFont,
                reading.comboHintFont,
                reading.selectInputFont,
                reading.selectOptionFont
            ]) {
                expect(font).toContain('Source Code Pro');
                expect(font).toContain('monospace')
            }

            expect(reading.gridCellAdvance.iWidth).toBeGreaterThan(20);
            expect(Math.abs(reading.gridCellAdvance.wWidth - reading.gridCellAdvance.iWidth)).toBeLessThan(1);
            expect(reading.optionAdvance.iWidth).toBeGreaterThan(20);
            expect(Math.abs(reading.optionAdvance.wWidth - reading.optionAdvance.iWidth)).toBeLessThan(1);

            // Headers, field labels, standalone and cell-renderer buttons, nav lists, and menu lists keep proportional fonts
            for (const font of [
                reading.headerFont,
                reading.textLabelFont,
                reading.selectLabelFont,
                reading.buttonFont,
                reading.actionBtnFont,
                reading.navFont,
                reading.menuFont
            ]) {
                expect(font).not.toContain('Source Code Pro')
            }

            for (const advance of [
                reading.headerAdvance,
                reading.textLabelAdvance,
                reading.buttonAdvance,
                reading.actionBtnAdvance,
                reading.navAdvance,
                reading.menuAdvance
            ]) {
                expect(advance.wWidth).toBeGreaterThan(advance.iWidth * 2)
            }

            // Icon columns, list checkbox pseudo-elements, and menu icons keep Font Awesome
            expect(reading.gridIconFont).toContain('Font Awesome');
            expect(reading.checkIconFont).toContain('Font Awesome');
            expect(reading.menuIconFont).toContain('Font Awesome')
        })
    }

    test('a floating ComboBox picker launched from a differently themed inner container adopts the inner container scheme and option typeface in both nesting directions', async ({page}) => {
        const ids = await page.evaluate(async () => {
            const outerLight = await Neo.worker.App.createNeoInstance({
                ntype   : 'container',
                layout  : {ntype: 'hbox', align: 'start'},
                parentId: 'component-test-viewport',
                style   : {gap: '20px', padding: '16px'},
                theme   : 'neo-theme-neo-light',
                width   : 960
            });

            const outerLightCombo = await Neo.worker.App.createNeoInstance({
                importPath  : '../form/field/ComboBox.mjs',
                ntype       : 'combobox',
                displayField: 'name',
                editable    : false,
                labelText   : 'Outer stock light',
                parentId    : outerLight.id,
                valueField  : 'id',
                width       : 260,
                store       : {
                    data : [{id: 'i', name: 'iiiiiiiiii'}, {id: 'w', name: 'WWWWWWWWWW'}],
                    model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                }
            });

            const innerDarkMono = await Neo.worker.App.createNeoInstance({
                ntype   : 'container',
                cls     : ['neo-theme-mono-dark'],
                parentId: outerLight.id,
                style   : {padding: '12px'},
                width   : 320
            });

            const innerDarkCombo = await Neo.worker.App.createNeoInstance({
                importPath  : '../form/field/ComboBox.mjs',
                ntype       : 'combobox',
                displayField: 'name',
                editable    : false,
                labelText   : 'Inner dark mono',
                parentId    : innerDarkMono.id,
                valueField  : 'id',
                width       : 260,
                store       : {
                    data : [{id: 'i', name: 'iiiiiiiiii'}, {id: 'w', name: 'WWWWWWWWWW'}],
                    model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                }
            });

            const outerDarkMono = await Neo.worker.App.createNeoInstance({
                ntype   : 'container',
                cls     : ['neo-theme-mono-dark'],
                parentId: 'component-test-viewport',
                style   : {marginTop: '16px', padding: '16px'},
                width   : 400
            });

            const innerStockLight = await Neo.worker.App.createNeoInstance({
                ntype   : 'container',
                parentId: outerDarkMono.id,
                style   : {padding: '12px'},
                theme   : 'neo-theme-neo-light',
                width   : 320
            });

            const innerLightCombo = await Neo.worker.App.createNeoInstance({
                importPath  : '../form/field/ComboBox.mjs',
                ntype       : 'combobox',
                displayField: 'name',
                editable    : false,
                labelText   : 'Inner stock light',
                parentId    : innerStockLight.id,
                valueField  : 'id',
                width       : 260,
                store       : {
                    data : [{id: 'i', name: 'iiiiiiiiii'}, {id: 'w', name: 'WWWWWWWWWW'}],
                    model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                }
            });

            return {
                innerDarkComboId : innerDarkCombo.id,
                innerLightComboId: innerLightCombo.id,
                outerDarkMonoId  : outerDarkMono.id,
                outerLightComboId: outerLightCombo.id,
                outerLightId     : outerLight.id
            }
        });

        rootIds.push(ids.outerLightId, ids.outerDarkMonoId);

        const readOpenPicker = comboId => page.evaluate(id => {
            const picker  = document.getElementById(`${id}__picker`),
                  items   = [...picker.querySelectorAll('.neo-combobox-list .neo-list-item[role="option"]')],
                  widthOf = el => {
                      const range = document.createRange();
                      range.selectNodeContents(el.firstChild);
                      return range.getBoundingClientRect().width
                  };

            return {
                backgroundColor: getComputedStyle(picker).backgroundColor,
                classes        : [...picker.classList],
                colorScheme    : getComputedStyle(picker).colorScheme,
                iWidth         : widthOf(items[0]),
                optionFont     : getComputedStyle(items[0]).fontFamily,
                parentTag      : picker.parentElement.tagName,
                wWidth         : widthOf(items[1])
            }
        }, comboId);

        // 1. Inner dark-mono ComboBox inside stock light outer container
        await page.locator(`#${ids.innerDarkComboId} .neo-field-trigger.fa-caret-down`).click();
        await expect(page.locator(`#${ids.innerDarkComboId}__picker`)).toBeVisible();
        const darkFloating = await readOpenPicker(ids.innerDarkComboId);

        expect(darkFloating.parentTag).toBe('BODY');
        expect(darkFloating.classes).toContain('neo-theme-mono-dark');
        expect(darkFloating.colorScheme).toBe('dark');
        expect(darkFloating.optionFont).toContain('Source Code Pro');
        expect(Math.abs(darkFloating.wWidth - darkFloating.iWidth)).toBeLessThan(1);

        await page.keyboard.press('Escape');
        await expect(page.locator(`#${ids.innerDarkComboId}__picker`)).toBeHidden();

        // 2. Outer stock light ComboBox next to it keeps light sans options
        await page.locator(`#${ids.outerLightComboId} .neo-field-trigger.fa-caret-down`).click();
        await expect(page.locator(`#${ids.outerLightComboId}__picker`)).toBeVisible();
        const outerLightFloating = await readOpenPicker(ids.outerLightComboId);

        expect(outerLightFloating.colorScheme).toBe('light');
        expect(outerLightFloating.optionFont).toContain('Source Sans 3');
        expect(outerLightFloating.wWidth).toBeGreaterThan(outerLightFloating.iWidth * 2);

        await page.keyboard.press('Escape');
        await expect(page.locator(`#${ids.outerLightComboId}__picker`)).toBeHidden();

        // 3. Inner stock light ComboBox nested inside dark-mono outer container resets to light sans on document.body
        await page.locator(`#${ids.innerLightComboId} .neo-field-trigger.fa-caret-down`).click();
        await expect(page.locator(`#${ids.innerLightComboId}__picker`)).toBeVisible();
        const innerLightFloating = await readOpenPicker(ids.innerLightComboId);

        expect(innerLightFloating.parentTag).toBe('BODY');
        expect(innerLightFloating.classes).toContain('neo-theme-neo-light');
        expect(innerLightFloating.colorScheme).toBe('light');
        expect(innerLightFloating.optionFont).toContain('Source Sans 3');
        expect(innerLightFloating.wWidth).toBeGreaterThan(innerLightFloating.iWidth * 2);
        expect(innerLightFloating.backgroundColor).not.toBe(darkFloating.backgroundColor)
    });

    test('column.cellCls limits monospace to chosen columns and fixed-width columns show clipping on narrow-glyph strings and available-width changes against stock sans', async ({page}) => {
        const ids = await page.evaluate(async () => {
            const rows = [
                {id: '1', orderCode: 'inv.2026.11.11111',     customer: 'iiiiiiiiii', amount: '$14,280.50'},
                {id: '2', orderCode: 'ORD_2026_88412_ZRH_EU', customer: 'WWWWWWWWWW', amount: '$9,015.00'}
            ];

            const storeCfg = {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',        type: 'String'},
                        {name: 'orderCode', type: 'String'},
                        {name: 'customer',  type: 'String'},
                        {name: 'amount',    type: 'String'}
                    ]
                },
                data: rows
            };

            const host = await Neo.worker.App.createNeoInstance({
                ntype   : 'container',
                layout  : {ntype: 'hbox', align: 'start'},
                parentId: 'component-test-viewport',
                style   : {gap: '16px', padding: '16px'},
                theme   : 'neo-theme-neo-light',
                width   : 1200
            });

            const stockGrid = await Neo.worker.App.createNeoInstance({
                importPath: '../grid/Container.mjs',
                ntype     : 'grid-container',
                height    : 140,
                parentId  : host.id,
                store     : storeCfg,
                width     : 400,
                columns   : [
                    {dataField: 'orderCode', text: 'Order',    width: 136},
                    {dataField: 'customer',  text: 'Customer', width: 140},
                    {dataField: 'amount',    text: 'Amount',   width: 110, cellAlign: 'right', headerAlign: 'auto'}
                ]
            });

            const scopedGrid = await Neo.worker.App.createNeoInstance({
                importPath: '../grid/Container.mjs',
                ntype     : 'grid-container',
                height    : 140,
                parentId  : host.id,
                store     : storeCfg,
                width     : 400,
                columns   : [
                    {dataField: 'orderCode', text: 'Order',    width: 136, cellCls: 'order-mono-cell'},
                    {dataField: 'customer',  text: 'Customer', width: 140},
                    {dataField: 'amount',    text: 'Amount',   width: 110, cellAlign: 'right', headerAlign: 'auto', cellCls: 'order-mono-cell'}
                ]
            });

            return {
                hostId      : host.id,
                scopedGridId: scopedGrid.id,
                stockGridId : stockGrid.id
            }
        });

        rootIds.push(ids.hostId);

        await expect(page.locator(`#${ids.stockGridId} .neo-grid-cell[data-field="orderCode"]`).first()).toBeVisible();
        await expect(page.locator(`#${ids.scopedGridId} .neo-grid-cell[data-field="orderCode"]`).first()).toBeVisible();

        const comparison = await page.evaluate(ids => {
            const textWidth = el => {
                const range = document.createRange();
                range.selectNodeContents(el.firstChild);
                return range.getBoundingClientRect().width
            };

            const innerBoxWidth = el => {
                const cs = getComputedStyle(el);
                return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
            };

            const stockGrid      = document.getElementById(ids.stockGridId),
                  scopedGrid     = document.getElementById(ids.scopedGridId),
                  stockOrders    = [...stockGrid.querySelectorAll('.neo-grid-cell[data-field="orderCode"]')],
                  scopedOrders   = [...scopedGrid.querySelectorAll('.neo-grid-cell[data-field="orderCode"]')],
                  scopedCust     = [...scopedGrid.querySelectorAll('.neo-grid-cell[data-field="customer"]')],
                  scopedAmount   = scopedGrid.querySelector('.neo-grid-cell[data-field="amount"]'),
                  stockInnerPx   = innerBoxWidth(stockOrders[0]),
                  scopedInnerPx  = innerBoxWidth(scopedOrders[0]),
                  stockNarrowPx  = textWidth(stockOrders[0]),
                  scopedNarrowPx = textWidth(scopedOrders[0]),
                  stockCapsPx    = textWidth(stockOrders[1]),
                  scopedCapsPx   = textWidth(scopedOrders[1]);

            return {
                scopedAmountFont : getComputedStyle(scopedAmount).fontFamily,
                scopedCapsPx,
                scopedCustFont   : getComputedStyle(scopedCust[0]).fontFamily,
                scopedCustIWidth : textWidth(scopedCust[0]),
                scopedCustWWidth : textWidth(scopedCust[1]),
                scopedInnerPx,
                scopedNarrowClips: scopedNarrowPx > scopedInnerPx,
                scopedNarrowPx,
                scopedOrderFont  : getComputedStyle(scopedOrders[0]).fontFamily,
                stockCapsPx,
                stockInnerPx,
                stockNarrowClips : stockNarrowPx > stockInnerPx,
                stockNarrowPx,
                stockOrderFont   : getComputedStyle(stockOrders[0]).fontFamily
            }
        }, ids);

        // Per-column cellCls sets orderCode and amount to mono while customer stays stock sans
        expect(comparison.stockOrderFont).toContain('Source Sans 3');
        expect(comparison.scopedOrderFont).toContain('Source Code Pro');
        expect(comparison.scopedAmountFont).toContain('Source Code Pro');
        expect(comparison.scopedCustFont).toContain('Source Sans 3');
        expect(comparison.scopedCustWWidth).toBeGreaterThan(comparison.scopedCustIWidth * 2);

        // Dense 136px column (~115px content width): narrow-glyph timestamps/IDs fit in proportional sans
        // and clip in fixed-advance mono, while all-caps codes shift available width between the two faces
        expect(comparison.stockInnerPx).toBeCloseTo(115, 0);
        expect(comparison.scopedInnerPx).toBeCloseTo(115, 0);
        expect(comparison.stockNarrowClips).toBe(false);
        expect(comparison.scopedNarrowClips).toBe(true);
        expect(comparison.scopedNarrowPx).toBeGreaterThan(comparison.stockNarrowPx);
        expect(comparison.scopedCapsPx).not.toBe(comparison.stockCapsPx)
    });

    for (const themeCls of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${themeCls}: grid cells preserve ancestor font-family inheritance by default`, async ({page}) => {
            const customStack = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;

            const ids = await page.evaluate(async ({themeCls, customStack}) => {
                const host = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    parentId: 'component-test-viewport',
                    style   : {fontFamily: customStack, padding: '16px'},
                    theme   : themeCls,
                    width   : 480
                });

                const grid = await Neo.worker.App.createNeoInstance({
                    importPath: '../grid/Container.mjs',
                    ntype     : 'grid-container',
                    height    : 120,
                    parentId  : host.id,
                    width     : 420,
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                        data       : [{id: '1', name: 'Maryam'}]
                    },
                    columns: [{dataField: 'name', text: 'Agent', width: 200}]
                });

                return {gridId: grid.id, hostId: host.id}
            }, {themeCls, customStack});

            rootIds.push(ids.hostId);

            await expect(page.locator(`#${ids.gridId} .neo-grid-cell[data-field="name"]`).first()).toBeVisible();

            const fonts = await page.evaluate(({gridId, hostId}) => ({
                cellFont: getComputedStyle(document.querySelector(`#${gridId} .neo-grid-cell[data-field="name"]`)).fontFamily,
                hostFont: getComputedStyle(document.getElementById(hostId)).fontFamily
            }), ids);

            expect(fonts.hostFont).toContain('system-ui');
            expect(fonts.cellFont).toBe(fonts.hostFont)
        })
    }
});
