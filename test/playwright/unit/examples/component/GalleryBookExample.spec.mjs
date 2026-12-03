import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'GalleryBookExampleUnitTest'
    },
    neoConfig: {
        basePath     : '../../../',
        resourcesPath: '../../../resources/',
        url          : {
            base  : 'http://localhost:8080/examples/component/galleryBook/index.html',
            href  : 'http://localhost:8080/examples/component/galleryBook/index.html?edition=preview-01',
            search: '?edition=preview-01'
        }
    }
});

import {expect, test}       from '@playwright/test';
import {readFile}           from 'node:fs/promises';
import {fileURLToPath}      from 'node:url';
import Neo                  from '../../../../../src/Neo.mjs';
import * as core            from '../../../../../src/core/_export.mjs';
import Viewport             from '../../../../../examples/component/galleryBook/Viewport.mjs';
import ViewportController   from '../../../../../examples/component/galleryBook/ViewportController.mjs';
import {readExampleCatalog} from '../../../../../buildScripts/util/exampleCatalog.mjs';

const root = new URL('../../../../../', import.meta.url);

test.describe('GalleryBook standalone host controller and catalog registration', () => {
    let controller;

    const createController = () => Neo.create(ViewportController, {
        component: {
            getReference() {},
            getStateProvider: () => ({setData() {}}),
            isConstructed   : true,
            on() {},
            un() {}
        },
        routeInitialized: true
    });

    test.afterEach(() => {
        controller?.destroy();
        controller = null
    });

    test('validates edition slugs strictly and defaults empty queries to preview-01', () => {
        controller = createController();

        expect(controller.normalizeEditionSlug(null)).toBe('preview-01');
        expect(controller.normalizeEditionSlug('')).toBe('preview-01');
        expect(controller.normalizeEditionSlug('  ')).toBe('preview-01');
        expect(controller.normalizeEditionSlug('preview-01')).toBe('preview-01');
        expect(controller.normalizeEditionSlug(['preview-01', 'release-14-2'])).toBe('release-14-2');

        for (const bad of ['../secrets', 'preview/01', 'PREVIEW-01', 'https://evil.example/x', '-leading', 'trailing-']) {
            expect(controller.normalizeEditionSlug(bad), bad).toBeNull()
        }
    });

    test('resolves launch hrefs against every active build root and falls back to public href', () => {
        controller = createController();

        const page = {
            href      : 'https://neomjs.com/apps/finance/index.html?theme=neo-theme-blue-slate-dark',
            targetPath: 'apps/finance/index.html',
            theme     : 'neo-theme-blue-slate-dark'
        };

        expect(controller.buildPageHref(page, 'http://localhost:8080/examples/component/galleryBook/index.html'))
            .toBe('http://localhost:8080/apps/finance/index.html?theme=neo-theme-blue-slate-dark');
        expect(controller.buildPageHref(page, 'http://localhost:8080/dist/development/examples/component/galleryBook/'))
            .toBe('http://localhost:8080/dist/development/apps/finance/index.html?theme=neo-theme-blue-slate-dark');
        expect(controller.buildPageHref(page, 'http://localhost:8080/dist/esm/examples/component/galleryBook/'))
            .toBe('http://localhost:8080/dist/esm/apps/finance/index.html?theme=neo-theme-blue-slate-dark');
        expect(controller.buildPageHref(page, 'http://localhost:8080/dist/production/examples/component/galleryBook/index.html'))
            .toBe('http://localhost:8080/dist/production/apps/finance/index.html?theme=neo-theme-blue-slate-dark');
        expect(controller.buildPageHref({href: page.href}, 'http://localhost:8080/examples/component/galleryBook/index.html'))
            .toBe(page.href)
    });

    test('resolves edition manifest URLs against Neo.config.resourcesPath across dev and dist builds', () => {
        controller = createController();

        Neo.config.resourcesPath = '../../../resources/';
        expect(controller.resolveEditionUrl('preview-01', 'http://localhost:8080/examples/component/galleryBook/index.html'))
            .toBe('http://localhost:8080/resources/gallery-books/preview-01/edition.json');

        Neo.config.resourcesPath = '../../../../../resources/';
        expect(controller.resolveEditionUrl('preview-01', 'http://localhost:8080/dist/esm/examples/component/galleryBook/'))
            .toBe('http://localhost:8080/resources/gallery-books/preview-01/edition.json');
        expect(controller.resolveEditionUrl('preview-01', 'http://localhost:8080/dist/production/examples/component/galleryBook/'))
            .toBe('http://localhost:8080/resources/gallery-books/preview-01/edition.json');

        Neo.config.resourcesPath = '../../../resources/'
    });

    test('recovers unknown page IDs to null while keeping valid recto page IDs intact', () => {
        controller = createController();

        const pages = [{id: 'finance-light'}, {id: 'finance-dark'}];

        expect(controller.resolvePageId('finance-dark', pages)).toBe('finance-dark');
        expect(controller.resolvePageId('missing-page', pages)).toBeNull();
        expect(controller.resolvePageId(null, pages)).toBeNull()
    });

    test('supports declarative child config overrides via bookConfig and headerConfig descriptors', async () => {
        const editionJson   = JSON.parse(await readFile(new URL('resources/gallery-books/preview-01/edition.json', root), 'utf8')),
              originalFetch = globalThis.fetch;

        Neo.main.DomAccess.applyBodyCls ??= () => {};
        Neo.Main.editRoute              ??= () => {};

        globalThis.fetch = async () => ({
            json: async () => editionJson,
            ok  : true
        });

        let viewport;

        try {
            viewport = Neo.create(Viewport, {
                appName      : 'GalleryBookExampleUnitTest',
                autoInitVnode: false,
                autoMount    : false,
                bookConfig   : {cls: ['custom-book-frame']},
                headerConfig : {cls: ['custom-header-frame']},
                windowId     : 1
            });

            await viewport.initAsync();

            const book   = viewport.getReference('book'),
                  header = viewport.getReference('header');

            expect(book.cls).toContain('custom-book-frame');
            expect(header.cls).toContain('custom-header-frame')
        } finally {
            viewport?.destroy();
            globalThis.fetch = originalFetch
        }
    });

    test('registers gallery-book in the Portal examples catalog across all build targets', async () => {
        const {records} = await readExampleCatalog(fileURLToPath(new URL('apps/portal/resources/data/examples/', root))),
              entry     = records.find(item => item.id === 'gallery-book');

        expect(entry).toBeDefined();
        expect(entry.family).toBe('lists');
        expect(entry.component).toBe('GalleryBook');
        expect(entry.environments).toEqual(['Desktop', 'Mobile']);
        expect(entry.sourceUrl).toBe('examples/component/galleryBook');
        expect(entry.urls).toEqual({
            devmode  : 'examples/component/galleryBook/index.html',
            dist_dev : 'dist/development/examples/component/galleryBook/index.html',
            dist_esm : 'dist/esm/examples/component/galleryBook/index.html',
            dist_prod: 'dist/production/examples/component/galleryBook/index.html'
        })
    })
});
