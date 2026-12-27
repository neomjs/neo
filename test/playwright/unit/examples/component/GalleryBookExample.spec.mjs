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

    test('validates edition slugs strictly and defaults empty queries to engine-14-3', () => {
        controller = createController();

        expect(controller.normalizeEditionSlug(null)).toBe('engine-14-3');
        expect(controller.normalizeEditionSlug('')).toBe('engine-14-3');
        expect(controller.normalizeEditionSlug('  ')).toBe('engine-14-3');
        expect(controller.normalizeEditionSlug('preview-01')).toBe('preview-01');
        expect(controller.normalizeEditionSlug(['preview-01', 'release-14-2'])).toBe('release-14-2');

        for (const bad of ['../secrets', 'preview/01', 'PREVIEW-01', 'https://evil.example/x', '-leading', 'trailing-']) {
            expect(controller.normalizeEditionSlug(bad), bad).toBeNull()
        }
    });

    test('forwards optional page captions to the standalone book', () => {
        controller = createController();
        controller.getReference = () => null;
        controller.applyLoadedEditionState = () => {};
        controller.syncBookPage = (book, configs) => {
            expect(configs.pages.map(page => page.caption)).toEqual(['A short caption.', ''])
        };

        controller.applyEdition({
            edition        : {pages: [
                {id: 'one', title: 'One', caption: 'A short caption.'},
                {id: 'two', title: 'Two'}
            ]},
            editionUrl     : 'http://localhost:8080/resources/gallery-books/example/edition.json',
            requestedPageId: null
        })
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

    test('a standalone ESM host reads its packaged editions and still honors a custom resource root', () => {
        controller = createController();
        const base   = 'https://reader.example/dist/esm/examples/component/galleryBook/',
              config = {basePath: '../../../../../', environment: 'dist/esm', resourcesPath: '../../../../../resources/'};

        controller.getWindowConfig = () => config;
        expect(controller.resolveEditionUrl('working-light', base))
            .toBe('https://reader.example/dist/esm/resources/gallery-books/working-light/edition.json');
        config.resourcesPath = 'https://assets.example/books/';
        expect(controller.resolveEditionUrl('working-light', base))
            .toBe('https://assets.example/books/gallery-books/working-light/edition.json')
    });

    test('recovers unknown page IDs to null while keeping valid recto and chaptered contents page IDs intact', () => {
        controller = createController();

        const pages    = [{id: 'finance-light'}, {id: 'finance-dark'}],
              chapters = [{id: 'ch-1', pageId: 'finance-light', title: 'Chapter 1'}];

        expect(controller.resolvePageId({pages, requestedPageId: 'finance-dark'})).toBe('finance-dark');
        expect(controller.resolvePageId({chapters: [], pages, requestedPageId: 'contents'})).toBeNull();
        expect(controller.resolvePageId({chapters: [{id: 'bad', pageId: 'missing', title: 'Ghost'}], pages, requestedPageId: 'contents'})).toBeNull();
        expect(controller.resolvePageId({chapters, pages, requestedPageId: 'contents'})).toBe('contents');
        expect(controller.resolvePageId({chapters, pages, requestedPageId: 'missing-page'})).toBeNull();
        expect(controller.resolvePageId({chapters, pages, requestedPageId: null})).toBeNull()
    });

    test('builds shareable chapter hrefs preserving edition, explicit cover, page, and theme', () => {
        controller = createController();
        controller.activeEditionSlug = 'preview-01';
        controller.lastRouteTheme    = 'neo-theme-neo-dark';

        const built = controller.buildEditionChapters([
            {id: 'ch-1', pageId: 'finance-light', subtitle: 'Market Desk', title: 'Chapter 1'},
            {id: 'missing-title', pageId: 'finance-dark', title: ''},
            {id: 'ch-2', pageId: 'pattern-room-light', title: 'Chapter 2'}
        ], 'leather');

        expect(built).toEqual([
            {
                href    : 'http://localhost:8080/examples/component/galleryBook/index.html?edition=preview-01&cover=leather&page=finance-light&theme=neo-theme-neo-dark',
                id      : 'ch-1',
                pageId  : 'finance-light',
                subtitle: 'Market Desk',
                title   : 'Chapter 1'
            },
            {
                href    : 'http://localhost:8080/examples/component/galleryBook/index.html?edition=preview-01&cover=leather&page=pattern-room-light&theme=neo-theme-neo-dark',
                id      : 'ch-2',
                pageId  : 'pattern-room-light',
                subtitle: null,
                title   : 'Chapter 2'
            }
        ]);

        expect(controller.buildChapterHref('copper-signal-desk-light', null))
            .toBe('http://localhost:8080/examples/component/galleryBook/index.html?edition=preview-01&page=copper-signal-desk-light&theme=neo-theme-neo-dark')
    });

    test('validates cover styles strictly and resolves URL override over edition cover.style with cloth fallback', () => {
        controller = createController();

        for (const valid of ['cloth', 'leather', 'quarter', 'swiss', 'jacket']) {
            expect(controller.normalizeCoverStyle(valid)).toBe(valid)
        }

        expect(controller.normalizeCoverStyle('  LEATHER  ')).toBe('leather');
        expect(controller.normalizeCoverStyle(['cloth', 'swiss'])).toBe('swiss');
        expect(controller.normalizeCoverStyle('velvet')).toBeNull();
        expect(controller.normalizeCoverStyle('')).toBeNull();
        expect(controller.normalizeCoverStyle(null)).toBeNull();

        expect(controller.resolveCoverStyle(null)).toBe('cloth');
        controller.loadedEditionCoverStyle = 'quarter';
        expect(controller.resolveCoverStyle(null)).toBe('quarter');
        expect(controller.resolveCoverStyle('leather')).toBe('leather')
    });

    test('preserves pre-load cover selection through rapid route echoes and deferred edition defaults', async () => {
        const originalFetch     = globalThis.fetch,
              originalEditRoute = Neo.Main.editRoute,
              bookCalls         = [],
              routeWrites       = [],
              stateUpdates      = [],
              deferred          = {};

        const provider = {
            setData(data) {
                stateUpdates.push({...data})
            }
        };

        const book = {
            coverStyle: 'cloth',
            set(configs) {
                bookCalls.push({...configs});
                this.coverStyle = configs.coverStyle
            }
        };

        Neo.Main.editRoute = payload => {
            routeWrites.push({...payload})
        };

        controller = Neo.create(ViewportController, {
            component: {
                down            : ({reference}) => reference === 'book' ? book : null,
                getStateProvider: () => provider,
                isConstructed   : true,
                on() {},
                un() {}
            },
            routeInitialized: true
        });

        let fetchCount = 0;

        globalThis.fetch = async () => {
            fetchCount++;

            return new Promise(resolve => {
                deferred.resolve = resolve
            })
        };

        try {
            const pendingLoad = controller.onRouteChange({query: {edition: 'preview-01'}});

            expect(fetchCount).toBe(1);
            expect(controller.loadingEditionSlug).toBe('preview-01');

            controller.onCoverStyleChange({value: 'leather'});
            controller.onCoverStyleChange({value: 'cloth'});

            expect(routeWrites.map(write => write.cover)).toEqual(['leather', 'cloth']);
            expect(controller.lastRouteCover).toBe('cloth');

            // Earlier self-echo arriving before the second echo must not rewind lastRouteCover or re-fetch.
            await controller.onRouteChange({query: {cover: 'leather', edition: 'preview-01'}});
            expect(fetchCount).toBe(1);
            expect(controller.lastRouteCover).toBe('cloth');

            deferred.resolve({
                json: async () => ({
                    cover: {alt: 'Cover', image: 'images/cover.jpg', style: 'leather', title: 'Theme studies'},
                    label: 'Preview 01',
                    pages: [{id: 'finance-light', image: 'images/finance-light.jpg', title: 'Market Desk'}]
                }),
                ok: true
            });

            await pendingLoad;
            await controller.onRouteChange({query: {cover: 'cloth', edition: 'preview-01'}});

            expect(fetchCount).toBe(1);
            expect(controller.loadedEditionCoverStyle).toBe('leather');
            expect(book.coverStyle).toBe('cloth');
            expect(bookCalls.at(-1).coverStyle).toBe('cloth');
            expect(stateUpdates.at(-1).coverStyle).toBe('cloth');

            // Once loaded, returning to the edition's Leather default clears ?cover=.
            controller.onCoverStyleChange({value: 'leather'});
            expect(routeWrites.at(-1).cover).toBeNull()
        } finally {
            globalThis.fetch   = originalFetch;
            Neo.Main.editRoute = originalEditRoute
        }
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

            await viewport.ready();

            const book   = viewport.getReference('book'),
                  header = viewport.getReference('header');

            expect(book.cls).toContain('custom-book-frame');
            expect(header.cls).toContain('custom-header-frame')
        } finally {
            viewport?.destroy();
            globalThis.fetch = originalFetch
        }
    });

    test('retires in-flight edition fetches when returning to a cached edition or invalid slug', async () => {
        const originalFetch = globalThis.fetch,
              bookCalls     = [],
              stateUpdates  = [],
              deferred      = {};

        const provider = {
            setData(data) {
                stateUpdates.push({...data})
            }
        };

        const book = {
            goToPage(pageId) {
                bookCalls.push({pageId, type: 'goToPage'})
            },
            set(configs) {
                bookCalls.push({configs, type: 'set'})
            }
        };

        controller = Neo.create(ViewportController, {
            component: {
                down            : ({reference}) => reference === 'book' ? book : null,
                getStateProvider: () => provider,
                isConstructed   : true,
                on() {},
                un() {}
            },
            routeInitialized: true
        });

        let fetchCount = 0;

        globalThis.fetch = async url => {
            fetchCount++;

            if (url.includes('/preview-01/')) {
                return {
                    json: async () => ({
                        cover: {alt: 'Cover', image: 'images/cover.jpg', title: 'Theme studies'},
                        label: 'Preview 01',
                        pages: [{id: 'finance-light', image: 'images/finance-light.jpg', title: 'Market Desk'}]
                    }),
                    ok: true
                }
            }

            return new Promise(resolve => {
                deferred.resolve = resolve
            })
        };

        try {
            await controller.onRouteChange({query: {edition: 'preview-01'}});
            expect(controller.loadedEditionSlug).toBe('preview-01');
            expect(stateUpdates.at(-1)).toMatchObject({
                editionSummary: 'Preview 01 · 1 themed plate',
                failed        : false,
                ready         : true,
                status        : ''
            });

            const pendingUnavailable = controller.onRouteChange({query: {edition: 'unavailable-review'}});

            expect(fetchCount).toBe(2);
            expect(stateUpdates.at(-1)).toMatchObject({
                failed: false,
                ready : false,
                status: 'Loading edition "unavailable-review"…'
            });

            await controller.onRouteChange({query: {edition: 'preview-01', page: 'finance-light'}});
            expect(controller.activeEditionSlug).toBe('preview-01');
            expect(stateUpdates.at(-1)).toMatchObject({
                editionSummary  : 'Preview 01 · 1 themed plate',
                failed          : false,
                isDefaultEdition: false,
                ready           : true,
                status          : ''
            });
            expect(bookCalls.at(-1)).toEqual({pageId: 'finance-light', type: 'goToPage'});

            deferred.resolve({ok: false, status: 404});
            await pendingUnavailable;

            expect(controller.loadedEditionSlug).toBe('preview-01');
            expect(stateUpdates.at(-1)).toMatchObject({
                failed: false,
                ready : true,
                status: ''
            });

            const pendingSecond = controller.onRouteChange({query: {edition: 'unavailable-review'}});

            await controller.onRouteChange({query: {edition: '../escape'}});
            expect(controller.loadedEditionSlug).toBeNull();
            expect(stateUpdates.at(-1)).toMatchObject({
                failed: true,
                ready : false,
                status: 'Edition identifier must use lowercase letters, digits, and hyphens.'
            });

            deferred.resolve({ok: false, status: 404});
            await pendingSecond;

            expect(stateUpdates.at(-1)).toMatchObject({
                failed: true,
                ready : false,
                status: 'Edition identifier must use lowercase letters, digits, and hyphens.'
            })
        } finally {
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
            devmode  : 'examples/component/galleryBook/index.html?edition=engine-14-3',
            dist_dev : 'dist/development/examples/component/galleryBook/index.html?edition=engine-14-3',
            dist_esm : 'dist/esm/examples/component/galleryBook/index.html?edition=engine-14-3',
            dist_prod: 'dist/production/examples/component/galleryBook/index.html?edition=engine-14-3'
        })
    });

    test('manages edition selector menu order, single-checked sync, and editRoute transitions', async () => {
        const originalEditRoute = Neo.Main.editRoute,
              routeWrites       = [],
              stateUpdates      = [],
              menuItems         = ViewportController.editions.map(({slug, text}) => ({
                  checked: slug === 'preview-01',
                  id     : slug,
                  text
              }));

        let unmounted = false;

        const menuList = Neo.create(core.Base, {
            mounted: true
        });

        Object.assign(menuList, {
            getRootMenu() {
                return this
            },
            menuFocus: true,
            store    : {items: menuItems},
            unmount() {
                unmounted = true;
                this.mounted = false
            }
        });

        const selectorButton = {
            changeVdomRootKey() {},
            menuList,
            menuListReady: Promise.resolve()
        };

        Neo.Main.editRoute = payload => {
            routeWrites.push({...payload})
        };

        controller = Neo.create(ViewportController, {
            component: {
                down            : ({reference}) => reference === 'edition-selector' ? selectorButton : null,
                getStateProvider: () => ({
                    setData(data) {
                        stateUpdates.push({...data})
                    }
                }),
                isConstructed   : true,
                on() {},
                un() {}
            },
            routeInitialized: true
        });
        controller.activeEditionSlug = 'preview-01';
        controller.loadEdition       = async () => {};

        try {
            expect(ViewportController.editions.map(item => item.slug)).toEqual([
                'engine-14-3',
                'engine-14-2',
                'working-light',
                'preview-01'
            ]);

            controller.onEditionSelect(menuItems[0]);

            expect(unmounted).toBe(true);
            expect(menuList.menuFocus).toBe(false);
            expect(menuItems.filter(item => item.checked).map(item => item.id)).toEqual(['engine-14-3']);
            expect(routeWrites).toEqual([{
                edition : 'engine-14-3',
                page    : null,
                windowId: controller.windowId
            }]);

            // Verify a 5th test-only edition works in the selector store without existing in production.
            menuItems.unshift({checked: false, id: 'test-edition-5', text: 'Test Edition 5'});
            controller.onEditionSelect(menuItems[0]);
            expect(menuItems).toHaveLength(5);
            expect(menuItems.filter(item => item.checked).map(item => item.id)).toEqual(['test-edition-5']);
            expect(routeWrites.at(-1)).toEqual({
                edition : 'test-edition-5',
                page    : null,
                windowId: controller.windowId
            });

            await controller.onRouteChange({query: {edition: 'working-light', theme: 'neo-theme-neo-dark'}});
            expect(menuItems.filter(item => item.checked).map(item => item.id)).toEqual(['working-light']);
            expect(stateUpdates.at(-1)).toMatchObject({
                editionLabel: 'Working Light',
                editionSlug : 'working-light',
                routeTheme  : 'neo-theme-neo-dark'
            })
        } finally {
            Neo.Main.editRoute = originalEditRoute
        }
    })
});
