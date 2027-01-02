import {setup} from '../../../../../setup.mjs';

setup({
    appConfig: {
        name: 'PortalExamplesMainControllerTest'
    }
});

import {test, expect}                                                             from '@playwright/test';
import fs                                                                         from 'node:fs';
import os                                                                         from 'node:os';
import path                                                                       from 'node:path';
import {fileURLToPath}                                                            from 'node:url';
import {getPublishedExampleFamilies}                                              from '../../../../../../../buildScripts/docs/seo/seoJson.mjs';
import {EXAMPLES_DIR, orderCatalog, readExampleCatalog}                           from '../../../../../../../buildScripts/util/exampleCatalog.mjs';
import Neo                                                                        from '../../../../../../../src/Neo.mjs';
import * as core                                                                  from '../../../../../../../src/core/_export.mjs';
import Sorter                                                                     from '../../../../../../../src/collection/Sorter.mjs';
import Example                                                                    from '../../../../../../../apps/portal/model/Example.mjs';
import ExampleCatalog                                                             from '../../../../../../../apps/portal/connection/ExampleCatalog.mjs';
import {exampleReleaseLine, releaseLines, whatsNewFamily, withWhatsNewMembership} from '../../../../../../../src/util/ExampleLink.mjs';
import ExampleGroup                                                               from '../../../../../../../apps/portal/model/ExampleGroup.mjs';
import ExamplesList                                                               from '../../../../../../../apps/portal/view/examples/List.mjs';
import ExamplesStore                                                              from '../../../../../../../apps/portal/store/Examples.mjs';
import ExamplesMainContainer                                                      from '../../../../../../../apps/portal/view/examples/MainContainer.mjs';

const
    directory = path.dirname(fileURLToPath(import.meta.url)),
    repoRoot  = path.resolve(directory, '../../../../../../../'),
    dataRoot  = path.join(repoRoot, 'apps/portal/resources/data');

let exampleView;

/**
 * @summary The card the stage shows: the overview, or a group page.
 * @param {Portal.view.examples.MainContainer} view
 * @returns {String} 'overview', or the open page's group
 */
const openCard = view => {
    const stage = view.getStage();

    return stage.items[stage.layout.activeIndex].family || 'overview'
};

/**
 * @summary The ids a group page lists.
 * @param {Portal.view.examples.MainContainer} view
 * @param {String} family
 * @returns {String[]}
 */
const pageIds = (view, family) => view.getGroupPage(family).getList().store.items.map(record => record.id);

/**
 * @summary The ids of the tiles a group page shows, in their order on the page (by name).
 * @param {Portal.view.examples.MainContainer} view
 * @param {String} family
 * @returns {String[]}
 */
const tileIds = (view, family) => view.getGroupPage(family).getTileList().store.items.map(record => record.id);

/**
 * @summary What a group's page shows in a build, worked out from the raw records by the view's rule: the records whose
 * home `family` or `alsoIn` names the group and that publish there, the cards in catalog order and the tiles by name.
 * The tests hold the view to it instead of to lists of ids, so an examples PR edits no line of this spec.
 * @param {String} family
 * @param {String} [mode='dist_prod']
 * @param {Object[]} [records=catalog]
 * @returns {{cards: String[], tiles: String[]}}
 */
function expectedPage(family, mode='dist_prod', records=catalog) {
    return splitKinds(records.filter(record => Example.belongsTo(record, family) && Example.publishes(record, mode)))
}

/**
 * @summary Splits records the way a page lists them: the cards in the order given, the tiles (`kind: 'component'`) by
 * name, as the tile list's sorter orders them.
 * @param {Object[]} records
 * @returns {{cards: String[], tiles: String[]}}
 */
function splitKinds(records) {
    const isTile = record => record.kind === 'component';

    return {
        cards: records.filter(record => !isTile(record)).map(record => record.id),
        tiles: records.filter(isTile).sort((a, b) => Sorter.compareValues(a.name.toLowerCase(), b.name.toLowerCase(), 1)).map(record => record.id)
    }
}

/**
 * @summary The published records a find query matches, by the view's rule.
 * @param {String} query
 * @param {String} [mode='dist_prod']
 * @returns {Object[]}
 */
function expectedMatches(query, mode='dist_prod') {
    const terms       = Example.tokenizeSearchText(query),
          groupTitles = Object.fromEntries(ExamplesMainContainer.config.familyDefinitions.map(definition => [definition.family, definition.title]));

    return catalog.filter(record => Example.publishes(record, mode) && Example.matchesQuery(record, terms, groupTitles))
}

/**
 * @summary The find counts of a query: per published group, its matching records at home and those lent to it.
 * @param {String} query
 * @returns {Map<String, {home: Number, cross: Number, total: Number}>}
 */
function expectedMatchCounts(query) {
    const matched = expectedMatches(query);

    return new Map(Object.keys(groupCounts).map(family => {
        const home  = matched.filter(record => record.family === family).length,
              cross = matched.filter(record => record.alsoIn?.includes(family)).length;

        return [family, {home, cross, total: home + cross}]
    }))
}

/**
 * @summary The catalog with every More components record hidden in Dev mode, so that a build switch withdraws a
 * whole page: the real catalog has no group a build switch empties since its tiles publish in every build.
 * @returns {Object[]}
 */
const devmodeEmptiesComponents = () => structuredClone(catalog).map(record =>
    Example.belongsTo(record, 'components') ? {...record, hiddenIn: ['devmode']} : record
);

/**
 * @summary Constructs the real section with an owned in-memory catalog and no network fetch.
 * @param {Object[]} [records=catalog]
 * @param {String} [catalogMode='dist_prod']
 * @returns {Portal.view.examples.MainContainer}
 */
function createView(records=catalog, catalogMode='dist_prod') {
    const defaults = ExamplesMainContainer.config.stateProvider;

    return exampleView = Neo.create(ExamplesMainContainer, {
        appName      : 'PortalExamplesMainControllerTest',
        windowId     : 1,
        stateProvider: {
            ...defaults,
            data  : {...defaults.data, catalogMode},
            stores: {...defaults.stores, catalog: {...defaults.stores.catalog, data: structuredClone(records), isLoaded: true}}
        }
    })
}

test.afterEach(() => {
    exampleView?.destroy();
    exampleView = null
});

