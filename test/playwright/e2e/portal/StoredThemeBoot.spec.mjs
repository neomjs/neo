import {expect, test} from '../../fixtures.mjs';
import {toRgb}        from '../../util/srgb.mjs';

/**
 * A stored `portalTheme` preference must reach the whole page, not one half of it.
 *
 * With `localStorage.portalTheme = 'neo-theme-neo-light'` stored, the
 * preference DOES arrive: `div#neo-viewport-1` carries `neo-theme-neo-light`. `document.body` keeps
 * `neo-theme-neo-dark`, because the body class is written ONCE on the main thread by
 * `main.addon.Stylesheet#construct` from the static `Neo.config.themes[0]` — before any worker runs —
 * and nothing in the theme path ever rewrites it. The only other body-class writer in `src/` is
 * `main.DomAccess#setBodyCls`, whose sole caller repo-wide is `apps/shareddialog`.
 *
 * ## Why the split is worse than either half
 *
 * `background-color` is set by the theme class on the viewport; `color` is INHERITED from the body,
 * which is still on the other theme. Measured computed styles:
 *
 * | arm | viewport background | viewport color |
 * |---|---|---|
 * | no preference | `rgb(14,15,13)` | `rgb(240,242,240)` |
 * | stored light  | `rgb(255,255,255)` | `rgb(240,242,240)` |
 *
 * So the failure is not "the app renders dark". It renders a LIGHT background carrying the DARK
 * theme's text colour — a contrast ratio near 1:1. The content is invisible, which is why the
 * contrast arm below is the one that describes the user's experience.
 *
 * ## The liveness arm is load-bearing, not ceremony
 *
 * `Stylesheet#construct` stamps the start theme `MicroLoader` resolved (`?theme=`, the stored `portalTheme`,
 * the OS scheme) from the MAIN thread, before any worker runs. A portal that never boots therefore still
 * shows the expected class on the body — a dead page is indistinguishable from a live one at the body
 * class alone. `booted()` separates them and runs before every assertion.
 */

const PORTAL      = '/apps/portal/index.html',
      STORAGE_KEY = 'portalTheme',
      DARK        = 'neo-theme-neo-dark',
      LIGHT       = 'neo-theme-neo-light';

/**
 * Seeds the stored preference BEFORE any page script runs. `addInitScript` is the only hook early
 * enough: `ViewportController` reads the key during app start.
 * @param {import('@playwright/test').Page} page
 * @param {String|null} theme Stored value, or null for the no-preference case
 */
async function seedStoredTheme(page, theme) {
    await page.addInitScript(([key, value]) => {
        value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value)
    }, [STORAGE_KEY, theme])
}

/**
 * Asserts the portal actually rendered. A Neo app replaces the body with a real tree; a boot failure
 * leaves the bootstrap script behind. Polls, because the render is worker-driven.
 * @param {import('@playwright/test').Page} page
 */
async function booted(page) {
    await expect
        .poll(() => page.evaluate(() => document.body.children.length), {
            message: 'portal never rendered — every theme assertion below would be vacuous',
            timeout: 30000
        })
        .toBeGreaterThan(1)
}

/**
 * @summary Reads the theme class and resolved sRGB colours of both surfaces in one pass, rasterizing CSS
 * Color 4 values (`oklch()`, `color()`, `rgb()`) through a 1x1 canvas so `contrastRatio` measures painted sRGB.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{body: Object, viewport: Object}>}
 */
function readSurfaces(page) {
    return page.evaluate(() => {
        const
            canvas = document.createElement('canvas'),
            ctx    = canvas.getContext('2d', {willReadFrequently: true}),
            toRgb  = cssColor => {
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = cssColor;
                ctx.fillRect(0, 0, 1, 1);

                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;

                return `rgb(${r}, ${g}, ${b})`
            },
            read   = el => {
                const style = getComputedStyle(el);

                return {
                    theme     : [...el.classList].filter(cls => cls.startsWith('neo-theme-')),
                    background: toRgb(style.backgroundColor),
                    color     : toRgb(style.color)
                }
            };

        canvas.width  = 1;
        canvas.height = 1;

        return {body: read(document.body), viewport: read(document.querySelector('#neo-viewport-1'))}
    })
}

/**
 * WCAG relative-luminance contrast ratio between two computed colour strings (`rgb()` or `oklch()`).
 *
 * Asserting the ratio rather than an exact colour keeps the arm from pinning the palette: a theme
 * may restyle freely, and only a pairing drawn from two DIFFERENT themes collapses toward 1:1.
 * @param {String} a
 * @param {String} b
 * @returns {Number}
 */
function contrastRatio(a, b) {
    const luminance = value => {
        const [r, g, b] = toRgb(value).match(/[\d.]+/g).slice(0, 3).map(channel => {
            const part = Number(channel) / 255;

            return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
        });

        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    };

    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);

    return (high + 0.05) / (low + 0.05)
}

