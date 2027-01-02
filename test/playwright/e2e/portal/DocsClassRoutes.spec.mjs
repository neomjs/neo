import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const DOCS = '/docs/index.html';

/**
 * Verifies the canonical API Reference reader across standalone `/docs` and Portal `/docs`:
 * compact `docs/output/{index.json,search.json,classes/*.json}` loading, legacy `#/viewClass/` and
 * `#/viewSource/` route aliases, search, inherited/mixin toggles, and Portal route preservation.
 */
test.describe('Docs app canonical routes and Portal integration', () => {
    test.beforeAll(ensureDocsOutput);

    test('standalone landing loads canonical index.json without legacy all.json or structure.json', async ({page}) => {
        const requests = [];
        page.on('request', req => requests.push(req.url()));

        await page.goto(DOCS);

        const heading = page.locator('.reference-content h1');
        await expect(heading).toHaveText('Neo.mjs API Reference');
        await expect(page.locator('.landing-stats .stat-card')).toHaveCount(4);
        await expect(page.locator('.landing-stats')).toContainText('Engine classes');
        await expect(page.locator('.landing-card a', {hasText: 'Neo.button.Base'})).toBeVisible();
        await expect(page.locator('.top-bar .brand')).toHaveText('Neo API Reference');
        await expect(page.getByText('Current API Docs')).toHaveCount(0);
        await expect(page.locator('button.inherited-toggle')).toHaveCount(0);
        await expect(page.locator('button.protected-toggle')).toHaveCount(0);
        await expect(page.locator('.member-filter-input')).toHaveCount(0);

        expect(requests.some(url => url.endsWith('/docs/output/index.json'))).toBe(true);
        expect(requests.some(url => url.endsWith('/docs/output/search.json'))).toBe(false);
        expect(requests.some(url => /\/docs\/output\/(?:all|structure)\.json/.test(url))).toBe(false)
    });

    test('legacy #/viewClass and #/viewSource aliases and canonical #/reference member links resolve cleanly', async ({page}) => {
        await page.goto(`${DOCS}#/viewClass/Neo.button.Base`);

        const heading = page.locator('.reference-content h1');
        await expect(heading).toHaveText('Neo.button.Base');
        await expect(page.locator('.reference-content .summary')).toContainText('A button with text, an icon and a badge');
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Configs \(\d+\)$/})).toBeVisible();
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Methods \(\d+\)$/})).toBeVisible();
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Theme Hooks \(\d+\)$/})).toBeVisible();

        // Legacy #/viewSource alias opens the same class documentation cleanly
        await page.goto(`${DOCS}#/viewSource/Neo.component.Base/line/42`);
        await expect(heading).toHaveText('Neo.component.Base');

        // Direct member route renders member metadata, declaring class, and toggles
        await page.goto(`${DOCS}#/reference/Neo.button.Base/config/text`);
        await expect(heading).toHaveText('text');
        await expect(page).toHaveTitle('text - Neo.button.Base - Neo Docs');
        await expect(page.locator('.member-kind')).toHaveText('Reactive config');
        await expect(page.locator('.class-path a')).toHaveText('Neo.button.Base')
    });

    test('jumps to direct subclasses and follows a child link back up to a grandparent', async ({page}) => {
        await page.goto(`${DOCS}#/reference/Neo.layout.Flexbox`);

        const content = page.locator('.reference-content'),
              jump    = content.getByRole('button', {name: /^Jump to Subclasses /});

        await jump.click();
        await expect(content.getByRole('heading', {name: /^Direct Subclasses /})).toBeInViewport();
        await content.locator('.subclass-list').getByRole('link', {name: 'Neo.layout.HBox', exact: true}).click();
        await expect(content.locator('h1')).toHaveText('Neo.layout.HBox');
        await expect(jump).toHaveCount(0);

        await content.locator('.extends-line').getByRole('link', {name: 'Neo.layout.Base'}).click();
        await expect(content.locator('h1')).toHaveText('Neo.layout.Base')
    });

    test('search loads search.json lazily and Enter navigates to the matched class or member', async ({page}) => {
        const requests = [];
        page.on('request', req => requests.push(req.url()));

        await page.goto(DOCS);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');

        const searchInput = page.getByRole('combobox', {name: 'Search API'});
        await searchInput.fill('Neo.form.field.TextArea');
        await expect(page.locator('.reference-nav .result-link', {hasText: 'Neo.form.field.TextArea'}).first()).toBeVisible();
        expect(requests.some(url => url.endsWith('/docs/output/search.json'))).toBe(true);

        await searchInput.press('Enter');
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.form.field.TextArea');
        await expect(page).toHaveURL(/#\/reference\/Neo\.form\.field\.TextArea$/);

        await page.reload();
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.form.field.TextArea')
    });

    test('search keeps every letter of fast typing, and empties at a click', async ({page}) => {
        await page.goto(DOCS);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');

        const band   = page.locator('.search-band'),
              nav    = page.locator('.reference-nav'),
              search = page.getByRole('combobox', {name: 'Search API'});

        // On the magnifying glass
        await band.click({position: {x: 17, y: 20}});
        await expect(search).toBeFocused();

        // Faster than a render returns: a box that writes its text back loses letters here
        await page.keyboard.type('neo.grid.container', {delay: 10});
        await expect(nav.locator('[role="option"]').first().locator('span')).toHaveText('Neo.grid.Container');
        await expect(search).toHaveValue('neo.grid.container');

        await band.locator('.neo-trigger-clear').click();
        await expect(search).toHaveValue('');
        await expect(nav).toHaveAttribute('aria-label', 'API classes')
    });

    // Nothing has the focus on a page that has just loaded, so the browser sends the key to the body
    test('a slash reaches the search box before the first click, and only while the reference is open', async ({page}) => {
        let heading = page.locator('.docs-shell .reference-content h1'),
            search  = page.getByRole('combobox', {name: 'Search API'}),
            // Tells whether the browser's own action for the key was cancelled: Firefox opens its find bar
            slash   = async () => {
                await page.evaluate(() => addEventListener('keydown', event => {globalThis.isCancelled = event.defaultPrevented}, {once: true}));
                await page.keyboard.press('/');
                return page.evaluate(() => globalThis.isCancelled)
            },
            open    = name => page.locator('.portal-header-toolbar').getByText(name, {exact: true}).click();

        for (const [address, title] of [[DOCS, 'Neo.mjs API Reference'], ['/docs/Neo.button.Base', 'Neo.button.Base'], ['/docs', 'Neo.mjs API Reference']]) {
            await page.goto(address);
            await expect(heading).toHaveText(title);
            expect(await slash(), `${address} cancels the browser's own action`).toBe(true);
            await expect(search, address).toBeFocused();
            await page.keyboard.type('and/or');
            await expect(search, 'inside the field it stays a letter').toHaveValue('and/or')
        }

        // The Portal keeps the reference in memory, and the focus is on its header now. Examples takes the same key
        await open('Examples');
        await expect(heading).toHaveCount(0);
        expect(await slash()).toBe(true);
        await expect(page.locator('.portal-examples-find-field input:focus')).toHaveCount(1);

        await open('API');
        await expect(heading).toBeVisible();
        expect(await slash(), 'back on the reference').toBe(true);
        await expect(search).toBeFocused();

        await open('News');
        await expect(heading).toHaveCount(0);
        expect(await slash(), 'the reference gives the key back').toBe(false);
        await expect(page.locator('input:focus')).toHaveCount(0)
    });

    test('filters the open class in place without starting a global search', async ({page}) => {
        let route   = `${DOCS}#/reference/Neo.button.Base`,
            input   = page.getByRole('searchbox', {name: 'Filter members in Neo.button.Base'}),
            configs = page.locator('.member-kind-chip', {hasText: 'Configs'}),
            jumps   = page.locator('.section-jump'),
            queries = [];

        page.on('request', request => {
            if (request.url().endsWith('/docs/output/search.json')) queries.push(request.url())
        });
        await page.goto(route);
        await expect(jumps.filter({hasText: 'Theme Hooks'})).toBeVisible();
        await input.pressSequentially('iConPosition');
        await expect(page.locator('.member-card-name', {hasText: 'iconPosition'})).toBeVisible();
        await expect(input).toBeFocused();
        await expect(configs).toHaveAttribute('aria-pressed', 'false');
        await configs.press('Space');
        await expect(configs).toHaveAttribute('aria-pressed', 'true');
        await expect(configs).toBeFocused();
        await expect(jumps).toHaveText([/^Configs /, /^Subclasses /]);
        await expect(input).toHaveValue('iConPosition');
        await expect(configs).toHaveText(`Configs (${await page.locator('.member-card').count()})`);

        await input.fill('no-such-member');
        await expect(page.getByText('No members match "no-such-member"')).toBeVisible();
        await expect(jumps).toHaveText([/^Subclasses /]);
        await expect(page.locator('.member-card')).toHaveCount(0);
        await expect(configs).toHaveText('Configs (0)');
        await page.getByRole('button', {name: 'Clear filters'}).click();
        await expect(input).toHaveValue('');
        await expect(input).toBeFocused();
        await expect(configs).toHaveAttribute('aria-pressed', 'false');
        await expect(jumps.filter({hasText: 'Theme Hooks'})).toBeVisible();
        await expect(page).toHaveURL(route);
        await expect(page.locator('.reference-nav')).toHaveAttribute('aria-label', 'API classes');
        expect(queries).toEqual([])
    });

    for (const viewport of [{height: 900, width: 1440}, {height: 844, width: 390}]) {
        test(`a row states the default of a config at ${viewport.width}px, on the first screen`, async ({page}) => {
            const article = page.locator('.reference-content'),
                  row     = page.locator('[id="Neo.grid.Container/config/rowHeight"]');

            await page.setViewportSize(viewport);
            await page.goto(`${DOCS}#/reference/Neo.grid.Container`);
            await expect(row).toContainText('Default 32');
            expect(await article.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);

            await page.getByRole('searchbox', {name: 'Filter members in Neo.grid.Container'}).pressSequentially('rowHeight');
            await expect(page.locator('.member-card-name').first()).toHaveText('rowHeight');
            await expect(row.getByText('Default 32')).toBeInViewport({ratio: 1})
        })
    }

    test('inherited and mixin members fold on demand and respond to the Show inherited toggle', async ({page}) => {
        await page.goto(`${DOCS}#/reference/Neo.data.Store`);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.data.Store');

        const origins = page.locator('.member-card-origin');
        await expect(origins.first()).toBeVisible();

        const toggle = page.locator('button.inherited-toggle');
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await expect(origins).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(origins.first()).toBeVisible()
    });

    test('standalone paints the saved theme and treats a URL override as temporary', async ({page}) => {
        await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
        await page.addInitScript(() => {
            const observer = new MutationObserver(() => {
                const theme = Array.from(document.body?.classList || []).find(name => name.startsWith('neo-theme-'));

                if (theme) {
                    window.firstBodyTheme = theme;
                    observer.disconnect()
                }
            });

            observer.observe(document, {attributes: true, attributeFilter: ['class'], childList: true, subtree: true})
        });

        const light = 'neo-theme-neo-light',
              dark  = 'neo-theme-neo-dark',
              saved = () => page.evaluate(() => localStorage.getItem('docsTheme')),
              check = async theme => {
                  await expect(page.locator('.reference-content h1')).toBeVisible();
                  expect(await page.evaluate(() => window.firstBodyTheme)).toBe(theme);
                  await expect(page.locator('body')).toHaveClass(new RegExp('\\b' + theme + '\\b'))
              };

        await page.goto(DOCS);
        await check(dark);
        expect(await saved()).toBeNull();
        await page.locator('.docs-scheme').click();
        await page.getByText('Neo Light', {exact: true}).click();
        await expect.poll(saved).toBe(light);

        await page.reload();
        await check(light);
        await page.goto(DOCS + '?theme=' + dark);
        await check(dark);
        expect(await saved()).toBe(light);
        await page.goto(DOCS);
        await check(light)
    });

    test('the tree and article scroll independently and the divider resizes both', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(DOCS + '#/reference/Neo.button.Base');

        const shell   = page.locator('.docs-shell'),
              article = shell.locator('.reference-content'),
              tree    = shell.locator('.docs-tree .neo-list-container'),
              side    = shell.locator('.reference-nav');

        await expect(article.locator('h1')).toHaveText('Neo.button.Base');
        await expect(tree.locator('[aria-selected="true"]')).toHaveText('Base');
        await expect(shell).toHaveJSProperty('scrollHeight', 900);
        const width  = (await side.boundingBox()).width,
              before = (await article.boundingBox()).width,
              handle = await shell.locator('.neo-splitter').boundingBox(),
              x      = handle.x + handle.width / 2,
              y      = handle.y + 100;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 70, y, {steps: 10});
        await page.mouse.up();
        await expect.poll(async () => (await side.boundingBox()).width).toBeGreaterThan(width + 40);
        expect((await article.boundingBox()).width).toBeLessThan(before - 40);

        await tree.evaluate(node => node.scrollTop = 500);
        await expect(tree).toHaveJSProperty('scrollTop', 500);
        await expect(article).toHaveJSProperty('scrollTop', 0);
        await article.evaluate(node => node.scrollTop = 1200);
        await expect(article).toHaveJSProperty('scrollTop', 1200);
        await expect(tree).toHaveJSProperty('scrollTop', 500);
        await expect(shell.getByRole('combobox', {name: 'Search API'})).toBeInViewport()
    });

    for (const [host, path] of [['standalone', DOCS + '#/reference/'], ['Portal', '/docs/']]) {
        test(host + ' keeps the class drawer one tap away at the end of a long article', async ({page}) => {
            await page.setViewportSize({width: 390, height: 844});
            await page.goto(path + 'Neo.button.Base');

            const shell   = page.locator('.docs-shell'),
                  article = shell.locator('.reference-content'),
                  browse  = shell.getByRole('button', {name: 'Browse classes'}),
                  tree    = shell.locator('.docs-tree'),
                  split   = tree.getByRole('treeitem', {name: 'Split', exact: true});

            await expect(article.locator('h1')).toHaveText('Neo.button.Base');
            await expect(shell.locator('.top-bar')).toHaveCount(host === 'Portal' ? 0 : 1);
            await article.evaluate(node => node.scrollTop = node.scrollHeight);
            await expect(article.locator('.subclass-list')).toBeInViewport();
            await expect(browse).toBeInViewport();
            await expect(shell.getByRole('combobox', {name: 'Search API'})).toBeInViewport();

            await browse.click();
            await expect(browse).toHaveAttribute('aria-expanded', 'true');
            await expect(split).toBeInViewport();
            await split.click();
            await expect(browse).toHaveAttribute('aria-expanded', 'false');
            await expect(tree).toBeHidden();
            await expect(article.locator('h1')).toHaveText('Neo.button.Split');
            await expect(article.locator('h1')).toBeInViewport();
            await expect(page).toHaveURL(path + 'Neo.button.Split');

            // A second tap on the active class emits no new route.
            await browse.click();
            await split.click();
            await expect(tree).toBeHidden();
            await expect(article.locator('h1')).toBeInViewport();

            const search = shell.getByRole('combobox', {name: 'Search API'});
            await search.fill('Neo.form.field.TextArea');
            await expect(shell.locator('.result-link').first()).toBeInViewport();
            await search.press('Enter');
            await expect(article.locator('h1')).toHaveText('Neo.form.field.TextArea');
            await expect(article.locator('h1')).toBeFocused();
            await expect(browse).toHaveAttribute('aria-expanded', 'false')
        })
    }

    test('Portal /docs hosts the promoted reader and keeps class navigation inside Portal', async ({page}) => {
        await page.goto('/docs');

        const shell = page.locator('.docs-shell');
        await expect(shell).toBeVisible();
        await expect(shell.locator('.top-bar')).toHaveCount(0);
        await expect(shell.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');

        await shell.locator('.landing-card a', {hasText: 'Neo.button.Base'}).click();
        await expect(shell.locator('.reference-content h1')).toHaveText('Neo.button.Base');
        await expect(page).toHaveURL('/docs/Neo.button.Base');
        await expect(page).toHaveTitle('Neo.button.Base - Neo.mjs');

        await page.reload();
        await expect(page.locator('.docs-shell .reference-content h1')).toHaveText('Neo.button.Base')
    });

    for (const [name, size] of [['desktop', {width: 1440, height: 900}], ['phone', {width: 390, height: 844}]]) {
        test(`Portal · ${name} opens a class and a member by address, also by one saved under /docs-preview`, async ({page}) => {
            await page.setViewportSize(size);

            const heading = page.locator('.docs-shell .reference-content h1');

            for (const [route, text, title] of [
                ['Neo.util.Css',                        'Neo.util.Css',  'Neo.util.Css'],
                ['Neo.util.Json',                       'Neo.util.Json', 'Neo.util.Json'],
                ['Neo.grid.Container/config/columns',   'columns',       'columns - Neo.grid.Container'],
                ['Neo.collection.Filter/static/%3C%3D', '<=',            '<= - Neo.collection.Filter']
            ]) {
                for (const root of ['/docs/', '/docs-preview/']) {
                    await page.goto('/docs');
                    await expect(heading).toHaveText('Neo.mjs API Reference');

                    await page.goto(`${root}${route}?inherited=0#own`);
                    await expect(heading).toHaveText(text);
                    await expect(page).toHaveURL(`/docs/${route}?inherited=0#own`);
                    await expect(page).toHaveTitle(`${title} - Neo.mjs`);

                    // An old address leaves no entry of its own which Back would open again
                    await page.goBack();
                    await expect(page).toHaveURL('/docs');
                    await expect(page).toHaveTitle(/^API Documentation/)
                }
            }
        })
    }

    for (const [host, root] of [['standalone', DOCS + '#/reference/'], ['Portal', '/docs/']]) {
        test(`${host} finds a static method beside the instance method of its name, and each result opens its own`, async ({page}) => {
            await page.goto(root + 'Neo.util.Rectangle');

            const shell   = page.locator('.docs-shell'),
                  article = shell.locator('.reference-content'),
                  results = shell.locator('.reference-nav [role="option"]'),
                  search  = shell.getByRole('combobox', {name: 'Search API'});

            await expect(article.locator('h1')).toHaveText('Neo.util.Rectangle');

            for (const [kind, origin, label] of [['method', 'Neo.util.Rectangle', 'Method'], ['static', 'Neo.util.Rectangle · static', 'Static method']]) {
                const address = root + `Neo.util.Rectangle/${kind}/clone`;

                await search.fill('Rectangle clone');
                await expect(results).toHaveCount(2);
                await results.filter({has: page.getByText(origin, {exact: true})}).click();

                await expect(article.locator('h1')).toHaveText('clone');
                await expect(article.locator('.member-kind')).toHaveText(label);
                await expect(page).toHaveURL(address);

                await page.goBack();
                await expect(article.locator('h1')).toHaveText('Neo.util.Rectangle')
            }
        })
    }

    test('ranks Neo.grid.Container #1, renders Markdown prose + fenced code copy, puts own configs first, and supports keyboard nav', async ({page}) => {
        const searchRequests = [];
        page.on('request', req => {
            if (req.url().endsWith('/docs/output/search.json')) searchRequests.push(req.url())
        });

        await page.goto(DOCS);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');

        // Press '/' to jump into search input, search Neo.grid.Container, navigate with ArrowDown/ArrowUp/Enter
        await page.locator('.reference-content h1').click();
        await page.keyboard.press('/');
        const searchInput = page.getByRole('combobox', {name: 'Search API'});
        await expect(searchInput).toBeFocused();

        await searchInput.fill('Neo.grid.Container');
        const resultList = page.locator('.reference-nav [role="listbox"]');
        const results    = resultList.locator('[role="option"]');
        await expect(results.first().locator('span')).toHaveText('Neo.grid.Container');
        await expect(results).toHaveCount(60);
        expect(searchRequests).toHaveLength(1);

        // Wrap ArrowUp from row 0 → row 59: active option scrolls into view inside .result-list while input stays visible & focused
        await searchInput.press('ArrowUp');
        await expect(results.last()).toHaveAttribute('aria-selected', 'true');
        await expect(searchInput).toBeFocused();
        await expect(searchInput).toBeInViewport();
        await expect(results.last()).toBeInViewport();
        await expect.poll(async () => page.evaluate(() => {
            const shell  = document.querySelector('.docs-shell'),
                  list   = document.querySelector('.reference-nav [role="listbox"]'),
                  active = list?.querySelector('[aria-selected="true"]'),
                  lRect  = list?.getBoundingClientRect(),
                  aRect  = active?.getBoundingClientRect();

            return Boolean(
                shell && list && active && lRect && aRect &&
                shell.scrollTop === 0 &&
                list.scrollTop > 0 &&
                aRect.top >= lRect.top - 1 &&
                aRect.bottom <= lRect.bottom + 1
            )
        })).toBe(true);

        // Wrap ArrowDown from row 59 → row 0: first option scrolls back into view inside .result-list while input stays visible & focused
        await searchInput.press('ArrowDown');
        await expect(results.first()).toHaveAttribute('aria-selected', 'true');
        await expect(searchInput).toBeFocused();
        await expect(searchInput).toBeInViewport();
        await expect(results.first()).toBeInViewport();
        await expect.poll(async () => page.evaluate(() => {
            const shell  = document.querySelector('.docs-shell'),
                  list   = document.querySelector('.reference-nav [role="listbox"]'),
                  active = list?.querySelector('[aria-selected="true"]'),
                  lRect  = list?.getBoundingClientRect(),
                  aRect  = active?.getBoundingClientRect();

            return Boolean(
                shell && list && active && lRect && aRect &&
                shell.scrollTop === 0 &&
                aRect.top >= lRect.top - 1 &&
                aRect.bottom <= lRect.bottom + 1
            )
        })).toBe(true);

        await searchInput.press('Enter');
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.grid.Container');
        await expect(page.locator('.reference-content h1')).toBeFocused();

        // Markdown prose renders lists, bold, and {@link}, with zero raw '**'. Below a running example it starts folded
        const summary = page.locator('.reference-content .class-more');
        await summary.getByText('More about this class').click();
        await expect(summary.locator('ol li')).toHaveCount(2);
        await expect(summary.locator('ul.md-list li')).toHaveCount(4);
        await expect(summary.locator('.see-also-list li')).toHaveCount(3);
        await expect(summary.locator('strong', {hasText: 'Virtual Scrolling:'})).toBeVisible();
        await expect(summary.locator('ul.md-list a', {hasText: 'Neo.data.Store'})).toBeVisible();
        expect(await summary.textContent()).not.toContain('**');

        // Own configs (columns, store, body, headerToolbar) render ahead of inherited cls
        const configNames = await page.locator('.member-card[id*="/config/"] .member-card-name').allTextContents();
        const clsIdx      = configNames.indexOf('cls');
        expect(clsIdx).toBeGreaterThan(0);
        expect(configNames, 'internals stay behind the protected filter').not.toContain('_vdom');
        for (const ownName of ['body', 'columns', 'headerToolbar', 'store']) {
            expect(configNames.indexOf(ownName)).toBeGreaterThanOrEqual(0);
            expect(configNames.indexOf(ownName)).toBeLessThan(clsIdx)
        }

        // Escape clears the search query and restores the class tree
        await searchInput.click();
        await searchInput.press('Escape');
        await expect(searchInput).toHaveValue('');
        await expect(page.locator('.reference-nav')).toHaveAttribute('aria-label', 'API classes');

        // Navigate to Neo.data.Store and verify subheadings + fenced code block with Copy button
        await summary.locator('ul.md-list a', {hasText: 'Neo.data.Store'}).click();
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.data.Store');
        await summary.getByText('More about this class').click();
        await expect(summary.locator('h3').first()).toBeVisible();
        await expect(summary.locator('.md-code-block pre code')).toContainText('autoInitRecords: false');
        await expect(summary.locator('.md-code-copy')).toHaveText('Copy');
        expect(searchRequests).toHaveLength(1)
    });

    test('keeps wrapped keyboard search options visible across both hosts and viewport sizes', async ({page}) => {
        for (const scenario of [
            {url: '/docs', viewport: {height: 900, width: 1440}},
            {url: DOCS,    viewport: {height: 900, width: 1440}},
            {url: '/docs', viewport: {height: 844, width: 390}},
            {url: DOCS,    viewport: {height: 844, width: 390}}
        ]) {
            await page.setViewportSize(scenario.viewport);
            await page.goto(scenario.url);

            const shell       = page.locator('.docs-shell'),
                  searchInput = shell.getByRole('combobox', {name: 'Search API'}),
                  results     = shell.locator('.reference-nav [role="listbox"] [role="option"]');

            await expect(shell.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');
            await searchInput.fill('Neo.grid.Container');
            await expect(results).toHaveCount(60);

            // The second trip to the bottom also exercises restoration of the previous scroll offset.
            for (const [key, option] of [
                ['ArrowUp',   results.last()],
                ['ArrowDown', results.first()],
                ['ArrowUp',   results.last()]
            ]) {
                await searchInput.press(key);
                await expect(option).toHaveAttribute('aria-selected', 'true');
                await expect(searchInput).toHaveAttribute('aria-activedescendant', await option.getAttribute('id'));
                await expect(searchInput).toBeFocused();
                await expect(searchInput).toBeInViewport();
                await expect(option).toBeInViewport();
                await expect.poll(() => option.evaluate((row, up) => {
                    const list = row.closest('[role="listbox"]'),
                          box  = list.getBoundingClientRect(),
                          rect = row.getBoundingClientRect();

                    return row.closest('.docs-shell').scrollTop === 0 &&
                        (up ? list.scrollTop > 0 : list.scrollTop === 0) &&
                        rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1
                }, key === 'ArrowUp')).toBe(true)
            }

            const name = await results.last().locator('span').innerText();
            await searchInput.press('Enter');
            await expect(shell.locator('.reference-content h1')).toHaveText(name);
            await expect(shell.locator('.reference-content h1')).toBeFocused()
        }
    });

    test('scopes code-block Copy confirmation to originating route across deferred clipboard completion', async ({page}) => {
        await page.goto(`${DOCS}#/reference/Neo.data.Store`);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.data.Store');

        await page.getByText('More about this class').click();
        const copyButton = page.locator('.class-more .md-code-copy').first();
        await expect(copyButton).toHaveText('Copy');

        // Intercept navigator.clipboard.writeText so the first Store copy stays pending across route navigation
        await page.evaluate(() => {
            window.__copiedPayloads = [];
            window.__pendingResolvers = [];
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : {
                    writeText: text => new Promise(resolve => {
                        window.__copiedPayloads.push(text);
                        window.__pendingResolvers.push(resolve)
                    })
                }
            })
        });

        // Start deferred copy on Neo.data.Store, then navigate to Neo.form.field.FileUpload before it resolves
        await copyButton.click();
        await expect.poll(() => page.evaluate(() => window.__copiedPayloads.length)).toBe(1);
        expect(await page.evaluate(() => window.__copiedPayloads[0])).toContain('autoInitRecords: false');

        await page.goto(`${DOCS}#/reference/Neo.form.field.FileUpload`);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.form.field.FileUpload');
        await page.getByText('More about this class').click();
        await expect(copyButton).toHaveText('Copy');

        // Resolve the stale Store clipboard promise after navigation: FileUpload must stay 'Copy'
        await page.evaluate(() => window.__pendingResolvers.shift()());
        await page.waitForTimeout(150);
        await expect(copyButton).toHaveText('Copy');
        await expect(copyButton).not.toHaveClass(/is-copied/);

        // Same-route control on FileUpload transitions Copy → Copied cleanly
        await copyButton.click();
        await expect.poll(() => page.evaluate(() => window.__copiedPayloads.length)).toBe(2);
        await page.evaluate(() => window.__pendingResolvers.shift()());
        await expect(copyButton).toHaveText('Copied');
        await expect(copyButton).toHaveAttribute('aria-label', 'Copied code block')
    })
});
