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

        const rolesCss = await fetch('/dist/development/css/theme-neo/Global.css').then(r => r.text());

        const retarget = css => css
            .replaceAll('neo-theme-neo-light', 'neo-theme-mono-light')
            .replaceAll('neo-theme-neo-dark', 'neo-theme-mono-dark');

        for (const href of ['/dist/development/css/theme-neo/Global.css']) {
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

    for (const scheme of [
        {expectedScheme: 'light', themeCls: 'neo-theme-hooks-light', baseTheme: 'neo-theme-neo-light'},
        {expectedScheme: 'dark',  themeCls: 'neo-theme-hooks-dark',  baseTheme: 'neo-theme-neo-dark'}
    ]) {
        test(`${scheme.expectedScheme} scheme: list, tree, table, placeholder, timeline caption, and scheduler row header hooks apply independently without leaking`, async ({page}) => {
            await page.setViewportSize({width: 1400, height: 1200});
            await page.evaluate(async () => {
                if (document.getElementById('component-hooks-test-themes')) {
                    return
                }

                const rolesCss = await fetch('/dist/development/css/theme-neo/Global.css').then(r => r.text());

                const retarget = css => css
                    .replaceAll('neo-theme-neo-light', 'neo-theme-hooks-light')
                    .replaceAll('neo-theme-neo-dark',  'neo-theme-hooks-dark');

                const style = document.createElement('style');
                style.id          = 'component-hooks-test-themes';
                style.textContent = [
                    retarget(rolesCss),
                    `@layer neo.theme {
                        .neo-theme-hooks-light,
                        .neo-theme-hooks-dark {
                            --neo-combobox-option-font-family            : var(--neo-font-family-sans);
                            --neo-grid-cell-font-family                  : var(--neo-font-family-mono);
                            --neo-list-item-border-bottom                : 1px solid rgb(128 128 128);
                            --neo-list-item-font-family                  : var(--neo-font-family-mono);
                            --neo-scheduler-row-header-font-family       : var(--neo-font-family-sans);
                            --neo-table-container-cell-font-family       : var(--neo-font-family-mono);
                            --neo-textfield-input-font-family            : var(--neo-font-family-mono);
                            --neo-textfield-input-placeholder-font-family: var(--neo-font-family-sans);
                            --neo-timeline-bar-label-font-family         : var(--neo-font-family-sans);
                        }
                    }`,
                    `.mono-table-header-scope {
                        --neo-table-header-button-font-family: var(--neo-font-family-mono);
                    }`,
                    `.grid-fallback-scheduler-scope {
                        --neo-scheduler-row-header-font-family: var(--neo-grid-cell-font-family);
                        --neo-timeline-bar-label-font-family  : var(--neo-grid-cell-font-family);
                    }`
                ].join('\n');

                document.head.appendChild(style)
            });

            const ids = await page.evaluate(async ({themeCls}) => {
                const host = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    cls     : [themeCls],
                    flex    : 'none',
                    layout  : {ntype: 'vbox', align: 'stretch'},
                    parentId: 'component-test-viewport',
                    style   : {gap: '10px', padding: '16px'},
                    width   : 1000
                });

                const combo = await Neo.worker.App.createNeoInstance({
                    importPath  : '../form/field/ComboBox.mjs',
                    ntype       : 'combobox',
                    displayField: 'name',
                    editable    : false,
                    labelText   : 'Combo',
                    parentId    : host.id,
                    valueField  : 'id',
                    width       : 320,
                    store       : {
                        data : [{id: '1', name: 'Option One'}],
                        model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                    }
                });

                const list = await Neo.worker.App.createNeoInstance({
                    importPath  : '../list/Base.mjs',
                    ntype       : 'list',
                    displayField: 'name',
                    height      : 72,
                    parentId    : host.id,
                    width       : 260,
                    store       : {
                        data : [{id: 'l1', name: 'List Alpha'}, {id: 'l2', name: 'List Beta'}],
                        model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
                    }
                });

                const tree = await Neo.worker.App.createNeoInstance({
                    importPath: '../tree/List.mjs',
                    ntype     : 'treelist',
                    height    : 96,
                    parentId  : host.id,
                    width     : 260,
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'parentId'}, {name: 'isLeaf'}, {name: 'collapsed'}, {name: 'name'}]},
                        data       : [
                            {id: 'f1', parentId: null, isLeaf: false, collapsed: false, name: 'Folder'},
                            {id: 'c1', parentId: 'f1', isLeaf: true, name: 'Leaf'}
                        ]
                    }
                });

                const menuList = await Neo.worker.App.createNeoInstance({
                    importPath  : '../menu/List.mjs',
                    ntype       : 'menu-list',
                    displayField: 'text',
                    parentId    : host.id,
                    items       : [{iconCls: 'fa fa-compass', text: 'Menu Item'}]
                });

                const table = await Neo.worker.App.createNeoInstance({
                    importPath: '../table/Container.mjs',
                    ntype     : 'table-container',
                    height    : 120,
                    parentId  : host.id,
                    width     : 420,
                    columns   : [
                        {dataField: 'code', text: 'Header Code'},
                        {dataField: 'role', text: 'Header Role'}
                    ],
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'code'}, {name: 'role'}]},
                        data       : [{id: 't1', code: 'TBL-01', role: 'Row'}]
                    }
                });

                const monoHeaderTable = await Neo.worker.App.createNeoInstance({
                    importPath: '../table/Container.mjs',
                    ntype     : 'table-container',
                    cls       : ['mono-table-header-scope'],
                    height    : 100,
                    parentId  : host.id,
                    width     : 420,
                    columns   : [{dataField: 'code', text: 'Mono Header'}],
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'code'}]},
                        data       : [{id: 't2', code: 'TBL-02'}]
                    }
                });

                const textField = await Neo.worker.App.createNeoInstance({
                    importPath     : '../form/field/Text.mjs',
                    ntype          : 'textfield',
                    labelText      : 'Order',
                    parentId       : host.id,
                    placeholderText: 'Enter order code',
                    width          : 360
                });

                const schedulerHost = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    cls     : [themeCls],
                    height  : 200,
                    parentId: 'component-test-viewport',
                    width   : 740
                });

                const scheduler = await Neo.worker.App.createNeoInstance({
                    importPath     : '../scheduler/Container.mjs',
                    ntype          : 'scheduler',
                    height         : 180,
                    parentId       : schedulerHost.id,
                    width          : 720,
                    timeAxis       : {start: '2024-07-22T08:00:00Z', end: '2024-07-22T18:00:00Z', timeZone: 'UTC', tickUnit: 'hour', tickStep: 2, pxPerMinute: .72},
                    resourceColumns: [{dataField: 'name', text: 'Resource', width: 120, locked: 'start'}],
                    store          : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'name'}]},
                        data       : [{id: 'r1', name: 'Studio A'}]
                    },
                    eventStore     : {
                        data: [{id: 'e1', resourceId: 'r1', title: 'Cover shoot', startDate: '2024-07-22T08:00:00Z', endDate: '2024-07-22T12:00:00Z'}]
                    }
                });

                const fallbackSchedulerHost = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    cls     : [themeCls, 'grid-fallback-scheduler-scope'],
                    height  : 200,
                    parentId: 'component-test-viewport',
                    width   : 740
                });

                const fallbackScheduler = await Neo.worker.App.createNeoInstance({
                    importPath     : '../scheduler/Container.mjs',
                    ntype          : 'scheduler',
                    height         : 180,
                    parentId       : fallbackSchedulerHost.id,
                    width          : 720,
                    timeAxis       : {start: '2024-07-22T08:00:00Z', end: '2024-07-22T18:00:00Z', timeZone: 'UTC', tickUnit: 'hour', tickStep: 2, pxPerMinute: .72},
                    resourceColumns: [{dataField: 'name', text: 'Resource', width: 120, locked: 'start'}],
                    store          : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'name'}]},
                        data       : [{id: 'r1', name: 'Studio B'}]
                    },
                    eventStore     : {
                        data: [{id: 'e1', resourceId: 'r1', title: 'Fallback bar', startDate: '2024-07-22T08:00:00Z', endDate: '2024-07-22T12:00:00Z'}]
                    }
                });

                return {
                    comboId                : combo.id,
                    fallbackSchedulerHostId: fallbackSchedulerHost.id,
                    fallbackSchedulerId    : fallbackScheduler.id,
                    hostId                 : host.id,
                    listId                 : list.id,
                    menuListId             : menuList.id,
                    monoHeaderTableId      : monoHeaderTable.id,
                    schedulerHostId        : schedulerHost.id,
                    schedulerId            : scheduler.id,
                    tableId                : table.id,
                    textId                 : textField.id,
                    treeId                 : tree.id
                }
            }, scheme);

            rootIds.push(ids.hostId, ids.schedulerHostId, ids.fallbackSchedulerHostId);

            await expect(page.locator(`#${ids.listId} .neo-list-item`).first()).toBeVisible();
            await expect(page.locator(`#${ids.treeId} .neo-list-item`).first()).toBeVisible();
            await expect(page.locator(`#${ids.tableId} td.neo-table-cell`).first()).toBeVisible();
            await expect(page.locator(`#${ids.schedulerId} .neo-timeline-bar-label`).first()).toBeVisible();
            await expect(page.locator(`#${ids.fallbackSchedulerId} .neo-timeline-bar-label`).first()).toBeVisible();

            await page.locator(`#${ids.comboId} .neo-field-trigger.fa-caret-down`).click();
            await expect(page.locator(`#${ids.comboId}__picker .neo-combobox-list .neo-list-item[role="option"]`)).toHaveCount(1);

            const reading = await page.evaluate(ids => {
                const listItem        = document.querySelector(`#${ids.listId} .neo-list-item`),
                      treeItem        = document.querySelector(`#${ids.treeId} .neo-list-item`),
                      menuItem        = document.querySelector(`#${ids.menuListId} .neo-list-item .neo-content`),
                      comboOption     = document.querySelector(`#${ids.comboId}__picker .neo-combobox-list .neo-list-item[role="option"]`),
                      tableCell       = document.querySelector(`#${ids.tableId} td.neo-table-cell`),
                      tableHeader     = document.querySelector(`#${ids.tableId} .neo-table-header-button`),
                      monoTableHeader = document.querySelector(`#${ids.monoHeaderTableId} .neo-table-header-button`),
                      textInput       = document.querySelector(`#${ids.textId} input.neo-textfield-input`),
                      barLabel        = document.querySelector(`#${ids.schedulerId} .neo-timeline-bar-label`),
                      rowHeader       = document.querySelector(`#${ids.schedulerId} .neo-grid-cell.neo-locked-start`),
                      fbBarLabel      = document.querySelector(`#${ids.fallbackSchedulerId} .neo-timeline-bar-label`),
                      fbRowHeader     = document.querySelector(`#${ids.fallbackSchedulerId} .neo-grid-cell.neo-locked-start`);

                const listCs = getComputedStyle(listItem),
                      treeCs = getComputedStyle(treeItem);

                return {
                    barLabelFont        : getComputedStyle(barLabel).fontFamily,
                    comboOptionFont     : getComputedStyle(comboOption).fontFamily,
                    fallbackBarLabelFont: getComputedStyle(fbBarLabel).fontFamily,
                    fallbackRowHdrFont  : getComputedStyle(fbRowHeader).fontFamily,
                    listBorderStyle     : listCs.borderBottomStyle,
                    listBorderWidth     : listCs.borderBottomWidth,
                    listFont            : listCs.fontFamily,
                    menuFont            : getComputedStyle(menuItem).fontFamily,
                    monoTableHeaderFont : getComputedStyle(monoTableHeader).fontFamily,
                    placeholderFont     : getComputedStyle(textInput, '::placeholder').fontFamily,
                    rowHeaderFont       : getComputedStyle(rowHeader).fontFamily,
                    tableCellFont       : getComputedStyle(tableCell).fontFamily,
                    tableHeaderFont     : getComputedStyle(tableHeader).fontFamily,
                    textInputFont       : getComputedStyle(textInput).fontFamily,
                    treeBorderStyle     : treeCs.borderBottomStyle,
                    treeBorderWidth     : treeCs.borderBottomWidth,
                    treeFont            : treeCs.fontFamily
                }
            }, ids);

            expect(reading.listFont).toContain('Source Code Pro');
            expect(reading.listBorderStyle).toBe('solid');
            expect(reading.listBorderWidth).toBe('1px');

            expect(reading.treeFont).toContain('Source Code Pro');
            expect(reading.treeBorderStyle).toBe('solid');
            expect(reading.treeBorderWidth).toBe('1px');

            // ComboBox options and MenuList items keep their own fonts despite --neo-list-item-font-family
            expect(reading.comboOptionFont).toContain('Source Sans 3');
            expect(reading.menuFont).toContain('Source Sans 3');

            // Table cells take --neo-table-container-cell-font-family without leaking into headers
            expect(reading.tableCellFont).toContain('Source Code Pro');
            expect(reading.tableHeaderFont).toContain('Source Sans 3');
            expect(reading.monoTableHeaderFont).toContain('Source Code Pro');

            // TextField placeholder overrides independently from input text
            expect(reading.textInputFont).toContain('Source Code Pro');
            expect(reading.placeholderFont).toContain('Source Sans 3');

            // Timeline captions and scheduler row headers override independently and default to grid cell font
            expect(reading.barLabelFont).toContain('Source Sans 3');
            expect(reading.rowHeaderFont).toContain('Source Sans 3');
            expect(reading.fallbackBarLabelFont).toContain('Source Code Pro');
            expect(reading.fallbackRowHdrFont).toContain('Source Code Pro')
        })
    }

    for (const themeCls of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${themeCls}: list, tree, table, placeholder, timeline caption, scheduler row header, and date SelectorContainer preserve defaults`, async ({page}) => {
            await page.setViewportSize({width: 1400, height: 1200});
            const customStack = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;

            await page.evaluate(async () => {
                for (const href of [
                    '/dist/development/css/theme-emmy/Global.css',
                    '/dist/development/css/theme-emmy/date/SelectorContainer.css'
                ]) {
                    if (!document.querySelector(`link[href="${href}"]`)) {
                        const link = document.createElement('link');
                        link.rel  = 'stylesheet';
                        link.href = href;
                        await new Promise((resolve, reject) => {
                            link.onload  = resolve;
                            link.onerror = reject;
                            document.head.appendChild(link)
                        })
                    }
                }
            });

            const ids = await page.evaluate(async ({themeCls, customStack}) => {
                const host = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    flex    : 'none',
                    layout  : {ntype: 'vbox', align: 'stretch'},
                    parentId: 'component-test-viewport',
                    style   : {fontFamily: customStack, gap: '10px', padding: '16px'},
                    theme   : themeCls,
                    width   : 760
                });

                const list = await Neo.worker.App.createNeoInstance({
                    importPath  : '../list/Base.mjs',
                    ntype       : 'list',
                    displayField: 'name',
                    height      : 60,
                    parentId    : host.id,
                    width       : 240,
                    store       : {
                        data : [{id: '1', name: 'Item 1'}],
                        model: {fields: [{name: 'id'}, {name: 'name'}]}
                    }
                });

                const tree = await Neo.worker.App.createNeoInstance({
                    importPath: '../tree/List.mjs',
                    ntype     : 'treelist',
                    height    : 60,
                    parentId  : host.id,
                    width     : 240,
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'parentId'}, {name: 'isLeaf'}, {name: 'name'}]},
                        data       : [{id: '1', parentId: null, isLeaf: true, name: 'Node 1'}]
                    }
                });

                const table = await Neo.worker.App.createNeoInstance({
                    importPath: '../table/Container.mjs',
                    ntype     : 'table-container',
                    height    : 90,
                    parentId  : host.id,
                    width     : 320,
                    columns   : [{dataField: 'name', text: 'Header'}],
                    store     : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'name'}]},
                        data       : [{id: '1', name: 'Row 1'}]
                    }
                });

                const textField = await Neo.worker.App.createNeoInstance({
                    importPath     : '../form/field/Text.mjs',
                    ntype          : 'textfield',
                    labelText      : 'Name',
                    parentId       : host.id,
                    placeholderText: 'Type here',
                    width          : 300
                });

                const schedulerHost = await Neo.worker.App.createNeoInstance({
                    ntype   : 'container',
                    height  : 200,
                    parentId: 'component-test-viewport',
                    style   : {fontFamily: customStack},
                    theme   : themeCls,
                    width   : 720
                });

                const scheduler = await Neo.worker.App.createNeoInstance({
                    importPath     : '../scheduler/Container.mjs',
                    ntype          : 'scheduler',
                    height         : 180,
                    parentId       : schedulerHost.id,
                    width          : 700,
                    timeAxis       : {start: '2024-07-22T08:00:00Z', end: '2024-07-22T18:00:00Z', timeZone: 'UTC', tickUnit: 'hour', tickStep: 2, pxPerMinute: .72},
                    resourceColumns: [{dataField: 'name', text: 'Resource', width: 120, locked: 'start'}],
                    store          : {
                        keyProperty: 'id',
                        model      : {fields: [{name: 'id'}, {name: 'name'}]},
                        data       : [{id: 'r1', name: 'Room 1'}]
                    },
                    eventStore     : {
                        data: [{id: 'e1', resourceId: 'r1', title: 'Session', startDate: '2024-07-22T08:00:00Z', endDate: '2024-07-22T12:00:00Z'}]
                    }
                });

                const defaultDateSelector = await Neo.worker.App.createNeoInstance({
                    importPath: '../date/SelectorContainer.mjs',
                    ntype     : 'date-selector',
                    height    : 220,
                    parentId  : host.id,
                    width     : 260
                });

                const emmyDateSelector = await Neo.worker.App.createNeoInstance({
                    importPath: '../date/SelectorContainer.mjs',
                    ntype     : 'date-selector',
                    height    : 220,
                    parentId  : 'component-test-viewport',
                    theme     : 'neo-theme-emmy-light',
                    width     : 260
                });

                return {
                    defaultDateId  : defaultDateSelector.id,
                    emmyDateId     : emmyDateSelector.id,
                    hostId         : host.id,
                    listId         : list.id,
                    schedulerHostId: schedulerHost.id,
                    schedulerId    : scheduler.id,
                    tableId        : table.id,
                    textId         : textField.id,
                    treeId         : tree.id
                }
            }, {themeCls, customStack});

            rootIds.push(ids.hostId, ids.schedulerHostId, ids.emmyDateId);

            await expect(page.locator(`#${ids.defaultDateId} .neo-today`).first()).toBeVisible();
            await expect(page.locator(`#${ids.emmyDateId} .neo-today`).first()).toBeVisible();
            await expect(page.locator(`#${ids.schedulerId} .neo-timeline-bar-label`).first()).toBeVisible();

            const reading = await page.evaluate(ids => {
                const hostEl      = document.getElementById(ids.hostId),
                      listItem    = document.querySelector(`#${ids.listId} .neo-list-item`),
                      treeItem    = document.querySelector(`#${ids.treeId} .neo-list-item`),
                      tableCell   = document.querySelector(`#${ids.tableId} td.neo-table-cell`),
                      tableHeader = document.querySelector(`#${ids.tableId} .neo-table-header-button`),
                      textInput   = document.querySelector(`#${ids.textId} input.neo-textfield-input`),
                      barLabel    = document.querySelector(`#${ids.schedulerId} .neo-timeline-bar-label`),
                      rowHeader   = document.querySelector(`#${ids.schedulerId} .neo-grid-cell.neo-locked-start`),
                      defaultToday = document.querySelector(`#${ids.defaultDateId} .neo-today`),
                      emmyToday   = document.querySelector(`#${ids.emmyDateId} .neo-today`);

                const listCs = getComputedStyle(listItem),
                      treeCs = getComputedStyle(treeItem);

                return {
                    barLabelFont   : getComputedStyle(barLabel).fontFamily,
                    defaultTodayDec: getComputedStyle(defaultToday).textDecorationLine,
                    emmyTodayDec   : getComputedStyle(emmyToday).textDecorationLine,
                    hostFont       : getComputedStyle(hostEl).fontFamily,
                    listBorderStyle: listCs.borderBottomStyle,
                    listFont       : listCs.fontFamily,
                    placeholderFont: getComputedStyle(textInput, '::placeholder').fontFamily,
                    rowHeaderFont  : getComputedStyle(rowHeader).fontFamily,
                    tableCellFont  : getComputedStyle(tableCell).fontFamily,
                    tableHeaderFont: getComputedStyle(tableHeader).fontFamily,
                    textInputFont  : getComputedStyle(textInput).fontFamily,
                    treeBorderStyle: treeCs.borderBottomStyle,
                    treeFont       : treeCs.fontFamily
                }
            }, ids);

            expect(reading.hostFont).toContain('system-ui');
            expect(reading.listFont).toBe(reading.hostFont);
            expect(reading.listBorderStyle).toBe('none');
            expect(reading.treeFont).toBe(reading.hostFont);
            expect(reading.treeBorderStyle).toBe('none');
            expect(reading.tableCellFont).toBe(reading.hostFont);
            expect(reading.tableHeaderFont).toBe(reading.hostFont);
            expect(reading.placeholderFont).toBe(reading.textInputFont);
            expect(reading.barLabelFont).toBe(reading.hostFont);
            expect(reading.rowHeaderFont).toBe(reading.hostFont);
            expect(reading.defaultTodayDec).toBe('none');
            expect(reading.emmyTodayDec).toBe('underline')
        })
    }
});
