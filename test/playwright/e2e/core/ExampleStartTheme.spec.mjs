import {expect, test} from '../../fixtures.mjs';

/**
 * An example that sets its own start theme must agree with the one `MicroLoader` resolved before Main ran: Main
 * stamps that theme on the body at once, and a viewport starting in another theme repaints the page a second time.
 * Two visits used to disagree: a dark OS with Neo Dark listed second, and a link carrying a theme the example does not
 * list (the Portal hands its own theme to every example it opens), which `resolveStartTheme` maps to the listed theme of
 * the same scheme.
 */

/**
 * @summary Records every theme class the body carries from the first script on.
 * @param {import('@playwright/test').Page} page
 */
async function watchBodyThemes(page) {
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
    })
}

// Neo Light first: a dark OS starts them in Neo Dark. Neo Dark first: a Moth Light link starts them in Neo Light.
for (const {example, visit, colorScheme, query, theme} of [
    {example: 'gantt/basic',           visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'scheduler/eventEditor', visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'toolbar/application',   visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'gantt/bigData',         visit: 'a link carrying an unlisted Moth Light', colorScheme: 'light', query: '?theme=neo-theme-grace-light', theme: 'neo-theme-neo-light'},
    {example: 'scheduler/bigData',     visit: 'a link carrying an unlisted Moth Light', colorScheme: 'light', query: '?theme=neo-theme-grace-light', theme: 'neo-theme-neo-light'}
]) {
    test(`${example}: ${visit} paints one theme from the first paint on`, async ({page}) => {
        await page.emulateMedia({colorScheme});
        await watchBodyThemes(page);
        await page.goto(`/examples/${example}/index.html${query}`);

        const viewport = page.locator('.neo-viewport').first();

        await expect(viewport).toHaveClass(new RegExp(`\\b${theme}\\b`));
        await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${theme}\\b`));
        expect(await page.evaluate(() => globalThis.bodyThemes), 'one body theme').toEqual([theme])
    })
}
