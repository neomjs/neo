import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const DOCS_URL   = '/docs/index.html',
      PORTAL_URL = '/docs',
      PORTAL_CFG = 'apps/portal/neo-config.json',
      LIGHT      = 'neo-theme-neo-light',
      DARK       = 'neo-theme-neo-dark',
      HOSTS      = [
          {name: 'standalone', landing: DOCS_URL,   base: `${DOCS_URL}#/reference/`, isPortal: false},
          {name: 'Portal',     landing: PORTAL_URL, base: '/docs-preview/',          isPortal: true}
      ],
      THEMES     = [
          {name: 'Light', cls: LIGHT},
          {name: 'Dark',  cls: DARK}
      ],
      VIEWPORTS  = [
          {name: 'desktop', size: {width: 1440, height: 900}, mobile: false},
          {name: 'mobile',  size: {width: 390,  height: 844}, mobile: true}
      ];

/**
 * @summary Release-gate developer journey across both hosts (standalone `/docs` and Portal `/docs`),
 * both Neo themes (`neo-theme-neo-light` and `neo-theme-neo-dark`), and both viewports (`1440×900` and `390×844`).
 */
test.describe('Docs release-gate developer journey', () => {
    test.beforeAll(ensureDocsOutput);

    for (const host of HOSTS) {
        for (const viewport of VIEWPORTS) {
            test(`${host.name} · ${viewport.name} remembers two reading positions on the same class`, async ({page}) => {
                await page.setViewportSize(viewport.size);
                await page.goto(host.base + 'Neo.grid.Container');

                const article = page.locator('.docs-shell .reference-content'),
                      heading = article.locator('h1'),
                      offset  = () => article.evaluate(node => node.scrollTop),
                      atClass = async top => {
                          await expect(heading).toHaveText('Neo.grid.Container');
                          await expect.poll(async () => Math.abs(await offset() - top)).toBeLessThanOrEqual(50)
                      },
                      openAt = async fraction => {
                          const links = article.locator('.member-card-head a'),
                                link  = links.nth(Math.floor(await links.count() * fraction));

                          await link.evaluate(node => node.scrollIntoView({block: 'center'}));
                          await expect(link).toBeInViewport();
                          const top = await offset(), name = await link.innerText();
                          expect(top).toBeGreaterThan(500);
                          await link.click();
                          await expect(heading).toHaveText(name);
                          await expect.poll(offset).toBe(0);
                          return {name, top}
                      };

                await atClass(0);
                const first = await openAt(0.3);
                await article.locator('.class-path a').click();
                await atClass(0);
                const second = await openAt(0.7);
                expect(second.top).toBeGreaterThan(first.top + 500);

                await page.goBack();
                await atClass(second.top);
                await page.goBack();
                await expect(heading).toHaveText(first.name);
                await page.goBack();
                await atClass(first.top);
                await page.goForward();
                await expect(heading).toHaveText(first.name);
                await page.goForward();
                await atClass(second.top)
            })
        }

        for (const theme of THEMES) {
            for (const viewport of VIEWPORTS) {
                test(`${host.name} · ${theme.name} · ${viewport.name} completes the OQ-6 journey`, async ({page}) => {
                    const errors        = [],
                          monacoLoads   = [],
                          searchFetches = [];

                    page.on('pageerror', error => errors.push(error.message));
                    page.context().on('request', request => {
                        const {pathname} = new URL(request.url());

                        if (pathname.endsWith('/docs/output/search.json')) {
                            searchFetches.push(pathname)
                        }
                        if (!host.isPortal && /monaco|LivePreview/i.test(pathname)) {
                            monacoLoads.push(pathname)
                        }
                    });

                    await page.setViewportSize(viewport.size);
                    await page.goto(host.isPortal
                        ? `${host.landing}?theme=${theme.cls}`
                        : `${host.landing}?theme=${theme.cls}#/reference`);

                    const shell   = page.locator('.docs-shell'),
                          article = shell.locator('.reference-content'),
                          search  = shell.locator('input.reference-search');

                    await expect(article.locator('h1')).toHaveText('Neo.mjs API Reference');
                    await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${theme.cls}\\b`));
                    await expect(shell.locator('.top-bar')).toHaveCount(host.isPortal ? 0 : 1);

                    // Verify no horizontal document overflow on landing.
                    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

                    // 1. Open Neo.button.Base → text config (literal null default + declaring class) → Back.
                    await article.locator('.landing-card a', {hasText: 'Neo.button.Base'}).click();
                    await expect(article.locator('h1')).toHaveText('Neo.button.Base');
                    await expect(article.locator('.example-link')).toHaveAttribute('href', '/examples/button/base/index.html');
                    await expect(article.locator('.try-example')).toHaveCount(host.isPortal ? 1 : 0);

                    await article.locator('.member-card-head a', {hasText: /^text$/}).click();
                    await expect(article.locator('h1')).toHaveText('text');
                    await expect(article.locator('.member-kind')).toHaveText('Reactive config');
                    await expect(article.locator('.facts dt', {hasText: 'Default'}).locator('+ dd code')).toHaveText('null');
                    await expect(article.locator('.facts dt', {hasText: 'Declared in'}).locator('+ dd')).toHaveText('Neo.button.Base');

                    await page.goBack();
                    await expect(article.locator('h1')).toHaveText('Neo.button.Base');

                    // 2. Exact-name Neo.grid.Container search → heading focus → own configs above inherited → Grid method → Back.
                    await search.fill('Neo.grid.Container');
                    const results = shell.locator('.reference-nav [role="listbox"] [role="option"]');
                    await expect(results.first().locator('span')).toHaveText('Neo.grid.Container');
                    await search.press('Enter');

                    await expect(article.locator('h1')).toHaveText('Neo.grid.Container');
                    await expect(article.locator('h1')).toBeFocused();

                    const configNames = await article.locator('.section-heading:has-text("Configs") + ul .member-card-head a').allTextContents(),
                          vdomIndex   = configNames.indexOf('_vdom');

                    expect(vdomIndex).toBeGreaterThan(0);
                    for (const ownConfig of ['body', 'columns', 'headerToolbar', 'store']) {
                        expect(configNames.indexOf(ownConfig)).toBeGreaterThanOrEqual(0);
                        expect(configNames.indexOf(ownConfig)).toBeLessThan(vdomIndex)
                    }

                    const firstMethod = article.locator('.section-heading:has-text("Methods") + ul .member-card-head a').first(),
                          methodName  = (await firstMethod.innerText()).trim();

                    await firstMethod.click();
                    await expect(article.locator('h1')).toHaveText(methodName);
                    await page.goBack();
                    await expect(article.locator('h1')).toHaveText('Neo.grid.Container');

                    // 3. Scroll to bottom → fixed-header nav/search stays one tap away → Neo.grid.Body.
                    await article.evaluate(node => node.scrollTop = node.scrollHeight);
                    await expect(search).toBeInViewport();
                    if (viewport.mobile) {
                        await expect(shell.getByRole('button', {name: 'Browse classes'})).toBeInViewport()
                    }

                    await search.fill('Neo.grid.Body');
                    await expect(results.first().locator('span')).toHaveText('Neo.grid.Body');
                    await search.press('Enter');
                    await expect(article.locator('h1')).toHaveText('Neo.grid.Body');
                    await expect(article.locator('h1')).toBeFocused();

                    // Network, layout, and error invariants across the full journey.
                    expect(searchFetches.length).toBeLessThanOrEqual(1);
                    expect(monacoLoads).toEqual([]);
                    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
                    expect(errors).toEqual([])
                })
            }
        }
    }

    test('standalone cold-reload preserves saved light theme while ?theme= remains a temporary override', async ({page}) => {
        await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
        await page.addInitScript(() => {
            const observer = new MutationObserver(() => {
                const active = Array.from(document.body?.classList || []).find(name => name.startsWith('neo-theme-'));

                if (active) {
                    window.__firstPaintedTheme = active;
                    observer.disconnect()
                }
            });

            observer.observe(document, {attributes: true, attributeFilter: ['class'], childList: true, subtree: true})
        });

        await page.goto(DOCS_URL);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');
        expect(await page.evaluate(() => window.__firstPaintedTheme)).toBe(DARK);

        await page.locator('.docs-scheme').click();
        await page.getByText('Neo Light', {exact: true}).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('docsTheme'))).toBe(LIGHT);

        await page.reload();
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');
        expect(await page.evaluate(() => window.__firstPaintedTheme)).toBe(LIGHT);
        await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));

        await page.goto(`${DOCS_URL}?theme=${DARK}`);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');
        expect(await page.evaluate(() => window.__firstPaintedTheme)).toBe(DARK);
        expect(await page.evaluate(() => localStorage.getItem('docsTheme'))).toBe(LIGHT);

        await page.goto(DOCS_URL);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');
        expect(await page.evaluate(() => window.__firstPaintedTheme)).toBe(LIGHT)
    });

    test('Portal Light theme edits Button LivePreview inline and pops out the edited preview', async ({page}) => {
        test.setTimeout(60000);
        expect(PORTAL_CFG).toBe('apps/portal/neo-config.json');

        const article = page.locator('.reference-content'),
              toggle  = article.locator('.try-example'),
              preview = article.locator('.neo-code-live-preview'),
              errors  = [],
              button  = (root, name) => root.getByRole('button', {name, exact: true});

        page.context().on('weberror', event => errors.push(event.error().message));
        await page.goto(`/docs-preview/Neo.button.Base?theme=${LIGHT}`);
        await expect(page.locator('body')).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));

        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await button(preview, 'Add item (0)').click();
        await expect(button(preview, 'Add item (1)')).toBeVisible();

        await preview.getByRole('tab', {name: 'Source'}).click();
        await expect(preview.locator('.view-lines')).toContainText('Add item');
        const source = await page.evaluate(() => window.monaco.editor.getModels()
            .map(model => model.getValue()).find(value => value.includes('Add item')));

        await preview.locator('.monaco-editor').first().click();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.insertText(source.replace('Add item', 'Publish'));
        await expect.poll(() => page.evaluate(() => window.monaco.editor.getModels()
            .some(model => model.getValue().includes("const label = 'Publish'")))).toBe(true);
        await preview.getByRole('tab', {name: 'Preview'}).click();
        await expect(button(preview, 'Publish (0)')).toBeVisible();

        const [child] = await Promise.all([
            page.waitForEvent('popup'),
            button(preview, 'Open preview in a separate window').click()
        ]);

        await expect(child).toHaveURL(/\/apps\/portal\/childapps\/preview\/index\.html\?id=/);
        await button(child, 'Publish (0)').click();
        await expect(button(child, 'Publish (1)')).toBeVisible();
        await child.close();
        await expect(button(preview, 'Publish (1)')).toBeVisible();
        expect(errors).toEqual([])
    })
});
