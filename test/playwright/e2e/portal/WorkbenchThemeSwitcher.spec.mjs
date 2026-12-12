import {expect, test} from '../../fixtures.mjs';

/**
 * @summary The workbench Inspector switches themes with `Neo.button.ThemeSwitcher`: its menu offers every theme as
 * light and dark pairs, and one pick re-themes the stage example and the Inspector together.
 */

const
    canonicalLabels = {
        'neo-theme-neo-light'       : 'Neo Light',
        'neo-theme-neo-dark'        : 'Neo Dark',
        'neo-theme-light'           : 'Classic Light',
        'neo-theme-dark'            : 'Classic Dark',
        'neo-theme-cyberpunk'       : 'Cyberpunk',
        'neo-theme-material-light'  : 'Material Light',
        'neo-theme-material-dark'   : 'Material Dark',
        'neo-theme-blue-slate-light': 'Blue Slate Light',
        'neo-theme-blue-slate-dark' : 'Blue Slate Dark',
        'neo-theme-teal-alloy-light': 'Teal Alloy Light',
        'neo-theme-teal-alloy-dark' : 'Teal Alloy Dark',
        'neo-theme-emmy-light'      : 'Amber Thread Light',
        'neo-theme-emmy-dark'       : 'Amber Thread Dark',
        'neo-theme-julia-light'     : 'Campanile Light',
        'neo-theme-julia-dark'      : 'Campanile Dark',
        'neo-theme-sophie-light'    : 'Copper Threshold Light',
        'neo-theme-sophie-dark'     : 'Copper Threshold Dark',
        'neo-theme-euclid-light'    : 'Margin Rule Light',
        'neo-theme-euclid-dark'     : 'Margin Rule Dark',
        'neo-theme-maryam-light'    : 'Floor Sheet Light',
        'neo-theme-maryam-dark'     : 'Floor Sheet Dark',
        'neo-theme-clio-light'      : 'In Order Light',
        'neo-theme-clio-dark'       : 'In Order Dark',
        'neo-theme-mnemosyne-light' : 'Kept Knot Light',
        'neo-theme-mnemosyne-dark'  : 'Kept Knot Dark',
        'neo-theme-grace-light'     : 'Moth Light',
        'neo-theme-grace-dark'      : 'Moth Light Dark',
        'neo-theme-vega-light'      : 'Seam and Sprig Light',
        'neo-theme-vega-dark'       : 'Seam and Sprig Dark',
        'neo-theme-ada-light'       : 'Two Pans Light',
        'neo-theme-ada-dark'        : 'Two Pans Dark',
        'neo-theme-overprint-light' : 'Overprint Light',
        'neo-theme-overprint-dark'  : 'Overprint Dark'
    },
    labelOf = theme => canonicalLabels[theme] ?? theme.slice('neo-theme-'.length).split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' '),
    // The theme a node's custom properties resolve against: the closest theme class at or above it
    themeOf = node => [...(node.closest('[class*="neo-theme-"]')?.classList ?? [])].find(cls => cls.startsWith('neo-theme-')) ?? null;

