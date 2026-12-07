import {setup} from '../../setup.mjs';

const appName = 'MarkdownGalleryBookUnitTest';

setup({
    appConfig: {
        name: appName
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        appPath                : 'apps/portal/app.mjs',
        basePath               : '../../',
        resourcesPath          : '../../resources/',
        url                    : {
            base: 'http://localhost:8080/apps/portal/index.html',
            href: 'http://localhost:8080/apps/portal/index.html'
        },
        useDomApiRenderer: true,
        useVdomWorker    : false
    }
});

import {expect, test}     from '@playwright/test';
import {readFile}         from 'node:fs/promises';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import GalleryBook        from '../../../../src/component/GalleryBook.mjs';
import Markdown           from '../../../../src/component/Markdown.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const
    root          = new URL('../../../../', import.meta.url),
    coverUrl      = 'https://raw.githubusercontent.com/neomjs/neo/dev/resources/gallery-books/preview-01/images/cover.jpg',
    standaloneUrl = 'https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01',
    baseApply     = Neo.applyDeltas;

class FastMarkdown extends Markdown {
    static config = {className: 'Test.Unit.Component.MarkdownGalleryBook.FastMarkdown'}

    processReadonlyCodeBlocks(code) {
        return Promise.resolve(code)
    }

    timeout(time, options) {
        if (time === 10) {
            return Promise.resolve()
        }

        return super.timeout(time, options)
    }
}

Neo.setupClass(FastMarkdown);

const authoringFragment = (slug = 'preview-01', href = standaloneUrl, {blankLine = true} = {}) => [
    `<!-- neo-gallery-book: ${slug} -->`,
    ...(blankLine ? [''] : []),
    `[![Theme studies](${coverUrl})](${href})`,
    '',
    `[Open the illustrated release](${href})`
].join('\n');

