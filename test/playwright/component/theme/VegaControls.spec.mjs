import {test, expect} from '@playwright/test';

let rootIds = [];

/**
 * @summary Mounts a themed host holding a primary button and an empty field showing an error, and waits for the host
 * to wear the theme: a theme the window has not painted yet loads at runtime, and until it lands the host wears the
 * inherited one (#23535).
 * @param {import('@playwright/test').Page} page
 * @param {String} theme The theme class
 * @returns {Promise<{button: String, host: String, plain: String}>} Component ids
 */
async function mountControls(page, theme) {
    const ids = await page.evaluate(async theme => {
        const create = async config => {
            const result = await Neo.worker.App.createNeoInstance(config);

            if (!result.success) {
                throw new Error(`Component creation failed: ${result.error?.message || result.error}`)
            }

            return result.id
        };

        const host = await create({
            flex    : 'none',
            layout  : {ntype: 'vbox', align: 'start'},
            ntype   : 'container',
            parentId: 'component-test-viewport',
            style   : {gap: '16px', padding: '16px'},
            theme,
            width   : 400
        });

        return {
            host,
            button : await create({importPath: '../button/Base.mjs', ntype: 'button', parentId: host, text: 'Deposit', ui: 'primary'}),
            plain  : await create({importPath: '../form/field/Text.mjs', ntype: 'textfield', parentId: host, error: 'Required', labelPosition: 'top', labelText: 'Variety', width: 240})
        }
    }, theme);

    rootIds.push(ids.host);
    await expect(page.locator(`#${ids.host}`)).toHaveClass(new RegExp(`\\b${theme}\\b`));
    await expect(page.locator(`#${ids.button}`)).toBeVisible();
    await expect(page.locator(`#${ids.plain} .neo-textfield-error`)).toBeVisible();

    return ids
}

/**
 * @summary A field's metrics: its box beside the button's height, the value's and the label's sizes, and the error's
 * size.
 * @param {import('@playwright/test').Page} page
 * @param {Object} ids From {@link mountControls}
 * @returns {Promise<Object>}
 */
function fieldMetrics(page, ids) {
    return page.evaluate(ids => {
        const el     = (id, sel) => document.getElementById(id).querySelector(sel),
              height = node => node.getBoundingClientRect().height,
              size   = node => getComputedStyle(node).fontSize;

        return {
            button      : height(document.getElementById(ids.button)),
            errorSize   : size(el(ids.plain, '.neo-textfield-error')),
            inputBox    : height(el(ids.plain, '.neo-input-wrapper')),
            labelSize   : size(el(ids.plain, '.neo-textfield-label')),
            valueSize   : size(el(ids.plain, 'input'))
        }
    }, ids)
}

/**
 * @summary The OKLCH lightness of an element's background, as Chromium computes an `oklch()` palette grade.
 * @param {import('@playwright/test').Locator} locator
 * @returns {Promise<Number>}
 */
async function fillLightness(locator) {
    const color = await locator.evaluate(node => getComputedStyle(node).backgroundColor);

    return Number(color.match(/^oklch\(([\d.]+)/)?.[1] ?? NaN)
}

test.beforeEach(async ({page}) => {
    rootIds = [];
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'})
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

// Lightness of the primary fill. It rests one grade inside the scale's end, so hover and press step away from the
// page: darker by day, lighter by night. A step toward the page read as disabled (#23525)
const primaryFill = {
    'neo-theme-vega-light': {rest: 0.39,  hover: 0.28, active: 0.168},
    'neo-theme-vega-dark' : {rest: 0.875, hover: 0.96, active: 0.985}
};

for (const [theme, fill] of Object.entries(primaryFill)) {
    test(`${theme}: the primary steps away from the page and shows no ripple; a field is the height of its button`, async ({page}) => {
        const ids    = await mountControls(page, theme),
              button = page.locator(`#${ids.button}`);

        expect(await fillLightness(button)).toBe(fill.rest);

        await button.hover();
        await expect.poll(() => fillLightness(button)).toBe(fill.hover);

        await page.mouse.down();
        await expect.poll(() => fillLightness(button)).toBe(fill.active);
        await page.mouse.up();

        // An achromatic veil can only move the fill along the axis that also reads as disabled
        expect(await button.evaluate(node => getComputedStyle(node).getPropertyValue('--neo-button-primary-ripple-background-color').trim())).toBe('transparent');

        const metrics = await fieldMetrics(page, ids);

        expect(metrics.button).toBe(32);
        expect(metrics.inputBox).toBe(metrics.button);
        expect(metrics.valueSize).toBe(metrics.labelSize);
        expect(metrics.valueSize).toBe('16px');
        expect(metrics.errorSize).toBe('12px')
    })
}

test('a theme that does not size the error text keeps the Engine\'s 11px', async ({page}) => {
    const metrics = await fieldMetrics(page, await mountControls(page, 'neo-theme-neo-light'));

    expect(metrics.errorSize).toBe('11px')
});
