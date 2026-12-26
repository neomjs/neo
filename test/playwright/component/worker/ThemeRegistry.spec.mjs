import {test, expect} from '@playwright/test';
import {loadTheme}    from '../../util/loadTheme.mjs';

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
 * @summary Holds every request a route matches until the returned release runs.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          url
 * @returns {Promise<Function>} The release
 */
async function holdRoute(page, url) {
    let release;

    const held = new Promise(resolve => {release = resolve});

    await page.route(url, async route => {
        await held;
        await route.continue()
    });

    return release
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
 * @returns {Promise<String>} The button's id
 */
async function addButton(page) {
    const {id} = await page.evaluate(() => Neo.worker.App.createNeoInstance({
        importPath: '../button/Base.mjs', ntype: 'button', parentId: 'component-test-viewport', text: 'Themed'
    }));

    await expect(page.locator('#' + id)).toBeVisible();

    return id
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
    });

    test('a window whose first theme is blank loads a theme at runtime with its global sheets', async ({page}) => {
        await openFixture(page, ['']);
        await addButton(page);

        expect(await readNeoDarkScheme(page)).toBe('');
        expect(await loadTheme(page, 'neo-theme-neo-dark')).toBe(true);
        expect(await readNeoDarkScheme(page)).toBe('dark')
    });

    test('a painted view keeps updating while a runtime load waits on its sheets', async ({page}) => {
        const release = await holdRoute(page, '**/dist/development/css/theme-neo/Global.css');

        await openFixture(page, ['neo-theme-light']);

        const id = await addButton(page);

        expect(await loadTheme(page, 'neo-theme-neo-dark', 'start')).toBe(true);

        await page.evaluate(id => Neo.worker.App.setConfigs({id, text: 'While the sheet loads'}), id);
        await expect(page.locator('#' + id), 'the update paints with the sheet still held').toHaveText('While the sheet loads');

        release();
        expect(await loadTheme(page, 'neo-theme-neo-dark', 'wait')).toBe(true);
        expect(await readNeoDarkScheme(page)).toBe('dark')
    });

    for (const fail of [false, true]) {
        test(`a load started before the theme map waits for it, and ${fail ? 'a failed sheet rejects it' : 'resolves once its sheets paint'}`, async ({page}) => {
            const release = await holdRoute(page, '**/resources/theme-map.json');

            fail && await page.route('**/dist/development/css/theme-neo/Global.css', route => route.fulfill({status: 404, body: ''}));

            // The viewport mounts without the map: its sheets wait in the worker's cache
            await openFixture(page, ['neo-theme-light']);

            expect(await loadTheme(page, 'neo-theme-neo-dark', 'start')).toBe(true);

            release();
            expect(await loadTheme(page, 'neo-theme-neo-dark', 'wait')).toBe(!fail);
            // A failed sheet paints nothing: the probe keeps the light scheme the body passes down
            expect(await readNeoDarkScheme(page) === 'dark').toBe(!fail)
        })
    }

    test('a themeCatalog app waits for a held theme-map.json before onStart so ?theme= resolves against the catalog', async ({page}) => {
        let mapRequested;
        const mapArrived = new Promise(resolve => {mapRequested = resolve});
        let release;
        const held = new Promise(resolve => {release = resolve});

        await page.route('**/resources/theme-map.json', async route => {
            mapRequested();
            await held;
            await route.continue()
        });

        await page.route('**/empty-viewport/neo-config.json', async route => {
            const response = await route.fetch();
            await route.fulfill({json: {...await response.json(), themeCatalog: true, themes: ['neo-theme-light']}})
        });

        await page.goto('test/playwright/component/apps/empty-viewport/index.html?theme=neo-theme-neo-dark');
        await mapArrived;
        await page.waitForTimeout(300);

        // With the map still held, onLoadApplication has not called onStart yet, so no viewport has painted un-themed.
        await expect(page.locator('#component-test-viewport')).toHaveCount(0);

        release();

        await expect(page.locator('#component-test-viewport')).toBeAttached();
        await expect(page.locator('body')).toHaveClass(/\bneo-theme-neo-dark\b/);
        expect(await readNeoDarkScheme(page)).toBe('dark')
    })
});
