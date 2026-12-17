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
        await expect(page.locator('.landing-card a', {hasText: 'Neo.button.Base'})).toBeVisible();
        await expect(page.locator('.top-bar .brand')).toHaveText('Neo API Reference');
        await expect(page.getByText('Current API Docs')).toHaveCount(0);

        expect(requests.some(url => url.endsWith('/docs/output/index.json'))).toBe(true);
        expect(requests.some(url => /\/docs\/output\/(?:all|structure)\.json/.test(url))).toBe(false)
    });

    test('legacy #/viewClass and #/viewSource aliases and canonical #/reference member links resolve cleanly', async ({page}) => {
        await page.goto(`${DOCS}#/viewClass/Neo.button.Base`);

        const heading = page.locator('.reference-content h1');
        await expect(heading).toHaveText('Neo.button.Base');
        await expect(page.locator('.reference-content .summary')).toContainText('The default button component for the Neo.mjs framework.');
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Configs \(\d+\)$/})).toBeVisible();
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Methods \(\d+\)$/})).toBeVisible();
        await expect(page.locator('.section-toc .section-jump', {hasText: /^Theme Hooks \(\d+\)$/})).toBeVisible();

        // Legacy #/viewSource alias opens the same class documentation cleanly
        await page.goto(`${DOCS}#/viewSource/Neo.component.Base/line/42`);
        await expect(heading).toHaveText('Neo.component.Base');

        // Direct member route renders member metadata, declaring class, and toggles
        await page.goto(`${DOCS}#/reference/Neo.button.Base/config/text`);
        await expect(heading).toHaveText('text');
        await expect(page.locator('.member-kind')).toHaveText('Reactive config');
        await expect(page.locator('.class-path a')).toHaveText('Neo.button.Base')
    });

    test('jumps to direct subclasses and follows a child link back up to a grandparent', async ({page}) => {
        await page.goto(`${DOCS}#/reference/Neo.layout.Flexbox`);

        const content = page.locator('.reference-content'),
              jump    = content.getByRole('button', {name: /^Jump to Subclasses /});

        await jump.click();
        await expect(content.getByRole('heading', {name: /^Direct Subclasses /})).toBeInViewport();
        await content.getByRole('link', {name: 'Neo.layout.HBox', exact: true}).click();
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

        const searchInput = page.locator('input.reference-search');
        await searchInput.fill('Neo.form.field.TextArea');
        await expect(page.locator('.reference-nav .result-link', {hasText: 'Neo.form.field.TextArea'}).first()).toBeVisible();
        expect(requests.some(url => url.endsWith('/docs/output/search.json'))).toBe(true);

        await searchInput.press('Enter');
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.form.field.TextArea');
        await expect(page).toHaveURL(/#\/reference\/Neo\.form\.field\.TextArea$/);

        await page.reload();
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.form.field.TextArea')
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
        await expect(page.locator('.member-card-head a', {hasText: 'iconPosition'})).toBeVisible();
        await expect(input).toBeFocused();
        await expect(configs).toHaveAttribute('aria-pressed', 'false');
        await configs.press('Space');
        await expect(configs).toHaveAttribute('aria-pressed', 'true');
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

    test('inherited and mixin members fold on demand and respond to the Show inherited toggle', async ({page}) => {
        await page.goto(`${DOCS}#/reference/Neo.data.Store`);
        await expect(page.locator('.reference-content h1')).toHaveText('Neo.data.Store');

        const inheritedBadges = page.locator('.member-card .badge-muted');
        await expect(inheritedBadges.first()).toBeVisible();

        const toggle = page.locator('button.inherited-toggle');
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        await expect(inheritedBadges).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(inheritedBadges.first()).toBeVisible()
    });

    test('Portal /docs hosts the promoted reader and keeps class navigation inside Portal', async ({page}) => {
        await page.goto('/docs');

        const shell = page.locator('.docs-shell');
        await expect(shell).toBeVisible();
        await expect(shell.locator('.reference-content h1')).toHaveText('Neo.mjs API Reference');

        await shell.locator('.landing-card a', {hasText: 'Neo.button.Base'}).click();
        await expect(shell.locator('.reference-content h1')).toHaveText('Neo.button.Base');
        await expect(page).toHaveURL(/\/docs-preview\/Neo\.button\.Base$/);

        await page.reload();
        await expect(page.locator('.docs-shell .reference-content h1')).toHaveText('Neo.button.Base')
    })
});
