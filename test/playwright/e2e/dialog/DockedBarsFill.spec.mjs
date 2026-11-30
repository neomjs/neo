import {expect, test} from '../../fixtures.mjs';

/**
 * @summary The paint a reader sees on an element: its own background, or, while it is transparent, the first
 * ancestor's that is not.
 * @param {HTMLElement} element
 * @returns {String}
 */
const paintOf = element => {
    let node = element;

    while (node) {
        const {backgroundColor} = getComputedStyle(node);

        if (backgroundColor !== 'rgba(0, 0, 0, 0)' && backgroundColor !== 'transparent') return backgroundColor;
        node = node.parentElement
    }

    return null
};

/**
 * @summary Opens `examples/dialog` in a theme and reads the paint of the dialog's body and its docked bars.
 * @param {Object} page
 * @param {String} theme
 * @param {String} [style] CSS an app adds on top
 * @returns {Promise<Object>} `{body, footer, header, theme}`
 */
async function dialogPaints(page, theme, style) {
    await page.goto(`/examples/dialog/index.html?theme=${theme}`);

    const dialog = page.locator('.neo-dialog').first();

    await expect(dialog.locator('input[name="name"]')).toBeFocused();

    if (style) await page.addStyleTag({content: style});

    return dialog.evaluate((element, paintSource) => {
        const paint = new Function(`return (${paintSource})`)();

        return {
            body  : paint(element.querySelector(':scope > .neo-container:not(.neo-toolbar)')),
            footer: paint(element.querySelector('.neo-footer-toolbar')),
            header: paint(element.querySelector('.neo-header-toolbar')),
            theme : [...element.classList].find(name => name.startsWith('neo-theme-'))
        }
    }, paintOf.toString())
}

// A bar docked in a raised instance reads that instance's fill
for (const theme of ['neo-theme-neo-dark', 'neo-theme-neo-light']) {
    test(`${theme}: the dialog's docked header and footer bars paint the dialog's own fill`, async ({page}) => {
        const paints = await dialogPaints(page, theme);

        expect(paints.theme).toBe(theme);
        expect(paints.header).toBe(paints.body);
        expect(paints.footer).toBe(paints.body)
    });
}

test('neo-theme-neo-dark: a fill set on one dialog reaches its docked bars', async ({page}) => {
    const paints = await dialogPaints(page, 'neo-theme-neo-dark', '.neo-dialog {--neo-dialog-background-color: rgb(30, 52, 64)}');

    expect(paints.body).toBe('rgb(30, 52, 64)');
    expect(paints.header).toBe('rgb(30, 52, 64)');
    expect(paints.footer).toBe('rgb(30, 52, 64)')
});

