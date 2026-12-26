import {expect, test} from '@playwright/test';

const EMPTY_URL = '/test/playwright/component/apps/empty-viewport/index.html';

async function mountMarkdown(page, config) {
    const result = await page.evaluate(cfg => Neo.worker.App.createNeoInstance({
        importPath: '../component/Markdown.mjs',
        ntype     : 'markdown',
        parentId  : 'component-test-viewport',
        ...cfg
    }), config);

    expect(result.success, JSON.stringify(result)).toBe(true);
    return result.id
}

const sampleJs = [
    "import Button from '../button/Base.mjs';",
    '',
    'class MainView extends Button {',
    '    static config = {',
    "        className: 'Test.LivePreviewFallback.MainView',",
    '        text     : `Live ${1 + 1} <ok>`',
    '    }',
    '}',
    'export default Neo.setupClass(MainView);'
].join('\n');

const sampleArticle = [
    '# Live Preview Hydration',
    '',
    '```javascript live-preview',
    sampleJs,
    '```',
    '',
    '```mermaid live-preview',
    'graph LR',
    '    A[Source] --> B[Preview]',
    '```'
].join('\n');

test.describe('Neo.component.Markdown live-preview fallback & hydration (#23956)', () => {
    test('hydrates live-preview blocks into one interactive LivePreview each and removes all static fallbacks', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') errors.push(msg.text())
        });
        page.on('pageerror', err => errors.push(String(err)));

        await page.goto('/apps/portal/index.html#/learn/guides/datahandling/StateProviders');

        const article = page.locator('article.neo-app-content-component');

        await expect(article.locator('.neo-code-live-preview').first()).toBeVisible({timeout: 15000});

        const articleId = await article.getAttribute('id');

        await page.evaluate(({id, value}) => Neo.worker.App.setConfigs({id, value}), {
            id   : articleId,
            value: sampleArticle
        });

        await expect(article.locator('h1')).toHaveText('Live Preview Hydration');
        await expect(article.locator('.neo-code-live-preview')).toHaveCount(2, {timeout: 15000});
        await expect(article.locator('.neo-code-live-preview').first()).toBeVisible();
        await expect(article.locator('.neo-live-preview-fallback')).toHaveCount(0);
        expect(errors).toEqual([])
    });

    test('keeps readable static source fallback visible when LivePreview cannot load', async ({page}) => {
        await page.route('**/src/code/LivePreview.mjs', route => route.abort());

        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        await mountMarkdown(page, {id: 'article', value: sampleArticle});

        const article   = page.locator('#article'),
              fallbacks = article.locator('.neo-live-preview-fallback');

        await expect(fallbacks).toHaveCount(2);
        await expect(fallbacks.first()).toBeVisible();
        await expect(article.locator('.neo-code-live-preview')).toHaveCount(0);

        const jsCode      = await fallbacks.nth(0).locator('code.language-javascript').textContent(),
              mermaidCode = await fallbacks.nth(1).locator('code.language-mermaid').textContent();

        expect(jsCode).toContain('Test.LivePreviewFallback.MainView');
        expect(jsCode).toContain('Live ${1 + 1} <ok>');
        expect(mermaidCode).toContain('A[Source] --> B[Preview]')
    });

    test('renders Portal StateProviders guide with single interactive previews, zero leftover fallbacks, and clean content replacement', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') errors.push(msg.text())
        });
        page.on('pageerror', err => errors.push(String(err)));

        await page.goto('/apps/portal/index.html#/learn/guides/datahandling/StateProviders');

        const article = page.locator('article.neo-app-content-component');

        await expect(article.locator('.neo-code-live-preview').first()).toBeVisible({timeout: 15000});
        await expect(article.locator('.neo-live-preview-fallback')).toHaveCount(0);

        const hostCount    = await article.locator('.neo-markdown-live-preview').count(),
              previewCount = await article.locator('.neo-code-live-preview').count();

        expect(hostCount).toBeGreaterThan(0);
        expect(previewCount).toBe(hostCount);

        // Replacing the live Portal article with a single live-preview yields exactly one preview and zero fallbacks
        const articleId = await article.getAttribute('id');

        await page.evaluate(({id, value}) => Neo.worker.App.setConfigs({id, value}), {
            id   : articleId,
            value: [
                '# Replacement',
                '',
                '```javascript live-preview',
                "import Button from '../button/Base.mjs';",
                'class SecondView extends Button { static config = {className: "Test.LivePreviewFallback.SecondView", text: "Second"} }',
                'export default Neo.setupClass(SecondView);',
                '```'
            ].join('\n')
        });

        await expect(article.locator('h1')).toHaveText('Replacement');
        await expect(article.locator('.neo-code-live-preview')).toHaveCount(1, {timeout: 15000});
        await expect(article.locator('.neo-live-preview-fallback')).toHaveCount(0);
        expect(errors).toEqual([])
    })
});
