import {test, expect} from '@playwright/test';

const driver = '../../test/playwright/component/apps/empty-viewport/loadThemeDriver.mjs';

let driverCount = 0;

/**
 * @summary Opens the empty viewport app with `themes` and records every theme sheet the page requests.
 * @param {import('@playwright/test').Page} page
 * @param {String[]}                        themes
 * @returns {Promise<String[]>} The requested sheets as `folder/path.css`, growing as the page requests more
 */
async function openFixture(page, themes) {
    const sheets = [];

    page.on('request', request => {
        const [, sheet] = new URL(request.url()).pathname.split('/dist/development/css/');

        sheet && sheets.push(sheet)
    });

    await page.route('**/empty-viewport/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({json: {...await response.json(), themes}})
    });

    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeAttached();

    return sheets
}

/**
 * @summary Loads a theme into the page's window through the App Worker's theme registry.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          theme
 * @returns {Promise<Boolean>} Whether the load resolved
 */
async function loadTheme(page, theme) {
    const {success} = await page.evaluate(({driver, n, theme}) => Neo.worker.App.loadModule({
        path: `${driver}?theme=${theme}&windowId=${Neo.worker.Manager.windowId}&n=${n}`
    }), {driver, n: ++driverCount, theme});

    return success
}

/**
 * @summary Reads `--neo-color-scheme` on a node that carries the Neo dark theme's class: theme-neo's `Global` sheet
 * declares it there as `dark`, so the value says whether that sheet paints.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>}
 */
function readNeoDarkScheme(page) {
    return page.evaluate(() => {
        const node = document.createElement('div');

        node.className = 'neo-theme-neo-dark';
        document.body.append(node);

        const value = getComputedStyle(node).getPropertyValue('--neo-color-scheme').trim();

        node.remove();

        return value
    })
}

/**
 * @summary Adds a button to the viewport and waits until it paints: the mount waits for its theme sheets.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
async function addButton(page) {
    const {id} = await page.evaluate(() => Neo.worker.App.createNeoInstance({
        importPath: '../button/Base.mjs', ntype: 'button', parentId: 'component-test-viewport', text: 'Themed'
    }));

    await expect(page.locator('#' + id)).toBeVisible()
}

/**
 * @summary A window's theme registry in a real browser: a theme loads for every class the window holds at runtime,
 * a sheet that failed to load is requested again by the next load, and a class that mounts later requests every
 * theme the window admits.
 */
test.describe('Neo.worker.App theme registry in a live window', () => {
    test('a theme loaded at runtime paints, a failed sheet loads on the next try, and a class that mounts afterwards requests both themes', async ({page}) => {
        let failures = 1;

        await page.route('**/dist/development/css/theme-neo/Global.css', route =>
            failures-- > 0 ? route.fulfill({status: 404, body: ''}) : route.continue()
        );

        const sheets = await openFixture(page, ['neo-theme-light']),
              before = await readNeoDarkScheme(page);

        expect(before, 'boot does not load the Neo dark theme').not.toBe('dark');

        expect(await loadTheme(page, 'neo-theme-neo-dark'), 'the 404 rejects the load').toBe(false);
        expect(await readNeoDarkScheme(page), 'the failed sheet paints nothing').toBe(before);

        expect(await loadTheme(page, 'neo-theme-neo-dark'), 'the next load requests the sheet again').toBe(true);
        expect(await readNeoDarkScheme(page)).toBe('dark');
        expect(sheets.filter(sheet => sheet === 'theme-neo/Global.css')).toHaveLength(2);

        await addButton(page);

        expect(sheets.filter(sheet => sheet.endsWith('/button/Base.css')).sort()).toEqual([
            'src/button/Base.css',
            'theme-base/button/Base.css',
            'theme-classic/button/Base.css',
            'theme-neo/button/Base.css'
        ])
    });

    test('a window without themes boots no theme sheet and loads a theme at runtime', async ({page}) => {
        const sheets = await openFixture(page, []);

        await addButton(page);

        expect(sheets, 'boot requests no theme sheet').toEqual([]);
        expect(await readNeoDarkScheme(page)).toBe('');

        expect(await loadTheme(page, 'neo-theme-neo-dark')).toBe(true);
        expect(await readNeoDarkScheme(page)).toBe('dark');
        expect(sheets).toEqual(expect.arrayContaining([
            'src/Global.css', 'theme-neo/Global.css', 'src/button/Base.css', 'theme-neo/button/Base.css'
        ]))
    })
});
