import {setup} from '../../setup.mjs';

const appName = 'ToolbarPagingTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
// Bare import: the constructor registers `Neo.get`, which the child buttons call during
// destroy. The binding itself is not used here.
import '../../../../src/manager/Instance.mjs';
import ConnectionBase from '../../../../src/data/connection/Base.mjs';
import deCatalog      from '../../../../src/localization/catalogs/de.mjs';
import NormalizerBase from '../../../../src/data/normalizer/Base.mjs';
import ParserBase     from '../../../../src/data/parser/Base.mjs';
import Store          from '../../../../src/data/Store.mjs';
import Paging         from '../../../../src/toolbar/Paging.mjs';

/**
 * @summary `Neo.toolbar.Paging` is arithmetic plus enablement, and both have edges that only
 * appear at the boundaries. `getMaxPages()` is `Math.max(1, Math.ceil(...))`, and every disabled flag is
 * strict equality against one of its two ends, so an empty store is one empty page: `maxPages` is 1 while
 * `currentPage` stays 1 and all four buttons match.
 *
 * Expectations here were read off the running instance rather than derived from the source, and
 * the two places where reading the source would have produced a wrong test are noted inline.
 * Where a result looks unintended it is asserted as-is with a note, so the disagreement is
 * recorded rather than silently blessed.
 *
 * Remote stores populate `store.totalCount` from a load response and page through a configured
 * data source (`connection`, `api`, `url`, or a custom `pipeline.read`). Local stores without a
 * data source cannot fetch additional pages: page changes never wipe their records, and `Paging`
 * reports their local `count` (`Total: N rows`) with navigation disabled (`Page 1 / 1`).
 */