/**
 * @summary Records the theme folders a page requests and every theme class its body carries from the first
 * script on, so a sheet of another theme or a second body theme cannot pass unseen. Read the classes from
 * `globalThis.bodyThemes`.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{folders: Set<String>, sheets: String[]}>} The live request log
 */
async function watchBoot(page) {
    const log = {folders: new Set(), sheets: []};

    page.on('request', request => {
        const {pathname} = new URL(request.url()),
              folder     = /\/css\/(theme-[\w-]+)\//.exec(pathname)?.[1];

        if (folder) {
            log.folders.add(folder);
            log.sheets.push(pathname)
        }
    });

    await page.addInitScript(() => {
        const seen   = globalThis.bodyThemes = [],
              record = () => {
                  const themes = [...document.body.classList].filter(cls => cls.startsWith('neo-theme-')).join(' ');

                  themes && seen.at(-1) !== themes && seen.push(themes)
              },
              watch  = () => {
                  record();
                  new MutationObserver(record).observe(document.body, {attributeFilter: ['class']})
              };

        document.body ? watch() : document.addEventListener('DOMContentLoaded', watch, {once: true})
    });

    return log
}

/**
 * @summary Checks that a mounted Neo window paints its body and viewport in the same theme.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function expectWindowTheme(page, theme) {
    const themeClass = new RegExp(`\\b${theme}\\b`);

    await expect(page.locator('body')).toHaveClass(themeClass);
    await expect(page.locator('.neo-viewport').first()).toHaveClass(themeClass)
}

test.describe('portal stored theme at boot', () => {
    test('Portal keeps Copper Threshold through reload and opens a detached preview in either scheme', async ({neo, page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${PORTAL}#/home`);

        const appearance = page.locator('.portal-header-toolbar').getByRole('button', {name: /^Theme: /}),
              live       = page.locator('.neo-code-live-preview').first(),
              popout     = live.getByRole('button', {name: 'Open preview in a separate window'});

        await expect(appearance).toHaveAccessibleName('Theme: Neo Dark');
        await expect(page.locator('body')).toHaveClass(/\bneo-theme-neo-dark\b/);
        await appearance.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('menuitemradio', {name: 'Copper Threshold Dark'})).toBeVisible();
        const options     = page.getByRole('menuitemradio'),
              copperLight = page.getByRole('menuitemradio', {name: 'Copper Threshold Light'}),
              labels      = await options.allTextContents(),
              target      = labels.findIndex(label => label.trim() === 'Copper Threshold Light');

        expect(target).toBeGreaterThan(0);
        await expect(page.getByRole('textbox', {name: 'Search themes'})).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(options.first()).toBeFocused();
        for (let index = 1; index <= target; index++) {
            await page.keyboard.press('ArrowRight');
            await expect(options.nth(index)).toBeFocused()
        }
        await expect(copperLight).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(appearance).toBeFocused();
        await expect(appearance).toHaveAccessibleName('Theme: Copper Threshold Light');
        await expect.poll(() => page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe('neo-theme-sophie-light');
        await page.reload();

        for (const scheme of ['Light', 'Dark']) {
            const theme = `neo-theme-sophie-${scheme.toLowerCase()}`;

            if (scheme === 'Dark') {
                await page.getByRole('button', {name: 'Switch Theme', exact: true}).click()
            }

            await expect(appearance).toHaveAccessibleName(`Theme: Copper Threshold ${scheme}`);
            await expectWindowTheme(page, theme);
            const viewportId = await page.locator('.neo-viewport').first().getAttribute('id');
            await expect.poll(() => neo.getConfig(viewportId, ['theme'])).toEqual([theme]);

            await expect(live).toBeVisible();
            const previewId = await live.getAttribute('id');
            await live.getByText('Preview', {exact: true}).click();

            const opened = page.waitForEvent('popup');
            await popout.click();
            const popup    = await opened,
                  backdrop = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);

            try {
                await popup.waitForURL(/\/apps\/portal\/childapps\/preview\/index.html\?id=/);
                await expectWindowTheme(popup, theme);
                await expect(popup.locator('body')).toHaveCSS('background-color', backdrop);
                await expectWindowTheme(page, theme)
            } finally {
                await popup.close({runBeforeUnload: true})
            }
            await expect.poll(() => neo.getConfig(previewId, ['connectedWindowId'])).toEqual([null])
        }
    });

    for (const [pair, name] of [['Seam and Sprig', 'vega'], ['Two Pans', 'ada']]) {
        test(`${pair} Light and Dark chosen from the appearance menu apply at once and survive a reload`, async ({page}) => {
            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(`${PORTAL}#/home`);

            const appearance = page.locator('.portal-header-toolbar').getByRole('button', {name: /^Theme: /});

            for (const scheme of ['Light', 'Dark']) {
                const label = `${pair} ${scheme}`,
                      theme = `neo-theme-${name}-${scheme.toLowerCase()}`;

                await appearance.click();
                await page.getByRole('menuitemradio', {name: label, exact: true}).click();
                await expect(appearance).toHaveAccessibleName(`Theme: ${label}`);
                await expectWindowTheme(page, theme);
                await expect.poll(() => page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe(theme);

                await page.reload();
                expect(new URL(page.url()).searchParams.has('theme')).toBe(false);
                await expect(appearance).toHaveAccessibleName(`Theme: ${label}`);
                await expectWindowTheme(page, theme)
            }
        })
    }

    test('an explicit supported URL beats storage for this visit and leaves the preference intact', async ({page}) => {
        await seedStoredTheme(page, LIGHT);
        await page.goto('/apps/portal/index.html?theme=neo-theme-emmy-dark');
        await booted(page);
        const {body, viewport} = await readSurfaces(page);
        expect(body.theme).toEqual(['neo-theme-emmy-dark']);
        expect(viewport.theme).toEqual(['neo-theme-emmy-dark']);
        expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe(LIGHT)
    });

    test('an explicit Campanile Dark URL overrides stored portalTheme on both surfaces with readable contrast', async ({page}) => {
        await seedStoredTheme(page, LIGHT);
        await page.goto('/apps/portal/index.html?theme=neo-theme-julia-dark');
        await booted(page);
        const {body, viewport} = await readSurfaces(page);
        expect(body.theme).toEqual(['neo-theme-julia-dark']);
        expect(viewport.theme).toEqual(['neo-theme-julia-dark']);
        expect(contrastRatio(viewport.background, viewport.color)).toBeGreaterThan(3);
        expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe(LIGHT)
    });

    test('Campanile Light keeps readable contrast on Portal Home hero MagicMoveText', async ({page}) => {
        await seedStoredTheme(page, 'neo-theme-julia-light');
        await page.goto(PORTAL);
        await booted(page);
        const hero = page.locator('.portal-home-hero-content .neo-magic-move-text');
        await expect(hero).toBeVisible({timeout: 20000});
        const {viewport} = await readSurfaces(page),
              heroColor  = await hero.evaluate(el => {
                  const canvas = document.createElement('canvas'),
                        ctx    = canvas.getContext('2d', {willReadFrequently: true});
                  canvas.width = canvas.height = 1;
                  ctx.fillStyle = getComputedStyle(el).color;
                  ctx.fillRect(0, 0, 1, 1);
                  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                  return `rgb(${r}, ${g}, ${b})`
              });
        expect(contrastRatio(viewport.background, heroColor)).toBeGreaterThan(4.5)
    });

    for (const [label, name, scheme, menuLabel = `${label} ${scheme[0].toUpperCase()}${scheme.slice(1)}`] of [
        ['Floor Sheet', 'maryam',    'light'], ['Floor Sheet', 'maryam',    'dark'],
        ['In Order',    'clio',      'light'], ['In Order',    'clio',      'dark'],
        ['Kept Knot',   'mnemosyne', 'light'], ['Kept Knot',   'mnemosyne', 'dark'],
        ['Moth Light',  'grace',     'light', 'Moth Light'], ['Moth Light', 'grace', 'dark'],
        ['Seam and Sprig', 'vega',   'light'], ['Seam and Sprig', 'vega', 'dark'],
        ['Two Pans',    'ada',       'light'], ['Two Pans',    'ada',       'dark']
    ]) {
        test(`${label} ${scheme} URL overrides stored portalTheme on both surfaces with readable hero contrast`, async ({page}) => {
            const theme = `neo-theme-${name}-${scheme}`;

            await seedStoredTheme(page, scheme === 'light' ? DARK : LIGHT);
            await page.goto(`${PORTAL}?theme=${theme}`);
            await booted(page);

            const {body, viewport} = await readSurfaces(page);
            expect(body.theme).toEqual([theme]);
            expect(viewport.theme).toEqual([theme]);
            await expect(page.getByRole('button', {name: `Theme: ${menuLabel}`, exact: true})).toBeVisible();
            expect(contrastRatio(viewport.background, viewport.color)).toBeGreaterThan(4.5);
            expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe(scheme === 'light' ? DARK : LIGHT);

            const hero = page.locator('.portal-home-hero-content .neo-magic-move-text');
            await expect(hero).toBeVisible({timeout: 20000});
            const heroColor = await hero.evaluate(el => {
                const canvas = document.createElement('canvas'),
                      ctx    = canvas.getContext('2d', {willReadFrequently: true});
                canvas.width = canvas.height = 1;
                ctx.fillStyle = getComputedStyle(el).color;
                ctx.fillRect(0, 0, 1, 1);
                const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                return `rgb(${r}, ${g}, ${b})`
            });
            expect(contrastRatio(viewport.background, heroColor)).toBeGreaterThan(4.5)
        })
    }

    for (const {visit, theme, folder, query='', stored=null, colorScheme='light'} of [
        {visit: 'stored-portalTheme', theme: 'neo-theme-grace-light', folder: 'theme-grace', stored: 'neo-theme-grace-light'},
        {visit: '?theme=',            theme: 'neo-theme-emmy-dark',   folder: 'theme-emmy',  query: '?theme=neo-theme-emmy-dark'},
        {visit: 'dark-OS',            theme: DARK,                    folder: 'theme-neo',   colorScheme: 'dark'}
    ]) {
        test(`a ${visit} visit fetches only its start theme, each sheet once, and never paints another`, async ({page}) => {
            await page.emulateMedia({colorScheme});
            await seedStoredTheme(page, stored);

            const log = await watchBoot(page);

            await page.goto(`${PORTAL}${query}`);
            await booted(page);

            const {body, viewport} = await readSurfaces(page);

            expect(body.theme).toEqual([theme]);
            expect(viewport.theme).toEqual([theme]);
            expect(await page.evaluate(() => globalThis.bodyThemes), 'one body theme from the first paint on').toEqual([theme]);
            expect([...log.folders].sort(), 'boot fetches no other theme').toEqual(['theme-base', folder].sort());
            expect(log.sheets, 'each sheet once').toEqual([...new Set(log.sheets)])
        })
    }

    test('an unconfigured stored class falls back to the normal boot appearance', async ({page}) => {
        await seedStoredTheme(page, 'neo-theme-retired');
        await page.goto(PORTAL);
        await booted(page);
        await expect(page.getByRole('button', {name: 'Theme: Neo Dark', exact: true})).toBeVisible();
        const {body, viewport} = await readSurfaces(page);
        expect(body.theme).toEqual([DARK]);
        expect(viewport.theme).not.toContain('neo-theme-retired')
    });

    test('the no-preference default boots dark on both surfaces', async ({page}) => {
        await seedStoredTheme(page, null);
        await page.goto(PORTAL);
        await booted(page);

        const {body, viewport} = await readSurfaces(page);

        // AC-3, and the control for every arm below: it fails if seeding, boot, or the surface read is
        // broken, so a red light arm cannot be blamed on the harness.
        expect(body.theme).toEqual([DARK]);

        // The viewport takes over the theme the window paints first (`ViewportController#onConstructed`),
        // so both surfaces carry one class on every visit, a default one included.
        expect(viewport.theme).toEqual([DARK]);
        expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBeNull();

        // The same floor the defect arm asserts — proving the floor is clearable, not decorative.
        expect(contrastRatio(viewport.background, viewport.color)).toBeGreaterThan(3)
    });

    test('a stored light preference reaches BOTH the body and the viewport', async ({page}) => {
        await seedStoredTheme(page, LIGHT);
        await page.goto(PORTAL);
        await booted(page);

        // Without this, a storage write that silently failed would present as the defect.
        expect(await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)).toBe(LIGHT);

        const {body, viewport} = await readSurfaces(page);

        // The half that already works today. Asserted so a regression here cannot hide behind the
        // body-class failure below.
        expect(viewport.theme, 'the viewport receives the stored preference').toEqual([LIGHT]);

        // AC-1. Red at e99ffb6588, where the body still reads neo-theme-neo-dark.
        expect(body.theme, 'the body must follow the stored preference').toEqual([LIGHT]);

        // AC-2, the no-split-brain invariant, and the one that survives a palette change: the viewport
        // either carries NO theme class (inheriting the body's, as the default arm shows) or carries
        // the SAME one. What it may never do is name a different theme than the surface it inherits
        // `color` from — that is the state this defect produces.
        expect(
            viewport.theme.length === 0 || viewport.theme[0] === body.theme[0],
            `viewport theme ${JSON.stringify(viewport.theme)} must inherit or match body ${JSON.stringify(body.theme)}`
        ).toBe(true)
    });

    test('a stored light preference leaves readable text', async ({page}) => {
        await seedStoredTheme(page, LIGHT);
        await page.goto(PORTAL);
        await booted(page);

        const {viewport} = await readSurfaces(page);

        // The user-visible harm, and the reason the split matters: the viewport takes its background
        // from its own theme and INHERITS its colour from the body's. Two themes, one element,
        // ~1:1 contrast. Red at e99ffb6588 — rgb(255,255,255) behind rgb(240,242,240).
        expect(
            contrastRatio(viewport.background, viewport.color),
            'viewport background and text must come from the same theme'
        ).toBeGreaterThan(3)
    })
});
