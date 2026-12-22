import {expect, test} from '../../fixtures.mjs';

// The row from left to right. Below 370px it ends with GitHub
const NARROW_ROW = ['Neo.mjs Home', 'Learn', 'API Reference', 'News', 'Examples', 'Connect', expect.stringMatching(/^Theme: /), 'GitHub'],
      PHONE_ROW  = [...NARROW_ROW, 'Join Discord'];

/**
 * @summary Measures `.portal-header-toolbar` and the buttons it shows in viewport pixels.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function readHeaderGeometry(page) {
    return page.evaluate(() => {
        const toolbar = document.querySelector('.portal-header-toolbar'),
              rect    = toolbar.getBoundingClientRect(),
              shown   = node => node.checkVisibility({visibilityProperty: true}) && node.getBoundingClientRect().width > 0,
              buttons = [...toolbar.querySelectorAll('a.neo-button, button.neo-button')].filter(shown).map(node => {
                  const box   = node.getBoundingClientRect(),
                        label = node.querySelector('.neo-button-text'),
                        text  = label && shown(label) ? label.getBoundingClientRect() : box;

                  return {
                      height  : Math.round(box.height),
                      left    : +box.left.toFixed(2),
                      name    : node.getAttribute('aria-label') || label.innerText.trim(),
                      right   : +box.right.toFixed(2),
                      textFits: text.left >= box.left && text.right <= box.right,
                      top     : Math.round(box.top)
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

    for (const fonts of ['web fonts', 'fallback fonts']) {
        for (const width of [360, 370, 390, 640]) {
            const row = width < 370 ? NARROW_ROW : PHONE_ROW;

            test(`at ${width}px wide with ${fonts} #/examples shows its ${row.length} header targets on one 58px row`, async ({neuralLink, page}) => {
                // The engine ships its theme faces (`resources/fonts`); abort both local and any third-party font routes
                if (fonts === 'fallback fonts') {
                    await page.route('**/resources/fonts/**', route => route.abort());
                    await page.route('**/*fonts.googleapis.com/**', route => route.abort())
                }

                await page.setViewportSize({width, height: 844});
                await page.goto('/apps/portal/index.html#/examples');

                const app = await neuralLink.connectToApp('Portal');

                await expect(page.locator('.portal-header-toolbar .logo')).toBeVisible({timeout: 20000});

                const providers  = await app.findInstances({className: 'Portal.view.ViewportStateProvider'}, ['id']),
                      providerId = (Array.isArray(providers) ? providers[0] : providers).id;

                await app.modifyStateProvider(providerId, {blogPostCount: 59});
                await expect(page.locator('.portal-header-toolbar .neo-button-badge')).toHaveText('59');

                await expect.poll(async () => {
                    const matches = await app.queryComponent({reference: 'home-button'}, ['text']),
                          home    = Array.isArray(matches) ? matches[0] : matches;
                    return home?.properties?.text === null
                }, {timeout: 10000}).toBe(true);

                await expect.poll(async () => (await readHeaderGeometry(page)).buttons.map(button => button.name), {timeout: 10000}).toEqual(row);
                await expect.poll(() => headerWavesMatchButtons(page, app)).toBe(true);

                const {buttons, clientWidth, height, scrollWidth, separateBarNode} = await readHeaderGeometry(page);

                expect(height).toBe(58);
                expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
                expect(separateBarNode).toBe(0);

                buttons.forEach((button, index) => {
                    expect(button.height, button.name).toBeGreaterThanOrEqual(44);
                    expect(button.top, button.name).toBe(5);
                    expect(button.left, button.name).toBeGreaterThanOrEqual(buttons[index - 1]?.right ?? 0);
                    expect(button.right, button.name).toBeLessThanOrEqual(width);
                    expect(button.textFits, `${button.name} keeps its label inside its target`).toBe(true)
                })
            })
        }
    }

    for (const width of [360, 370, 390, 430]) {
        test(`at ${width}px wide the theme which writes its buttons in capitals keeps every label inside its target`, async ({page}) => {
            await page.addInitScript(() => localStorage.setItem('portalTheme', 'neo-theme-light'));
            await page.setViewportSize({width, height: 844});
            await page.goto('/apps/portal/index.html#/examples');
            await expect(page.locator('.neo-theme-light .portal-header-toolbar .logo')).toBeVisible({timeout: 20000});

            await expect.poll(async () => (await readHeaderGeometry(page)).buttons.filter(button => !button.textFits).map(button => button.name)).toEqual([])
        })
    }

    test('one tap on API opens the reference and marks that entry alone', async ({neuralLink, page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto('/apps/portal/index.html#/examples');
        await neuralLink.connectToApp('Portal');

        const toolbar = page.locator('.portal-header-toolbar');

        await toolbar.getByRole('link', {name: 'API Reference', exact: true}).click();
        await expect(page.locator('.docs-shell')).toBeVisible({timeout: 20000});
        await expect(toolbar.locator('[aria-current]')).toHaveCount(1);
        await expect(toolbar.locator('[aria-current]')).toHaveAccessibleName('API Reference')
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
                singleRow  : buttons.every(button => button.top === 5)
            }
        }, {timeout: 10000}).toEqual({buttonCount: 9, height: 58, separateBarNode: 0, singleRow: true})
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
