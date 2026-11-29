import {test, expect} from '@playwright/test';

import {
    ELEMENT_SET,
    PROPERTIES,
    diffSnapshots,
    enforceScheme,
    readElements,
    resolveOwners
} from '../../../../../buildScripts/util/theme-release-compare.mjs';

/**
 * @summary The in-page reads of `buildScripts/util/theme-release-compare.mjs` against a real DOM: what an element
 * paints, what it paints on, and which custom property a differing value is measured to flow through.
 */
test.describe('theme-release-compare — the in-page reads', () => {
    test('requires the Portal body and viewport to agree at launch and after a toggle', async ({page}) => {
        const dark  = 'neo-theme-neo-dark',
              light = 'neo-theme-neo-light';

        await page.setContent(`
            <body class="${dark}">
                <main class="neo-viewport ${dark}">
                    <button data-ref="theme-switch-button">Switch Theme</button>
                </main>
            </body>`);

        expect(await enforceScheme(page, dark, 1000)).toEqual({observed: dark, via: 'load'});

        const toggle = page.getByRole('button', {name: 'Switch Theme'});

        await toggle.evaluate((button, theme) => {
            button.addEventListener('click', () => {document.body.className = theme}, {once: true})
        }, light);

        expect(await enforceScheme(page, light, 750)).toEqual({observed: null, via: null});
        expect(await enforceScheme(page, light, 750), 'a body-only match is also invalid at launch')
            .toEqual({observed: null, via: null});

        await toggle.evaluate((button, theme) => {
            button.addEventListener('click', () => {
                document.body.className = theme;
                button.closest('.neo-viewport').className = `neo-viewport ${theme}`
            }, {once: true})
        }, light);

        expect(await enforceScheme(page, light, 1000)).toEqual({observed: light, via: 'switcher'});
        expect(await enforceScheme(page, light, 1000)).toEqual({observed: light, via: 'load'})
    });

    test('cycles the workbench through supported themes and leaves an unavailable scheme unverified', async ({page}) => {
        const themes = ['neo-theme-dark', 'neo-theme-light', 'neo-theme-neo-light'];

        await page.setContent(`
            <body class="${themes[0]}">
                <main class="neo-viewport">
                    <button class="neo-button-theme-switch">Next theme</button>
                </main>
            </body>`);

        await page.getByRole('button', {name: 'Next theme'}).evaluate((button, choices) => {
            let index = 0;

            button.addEventListener('click', () => {
                index = (index + 1) % choices.length;
                document.body.className = choices[index]
            })
        }, themes);

        expect(await enforceScheme(page, themes[2], 1000)).toEqual({observed: themes[2], via: 'switcher'});
        expect(await enforceScheme(page, 'neo-theme-neo-dark', 1000)).toEqual({observed: themes[2], via: null})
    });

    test('reports text-host typography changes and measures the variables their labels paint through', async ({page}) => {
        await page.setContent(`
            <style>
                :root        {--neo-color-text-muted: rgb(62, 68, 88); --neo-control-font-size: 20px; --neo-font-weight-bold: 600}
                .neo-button  {--neo-button-label-color: var(--neo-color-text-muted); font-size: 14px; font-weight: 400; height: 30px; padding-left: 12px}
                .neo-button  {& .neo-button-text {
                    --neo-button-label-weight: var(--neo-font-weight-bold);
                    color: var(--neo-button-label-color);
                    font-size: var(--neo-control-font-size);
                    font-weight: var(--neo-button-label-weight);
                }}
                .neo-toolbar {background-color: rgb(255, 255, 255)}
            </style>
            <div class="neo-toolbar"><div class="neo-button"><span class="neo-button-text">Save</span></div></div>`);

        const elements = await page.evaluate(readElements, {elementSet: ELEMENT_SET, properties: PROPERTIES, perGroup: 6}),
              button   = elements.find(item => item.group === 'button');

        expect(button.values.color).toBe('rgba(62, 68, 88, 1)');
        expect(button.values['font-size']).toBe('20px');
        expect(button.values['font-weight']).toBe('600');
        expect(button.values['padding-left']).toBe('12px');
        expect(button.backdrop.color).toBe('rgba(255, 255, 255, 1)');

        const [color, fontSize, fontWeight] = await page.evaluate(resolveOwners, [
            {group: 'button', index: 0, property: 'color'},
            {group: 'button', index: 0, property: 'font-size'},
            {group: 'button', index: 0, property: 'font-weight'}
        ]);

        expect(color).toEqual({variable: '--neo-button-label-color', declared: 'var(--neo-color-text-muted)'});
        expect(fontSize.variable).toBe('--neo-control-font-size');
        expect(fontWeight).toEqual({variable: '--neo-button-label-weight', declared: 'var(--neo-font-weight-bold)'});

        await page.locator('.neo-button-text').evaluate(label => {
            label.style.setProperty('--neo-control-font-size', '18px');
            label.style.setProperty('--neo-button-label-weight', '500')
        });

        const updated = await page.evaluate(readElements, {elementSet: ELEMENT_SET, properties: PROPERTIES, perGroup: 6});

        expect(diffSnapshots(elements, updated).filter(row => row.group === 'button').map(({property, released, dev}) => [property, released, dev]))
            .toEqual([['font-size', '20px', '18px'], ['font-weight', '600', '500']])
    });

    test('a probe restores an inline !important value, and a button two groups sample keeps both markers', async ({page}) => {
        await page.setContent(`
            <style>
                .neo-button {font-size: var(--neo-button-font-size, 12px); color: var(--neo-button-label-color, rgb(1, 2, 3))}
            </style>
            <div class="neo-button neo-tab-header-button" style="--neo-button-font-size: 20px !important"><span class="neo-button-text">Tab</span></div>`);

        const elements = await page.evaluate(readElements, {elementSet: ELEMENT_SET, properties: PROPERTIES, perGroup: 6});

        expect(elements.filter(item => item.values['font-size'] === '20px').map(item => item.group).sort()).toEqual(['button', 'tab']);

        const [buttonSize, tabSize] = await page.evaluate(resolveOwners, [
            {group: 'button', index: 0, property: 'font-size'},
            {group: 'tab',    index: 0, property: 'font-size'}
        ]);

        expect(buttonSize, 'the first group still finds its sample').toEqual({variable: '--neo-button-font-size', declared: '20px'});
        expect(tabSize).toEqual({variable: '--neo-button-font-size', declared: '20px'});

        expect(await page.locator('.neo-button').evaluate(el => [
            el.style.getPropertyValue('--neo-button-font-size'), el.style.getPropertyPriority('--neo-button-font-size'), getComputedStyle(el).fontSize
        ]), 'the inline value, its priority and the size it paints survive the probes').toEqual(['20px', 'important', '20px'])
    });

    test('names a declaration only when it is the one that wins, not one that resolves to the same value', async ({page}) => {
        await page.setContent(`
            <style>
                .neo-button {--neo-button-font-size: 12px; font-size: var(--neo-button-font-size)}
            </style>
            <div class="neo-button" id="tie"  style="--neo-button-font-size: var(--neo-button-min-height) !important; --neo-button-min-height: 12px"><span class="neo-button-text">Tie</span></div>
            <div class="neo-button" id="wins" style="--neo-button-font-size: var(--neo-button-min-height) !important; --neo-button-min-height: 20px"><span class="neo-button-text">Wins</span></div>`);

        await page.evaluate(readElements, {elementSet: ELEMENT_SET, properties: PROPERTIES, perGroup: 6});

        const [tie, wins] = await page.evaluate(resolveOwners, [
            {group: 'button', index: 0, property: 'font-size'},
            {group: 'button', index: 1, property: 'font-size'}
        ]);

        expect(tie,  'the winning and the losing declaration both resolve to 12px').toEqual({variable: '--neo-button-font-size', declared: null});
        expect(wins, 'removing the winner alone moves the value').toEqual({variable: '--neo-button-font-size', declared: 'var(--neo-button-min-height)'});

        expect(await page.locator('#tie').evaluate(el => getComputedStyle(el).fontSize), 'the probes restore what they removed').toBe('12px')
    })
});
