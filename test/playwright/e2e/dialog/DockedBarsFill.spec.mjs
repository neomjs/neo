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