test.describe('Portal examples overview and group pages', () => {
    for (const value of ['date', '']) {
        test(`a delayed shared catalog keeps a newer ${value ? 'Find edit' : 'Clear'}`, async () => {
            const view       = createView(),
                  controller = view.getController(),
                  store      = view.getCatalogStore(),
                  load       = Promise.withResolvers();

            store.isLoaded = false;
            store.load     = () => load.promise;

            const route = controller.onExamplesRoute({itemId: 'grid'}, {search: 'find=drag&catalogMode=dist_esm'});

            expect(view.findQuery).toBe('drag');
            expect(view.catalogMode).toBe('dist_esm');

            value ? controller.onFindFieldChange({value}) : controller.clearFind();
            store.isLoaded = true;
            load.resolve();
            await route;

            expect(view.findQuery).toBe(value);
            expect(controller.getOpenRoute()).toBe('/examples/grid')
        })
    }

    test('an initial shared ESM selection renders ESM destinations on the group pages', () => {
        const view = createView(catalog, 'dist_esm');

        function hrefs(node) {
            return [node.href, ...(node.cn || []).flatMap(hrefs)].filter(Boolean)
        }

        expect(hrefs(view.getGroupPage('multi-window').getList().vdom)).toContain('https://neomjs.com/dist/esm/apps/workstation/index.html');
        expect(hrefs(view.getGroupPage('grid-table').getList().vdom)).toContain('https://neomjs.com/dist/esm/examples/grid/treeBigData/index.html')
    });

    for (const mode of ['dist_prod', 'dist_esm']) {
        test(`an initial ${mode} selection renders a group's items once`, () => {
            const view  = createView(catalog, mode),
                  list  = view.getGroupPage('grid-table').getList(),
                  items = list.getVdomRoot().cn,
                  count = expectedPage('grid-table', mode).cards.length;

            expect(list.store.getCount()).toBe(count);
            expect(items).toHaveLength(count);
            expect(new Set(items.map(item => item.id)).size).toBe(count)
        })
    }

    test('publishes the groups with a covered member from one definition source, each counting its home records', () => {
        const view       = createView(),
              groupStore = view.getGroupStore(),
              published  = view.getCatalogStore().items.filter(record => Example.publishes(record, 'dist_prod'));

        // Timeline was retired and its example moved to Grid & Table + Scheduler; Trees publishes via alsoIn; every other group has a card or a tile
        expect(groupStore.items.map(group => group.route)).toEqual(publishedRoutes);
        expect(view.getGroupPages().map(page => page.family)).toEqual(groupStore.items.map(group => group.family));
        expect(view.getCatalogStore().getCount()).toBe(recordCount);

        // every example counts once, in its home group: the counts add up to the records that publish, tiles included
        expect(groupStore.items.reduce((sum, group) => sum + group.count, 0)).toBe(published.length);
        expect(published).toHaveLength(publishedCount);
        expect(Object.fromEntries(groupStore.items.map(group => [group.family, [group.count, group.crossCount]]))).toEqual(groupCounts);

        expect(groupStore.get('apps').band).toBeNull();
        expect(groupStore.get('forms').tileHeading).toBe('Field types');

        // a group lists its home records and the records whose alsoIn names it: the cards in catalog order, the tiles by name
        groupStore.items.forEach(({family}) => {
            const {cards, tiles} = expectedPage(family);

            expect(pageIds(view, family), family).toEqual(cards);
            expect(tileIds(view, family), family).toEqual(tiles)
        });
        // the curated places: Apps leads with the workstation Multi-Window lends it, Forms & Fields with the form app, and
        // the form layout lent by Containers & Layouts sits among the field tiles
        expect(pageIds(view, 'apps')[0]).toBe('workstation');
        expect(pageIds(view, 'forms')[0]).toBe('form-app');
        expect(tileIds(view, 'forms')).toContain('layout-form');

        // every card and tile of every page has its image; the catalog keeps the records that wait for one
        view.getGroupPages().forEach(page => page.getLists().forEach(list => list.store.forEach(record => expect(record.image, record.id).toBeTruthy())));
        expect(view.getCatalogStore().items.filter(record => !record.image)).toHaveLength(uncoveredCount);
        expect(view.getCatalogStore().items.filter(record => record.image && !Example.publishes(record, 'dist_prod')).map(record => record.id))
            .toEqual([]);
        expect(view.getGroupPage('grid-table').getList().store.getSource()).toBe(view.getCatalogStore());
        expect(view.getGroupPage('grid-table').getList().store.model).toBe(view.getCatalogStore().model)
    });

    test('a component record is a tile: it counts as a live example, and its page\'s tileCount follows the build', () => {
        // the clock's tile cannot open in the ESM build, and here no card of the group can open in Dev mode, so Dev mode
        // shows tiles alone
        const records = structuredClone(catalog).map(record =>
                  record.id === 'clock' ? {...record, hiddenIn: ['dist_esm']} :
                  Example.belongsTo(record, 'components') && record.kind !== 'component' ? {...record, hiddenIn: ['devmode']} : record
              ),
              view    = createView(records),
              group   = () => view.getGroupStore().get('components'),
              page    = view.getGroupPage('components'),
              heading = reference => page.down({reference}),
              count   = mode => records.filter(record => record.family === 'components' && Example.publishes(record, mode)).length,
              shown   = mode => expectedPage('components', mode, records);

        expect(view.getCatalogStore().get('liquid-glass').kind).toBe('demonstration');
        expect(view.getCatalogStore().get('clock').kind).toBe('component');
        expect([group().count, group().tileCount]).toEqual([count('dist_prod'), shown('dist_prod').tiles.length]);

        // the cards show under "Demonstrations", the tiles by name under the default tile heading
        expect(pageIds(view, 'components')).toEqual(shown('dist_prod').cards);
        expect(tileIds(view, 'components')).toEqual(shown('dist_prod').tiles);
        expect([heading('cards-heading').hidden, heading('tiles-heading').hidden, heading('tiles-heading').text]).toEqual([false, false, 'Components']);
        expect(heading('jump-tiles').text).toBe('Jump to Components');

        // the same rule publishes a tile and a card: a build that cannot open the tile drops it from both counts
        view.getController().onSelectBuild({id: 'dist_esm'});
        expect(count('dist_esm')).toBe(count('dist_prod') - 1);
        expect([group().count, group().tileCount]).toEqual([count('dist_esm'), shown('dist_esm').tiles.length]);
        expect(tileIds(view, 'components')).not.toContain('clock');

        // a page that shows one kind heads neither
        view.getController().onSelectBuild({id: 'devmode'});
        expect([group().count, group().tileCount]).toEqual([count('devmode'), shown('devmode').tiles.length]);
        expect(pageIds(view, 'components')).toEqual([]);
        expect([heading('cards-heading').hidden, heading('tiles-heading').hidden]).toEqual([true, true])
    });

    test('the overview counts the published examples into its headline and renders the featured Start here list', () => {
        const view     = createView(),
              overview = view.getOverview(),
              intro    = overview.down({reference: 'overview-intro'}),
              list     = overview.getList();

        expect(intro.vdom.cn[0].text).toBe(`${publishedCount} live examples in ${groupCount} groups`);
        expect(overview.down({reference: 'overview-index-heading'}).vdom.cn[0].text).toBe(`All ${groupCount} groups`);
        expect(list.leadCard).toBe(true);
        expect(list.showGroup).toBe(true);
        expect(list.store.items.map(record => record.id)).toEqual(startHereIds);

        // the action opens its record in the selected build
        expect(overview.down({reference: 'overview-action-gallery-book'}).url).toBe('https://neomjs.com/dist/production/examples/component/galleryBook/index.html?edition=engine-14-3');
        view.getController().onSelectBuild({id: 'dist_esm'});
        expect(overview.down({reference: 'overview-action-gallery-book'}).url).toBe('https://neomjs.com/dist/esm/examples/component/galleryBook/index.html?edition=engine-14-3')
    });

    test('the hoisted group index links the groups above the bands plus every band with its count, and marks the open destination', async () => {
        const view  = createView(),
              index = view.getGroupIndex(),
              mobIx = view.getOverview().down({reference: 'overview-group-index'}),
              sheet = view.getSheet(),
              links = component => component.vdom.cn.flatMap(node =>
                  (node.tag === 'section' ? node.cn[1].cn : node.tag === 'ul' ? node.cn : []).map(item => item.cn[0])
              );

        expect(mobIx.presentation).toBe('overview');
        expect(mobIx.vdom.cn.filter(node => node.tag === 'section').map(band => band.cn[0].text))
            .toEqual(['Data views', 'Planning', 'Layout', 'Components', 'Platform']);
        expect(links(mobIx).map(link => link.href)).toEqual(publishedRoutes.map(route => '#' + route));
        // a group's number is what its page shows: its own examples and the ones other groups lend it
        expect(links(mobIx).map(link => link.cn[2].text))
            .toEqual(Object.values(groupCounts).map(([count, crossCount]) => String(count + crossCount)));
        expect(links(mobIx).find(link => link.href === '#/examples/drag-drop')['aria-label'])
            .toBe(`Drag & Drop, ${ExampleGroup.countLabel({count: groupCounts['drag-drop'][0], crossCount: groupCounts['drag-drop'][1]})}`);
        expect(links(mobIx).some(link => link['aria-label'].includes('from other groups'))).toBe(false);
        expect(links(mobIx).every(link => link['aria-current'] === null)).toBe(true);
        expect(mobIx.vdom.cn[0].removeDom).toBe(true);
        // the all-examples link, the unbanded list, one section per band, and the line that says why the numbers add up
        // to more than the published total
        expect(mobIx.vdom.cn.map(node => node.tag)).toEqual(['a', 'ul', 'section', 'section', 'section', 'section', 'section', 'p']);
        expect(mobIx.vdom.cn.at(-1).removeDom).toBe(false);
        expect(mobIx.vdom.cn.at(-1).text).toBe(`${publishedCount} examples in all. Some appear in more than one group.`);

        expect(index.presentation).toBe('list');
        expect(index.vdom.cn[0].removeDom).toBe(false);
        expect(index.vdom.cn[0]['aria-current']).toBe('page');

        await view.getController().onExamplesRoute({itemId: 'drag-drop'});
        expect(index.vdom.cn[0]['aria-current']).toBeNull();
        expect(links(index).filter(link => link['aria-current'] === 'page').map(link => link.href)).toEqual(['#/examples/drag-drop']);
        expect(sheet.presentation).toBe('sheet');
        expect(sheet.vdom.cn[0].removeDom).toBe(false);
        expect(links(sheet).filter(link => link['aria-current'] === 'page').map(link => link.href)).toEqual(['#/examples/drag-drop']);
        expect(ExampleGroup.countLabel({count: 0, crossCount: 2})).toBe('2 live examples');
        expect(ExampleGroup.countLabel({count: 1, crossCount: 0})).toBe('1 live example');
        expect(ExampleGroup.countLabel({count: 4, crossCount: 4})).toBe('8 live examples');
        expect(ExampleGroup.countText({count: 0, crossCount: 2})).toBe('2');
        expect(ExampleGroup.hiddenTilesLabel({hiddenTileCount: 2, tileCount: 25}, 'phone')).toBe('2 more run only on desktop');
        expect(ExampleGroup.hiddenTilesLabel({hiddenTileCount: 1, tileCount: 0}, 'phone')).toBe('1 runs only on desktop');
        expect(ExampleGroup.hiddenTilesLabel({hiddenTileCount: 1, tileCount: 3}, 'desktop')).toBe('1 more is phone-ready')
    });

    test('the hoisted crumb button opens and closes the sheet and syncs with routes', async () => {
        const view   = createView(),
              button = view.getGroupButton(),
              crumb  = view.getCrumb(),
              home   = view.down({reference: 'crumb-home'}),
              sheet  = view.getSheet();

        expect(crumb.hidden).toBe(false);
        expect(home.hidden).toBe(true);
        expect(button.text).toBe(`All ${groupCount} groups`);

        await view.getController().onExamplesRoute({itemId: 'grid'});
        expect(crumb.hidden).toBe(false);
        expect(home.hidden).toBe(false);
        expect(button.text).toBe('Grid & Table');
        expect(sheet.hidden).toBe(true);
        expect(button.getVdomRoot()['aria-expanded']).toBe(false);
        expect(button.getVdomRoot()['aria-controls']).toBe(sheet.id);

        view.sheetOpen = true;
        expect(sheet.hidden).toBe(false);
        expect(button.getVdomRoot()['aria-expanded']).toBe(true);

        view.onSheetKeyDown({key: 'Escape'});
        expect(view.sheetOpen).toBe(false);
        expect(sheet.hidden).toBe(true);

        view.sheetOpen = true;
        view.onSheetClick({path: [{tagName: 'span'}, {tagName: 'a'}]});
        expect(view.sheetOpen).toBe(false)
    });

    test('the desktop control is the upright index beside the stage, with the open group marked', async () => {
        const view  = createView(),
              index = view.getGroupIndex();

        await view.getController().onExamplesRoute({itemId: 'grid'});
        expect(index.presentation).toBe('list');
        expect(index.hidden).toBe(false);
        expect(index.vdom.cn.find(node => node.tag === 'section').cn[1].cn[0].cn[0]['aria-current']).toBe('page');
        expect(view.getGroupButton().badgeText).toBeFalsy()
    });

    test('the side nav is one Tab stop, its walk asks for the route, and ArrowRight asks for the open page\'s cards', async () => {
        const view                   = createView(),
              controller             = view.getController(),
              index                  = view.getGroupIndex(),
              sheet                  = view.getSheet(),
              [first, second, third] = index.store.items.slice(-3),
              linkId                 = family => `${index.id}__${family}`,
              tabStops               = component => component.vdom.cn.flatMap(node => node.tag === 'a' ? [node] :
                  (node.tag === 'section' ? node.cn[1].cn : node.tag === 'ul' ? node.cn : []).map(item => item.cn[0])
              ).filter(link => link.tabIndex !== -1).map(link => link.href),
              originalMain           = Neo.Main,
              cards                  = [],
              routes                 = [];

        // A walk step: the key goes down on one link and comes up on the link focus rests on
        const step = (from, to, key='ArrowDown') => {
            index.onKeyDown({key, target: {id: linkId(from)}});
            index.onKeyUp(  {key, target: {id: linkId(to)}})
        };

        Neo.Main = {...originalMain, setRoute: data => routes.push(data)};
        controller.focusCards = () => cards.push(controller.getOpenRoute());

        try {
            expect(tabStops(index)).toEqual(['#/examples']);
            await controller.onExamplesRoute({itemId: first.route.slice('/examples/'.length)});
            expect(tabStops(index)).toEqual(['#' + first.route]);
            expect(tabStops(sheet)).toHaveLength(sheet.store.getCount() + 1);

            step(first.family, first.family, 'ArrowUp');
            expect(routes, 'a key that moved nothing takes no step').toEqual([]);

            step(first.family, second.family);
            step(second.family, third.family, 'End');
            expect(routes).toEqual([
                {replace: false, value: second.route, windowId: 1},
                {replace: true,  value: third.route,  windowId: 1}
            ]);

            index.onFocusLeave({});
            step(first.family, second.family);
            expect(routes.at(-1).replace, 'focus leaving the index ends the walk').toBe(false);

            index.onKeyDown({key: 'ArrowRight', target: {id: linkId(first.family)}});
            expect(cards).toEqual([first.route]);

            index.onKeyDown({key: 'ArrowRight', target: {id: linkId(third.family)}});
            expect(routes.at(-1)).toEqual({replace: true, value: third.route, windowId: 1});
            expect(cards, 'a page the route has not opened yet takes no focus').toEqual([first.route]);

            await controller.onExamplesRoute({itemId: third.route.slice('/examples/'.length)});
            expect(cards).toEqual([first.route, third.route])
        } finally {
            Neo.Main = originalMain
        }
    });

    test('history Back moves focus to the open destination link when focus rests in the side nav, and leaves outside focus untouched (#22120)', async () => {
        const view              = createView(),
              controller        = view.getController(),
              index             = view.getGroupIndex(),
              [first, second]   = index.store.items.slice(-2),
              linkId            = family => `${index.id}__${family}`,
              originalMain      = Neo.Main,
              originalNavigator = Neo.main?.addon?.Navigator,
              navigated         = [],
              routes            = [];

        Neo.ns('Neo.main.addon', true);
        Neo.Main                 = {...originalMain, setRoute: data => routes.push(data)};
        Neo.main.addon.Navigator = {
            navigateTo : data => navigated.push(data),
            subscribe  : () => {},
            unsubscribe: () => {}
        };

        try {
            index.mounted = true;
            await controller.onExamplesRoute({itemId: first.route.slice('/examples/'.length)});
            navigated.length = 0;

            index.containsFocus = true;
            index.onKeyDown({key: 'ArrowDown', target: {id: linkId(first.family)}});
            index.onKeyUp(  {key: 'ArrowDown', target: {id: linkId(second.family)}});
            expect(index.walking).toBe(true);
            expect(routes).toEqual([{replace: false, value: second.route, windowId: 1}]);

            await controller.onExamplesRoute({itemId: second.route.slice('/examples/'.length)});
            expect(navigated, 'a route the walk itself asked for does not overwrite live walk focus').toEqual([]);
            expect(index.walking).toBe(true);

            // History Back returns to `first` without `walk`: focus realigns to `first`'s link and ends the prior walk
            await controller.onExamplesRoute({itemId: first.route.slice('/examples/'.length)});
            expect(index.walking).toBe(false);
            expect(navigated).toEqual([{
                data      : index.navigator,
                fromTarget: index.id,
                target    : linkId(first.family),
                windowId  : 1
            }]);

            // History Back / Forward while focus sits outside the side nav leaves focus untouched
            index.containsFocus = false;
            await controller.onExamplesRoute({itemId: second.route.slice('/examples/'.length)});
            expect(navigated).toHaveLength(1)
        } finally {
            Neo.Main = originalMain;
            if (originalNavigator) {
                Neo.main.addon.Navigator = originalNavigator
            } else {
                delete Neo.main.addon.Navigator
            }
        }
    });

    test('resolves group routes and all legacy modes', async () => {
        // without its form layout tile, Containers & Layouts is a defined group with no card or tile
        const view       = createView(catalog.filter(record => record.family !== 'layouts')),
              controller = view.getController();

        await controller.onExamplesRoute();
        expect(openCard(view)).toBe('overview');

        for (const mode of view.buildModes) {
            await controller.onExamplesRoute({itemId: mode.id});
            expect(openCard(view)).toBe('overview');
            expect(view.catalogMode).toBe(mode.id);
            expect(view.getGroupPage('grid-table').getList().catalogMode).toBe(mode.id)
        }

        // The loop above ends in Dev mode. Every group path defined on dev before the groups became data still
        // resolves in production.
        await controller.onExamplesRoute({itemId: 'dist_prod'});

        for (const [itemId, family] of [['grid', 'grid-table'], ['forms', 'forms'], ['multi-window', 'multi-window'], ['calendar', 'calendar'], ['components', 'components'], ['state', 'state']]) {
            await controller.onExamplesRoute({itemId});
            expect(openCard(view), itemId).toBe(family)
        }

        // a defined group without a cover has no page yet, and an unknown one none at all: both show the overview
        await controller.onExamplesRoute({itemId: 'layouts'});
        expect(openCard(view)).toBe('overview');
        await controller.onExamplesRoute({itemId: 'gantt'});
        expect(openCard(view)).toBe('gantt');
        await controller.onExamplesRoute({itemId: 'drag-drop'});
        expect(openCard(view)).toBe('drag-drop');
        await controller.onExamplesRoute({itemId: 'unknown'});
        expect(openCard(view)).toBe('overview')
    });

    test('concurrent initial routes share one load and only the latest route settles', async () => {
        const view       = createView([]),
              store      = view.getCatalogStore(),
              controller = view.getController();
        let complete, calls = 0;

        store.isLoaded = false;
        store.load = () => {
            calls++;
            return new Promise(resolve => {complete = resolve})
        };

        const first  = controller.onExamplesRoute({itemId: 'grid'}),
              latest = controller.onExamplesRoute({itemId: 'dist_esm'});
        expect(calls).toBe(1);
        store.add(structuredClone(catalog));
        store.isLoaded = true;
        store.fire('load');
        complete();
        await Promise.all([first, latest]);

        expect(openCard(view)).toBe('overview');
        expect(view.catalogMode).toBe('dist_esm');
        expect(view.getGroupPage('grid-table').getList().catalogMode).toBe('dist_esm')
    });

    test('a newly published group needs no additional page or controller entry', () => {
        // without its form layout tile, Containers & Layouts publishes through the test record alone
        const view = createView([...catalog.filter(record => record.family !== 'layouts'), {
                  ...catalog[0], id: 'test-layouts-example', family: 'layouts', alsoIn: [], featured: false,
                  feature: 'A layout container', lookFor: 'Inspect it.'
              }]);

        expect(view.getGroupStore().items.map(group => group.route)).toEqual(publishedRoutes);
        expect(pageIds(view, 'layouts')).toEqual(['test-layouts-example']);
        expect(view.getGroupStore().get('layouts').iconCls).toBe(view.familyDefinitions.find(item => item.family === 'layouts').iconCls)
    });

    test('the build publishes the search routes of exactly the groups the section shows', async () => {
        const cover = catalog.find(record => record.image).image,
              rows  = [
                  ...catalog,
                  {...catalog[0], id: 'test-state-hidden',     family: 'state',      featured: false, image: cover, hidden: true},
                  {...catalog[0], id: 'test-gantt-hidden',     family: 'gantt',      featured: false, image: cover, hidden: true},
                  {...catalog[0], id: 'test-board-waiting',    family: 'board',      featured: false, image: null},
                  {...catalog[0], id: 'test-components-shown', family: 'components', featured: false, image: cover}
              ],
              folder = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-example-families-'));

        // a catalog folder whose one group file holds every row
        fs.writeFileSync(path.join(folder, 'index.json'), JSON.stringify(['rows']));
        fs.writeFileSync(path.join(folder, 'rows.json'), JSON.stringify(rows));

        // The same rows through both readers of `familyDefinitions`: the build parses the section's source file
        const published = await getPublishedExampleFamilies({examplesDir: folder}),
              view      = createView(rows);

        fs.rmSync(folder, {force: true, recursive: true});

        expect(published.map(family => family.route)).toEqual(view.getGroupStore().items.map(group => group.route));
        expect(published.map(family => family.route)).toEqual(publishedRoutes);
        // the build lists a group's records in catalog order; its page shows the cards, then the tiles by name
        published.forEach(family => {
            expect(family.records.map(record => record.id).sort(), family.route).toEqual([...pageIds(view, family.family), ...tileIds(view, family.family)].sort())
        })
    });

    test("the What's new group derives its members from the newest release line, and no example names it by hand", async () => {
        const rows = [
            {id: 'newer', name: 'Newer', family: 'charts', since: '14.3.0', image: 'a.png', urls: {dist_prod: 'examples/a/index.html'}},
            {id: 'unreleased', name: 'Unreleased', family: 'apps', image: 'b.png', urls: {dist_prod: 'examples/b/index.html'}},
            {id: 'patch', name: 'Patch', family: 'apps', since: '14.3.1', image: 'c.png', urls: {dist_prod: 'examples/c/index.html'}},
            {id: 'older', name: 'Older', family: 'lists', since: '14.2.0', image: 'd.png', urls: {dist_prod: 'examples/d/index.html'}},
            {id: 'book', name: 'Book', family: 'lists', since: '14.2.0', image: 'e.png', urls: {dist_prod: 'examples/e/index.html'}, alsoIn: [whatsNewFamily]},
            {id: 'flagship', name: 'Flagship', family: 'charts', since: '14.3.0', featured: true, image: 'f.png', urls: {dist_prod: 'examples/f/index.html'}}
        ],
              derived = withWhatsNewMembership(structuredClone(rows));

        // the newest line and the unreleased records derive; `14.3.1` joins `14.3.0`; the book keeps its hand-written entry
        expect(derived.find(row => row.id === 'newer').alsoIn).toEqual([whatsNewFamily]);
        expect(derived.find(row => row.id === 'unreleased').alsoIn).toEqual([whatsNewFamily]);
        expect(derived.find(row => row.id === 'patch').alsoIn).toEqual([whatsNewFamily]);
        expect(derived.find(row => row.id === 'older').alsoIn).toBeUndefined();
        expect(derived.find(row => row.id === 'book').alsoIn).toEqual([whatsNewFamily]);
        // the input stays untouched
        expect(rows.find(row => row.id === 'newer').alsoIn).toBeUndefined();

        // a catalog without any `since` derives no member: the group is the book alone
        const timeless = withWhatsNewMembership([
            {id: 'book', family: 'lists', image: 'e.png', urls: {dist_prod: 'examples/e/index.html'}, alsoIn: [whatsNewFamily]},
            {id: 'plain', family: 'apps', image: 'b.png', urls: {dist_prod: 'examples/b/index.html'}}
        ]);
        expect(timeless.find(row => row.id === 'book').alsoIn).toEqual([whatsNewFamily]);
        expect(timeless.find(row => row.id === 'plain').alsoIn).toBeUndefined();

        const view = createView(derived);

        expect(derived.find(row => row.id === 'flagship').alsoIn).toEqual([whatsNewFamily]);
        expect(view.getGroupStore().get(whatsNewFamily)).toMatchObject({count: 0, crossCount: 5});
        expect(pageIds(view, whatsNewFamily)).toEqual(['newer', 'unreleased', 'patch', 'book', 'flagship']);
        expect(view.getGroupPage(whatsNewFamily)).toBeTruthy();

        // the published address of the 3 Dec preview keeps opening the group
        await view.getController().onExamplesRoute({itemId: 'new-in-preview-01'});
        expect(openCard(view)).toBe(whatsNewFamily);

        // the alias keeps the raw page query: the old address with a device filter opens the group and keeps the filter
        await view.getController().onExamplesRoute({itemId: 'new-in-preview-01'}, {search: 'env=phone'});
        expect(openCard(view)).toBe(whatsNewFamily);
        expect(view.environmentFilter).toBe('phone');
        expect(view.getController().environmentFilterSource).toBe('url')
    });

    test("the What's new page names the newest release line, and every other group keeps its sentence", () => {
        const definitions = ExamplesMainContainer.config.familyDefinitions,
              sentence    = family => definitions.find(definition => definition.family === family).sentence,
              line        = (view, family) => view.getGroupPage(family).down({reference: 'group-heading'}).vdom.cn[1].text,
              row         = (id, since, config) => ({
                  id, name: id, family: 'charts', image: `${id}.png`, urls: {dist_prod: `examples/${id}/index.html`}, ...(since && {since}), ...config
              }),
              lent        = {family: 'lists', alsoIn: [whatsNewFamily]};

        for (const [name, rows, expected] of [
            ['released members',              [row('a', '14.3.0'), row('b', '14.2.0')],                        '1 live example · Added in Neo.mjs 14.3'],
            ['an older record lent by hand',  [row('a', '14.3.0'), row('b', '14.2.0', lent)],                  '2 live examples · Added in Neo.mjs 14.3'],
            ['a member no release holds yet', [row('a', '14.3.0'), row('b')],                                  '2 live examples · Added in Neo.mjs 14.3 and since'],
            ['one this build cannot open',    [row('a', '14.3.0'), row('b', null, {hiddenIn: ['dist_prod']})], '1 live example · Added in Neo.mjs 14.3'],
            ['a patch release',               [row('a', '14.3.0'), row('b', '14.3.1')],                        '2 live examples · Added in Neo.mjs 14.3'],
            ['a two-digit minor',             [row('a', '14.9.0'), row('b', '14.10.0')],                       '1 live example · Added in Neo.mjs 14.10'],
            ['a catalog without `since`',     [row('a'), row('b', null, lent)],                                `1 live example · ${sentence(whatsNewFamily)}`]
        ]) {
            const view = createView(ExampleCatalog.published(rows));

            expect(line(view, whatsNewFamily), name).toBe(expected);
            expect(line(view, 'charts'), name).toContain(` · ${sentence('charts')}`);
            view.destroy()
        }

        exampleView = null
    });

    test("the search index publishes the derived members of the What's new group from the shared rule", async () => {
        const options = {examplesDir: path.join(repoRoot, EXAMPLES_DIR),
                familyDefinitions: ExamplesMainContainer.config.familyDefinitions},
              group     = async () => (await getPublishedExampleFamilies(options)).find(item => item.family === whatsNewFamily),
              line      = releaseLines(rawCatalog).at(-1),
              published = await group();

        expect(published).toBeTruthy();
        // the illustrated book leads and the unreleased demonstrations follow; nothing from an older line joins
        expect(published.records.map(row => row.id)).toContain('gallery-book');
        expect(published.records.map(row => row.id)).toContain('mended-year');
        expect(published.records.map(row => row.id)).not.toContain('finance');
        published.records.forEach(row => {
            expect(!row.since || exampleReleaseLine(row.since) === line || row.id === 'gallery-book', row.id).toBe(true)
        })
    });

    for (const [name, images, published] of [
        ['a group whose records have no cover gets no entry and no page', [null], false],
        ['the first covered record publishes its group, and a record without a cover stays off its page', ['devmode/workstation-13-2.jpg', null], true]
    ]) {
        test(name, () => {
            const records = images.map((image, index) => ({
                      ...catalog[0], id: 'test-layouts-' + index, family: 'layouts', alsoIn: [], featured: false,
                      feature: 'A layout container', lookFor: 'Inspect it.', image
                  })),
                  // without its form layout tile, Containers & Layouts holds only the test records
                  view = createView([...catalog.filter(record => record.family !== 'layouts'), ...records]);

            records.forEach(record => {
                expect(view.getCatalogStore().get(record.id).family).toBe('layouts');
                expect(Example.publishes(view.getCatalogStore().get(record.id), 'dist_prod')).toBe(!!record.image)
            });

            expect(view.getGroupStore().items.map(group => group.route)).toEqual(
                published ? publishedRoutes : publishedRoutes.filter(route => route !== '/examples/layouts')
            );
            expect(!!view.getGroupPage('layouts')).toBe(published);
            published && expect(pageIds(view, 'layouts')).toEqual(['test-layouts-0'])
        })
    }

    test('an arriving catalog populates the group pages and withdraws an empty group', () => {
        const view = createView([]), store = view.getCatalogStore();

        expect(view.getGroupStore().getCount()).toBe(0);
        expect(view.getGroupPages()).toHaveLength(0);
        store.add(structuredClone(catalog));
        store.fire('load');
        expect(view.getGroupStore().items.map(group => group.route)).toEqual(publishedRoutes);
        expect(pageIds(view, 'grid-table')).toEqual(expectedPage('grid-table').cards);
        expect(tileIds(view, 'forms')).toEqual(expectedPage('forms').tiles);

        store.remove(store.items.filter(record => Example.belongsTo(record, 'grid-table')));
        store.fire('load');
        // Trees lends the tree grids from Grid & Table through alsoIn and keeps its own file explorer when they go
        expect(view.getGroupStore().items.map(group => group.route)).toEqual(
            publishedRoutes.filter(route => route !== '/examples/grid')
        );
        expect(view.getGroupPage('grid-table')).toBeNull();
        expect(pageIds(view, 'tree')).toEqual(['file-explorer'])
    });

    test('a record with alsoIn shows once in each of its groups and counts once, in its home group', () => {
        const view = createView(),
              lent = catalog.filter(record => record.alsoIn?.length && Example.publishes(record, 'dist_prod'));

        expect(lent.length).toBeGreaterThan(0);
        lent.forEach(record => [record.family, ...record.alsoIn].forEach(family => {
            expect([...pageIds(view, family), ...tileIds(view, family)].filter(id => id === record.id), `${record.id} on ${family}`).toHaveLength(1)
        }));
        // it counts once, in its home group: the home counts add up to the records that publish
        expect(view.getGroupStore().items.reduce((sum, group) => sum + group.count, 0)).toBe(publishedCount);
        // the paging toolbar reaches Buttons through the grid that runs it on the simulated server
        expect(pageIds(view, 'buttons')).toContain('grid-server-side');
        expect(view.getCatalogStore().items.filter(record => record.id === 'dialog-drag-drop')).toHaveLength(1);
        expect(view.getCatalogStore().getCount()).toBe(recordCount)
    });

    for (const mode of ['dist_prod', 'dist_esm', 'dist_dev', 'devmode']) {
        test(`the ${mode} build publishes the groups with a card it can open`, () => {
            const view = createView(catalog, mode);

            // Dev mode hides liquid-glass, but More components keeps its tiles
            expect(view.getGroupStore().items.map(group => group.route)).toEqual(publishedRoutes)
        })
    }

    test('a build selection republishes the groups, and an open group that loses its cards shows the overview until it publishes again', async () => {
        const view       = createView(devmodeEmptiesComponents()),
              controller = view.getController();

        await controller.onExamplesRoute({itemId: 'components'});
        expect(openCard(view)).toBe('components');

        controller.onSelectBuild({id: 'devmode'});
        expect(view.getGroupStore().items.map(group => group.route)).not.toContain('/examples/components');
        expect(view.getGroupPage('components')).toBeNull();
        expect(openCard(view)).toBe('overview');
        // the overview's headline follows the build: Dev mode opens none of the More components records
        expect(view.down({reference: 'overview-intro'}).vdom.cn[0].text)
            .toBe(`${publishedCount - groupCounts.components[0] - groupCounts.components[1]} live examples in ${groupCount - 1} groups`);

        // the route still names the group: its page returns with its cards
        controller.onSelectBuild({id: 'dist_prod'});
        expect(view.getGroupStore().items.map(group => group.route)).toEqual(publishedRoutes);
        expect(openCard(view)).toBe('components');
        expect(pageIds(view, 'components')).toEqual(expectedPage('components').cards)
    });

    test('an open page stays open when a build switch removes or adds another page', async () => {
        const view       = createView(devmodeEmptiesComponents()),
              controller = view.getController(),
              stage      = view.getStage();

        await controller.onExamplesRoute({itemId: 'multi-window'});
        expect(openCard(view)).toBe('multi-window');
        expect(view.getSidebarFindField().placeholderText).toBe(`Search ${publishedCount} examples…  /`);
        expect(view.getMobileFindField().placeholderText).toBe(`Search ${publishedCount} examples…  /`);
        expect(view.getGroupIndex().vdom.cn[0]['aria-label']).toBe(`Start here, ${startHereIds.length} live examples`);
        expect(view.getGroupIndex().vdom.cn[0].cn[1].text).toBe('Start here');
        expect(view.getGroupIndex().vdom.cn[0].cn[2].text).toBe(String(startHereIds.length));

        // Dev mode removes More components, a page created before Multi-Window
        controller.onSelectBuild({id: 'devmode'});
        expect(openCard(view)).toBe('multi-window');

        // Production adds it again, before the open page
        controller.onSelectBuild({id: 'dist_prod'});
        expect(openCard(view)).toBe('multi-window');
        expect(stage.layout.activeIndex).toBe(stage.indexOf(view.getGroupPage('multi-window')))
    });

    test('findQuery filters published records across titles, captions, group titles and keywords, updates GroupIndex matchCounts, and restores the open page on clear', async () => {
        const view          = createView(),
              controller    = view.getController(),
              stage         = view.getStage(),
              searchResults = view.getSearchResults(),
              matchedIds    = () => searchResults.getGroupsContainer().items.flatMap(group =>
                  group.items.filter(item => item instanceof ExamplesList).flatMap(list => list.store.items.map(r => r.id))
              );

        await controller.onExamplesRoute({itemId: 'multi-window'});
        expect(openCard(view)).toBe('multi-window');
        expect(view.getSidebarFindField().placeholderText).toBe(`Search ${publishedCount} examples…  /`);
        expect(view.getMobileFindField().placeholderText).toBe(`Search ${publishedCount} examples…  /`);
        expect(view.getGroupIndex().vdom.cn[0]['aria-label']).toBe(`Start here, ${startHereIds.length} live examples`);
        expect(view.getGroupIndex().vdom.cn[0].cn[1].text).toBe('Start here');
        expect(view.getGroupIndex().vdom.cn[0].cn[2].text).toBe(String(startHereIds.length));

        controller.onFindFieldChange({value: 'drag'});
        expect(stage.items[stage.layout.activeIndex]).toBe(searchResults);
        expect(view.getSidebarFindField().value).toBe('drag');
        expect(view.getMobileFindField().value).toBe('drag');

        const dragIds = matchedIds();
        expect(dragIds).toEqual(expect.arrayContaining([
            'board-basic', 'board-swimlanes', 'board-big-data', 'board-multi-select', 'board-columns',
            'dialog-drag-drop', 'workstation', 'webdesktop'
        ]));
        expect(dragIds).not.toContain('multi-window-drag-drop');
        // a pane popped out by its action is not a drag, so it no longer answers "drag" through the group's title
        expect(dragIds).not.toContain('dock-tear-out');

        // every group counts its matching records at home and those lent to it, a group without a match at zero
        const counts = view.getStateProvider().getData('matchCounts'),
              drag   = expectedMatchCounts('drag'),
              label  = (title, family) => {
                  const {total} = drag.get(family);
                  return `${title}, ${total === 1 ? '1 matching example' : `${total} matching examples`}`
              };
        expect(counts).toBeInstanceOf(Map);
        expect(counts).toEqual(drag);

        const indexVdom = view.getGroupIndex().vdom,
              findEntry = (node, id) => node.id === id ? node : (node.cn || []).map(c => findEntry(c, id)).find(Boolean),
              startRow  = indexVdom.cn[0],
              dragStart = expectedMatches('drag').filter(record => record.featured).length,
              dragEntry = findEntry(indexVdom, `${view.getGroupIndex().id}__drag-drop`),
              calEntry  = findEntry(indexVdom, `${view.getGroupIndex().id}__calendar`);

        expect(startRow['aria-label']).toBe(`Start here, ${dragStart === 1 ? '1 matching example' : `${dragStart} matching examples`}`);
        expect(startRow.cn[2].text).toBe(String(dragStart));
        expect(dragEntry['aria-label']).toBe(label('Drag & Drop', 'drag-drop'));
        expect(dragEntry.cn[2].text).toBe(String(drag.get('drag-drop').total));
        expect(calEntry['aria-label']).toBe(label('Calendar', 'calendar'));
        // the line under the list explains the catalog's sums; a filter shows matches, so it stays out
        expect(indexVdom.cn.at(-1).removeDom).toBe(true);

        controller.onFindFieldChange({value: 'date'});
        const dateIds = matchedIds();
        expect(dateIds).toEqual(expect.arrayContaining([
            'calendar', 'scheduler-basic', 'scheduler-big-data', 'gantt-basic', 'gantt-big-data', 'date-field', 'date-selector', 'field-with-prefix'
        ]));
        const formsGroup = searchResults.getGroupsContainer().items.find(group =>
            group.items[0].vdom.cn[0].href === '#/examples/forms'
        );
        // A group lists its matching cards before its matching tiles: the input masks card names a date mask
        const formsDate = splitKinds(expectedMatches('date').filter(record => record.family === 'forms'));
        expect(formsDate.cards).toContain('field-with-prefix');
        expect(formsGroup.items[1].tiles).toBe(false);
        expect(formsGroup.items[1].store.items.map(r => r.id)).toEqual(formsDate.cards);
        expect(formsGroup.items[2].tiles).toBe(true);
        expect(formsGroup.items[2].store.items.map(r => r.id)).toEqual(formsDate.tiles);

        controller.onFindFieldChange({value: 'liquid'});
        expect(matchedIds()).toEqual(['liquid-glass']);
        expect(view.getGroupIndex().vdom.cn[0].cn[2].text).toBe('0');
        expect(view.getGroupIndex().vdom.cn[0].cls).toContain('portal-examples-group-index-zero');
        controller.onSelectBuild({id: 'devmode'});
        expect(view.getSidebarFindField().placeholderText).toBe(`Search ${publishedCount - 1} examples…  /`);
        expect(matchedIds()).toEqual([]);
        const emptyState = searchResults.down({reference: 'search-empty'});
        expect(emptyState.className).toBe('Neo.component.EmptyState');
        expect(emptyState.hidden).toBe(false);
        expect(searchResults.down({reference: 'search-clear-button'}).hidden).toBe(true);
        expect(emptyState.text).toBe('No published examples match your query in the selected build.');
        expect(emptyState.description).toBe('Try a capability term such as drag, date, grid or dashboard, or press Escape to return.');
        expect(emptyState.actionText).toBe('Clear (Esc)');
        expect(emptyState.actionHandler).toBe('onClearFind');
        controller.onSelectBuild({id: 'dist_prod'});
        expect(searchResults.down({reference: 'search-clear-button'}).hidden).toBe(false);
        expect(view.getSidebarFindField().placeholderText).toBe(`Search ${publishedCount} examples…  /`);
        expect(matchedIds()).toEqual(['liquid-glass']);

        controller.onClearFind();
        expect(view.findQuery).toBe('');
        expect(view.getStateProvider().getData('matchCounts')).toBeNull();
        expect(view.getStateProvider().getData('featuredMatches')).toBeNull();
        expect(view.getGroupIndex().vdom.cn[0].cn[2].text).toBe(String(startHereIds.length));
        expect(searchResults.getGroupsContainer().items).toHaveLength(0);
        expect(openCard(view)).toBe('multi-window');
        expect(stage.layout.activeIndex).toBe(stage.indexOf(view.getGroupPage('multi-window')))
    });

    test('Example.tokenizeSearchText and matchesQuery normalize camelCase, comma numbers, alsoIn titles and keywords', () => {
        expect(Example.tokenizeSearchText('100,000 × 200 TreeGrid')).toEqual(['100000', '200', 'tree', 'grid']);

        const groupTitles = {'board': 'Task Board', 'drag-drop': 'Drag & Drop'},
              record      = {
                  name     : 'Sprint Board',
                  family   : 'board',
                  alsoIn   : ['drag-drop'],
                  component: 'Neo.board.Container',
                  feature  : 'Kanban cards',
                  lookFor  : 'Move a card',
                  keywords : ['swimlane']
              };

        expect(Example.matchesQuery(record, Example.tokenizeSearchText('drag'), groupTitles)).toBe(true);
        expect(Example.matchesQuery(record, Example.tokenizeSearchText('swim'), groupTitles)).toBe(true);
        expect(Example.matchesQuery(record, Example.tokenizeSearchText('board container'), groupTitles)).toBe(true);
        expect(Example.matchesQuery(record, Example.tokenizeSearchText('calendar'), groupTitles)).toBe(false)
    });

    test('a row step past a list\'s edge enters the page\'s next list, and one selection holds across a page\'s lists', async () => {
        const view           = createView(),
              controller     = view.getController(),
              page           = view.getGroupPage('forms'),
              [cards, tiles] = page.getLists(),
              selected       = list => list.selectionModel.items,
              itemOf         = (list, record) => list.getItemId(list.getRecordId(record)),
              firstOf        = list => itemOf(list, list.store.items[0]),
              lastOf         = list => itemOf(list, list.store.items.at(-1));

        // the step needs both kinds on the page
        expect(cards.store.getCount()).toBeGreaterThan(0);
        expect(tiles.store.getCount()).toBeGreaterThan(0);
        expect(controller.getPageLists(tiles.id)).toEqual([cards, tiles]);

        // no layout to measure here, so an entered list takes its first or last card in reading order
        [cards, tiles].forEach(list => {list.focus = () => {}});
        cards.selectionModel.select(lastOf(cards));

        // ArrowDown past the last demonstration row enters the tiles, and the card gives up its selection
        await controller.onListLeaveRow({direction: 1, left: 0, right: 320, source: cards.id});
        expect(selected(tiles)).toEqual([firstOf(tiles)]);
        expect(selected(cards)).toEqual([]);

        // ArrowUp past the first tile row returns to the demonstrations' last row
        await controller.onListLeaveRow({direction: -1, left: 0, right: 320, source: tiles.id});
        expect(selected(cards)).toEqual([lastOf(cards)]);
        expect(selected(tiles)).toEqual([]);

        // at the page's outer edges nothing moves
        await controller.onListLeaveRow({direction: -1, left: 0, right: 320, source: cards.id});
        expect(selected(cards)).toEqual([lastOf(cards)]);
        await controller.onListLeaveRow({direction: 1, left: 0, right: 320, source: tiles.id});
        expect(selected(tiles)).toEqual([]);

        // a pointer selection in the other list clears this one too
        tiles.selectionModel.select(lastOf(tiles));
        expect(selected(cards)).toEqual([]);
        expect(selected(tiles)).toEqual([lastOf(tiles)])
    });

    test('environmentFilter filters Overview, GroupPage, GroupIndex, SearchResults, URL share links, storage, and x-small defaults', async () => {
        const originalMain          = Neo.main,
              originalNeoMain       = Neo.Main,
              originalWindowConfigs = Neo.windowConfigs,
              storage               = new Map(),
              clipboard             = [];

        Neo.windowConfigs = {
            ...originalWindowConfigs,
            1: {
                routerMode: 'hash',
                url       : new URL('https://neomjs.com/apps/portal/index.html#/examples')
            }
        };

        Neo.main = {
            ...originalMain,
            DomAccess: {
                ...originalMain?.DomAccess,
                writeClipboardText: async ({text}) => {
                    clipboard.push(text);
                    return true
                }
            },
            addon: {
                ...originalMain?.addon,
                LocalStorage: {
                    ...originalMain?.addon?.LocalStorage,
                    readLocalStorageItem  : async ({key}) => ({key, value: storage.get(key) ?? null}),
                    updateLocalStorageItem: ({key, value}) => {storage.set(key, value)}
                }
            }
        };

        try {
            // One Forms tile runs only on desktop, so the page has a hidden tile to name whatever the catalog's flags say
            const records       = catalog.map(r => r.id === 'text-field' ? {...r, environments: ['Desktop']} : r),
                  view          = createView(records),
                  controller    = view.getController(),
                  overview      = view.getOverview(),
                  index         = view.getGroupIndex(),
                  searchResults = view.getSearchResults(),
                  published     = records.filter(r => Example.publishes(r, 'dist_prod')),
                  phone         = published.filter(r => Example.matchesEnvironment(r, 'phone')),
                  desktop       = published.filter(r => Example.matchesEnvironment(r, 'desktop')),
                  phoneGroups   = Object.keys(groupCounts).filter(f =>
                      published.some(r => Example.belongsTo(r, f) && Example.matchesEnvironment(r, 'phone'))
                  ),
                  desktopGroups    = Object.keys(groupCounts).filter(f =>
                      published.some(r => Example.belongsTo(r, f) && Example.matchesEnvironment(r, 'desktop'))
                  ),
                  zeroDesktopGroup = Object.keys(groupCounts).find(f => !desktopGroups.includes(f)),
                  matchedIds       = () => searchResults.getGroupsContainer().items.flatMap(group =>
                      group.items.filter(item => item instanceof ExamplesList).flatMap(list => list.store.items.map(r => r.id))
                  ),
                  findEntry        = (node, id) => node.id === id ? node : (node.cn || []).map(c => findEntry(c, id)).find(Boolean),
                  findEntryLi      = (node, id) => node.tag === 'li' && node.cn?.[0]?.id === id ? node : (node.cn || []).map(c => findEntryLi(c, id)).find(Boolean);

            expect(zeroDesktopGroup).toBeTruthy();
            expect(view.environmentFilter).toBe('all');
            expect(view.getStateProvider().getData('filteredCount')).toBe(published.length);

            expect(overview.down({reference: 'overview-action-gallery-book'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-gallery-book'}).text).toBe('Open Gallery Book');
            expect(overview.down({reference: 'overview-action-gallery-book'}).ui).toBe('tertiary');
            expect(overview.down({reference: 'overview-action-workstation'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-workstation'}).text).toBe('Open Workstation');
            expect(overview.down({reference: 'overview-action-workstation'}).ui).toBe('primary');
            expect(overview.down({reference: 'overview-action-workstation'}).iconCls).toBe('fa fa-play');
            expect(overview.down({reference: 'overview-action-workstation'}).iconPosition).toBe('start');
            expect(overview.down({reference: 'overview-action-gravity-desk'})).toMatchObject({hidden: false, ui: 'tertiary'});

            // Switching to phone-ready updates Overview, GroupPage stores, GroupIndex counts, and Storage
            controller.onSelectEnvironment({component: {environmentValue: 'phone'}});
            expect(view.environmentFilter).toBe('phone');
            expect(storage.get('portalExamplesEnvironmentFilter')).toBe('phone');
            expect(view.getStateProvider().getData('filteredCount')).toBe(phone.length);
            expect(view.getSidebarFindField().placeholderText).toBe(`Search ${phone.length} phone-ready…  /`);
            expect(overview.down({reference: 'overview-action-gallery-book'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-gallery-book'}).text).toBe('Open Gallery Book');
            expect(overview.down({reference: 'overview-action-gallery-book'}).ui).toBe('primary');
            expect(overview.down({reference: 'overview-action-gallery-book'}).iconCls).toBe('fa fa-play');
            expect(overview.down({reference: 'overview-action-gallery-book'}).iconPosition).toBe('start');
            expect(overview.down({reference: 'overview-action-workstation'}).hidden).toBe(true);
            expect(overview.down({reference: 'overview-action-gravity-desk'})).toMatchObject({hidden: false, ui: 'tertiary'});
            expect(overview.down({reference: 'overview-intro'}).vdom.cn[0].text)
                .toBe(`${phone.length} phone-ready examples in ${phoneGroups.length} groups`);
            expect(overview.getList().store.items.map(r => r.id))
                .toEqual(phone.filter(r => r.featured).map(r => r.id));

            // Live announcement recorded in hoisted status region
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toBe(`Showing ${phone.length} phone-ready examples`);

            // A page names the tiles the filter hides, and its sentence, which describes them all, rests until Show all
            const forms       = view.getGroupPage('forms'),
                  part        = reference => forms.down({reference}),
                  group       = () => view.getGroupStore().get('forms'),
                  headingLine = () => part('group-heading').vdom.cn[1].text,
                  hiddenTiles = published.filter(r => Example.belongsTo(r, 'forms') && r.kind === 'component' && !Example.matchesEnvironment(r, 'phone'));

            expect(hiddenTiles.length).toBeGreaterThan(0);
            expect(group().hiddenTileCount).toBe(hiddenTiles.length);
            expect([part('cards-heading').hidden, part('tiles-heading').hidden, part('hidden-tiles').hidden]).toEqual([false, false, false]);
            expect(part('hidden-tiles-text').text).toBe(ExampleGroup.hiddenTilesLabel(group(), 'phone'));
            expect(headingLine()).not.toContain(group().sentence);

            controller.onShowAllEnvironments();
            expect([view.environmentFilter, group().hiddenTileCount, part('hidden-tiles').hidden]).toEqual(['all', 0, true]);
            expect(headingLine()).toContain(group().sentence);

            // Switching to desktop-only via phone menu handler updates all surfaces + zero-match group
            controller.onSelectEnvironmentMenu({id: 'desktop'});
            expect(view.environmentFilter).toBe('desktop');
            expect(storage.get('portalExamplesEnvironmentFilter')).toBe('desktop');
            expect(view.getSidebarFindField().placeholderText).toBe(`Search ${desktop.length} desktop-only…  /`);
            expect(overview.down({reference: 'overview-action-gallery-book'}).hidden).toBe(true);
            expect(overview.down({reference: 'overview-action-workstation'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-workstation'}).text).toBe('Open Workstation');
            expect(overview.down({reference: 'overview-action-workstation'}).ui).toBe('primary');
            expect(overview.down({reference: 'overview-action-workstation'}).iconCls).toBe('fa fa-play');
            expect(overview.down({reference: 'overview-action-workstation'}).iconPosition).toBe('start');
            expect(overview.down({reference: 'overview-intro'}).vdom.cn[0].text)
                .toBe(`${desktop.length} desktop-only examples in ${desktopGroups.length} groups`);

            // Zero-match group remains in groupStore and reachable, dimmed in GroupIndex, with EmptyState on GroupPage
            expect(view.getGroupStore().getCount()).toBe(groupCount);
            expect(view.getGroupPage(zeroDesktopGroup)).toBeTruthy();
            const zeroDesktopPage = view.getGroupPage(zeroDesktopGroup);
            expect(zeroDesktopPage.down({reference: 'group-empty'}).hidden).toBe(false);
            expect(zeroDesktopPage.down({reference: 'group-empty'}).text)
                .toBe(`No desktop-only examples in ${view.getGroupStore().get(zeroDesktopGroup).title}.`);
            expect(findEntryLi(index.vdom, `${index.id}__${zeroDesktopGroup}`).cls).toContain('portal-examples-group-index-zero');
            expect(findEntry(index.vdom, `${index.id}__${zeroDesktopGroup}`)['aria-label'])
                .toBe(`${view.getGroupStore().get(zeroDesktopGroup).title}, 0 live examples`);
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toBe(`Showing ${desktop.length} desktop-only examples`);

            // On an open group page, the live announcement reports that group's visible count — including 0 for zero-match groups
            const zeroDesktopRec   = view.getGroupStore().get(zeroDesktopGroup),
                  zeroDesktopSlug  = zeroDesktopRec.route.slice('/examples/'.length),
                  zeroDesktopTitle = zeroDesktopRec.title,
                  zeroDesktopAll   = published.filter(r => Example.belongsTo(r, zeroDesktopGroup)).length,
                  zeroDesktopNoun  = zeroDesktopAll === 1 ? 'example' : 'examples';

            await controller.onExamplesRoute({itemId: zeroDesktopSlug});
            controller.onShowAllEnvironments();
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toBe(`Showing all ${zeroDesktopAll} ${zeroDesktopNoun} in ${zeroDesktopTitle}`);

            controller.onSelectEnvironment({component: {environmentValue: 'desktop'}});
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toBe(`Showing 0 desktop-only examples in ${zeroDesktopTitle}`);

            // A group with zero phone-ready examples in a synthetic catalog shows the phone-ready empty state and dims
            const noPhoneFunctional = structuredClone(catalog).map(r =>
                Example.belongsTo(r, 'functional') ? {...r, environments: ['Desktop']} : r
            );
            const zeroPhoneView = Neo.create(ExamplesMainContainer, {
                appName      : 'PortalExamplesMainControllerTest',
                windowId     : 1,
                stateProvider: {
                    ...ExamplesMainContainer.config.stateProvider,
                    data  : {...ExamplesMainContainer.config.stateProvider.data},
                    stores: {
                        ...ExamplesMainContainer.config.stateProvider.stores,
                        catalog: {...ExamplesMainContainer.config.stateProvider.stores.catalog, data: noPhoneFunctional, isLoaded: true}
                    }
                }
            });
            try {
                const functionalSlug = zeroPhoneView.getGroupStore().get('functional').route.slice('/examples/'.length);

                await zeroPhoneView.getController().onExamplesRoute({itemId: functionalSlug});
                zeroPhoneView.getController().onSelectEnvironment({component: {environmentValue: 'phone'}});
                const zeroPhonePage = zeroPhoneView.getGroupPage('functional');
                expect(zeroPhonePage.down({reference: 'group-empty'}).hidden).toBe(false);
                expect(zeroPhonePage.down({reference: 'group-empty'}).text)
                    .toBe('No phone-ready examples in Functional Components.');
                expect(zeroPhoneView.down({reference: 'environment-status'}).vdom.text)
                    .toBe('Showing 0 phone-ready examples in Functional Components');
                expect(findEntryLi(zeroPhoneView.getGroupIndex().vdom, `${zeroPhoneView.getGroupIndex().id}__functional`).cls)
                    .toContain('portal-examples-group-index-zero')
            } finally {
                zeroPhoneView.destroy()
            }

            // Returning to Overview restores whole-catalog announcements
            await controller.onExamplesRoute({});
            controller.onSelectEnvironment({component: {environmentValue: 'desktop'}});
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toBe(`Showing ${desktop.length} desktop-only examples`);

            // Compose Find + Build + Environment, and verify Copy Search Link encodes env param
            controller.onFindFieldChange({value: 'grid'});
            const expectedDesktopGrid = published.filter(r =>
                Example.matchesEnvironment(r, 'desktop') &&
                Example.matchesQuery(r, Example.tokenizeSearchText('grid'),
                    Object.fromEntries(ExamplesMainContainer.config.familyDefinitions.map(d => [d.family, d.title])))
            ).map(r => r.id);
            expect(matchedIds().sort()).toEqual(expectedDesktopGrid.sort());

            await controller.onCopySearchLink();
            expect(new URL(clipboard.at(-1)).searchParams.get('env')).toBe('desktop');
            expect(new URL(clipboard.at(-1)).searchParams.get('find')).toBe('grid');

            // Reset via Show all action clears environment filter and omits env param from copied search link
            controller.onShowAllEnvironments();
            expect(view.environmentFilter).toBe('all');
            expect(overview.down({reference: 'overview-action-gallery-book'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-workstation'}).hidden).toBe(false);
            expect(overview.down({reference: 'overview-action-workstation'}).text).toBe('Open Workstation');
            expect(overview.down({reference: 'overview-action-workstation'}).ui).toBe('primary');
            expect(overview.down({reference: 'overview-action-workstation'}).iconCls).toBe('fa fa-play');
            expect(overview.down({reference: 'overview-action-workstation'}).iconPosition).toBe('start');
            expect(view.down({reference: 'environment-status'}).vdom.text)
                .toMatch(/^Showing \d+ matching examples?$/);
            await controller.onCopySearchLink();
            expect(new URL(clipboard.at(-1)).searchParams.has('env')).toBe(false);
            controller.clearFind();

            // URL ?env= overrides stored preference; URL ?find= without ?env= forces 'all'
            await controller.onExamplesRoute({itemId: 'grid'}, {search: 'env=phone'});
            expect(view.environmentFilter).toBe('phone');
            expect(controller.environmentFilterSource).toBe('url');

            await controller.onExamplesRoute({itemId: 'grid'}, {search: 'find=drag'});
            expect(view.environmentFilter).toBe('all');
            expect(controller.environmentFilterSource).toBe('url');
            controller.clearFind();

            // Fresh instance with x-small viewport defaults to 'phone' when no storage/URL overrides it
            storage.clear();
            view.destroy();
            exampleView = null;

            const phoneView = createView(records);
            phoneView.getStateProvider().setData({size: 'x-small'});
            expect(phoneView.environmentFilter).toBe('phone');
            expect(phoneView.getMobileFindField().placeholderText).toBe(`Search ${phone.length} phone-ready…`);
            expect(phoneView.getController().environmentFilterSource).toBe('default');

            // Explicit storage value restores on fresh view and beats x-small default
            storage.set('portalExamplesEnvironmentFilter', 'desktop');
            phoneView.destroy();
            exampleView = null;

            const storedView = createView(records);
            await storedView.getController().restoreEnvironmentFilter();
            storedView.getStateProvider().setData({size: 'x-small'});
            expect(storedView.environmentFilter).toBe('desktop');
            expect(storedView.getController().environmentFilterSource).toBe('storage')
        } finally {
            Neo.main          = originalMain;
            Neo.Main          = originalNeoMain;
            Neo.windowConfigs = originalWindowConfigs
        }
    });
});

const {records: rawCatalog} = await readExampleCatalog(path.join(repoRoot, EXAMPLES_DIR)),
      catalog               = withWhatsNewMembership(rawCatalog),
      modes                 = ['devmode', 'dist_dev', 'dist_esm', 'dist_prod'],
      // the 12 Start here demonstrations placed first in featured catalog order
      startHereIds = [
          'workstation', 'gallery-book', 'overprint', 'neon-optics', 'gravity-desk', 'mended-year',
          'grid-big-data', 'scheduler-basic', 'gantt-basic', 'board-basic', 'calendar', 'webdesktop'
      ],
      componentExampleIds = [
          'carousel', 'chip', 'circle', 'clock', 'magic-move-text',
          'markdown', 'live-preview', 'process', 'progress', 'splitter', 'status-badge', 'timer',
          'toast', 'popover', 'video', 'monaco-editor', 'open-street-maps', 'graph-scene', 'am-charts',
          'sparklines', 'mermaid', 'video-move', 'context-menu-files', 'breadcrumb'
      ],
      // every group: each has a card or tile a production build opens on this catalog, in definition order
      publishedRoutes = [
          ...(catalog.some(record => record.alsoIn?.includes(whatsNewFamily)) ? ['/examples/' + whatsNewFamily] : []),
          '/examples/apps', '/examples/canvas', '/examples/multi-window',
          '/examples/grid', '/examples/tree', '/examples/lists', '/examples/charts',
          '/examples/calendar', '/examples/scheduler', '/examples/gantt', '/examples/board',
          '/examples/dashboard', '/examples/tabs', '/examples/layouts', '/examples/dialogs',
          '/examples/forms', '/examples/buttons', '/examples/components',
          '/examples/platform', '/examples/state', '/examples/functional', '/examples/drag-drop'
      ],
      // [home count, count from other groups] per published group in a production build, in definition order, from the
      // records by the view's rule. A group's records live in its own file, whose diff says which group gained what, so
      // the counts derive and an examples PR edits no line here.
      groupCounts = Object.fromEntries(ExamplesMainContainer.config.familyDefinitions
          .map(({family}) => [family, [
              catalog.filter(record => record.family === family && Example.publishes(record, 'dist_prod')).length,
              catalog.filter(record => record.alsoIn?.includes(family) && Example.publishes(record, 'dist_prod')).length
          ]])
          .filter(([, [count, crossCount]]) => count + crossCount > 0)),
      recordCount    = catalog.length,
      publishedCount = Object.values(groupCounts).reduce((sum, [count]) => sum + count, 0),
      groupCount     = Object.keys(groupCounts).length,
      // every record with a cover publishes in a production build, so the rest wait for one
      uncoveredCount = recordCount - publishedCount;

/**
 * @summary The canonical catalog survives the keyed Store and renders through the production List.
 */
test.describe('Portal examples canonical catalog', () => {
    let list;

    /**
     * @param {Object} config={}
     * @returns {Portal.view.examples.List}
     */
    function createList(config={}) {
        return list = Neo.create(ExamplesList, {
            appName: 'PortalExamplesMainControllerTest',
            store  : {module: ExamplesStore, autoLoad: false, data: structuredClone(catalog)},
            ...config
        })
    }

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    for (const {name, initial, targets, config, expected} of [
        {name: 'recovers delayed targets and stops at success', initial: 0, targets: [0, 5], expected: 2},
        {name: 'does not retry an initially successful registration', initial: 5, targets: [], expected: 0},
        {name: 'bounds retries when targets never arrive', initial: 0, targets: [], expected: 10},
        {name: 'honors an instance retry budget', initial: 0, targets: [], config: {intersectionObserverReconnects: 2}, expected: 2},
        {name: 'allows retries to be disabled', initial: 0, targets: [], config: {intersectionObserverReconnects: 0}, expected: 0}
    ]) {
        test(`observer ${name}`, async () => {
            const instance = createList(config),
                  original = Neo.main.addon.IntersectionObserver,
                  calls    = [];

            instance.timeout = async () => {};
            Neo.main.addon.IntersectionObserver = {
                register: async () => ({countTargets: initial}),
                observe : async options => {
                    calls.push(options);
                    return {countTargets: targets[calls.length - 1] || 0}
                }
            };

            try {
                await instance.registerIntersectionObserver();

                expect(calls).toHaveLength(expected);
                calls.forEach(options => expect(options).toEqual({
                    id: instance.id, observe: ['.content'], windowId: instance.windowId
                }))
            } finally {
                if (original === undefined) {
                    delete Neo.main.addon.IntersectionObserver
                } else {
                    Neo.main.addon.IntersectionObserver = original
                }
            }
        })
    }

    test('loads every logical example with a unique, stable string identity', () => {
        const {store} = createList(),
              ids     = [];

        expect(store.getCount()).toBe(recordCount);

        store.forEach(record => {
            expect(typeof record.id, record.name).toBe('string');
            expect(record.id, record.name).toMatch(/^[a-z][a-z0-9-]*$/);
            ids.push(record.id)
        });

        expect(new Set(ids).size).toBe(recordCount);
        expect(list.catalogMode).toBe('dist_prod')
    });

    test('the full calendar and team year link to their own examples in every build', () => {
        const calendars = catalog.filter(record => record.family === 'calendar');

        for (const [id, folder] of [['calendar', 'basic'], ['calendar-year', 'year']]) {
            const record = calendars.find(item => item.id === id),
                  route  = `examples/calendar/${folder}/index.html`;
            expect(record).toMatchObject({
                component: 'Calendar',
                feature  : expect.any(String),
                lookFor  : expect.any(String)
            });
            expect(record.urls).toEqual({
                devmode  : route,
                dist_dev : `dist/development/${route}`,
                dist_esm : `dist/esm/${route}`,
                dist_prod: `dist/production/${route}`
            })
        }
    });

    test('visual component records keep their captions and build destinations in their home groups', () => {
        const store = createView().getCatalogStore(),
              homes = {
                  'am-charts'         : 'charts',
                  breadcrumb          : 'buttons',
                  carousel            : 'lists',
                  'context-menu-files': 'buttons',
                  'graph-scene'       : 'charts',
                  mermaid             : 'charts',
                  'open-street-maps'  : 'charts',
                  popover             : 'dialogs',
                  sparklines          : 'charts',
                  toast               : 'dialogs',
                  'video-move'        : 'platform'
              };

        for (const id of componentExampleIds) {
            const record = store.get(id),
                  page   = record.sourceUrl + '/index.html';

            expect(record.family, id).toBe(homes[id] ?? 'components');
            expect(record.feature?.trim(), id).toBeTruthy();
            expect(record.lookFor?.trim(), id).toBeTruthy();
            expect(record.urls, id).toEqual({
                devmode  : page,
                dist_dev : 'dist/development/' + page,
                dist_esm : 'dist/esm/' + page,
                dist_prod: 'dist/production/' + page
            })
        }
    });

    test('every record has a home group, and alsoIn names only other defined groups', () => {
        const groups = ExamplesMainContainer.config.familyDefinitions.map(definition => definition.family),
              moved  = {
                  apps        : ['webdesktop', 'devindex', 'covid-dashboard', 'portal'],
                  canvas      : ['offscreen-canvas'],
                  components  : ['liquid-glass'],
                  dashboard   : ['dock-choreography', 'dock-layouts', 'dock-cross-window', 'dock-tear-out'],
                  dialogs     : ['dialog-drag-drop'],
                  gantt       : ['gantt-basic'],
                  'grid-table': ['timeline-basic'],
                  layouts     : ['layout-form'],
                  lists       : ['helix', 'covid-helix', 'covid-gallery', 'gallery'],
                  scheduler   : ['scheduler-basic'],
                  state       : ['state-provider'],
                  tabs        : ['tab-container']
              };

        expect(groups[0]).toBe(whatsNewFamily);
        expect(new Set(ExamplesMainContainer.config.familyDefinitions.map(definition => definition.band).filter(Boolean)).size).toBe(5);
        expect(ExamplesMainContainer.config.familyDefinitions.filter(definition => !definition.band).map(definition => definition.family))
            .toEqual([whatsNewFamily, 'apps', 'canvas', 'multi-window']);
        expect(ExamplesMainContainer.config.familyDefinitions.find(definition => definition.family === 'forms').tileHeading).toBe('Field types');

        catalog.forEach(record => {
            expect(groups, record.id).toContain(record.family);
            (record.alsoIn || []).forEach(group => {
                expect(groups, record.id).toContain(group);
                expect(group, record.id).not.toBe(record.family)
            })
        });

        // the 21 records placed across target groups
        Object.entries(moved).forEach(([group, ids]) => ids.forEach(id => expect(catalog.find(record => record.id === id).family, id).toBe(group)));
        expect(Object.values(moved).flat()).toHaveLength(21)
    });

    test('each group file holds its group\'s records, and the index names the files in definition order', () => {
        const dir         = path.join(repoRoot, EXAMPLES_DIR),
              index       = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')),
              definitions = ExamplesMainContainer.config.familyDefinitions.map(definition => definition.family);

        // a group without a record of its own has no file; every file is in the index
        expect(index).toEqual(definitions.filter(family => catalog.some(record => record.family === family)));
        expect(fs.readdirSync(dir).filter(name => name !== 'index.json').sort()).toEqual(index.map(family => `${family}.json`).sort());

        index.forEach(family => {
            const records = JSON.parse(fs.readFileSync(path.join(dir, `${family}.json`), 'utf8'));

            records.forEach(record => expect(record.family, record.id).toBe(family));
            // a file lists its records in their catalog order, a record without `order` at its end
            expect(records.map(record => record.id), family).toEqual(orderCatalog(records).map(record => record.id))
        })
    });

    test('the build orders records by authored `order` ascending with a record without one last and ties kept', () => {
        const rows = [{id: 'a'}, {id: 'b', order: 20}, {id: 'c', order: 10}, {id: 'd'}, {id: 'e', order: 20}];

        expect(orderCatalog(rows).map(row => row.id)).toEqual(['c', 'b', 'e', 'a', 'd']);
        expect(rows.map(row => row.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    });

    test('display order leads with featured records then the newest release then the one before it', () => {
        const rows = [
            {id: 'old', order: 10, since: '14.0.0'},
            {id: 'older', order: 20, since: '13.9.0'},
            {id: 'before', order: 30, since: '14.9.0'},
            {id: 'newest', order: 40, since: '14.10.0'},
            {id: 'unreleased', order: 50},
            {id: 'featured', order: 60, since: '13.9.0', featured: true},
            {id: 'newestTie', order: 70, since: '14.10.0'}
        ];

        // featured first. A record without `since` shares the newest tier. Exactly two release tiers follow the
        // featured tier and 14.10.0 ranks above 14.9.0 because versions compare by number. Ties keep authored order.
        expect(ExampleCatalog.order(rows).map(row => row.id))
            .toEqual(['featured', 'newest', 'unreleased', 'newestTie', 'before', 'old', 'older']);
        expect(rows.map(row => row.id)).toEqual(['old', 'older', 'before', 'newest', 'unreleased', 'featured', 'newestTie'])
    });

    test('display order joins a patch release to its release line', () => {
        const rows = [
            {id: 'patch', order: 10, since: '14.3.1'},
            {id: 'minor', order: 20, since: '14.3.0'},
            {id: 'older', order: 30, since: '14.2.0'}
        ];

        // `14.3.1` shares the newest line's tier with `14.3.0`, in authored order; 14.2.0 closes the list
        expect(ExampleCatalog.order(rows).map(row => row.id)).toEqual(['patch', 'minor', 'older'])
    });

    test('display order keeps the order given when no record carries `since`', () => {
        const rows = [{id: 'a', order: 20}, {id: 'b', order: 10, featured: true}];

        expect(ExampleCatalog.order(rows).map(row => row.id)).toEqual(['b', 'a'])
    });

    test('the Apps page and the multi window page lead with featured records and then what the newest releases brought', () => {
        const displayed = ExampleCatalog.order(catalog),
              cards     = family => displayed
                  .filter(record => Example.belongsTo(record, family) && Example.publishes(record, 'dist_prod') && record.kind !== 'component')
                  .map(record => record.id);

        const apps = [
            'workstation', 'overprint', 'webdesktop', 'seed-library', 'pattern-room', 'copper-signal-desk', 'umbra',
            'middle-watch', 'note-g', 'daybook', 'campanile-studio', 'proof-desk', 'devindex', 'shared-covid'
        ];

        expect(cards('apps').filter(id => apps.includes(id))).toEqual(apps);

        const multiWindow = [
            'workstation', 'neon-optics', 'gravity-desk', 'webdesktop', 'resonance-table', 'aether-tunnel',
            'last-connection', 'glass-house', 'umbra', 'proof-desk'
        ];

        expect(cards('multi-window').filter(id => multiWindow.includes(id))).toEqual(multiWindow);
        // the overview keeps its featured cards in authored order
        expect(displayed.filter(record => record.featured).map(record => record.id))
            .toEqual(catalog.filter(record => record.featured).map(record => record.id))
    });

    /**
     * @summary The section's catalog Store, its folder reads held: each request waits until the test answers it.
     * @returns {{store: Portal.store.Examples, url: String, index: String[], requests: Map<String, Function>}}
     */
    function createHeldCatalog() {
        const {pipeline} = ExamplesMainContainer.config.stateProvider.stores.catalog,
              dir        = path.join(repoRoot, EXAMPLES_DIR),
              requests   = new Map(),
              store      = Neo.create(ExamplesStore, {pipeline: {...pipeline, connection: {...pipeline.connection}}});

        store.pipeline.connection.promiseJson = ({url}) => new Promise(resolve => {
            requests.set(url, () => resolve({json: JSON.parse(fs.readFileSync(path.join(dir, path.basename(url)), 'utf8'))}))
        });

        return {store, url: pipeline.connection.url, index: JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')), requests}
    }

    test('the catalog store reads the index, then every group file beside it, inside the Store\'s own load', async () => {
        const {store, url, index, requests} = createHeldCatalog(),
              groupUrls                     = index.map(group => url.replace('index.json', `${group}.json`)),
              events                        = [];

        store.on('load', data => events.push(data));

        try {
            const loading = store.load();

            // pending and loading while the index is out; the group files follow it, all at once
            expect([store.isLoadPending, store.isLoading]).toEqual([true, true]);
            await expect.poll(() => [...requests.keys()]).toEqual([url]);
            requests.get(url)();
            await expect.poll(() => requests.size).toBe(index.length + 1);
            expect([...requests.keys()].slice(1)).toEqual(groupUrls);
            expect([store.isLoadPending, store.isLoading]).toEqual([true, true]);

            [...requests.values()].slice(1).forEach(answer => answer());
            const items = await loading;

            expect(items.map(record => record.id)).toEqual(ExampleCatalog.order(catalog).map(record => record.id));
            expect([store.isLoadPending, store.isLoading, store.isLoaded]).toEqual([false, false, true]);
            expect(store.totalCount).toBe(catalog.length);
            expect(events.at(-1)).toMatchObject({isLoading: false, total: catalog.length})
        } finally {
            store.destroy()
        }
    });

    test('a catalog store destroyed while a group file is out rejects its load as destroyed', async () => {
        const {store, url, index, requests} = createHeldCatalog(),
              loading                       = store.load();

        await expect.poll(() => requests.size).toBe(1);
        requests.get(url)();
        await expect.poll(() => requests.size).toBe(index.length + 1);

        store.destroy();
        [...requests.values()].slice(1).forEach(answer => answer());

        await expect(loading).rejects.toBe(Neo.isDestroyed)
    });

    test("the catalog store read derives the What's new membership on the way out", async () => {
        const {store, url, index, requests} = createHeldCatalog();
        try {
            const loading = store.load();
            await expect.poll(() => requests.size).toBe(1);
            requests.get(url)();
            await expect.poll(() => requests.size).toBe(index.length + 1);
            [...requests.values()].slice(1).forEach(answer => answer());
            const rows = await loading;
            expect(rows).toHaveLength(rawCatalog.length);
            expect(rows.find(record => record.id === 'mended-year').alsoIn).toContain(whatsNewFamily);
            expect(rows.find(record => record.id === 'finance').alsoIn).not.toContain(whatsNewFamily)
        } finally {
            store.destroy()
        }
    });

    test('places the 12 featured Start here demonstrations first in #21140 catalog order', () => {
        // the Living Tree is authored beside the Mended Year, and it isn't featured: a visitor gets the 12 first
        expect(catalog.slice(0, 13).map(record => record.id))
            .toEqual(startHereIds.toSpliced(startHereIds.indexOf('mended-year') + 1, 0, 'living-tree'));
        expect(ExampleCatalog.order(catalog).slice(0, 12).map(record => record.id)).toEqual(startHereIds);
        expect(catalog.filter(record => record.featured).map(record => record.id)).toEqual(startHereIds);
        expect(catalog.find(record => record.id === 'helix').name).toBe('3D Helix')
    });

    // The counts and pages above derive through this rule, so it gets an oracle of its own
    test('a record publishes in a build when it names a cover, is not hidden there, and names a URL for it', () => {
        const record = {image: 'devmode/example.jpg', urls: Object.fromEntries(modes.map(mode => [mode, `${mode}/example/index.html`]))};

        for (const mode of modes) {
            expect(Example.publishes(record, mode), mode).toBe(true);
            expect(Example.publishes({...record, image: null}, mode), `${mode}: no cover`).toBe(false);
            expect(Example.publishes({...record, hidden: true}, mode), `${mode}: hidden`).toBe(false);
            expect(Example.publishes({...record, hiddenIn: [mode]}, mode), `${mode}: hidden in this build`).toBe(false);
            expect(Example.publishes({...record, hiddenIn: modes.filter(other => other !== mode)}, mode), `${mode}: hidden in the others`).toBe(true);
            expect(Example.publishes({...record, urls: {...record.urls, [mode]: undefined}}, mode), `${mode}: no URL`).toBe(false)
        }
    });

    test('every record that publishes a card has both a feature and an observation, with rejecting controls', () => {
        function check(records) {
            records.filter(record => modes.some(mode => Example.publishes(record, mode))).forEach(record => {
                expect(record.feature?.trim(), record.id + ' feature').toBeTruthy();
                expect(record.lookFor?.trim(), record.id + ' lookFor').toBeTruthy()
            })
        }

        check(catalog);
        const example = catalog.find(record => Example.publishes(record, 'dist_prod'));
        expect(() => check([{...example, feature: ''}])).toThrow();
        expect(() => check([{...example, lookFor: ''}])).toThrow()
    });

    test('the catalog holds the Grid and Table identities and their page shows the covered ones', () => {
        const view         = createView(),
              catalogStore = view.getCatalogStore(),
              store        = view.getGroupPage('grid-table').getList().store;

        catalogStore.forEach(record => {
            if (record.family === 'grid-table') {
                expect(['Grid', 'Table', 'Timeline'], record.id).toContain(record.component);
                expect(record.feature, record.id).toBeTruthy();
                expect(record.lookFor, record.id).toBeTruthy()
            }
        });

        expect(store.items.map(record => record.id)).toEqual(expectedPage('grid-table').cards);
        expect(store.getSource()).toBe(catalogStore)
    });

    test('the Multi-Window page borrows the catalog records and respects each build destination', () => {
        const view         = createView(),
              catalogStore = view.getCatalogStore(),
              list         = view.getGroupPage('multi-window').getList(),
              {store}      = list;

        expect(store.getSource()).toBe(catalogStore);
        expect(store.items.map(record => record.id)).toEqual(expectedPage('multi-window').cards);
        // the dock examples moved home to Dashboard & Docking; two of them stay listed here through alsoIn, as do Web Desktop,
        // Email and On Air at Eight
        expect(catalogStore.items.filter(record => Example.belongsTo(record, 'multi-window') && record.family !== 'multi-window')
            .map(record => record.id)).toEqual(expect.arrayContaining(['webdesktop', 'dock-cross-window', 'dock-tear-out', 'email', 'on-air-at-eight']));

        for (const mode of modes) {

            list.catalogMode = mode;
            expect(store.items.filter(record => !list.isHiddenItem(record)).map(record => record.id)).toEqual(
                store.items.map(record => record.id)
            )
        }

        expect(catalogStore.get('gravity-desk')).toMatchObject({
            alsoIn       : ['multi-window', 'platform', 'new'],
            environments : ['Desktop', 'Mobile'],
            family       : 'canvas',
            name         : 'Gravity Desk',
            sharedWorkers: true,
            sourceUrl    : 'examples/worker/gravityDesk',
            urls         : {
                devmode  : 'examples/worker/gravityDesk/index.html',
                dist_dev : 'dist/development/examples/worker/gravityDesk/index.html',
                dist_esm : 'dist/esm/examples/worker/gravityDesk/index.html',
                dist_prod: 'dist/production/examples/worker/gravityDesk/index.html'
            }
        });
        expect(catalogStore.get('dock-layouts').sharedWorkers).toBe(false);
        expect(catalogStore.get('dock-tear-out').sharedWorkers).toBe(true);
        expect(catalogStore.get('webdesktop').sharedWorkers).toBe(true);
        expect(catalogStore.get('multi-window-helix')).toBeNull();
        expect(catalogStore.get('multi-window-state-provider')).toBeNull();
        expect(fs.existsSync(path.join(repoRoot, 'examples/component/multiWindowHelix/index.html'))).toBe(true);
        expect(fs.existsSync(path.join(repoRoot, 'examples/stateProvider/multiWindow/index.html'))).toBe(true);
        expect(catalogStore.get('video')).toMatchObject({
            family       : 'components',
            hasLightCover: true,
            image        : 'devmode/tiles/component-video-14.jpg',
            kind         : 'component',
            name         : 'Video'
        });
        expect(tileIds(view, 'components')).toContain('video')
    });

    test('keeps the catalog order, and each build shows the records it can open', () => {
        const {store} = createList(),
              ids     = catalog.map(record => record.id),
              cases   = [
                  ['devmode', 'examples/grid/bigData/index.html', 'apps/workstation/index.html', 'examples/dashboard/choreography/index.html'],
                  ['dist_dev', 'dist/development/examples/grid/bigData/index.html', 'dist/development/apps/workstation/index.html', 'dist/development/examples/dashboard/choreography/index.html'],
                  ['dist_esm', 'dist/esm/examples/grid/bigData/index.html', 'dist/esm/apps/workstation/index.html', 'dist/esm/examples/dashboard/choreography/index.html'],
                  ['dist_prod', 'dist/production/examples/grid/bigData/index.html', 'dist/production/apps/workstation/index.html', 'dist/production/examples/dashboard/choreography/index.html']
              ];

        // the store keeps the order the group files' `order` values give the catalog
        expect(store.items.map(record => record.id)).toEqual(ids);

        // the list hides what its store would filter out: a record without a cover publishes no card in any mode
        const uncovered = ids.filter(id => !store.get(id).image);

        expect(uncovered).toHaveLength(uncoveredCount);

        cases.forEach(([mode, bigDataUrl, workstationUrl, choreographyUrl]) => {
            list.catalogMode = mode;
            expect(list.environment).toBe(mode === 'devmode' ? 'development' : mode === 'dist_dev' ? 'dist/development' : 'dist/production');

            // a build opens a covered record it does not hide and names a URL for, except the Portal's own record in the
            // build the Portal runs in, which would link to the page itself
            const visible = store.items.filter(record => !list.isHiddenItem(record)),
                  opens   = catalog.filter(record => record.image && !record.hidden && !record.hiddenIn?.includes(mode) && record.urls?.[mode] &&
                      !(record.sourceUrl === 'apps/portal' && list.environment === Neo.config.environment));

            expect(visible.map(record => record.id), mode).toEqual(opens.map(record => record.id));
            expect(visible[0].id).toBe('workstation');
            expect(list.createLink(visible[0]).href).toBe(list.baseUrl + workstationUrl);
            expect(list.createLink(store.get('grid-big-data')).href).toBe(list.baseUrl + bigDataUrl);
            expect(list.createLink(store.get('dock-choreography')).href).toBe(list.baseUrl + choreographyUrl)
        })
    });

    test('keeps explicit external destinations, source overrides and per-mode visibility', () => {
        // No catalog record lacks a mode's build any more, so a record without an ESM build keeps that rule covered
        const {store}    = createList(),
              devIndex   = store.get('devindex'),
              offscreen  = store.get('offscreen-canvas'),
              withoutEsm = {id: 'without-esm', name: 'Without ESM', image: 'devmode/withoutEsm.png', sourceUrl: 'https://example.com/without-esm', hiddenIn: [], urls: {
                  devmode  : 'https://example.com/without-esm/',
                  dist_dev : 'https://example.com/without-esm/development/',
                  dist_prod: 'https://example.com/without-esm/production/'
              }},
              liquidGlass  = store.get('liquid-glass'),
              devIndexUrls = {
                  devmode  : 'https://neomjs.com/devindex/apps/devindex/',
                  dist_dev : 'https://neomjs.com/devindex/dist/development/apps/devindex/',
                  dist_esm : 'https://neomjs.com/devindex/dist/esm/apps/devindex/',
                  dist_prod: 'https://neomjs.com/devindex/dist/production/apps/devindex/'
              };

        expect(Example.belongsTo(devIndex, 'grid-table')).toBe(true);
        modes.forEach(mode => {
            list.catalogMode = mode;
            expect(list.createLink(devIndex).href, mode).toBe(devIndexUrls[mode]);
            expect(list.createLink(devIndex).target, mode).toBe('_blank');
            expect(Example.href(devIndex, mode), mode).toBe(devIndexUrls[mode]);
            // The canvas example lives in this repository now, so its source link is the repository's in every mode
            expect(list.createSourceLink(offscreen).href, mode).toBe(list.sourceBaseUrl + 'examples/worker/canvas');
            // No catalog record carries a per-mode source any more; the override itself still wins over the common link
            expect(list.createSourceLink({sourceUrl: 'examples/a', sourceUrls: {dist_prod: 'https://example.com/b'}}).href, mode)
                .toBe(mode === 'dist_prod' ? 'https://example.com/b' : list.sourceBaseUrl + 'examples/a');
            expect(list.isHiddenItem(withoutEsm), mode).toBe(mode === 'dist_esm');
            expect(list.isHiddenItem(liquidGlass), mode).toBe(mode === 'devmode')
        });

        expect(liquidGlass.hiddenIn).toEqual(['devmode']);
        list.catalogMode = 'dist_esm';
        expect(list.createLink(withoutEsm).href).toBeNull()
    });

    test('formerly overlapping numeric ids retain distinct logical apps across build modes', () => {
        const {store}  = createList(),
              tree     = store.get('grid-tree-big-data'),
              shared   = store.get('shared-covid'),
              prefixes = {devmode: '', dist_dev: 'dist/development/', dist_esm: 'dist/esm/', dist_prod: 'dist/production/'};

        // Old devmode id 24 meant Shared Covid; ESM id 24 meant TreeGrid. Neither mode may rename the other app.
        expect(tree).not.toBe(shared);
        expect(tree.sourceUrl).toBe('examples/grid/treeBigData');
        expect(shared.sourceUrl).toBe('apps/sharedcovid');

        modes.forEach(mode => {
            list.catalogMode = mode;
            expect(store.get(tree.id)).toBe(tree);
            expect(store.get(shared.id)).toBe(shared);
            expect(list.createLink(tree).href).toBe(list.baseUrl + prefixes[mode] + 'examples/grid/treeBigData/index.html');
            expect(list.createLink(shared).href).toBe(list.baseUrl + prefixes[mode] + 'apps/sharedcovid/index.html#mainview=table')
        })
    });

    test('publishes the Issues Grid and COVID dashboard with paired opening covers in every mode', () => {
        const {store} = createList(),
              recipes = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../../../../../buildScripts/docs/captureExamples.json', import.meta.url)), 'utf8')).recipes;

        for (const [id, sourceUrl] of [['grid-issues', 'examples/grid/issues'], ['covid-dashboard', 'apps/covid']]) {
            const matches  = store.items.filter(record => record.sourceUrl === sourceUrl),
                  [record] = matches;

            expect(matches, id).toHaveLength(1);
            expect(record).toMatchObject({id, image: `devmode/${id}-14.jpg`, hasLightCover: true});
            expect(recipes.some(recipe => recipe.id === id), id).toBe(false);
            modes.forEach(mode => {
                list.catalogMode = mode;
                expect(list.isHiddenItem(record), mode).toBe(false);
                expect(list.createLink(record).href, mode).toBe(list.baseUrl + record.urls[mode])
            })
        }
    });

    test('renders two-zone cover + stationary footer, prunes browsers, and isolates Mobile vs Multi-window metadata', () => {
        const {store} = createList(),
              byCls   = (node, cls) => node.cls?.includes(cls) ? node : (node.cn || []).map(child => byCls(child, cls)).find(Boolean);

        store.items.filter(record => modes.some(mode => Example.publishes(record, mode))).forEach(record => {
            const content = list.createItemContent(record, 0)[0],
                  wrap    = content.cn.find(node => node.cls?.includes('preview-image-wrap')),
                  footer  = content.cn.find(node => node.cls?.includes('portal-example-footer')),
                  more    = content.cn.find(node => node.cls?.includes('portal-example-more')),
                  feature = footer.cn.find(node => node.cls?.includes('portal-example-feature')),
                  lookFor = byCls(more, 'portal-example-look-for'),
                  mobile  = byCls(more, 'portal-example-meta');

            expect(content.cn.map(node => node.cls?.[0]), record.id).toEqual([
                'preview-image-wrap', 'portal-example-footer', 'portal-example-more'
            ]);
            expect(wrap.cn.map(node => node.cls?.[0]), record.id).toEqual(['neo-multi-window', 'preview-image']);
            expect(footer.cn.map(node => node.cls?.[0] ?? node.tag), record.id).toEqual([
                'portal-example-group-badge', 'portal-example-title-row', 'portal-example-feature'
            ]);
            expect(footer.cn[0].removeDom, record.id).toBe(true);
            expect(feature.text, record.id).toBe(record.feature);
            expect(feature.removeDom, record.id).toBe(false);
            expect(lookFor.text, record.id).toBe(record.lookFor);
            expect(lookFor.removeDom, record.id).toBe(false);
            expect(mobile.removeDom, record.id).toBe(!record.environments?.includes('Mobile'));

            const link    = list.createLink(record),
                  actions = footer.cn[1].cn[1],
                  source  = actions.cn[0],
                  cue     = actions.cn[1];

            expect(footer.cn[1].cn[0].href, record.id).toBe(link.href);
            expect(source.href, record.id).toBe(list.createSourceLink(record).href);
            expect(cue, record.id).toMatchObject({
                tag          : 'a',
                cls          : ['portal-example-open-cue'],
                href         : link.href,
                'aria-hidden': true,
                tabIndex     : -1,
                cn           : [{tag: 'span', text: 'Open live'}, {tag: 'i', cls: ['fa', 'fa-arrow-up-right-from-square']}]
            });
            expect(cue.target, record.id).toBe(link.target);
            expect(byCls(more, 'neo-github-image'), record.id).toBeUndefined();
            expect(JSON.stringify(content), record.id).not.toContain('Chrome, Edge, Firefox, Safari');
            expect(byCls(content, 'portal-example-placeholder'), record.id).toBeUndefined()
        });

        const workstation = list.createItemContent(store.get('workstation'), 0)[0],
              mwBadge     = byCls(workstation, 'neo-multi-window'),
              wsMobile    = byCls(workstation, 'portal-example-meta'),
              bigData     = list.createItemContent(store.get('grid-big-data'), 0)[0],
              bdMultiWin  = byCls(bigData, 'neo-multi-window'),
              bdMobile    = byCls(bigData, 'portal-example-meta');

        expect(mwBadge.removeDom).toBe(false);
        expect(mwBadge['aria-label']).toBe('Multi-window live example');
        expect(byCls(mwBadge, 'neo-multi-window-label').text).toBe('Multi-window');
        expect(wsMobile.removeDom).toBe(true);
        expect(bdMultiWin.removeDom).toBe(true);
        expect(bdMobile.removeDom).toBe(false);
        expect(byCls(bdMobile, 'portal-example-mobile').text).toBe('Desktop · Mobile');

        list.set({groupTitles: {'multi-window': 'Multi-Window'}, showGroup: true});
        const badged    = list.createItemContent(store.get('workstation'), 0)[0],
              groupPill = byCls(badged, 'portal-example-group-badge');

        expect(groupPill.removeDom).toBe(false);
        expect(groupPill.text).toBe('Multi-Window');
        list.set({groupTitles: null, showGroup: false});

        ['grid-countries', 'grid-issues'].forEach(id => {
            const record  = store.get(id),
                  content = list.createItemContent(record, 0)[0],
                  scope   = byCls(content, 'portal-example-scope');

            expect(record.scope, id).toBeTruthy();
            expect(scope.text, id).toBe(record.scope);
            expect(scope.removeDom, id).toBe(false)
        });

        const originalConfigEnv = Neo.config.environment;

        ['devmode', 'dist_dev', 'dist_esm', 'dist_prod'].forEach(catalogMode => {
            ['development', 'dist/production'].forEach(configEnv => {
                Neo.config.environment = configEnv;
                list.set({catalogMode});

                ['workstation', 'grid-tree-big-data'].forEach(id => {
                    const record = store.get(id),
                          link   = list.createLink(record),
                          cue    = list.createOpenCue(record);

                    expect(cue.href, `${catalogMode}:${configEnv}:${id}`).toBe(link.href);
                    expect(cue.target, `${catalogMode}:${configEnv}:${id}`).toBe(link.target);
                    expect(Boolean(cue.target), `${catalogMode}:${configEnv}:${id}`).toBe(!record.sharedWorkers || list.environment !== Neo.config.environment)
                })
            })
        });

        Neo.config.environment = originalConfigEnv;
        list.set({catalogMode: 'dist_prod'});

        expect(store.get('grid-issues').scope).toContain('issue snapshot');
        expect(store.get('grid-countries').scope).toContain('CC BY 4.0');
        expect(list.getBackgroundImageStyle(store.get('grid-tree'))['--portal-example-cover']).toBe(`url('${list.imageBasePath}/devmode/grid-tree-14.jpg')`);
        expect(list.getBackgroundImageStyle(store.get('on-air-at-eight'))['--portal-example-cover']).toBe(`url('${list.imageBasePath}/devmode/on-air-at-eight-14.jpg')`);
        expect(list.getBackgroundImageStyle({image: null})).toEqual({});

        for (const extension of ['jpg', 'png']) {
            const image = `devmode/example.${extension}`;
            expect(list.getBackgroundImageStyle({image, hasLightCover:true})).toEqual({
                '--portal-example-cover'      : `url('${list.imageBasePath}/${image}')`,
                '--portal-example-cover-light': `url('${list.imageBasePath}/devmode/example-light.${extension}')`
            });
            expect(list.getBackgroundImageStyle({image})).toEqual({
                '--portal-example-cover': `url('${list.imageBasePath}/${image}')`
            })
        }
    });

    test('Overview switches its intro lead between phoneLead (size: x-small) and desktop lead, and mobile-find flexes on one crumb row', () => {
        const view     = createView(),
              overview = view.getOverview(),
              intro    = overview.down({reference: 'overview-intro'}),
              crumb    = view.getCrumb(),
              find     = view.getMobileFindField();

        expect(crumb.layout.ntype).toBe('layout-hbox');
        expect(crumb.layout.wrap).toBe('wrap');
        expect(find.flex).toBe('1 1 180px');
        expect(intro.vdom.cn[1].text).toBe(overview.lead);

        view.getStateProvider().setData({size: 'x-small'});
        expect(overview.compactLead).toBe(true);
        expect(intro.vdom.cn[1].text).toBe('Turn the pages of Gallery Book or launch planets in Gravity Desk.');

        view.getStateProvider().setData({size: 'large'});
        expect(overview.compactLead).toBe(false);
        expect(intro.vdom.cn[1].text).toBe(overview.lead)
    });

    test('pairs the Button, hosted-button and Web Desktop tiles and gives published records visitor-facing names', () => {
        const {store}     = createList(),
              dottedNames = store.items
                  .filter(record => modes.some(mode => Example.publishes(record, mode)) && /^[a-z][a-zA-Z0-9]*\.[A-Z]/.test(record.name || ''))
                  .map(record => record.id);

        expect(store.get('button-base').hasLightCover).toBe(true);
        expect(store.get('functional-host-component').hasLightCover).toBe(true);
        expect(store.get('webdesktop')).toMatchObject({hasLightCover: true, image: 'devmode/webdesktop-14-0.jpg'});
        expect(store.get('toast').name).toBe('Toast Notifications');
        expect(store.get('popover').name).toBe('Popover');
        expect(dottedNames).toEqual([])
    })
});
