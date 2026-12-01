import {expect, test} from '../../fixtures.mjs';

/**
 * @summary The workbench Inspector switches themes with `Neo.button.ThemeSwitcher`: its menu offers every theme as
 * light and dark pairs, and one pick re-themes the stage example and the Inspector together.
 */

const
    THEMES = [
        ['neo-theme-light',            'Light'],
        ['neo-theme-dark',             'Dark'],
        ['neo-theme-neo-light',        'Neo Light'],
        ['neo-theme-neo-dark',         'Neo Dark'],
        ['neo-theme-material-light',   'Material Light'],
        ['neo-theme-material-dark',    'Material Dark'],
        ['neo-theme-blue-slate-light', 'Blue Slate Light'],
        ['neo-theme-blue-slate-dark',  'Blue Slate Dark'],
        ['neo-theme-mnemosyne-light',  'Mnemosyne Light'],
        ['neo-theme-mnemosyne-dark',   'Mnemosyne Dark'],
        ['neo-theme-teal-alloy-light', 'Teal Alloy Light'],
        ['neo-theme-teal-alloy-dark',  'Teal Alloy Dark'],
        ['neo-theme-julia-light',      'Julia Light'],
        ['neo-theme-julia-dark',       'Julia Dark'],
        ['neo-theme-maryam-light',     'Maryam Light'],
        ['neo-theme-maryam-dark',      'Maryam Dark'],
        ['neo-theme-cyberpunk',        'Cyberpunk']
    ],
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
        await expect(switcher).toHaveText('Light');

        await switcher.click();
        await expect(menu.locator('[role="menuitemradio"]')).toHaveText(THEMES.map(([, label]) => label));

        for (const [theme, label] of [THEMES[11], THEMES[4]]) {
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
        expect(errors).toEqual([])
    })
});