test.describe('Workbench Inspector ThemeSwitcher', () => {
    test('form/field/text lists every theme in pairs, and one pick re-themes the stage and the Inspector', async ({page}) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto('/examples/form/field/text/index.html');

        const
            example   = page.locator('.neo-example-container > *').first(),
            inspector = page.locator('.neo-workbench-inspector'),
            menu      = page.locator('.neo-themeswitcher-menu'),
            stage     = page.locator('.neo-workbench-stage'),
            switcher  = page.locator('.neo-configuration-header-toolbar .neo-themeswitcher'),
            painted   = [];

        await expect(example).toBeVisible();
        await expect(switcher).toHaveText('Classic Light');

        const response = await page.request.get('/resources/theme-map.json');
        expect(response.ok()).toBe(true);

        const {themes} = await response.json(),
              keys     = Object.keys(themes),
              entries  = menu.getByRole('menuitemradio');

        await switcher.click();
        await expect(entries).toHaveCount(keys.length);

        const labels = await entries.allTextContents();
        expect(labels[0]).toBe('Classic Light');
        expect([...labels].sort()).toEqual(keys.map(labelOf).sort());

        for (const dark of keys.filter(theme => theme.endsWith('-dark'))) {
            const light = dark.replace(/-dark$/, '-light');

            if (Object.hasOwn(themes, light)) {
                expect(Math.abs(labels.indexOf(labelOf(dark)) - labels.indexOf(labelOf(light)))).toBe(1)
            }
        }

        for (const theme of ['neo-theme-teal-alloy-dark', 'neo-theme-material-light']) {
            const label = labelOf(theme);

            await menu.isVisible() || await switcher.click();
            await menu.getByRole('menuitemradio', {name: label, exact: true}).click();

            await expect(page.locator('.neo-viewport').first()).toHaveClass(new RegExp(`\\b${theme}\\b`));
            expect(await example.evaluate(themeOf)).toBe(theme);
            expect(await inspector.evaluate(themeOf)).toBe(theme);
            await expect(switcher).toHaveText(label);

            painted.push(await stage.evaluate(node => getComputedStyle(node).backgroundColor))
        }

        // The class alone could be inert: the stage surface must repaint between a dark and a light theme
        expect(painted[0]).not.toBe(painted[1]);

        await page.goto('/examples/form/field/text/index.html?theme=neo-theme-teal-alloy-dark');
        await expect(switcher).toHaveText('Teal Alloy Dark');
        await expect(page.locator('.neo-viewport').first()).toHaveClass(/\bneo-theme-teal-alloy-dark\b/);
        expect(errors).toEqual([])
    });

    test('narrow Inspector header keeps ThemeSwitcher glyph and label inside button bounds without overlapping Reset', async ({page}) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto('/examples/table/container/index.html');

        const
            toolbar  = page.locator('.neo-configuration-header-toolbar'),
            resetBtn = toolbar.locator('.neo-button-reset'),
            switcher = toolbar.locator('.neo-themeswitcher'),
            menu     = page.locator('.neo-themeswitcher-menu');

        await expect(switcher).toHaveText('Classic Light');

        const assertContained = async label => {
            const metrics = await toolbar.evaluate(tb => {
                const tbBox    = tb.getBoundingClientRect(),
                      resetBox = tb.querySelector('.neo-button-reset').getBoundingClientRect(),
                      btn      = tb.querySelector('.neo-themeswitcher'),
                      btnBox   = btn.getBoundingClientRect(),
                      glyphBox = btn.querySelector('.neo-button-glyph').getBoundingClientRect(),
                      textBox  = btn.querySelector('.neo-button-text').getBoundingClientRect();

                const overlaps = !(
                    resetBox.right  <= btnBox.left  + 0.5 ||
                    resetBox.left   >= btnBox.right - 0.5 ||
                    resetBox.bottom <= btnBox.top   + 0.5 ||
                    resetBox.top    >= btnBox.bottom - 0.5
                );

                return {
                    btnLeft     : btnBox.left,
                    btnRight    : btnBox.right,
                    glyphLeft   : glyphBox.left,
                    glyphRight  : glyphBox.right,
                    overlaps,
                    resetLeft   : resetBox.left,
                    resetRight  : resetBox.right,
                    tbLeft      : tbBox.left,
                    tbRight     : tbBox.right,
                    tbScrollDiff: tb.scrollWidth - tb.clientWidth,
                    textLeft    : textBox.left,
                    textRight   : textBox.right
                }
            });

            expect(metrics.glyphLeft,    `${label}: glyph left inside button`).toBeGreaterThanOrEqual(metrics.btnLeft - 0.5);
            expect(metrics.textRight,    `${label}: text right inside button`).toBeLessThanOrEqual(metrics.btnRight + 0.5);
            expect(metrics.overlaps,     `${label}: Reset and ThemeSwitcher do not overlap`).toBe(false);
            expect(metrics.resetLeft,    `${label}: Reset inside toolbar left`).toBeGreaterThanOrEqual(metrics.tbLeft - 0.5);
            expect(metrics.btnRight,     `${label}: ThemeSwitcher inside toolbar right`).toBeLessThanOrEqual(metrics.tbRight + 0.5);
            expect(metrics.tbScrollDiff, `${label}: toolbar horizontal scroll`).toBeLessThanOrEqual(1)
        };

        await assertContained('Classic Light');

        await switcher.click();
        await menu.getByRole('menuitemradio', {name: 'Kept Knot Light', exact: true}).click();
        await expect(switcher).toHaveText('Kept Knot Light');

        await assertContained('Kept Knot Light');
        expect(errors).toEqual([])
    })
});
