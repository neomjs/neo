import {expect, readWorkerId, test} from '../../fixtures.mjs';

/**
 * @summary Whitebox E2E verification for `Neo.button.ThemeSwitcher` across standalone Form,
 * Component/Wrapper, StateProvider, and 3D Gallery examples, covering live App Worker `theme`
 * toggling via Neural Link, Mermaid diagram redraw, light-theme panel legibility on 3D stages,
 * mobile `390 × 844` fit, and cross-window theme synchronization in `stateProvider/multiWindow`
 * and the Multi-Window Country Gallery.
 */
test.describe('Standalone examples ThemeSwitcher', () => {
    test.setTimeout(90000);

    test('form/validation toggles light <-> dark in App Worker and DOM and fits at 390x844', async ({page, neuralLink}) => {
        await page.emulateMedia({colorScheme: 'light'});
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/form/validation/index.html');

        const app      = await neuralLink.connectToApp('Neo.examples.form.validation'),
              viewport = page.locator('.neo-examples-form-validation'),
              switcher = page.locator('.neo-themeswitcher');

        await expect(switcher).toBeVisible({timeout: 30000});
        await expect(viewport).toHaveClass(/neo-theme-neo-light/);

        const [swNode] = await app.queryComponent({ntype: 'themeswitcher'}, ['id']);
        expect(swNode?.id).toBeTruthy();

        await switcher.click();
        await expect(viewport).toHaveClass(/neo-theme-neo-dark/);

        const [vpNode] = await app.queryComponent({className: 'Neo.examples.form.validation.MainContainer'}, ['theme']);
        expect(vpNode?.properties?.theme ?? vpNode?.theme).toBe('neo-theme-neo-dark');

        await page.setViewportSize({width: 390, height: 844});
        const swBox      = await switcher.boundingBox(),
              docScrollW = await page.evaluate(() => document.documentElement.scrollWidth);

        expect(swBox.x).toBeGreaterThanOrEqual(0);
        expect(swBox.x + swBox.width).toBeLessThanOrEqual(390);
        expect(docScrollW).toBeLessThanOrEqual(390)
    });

    test('component/wrapper/mermaid toggles light <-> dark and redraws cleanly', async ({page, neuralLink}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/component/wrapper/mermaid/index.html');

        const app      = await neuralLink.connectToApp('Neo.examples.component.wrapper.mermaid'),
              viewport = page.locator('.neo-examples-mermaid'),
              switcher = page.locator('.neo-themeswitcher'),
              diagram  = page.locator('.neo-mermaid svg');

        await expect(switcher).toBeVisible({timeout: 30000});
        await expect(page.locator('body')).toHaveClass(/neo-theme-neo-light/);
        await expect(diagram).toBeVisible({timeout: 30000});

        await switcher.click();
        await expect(viewport).toHaveClass(/neo-theme-neo-dark/);
        await expect(diagram).toBeVisible();

        const [switchedVp] = await app.queryComponent({className: 'Neo.examples.component.wrapper.mermaid.MainContainer'}, ['theme']);
        expect(switchedVp?.properties?.theme ?? switchedVp?.theme).toBe('neo-theme-neo-dark');

        await switcher.click();
        await expect(viewport).toHaveClass(/neo-theme-neo-light/);
        await expect(diagram).toBeVisible()
    });

    test('component/sparkline switches themes without horizontal overflow at 390x844', async ({page, neuralLink}) => {
        await page.emulateMedia({colorScheme: 'light'});
        await page.setViewportSize({width: 390, height: 844});

        await page.goto('/examples/component/sparkline/index.html');
        const sparkApp = await neuralLink.connectToApp('Neo.examples.component.sparkline');
        await expect(page.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000});
        await page.locator('.neo-themeswitcher').click();
        await expect(page.locator('.neo-examples-sparkline')).toHaveClass(/neo-theme-neo-dark/);

        const [sparkVp] = await sparkApp.queryComponent({className: 'Neo.examples.component.sparkline.MainContainer'}, ['theme']);
        expect(sparkVp?.properties?.theme ?? sparkVp?.theme).toBe('neo-theme-neo-dark');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    });

    test('stateProvider/advanced switches themes without horizontal overflow at 390x844', async ({page, neuralLink}) => {
        await page.setViewportSize({width: 390, height: 844});

        await page.goto('/examples/stateProvider/advanced/index.html');
        const spApp = await neuralLink.connectToApp('Neo.examples.stateProvider.advanced');
        await expect(page.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000});
        await expect(page.locator('body')).toHaveClass(/neo-theme-neo-dark/);
        await page.locator('.neo-themeswitcher').click();
        await expect(page.locator('.neo-viewport')).toHaveClass(/neo-theme-neo-light/);

        const [spVp] = await spApp.queryComponent({className: 'Neo.examples.stateProvider.advanced.MainContainer'}, ['theme']);
        expect(spVp?.properties?.theme ?? spVp?.theme).toBe('neo-theme-neo-light');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    });

    test('component/coronaGallery switches controls panel to light theme with readable label contrast', async ({page, neuralLink}) => {
        await page.setViewportSize({width: 960, height: 540});
        await page.goto('/examples/component/coronaGallery/index.html');

        const app      = await neuralLink.connectToApp('Neo.examples.component.coronaGallery'),
              viewport = page.locator('.neo-gallery-viewport'),
              switcher = page.locator('.neo-themeswitcher'),
              card     = page.locator('.neo-country-gallery-item').first(),
              cardFits = () => card.evaluate(node => {
                  const cardBox    = node.getBoundingClientRect(),
                        galleryBox = node.closest('.neo-country-gallery').getBoundingClientRect();

                  return cardBox.height > 0 && cardBox.top >= galleryBox.top && cardBox.bottom <= galleryBox.bottom
              });

        await expect(switcher).toBeVisible({timeout: 30000});
        await expect(page.locator('body')).toHaveClass(/neo-theme-dark/);
        await expect.poll(cardFits).toBe(true);

        await switcher.click();
        await expect(viewport).toHaveClass(/neo-theme-light/);
        await expect.poll(cardFits).toBe(true);

        const [vpNode] = await app.queryComponent({className: 'Neo.examples.component.coronaGallery.Viewport'}, ['theme']);
        expect(vpNode?.properties?.theme ?? vpNode?.theme).toBe('neo-theme-light');

        // Verify the controls panel dropped the legacy hardcoded #2b2b2b dark background in light theme
        const panelColors = await page.evaluate(() => {
            const panel = document.querySelector('.neo-controls-panel'),
                  label = panel?.querySelector('.neo-rangefield .neo-textfield-label, .neo-box-label');

            return {
                panelBg  : panel ? getComputedStyle(panel).backgroundColor : '',
                labelText: label ? getComputedStyle(label).color : ''
            }
        });

        expect(panelColors.panelBg).not.toBe('rgb(43, 43, 43)');
        expect(panelColors.panelBg).not.toBe(panelColors.labelText)
    });

    for (const [requested, opposite] of [['light', 'dark'], ['dark', 'light']]) {
        test(`SharedCovid starts in Classic ${requested} beside a live Portal`, async ({context, page, neuralLink}) => {
            const portalTheme = `neo-theme-neo-${opposite}`,
                  expectedTheme = `neo-theme-${requested}`,
                  portalPattern = new RegExp(`\\b${portalTheme}\\b`),
                  expectedPattern = new RegExp(`\\b${expectedTheme}\\b`);

            await page.emulateMedia({colorScheme: 'light'});
            await page.addInitScript(theme => localStorage.setItem('portalTheme', theme), portalTheme);
            await page.goto(`/apps/portal/index.html?theme=${portalTheme}`);
            await expect(page.locator('body')).toHaveClass(portalPattern);

            const portalWorkerId = await readWorkerId(page, 10000),
                  covid = await context.newPage();

            expect(portalWorkerId).toBeTruthy();
            await covid.emulateMedia({colorScheme: 'light'});
            await covid.goto(`/apps/sharedcovid/index.html?theme=neo-theme-neo-${requested}`);
            expect(await readWorkerId(covid, 10000)).toBe(portalWorkerId);
            await expect(covid.locator('.covid-viewport')).toHaveClass(expectedPattern);
            await expect(covid.locator('body')).toHaveClass(expectedPattern);

            const app = await neuralLink.connectToApp('SharedCovid'),
                  [viewport] = await app.queryComponent({className: 'SharedCovid.view.MainContainer'}, ['theme']);

            expect(viewport.properties.theme).toBe(expectedTheme);
            await expect(page.locator('body')).toHaveClass(portalPattern);
            await covid.close()
        })
    }

    test('SharedCovid keeps Classic Dark on a direct launch', async ({page}) => {
        await page.emulateMedia({colorScheme: 'light'});
        await page.goto('/apps/sharedcovid/index.html');
        await expect(page.locator('.covid-viewport')).toHaveClass(/\bneo-theme-dark\b/);
        await expect(page.locator('body')).toHaveClass(/\bneo-theme-dark\b/)
    });

    test('stateProvider/multiWindow propagates ThemeSwitcher changes across primary and companion windows', async ({context, page}) => {
        await page.setViewportSize({width: 900, height: 600});
        await page.goto('/examples/stateProvider/multiWindow/index.html');

        const openButton = page.getByRole('button', {name: 'Open second window'}),
              switcher   = page.locator('.neo-themeswitcher');

        await expect(openButton).toBeVisible({timeout: 30000});
        await expect(switcher).toBeVisible();
        await expect(page.locator('body')).toHaveClass(/neo-theme-dark/);

        const [companion] = await Promise.all([
            context.waitForEvent('page'),
            openButton.click()
        ]);

        await expect(companion.locator('.neo-themeswitcher')).toBeVisible({timeout: 30000});
        await expect(companion.locator('body')).toHaveClass(/neo-theme-dark/);

        await switcher.click();
        await expect(page.locator('.neo-viewport')).toHaveClass(/neo-theme-light/);
        await expect(companion.locator('.neo-viewport')).toHaveClass(/neo-theme-light/);

        await companion.close({runBeforeUnload: true})
    })
});

