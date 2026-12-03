import {test, expect}    from '@playwright/test';
import {toRgb}           from '../../util/srgb.mjs';
import {themeSheetHrefs} from '../../util/themeSheets.mjs';

/**
 * @summary `Neo.button.Base#pressed` sets a pressed button apart from its rest state in the role-based themes
 * (`neo-theme-neo-*` and `neo-theme-light`/`neo-theme-dark`), for every `ui`, with a readable label, and keeps that
 * look under the pointer. Cyberpunk keeps what it drew before (hover tint under the pointer). A tab header button
 * keeps its own background when pressed, even when the button stylesheet loads after the tab's.
 */

const ROLE_THEMES   = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-light', 'neo-theme-dark'],
      LEGACY_THEMES = ['neo-theme-cyberpunk'],
      UIS           = [null, 'primary', 'secondary', 'ghost', 'tertiary'],
      PRIMARY_BG    = {
          'neo-theme-neo-light': 'rgb(62, 99, 221)',
          'neo-theme-neo-dark' : 'rgb(62, 99, 221)',
          'neo-theme-light'    : 'rgb(76, 115, 150)',
          'neo-theme-dark'     : 'rgb(76, 115, 150)'
      },
      BORDER_ACCENT = {
          'neo-theme-neo-light': 'rgb(62, 99, 221)',
          'neo-theme-neo-dark' : 'rgb(62, 99, 221)',
          'neo-theme-light'    : 'rgb(76, 115, 150)',
          'neo-theme-dark'     : 'rgb(123, 163, 199)'
      };

let componentIds = [];

/**
 * Links a stylesheet and waits for it
 * @param {Object} page
 * @param {String[]} hrefs
 */
const linkStylesheets = (page, hrefs) => page.evaluate(async hrefs => {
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
}, hrefs);

/**
 * Each theme's button values and Global sheets, and neo-light's tab values
 * @param {Object} page
 */
const loadThemeStylesheets = page => linkStylesheets(page, [
    ...themeSheetHrefs([...ROLE_THEMES, ...LEGACY_THEMES], ['button.Base']),
    ...themeSheetHrefs(['neo-theme-neo-light'], ['tab.header.Button'])
]);

/**
 * Replaces the document theme without keeping a competing theme ancestor
 * @param {Object} page
 * @param {String} theme
 */
const applyTheme = (page, theme) => page.evaluate(name => {
    for (const element of [document.body, document.documentElement]) {
        element.classList.forEach(cls => cls.startsWith('neo-theme-') && element.classList.remove(cls))
    }

    document.body.classList.add(name)
}, theme);

/**
 * Reads a button's background, label colour and top border colour, as sRGB
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Object>}
 */
const readColors = async (page, id) => Object.fromEntries(Object.entries(await page.evaluate(buttonId => {
    const button = document.getElementById(buttonId),
          style  = getComputedStyle(button),
          probe  = document.createElement('div');

    probe.style.backgroundColor = 'var(--neo-color-background-surface)';
    document.body.appendChild(probe);

    const surface = getComputedStyle(probe).backgroundColor;

    probe.remove();

    return {
        background : style.backgroundColor,
        border     : style.borderTopColor,
        borderStyle: style.borderTopStyle,
        borderWidth: style.borderTopWidth,
        surface,
        text       : getComputedStyle(button.querySelector('.neo-button-text')).color
    }
}, id)).map(([key, value]) => [key, toRgb(value)]));

/**
 * Reads a button's colours with the pointer over it
 * @param {Object} page
 * @param {String} id
 * @returns {Promise<Object>}
 */
async function readHovered(page, id) {
    await page.hover(`#${id}`);

    const colors = await readColors(page, id);

    await page.mouse.move(0, 0);

    return colors
}

/**
 * WCAG 2.2 contrast ratio of two opaque `rgb()` colours
 * @param {String} a
 * @param {String} b
 * @returns {Number}
 */
function contrast(a, b) {
    const luminance = rgb => {
        const [r, g, bl] = rgb.match(/[\d.]+/g).slice(0, 3).map(value => {
            value /= 255;
            return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
        });

        return .2126 * r + .7152 * g + .0722 * bl
    };

    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);

    return (light + .05) / (dark + .05)
}

const idOf = (ui, pressed) => `pressed-${ui || 'default'}-${pressed ? 'on' : 'off'}`;

