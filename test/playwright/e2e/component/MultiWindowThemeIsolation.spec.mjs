import {expect, test} from '../../fixtures.mjs';

/**
 * @summary SharedWorker theme isolation for multi-window example ViewportControllers:
 * launching or toggling `multiWindowCoronaGallery`, `multiWindowHelix`, or `stateProvider/multiWindow`
 * beside an open Portal tab or a sibling tab must never overwrite unrelated apps in `Neo.apps`, while
 * each example's own detached controls / companion window still synchronizes theme in both directions.
 */
const PORTAL_LIGHT  = 'neo-theme-neo-light',
      CLASSIC_DARK  = 'neo-theme-dark',
      CLASSIC_LIGHT = 'neo-theme-light';

/**
 * @summary Reads all `neo-theme-*` classes currently present on `document.body` and the root `.neo-viewport`.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{bodyThemes: String[], vpThemes: String[]}>}
 */
async function readThemes(page) {
    return page.evaluate(() => {
        const vp = document.querySelector('.neo-viewport');

        return {
            bodyThemes: [...document.body.classList].filter(cls => cls.startsWith('neo-theme-')),
            vpThemes  : [...(vp?.classList || [])].filter(cls => cls.startsWith('neo-theme-'))
        }
    })
}

/**
 * @summary Boots the Portal on Neo Light inside `context` so subsequent tabs share its `neomjs-app-worker`.
 * @param {import('@playwright/test').BrowserContext} context
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openLightPortal(context) {
    const portal = await context.newPage();

    await portal.setViewportSize({width: 1280, height: 800});
    await portal.addInitScript(theme => window.localStorage.setItem('portalTheme', theme), PORTAL_LIGHT);
    await portal.goto('/apps/portal/index.html#/examples/devmode');

    await expect.poll(() => readThemes(portal), 'Portal initial Neo Light theme').toEqual({
        bodyThemes: [PORTAL_LIGHT],
        vpThemes  : [PORTAL_LIGHT]
    });

    return portal
}

test.describe('Multi-window example SharedWorker theme isolation', () => {
    test.setTimeout(120000);

    test('multiWindowCoronaGallery preserves Portal theme and syncs its detached GalleryControls popup', async ({context}) => {
        const portal  = await openLightPortal(context),
              gallery = await context.newPage();

        await gallery.setViewportSize({width: 1280, height: 800});
        await gallery.goto('/examples/component/multiWindowCoronaGallery/index.html');

        const switcher = gallery.locator('.neo-themeswitcher');

        await expect(switcher).toBeVisible({timeout: 30000});
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after Gallery launch').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await switcher.click();
        await expect(gallery.locator('.neo-viewport')).toHaveClass(/\bneo-theme-light\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after Gallery switch to Classic Light').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await switcher.click();
        await expect(gallery.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after Gallery switch back to Classic Dark').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        // Detached GalleryControls popup in the same SharedWorker still syncs bidirectionally with Gallery only
        const controls = await context.newPage();

        await controls.setViewportSize({width: 360, height: 700});
        await controls.goto('/examples/component/multiWindowCoronaGallery/childapp/index.html');

        const popupSwitcher = controls.locator('.neo-themeswitcher');

        await expect(popupSwitcher).toBeVisible({timeout: 30000});
        await expect(controls.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);

        await popupSwitcher.click();
        await expect(controls.locator('.neo-viewport')).toHaveClass(/\bneo-theme-light\b/);
        await expect(gallery.locator('.neo-viewport')).toHaveClass(/\bneo-theme-light\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after popup toggle to Classic Light').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await popupSwitcher.click();
        await expect(controls.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect(gallery.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after popup toggle back to Classic Dark').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await controls.close({runBeforeUnload: true});
        await expect(gallery.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000})
    });

    test('multiWindowHelix preserves Portal theme and syncs its detached HelixControls popup', async ({context}) => {
        const portal = await openLightPortal(context),
              helix  = await context.newPage();

        await helix.setViewportSize({width: 1280, height: 800});
        await helix.goto('/examples/component/multiWindowHelix/index.html');

        const switcher = helix.locator('.neo-themeswitcher');

        await expect(switcher).toBeVisible({timeout: 30000});
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after Helix launch').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await switcher.click();
        await expect(helix.locator('.neo-viewport')).toHaveClass(/\bneo-theme-light\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after Helix toggle').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        const controls = await context.newPage();

        await controls.setViewportSize({width: 360, height: 700});
        await controls.goto('/examples/component/multiWindowHelix/childapp/index.html');

        const popupSwitcher = controls.locator('.neo-themeswitcher');

        await expect(popupSwitcher).toBeVisible({timeout: 30000});
        await expect(controls.locator('.neo-viewport')).toHaveClass(/\bneo-theme-light\b/);

        await popupSwitcher.click();
        await expect(controls.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect(helix.locator('.neo-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after HelixControls toggle').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await controls.close({runBeforeUnload: true});
        await expect(helix.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000})
    });

    test('stateProvider/multiWindow preserves Portal theme while syncing primary and companion windows', async ({context}) => {
        const portal  = await openLightPortal(context),
              primary = await context.newPage();

        await primary.setViewportSize({width: 900, height: 600});
        await primary.goto('/examples/stateProvider/multiWindow/index.html');

        const openButton = primary.getByRole('button', {name: 'Open second window'}),
              switcher   = primary.locator('.neo-themeswitcher');

        await expect(openButton).toBeVisible({timeout: 30000});
        await expect(switcher).toBeVisible();
        await expect(primary.locator('body')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after stateProvider/multiWindow launch').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        const [companion] = await Promise.all([
            context.waitForEvent('page'),
            openButton.click()
        ]);

        const companionSwitcher = companion.locator('.neo-themeswitcher');

        await expect(companionSwitcher).toBeVisible({timeout: 30000});
        await expect(companion.locator('body')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));

        await switcher.click();
        await expect(primary.locator('.neo-viewport')).toHaveClass(new RegExp(`\\b${CLASSIC_LIGHT}\\b`));
        await expect(companion.locator('.neo-viewport')).toHaveClass(new RegExp(`\\b${CLASSIC_LIGHT}\\b`));
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after primary toggle').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await companionSwitcher.click();
        await expect(primary.locator('.neo-viewport')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));
        await expect(companion.locator('.neo-viewport')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));
        await expect.poll(() => readThemes(portal), 'Portal stays Neo Light after companion toggle').toEqual({
            bodyThemes: [PORTAL_LIGHT],
            vpThemes  : [PORTAL_LIGHT]
        });

        await companion.close({runBeforeUnload: true})
    });

    test('two tabs of the same multi-window example toggle themes independently', async ({context}) => {
        for (const path of [
            '/examples/component/multiWindowCoronaGallery/index.html',
            '/examples/component/multiWindowHelix/index.html',
            '/examples/stateProvider/multiWindow/index.html'
        ]) {
            const tab1 = await context.newPage(),
                  tab2 = await context.newPage();

            await tab1.goto(path);
            await expect(tab1.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000});
            await expect(tab1.locator('body')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));

            await tab2.goto(path);
            await expect(tab2.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000});
            await expect(tab2.locator('body')).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));

            await tab2.locator('.neo-themeswitcher').click();
            await expect(tab2.locator('.neo-viewport')).toHaveClass(new RegExp(`\\b${CLASSIC_LIGHT}\\b`));
            await expect(tab1.locator('body'), `${path}: tab1 stays Classic Dark`).toHaveClass(new RegExp(`\\b${CLASSIC_DARK}\\b`));

            await tab2.close({runBeforeUnload: true});
            await tab1.close({runBeforeUnload: true})
        }
    })
});
