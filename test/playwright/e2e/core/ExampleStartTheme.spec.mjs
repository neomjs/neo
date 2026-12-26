import {expect, test} from '../../fixtures.mjs';

/**
 * An example that sets its own start theme must agree with the one the App worker resolves (`resolveWindowThemes`) and
 * dispatches to Main (`Stylesheet#setThemeMap`): a viewport starting in another theme repaints the page a second time.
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

/**
 * @summary Records the theme folders a page requests.
 * @param {import('@playwright/test').Page} page
 * @returns {Set<String>} The live set of requested folders
 */
function watchThemeFolders(page) {
    const folders = new Set();

    page.on('request', request => {
        const folder = /\/css\/(theme-[\w-]+)\//.exec(new URL(request.url()).pathname)?.[1];

        folder && folders.add(folder)
    });

    return folders
}

// A theme-catalog app offers every registered theme, Neo Dark included, yet opens in its own look: Middle Watch always
// at night, Note G within Ada's pair as the OS prefers. Neither may boot through an unrelated Neo sheet first.
for (const {example, visit, colorScheme, query, theme, folder} of [
    {example: 'theme/middleWatch', visit: 'a dark-OS visit',  colorScheme: 'dark',  query: '', theme: 'neo-theme-mnemosyne-dark', folder: 'theme-mnemosyne'},
    {example: 'theme/middleWatch', visit: 'a light-OS visit', colorScheme: 'light', query: '', theme: 'neo-theme-mnemosyne-dark', folder: 'theme-mnemosyne'},
    {example: 'theme/middleWatch', visit: 'a dark-OS link naming its light scheme', colorScheme: 'dark', query: '?theme=neo-theme-mnemosyne-light', theme: 'neo-theme-mnemosyne-light', folder: 'theme-mnemosyne'},
    {example: 'theme/noteG',       visit: 'a dark-OS visit',  colorScheme: 'dark',  query: '', theme: 'neo-theme-ada-dark',  folder: 'theme-ada'},
    {example: 'theme/noteG',       visit: 'a light-OS visit', colorScheme: 'light', query: '', theme: 'neo-theme-ada-light', folder: 'theme-ada'},
    {example: 'theme/noteG',       visit: 'a dark-OS link naming its light scheme', colorScheme: 'dark', query: '?theme=neo-theme-ada-light', theme: 'neo-theme-ada-light', folder: 'theme-ada'}
]) {
    test(`${example}: ${visit} boots its own theme and fetches no other folder`, async ({page}) => {
        const folders = watchThemeFolders(page);

        await page.emulateMedia({colorScheme});
        await watchBodyThemes(page);
        await page.goto(`/examples/${example}/index.html${query}`);

        await expect(page.locator('.neo-viewport').first()).toHaveClass(new RegExp(`\\b${theme}\\b`));
        expect(await page.evaluate(() => globalThis.bodyThemes), 'one body theme').toEqual([theme]);
        expect([...folders].sort(), 'no unrelated theme folder').toEqual(['theme-base', folder].sort())
    })
}

// A workspace scaffolded by create-app keeps its own minimal loader, which passes neo-config.json through verbatim
// (neomjs/create-app `resources/MicroLoader.mjs`). A copied example still honours `?theme=` and configured `startTheme`.
test('gantt/basic under the create-app loader: a Classic Dark link ends on Classic Dark, body and viewport', async ({page}) => {
    await page.route('**/src/MicroLoader.mjs', route => route.fulfill({
        contentType: 'application/javascript',
        body       : [
            "fetch('./neo-config.json').then(r => r.json()).then(d => {",
            '    self.Neo = {config: {...d}};',
            '    import(d.mainPath);',
            '});'
        ].join('\n')
    }));

    await page.emulateMedia({colorScheme: 'light'});
    await page.goto('/examples/gantt/basic/index.html?theme=neo-theme-dark');

    await expect(page.locator('.neo-viewport').first()).toHaveClass(/\bneo-theme-dark\b/);
    await expect(page.locator('body')).toHaveClass(/\bneo-theme-dark\b/)
});

test('gantt/basic under the create-app loader: an explicit startTheme in neo-config.json wins over light OS and themes[0]', async ({page}) => {
    await page.route('**/src/MicroLoader.mjs', route => route.fulfill({
        contentType: 'application/javascript',
        body       : [
            "fetch('./neo-config.json').then(r => r.json()).then(d => {",
            '    self.Neo = {config: {...d}};',
            '    import(d.mainPath);',
            '});'
        ].join('\n')
    }));

    await page.route('**/examples/gantt/basic/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({json: {...await response.json(), startTheme: 'neo-theme-neo-dark'}})
    });

    await page.emulateMedia({colorScheme: 'light'});
    await page.goto('/examples/gantt/basic/index.html');

    await expect(page.locator('.neo-viewport').first()).toHaveClass(/\bneo-theme-neo-dark\b/);
    await expect(page.locator('body')).toHaveClass(/\bneo-theme-neo-dark\b/)
});

// Neo Light first: a dark OS starts them in Neo Dark. Neo Dark first: a Moth Light link starts them in Neo Light.
for (const {example, visit, colorScheme, query, theme} of [
    {example: 'gantt/basic',           visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'scheduler/eventEditor', visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'toolbar/application',   visit: 'a dark-OS visit', colorScheme: 'dark', query: '', theme: 'neo-theme-neo-dark'},
    {example: 'gantt/bigData',         visit: 'a link carrying an unlisted theme', colorScheme: 'light', query: '?theme=neo-theme-unlisted-light', theme: 'neo-theme-neo-light'},
    {example: 'scheduler/bigData',     visit: 'a link carrying an unlisted theme', colorScheme: 'light', query: '?theme=neo-theme-unlisted-light', theme: 'neo-theme-neo-light'}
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