test.describe('Neo.button.Base — pressed', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        await loadThemeStylesheets(page);

        componentIds = await page.evaluate(async uis => {
            const ids = [];

            for (const [index, ui] of uis.entries()) {
                for (const pressed of [false, true]) {
                    const result = await Neo.worker.App.createNeoInstance({
                        id        : `pressed-${ui || 'default'}-${pressed ? 'on' : 'off'}`,
                        importPath: '../button/Base.mjs',
                        ntype     : 'button',
                        parentId  : 'component-test-viewport',
                        pressed,
                        style     : {left: `${index * 160}px`, position: 'absolute', top: pressed ? '60px' : '0px'},
                        text      : `${ui || 'default'} ${pressed}`,
                        ui
                    });

                    if (!result.success) {
                        throw new Error(`Button creation failed: ${result.error.message}`)
                    }

                    ids.push(result.id)
                }
            }

            for (const pressed of [false, true]) {
                const result = await Neo.worker.App.createNeoInstance({
                    id        : `pressed-tab-${pressed ? 'on' : 'off'}`,
                    importPath: '../tab/header/Button.mjs',
                    ntype     : 'tab-header-button',
                    parentId  : 'component-test-viewport',
                    pressed,
                    style     : {left: `${pressed ? 160 : 0}px`, position: 'absolute', top: '120px'},
                    text      : `tab ${pressed}`
                });

                if (!result.success) {
                    throw new Error(`Tab header button creation failed: ${result.error.message}`)
                }

                ids.push(result.id)
            }

            return ids
        }, UIS);

        await Promise.all(componentIds.map(id => page.waitForSelector(`#${id}`, {state: 'attached'})))
    });

    test.afterEach(async ({page}) => {
        await page.evaluate(async ids => {
            for (const id of ids) {
                await Neo.worker.App.destroyNeoInstance(id)
            }
        }, componentIds);

        componentIds = []
    });

    for (const theme of ROLE_THEMES) {
        test(`${theme}: default ui is neutral bordered, primary ui is filled CTA, and each ui draws its pressed state with readable contrast`, async ({page}) => {
            await applyTheme(page, theme);

            for (const ui of UIS) {
                const rest    = await readColors(page, idOf(ui, false)),
                      pressed = await readColors(page, idOf(ui, true)),
                      name    = ui || 'default';

                expect(pressed.background, `${name}: pressed background`).not.toBe(rest.background);
                expect(contrast(pressed.text, pressed.background), `${name}: pressed label contrast`).toBeGreaterThanOrEqual(4.5);
                expect(await readHovered(page, idOf(ui, true)), `${name}: hovered pressed`).toEqual(pressed)
            }

            const defaultRest   = await readColors(page, idOf(null, false)),
                  secondaryRest = await readColors(page, idOf('secondary', false)),
                  primaryRest   = await readColors(page, idOf('primary', false)),
                  primaryBg     = PRIMARY_BG[theme],
                  borderAccent  = BORDER_ACCENT[theme];

            expect(defaultRest.background, 'default (ui: null) rest surface is neutral transparent').toBe('rgba(0, 0, 0, 0)');
            expect(defaultRest.borderWidth, 'default (ui: null) rest border width is 1px').toBe('1px');
            expect(defaultRest.borderStyle, 'default (ui: null) rest border style is solid').toBe('solid');
            expect(defaultRest.border, 'default (ui: null) rest border is neutral').toBe(secondaryRest.border);
            expect(defaultRest.border, 'default (ui: null) rest border is visible').not.toBe('rgba(0, 0, 0, 0)');
            expect(defaultRest.border, 'default (ui: null) rest border is not primary CTA accent').not.toBe(primaryBg);
            expect(defaultRest.text, 'default (ui: null) rest label is neutral text').toBe(secondaryRest.text);
            expect(contrast(defaultRest.text, defaultRest.surface), 'default: rest label contrast on neutral surface').toBeGreaterThanOrEqual(4.5);
            expect((await readColors(page, idOf(null, true))).border, 'default: pressed border').toBe(borderAccent);
            expect((await readColors(page, idOf('secondary', true))).border, 'secondary: pressed border').toBe(borderAccent);
            expect(primaryRest.background, 'primary (ui: primary) rest surface is filled CTA accent').toBe(primaryBg);
            expect(contrast(primaryRest.text, primaryRest.background), 'primary: rest label contrast').toBeGreaterThanOrEqual(4.5)
        })
    }

    for (const theme of LEGACY_THEMES) {
        test(`${theme}: a pressed button keeps the colours it drew before`, async ({page}) => {
            await applyTheme(page, theme);

            for (const ui of UIS) {
                // Cyberpunk's default, primary, and tertiary buttons draw their hover tint on a pressed button under the pointer
                const hoverTint = theme === 'neo-theme-cyberpunk' && (ui === null || ui === 'primary' || ui === 'tertiary'),
                      expected  = hoverTint ? await readHovered(page, idOf(ui, false)) : await readColors(page, idOf(ui, false)),
                      pressed   = await readColors(page, idOf(ui, true)),
                      name      = ui || 'default';

                expect(pressed.background, `${name}: pressed background`).toBe(expected.background);
                expect(pressed.text, `${name}: pressed label`).toBe(expected.text)
            }
        })
    }

    test('a pressed tab header keeps its own background, even when the button stylesheet loads after the tab one', async ({page}) => {
        await applyTheme(page, 'neo-theme-neo-light');
        await linkStylesheets(page, ['/dist/development/css/src/button/Base.css']);

        expect((await readColors(page, 'pressed-tab-on')).background).toBe((await readColors(page, 'pressed-tab-off')).background)
    });

    test('Classic Dark isolates pressed/disabled flat backgrounds without breaking inherited gradients or nested themes', async ({page}) => {
        const readBackgroundImage = id => page.evaluate(
            buttonId => getComputedStyle(document.getElementById(buttonId)).backgroundImage,
            id
        );

        const gradient = 'linear-gradient(rgb(10, 20, 30), rgb(40, 50, 60))',
              extraIds = [];

        try {
            for (const [index, ui] of [null, 'secondary'].entries()) {
                const id = `pressed-${ui || 'default'}-disabled`;

                await page.evaluate(async ({id, index, ui}) => {
                    const result = await Neo.worker.App.createNeoInstance({
                        disabled  : true,
                        id,
                        importPath: '../button/Base.mjs',
                        ntype     : 'button',
                        parentId  : 'component-test-viewport',
                        style     : {left: `${index * 160}px`, position: 'absolute', top: '180px'},
                        text      : `${ui || 'default'} disabled`,
                        ui
                    });

                    if (!result.success) {
                        throw new Error(`Disabled button creation failed: ${result.error.message}`)
                    }
                }, {id, index, ui});

                await page.waitForSelector(`#${id}`, {state: 'attached'});
                extraIds.push(id)
            }

            // 1. Neo Light preserves an ancestor-inherited --neo-button-background-image across rest, pressed, and disabled
            await applyTheme(page, 'neo-theme-neo-light');
            await page.evaluate(value => {
                document.getElementById('component-test-viewport').style.setProperty('--neo-button-background-image', value)
            }, gradient);

            expect(await readBackgroundImage('pressed-default-off'), 'neo-light rest inherits gradient').toBe(gradient);
            expect(await readBackgroundImage('pressed-default-on'), 'neo-light pressed preserves gradient').toBe(gradient);
            expect(await readBackgroundImage('pressed-default-disabled'), 'neo-light disabled preserves gradient').toBe(gradient);

            await page.evaluate(() => {
                document.getElementById('component-test-viewport').style.removeProperty('--neo-button-background-image')
            });

            // 2. Classic Dark draws bevel gradients at rest and paints flat ('none') when pressed or disabled
            await applyTheme(page, 'neo-theme-dark');

            expect(await readBackgroundImage('pressed-default-off'), 'classic-dark default rest gradient').toMatch(/^linear-gradient\(/);
            expect(await readBackgroundImage('pressed-secondary-off'), 'classic-dark secondary rest gradient').toMatch(/^linear-gradient\(/);
            expect(await readBackgroundImage('pressed-default-on'), 'classic-dark default pressed flat').toBe('none');
            expect(await readBackgroundImage('pressed-secondary-on'), 'classic-dark secondary pressed flat').toBe('none');
            expect(await readBackgroundImage('pressed-default-disabled'), 'classic-dark default disabled flat').toBe('none');
            expect(await readBackgroundImage('pressed-secondary-disabled'), 'classic-dark secondary disabled flat').toBe('none');

            // 3. Nested neo-light inside Classic Dark resets --neo-button-background-image-{pressed,disabled} back to initial
            await page.evaluate(value => {
                const viewport = document.getElementById('component-test-viewport');

                viewport.classList.add('neo-theme-neo-light');
                viewport.style.setProperty('--neo-button-background-image', value)
            }, gradient);

            expect(await readBackgroundImage('pressed-default-off'), 'nested neo-light rest gradient').toBe(gradient);
            expect(await readBackgroundImage('pressed-default-on'), 'nested neo-light pressed preserves gradient').toBe(gradient);
            expect(await readBackgroundImage('pressed-default-disabled'), 'nested neo-light disabled preserves gradient').toBe(gradient)
        } finally {
            await page.evaluate(async ids => {
                const viewport = document.getElementById('component-test-viewport');

                viewport?.classList.remove('neo-theme-neo-light');
                viewport?.style.removeProperty('--neo-button-background-image');

                for (const id of ids) {
                    await Neo.worker.App.destroyNeoInstance(id)
                }
            }, extraIds)
        }
    })
});
