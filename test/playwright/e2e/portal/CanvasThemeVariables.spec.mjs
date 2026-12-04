import {expect, test} from '../../fixtures.mjs';

const
    PORTAL_HOME   = '/apps/portal/index.html',
    HEADER_COLORS = [
        '--neo-header-canvas-background-center-color',
        '--neo-header-canvas-background-edge-color',
        '--neo-header-canvas-background-secondary-edge-color',
        '--neo-header-canvas-helix-primary-color',
        '--neo-header-canvas-helix-secondary-color',
        '--neo-header-canvas-helix-tertiary-color',
        '--neo-header-canvas-highlight-color',
        '--neo-header-canvas-hot-core-color',
        '--neo-header-canvas-hover-color',
        '--neo-header-canvas-primary-color',
        '--neo-header-canvas-ribbon-background-center-color',
        '--neo-header-canvas-ribbon-background-edge-color',
        '--neo-header-canvas-ribbon-foreground-center-color',
        '--neo-header-canvas-ribbon-foreground-edge-color',
        '--neo-header-canvas-secondary-color',
        '--neo-header-canvas-selection-wash-color'
    ],
    HERO_COLORS = [
        '--neo-portal-hero-canvas-card-background-color',
        '--neo-portal-hero-canvas-door-color',
        '--neo-portal-hero-canvas-ground-end-color',
        '--neo-portal-hero-canvas-ground-start-color',
        '--neo-portal-hero-canvas-group-claude-color',
        '--neo-portal-hero-canvas-group-gemini-color',
        '--neo-portal-hero-canvas-group-gpt-color',
        '--neo-portal-hero-canvas-ink-color',
        '--neo-portal-hero-canvas-ink-dim-color',
        '--neo-portal-hero-canvas-line-color',
        '--neo-portal-hero-canvas-merge-color',
        '--neo-portal-hero-canvas-warn-color'
    ],
    HERO_VALUES = [
        '--neo-portal-hero-canvas-chord-opacity'
    ];

/**
 * @summary Waits until Portal boots and `Neo.main.addon.Stylesheet.resolveThemeVariables` returns all requested keys
 * for both `.app-header-canvas` and `.portal-home-hero-canvas`.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{header: Object, hero: Object}>}
 */
async function readResolvedCanvasVariables(page) {
    let resolved = null;

    await expect.poll(async () => {
        resolved = await page.evaluate(({headerColors, heroColors, heroValues}) => {
            const stylesheet = window.Neo?.main?.addon?.Stylesheet,
                  headerNode = document.querySelector('.app-header-canvas'),
                  heroNode   = document.querySelector('.portal-home-hero-canvas');

            if (!stylesheet?.resolveThemeVariables || !headerNode?.id || !heroNode?.id) {
                return null
            }

            const header = stylesheet.resolveThemeVariables({colors: headerColors, id: headerNode.id}),
                  hero   = stylesheet.resolveThemeVariables({colors: heroColors,   id: heroNode.id, values: heroValues});

            if (
                Object.keys(header.colors).length < headerColors.length ||
                Object.keys(hero.colors).length   < heroColors.length   ||
                Object.keys(hero.values).length   < heroValues.length
            ) {
                return null
            }

            return {header, hero}
        }, {headerColors: HEADER_COLORS, heroColors: HERO_COLORS, heroValues: HERO_VALUES}).catch(() => null);

        return resolved !== null
    }, {
        message: 'Stylesheet.resolveThemeVariables did not resolve all header and hero canvas variables',
        timeout: 30000
    }).toBe(true);

    return resolved
}

/**
 * @summary Asserts every resolved color is a concrete CSS color (no unresolved `light-dark(...)`, `color-mix(...)`, or `var(...)`).
 * @param {Object<String,String>} colors
 */
