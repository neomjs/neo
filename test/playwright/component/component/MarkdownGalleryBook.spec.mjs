import {expect, test} from '@playwright/test';

const
    EMPTY_URL      = '/test/playwright/component/apps/empty-viewport/index.html',
    COVER_SRC      = '/resources/gallery-books/preview-01/images/cover.jpg',
    STANDALONE_URL = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark#spread';

const articleFragment = (slug = 'preview-01', href = STANDALONE_URL) => [
    `<!-- neo-gallery-book: ${slug} -->`,
    '',
    `[![Theme studies](${COVER_SRC})](${href})`,
    '',
    `[Open the illustrated release](${href})`
].join('\n');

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

async function assertNoEmptyAnchors(locator) {
    const empty = await locator.evaluate(root => [...root.querySelectorAll('a')]
        .filter(a => !a.textContent.trim() && !a.querySelector('img'))
        .map(a => a.outerHTML));

    expect(empty, 'fallback and rendered Markdown must contain no empty focusable anchors').toEqual([])
}

test.describe('Neo.component.Markdown linked-cover GalleryBook enhancement (#23174)', () => {
    test('upgrades an explicitly marked linked cover into a real GalleryBook, updates its spread link, and launches the first pictured example', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') errors.push(msg.text())
        });
        page.on('pageerror', err => errors.push(String(err)));

        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        await mountMarkdown(page, {
            id              : 'article',
            replaceTicketIds: true,
            value           : [
                '# Illustrated Release Preview',
                '',
                articleFragment('preview-01', STANDALONE_URL),
                '',
                'Tracked in #23174.'
            ].join('\n')
        });

        const article    = page.locator('#article'),
              book       = article.locator('.neo-gallery-book'),
              standalone = book.locator('.neo-book-standalone');

        await expect(book).toHaveCount(1);
        await expect(article.locator('.neo-markdown-gallery-book-fallback')).toHaveCount(0);
        await assertNoEmptyAnchors(article);

        const textLink = article.getByRole('link', {name: 'Open the illustrated release'});

        await expect(textLink).toBeVisible();
        await expect(textLink).toHaveAttribute('href', STANDALONE_URL);
        await expect(standalone).toHaveAttribute('href', STANDALONE_URL);
        await expect(standalone).toHaveText('Open edition');

        await expect.poll(() => book.locator('.neo-book-cover-image').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

        const startHref = page.url();

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(standalone).toHaveText('Open contents');
        await expect(standalone).toHaveAttribute(
            'href',
            'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=contents#spread'
        );
        expect(page.url()).toBe(startHref);

        await book.locator('.neo-book-contents-page a.neo-book-chapter-link').first().click();
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect(standalone).toHaveText('Open spread');
        await expect(standalone).toHaveAttribute(
            'href',
            'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=finance-light#spread'
        );
        expect(page.url()).toBe(startHref);

        const firstLaunch = book.locator('.neo-book-page-footer a').first(),
              launchHref  = await firstLaunch.getAttribute('href');

        expect(launchHref).toContain('/apps/finance/index.html?theme=neo-theme-blue-slate-light');
        await expect.poll(() => book.locator('.neo-book-plate img').first().evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);

        await Promise.all([
            page.waitForURL(/\/apps\/finance\/index\.html\?theme=neo-theme-blue-slate-light/),
            firstLaunch.click()
        ]);
        await expect(page.locator('.neo-viewport.neo-theme-blue-slate-light')).toBeVisible({timeout: 15000});
        expect(errors).toEqual([])
    });

    test('keeps visible clickable fallback covers on unknown/invalid editions, leaves unmarked images and fenced docs untouched, and preserves LivePreview', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const missingHref  = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=missing-edition&page=finance-dark#123',
              invalidHref  = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=bad',
              unmarkedHref = 'https://example.com/unmarked?a=1&b=2#99';

        await mountMarkdown(page, {
            id              : 'article',
            replaceTicketIds: true,
            value           : [
                '# Fallback and Coexistence',
                '',
                articleFragment('missing-edition', missingHref),
                '',
                articleFragment('../evil', invalidHref),
                '',
                `[![Unmarked cover](${COVER_SRC})](${unmarkedHref})`,
                '',
                '```markdown',
                '<!-- neo-gallery-book: preview-01 -->',
                `[![Doc example](${COVER_SRC})](${STANDALONE_URL})`,
                '```',
                '',
                '```javascript live-preview',
                "import Button from '../button/Base.mjs';",
                'class MainView extends Button { static config = {className: "Test.FallbackPreview", text: "Live ok"} }',
                'export default Neo.setupClass(MainView);',
                '```'
            ].join('\n')
        });

        const article = page.locator('#article');

        await expect(article.locator('.neo-code-live-preview')).toBeVisible({timeout: 15000});
        await expect(article.locator('.neo-gallery-book')).toHaveCount(0);
        await assertNoEmptyAnchors(article);

        const linkedImages = await article.evaluate(root => [...root.querySelectorAll('.neo-markdown-image-wrapper img')].map(img => ({
            alt         : img.getAttribute('alt'),
            href        : img.closest('a')?.getAttribute('href') || null,
            naturalWidth: img.naturalWidth
        })));

        expect(linkedImages.map(({alt, href}) => ({alt, href}))).toEqual([
            {alt: 'Theme studies',  href: missingHref},
            {alt: 'Theme studies',  href: invalidHref},
            {alt: 'Unmarked cover', href: unmarkedHref}
        ]);

        await expect.poll(() => article.locator('.neo-markdown-image-wrapper img').evaluateAll(
            imgs => imgs.every(img => img.complete && img.naturalWidth > 0)
        )).toBe(true);

        const separateLink = article.locator(`p > a[href="${missingHref}"]`);

        await expect(separateLink).toHaveText('Open the illustrated release')
    });

    test('preserves the clickable fallback during loading and drops a stale response after rapid article replacement', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});

        let releaseFetch;
        const fetchGate = new Promise(resolve => {releaseFetch = resolve});

        await page.route('**/resources/gallery-books/preview-01/edition.json', async route => {
            await fetchGate;
            await route.continue()
        });

        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        await mountMarkdown(page, {
            id              : 'article',
            replaceTicketIds: true,
            value           : articleFragment('preview-01', STANDALONE_URL)
        });

        const article = page.locator('#article');

        await expect(article.locator('.neo-markdown-gallery-book-fallback img')).toBeVisible();
        await assertNoEmptyAnchors(article);

        const loadingHref = await article.locator('.neo-markdown-gallery-book-fallback img').evaluate(img => img.closest('a')?.getAttribute('href'));

        expect(loadingHref).toBe(STANDALONE_URL);
        await expect(article.locator('.neo-gallery-book')).toHaveCount(0);

        await page.evaluate(() => Neo.worker.App.setConfigs({
            id   : 'article',
            value: '# Newer Article\n\nReplaced before the earlier edition resolved.'
        }));

        await expect(article.locator('h1')).toHaveText('Newer Article');

        releaseFetch();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        await expect(article.locator('.neo-gallery-book')).toHaveCount(0);
        await expect(article).toContainText('Replaced before the earlier edition resolved.')
    });

    test('mounts multiple books independently and preserves the article hash route across page turns', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto(`${EMPTY_URL}#/article/release-preview`);
        await page.locator('#component-test-viewport').waitFor();

        const firstHref  = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark#first',
              secondHref = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-sophie-light#second';

        await mountMarkdown(page, {
            id              : 'article',
            replaceTicketIds: true,
            value           : [
                '## Book One',
                '',
                articleFragment('preview-01', firstHref),
                '',
                '## Book Two',
                '',
                articleFragment('preview-01', secondHref)
            ].join('\n')
        });

        const books = page.locator('#article .neo-gallery-book');

        await expect(books).toHaveCount(2);

        const firstBook  = books.nth(0),
              secondBook = books.nth(1);

        await firstBook.getByRole('button', {name: 'Open book'}).click();
        await expect(firstBook.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await firstBook.locator('.neo-book-contents-page a.neo-book-chapter-link').nth(1).click();
        await expect(firstBook.locator('.neo-book-folio')).toHaveText('3–4 / 6');

        await expect(firstBook.locator('.neo-book-standalone')).toHaveAttribute(
            'href',
            'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=copper-signal-desk-light#first'
        );
        await expect(secondBook.locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect(secondBook.locator('.neo-book-standalone')).toHaveAttribute('href', secondHref);
        expect(await page.evaluate(() => location.hash)).toBe('#/article/release-preview')
    });

    test('mounts an available edition immediately while another edition request in the same article is still held', async ({page, context}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});

        let heldStarted,
            heldFulfilled,
            releaseHeld;

        const heldReady = new Promise(resolve => {heldStarted   = resolve}),
              heldGate  = new Promise(resolve => {releaseHeld   = resolve}),
              heldDone  = new Promise(resolve => {heldFulfilled = resolve});

        await context.route('**/resources/gallery-books/unavailable-review/edition.json', async route => {
            heldStarted();
            await heldGate;
            await route.fulfill({status: 404});
            heldFulfilled()
        });

        await page.goto(EMPTY_URL);
        await page.locator('#component-test-viewport').waitFor();

        const unavailableHref = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=unavailable-review';

        await mountMarkdown(page, {
            id              : 'article',
            replaceTicketIds: true,
            value           : [
                '## Ready Edition',
                '',
                articleFragment('preview-01', STANDALONE_URL),
                '',
                '## Slow Unavailable Edition',
                '',
                articleFragment('unavailable-review', unavailableHref)
            ].join('\n')
        });

        const article   = page.locator('#article'),
              books     = article.locator('.neo-gallery-book'),
              fallbacks = article.locator('.neo-markdown-gallery-book-fallback');

        await heldReady;
        await expect(books).toHaveCount(1);
        await expect(books.first().locator('.neo-book-folio')).toHaveText('Cover / 6');
        await expect(fallbacks).toHaveCount(1);
        await expect(fallbacks.first().locator('a')).toHaveAttribute('href', unavailableHref);
        await assertNoEmptyAnchors(article);

        await books.first().getByRole('button', {name: 'Open book'}).click();
        await expect(books.first().locator('.neo-book-folio')).toHaveText('Contents / 6');

        releaseHeld();
        await heldDone;

        await expect(books).toHaveCount(1);
        await expect(books.first().locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(fallbacks).toHaveCount(1);
        await expect(fallbacks.first().locator('a')).toHaveAttribute('href', unavailableHref);
        await assertNoEmptyAnchors(article)
    });

    test('enhances a real Portal release note view alongside rewriteLinks, replaceTicketIds, and pathname routing', async ({page}) => {
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.goto('/apps/portal/index.html#/news/releases/14.1.0');

        const article = page.locator('article.neo-app-content-component');

        await expect(article.locator('h1')).toBeVisible({timeout: 15000});

        const articleId = await article.getAttribute('id');

        await page.evaluate(({id, value}) => Neo.worker.App.setConfigs({id, value}), {
            id   : articleId,
            value: [
                '# Neo.mjs v14.1.0 Release Notes',
                '',
                'See [Code](../../src/Neo.mjs) and #23174.',
                '',
                articleFragment('preview-01', STANDALONE_URL)
            ].join('\n')
        });

        const book = article.locator('.neo-gallery-book');

        await expect(book).toHaveCount(1, {timeout: 15000});
        await expect(article.locator('.neo-markdown-gallery-book-fallback')).toHaveCount(0);
        await expect(article.getByRole('link', {name: 'Code'})).toHaveAttribute('href', /github\.com\/neomjs\/neo\/blob\/dev\/src\/Neo\.mjs$/);
        await expect(article.getByRole('link', {name: '#23174'})).toHaveAttribute('href', /\/news\/tickets\/23174$/);
        await expect(article.getByRole('link', {name: 'Open the illustrated release'})).toHaveAttribute('href', STANDALONE_URL);
        await assertNoEmptyAnchors(article);

        const urlBeforeTurn = page.url();

        await book.getByRole('button', {name: 'Open book'}).click();
        await expect(book.locator('.neo-book-folio')).toHaveText('Contents / 6');
        await expect(book.locator('.neo-book-standalone')).toHaveAttribute(
            'href',
            'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=contents#spread'
        );
        expect(page.url()).toBe(urlBeforeTurn);

        await book.locator('.neo-book-contents-page a.neo-book-chapter-link').first().click();
        await expect(book.locator('.neo-book-folio')).toHaveText('1–2 / 6');
        await expect(book.locator('.neo-book-standalone')).toHaveAttribute(
            'href',
            'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=finance-light#spread'
        );
        expect(page.url()).toBe(urlBeforeTurn)
    })
});