// The classic themes keep their released bars, measured on 14.0
test('neo-theme-dark: the dialog keeps its released toolbar bars on its own fill', async ({page}) => {
    const paints = await dialogPaints(page, 'neo-theme-dark');

    expect(paints.theme).toBe('neo-theme-dark');
    expect(paints.body).toBe('rgb(43, 43, 43)');
    expect(paints.header).toBe('rgb(50, 50, 50)');
    expect(paints.footer).toBe('rgb(50, 50, 50)')
});

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
    test(`${theme}: docked header and footer bars paint raised: true and restore the dialog fill when cleared`, async ({page, neuralLink}) => {
        await page.goto(`/examples/dialog/index.html?theme=${theme}`);

        const nlApp  = await neuralLink.connectToApp('Neo.examples.dialog'),
              dialog = page.locator('.neo-dialog').first();

        await expect(dialog.locator('input[name="name"]')).toBeFocused();
        await page.addStyleTag({content: '.neo-dialog {--neo-dialog-background-color: rgb(30, 52, 64)}'});

        const {elevation, footerId, headerId, raisedFill} = await dialog.evaluate(element => {
            const probe = document.createElement('div');
            element.appendChild(probe);
            probe.style.backgroundColor = 'var(--neo-container-raised-background-color)';
            probe.style.boxShadow       = 'var(--neo-container-raised-box-shadow)';

            const style      = getComputedStyle(probe),
                  raisedFill = style.backgroundColor,
                  elevation  = style.boxShadow;

            probe.remove();

            return {
                elevation,
                footerId: element.querySelector('.neo-footer-toolbar').id,
                headerId: element.querySelector('.neo-header-toolbar').id,
                raisedFill
            }
        });

        await nlApp.setProperties(headerId, {raised: true});
        await nlApp.setProperties(footerId, {raised: true});
        await expect(dialog.locator('.neo-header-toolbar')).toHaveClass(/neo-raised/);
        await expect(dialog.locator('.neo-footer-toolbar')).toHaveClass(/neo-raised/);

        const whenRaised = await dialog.evaluate((element, paintSource) => {
            const paint  = new Function(`return (${paintSource})`)(),
                  header = element.querySelector('.neo-header-toolbar'),
                  footer = element.querySelector('.neo-footer-toolbar');

            return {
                footerOwn   : getComputedStyle(footer).backgroundColor,
                footerPaint : paint(footer),
                footerShadow: getComputedStyle(footer).boxShadow,
                headerOwn   : getComputedStyle(header).backgroundColor,
                headerPaint : paint(header),
                headerShadow: getComputedStyle(header).boxShadow
            }
        }, paintOf.toString());

        expect(whenRaised.headerOwn).toBe(raisedFill);
        expect(whenRaised.headerPaint).toBe(raisedFill);
        expect(whenRaised.headerShadow).toBe(elevation);
        expect(whenRaised.footerOwn).toBe(raisedFill);
        expect(whenRaised.footerPaint).toBe(raisedFill);
        expect(whenRaised.footerShadow).toBe(elevation);

        await nlApp.setProperties(headerId, {raised: false});
        await nlApp.setProperties(footerId, {raised: false});
        await expect(dialog.locator('.neo-header-toolbar')).not.toHaveClass(/neo-raised/);
        await expect(dialog.locator('.neo-footer-toolbar')).not.toHaveClass(/neo-raised/);

        const whenCleared = await dialog.evaluate((element, paintSource) => {
            const paint  = new Function(`return (${paintSource})`)(),
                  header = element.querySelector('.neo-header-toolbar'),
                  footer = element.querySelector('.neo-footer-toolbar');

            return {
                footerPaint : paint(footer),
                footerShadow: getComputedStyle(footer).boxShadow,
                headerPaint : paint(header),
                headerShadow: getComputedStyle(header).boxShadow
            }
        }, paintOf.toString());

        expect(whenCleared.headerPaint).toBe('rgb(30, 52, 64)');
        expect(whenCleared.headerShadow).toBe('none');
        expect(whenCleared.footerPaint).toBe('rgb(30, 52, 64)');
        expect(whenCleared.footerShadow).toBe('none')
    });
}

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
    test(`${theme}: desktop AppWindow header bar paints raised: true and restores its glass fill when cleared`, async ({page, neuralLink}) => {
        await page.goto(`/examples/desktop/basic/index.html?theme=${theme}`);

        const nlApp = await neuralLink.connectToApp('DesktopBasic'),
              icon  = page.locator('.neo-desktop-launcher .neo-list-item:not(.neo-list-header)').filter({hasText: 'Notes'});

        await expect(icon).toBeVisible();
        await icon.dblclick();

        const appWindow = page.locator('.neo-dialog.neo-desktop-app-window').filter({hasText: 'Notes'}).first();

        await expect(appWindow).toBeVisible();

        const {atRestOwn, elevation, headerColor, headerId, raisedFill} = await appWindow.evaluate(element => {
            const header = element.querySelector('.neo-header-toolbar'),
                  probe  = document.createElement('div');

            element.appendChild(probe);
            probe.style.backgroundColor = 'var(--neo-container-raised-background-color)';
            probe.style.boxShadow       = 'var(--neo-container-raised-box-shadow)';

            const style      = getComputedStyle(probe),
                  raisedFill = style.backgroundColor,
                  elevation  = style.boxShadow;

            probe.remove();

            return {
                atRestOwn  : getComputedStyle(header).backgroundColor,
                elevation,
                headerColor: getComputedStyle(header.querySelector('.neo-panel-header-text')).color,
                headerId   : header.id,
                raisedFill
            }
        });

        expect(atRestOwn).toBe('rgba(0, 0, 0, 0)');

        await nlApp.setProperties(headerId, {raised: true});
        await expect(appWindow.locator('.neo-header-toolbar')).toHaveClass(/neo-raised/);

        const whenRaised = await appWindow.evaluate(element => {
            const header = element.querySelector('.neo-header-toolbar');

            return {
                headerColor : getComputedStyle(header.querySelector('.neo-panel-header-text')).color,
                headerOwn   : getComputedStyle(header).backgroundColor,
                headerShadow: getComputedStyle(header).boxShadow
            }
        });

        expect(whenRaised.headerOwn).toBe(raisedFill);
        expect(whenRaised.headerShadow).toBe(elevation);
        expect(whenRaised.headerColor).toBe(headerColor);

        await nlApp.setProperties(headerId, {raised: false});
        await expect(appWindow.locator('.neo-header-toolbar')).not.toHaveClass(/neo-raised/);

        const whenCleared = await appWindow.evaluate(element => {
            const header = element.querySelector('.neo-header-toolbar');

            return {
                headerOwn   : getComputedStyle(header).backgroundColor,
                headerShadow: getComputedStyle(header).boxShadow
            }
        });

        expect(whenCleared.headerOwn).toBe('rgba(0, 0, 0, 0)');
        expect(whenCleared.headerShadow).toBe('none')
    });
}