function expectConcreteColors(colors) {
    for (const [token, value] of Object.entries(colors)) {
        expect(value, `${token} resolved to a non-empty color`).toBeTruthy();
        expect(value, `${token} must not contain raw light-dark()`).not.toMatch(/light-dark\(/i);
        expect(value, `${token} must not contain raw color-mix()`).not.toMatch(/color-mix\(/i);
        expect(value, `${token} must not contain raw var()`).not.toMatch(/var\(/i)
    }
}

test.describe('Portal canvas CSS theme variables', () => {
    test('Theme Neo resolves exact released header and hero canvas colors in dark and light schemes', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        await page.goto(`${PORTAL_HOME}?theme=neo-theme-neo-dark#/home`);
        const dark = await readResolvedCanvasVariables(page);

        expectConcreteColors(dark.header.colors);
        expectConcreteColors(dark.hero.colors);
        expect(dark.header.colors['--neo-header-canvas-primary-color']).toBe('rgb(62, 99, 221)');
        expect(dark.hero.colors['--neo-portal-hero-canvas-ground-start-color']).toBe('rgba(62, 99, 221, 0.15)');
        expect(dark.hero.values['--neo-portal-hero-canvas-chord-opacity']).toBe('0.7');

        await page.goto(`${PORTAL_HOME}?theme=neo-theme-neo-light#/home`);
        const light = await readResolvedCanvasVariables(page);

        expectConcreteColors(light.header.colors);
        expectConcreteColors(light.hero.colors);
        expect(light.header.colors['--neo-header-canvas-primary-color']).toBe('rgb(62, 99, 221)');
        expect(light.hero.colors['--neo-portal-hero-canvas-ground-start-color']).toBe('rgba(62, 99, 221, 0.05)');
        expect(light.hero.values['--neo-portal-hero-canvas-chord-opacity']).toBe('0.9')
    });

    test('Theme Julia resolves Campanile colors cleanly in dark and light schemes without raw light-dark() or Neo Blue defaults', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});

        await page.goto(`${PORTAL_HOME}?theme=neo-theme-julia-dark#/home`);
        const dark = await readResolvedCanvasVariables(page);

        expectConcreteColors(dark.header.colors);
        expectConcreteColors(dark.hero.colors);
        expect(dark.header.colors['--neo-header-canvas-primary-color']).not.toBe('rgb(62, 99, 221)');
        expect(dark.hero.colors['--neo-portal-hero-canvas-ink-color']).not.toBe('rgb(232, 236, 248)');
        expect(dark.hero.values['--neo-portal-hero-canvas-chord-opacity']).toBe('0.75');

        await page.goto(`${PORTAL_HOME}?theme=neo-theme-julia-light#/home`);
        const light = await readResolvedCanvasVariables(page);

        expectConcreteColors(light.header.colors);
        expectConcreteColors(light.hero.colors);
        expect(light.header.colors['--neo-header-canvas-primary-color']).not.toBe('rgb(62, 99, 221)');
        expect(light.hero.values['--neo-portal-hero-canvas-chord-opacity']).toBe('0.9');

        // Campanile dark and light resolve distinct scheme-aware values
        expect(dark.header.colors['--neo-header-canvas-primary-color']).not.toBe(
            light.header.colors['--neo-header-canvas-primary-color']
        );
        expect(dark.hero.colors['--neo-portal-hero-canvas-ink-color']).not.toBe(
            light.hero.colors['--neo-portal-hero-canvas-ink-color']
        )
    });

    for (const [theme, expectedOpacity] of [
        ['neo-theme-mnemosyne-dark', '0'],
        ['neo-theme-clio-dark',      '0.2'],
        ['neo-theme-julia-dark',     '1']
    ]) {
        test(`--neo-portal-decorative-canvas-opacity resolves to ${expectedOpacity} on ${theme}`, async ({page}) => {
            await page.setViewportSize({width: 1440, height: 900});
            await page.goto(`${PORTAL_HOME}?theme=${theme}#/home`);

            await expect.poll(async () => page.evaluate(() => {
                const stylesheet   = window.Neo?.main?.addon?.Stylesheet,
                      footerCanvas = document.querySelector('.portal-footer-canvas');

                if (!stylesheet?.resolveThemeVariables || !footerCanvas?.id) {
                    return null
                }

                const resolved = stylesheet.resolveThemeVariables({
                    id    : footerCanvas.id,
                    values: ['--neo-portal-decorative-canvas-opacity']
                });

                return {
                    computed: getComputedStyle(footerCanvas).opacity,
                    variable: resolved.values['--neo-portal-decorative-canvas-opacity'] ?? null
                }
            }).catch(() => null), {
                message: `decorative canvas opacity did not resolve on ${theme}`,
                timeout: 30000
            }).toEqual({
                computed: expectedOpacity,
                variable: expectedOpacity
            })
        })
    }
});
