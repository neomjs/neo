import fs                from 'node:fs';
import {test, expect}    from '@playwright/test';
import {themeSheetHrefs} from '../../util/themeSheets.mjs';

/**
 * @summary A disabled button keeps the kind of surface it rests on and never gains one, neither a fill nor a border:
 * transparent at rest stays transparent, borderless at rest stays borderless, filled at rest takes
 * `--neo-color-background-disabled` (the rule beside `.neo-disabled` in `resources/css/src/button/Base.css`). Read
 * in every theme of `resources/theme-map.json` for every `ui`, and a disabled button still tells its state without a
 * fill or border: by its label's colour or by its opacity.
 */

const THEMES = Object.keys(JSON.parse(fs.readFileSync(new URL('../../../../resources/theme-map.json', import.meta.url), 'utf8')).themes),
      UIS    = [null, 'primary', 'secondary', 'ghost', 'tertiary'];

let componentIds = [];

/**
 * Links a theme's Global and Button sheets, then waits for them
 * @param {Object} page  The Playwright page
 * @param {String} theme The theme class, e.g. `neo-theme-blue-slate-light`
 */
const loadThemeStylesheets = (page, theme) => page.evaluate(async hrefs => {
    for (const href of hrefs) {
        const link = document.createElement('link');

        link.rel  = 'stylesheet';
        link.href = href;

        await new Promise((resolve, reject) => {
            link.onload  = resolve;
            link.onerror = () => reject(new Error(`stylesheet did not load: ${href}`));
            document.head.appendChild(link)
        })
    }
}, themeSheetHrefs([theme], ['button.Base']));

/**
 * Puts the theme class on the body, with no competing theme class above it
 * @param {Object} page  The Playwright page
 * @param {String} theme The theme class to apply
 */
const applyTheme = (page, theme) => page.evaluate(name => {
    for (const element of [document.body, document.documentElement]) {
        element.classList.forEach(cls => cls.startsWith('neo-theme-') && element.classList.remove(cls))
    }

    document.body.classList.add(name)
}, theme);

/**
 * Creates a button inside the test viewport
 * @param {Object} page   The Playwright page
 * @param {Object} config Button configs merged over the test defaults, e.g. `{disabled: true, ui: 'ghost'}`
 * @returns {Promise<String>} The button id
 */
async function createButton(page, config) {
    const result = await page.evaluate(config => Neo.worker.App.createNeoInstance(config), {
        importPath: '../button/Base.mjs',
        ntype     : 'button',
        parentId  : 'component-test-viewport',
        text      : 'Surface',
        ...config
    });

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`)
    }

    componentIds.push(result.id);
    await expect(page.locator(`#${result.id}`)).toBeVisible();

    return result.id
}

/**
 * Reads a button's surface (background colour, image and border), its opacity and its label colour
 * @param {Object} page The Playwright page
 * @param {String} id   The button id
 * @returns {Promise<Object>} `{borderColor, borderStyle, borderWidth, color, image, opacity, text}` as computed
 */
const readSurface = (page, id) => page.evaluate(buttonId => {
    const button = document.getElementById(buttonId),
          style  = getComputedStyle(button);

    return {
        borderColor: style.borderTopColor,
        borderStyle: style.borderTopStyle,
        borderWidth: style.borderTopWidth,
        color      : style.backgroundColor,
        image      : style.backgroundImage,
        opacity    : parseFloat(style.opacity),
        text       : getComputedStyle(button.querySelector('.neo-button-text')).color
    }
}, id);

/**
 * Resolves the theme's `--neo-color-background-disabled` on a probe inside the viewport
 * @param {Object} page The Playwright page
 * @returns {Promise<String>} The computed colour
 */
const readDisabledRole = page => page.evaluate(() => {
    const probe = document.createElement('div');

    probe.style.backgroundColor = 'var(--neo-color-background-disabled)';
    document.getElementById('component-test-viewport').appendChild(probe);

    const color = getComputedStyle(probe).backgroundColor;

    probe.remove();
    return color
});

/**
 * The alpha channel of a computed colour, whatever its notation
 * @param {String} color A computed colour: `transparent`, `rgba(…)`, or a notation with `/ alpha`
 * @returns {Number} From 0 to 1
 */
function alphaOf(color) {
    if (color === 'transparent') {
        return 0
    }

    let slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/),
        rgba  = color.match(/^rgba\(.*,\s*([\d.]+)\s*\)$/);

    if (slash) {
        return parseFloat(slash[1]) / (slash[2] ? 100 : 1)
    }

    return rgba ? parseFloat(rgba[1]) : 1
}

/**
 * Whether a surface paints a visible border
 * @param {Object} surface A `readSurface()` result
 * @returns {Boolean} True when border width is positive, style is not none, and colour alpha is positive
 */
const hasBorder = surface =>
    parseFloat(surface.borderWidth) > 0 && surface.borderStyle !== 'none' && alphaOf(surface.borderColor) > 0;

/**
 * Whether a surface paints anything: a visible colour or an image
 * @param {Object} surface A `readSurface()` result
 * @returns {Boolean} True when the colour is visible or an image is set
 */
const hasSurface = surface => alphaOf(surface.color) > 0 || surface.image !== 'none';

test.describe('Neo.button.Base disabled surface', () => {
    test.afterEach(async ({page}) => {
        for (const id of componentIds) {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), id)
        }

        componentIds = []
    });

    for (const theme of THEMES) {
        test(`${theme}: a disabled button keeps the kind of surface it rests on`, async ({page}) => {
            await page.goto('test/playwright/component/apps/empty-viewport/index.html');
            await page.waitForSelector('#component-test-viewport', {state: 'attached'});
            await loadThemeStylesheets(page, theme);
            await applyTheme(page, theme);

            const role = await readDisabledRole(page);

            for (const ui of UIS) {
                const rest     = await readSurface(page, await createButton(page, {ui})),
                      disabled = await readSurface(page, await createButton(page, {disabled: true, ui}));

                expect(hasSurface(disabled), `${theme} ${ui}: a surface when disabled exactly when one at rest (rest ${rest.color} ${rest.image}, disabled ${disabled.color} ${disabled.image})`)
                    .toBe(hasSurface(rest));

                if (!hasBorder(rest)) {
                    expect(hasBorder(disabled), `${theme} ${ui}: never gains a visible border when disabled (rest ${rest.borderWidth} ${rest.borderStyle} ${rest.borderColor}, disabled ${disabled.borderWidth} ${disabled.borderStyle} ${disabled.borderColor})`)
                        .toBe(false)
                }

                if (ui === 'ghost') {
                    expect(disabled.borderWidth, `${theme} ghost: disabled preserves rest border width (${rest.borderWidth} → ${disabled.borderWidth})`)
                        .toBe(rest.borderWidth)
                }

                if (alphaOf(disabled.color) > 0) {
                    expect(disabled.color, `${theme} ${ui}: a disabled fill is --neo-color-background-disabled`).toBe(role)
                }

                expect(disabled.text !== rest.text || disabled.opacity < rest.opacity, `${theme} ${ui}: told apart by its label colour (${rest.text} → ${disabled.text}) or its opacity (${rest.opacity} → ${disabled.opacity})`)
                    .toBe(true)
            }
        })
    }
});
