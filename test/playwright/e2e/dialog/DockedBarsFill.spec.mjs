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

// The theme-base pair. A legacy theme loads no theme-base binding, so its bars keep its own toolbar paint
for (const theme of ['neo-theme-neo-dark', 'neo-theme-neo-light']) {
    test(`${theme}: the dialog's docked header and footer bars paint the dialog's own fill`, async ({page}) => {
        await page.goto(`/examples/dialog/index.html?theme=${theme}`);

        const dialog = page.locator('.neo-dialog').first();

        await expect(dialog.locator('input[name="name"]')).toBeFocused();

        const paints = await dialog.evaluate((element, paintSource) => {
            const paint = new Function(`return (${paintSource})`)();

            return {
                body  : paint(element.querySelector(':scope > .neo-container:not(.neo-toolbar)')),
                footer: paint(element.querySelector('.neo-footer-toolbar')),
                header: paint(element.querySelector('.neo-header-toolbar')),
                theme : [...element.classList].find(name => name.startsWith('neo-theme-'))
            }
        }, paintOf.toString());

        console.log(theme, JSON.stringify(paints));

        expect(paints.theme).toBe(theme);
        expect(paints.header).toBe(paints.body);
        expect(paints.footer).toBe(paints.body)
    });
}
