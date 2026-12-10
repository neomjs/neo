import {test, expect} from '@playwright/test';

/**
 * Workstation wears theme Blue Slate, and the theme's dock values paint Workstation's pigment. In light, theme-base's
 * accept tint is 16% of the accent while Workstation's is 14%, and its dark tint is 20%: only the theme's own
 * `light-dark()` pair reproduces both, so the light scheme witnesses that the theme's dashboard sheet applies.
 */

const APP       = 'apps/workstation/index.html';
const DOCK_HOST = '.workstation-dock-host';

test.describe('Workstation theme projection', () => {
    for (const {name, query, scheme, action, icon} of [
        {name: 'default', query: '',                              scheme: 'dark',  action: 'Light mode', icon: 'sun'},
        {name: 'dark',    query: '?theme=neo-theme-blue-slate-dark',  scheme: 'dark',  action: 'Light mode', icon: 'sun'},
        {name: 'light',   query: '?theme=neo-theme-blue-slate-light', scheme: 'light', action: 'Dark mode',  icon: 'moon'}
    ]) {
        test(`a cold ${name} launch offers the opposite theme`, async ({page}) => {
            const sheets = [];

            page.on('request', request => {
                const {pathname} = new URL(request.url());

                /\/css\/theme-[\w-]+\//.test(pathname) && sheets.push(pathname)
            });

            // Every theme class the body carries from the first script on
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

            await page.goto(`${APP}${query}`);

            const viewport = page.locator('.workstation-viewport'),
                  toggle   = page.getByRole('button', {name: action, exact: true});

            await expect(viewport).toHaveClass(new RegExp(`\\bneo-theme-blue-slate-${scheme}\\b`));
            await expect(toggle.locator(`.fa-${icon}`)).toBeVisible();

            // The carried theme paints from the first frame on, and boot fetches each of its sheets once
            expect(await page.evaluate(() => globalThis.bodyThemes)).toEqual([`neo-theme-blue-slate-${scheme}`]);
            expect(sheets.every(sheet => /\/css\/theme-(base|blue-slate)\//.test(sheet)), 'no other theme').toBe(true);
            expect(sheets).toEqual([...new Set(sheets)]);

            if (scheme === 'light') {
                const surface = () => viewport.evaluate(el => getComputedStyle(el).backgroundColor),
                      light   = await surface();

                await toggle.click();
                await expect(viewport).toHaveClass(/\bneo-theme-blue-slate-dark\b/);
                // Both schemes share one folder, so boot admits the dark one too: the toggle repaints the surface
                await expect.poll(surface).not.toBe(light);
                await expect(page.locator('body')).toHaveClass(/\bneo-theme-blue-slate-dark\b/);

                const lightAction = page.getByRole('button', {name: 'Light mode', exact: true});

                await expect(lightAction.locator('.fa-sun')).toBeVisible();
                await lightAction.click();
                await expect(viewport).toHaveClass(/\bneo-theme-blue-slate-light\b/);
                await expect(toggle.locator('.fa-moon')).toBeVisible()
            }
        })
    }

    test('the light dock accent is the Workstation\'s own pigment, not the engine default', async ({page}) => {
        await page.goto(APP);
        await page.waitForSelector(DOCK_HOST, {state: 'attached', timeout: 60000});

        await page.locator('button, .neo-button').filter({hasText: /light mode/i}).first().click();

        // The swap is done when the dock host paints the daylight canvas
        await page.waitForFunction(host =>
            getComputedStyle(document.querySelector(host)).backgroundColor === 'rgb(242, 245, 249)'
        , DOCK_HOST, {timeout: 15000});

        // A custom property computes to its `light-dark()` text, so a probe inside the dashboard paints each value
        const read = await page.evaluate(() => {
            const probe = document.createElement('div');

            probe.style.color           = 'var(--neo-dock-preview-accept-color)';
            probe.style.backgroundColor = 'var(--neo-dock-preview-accept-background-color)';
            document.querySelector('.workstation-workspace .neo-dashboard').appendChild(probe);

            const style  = getComputedStyle(probe),
                  result = {accent: style.color, fill: style.backgroundColor};

            probe.remove();

            return result
        });

        expect(read.accent, 'the theme paints Workstation\'s signal').toBe('rgb(15, 118, 110)');
        expect(read.fill, 'the light tint is 14% of it, not theme-base\'s 16%')
            .toMatch(/^color\(srgb 0\.0588\d* 0\.4627\d* 0\.4313\d* \/ 0\.14\)$/)
    })
});