test.describe('Neo.component.Markdown gallery-book enhancement (#23174)', () => {
    let editionJson, originalFetch, deltas, markdown;

    test.beforeAll(async () => {
        editionJson = JSON.parse(await readFile(new URL('resources/gallery-books/preview-01/edition.json', root), 'utf8'))
    });

    test.beforeEach(() => {
        originalFetch   = globalThis.fetch;
        deltas          = [];
        Neo.applyDeltas = async (windowId, payload) => {
            deltas.push(...[payload].flat());
            return {}
        }
    });

    test.afterEach(() => {
        markdown?.destroy();
        markdown        = null;
        globalThis.fetch = originalFetch;
        Neo.applyDeltas  = baseApply
    });

    test('protects nested linked images with URL fragments and ticket-like numbers under replaceTicketIds', () => {
        const component = Object.create(Markdown.prototype, {windowId: {value: null}});

        Object.assign(component, {
            issuesUrl        : '/news/tickets/',
            renderFrontmatter: false,
            replaceTicketIds : true
        });

        const fragmentHref = `${standaloneUrl}&page=finance-dark#123`,
              md           = [
                  '<!-- neo-gallery-book: preview-01 -->',
                  '',
                  `[![Theme studies #23173](${coverUrl})](${fragmentHref})`,
                  '',
                  `[![Local anchor](${coverUrl})](#456)`,
                  '',
                  'Tracked in #23174.'
              ].join('\n'),
              result = component.modifyMarkdown(md);

        expect(result).toContain(`[![Theme studies #23173](${coverUrl})](${fragmentHref})`);
        expect(result).toContain(`[![Local anchor](${coverUrl})](#456)`);
        expect(result).not.toContain('tickets/23173');
        expect(result).not.toContain('tickets/123');
        expect(result).not.toContain('tickets/456');
        expect(result).toContain('<a href="#/news/tickets/23174">#23174</a>')
    });

    test('wrapMarkdownImages wraps sole-image anchors outside <a> and unwraps sole-image paragraphs', () => {
        const component = Object.create(Markdown.prototype, {windowId: {value: null}}),
              html      = [
                  '<p><a href="https://example.com/?a=1&amp;b=2"><img src="cover.jpg" alt="Cover"></a></p>',
                  '<p><img src="plain.jpg" alt="Plain"></p>',
                  '<p><a href="https://example.com/?a=1&amp;b=2">Open</a></p>'
              ].join('\n'),
              wrapped   = component.wrapMarkdownImages(html);

        expect(wrapped).toContain('<div class="neo-markdown-image-wrapper"><a href="https://example.com/?a=1&amp;b=2"><img src="cover.jpg" alt="Cover"></a></div>');
        expect(wrapped).toContain('<div class="neo-markdown-image-wrapper"><img src="plain.jpg" alt="Plain"></div>');
        expect(wrapped).not.toContain('<p><div class="neo-markdown-image-wrapper">');
        expect(wrapped).not.toContain('<a href="https://example.com/?a=1&amp;b=2"><div class="neo-markdown-image-wrapper">');
        expect(wrapped).toContain('<p><a href="https://example.com/?a=1&amp;b=2">Open</a></p>')
    });

    test('processGalleryBookBlocks validates slugs strictly, decodes hrefs, and leaves unmarked images untouched', () => {
        const component = Object.create(Markdown.prototype, {windowId: {value: null}}),
              validMap  = {},
              validHtml = [
                  '<!-- neo-gallery-book: preview-01 -->',
                  '<div class="neo-markdown-image-wrapper"><a href="https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&amp;page=finance-dark"><img src="cover.jpg" alt="Cover"></a></div>',
                  '<div class="neo-markdown-image-wrapper"><a href="https://example.com/plain"><img src="other.jpg" alt="Other"></a></div>'
              ].join('\n'),
              out       = component.processGalleryBookBlocks(validHtml, validMap);

        const entries = Object.entries(validMap);

        expect(entries).toHaveLength(1);
        expect(entries[0][1].edition).toBe('preview-01');
        expect(entries[0][1].standaloneHref).toBe('https://neomjs.com/examples/component/galleryBook/index.html?edition=preview-01&page=finance-dark');
        expect(out).toContain(`id="${entries[0][0]}"`);
        expect(out).toContain(`id="${entries[0][1].fallbackId}"`);
        expect(out).toContain('<a href="https://example.com/plain"><img src="other.jpg" alt="Other"></a>');

        for (const bad of ['../secrets', 'preview/01', 'PREVIEW-01', './evil.mjs', 'preview-01 extra', 'https://evil.example/x']) {
            const badMap = {},
                  badOut = component.processGalleryBookBlocks(
                      `<!-- neo-gallery-book: ${bad} -->\n<div class="neo-markdown-image-wrapper"><a href="${standaloneUrl}"><img src="cover.jpg" alt="Cover"></a></div>`,
                      badMap
                  );

            expect(Object.keys(badMap), bad).toEqual([]);
            expect(badOut, bad).toBe(`<div class="neo-markdown-image-wrapper"><a href="${standaloneUrl}"><img src="cover.jpg" alt="Cover"></a></div>`)
        }
    });

    test('resolves edition URLs and page launch hrefs across dev, dist, subpath, and fallback modes', () => {
        const prevWindowConfigs = Neo.windowConfigs;

        Neo.windowConfigs = {
            ...prevWindowConfigs,
            'win-dev' : {
                appPath      : 'apps/portal/app.mjs',
                basePath     : '../../',
                resourcesPath: '../../resources/',
                url          : {base: 'http://localhost:8080/apps/portal/index.html'}
            },
            'win-prod': {
                appPath      : 'apps/portal/app.mjs',
                basePath     : '../../../../',
                resourcesPath: '../../../../resources/',
                url          : {base: 'http://localhost:8080/dist/production/apps/portal/index.html'}
            },
            'win-sub' : {
                appPath      : 'apps/portal/app.mjs',
                basePath     : '../../../../',
                resourcesPath: '../../../../resources/',
                url          : {base: 'https://example.org/sub/dist/esm/apps/portal/'}
            }
        };

        try {
            const page   = editionJson.pages[0],
                  forWin = windowId => Object.create(Markdown.prototype, {windowId: {value: windowId}});

            expect(forWin('win-dev').resolveGalleryBookEditionUrl('preview-01'))
                .toBe('http://localhost:8080/resources/gallery-books/preview-01/edition.json');
            expect(forWin('win-prod').resolveGalleryBookEditionUrl('preview-01'))
                .toBe('http://localhost:8080/resources/gallery-books/preview-01/edition.json');
            expect(forWin('win-sub').resolveGalleryBookEditionUrl('preview-01'))
                .toBe('https://example.org/sub/resources/gallery-books/preview-01/edition.json');

            expect(forWin('win-dev').resolveGalleryBookPageHref(page))
                .toBe('http://localhost:8080/apps/finance/index.html?theme=neo-theme-blue-slate-light');
            expect(forWin('win-prod').resolveGalleryBookPageHref(page))
                .toBe('http://localhost:8080/dist/production/apps/finance/index.html?theme=neo-theme-blue-slate-light');
            expect(forWin('win-sub').resolveGalleryBookPageHref(page))
                .toBe('https://example.org/sub/dist/esm/apps/finance/index.html?theme=neo-theme-blue-slate-light');
            expect(forWin('win-dev').resolveGalleryBookPageHref({href: page.href}))
                .toBe(page.href)
        } finally {
            Neo.windowConfigs = prevWindowConfigs
        }
    });

    test('upgrades a valid edition after mount, removes its fallback node, and preserves the standalone text link', async () => {
        const fetched = [];

        globalThis.fetch = async url => {
            fetched.push(url);
            return {json: async () => editionJson, ok: true}
        };

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);
        await markdown.render({code: markdown.modifyMarkdown(authoringFragment('preview-01'))});

        expect(fetched).toEqual(['http://localhost:8080/resources/gallery-books/preview-01/edition.json']);
        expect(markdown.activeComponents).toHaveLength(1);

        const [book] = markdown.activeComponents;

        expect(book.className).toBe('Neo.component.GalleryBook');
        expect(book.cover.title).toBe('Theme studies');
        expect(book.cover.image).toBe('http://localhost:8080/resources/gallery-books/preview-01/images/cover.jpg');
        expect(book.coverStyle).toBe('cloth');
        expect(book.chapters).toHaveLength(3);
        expect(book.getResolvedChapters().map(chapter => [chapter.id, chapter.folio])).toEqual([
            ['blue-slate', 1],
            ['copper-threshold', 3],
            ['amber-thread', 5]
        ]);
        expect(book.getChapterHref(book.getResolvedChapters()[1]))
            .toBe(`${standaloneUrl}&page=copper-signal-desk-light`);
        expect(book.pages).toHaveLength(6);
        expect(book.pages[0].href).toBe('http://localhost:8080/apps/finance/index.html?theme=neo-theme-blue-slate-light');
        expect(book.standaloneHref).toBe(standaloneUrl);
        expect(markdown.html).toContain(`<a href="${standaloneUrl}">Open the illustrated release</a>`);

        await expect.poll(() => book.mounted).toBe(true);
        await expect.poll(() => deltas.some(d => d.action === 'removeNode' && d.id === `${book.parentId}-fallback`)).toBe(true)
    });

    test('preserves optional editorial captions and renders them as text', async () => {
        const caption = 'A closer look at <the work>.';

        globalThis.fetch = async () => ({
            json: async () => ({...editionJson, pages: [
                {...editionJson.pages[0], caption}, editionJson.pages[1]
            ]}),
            ok: true
        });

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        const edition = await markdown.loadGalleryBookEdition('preview-01'),
              book    = Object.create(GalleryBook.prototype, {pages: {value: edition.pages}}),
              page    = book.renderPage(0),
              plain   = book.renderPage(1);

        expect(edition.pages.map(item => item.caption)).toEqual([caption, '']);
        expect(page.cn.find(item => item.cls?.includes('neo-book-caption')).text).toBe(caption);
        expect(plain.cn.some(item => item.cls?.includes('neo-book-caption'))).toBe(false)
    });

    test('keeps the fallback cover when the edition fails to load, has a mismatched id, or has an invalid slug', async () => {
        let calls = 0;

        globalThis.fetch = async url => {
            calls++;
            if (url.includes('mismatch')) {
                return {json: async () => ({...editionJson, id: 'other-id'}), ok: true}
            }
            return {ok: false, status: 404}
        };

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const md = [
            authoringFragment('missing-edition', `${standaloneUrl}&case=missing`),
            '',
            authoringFragment('mismatch', `${standaloneUrl}&case=mismatch`),
            '',
            authoringFragment('../evil', `${standaloneUrl}&case=evil`)
        ].join('\n');

        await markdown.render({code: markdown.modifyMarkdown(md)});

        expect(calls).toBe(2);
        expect(markdown.activeComponents).toHaveLength(0);
        expect(deltas.filter(d => d.action === 'removeNode')).toEqual([]);
        expect(markdown.html).toContain('case=missing');
        expect(markdown.html).toContain('case=mismatch');
        expect(markdown.html).toContain('case=evil')
    });

    test('a stale edition response never mounts into a newer article or removes its DOM', async () => {
        const pending = Promise.withResolvers();

        globalThis.fetch = () => pending.promise;

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const firstRender = markdown.render({code: markdown.modifyMarkdown(authoringFragment('preview-01'))});

        await markdown.render({code: markdown.modifyMarkdown('# Fresh article\n\nPlain body.')});

        pending.resolve({json: async () => editionJson, ok: true});
        await firstRender;

        expect(markdown.activeComponents).toHaveLength(0);
        expect(markdown.html).toContain('Fresh article');
        expect(deltas.filter(d => d.action === 'removeNode')).toEqual([])
    });

    test('destroying the Markdown while an edition fetch is in flight creates no orphan book', async () => {
        const pending = Promise.withResolvers();

        globalThis.fetch = () => pending.promise;

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const renderPromise = markdown.render({code: markdown.modifyMarkdown(authoringFragment('preview-01'))});

        markdown.destroy();
        pending.resolve({json: async () => editionJson, ok: true});

        await expect(renderPromise).resolves.toEqual({});
        expect(markdown.isDestroyed).toBe(true);
        expect(Neo.manager.Component.items.filter(i => i.className === 'Neo.component.GalleryBook')).toEqual([])
    });

    test('multiple books deduplicate the edition fetch, keep independent state, and wait for mount when lazy', async () => {
        let fetchCount = 0;

        globalThis.fetch = async url => {
            fetchCount++;
            return url.includes('preview-01') ? {json: async () => editionJson, ok: true} : {ok: false, status: 404}
        };

        // Start mounted, then leave the document so books are created while unmounted and wait for return
        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);
        markdown.mounted = false;

        const md = [
            authoringFragment('preview-01', `${standaloneUrl}&slot=first`, {blankLine: false}),
            '',
            authoringFragment('preview-01', `${standaloneUrl}&slot=second`),
            '',
            authoringFragment('missing-edition', `${standaloneUrl}&slot=missing`)
        ].join('\n');

        await markdown.render({code: markdown.modifyMarkdown(md)});

        expect(fetchCount).toBe(2);
        expect(markdown.activeComponents).toHaveLength(2);
        expect(markdown.activeComponents.every(c => !c.mounted)).toBe(true);
        expect(deltas.filter(d => d.action === 'removeNode')).toEqual([]);

        const [first, second] = markdown.activeComponents;

        first.goToPage('copper-signal-desk-light');
        expect(first.pageId).toBe('copper-signal-desk-light');
        expect(second.pageId).toBeNull();
        expect(first.getStandaloneSpreadHref()).toBe(`${standaloneUrl}&slot=first&page=copper-signal-desk-light`);
        expect(second.getStandaloneSpreadHref()).toBe(`${standaloneUrl}&slot=second`);

        markdown.mounted = true;
        await expect.poll(() => first.mounted && second.mounted).toBe(true);
        await expect.poll(() => deltas.filter(d => d.action === 'removeNode').length).toBe(2)
    });

    test('mounts deduplicated ready editions without waiting for an unrelated held edition fetch', async () => {
        const pendingUnavailable = Promise.withResolvers(),
              fetchedUrls        = [];

        globalThis.fetch = url => {
            fetchedUrls.push(url);

            if (url.includes('preview-01')) {
                return Promise.resolve({json: async () => editionJson, ok: true})
            }

            return pendingUnavailable.promise
        };

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const md = [
            authoringFragment('preview-01', `${standaloneUrl}&slot=a`),
            '',
            authoringFragment('preview-01', `${standaloneUrl}&slot=b`),
            '',
            authoringFragment('unavailable-review', `${standaloneUrl}&slot=held`)
        ].join('\n');

        const renderPromise = markdown.render({code: markdown.modifyMarkdown(md)});

        await expect.poll(() => markdown.activeComponents.length).toBe(2);
        await expect.poll(() => markdown.activeComponents.every(book => book.mounted)).toBe(true);
        await expect.poll(() => deltas.filter(d => d.action === 'removeNode').length).toBe(2);
        expect(fetchedUrls.filter(url => url.includes('preview-01'))).toHaveLength(1);
        expect(fetchedUrls.filter(url => url.includes('unavailable-review'))).toHaveLength(1);

        pendingUnavailable.resolve({ok: false, status: 404});
        await renderPromise;

        expect(markdown.activeComponents).toHaveLength(2);
        expect(deltas.filter(d => d.action === 'removeNode')).toHaveLength(2);
        expect(markdown.html).toContain('slot=held')
    });

    test('forwards optional edition cover.style and falls back cleanly on unknown values', async () => {
        globalThis.fetch = async url => {
            if (url.includes('leather-edition')) {
                return {
                    json: async () => ({...editionJson, id: 'leather-edition', cover: {...editionJson.cover, style: 'leather'}}),
                    ok  : true
                }
            }

            return {
                json: async () => ({...editionJson, id: 'unknown-style-edition', cover: {...editionJson.cover, style: 'velvet'}}),
                ok  : true
            }
        };

        markdown = Neo.create(FastMarkdown, {appName, windowId: 1});
        await markdown.initVnode(true);

        const md = [
            authoringFragment('leather-edition', `${standaloneUrl}&slot=leather`),
            '',
            authoringFragment('unknown-style-edition', `${standaloneUrl}&slot=unknown`)
        ].join('\n');

        await markdown.render({code: markdown.modifyMarkdown(md)});

        expect(markdown.activeComponents).toHaveLength(2);
        expect(markdown.activeComponents[0].coverStyle).toBe('leather');
        expect(markdown.activeComponents[1].coverStyle).toBe('cloth')
    });

    test('decodeHtmlAttribute decodes entities in a single pass and regex/unwrappers stay linear on adversarial input', () => {
        const component = Object.create(Markdown.prototype, {windowId: {value: null}});

        Object.assign(component, {
            issuesUrl        : '/news/tickets/',
            renderFrontmatter: false,
            replaceTicketIds : true
        });

        expect(component.decodeHtmlAttribute('&amp;quot;&amp;lt;a&amp;gt;&amp;#39;')).toBe('&quot;&lt;a&gt;&#39;');
        expect(component.decodeHtmlAttribute('https://example.com/?a=1&amp;b=2')).toBe('https://example.com/?a=1&b=2');

        const start = performance.now();

        // 400 repetitions is catastrophic (2^400) under the old overlapping alternation, < 10ms linearly
        component.modifyMarkdown('[' + '![]()'.repeat(400));
        component.wrapMarkdownImages('<p><div class="neo-markdown-image-wrapper">' + '</div><div class="neo-markdown-image-wrapper">'.repeat(10000));
        component.wrapMarkdownImages('<p>' + '<div class="neo-markdown-image-wrapper"></div>'.repeat(10000) + '</p>');
        component.processGalleryBookBlocks('<!-- neo-gallery-book: '.repeat(10000), {});

        expect(performance.now() - start).toBeLessThan(500)
    });

    test('GalleryBook#getStandaloneSpreadHref preserves edition, theme, relative/absolute paths, and fragment while updating only page', () => {
        const book = Neo.create(GalleryBook, {
            appName,
            autoInitVnode : false,
            autoMount     : false,
            cover         : {title: 'Preview'},
            pages         : editionJson.pages.map(p => ({...p})),
            standaloneHref: '../../../examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=finance-light#spread'
        });

        try {
            expect(book.getStandaloneSpreadHref())
                .toBe('../../../examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark#spread');

            book.goToPage('pattern-room-dark');
            expect(book.getStandaloneSpreadHref())
                .toBe('../../../examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-blue-slate-dark&page=pattern-room-dark#spread');

            book.standaloneHref = '/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-neo-light#top';
            expect(book.getStandaloneSpreadHref())
                .toBe('/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-neo-light&page=pattern-room-dark#top');

            book.goToPage(null);
            expect(book.getStandaloneSpreadHref())
                .toBe('/examples/component/galleryBook/index.html?edition=preview-01&theme=neo-theme-neo-light#top')
        } finally {
            book.destroy()
        }
    });

    test('GalleryBook resolves chapter folios dynamically across page orders, omits unknown targets, and leaves unchaptered editions without a contents leaf', () => {
        const reversed = [...editionJson.pages].reverse().map(page => ({...page})),
              chapters = [
                  {id: 'ch-alpha', pageId: 'finance-light', title: 'Alpha'},
                  {id: 'ch-ghost', pageId: 'does-not-exist', title: 'Ghost chapter'},
                  {id: 'ch-beta', pageId: 'pattern-room-dark', title: 'Beta'}
              ],
              book     = Neo.create(GalleryBook, {
                  appName,
                  autoInitVnode: false,
                  autoMount    : false,
                  chapters,
                  cover        : {title: 'Order A'},
                  pages        : editionJson.pages.map(page => ({...page}))
              });

        try {
            expect(book.hasContentsPage()).toBe(true);
            expect(book.getResolvedChapters().map(c => [c.id, c.folio])).toEqual([
                ['ch-alpha', 1],
                ['ch-beta', 6]
            ]);

            book.pages = reversed;
            expect(book.getResolvedChapters().map(c => [c.id, c.folio])).toEqual([
                ['ch-alpha', 6],
                ['ch-beta', 1]
            ]);

            book.chapters = [];
            expect(book.hasContentsPage()).toBe(false);
            expect(book.isValidPageId(GalleryBook.contentsPageId)).toBe(false)
        } finally {
            book.destroy()
        }
    })
});