test.describe('Neo.toolbar.Paging - page maths and navigation enablement', () => {
    const owned = [];
    const own   = instance => {
        owned.push(instance);
        return instance
    };

    test.afterEach(() => {
        owned.splice(0).forEach(instance => instance?.destroy?.())
    });

    /** A paging toolbar over a remote-capable store whose `totalCount` is the given value. */
    const toolbar = (totalCount, config = {}) => {
        const store = own(Neo.create(Store, {data: []}));

        store.pipeline.read = async () => null;
        store.totalCount    = totalCount;

        return own(Neo.create(Paging, {appName, store, ...config}))
    };

    const nav = t => ({
        first: t.down({reference: 'nav-button-first'}).disabled,
        prev : t.down({reference: 'nav-button-prev'}) .disabled,
        next : t.down({reference: 'nav-button-next'}) .disabled,
        last : t.down({reference: 'nav-button-last'}) .disabled
    });

    test.describe('the names of the page buttons', () => {
        const english = ['First page', 'Previous page', 'Next page', 'Last page'],
              names   = t => ['first', 'prev', 'next', 'last']
                  .map(key => t.down({reference: `nav-button-${key}`}).vdom['aria-label']);

        test('say what each icon does', () => {
            expect(names(toolbar(60))).toEqual(english)
        });

        test('follow the language of the view', async () => {
            const t = toolbar(60, {localeProvider: {catalogs: {de: deCatalog}, locale: 'de'}});

            expect(names(t)).toEqual(['Erste Seite', 'Vorherige Seite', 'Nächste Seite', 'Letzte Seite']);

            t.localeProvider.locale = 'en';
            await expect.poll(() => names(t)).toEqual(english)
        });

        test('leave a button alone which has a text or a name from the app', async () => {
            const t = toolbar(60, {
                items: {
                    'nav-button-first': {ariaLabel: 'Newest posts'},
                    'nav-button-next' : {text: 'Older posts'},
                    'nav-button-prev' : {vdom: {'aria-label': 'Newer posts'}}
                },
                localeProvider: {catalogs: {de: deCatalog}, locale: 'en'}
            });

            expect(names(t)).toEqual(['Newest posts', 'Newer posts', undefined, 'Last page']);

            t.localeProvider.locale = 'de';
            await expect.poll(() => names(t)).toEqual(['Newest posts', 'Newer posts', undefined, 'Letzte Seite'])
        })
    });

    test.describe('getMaxPages()', () => {
        test('an exact multiple divides exactly', () => {
            const t = toolbar(60, {pageSize: 30});

            expect(t.getMaxPages()).toBe(2)
        });

        test('a partial last page rounds up', () => {
            const t = toolbar(61, {pageSize: 30});

            expect(t.getMaxPages()).toBe(3)
        });

        test('a page size larger than the record count is a single page', () => {
            const t = toolbar(5, {pageSize: 30});

            expect(t.getMaxPages()).toBe(1)
        });

        test('an empty store is 1 page, since Math.max(1, Math.ceil(0 / pageSize)) is 1', () => {
            const t = toolbar(0, {pageSize: 30});

            expect(t.getMaxPages()).toBe(1)
        })
    });

    test.describe('navigation enablement at the ends', () => {
        test('on page 1 the first and previous buttons are disabled, next and last are not', () => {
            const t = toolbar(60, {pageSize: 30});

            t.updateNavigationButtons();

            expect(t.currentPage).toBe(1);
            expect(nav(t)).toEqual({first: true, prev: true, next: false, last: false})
        });

        test('on the last page next and last are disabled, first and previous are not', () => {
            const t = toolbar(60, {pageSize: 30});

            t.onLastPageButtonClick();
            t.updateNavigationButtons();

            expect(t.currentPage).toBe(2);
            expect(nav(t)).toEqual({first: false, prev: false, next: true, last: true})
        });

        /**
         * An empty store is one empty page: `maxPages` is clamped to 1 and `currentPage` is 1,
         * so `currentPage === maxPages` is `1 === 1` and all four buttons disable. Pressing last in
         * that state assigns `currentPage = 1`, keeping the page inside the range.
         */
        test('an empty store disables all four buttons, and last keeps page 1', () => {
            const t = toolbar(0, {pageSize: 30});

            t.updateNavigationButtons();

            expect(t.getMaxPages()).toBe(1);
            expect(t.currentPage).toBe(1);
            expect(nav(t)).toEqual({first: true, prev: true, next: true, last: true});

            t.onLastPageButtonClick();

            expect(t.currentPage, 'last assigns maxPages, which is 1 here').toBe(1)
        })
    });

    /**
     * The two guards below are unreachable from the UI, and that is deliberate rather than an
     * oversight: `updateNavigationButtons` disables next and last on the last page and first
     * and prev on the first, so a click can never arrive in either state. They are pinned at
     * the handler because the handler is what a future caller (a keyboard shortcut, a
     * programmatic page step) reaches for, and the check is what stops it walking past the
     * end. The empty-store case above is now the same: all four buttons disable there, so
     * clicking last keeps the page at 1.
     */
    test.describe('handler bounds', () => {
        test('next refuses to cross the last page', () => {
            const t = toolbar(60, {pageSize: 30});

            t.onLastPageButtonClick();
            expect(t.currentPage).toBe(2);

            t.onNextPageButtonClick();

            expect(t.currentPage, 'already at maxPages, so next is a no-op').toBe(2)
        });

        test('previous refuses to cross page 1', () => {
            const t = toolbar(60, {pageSize: 30});

            expect(t.currentPage).toBe(1);

            t.onPrevPageButtonClick();

            expect(t.currentPage, 'already at page 1, so prev is a no-op').toBe(1)
        });

        test('first and last assign directly, without a bounds check', () => {
            const t = toolbar(60, {pageSize: 30});

            t.onLastPageButtonClick();
            expect(t.currentPage).toBe(2);

            t.onFirstPageButtonClick();
            expect(t.currentPage).toBe(1)
        });

        /**
         * `currentPage` is not clamped when set directly, so a value above `maxPages` survives and
         * `updateNavigationButtons` then matches neither end: the last-page comparison is strict
         * equality, so a page beyond the end disables nothing. Reached here by assignment rather
         * than through the buttons, which do bound themselves.
         *
         * Recorded as-is.
         */
        test('a currentPage beyond the end disables nothing', () => {
            const t = toolbar(60, {pageSize: 30});

            t.currentPage = 5;
            t.updateNavigationButtons();

            expect(t.getMaxPages()).toBe(2);
            expect(t.currentPage).toBe(5);
            expect(nav(t), 'neither end matches at page 5 of 2').toEqual({
                first: false, prev: false, next: false, last: false
            })
        })
    });

    test.describe('teardown and invalid input (#24244)', () => {
        test('destroy detaches the load listener and leaves the store alive', () => {
            const t        = toolbar(60, {pageSize: 30}),
                  store    = t.store,
                  removed  = [],
                  original = store.un.bind(store);

            store.un = config => {
                removed.push([config.load === t.onStoreLoad, config.scope === t]);
                original(config)
            };

            t.destroy();

            expect(removed).toEqual([[true, true]]);
            expect(() => store.fire('load', {items: []})).not.toThrow();
            expect(store.isDestroyed).toBeFalsy()
        });

        test('invalid page sizes keep the previous value', () => {
            const t = toolbar(60, {pageSize: 30});

            for (const value of [0, -5, null, NaN, Infinity]) {
                t.onPageSizeFieldChange({value});

                expect(t.pageSize, `value: ${value}`).toBe(30);
                expect(t.getMaxPages()).toBe(2)
            }
        });

        test('a selected rows per page record applies its number', () => {
            const t       = toolbar(60, {pageSize: 30}),
                  options = own(Neo.create(Store, {
                      model: {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'Integer'}]},
                      data : [{id: 1, name: 10}]
                  }));

            // The ComboBox change event carries the selected record
            t.onPageSizeFieldChange({value: options.get(1)});

            expect(t.pageSize).toBe(10);
            expect(t.getMaxPages()).toBe(6)
        });

        test('detaching the store resets labels and navigation', () => {
            const t = toolbar(90, {pageSize: 30});

            t.onLastPageButtonClick();
            t.store = null;

            expect(t.currentPage).toBe(1);
            expect(t.down({reference: 'pages-text'}).text).toBe('Page 1 / 1');
            expect(t.down({reference: 'total-text'}).text).toBe('Total: 0 rows');
            expect(nav(t)).toEqual({first: true, prev: true, next: true, last: true})
        });
    });

    test.describe('pageSize changes while on a late page', () => {
        /**
         * `afterSetPageSize` (`Paging.mjs:138`) resets `currentPage` to 1 with a silent update and
         * mirrors the value onto the store, so the page always lands inside the new range. Reading
         * the class body alone suggests the opposite: the reset is in a setter that is easy to miss
         * next to the four handlers, and without it `currentPage` would sit beyond `maxPages` and
         * disable both ends.
         */
        test('growing the page size returns to page 1, inside the new range', () => {
            const t = toolbar(60, {pageSize: 30});

            t.onLastPageButtonClick();
            expect(t.currentPage).toBe(2);

            t.pageSize = 60;
            t.updateNavigationButtons();

            expect(t.getMaxPages()).toBe(1);
            expect(t.currentPage, 'afterSetPageSize resets the page').toBe(1);
            expect(nav(t)).toEqual({first: true, prev: true, next: true, last: true})
        });

        test('shrinking the page size also returns to page 1', () => {
            const t = toolbar(60, {pageSize: 60});

            expect(t.currentPage).toBe(1);
            expect(t.getMaxPages()).toBe(1);

            t.pageSize = 10;
            t.updateNavigationButtons();

            expect(t.getMaxPages()).toBe(6);
            expect(t.currentPage).toBe(1);
            expect(nav(t)).toEqual({first: true, prev: true, next: false, last: false})
        });
    });

    test.describe('local store without a data source (#23692)', () => {
        test('changing currentPage, pageSize, or calling load() never clears local records', async () => {
            const rows  = Array.from({length: 18}, (_, index) => ({id: index + 1, name: `Record ${index + 1}`})),
                  store = own(Neo.create(Store, {data: rows}));

            await store.ready();
            expect(store.count).toBe(18);

            store.currentPage = 2;
            await Promise.resolve();
            expect(store.count, 'currentPage change preserves all local records').toBe(18);

            store.pageSize = 10;
            store.pageSize = 20;
            await Promise.resolve();
            expect(store.count, 'pageSize change preserves all local records').toBe(18);

            expect(await store.load()).toBe(null);
            expect(store.count, 'direct load() without a data source preserves all local records').toBe(18)
        });

        test('Paging reports local row count and disables navigation instead of showing Total: 0 rows', async () => {
            const rows  = Array.from({length: 18}, (_, index) => ({id: index + 1, name: `Record ${index + 1}`})),
                  store = own(Neo.create(Store, {data: rows})),
                  t     = own(Neo.create(Paging, {appName, pageSize: 10, store}));

            await store.ready();

            expect(t.getMaxPages()).toBe(1);
            expect(t.currentPage).toBe(1);
            expect(nav(t)).toEqual({first: true, prev: true, next: true, last: true});
            expect(t.down({reference: 'pages-text'}).text).toBe('Page 1 / 1');
            expect(t.down({reference: 'total-text'}).text).toBe('Total: 18 rows');

            store.currentPage = 2;
            await Promise.resolve();
            expect(store.count).toBe(18);

            t.onNextPageButtonClick();
            t.onLastPageButtonClick();
            await Promise.resolve();
            expect(t.currentPage).toBe(1);
            expect(store.count).toBe(18);
            expect(t.down({reference: 'total-text'}).text).toBe('Total: 18 rows')
        });

        test('a normalizer-only pipeline preserves seeded local rows while connected and standalone-parser pipelines still load', async () => {
            const model           = {fields: [{name: 'id'}, {name: 'name'}]},
                  normalizerStore = own(Neo.create(Store, {
                      data    : [{id: 1, name: 'Alpha'}, {id: 2, name: 'Beta'}],
                      model,
                      pipeline: {normalizer: {module: NormalizerBase}}
                  }));

            await normalizerStore.ready();
            expect(normalizerStore.hasDataSource()).toBe(false);
            expect(normalizerStore.count).toBe(2);

            normalizerStore.currentPage = 2;
            await Promise.resolve();
            expect(normalizerStore.count, 'normalizer-only page change preserves local rows').toBe(2);
            expect(normalizerStore.getAt(0).name).toBe('Alpha');

            expect(await normalizerStore.load()).toBe(null);
            expect(normalizerStore.count, 'normalizer-only direct load preserves local rows').toBe(2);

            const connectedStore = own(Neo.create(Store, {
                data    : [{id: 1, name: 'Seed'}],
                model,
                pipeline: {
                    connection: {
                        module: ConnectionBase,
                        read  : async ({page}) => ({
                            data      : [{id: page * 10, name: `Remote Page ${page}`}],
                            totalCount: 40
                        })
                    }
                }
            }));

            await connectedStore.ready();
            expect(connectedStore.hasDataSource()).toBe(true);
            await connectedStore.load({params: {page: 2}});
            expect(connectedStore.count).toBe(1);
            expect(connectedStore.getAt(0).name).toBe('Remote Page 2');
            expect(connectedStore.totalCount).toBe(40);

            const parserStore = own(Neo.create(Store, {
                data    : [{id: 1, name: 'Seed'}],
                model,
                pipeline: {
                    parser: {
                        module: ParserBase,
                        read  : async () => ({
                            data      : [{id: 99, name: 'Standalone Parser Row'}],
                            totalCount: 1
                        })
                    }
                }
            }));

            await parserStore.ready();
            expect(parserStore.hasDataSource()).toBe(true);
            await parserStore.load();
            expect(parserStore.count).toBe(1);
            expect(parserStore.getAt(0).name).toBe('Standalone Parser Row')
        });

        test('unloaded empty local store syncs on initial construction and when replacing a loaded remote store', async () => {
            const emptyLocal = own(Neo.create(Store, {})),
                  initial    = own(Neo.create(Paging, {appName, pageSize: 10, store: emptyLocal}));

            expect(emptyLocal.isLoaded).toBe(false);
            expect(initial.currentPage).toBe(1);
            expect(initial.getMaxPages()).toBe(1);
            expect(initial.down({reference: 'pages-text'}).text).toBe('Page 1 / 1');
            expect(initial.down({reference: 'total-text'}).text).toBe('Total: 0 rows');
            expect(nav(initial)).toEqual({first: true, prev: true, next: true, last: true});

            const remoteStore = own(Neo.create(Store, {
                pageSize: 10,
                pipeline: {
                    connection: {
                        module: ConnectionBase,
                        read  : async () => ({data: [], totalCount: 80})
                    }
                }
            }));

            const rebound = own(Neo.create(Paging, {appName, pageSize: 10, store: remoteStore}));

            remoteStore._currentPage = 3;
            await remoteStore.load();

            expect(rebound.currentPage).toBe(3);
            expect(rebound.down({reference: 'pages-text'}).text).toBe('Page 3 / 8');
            expect(rebound.down({reference: 'total-text'}).text).toBe('Total: 80 rows');
            expect(nav(rebound)).toEqual({first: false, prev: false, next: false, last: false});

            const replacementLocal = own(Neo.create(Store, {}));

            rebound.store = replacementLocal;

            expect(replacementLocal.isLoaded).toBe(false);
            expect(rebound.currentPage).toBe(1);
            expect(rebound.getMaxPages()).toBe(1);
            expect(rebound.down({reference: 'pages-text'}).text).toBe('Page 1 / 1');
            expect(rebound.down({reference: 'total-text'}).text).toBe('Total: 0 rows');
            expect(nav(rebound)).toEqual({first: true, prev: true, next: true, last: true})
        });
    });
});