test.describe('Multi-Window Country Gallery launch themes', () => {
    const galleryApp = 'Neo.examples.component.multiWindowCoronaGallery',
          galleryView = {className: galleryApp + '.Viewport'},
          childView = {className: galleryApp + '.childapp.Viewport'};

    test.use({colorScheme: 'light'});

    for (const [requested, opposite] of [['light', 'dark'], ['dark', 'light']]) {
        test(`starts in ${requested} beside a live Portal and returns the same controls`, async ({context, page, neuralLink}) => {
            const portal = await context.newPage();

            await portal.goto(`/apps/portal/index.html?theme=neo-theme-neo-${opposite}`);
            await expect(portal.locator('.neo-viewport').first()).toBeVisible();

            const portalWorkerId = await readWorkerId(portal, 10000);
            expect(portalWorkerId).toBeTruthy();

            await page.goto(`/examples/component/multiWindowCoronaGallery/index.html?theme=neo-theme-neo-${requested}`);
            expect(await readWorkerId(page, 10000)).toBe(portalWorkerId);

            const app = await neuralLink.connectToApp(galleryApp),
                  controls = page.locator('.neo-controls-panel'),
                  maximise = page.locator('.neo-button:has(.fa-window-maximize)');

            await expect(controls).toBeVisible();
            await expectTheme(page, app, galleryView, requested);

            const panelId = await controls.getAttribute('id'),
                  [original] = await app.queryComponent({id: panelId}, ['windowId']),
                  [popup] = await Promise.all([context.waitForEvent('page'), maximise.click()]),
                  popupControls = popup.locator('.neo-controls-panel');

            await expect(popupControls).toHaveAttribute('id', panelId);
            await expect(controls).toHaveCount(0);
            await expectTheme(popup, app, childView, requested);

            const [child] = await app.queryComponent(childView, ['windowId']),
                  [moved] = await app.queryComponent({id: panelId}, ['windowId']);

            expect(child.properties.windowId).not.toBe(original.properties.windowId);
            expect(moved.properties.windowId).toBe(child.properties.windowId);

            for (const scheme of [opposite, requested]) {
                await popup.getByRole('button', {name: `Switch to Classic ${scheme === 'light' ? 'Light' : 'Dark'}`, exact: true}).click();
                await expectTheme(page, app, galleryView, scheme);
                await expectTheme(popup, app, childView, scheme)
            }

            await popup.close();
            await expect(controls).toHaveAttribute('id', panelId);
            await expect(maximise).toBeVisible();
            await expectTheme(page, app, galleryView, requested);

            const [returned] = await app.queryComponent({id: panelId}, ['windowId']);
            expect(returned.properties.windowId).toBe(original.properties.windowId)
        })
    }

    test('a direct start keeps Classic Dark', async ({page, neuralLink}) => {
        await page.goto('/examples/component/multiWindowCoronaGallery/index.html');
        const app = await neuralLink.connectToApp(galleryApp);

        await expectTheme(page, app, galleryView, 'dark')
    })
});

/**
 * @summary Checks the painted theme and the corresponding Gallery viewport in the App Worker.
 * @param {Object} page
 * @param {Object} app
 * @param {Object} selector
 * @param {String} scheme
 * @returns {Promise<void>}
 */
async function expectTheme(page, app, selector, scheme) {
    const theme = `neo-theme-${scheme}`,
          pattern = new RegExp(`\\b${theme}\\b`);

    await expect(page.locator('body')).toHaveClass(pattern);
    await expect(page.locator('.neo-viewport')).toHaveClass(pattern);
    await expect.poll(async () => {
        const [view] = await app.queryComponent(selector, ['theme']);
        return view?.properties?.theme
    }).toBe(theme)
}
