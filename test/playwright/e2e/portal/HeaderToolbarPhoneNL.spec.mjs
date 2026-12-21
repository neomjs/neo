import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Measures `.portal-header-toolbar` and its interactive buttons in viewport pixels.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function readHeaderGeometry(page) {
    return page.evaluate(() => {
        const toolbar = document.querySelector('.portal-header-toolbar'),
              rect    = toolbar.getBoundingClientRect(),
              buttons = [...toolbar.querySelectorAll('a.neo-button, button.neo-button')].map(node => {
                  const box   = node.getBoundingClientRect(),
                        style = getComputedStyle(node);

                  return {
                      ariaLabel: node.getAttribute('aria-label'),
                      height   : Math.round(box.height),
                      left     : +box.left.toFixed(2),
                      right    : +box.right.toFixed(2),
                      text     : node.innerText.trim(),
                      top      : Math.round(box.top),
                      visible  : style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0,
                      width    : +box.width.toFixed(2)
                  }
              });

        return {
            buttons,
            clientWidth    : toolbar.clientWidth,
            height         : Math.round(rect.height),
            scrollWidth    : toolbar.scrollWidth,
            separateBarNode: document.querySelectorAll('.portal-header-toolbar .separate-bar').length
        }
    })
}

/**
 * @summary Compares the header canvas's measured button rectangles with the visible controls.
 * @param {import('@playwright/test').Page} page
 * @param {Object} app Application-bound Neural Link client.
 * @returns {Promise<Boolean>}
 */
async function headerWavesMatchButtons(page, app) {
    const header = await page.locator('.portal-header-toolbar').evaluate(toolbar => {
        const canvas = toolbar.querySelector('.app-header-canvas'),
              origin = canvas.getBoundingClientRect(),
              rects  = [...toolbar.querySelectorAll('a.neo-button, button.neo-button')].flatMap(button => {
                  const {x, y, width, height} = button.getBoundingClientRect();

                  return width && height ? [{id: button.id, x: x - origin.x, y: y - origin.y, width, height}] : []
              });

        return {id: canvas.id, rects}
    });

    const matches = await app.queryComponent({id: header.id}, ['navRects']),
          canvas  = Array.isArray(matches) ? matches[0] : matches,
          cached  = canvas?.properties?.navRects;

    if (cached?.length !== header.rects.length) return false;

    return header.rects.every(rect => {
        const received = cached.find(item => item.id === rect.id);

        return received && ['x', 'y', 'width', 'height'].every(key => Math.abs(received[key] - rect[key]) < 0.75)
    })
}

test.describe('Portal phone header: single 58px row with Theme, GitHub and Discord (Neural Link)', () => {
    test('keeps phone wave geometry aligned before viewport state catches up and after a theme change', async ({neuralLink, page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/apps/portal/index.html#/services');

        const app      = await neuralLink.connectToApp('Portal'),
              viewport = page.locator('.neo-viewport').first(),
              toolbar  = page.locator('.portal-header-toolbar'),
              switcher = toolbar.locator('[aria-label="Switch Theme"]');

        await expect(viewport).toHaveClass(/portal-size-x-small/);

        // Hold the App Worker in its pre-phone state while the CSS viewport is already phone-sized,
        // pausing monitorSize so the initial 390px ResizeObserver report cannot overwrite size mid-check.
        const viewportId = await viewport.getAttribute('id');

        await app.setProperties(viewportId, {monitorSize: false, size: 'medium'});
        await expect(viewport).toHaveClass(/portal-size-medium/);
        await expect(switcher).toBeAttached();
        await expect(switcher).toBeHidden();
        await expect.poll(() => headerWavesMatchButtons(page, app)).toBe(true);

        await toolbar.getByRole('button', {name: /^Theme: /}).click();
        await page.getByRole('menuitemradio', {name: 'Copper Threshold Light', exact: true}).click();
        await expect(viewport).toHaveClass(/neo-theme-sophie-light/);
        await expect.poll(() => headerWavesMatchButtons(page, app)).toBe(true);

        await app.setProperties(viewportId, {monitorSize: true});
        await page.setViewportSize({width: 1440, height: 900});
        await expect(switcher).toBeVisible();
        await expect.poll(() => headerWavesMatchButtons(page, app)).toBe(true)
    });

    for (const width of [360, 390, 640]) {
        test(`at ${width}px wide #/examples fits all 8 header targets (>=44px high) on one 58px row with zero horizontal scroll`, async ({neuralLink, page}) => {
            await page.setViewportSize({width, height: 844});
            await page.goto('/apps/portal/index.html#/examples');

            const app = await neuralLink.connectToApp('Portal');

            await expect(page.locator('.portal-header-toolbar .logo')).toBeVisible({timeout: 20000});

            const providers  = await app.findInstances({className: 'Portal.view.ViewportStateProvider'}, ['id']),
                  providerId = (Array.isArray(providers) ? providers[0] : providers).id;

            await app.modifyStateProvider(providerId, {blogPostCount: 59});

            const newsMatches = await app.queryComponent({reference: 'news-header-button'}, ['badgeText']),
                  newsBtn     = Array.isArray(newsMatches) ? newsMatches[0] : newsMatches;

            expect(newsBtn?.properties?.badgeText).toBe(59);

            await expect.poll(async () => {
                const matches = await app.queryComponent({reference: 'home-button'}, ['text']),
                      home    = Array.isArray(matches) ? matches[0] : matches;
                return home?.properties?.text === null
            }, {timeout: 10000}).toBe(true);

            await expect.poll(async () => {
                const g = await readHeaderGeometry(page);
                return g.buttons.length === 8 && g.buttons.every(b => b.visible && b.top === 5)
            }, {timeout: 10000}).toBe(true);

            const geometry = await readHeaderGeometry(page);

            expect(geometry.height).toBe(58);
            expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
            expect(geometry.separateBarNode).toBe(0);
            expect(geometry.buttons).toHaveLength(8);

            for (const btn of geometry.buttons) {
                expect(btn.visible).toBe(true);
                expect(btn.height).toBeGreaterThanOrEqual(44);
                expect(btn.top).toBe(5);
                expect(btn.left).toBeGreaterThanOrEqual(0);
                expect(btn.right).toBeLessThanOrEqual(width)
            }

            expect(geometry.buttons[0].text).toBe('');
            expect(geometry.buttons[0].ariaLabel).toBe('Neo.mjs Home');
            expect(geometry.buttons[5].ariaLabel).toMatch(/^Theme: /);
            expect(geometry.buttons[6].ariaLabel).toBe('GitHub');
            expect(geometry.buttons[7].ariaLabel).toBe('Join Discord')
        })
    }

    test('at 360px wide #/examples fits all 8 header targets under fallback sans-serif when its web fonts are blocked', async ({neuralLink, page}) => {
        // The engine ships its theme faces (`resources/fonts`); abort both local and any third-party font routes
        await page.route('**/resources/fonts/**', route => route.abort());
        await page.route('**/*fonts.googleapis.com/**', route => route.abort());
        await page.setViewportSize({width: 360, height: 844});
        await page.goto('/apps/portal/index.html#/examples');

        const app = await neuralLink.connectToApp('Portal');

        await expect(page.locator('.portal-header-toolbar .logo')).toBeVisible({timeout: 20000});

        const providers  = await app.findInstances({className: 'Portal.view.ViewportStateProvider'}, ['id']),
              providerId = (Array.isArray(providers) ? providers[0] : providers).id;

        await app.modifyStateProvider(providerId, {blogPostCount: 59});

        await expect.poll(async () => {
            const matches = await app.queryComponent({reference: 'home-button'}, ['text']),
                  home    = Array.isArray(matches) ? matches[0] : matches;
            return home?.properties?.text === null
        }, {timeout: 10000}).toBe(true);

        await expect.poll(async () => {
            const g = await readHeaderGeometry(page);
            return g.buttons.length === 8 && g.buttons.every(b => b.visible && b.top === 5)
        }, {timeout: 10000}).toBe(true);

        const geometry = await readHeaderGeometry(page);

        expect(geometry.height).toBe(58);
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
        expect(geometry.buttons).toHaveLength(8);

        for (const btn of geometry.buttons) {
            expect(btn.height).toBeGreaterThanOrEqual(44);
            expect(btn.top).toBe(5);
            expect(btn.left).toBeGreaterThanOrEqual(0);
            expect(btn.right).toBeLessThanOrEqual(360)
        }
    });

    test('at 390x844 the appearance menu chooses either Amber Thread scheme and the choice survives reload', async ({neuralLink, page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/apps/portal/index.html#/examples');

        const app = await neuralLink.connectToApp('Portal');

        const themeBtn = page.locator('.portal-header-toolbar').getByRole('button', {name: /^Theme: /});
        await expect(page.getByRole('button', {name: 'Switch Theme', exact: true})).not.toBeVisible();
        await themeBtn.focus();
        await page.keyboard.press('Enter');
        await page.getByRole('menuitemradio', {name: 'Amber Thread Light'}).click();

        await expect.poll(async () => {
            const hit = await app.queryComponent({className: 'Portal.view.Viewport'}, ['theme']);
            return (Array.isArray(hit) ? hit[0] : hit)?.properties?.theme
        }, {timeout: 10000}).toBe('neo-theme-emmy-light');

        await themeBtn.click();
        await page.getByRole('menuitemradio', {name: 'Amber Thread Dark'}).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('portalTheme'))).toBe('neo-theme-emmy-dark');
        await page.reload();
        await expect(themeBtn).toHaveAccessibleName('Theme: Amber Thread Dark');

        await page.goto('/apps/portal/index.html#/home');
        await expect(page.locator('.portal-home-hero-content .get-started-button')).toBeVisible({timeout: 20000});

        await expect.poll(async () => {
            const {buttons, height, separateBarNode} = await readHeaderGeometry(page);

            return {
                buttonCount: buttons.length,
                height,
                separateBarNode,
                singleRow  : buttons.every(button => button.visible && button.top === 5)
            }
        }, {timeout: 10000}).toEqual({buttonCount: 8, height: 58, separateBarNode: 0, singleRow: true})
    });

    test('at 1440x900 desktop header preserves the Neo.mjs wordmark', async ({neuralLink, page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/apps/portal/index.html#/examples');

        await neuralLink.connectToApp('Portal');
        const logo = page.locator('.portal-header-toolbar .logo');
        await expect(logo).toBeVisible({timeout: 20000});
        await expect(logo).toContainText('Neo.mjs');
        const menu   = page.getByRole('button', {name: /^Theme: /}),
              toggle = page.getByRole('button', {name: 'Switch Theme', exact: true});
        await menu.click();
        await page.getByRole('menuitemradio', {name: 'Amber Thread Dark'}).click();
        await expect(menu).toHaveAccessibleName('Theme: Amber Thread Dark');
        await toggle.click();
        await expect(menu).toHaveAccessibleName('Theme: Amber Thread Light');
        await expect.poll(() => page.evaluate(() => localStorage.getItem('portalTheme'))).toBe('neo-theme-emmy-light')
    });

    for (const [family, name] of [['julia', 'Campanile'], ['euclid', 'Margin Rule'], ['maryam', 'Floor Sheet']]) {
        test(`appearance menu selects ${name} Light & Dark at 390px with reload persistence and desktop Switch Theme flips them`, async ({neuralLink, page}) => {
            await page.setViewportSize({width: 390, height: 844});
            await page.goto('/apps/portal/index.html#/examples');

            const app      = await neuralLink.connectToApp('Portal'),
                  themeBtn = page.locator('.portal-header-toolbar').getByRole('button', {name: /^Theme: /});

            await themeBtn.focus();
            await page.keyboard.press('Enter');
            const lightChoice = page.getByRole('menuitemradio', {name: `${name} Light`, exact: true});
            await expect(lightChoice).toBeVisible();
            await lightChoice.click();

            await expect.poll(async () => {
                const hit = await app.queryComponent({className: 'Portal.view.Viewport'}, ['theme']);
                return (Array.isArray(hit) ? hit[0] : hit)?.properties?.theme
            }, {timeout: 10000}).toBe(`neo-theme-${family}-light`);

            await themeBtn.click();
            await page.getByRole('menuitemradio', {name: `${name} Dark`}).click();
            await expect.poll(() => page.evaluate(() => localStorage.getItem('portalTheme'))).toBe(`neo-theme-${family}-dark`);
            await page.reload();
            await expect(themeBtn).toHaveAccessibleName(`Theme: ${name} Dark`);

            await page.setViewportSize({width: 1440, height: 900});
            await page.getByRole('button', {name: 'Switch Theme', exact: true}).click();
            await expect(themeBtn).toHaveAccessibleName(`Theme: ${name} Light`);
            await expect.poll(() => page.evaluate(() => localStorage.getItem('portalTheme'))).toBe(`neo-theme-${family}-light`)
        })
    }
});
