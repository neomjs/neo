import {setup} from '../../setup.mjs';

const appName = 'GridSearchToolbarTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, vnodeInitialising: false}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Catalog        from '../../../../src/localization/Catalog.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Grid           from '../../../../src/grid/Container.mjs';
import LocaleProvider from '../../../../src/localization/Provider.mjs';
import SearchToolbar  from '../../../../src/grid/SearchToolbar.mjs';
import SearchFilter   from '../../../../src/collection/SearchFilter.mjs';
import Store          from '../../../../src/data/Store.mjs';
import Model          from '../../../../src/data/Model.mjs';
import SearchField    from '../../../../src/form/field/Search.mjs';
import Toolbar        from '../../../../src/toolbar/Base.mjs';

// `initVnode()` needs the VDOM rig, while Grid/Container child construction resolves ids through Neo.get.
import '../../../../src/manager/Instance.mjs';
import '../../../../src/vdom/Helper.mjs';
import '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

/** @summary Exercises the grid search-toolbar contract without inheriting the standard implementation. */
class ReplacementSearchToolbar extends Toolbar {
    static config = {
        /** @member {String} className='Test.Unit.Grid.SearchToolbarContractReplacement' @protected */
        className: 'Test.Unit.Grid.SearchToolbarContractReplacement'
    }

    /** @member {Number} syncCount=0 */
    syncCount = 0

    /** @summary Counts projection notifications and rejects calls before construction has completed. */
    syncFromStore() {
        if (!this.isConstructed) throw new Error('Search chrome was synchronized before construction');
        ++this.syncCount
    }
}

Neo.setupClass(ReplacementSearchToolbar);

/** @summary Covers the native grid toolbar as a view over Store-owned search intent and grid UI predicates. */
test.describe('Grid record search toolbar', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(instance => {
        if (!instance.isDestroyed) instance.destroy()
    }));

    const create = (module, config) => {
        const instance = Neo.create(module, config);
        owned.push(instance);
        return instance
    };

    const rows = [
        {id: 101, state: 'open',   title: 'Falcon',       summary: 'retry waits',   area: 'grid'},
        {id: 102, state: 'closed', title: 'Falcon',       summary: 'retry needs',   area: 'grid'},
        {id: 103, state: 'open',   title: 'falcon retry', summary: 'stale note',    area: 'Store'},
        {id: 104, state: 'open',   title: 'Worker',       summary: 'Falcon retry',  area: 'Store'},
        {id: 105, state: 'open',   title: 'Queue',        summary: 'ordinary work', area: 'grid'}
    ];

    const storeFor = async (config={}) => {
        const store = create(Store, {
            model: {module: Model, fields: [
                {name: 'id', type: 'Int'}, {name: 'state', type: 'String'},
                {name: 'title', type: 'String'}, {name: 'summary', type: 'String'},
                {name: 'area', type: 'String'}
            ]},
            data: rows,
            ...config
        });
        await store.ready();
        return store
    };

    const gridFor = (store, columns) => create(Grid, {appName, store, columns, width: 500, height: 240});

    const initializedGridFor = async (store, config={}) => {
        const grid = create(Grid, {
            appName,
            columns: [{dataField: 'title', text: 'Title', width: 180}, {dataField: 'summary', text: 'Summary', width: 180}],
            height : 240,
            store,
            width  : 500,
            ...config
        });
        await grid.initVnode();
        grid.mounted = true;
        return grid
    };

    const toolbarFor = async (store, gridContainer=null) => {
        const toolbar = create(SearchToolbar, {appName, store, gridContainer});
        await toolbar.initVnode();
        toolbar.mounted = true;
        return toolbar
    };

    const ids = store => store.items.map(record => record.id);

    const clearIsVisible = toolbar => {
        const clear = toolbar.getItem('clear');
        return Boolean(clear && !clear.hidden)
    };

    test('a new search includes locked grid columns, while searching undisplayed record fields is an explicit choice', async () => {
        const store = await storeFor(),
            grid    = gridFor(store, [
                {dataField: 'state', text: 'Status', width: 100, locked: 'start'},
                {dataField: 'title', text: 'Title', width: 180},
                {dataField: 'area', text: 'Area', width: 100, locked: 'end'}
            ]),
            toolbar = await toolbarFor(store, grid),
            scopeButton = toolbar.getItem('scope');

        expect(toolbar.getSearchFilter()).toBeNull();
        expect(toolbar.getSearchFields()).toEqual(['state', 'title', 'area']);
        expect(scopeButton.text).toBe('Grid columns');
        expect(clearIsVisible(toolbar)).toBe(false);

        toolbar.writeSearch({value: 'closed'});
        expect(ids(store)).toEqual([102]);
        toolbar.writeSearch({value: 'Store'});
        expect(ids(store)).toEqual([103, 104]);
        toolbar.writeSearch({value: 'retry'});
        expect(ids(store)).toEqual([103]);

        toolbar.updateScopeMenu();
        await scopeButton.menuListReady;
        const choices  = scopeButton.menuList.items,
            gridChoice = choices.find(item => item.text === 'Grid columns'),
            allChoice  = choices.find(item => item.text === 'All record fields');

        expect(gridChoice).toBeTruthy();
        expect(allChoice).toBeTruthy();
        expect(choices.some(item => item.text === 'Status')).toBe(true);
        expect(choices.some(item => item.text === 'Area')).toBe(true);
        const menu       = scopeButton.menuList,
            selectedAria = id => menu.createItem(menu.store.get(id), menu.store.indexOf(id))['aria-selected'];
        expect(selectedAria('columns')).toBe(true);
        expect(selectedAria('all')).toBe(false);
        allChoice.handler();

        expect(toolbar.getSearchFilter().fields).toEqual(['id', 'state', 'title', 'summary', 'area']);
        expect(scopeButton.text).toBe('All record fields');
        expect(ids(store)).toEqual([101, 102, 103, 104]);
        expect(clearIsVisible(toolbar)).toBe(false);
        expect(toolbar.getItem('summary').items).toContain(toolbar.getItem('clear'));
        toolbar.updateScopeMenu();
        await scopeButton.menuListReady;
        expect(selectedAria('columns')).toBe(false);
        expect(selectedAria('all')).toBe(true);

        const standaloneStore = await storeFor(),
            standaloneToolbar = await toolbarFor(standaloneStore);
        expect(standaloneToolbar.getSearchFields()).toEqual(['id', 'state', 'title', 'summary', 'area']);
        expect(standaloneToolbar.getSearchFilter()).toBeNull()
    });

    test('query-only search stays in its field, clear preserves settings, and inactive nonempty queries remain explained', async () => {
        const store = await storeFor(),
            grid    = await initializedGridFor(store, {searchToolbar: {}}),
            toolbar = grid.searchToolbar,
            query   = toolbar.getItem('query'),
            summary = toolbar.getItem('summary'),
            entries = toolbar.getItem('entries');

        expect(toolbar.getItem('case').pressed).toBe(false);
        expect(toolbar.getItem('case').getVdomRoot()['aria-pressed']).toBe('false');

        toolbar.writeSearch({value: 'Falcon', fields: ['title'], caseSensitive: true});
        const filter = toolbar.getSearchFilter();
        expect(ids(store)).toEqual([101, 102]);
        expect(query.value).toBe('Falcon');
        expect(toolbar.getItem('case').pressed).toBe(true);
        expect(toolbar.getItem('case').getVdomRoot()['aria-pressed']).toBe('true');
        expect(entries.items).toHaveLength(0);
        expect(summary.hidden).toBe(true);
        expect(clearIsVisible(toolbar)).toBe(false);

        query.clear();
        expect(toolbar.getSearchFilter()).toBe(filter);
        expect(filter.fields).toEqual(['title']);
        expect(filter.caseSensitive).toBe(true);
        expect(filter.disabled).toBe(false);
        expect(filter.effective).toBe(false);
        expect(ids(store)).toEqual([101, 102, 103, 104, 105]);
        expect(summary.hidden).toBe(true);

        toolbar.writeSearch({value: '   '});
        expect(filter.effective).toBe(false);
        expect(summary.hidden).toBe(false);
        expect(entries.items.some(item => item.text === 'Enter a search term')).toBe(true);
        expect(clearIsVisible(toolbar)).toBe(false);

        toolbar.writeSearch({value: 'Falcon'});
        filter.disabled = true;
        expect(query.value).toBe('Falcon');
        expect(summary.hidden).toBe(false);
        expect(entries.items.some(item => item.text === 'Search is disabled by the application')).toBe(true);
        expect(clearIsVisible(toolbar)).toBe(false);
        expect(ids(store)).toEqual([101, 102, 103, 104, 105]);

        filter.disabled = false;
        toolbar.writeSearch({fields: []});
        expect(query.value).toBe('Falcon');
        expect(filter.effective).toBe(false);
        expect(summary.hidden).toBe(false);
        expect(entries.items.some(item => item.text === 'No field is searchable')).toBe(true);
        expect(clearIsVisible(toolbar)).toBe(false);
        expect(ids(store)).toEqual([101, 102, 103, 104, 105])
    });

    test('a Date column remains an explained disabled choice until its fieldText hook makes it searchable', async () => {
        const dateText = value => value.toISOString().slice(0, 10);

        for (const fieldText of [null, {opened: dateText}]) {
            const store = await storeFor({
                    model: {module: Model, fields: [
                        {name: 'id', type: 'Int'}, {name: 'title', type: 'String'}, {name: 'opened', type: 'Date'}
                    ]},
                    data: [
                        {id: 401, title: 'Older', opened: new Date('2026-08-13T00:00:00Z')},
                        {id: 402, title: 'Newer', opened: new Date('2026-10-16T00:00:00Z')}
                    ]
                }),
                grid = await initializedGridFor(store, {
                    columns: [
                        {dataField: 'title', text: 'Title', width: 180},
                        {dataField: 'opened', text: 'Opened', width: 180}
                    ],
                    searchToolbar: {fieldText}
                }),
                toolbar = grid.searchToolbar,
                scopeButton = toolbar.getItem('scope');

            toolbar.updateScopeMenu();
            await scopeButton.menuListReady;
            const dateChoice = scopeButton.menuList.items.find(item => item.id === 'field:opened');

            expect(dateChoice).toBeTruthy();
            expect(toolbar.getSearchFilter()).toBeNull();
            if (!fieldText) {
                expect(store.getSearchRefusal(['opened'])).toBe('unsupported-field');
                expect(dateChoice.text).toBe('Opened (not searchable)');
                expect(dateChoice.disabled).toBe(true);
                expect(toolbar.getSearchFields()).toEqual(['title']);
            } else {
                expect(store.getSearchRefusal(['opened'], fieldText)).toBeNull();
                expect(dateChoice.text).toBe('Opened');
                expect(Boolean(dateChoice.disabled)).toBe(false);
                toolbar.writeSearch({value: '2026-10'});
                dateChoice.handler();
                expect(toolbar.getSearchFilter().fields).toEqual(['opened']);
                expect(toolbar.getSearchFilter().fieldText.opened).toBe(dateText);
                expect(ids(store)).toEqual([402]);
            }
        }
    });

    test('column fields named all and columns remain literal menu choices, distinct from aggregate scopes', async () => {
        const store = await storeFor({
                model: {module: Model, fields: [
                    {name: 'id', type: 'Int'}, {name: 'all', type: 'String'},
                    {name: 'columns', type: 'String'}, {name: 'title', type: 'String'}
                ]},
                data: [
                    {id: 201, all: 'needle', columns: 'other', title: 'other'},
                    {id: 202, all: 'other', columns: 'needle', title: 'other'},
                    {id: 203, all: 'other', columns: 'other', title: 'needle'}
                ]
            }),
            grid = gridFor(store, [
                {dataField: 'all', text: 'All values', width: 120},
                {dataField: 'columns', text: 'Column values', width: 120},
                {dataField: 'title', text: 'Title', width: 120}
            ]),
            toolbar = await toolbarFor(store, grid),
            scopeButton = toolbar.getItem('scope');

        toolbar.writeSearch({value: 'needle'});
        toolbar.updateScopeMenu();
        await scopeButton.menuListReady;
        const choices = scopeButton.menuList.items;

        for (const [name, expectedId] of [['all', 201], ['columns', 202]]) {
            choices.find(item => item.id === name).handler();
            expect(ids(store)).toEqual([201, 202, 203]);
            choices.find(item => item.id === `field:${name}`).handler();
            expect(toolbar.getSearchFilter().fields).toEqual([name]);
            expect(ids(store)).toEqual([expectedId])
        }
    });

    test('two grid hosts share Store-owned search settings and query, case and scope edits preserve disabled state', async () => {
        const store   = await storeFor(),
            firstGrid = gridFor(store, [
                {dataField: 'title', text: 'Title', width: 180},
                {dataField: 'state', text: 'State', width: 100}
            ]),
            secondGrid = gridFor(store, [
                {dataField: 'summary', text: 'Summary', width: 180},
                {dataField: 'area', text: 'Area', width: 100}
            ]),
            first = await toolbarFor(store, firstGrid),
            second = await toolbarFor(store, secondGrid);

        expect(first.getItem('query')).toBeInstanceOf(SearchField);
        expect(first.getSearchFilter()).toBeNull();
        expect(first.getSearchFields()).toEqual(['title', 'state']);
        expect(second.getSearchFields()).toEqual(['summary', 'area']);

        first.writeSearch({value: 'closed'});
        expect(ids(store)).toEqual([102]);
        expect(second.getSearchFields()).toEqual(['title', 'state']);

        expect(first.writeSearch({value: 'Falcon retry', fields: ['title', 'summary'], caseSensitive: false}))
            .toEqual({status: 'written'});
        const filter = store.getFilter(null, 'grid-search');
        expect(filter).toBeInstanceOf(SearchFilter);
        expect(first.getSearchFilter()).toBe(filter);
        expect(second.getSearchFilter()).toBe(filter);
        expect(second.getSearchFields()).toEqual(['title', 'summary']);
        expect(first.getItem('query').value).toBe('Falcon retry');
        expect(second.getItem('query').value).toBe('Falcon retry');
        expect(ids(store)).toEqual([101, 102, 103, 104]);
        first.updateScopeMenu();
        await first.getItem('scope').menuListReady;
        expect(first.getItem('scope').menuList.items.some(item =>
            item.text === 'Searching: Title, Record field: summary')).toBe(true);

        // Application-owned disabled state remains authoritative across toolbar edits.
        filter.disabled = true;
        first.writeSearch({value: 'queue'});
        expect(filter.value).toBe('queue');
        expect(filter.disabled).toBe(true);
        expect(ids(store)).toEqual([101, 102, 103, 104, 105]);

        first.writeSearch({caseSensitive: true});
        expect(filter.caseSensitive).toBe(true);
        expect(filter.disabled).toBe(true);
        first.writeSearch({fields: ['title']});
        expect(filter.fields).toEqual(['title']);
        expect(filter.disabled).toBe(true);
        expect(second.getSearchFields()).toEqual(['title']);
        expect(first.getItem('scope').text).toBe('Title');
        expect(second.getItem('scope').text).toBe('Record field: title');

        filter.disabled = false;
        first.writeSearch({value: 'Falcon retry', caseSensitive: true, fields: ['title', 'summary']});
        expect(ids(store)).toEqual([101, 102, 104]);
        expect(first.getItem('scope').text).toBe('Selected fields (2)');

        // Rebinding a displayed column and attaching another host must not reinterpret the shared scope.
        firstGrid.columns.items.find(column => column.dataField === 'title').dataField = 'area';
        const thirdGrid = gridFor(store, [{dataField: 'state', text: 'Status', width: 100}]),
            third       = await toolbarFor(store, thirdGrid);
        expect(third.getSearchFilter()).toBe(filter);
        expect(third.getSearchFields()).toEqual(['title', 'summary']);
        expect(first.getSearchFields()).toEqual(['title', 'summary']);
        expect(ids(store)).toEqual([101, 102, 104]);
        third.writeSearch({value: 'retry'});
        expect(filter.fields).toEqual(['title', 'summary']);
        expect(ids(store)).toEqual([101, 102, 103, 104]);

        first.destroy();
        expect(second.getSearchFilter()).toBe(filter);
        expect(ids(store)).toEqual([101, 102, 103, 104])
    });

    test('a Grid-owned toolbar updates its scope caption after column changes without rewriting the stored search', async () => {
        const store = await storeFor(),
            grid    = await initializedGridFor(store, {
                columns: [
                    {dataField: 'title', text: 'Title', width: 180},
                    {dataField: 'state', text: 'Status', width: 100}
                ],
                searchToolbar: {}
            }),
            toolbar = grid.searchToolbar,
            titleColumn = grid.columns.get('title'),
            stateColumn = grid.columns.get('state');

        owned.push(stateColumn);
        grid.columns.remove(stateColumn);
        toolbar.writeSearch({value: 'Falcon'});
        const filter = toolbar.getSearchFilter(), scopeButton = toolbar.getItem('scope');
        expect(scopeButton.text).toBe('Grid columns');
        expect(filter.fields).toEqual(['title']);
        expect(ids(store)).toEqual([101, 102, 103]);

        titleColumn.dataField = 'summary';
        expect(scopeButton.text).toBe('Record field: title');
        expect(toolbar.getSearchFilter()).toBe(filter);
        expect(filter.fields).toEqual(['title']);
        expect(ids(store)).toEqual([101, 102, 103]);

        titleColumn.dataField = 'title';
        expect(scopeButton.text).toBe('Grid columns');
        grid.columns.add(stateColumn);
        expect(scopeButton.text).toBe('Title');
        grid.columns.remove(stateColumn);
        expect(scopeButton.text).toBe('Grid columns');
        expect(toolbar.getSearchFilter()).toBe(filter);
        expect(filter.fields).toEqual(['title']);
        expect(ids(store)).toEqual([101, 102, 103])
    });

    test('a replacement toolbar receives constructed-grid, field-rebind and column-collection projections', async () => {
        const store = await storeFor(),
            grid    = await initializedGridFor(store, {
                columns: [
                    {dataField: 'title', text: 'Title', width: 180},
                    {dataField: 'state', text: 'Status', width: 100}
                ],
                searchToolbar: {module: ReplacementSearchToolbar}
            }),
            toolbar = grid.searchToolbar,
            titleColumn = grid.columns.get('title'),
            stateColumn = grid.columns.get('state');

        expect(toolbar).toBeInstanceOf(ReplacementSearchToolbar);
        expect(toolbar).not.toBeInstanceOf(SearchToolbar);
        expect(toolbar.gridContainer).toBe(grid);
        expect(toolbar.store).toBe(store);
        expect(toolbar.syncCount).toBeGreaterThan(0);

        let before = toolbar.syncCount;
        titleColumn.dataField = 'summary';
        expect(toolbar.syncCount).toBeGreaterThan(before);

        before = toolbar.syncCount;
        grid.columns.remove(stateColumn);
        expect(toolbar.syncCount).toBeGreaterThan(before);

        before = toolbar.syncCount;
        grid.columns.add(stateColumn);
        expect(toolbar.syncCount).toBeGreaterThan(before)
    });

    test('application callbacks have no invented field label while property restrictions keep their column caption', async () => {
        const store = await storeFor({filters: [
                {ownerRole: 'application', filterBy: ({item}) => item.id === 105},
                {ownerRole: 'application', property: 'state', value: 'open'}
            ]}),
            grid = await initializedGridFor(store, {
                columns: [
                    {dataField: 'id', text: '#', width: 60},
                    {dataField: 'state', text: 'Status', width: 100}
                ],
                searchToolbar: {}
            });

        expect(ids(store)).toEqual([101, 103, 104]);
        expect(grid.searchToolbar.getItem('entries').items.map(item => item.text))
            .toEqual(['Application restriction', 'Application restriction: Status']);
        expect(clearIsVisible(grid.searchToolbar)).toBe(false)
    });

    test('clear removes every grid filter role while application predicates survive; empty scope stays inert', async () => {
        const store = await storeFor({filters: [
                {ownerRole: 'application', property: 'state', value: 'open'},
                {ownerRole: 'header-inline', property: 'title', operator: 'like', value: 'Falcon'},
                {ownerRole: 'header-picker', property: 'area', operator: 'typedIncluded', value: ['grid']},
                {module: SearchFilter, ownerRole: 'grid-search', property: null, fields: ['title', 'summary'], value: 'Falcon retry'}
            ]}),
            toolbar = await toolbarFor(store),
            appFilter = store.getFilter('state', 'application');

        expect(ids(store)).toEqual([101]);
        expect(clearIsVisible(toolbar)).toBe(true);
        toolbar.getItem('clear').handler();
        expect(store.getFilter('title', 'header-inline')).toBeNull();
        expect(store.getFilter('area', 'header-picker')).toBeNull();
        expect(store.getFilter(null, 'grid-search')).toBeNull();
        expect(store.getFilter('state', 'application')).toBe(appFilter);
        expect(ids(store)).toEqual([101, 103, 104, 105]);
        expect(clearIsVisible(toolbar)).toBe(false);
        expect(toolbar.getItem('entries').items.some(item => item.text.startsWith('Application restriction'))).toBe(true);

        const result = toolbar.writeSearch({value: 'Falcon retry', fields: []});
        expect(result).toEqual({status: 'written'});
        const filter = store.getFilter(null, 'grid-search');
        expect(filter.fields).toEqual([]);
        expect(filter.value).toBe('Falcon retry');
        expect(filter.effective).toBe(false);
        expect(ids(store)).toEqual([101, 103, 104, 105]);
        expect(clearIsVisible(toolbar)).toBe(false);
        expect(toolbar.getItem('entries').items.some(item => item.text === 'No field is searchable')).toBe(true);

        toolbar.writeSearch({fields: ['title']});
        expect(filter.fields).toEqual(['title']);
        expect(filter.effective).toBe(true);
        expect(ids(store)).toEqual([103]);
        expect(clearIsVisible(toolbar)).toBe(false);

        toolbar.writeSearch({value: 'Falcon', caseSensitive: false});
        expect(ids(store)).toEqual([101, 103]);

        const appFilterCount = store.filters.length;
        expect(toolbar.writeSearch({fields: ['missing']})).toEqual({status: 'refused', reason: 'unknown-field'});
        expect(store.filters).toHaveLength(appFilterCount);
        expect(store.getFilter(null, 'grid-search')).toBe(filter);
        expect(filter.fields).toEqual(['title']);
        expect(filter.value).toBe('Falcon');
        expect(toolbar.refusal).toBe('unknown-field');
        expect(toolbar.getItem('entries').items.some(item => item.text === 'The selected search field is no longer available')).toBe(true)
    });

    test('each toolbar removes only its Store listener and recreate/swap projects the destination Store without moving intent', async () => {
        const firstStore = await storeFor({filters: [
                {module: SearchFilter, ownerRole: 'grid-search', property: null, fields: ['title'], value: 'Falcon'}
            ]}),
            secondStore = await storeFor({filters: [
                {module: SearchFilter, ownerRole: 'grid-search', property: null, fields: ['summary'], value: 'ordinary'}
            ]}),
            firstFilter = firstStore.getFilter(null, 'grid-search'),
            secondFilter = secondStore.getFilter(null, 'grid-search'),
            firstToolbar = await toolbarFor(firstStore),
            secondToolbar = await toolbarFor(firstStore);

        expect(firstToolbar.getItem('query').value).toBe('Falcon');
        expect(secondToolbar.getItem('query').value).toBe('Falcon');
        firstToolbar.destroy();

        secondToolbar.store = secondStore;
        expect(secondToolbar.getSearchFilter()).toBe(secondFilter);
        expect(secondToolbar.getItem('query').value).toBe('ordinary');
        expect(firstStore.getFilter(null, 'grid-search')).toBe(firstFilter);
        expect(secondStore.getFilter(null, 'grid-search')).toBe(secondFilter);

        // Subsequent writes on the old Store cannot drive a toolbar that has moved.
        firstFilter.value = 'Queue';
        expect(secondToolbar.getItem('query').value).toBe('ordinary');
        secondFilter.value = 'retry';
        expect(secondToolbar.getItem('query').value).toBe('retry');

        const recreated = await toolbarFor(secondStore);
        expect(recreated.getSearchFilter()).toBe(secondFilter);
        expect(recreated.getItem('query').value).toBe('retry')
    });

    test('adopting a prebuilt toolbar supplies grid defaults without changing an existing stored scope', async () => {
        const store = await storeFor(),
            toolbar = await toolbarFor(store);

        expect(toolbar.gridContainer).toBeNull();
        expect(toolbar.getSearchFilter()).toBeNull();
        const grid = await initializedGridFor(store, {
            columns      : [{dataField: 'title', text: 'Title', width: 180}],
            searchToolbar: toolbar
        });

        expect(grid.searchToolbar).toBe(toolbar);
        expect(toolbar.gridContainer).toBe(grid);
        expect(toolbar.getSearchFields()).toEqual(['title']);
        expect(toolbar.getItem('scope').text).toBe('Grid columns');
        toolbar.writeSearch({value: 'retry'});
        expect(toolbar.getSearchFilter().fields).toEqual(['title']);
        expect(ids(store)).toEqual([103]);

        const searchedStore = await storeFor({filters: [
                {module: SearchFilter, ownerRole: 'grid-search', property: null,
                    fields: ['summary'], value: 'retry', caseSensitive: true}
            ]}),
            filter = searchedStore.getFilter(null, 'grid-search'),
            searchedToolbar = await toolbarFor(searchedStore),
            searchedGrid = await initializedGridFor(searchedStore, {
                columns      : [{dataField: 'title', text: 'Title', width: 180}],
                searchToolbar: searchedToolbar
            });

        expect(searchedGrid.searchToolbar).toBe(searchedToolbar);
        expect(searchedToolbar.gridContainer).toBe(searchedGrid);
        expect(searchedToolbar.getSearchFilter()).toBe(filter);
        expect(filter.fields).toEqual(['summary']);
        expect(filter.value).toBe('retry');
        expect(filter.caseSensitive).toBe(true);
        expect(searchedToolbar.getItem('scope').text).toBe('Record field: summary');
        expect(ids(searchedStore)).toEqual([101, 102, 104])
    });

    test('Grid opt-in, shared Store swap, destroy/recreate and runtime toolbar toggles preserve each Store intent', async () => {
        const firstStore = await storeFor(),
            secondStore  = await storeFor({filters: [
                {module: SearchFilter, ownerRole: 'grid-search', property: null, fields: ['summary'], value: 'ordinary'}
            ]}),
            firstGrid = await initializedGridFor(firstStore),
            secondGrid = await initializedGridFor(firstStore);

        expect(firstGrid.searchToolbar).toBeNull();
        expect(firstGrid.items[0]).toBe(firstGrid.ariaWrapper);

        firstGrid.searchToolbar = {};
        secondGrid.searchToolbar = {};
        const firstToolbar = firstGrid.searchToolbar,
            secondToolbar  = secondGrid.searchToolbar;

        expect(firstToolbar).toBeInstanceOf(SearchToolbar);
        expect(firstGrid.items[0]).toBe(firstToolbar);
        expect(secondGrid.items[0]).toBe(secondToolbar);

        firstToolbar.writeSearch({value: 'Falcon', fields: ['title'], caseSensitive: false});
        const firstFilter = firstStore.getFilter(null, 'grid-search');
        expect(secondToolbar.getSearchFilter()).toBe(firstFilter);
        expect(secondToolbar.getItem('query').value).toBe('Falcon');
        expect(ids(firstStore)).toEqual([101, 102, 103]);

        firstGrid.store = secondStore;
        const secondFilter = secondStore.getFilter(null, 'grid-search');
        expect(firstToolbar.store).toBe(secondStore);
        expect(firstToolbar.getSearchFilter()).toBe(secondFilter);
        expect(firstToolbar.getItem('query').value).toBe('ordinary');
        expect(ids(secondStore)).toEqual([105]);

        firstGrid.destroy();
        const recreatedGrid = await initializedGridFor(secondStore);
        expect(recreatedGrid.searchToolbar).toBeNull();
        recreatedGrid.searchToolbar = {};
        const recreatedToolbar = recreatedGrid.searchToolbar;
        expect(recreatedGrid.items[0]).toBe(recreatedToolbar);
        expect(recreatedToolbar.getSearchFilter()).toBe(secondFilter);
        expect(recreatedToolbar.getItem('query').value).toBe('ordinary');

        // The original grid remains bound to its first Store and its result set after the other grid is rebuilt.
        expect(secondGrid.store).toBe(firstStore);
        expect(secondGrid.searchToolbar.getSearchFilter()).toBe(firstFilter);
        expect(ids(firstStore)).toEqual([101, 102, 103]);

        recreatedGrid.searchToolbar = null;
        expect(recreatedGrid.searchToolbar).toBeNull();
        expect(recreatedGrid.items.includes(recreatedToolbar)).toBe(false);
        expect(recreatedToolbar.isDestroyed).toBe(true);
        secondFilter.value = 'retry';
        expect(recreatedToolbar.getItem('query').value).toBe('ordinary');
        expect(ids(secondStore)).toEqual([101, 102, 104]);

        recreatedGrid.searchToolbar = {};
        expect(recreatedGrid.searchToolbar).not.toBe(recreatedToolbar);
        expect(recreatedGrid.items[0]).toBe(recreatedGrid.searchToolbar);
        expect(recreatedGrid.searchToolbar.getSearchFilter()).toBe(secondFilter);
        expect(recreatedGrid.searchToolbar.getItem('query').value).toBe('retry');
        expect(ids(firstStore)).toEqual([101, 102, 103])
    });

    test('resolves all visible and accessible strings via Catalog/Provider and reconciles filter chips in place', async () => {
        const germanCatalog = {
            'neo.grid.searchToolbar.case.label'              : 'Gg',
            'neo.grid.searchToolbar.case.tooltip'            : 'Groß-/Kleinschreibung beachten',
            'neo.grid.searchToolbar.chip.label'              : '{column} = {value}',
            'neo.grid.searchToolbar.chip.remove'             : 'Filter {column} entfernen',
            'neo.grid.searchToolbar.clear'                   : 'Filter zurücksetzen',
            'neo.grid.searchToolbar.query.label'             : 'Datensätze durchsuchen',
            'neo.grid.searchToolbar.query.placeholder'       : 'Datensätze suchen',
            'neo.grid.searchToolbar.refusal.remoteProjection': 'Suche benötigt lokal geladene Datensätze',
            'neo.grid.searchToolbar.refusal.treePopulation'  : 'Suche für Baumdaten nicht verfügbar',
            'neo.grid.searchToolbar.refusal.unavailable'     : 'Suche für diese Datensätze nicht verfügbar',
            'neo.grid.searchToolbar.refusal.unknownField'    : 'Das ausgewählte Suchfeld ist nicht mehr verfügbar',
            'neo.grid.searchToolbar.refusal.unsupportedField': 'Die ausgewählte Spalte kann nicht durchsucht werden',
            'neo.grid.searchToolbar.restriction'             : 'Anwendungsbeschränkung',
            'neo.grid.searchToolbar.restrictionField'        : 'Anwendungsbeschränkung: {column}',
            'neo.grid.searchToolbar.scope.all'               : 'Alle Datensatzfelder',
            'neo.grid.searchToolbar.scope.allHint'           : 'Alle Datensatzfelder umfasst Werte außerhalb dieser Tabelle',
            'neo.grid.searchToolbar.scope.columns'           : 'Tabellenspalten',
            'neo.grid.searchToolbar.scope.fieldSeparator'    : ' · ',
            'neo.grid.searchToolbar.scope.none'              : 'Keine Suchfelder',
            'neo.grid.searchToolbar.scope.notSearchable'     : '{column} (nicht durchsuchbar)',
            'neo.grid.searchToolbar.scope.recordField'       : 'Datensatzfeld: {field}',
            'neo.grid.searchToolbar.scope.searching'         : 'Suche in: {fields}',
            'neo.grid.searchToolbar.scope.searchingNone'     : 'keine',
            'neo.grid.searchToolbar.scope.selected'          : 'Ausgewählte Felder ({count})',
            'neo.grid.searchToolbar.scope.unnamedColumn'     : 'Unbenannte Spalte',
            'neo.grid.searchToolbar.status.disabled'         : 'Suche wurde von der Anwendung deaktiviert',
            'neo.grid.searchToolbar.status.enterTerm'        : 'Suchbegriff eingeben',
            'neo.grid.searchToolbar.status.noSearchableField': 'Kein Feld ist durchsuchbar'
        };

        // Control-owned defaults and translator context are registered in Catalog manifest
        const manifestEntries = Catalog.getManifest().filter(entry => entry.id.startsWith('neo.grid.searchToolbar.'));
        expect(manifestEntries.length).toBe(Object.keys(SearchToolbar.i18n).length);
        expect(manifestEntries.every(entry => entry.owner === 'Neo.grid.SearchToolbar' && entry.context.length > 0)).toBe(true);
        expect(manifestEntries.find(entry => entry.id === 'neo.grid.searchToolbar.chip.remove')).toMatchObject({
            default: 'Remove {column} filter',
            params : ['column']
        });

        const store = await storeFor({
                model: {module: Model, fields: [
                    {name: 'id', type: 'Int'}, {name: 'state', type: 'String'},
                    {name: 'title', type: 'String'}, {name: 'summary', type: 'String'},
                    {name: 'area', type: 'String'}, {name: 'opened', type: 'Date'}
                ]},
                data   : rows.map(row => ({...row, opened: new Date('2026-10-16T00:00:00Z')})),
                filters: [
                    {ownerRole: 'application', filterBy: ({item}) => item.id !== 999},
                    {ownerRole: 'application', property: 'state', value: 'open'},
                    {ownerRole: 'header-inline', property: 'title', operator: 'like', value: 'Falcon'}
                ]
            }),
            provider = create(LocaleProvider, {
                catalogs: {
                    de     : germanCatalog,
                    'de-AT': {'neo.grid.searchToolbar.clear': 'Filter leeren (AT)'}
                },
                locale: 'en'
            }),
            grid = await initializedGridFor(store, {
                columns: [
                    {dataField: 'title', text: 'Title', width: 160},
                    {dataField: 'state', text: '', width: 100},
                    {dataField: 'opened', text: 'Opened', width: 120}
                ],
                localeProvider: provider,
                searchToolbar : {}
            }),
            toolbar     = grid.searchToolbar,
            query       = toolbar.getItem('query'),
            caseButton  = toolbar.getItem('case'),
            scopeButton = toolbar.getItem('scope'),
            clearButton = toolbar.getItem('clear'),
            entries     = toolbar.getItem('entries');

        toolbar.writeSearch({value: 'Falcon', caseSensitive: true});
        toolbar.updateScopeMenu();
        await scopeButton.menuListReady;

        // Initial English state & chip reference before switch
        expect(query.labelText).toBe('Search records');
        expect(query.placeholderText).toBe('Search records');
        expect(query.getInputEl()['aria-label']).toBe('Search records');
        expect(caseButton.text).toBe('Aa');
        expect(caseButton.ariaLabel).toBe('Match case');
        expect(caseButton.tooltip.text).toBe('Match case');
        expect(caseButton.pressed).toBe(true);
        expect(scopeButton.text).toBe('Grid columns');
        expect(clearButton.text).toBe('Clear filters');

        const chipBefore        = entries.items.find(item => item.ariaLabel === 'Remove Title filter');
        const restrictionBefore = entries.items.find(item => item.text === 'Application restriction');
        expect(chipBefore).toBeTruthy();
        expect(restrictionBefore).toBeTruthy();

        // Live switch en -> de-AT (regional fallback + app-exact clear override)
        provider.locale = 'de-AT';

        expect(query.value).toBe('Falcon');
        expect(query.labelText).toBe('Datensätze durchsuchen');
        expect(query.placeholderText).toBe('Datensätze suchen');
        expect(query.getInputEl()['aria-label']).toBe('Datensätze durchsuchen');
        expect(caseButton.text).toBe('Gg');
        expect(caseButton.ariaLabel).toBe('Groß-/Kleinschreibung beachten');
        expect(caseButton.vdom['aria-label']).toBe('Groß-/Kleinschreibung beachten');
        expect(caseButton.tooltip.text).toBe('Groß-/Kleinschreibung beachten');
        expect(caseButton.pressed).toBe(true);
        expect(scopeButton.text).toBe('Tabellenspalten');
        expect(clearButton.text).toBe('Filter leeren (AT)');

        // Filter chip & restriction reconciled IN PLACE (exact same component instances & ids!)
        const chipAfter = entries.items.find(item => item.id === chipBefore.id);
        expect(chipAfter).toBe(chipBefore);
        expect(chipAfter.text).toBe('Title = Falcon');
        expect(chipAfter.ariaLabel).toBe('Filter Title entfernen');
        expect(chipAfter.vdom['aria-label']).toBe('Filter Title entfernen');

        const restrictionAfter = entries.items.find(item => item.id === restrictionBefore.id);
        expect(restrictionAfter).toBe(restrictionBefore);
        expect(restrictionAfter.text).toBe('Anwendungsbeschränkung');
        expect(entries.items.some(item => item.text === 'Anwendungsbeschränkung: state')).toBe(true);

        // Initialized scope menuList refreshed synchronously on locale switch
        const menuTexts = scopeButton.menuList.items.map(item => item.text).filter(Boolean);
        expect(menuTexts).toContain('Tabellenspalten');
        expect(menuTexts).toContain('Alle Datensatzfelder');
        expect(menuTexts).toContain('Alle Datensatzfelder umfasst Werte außerhalb dieser Tabelle');
        expect(menuTexts).toContain('Unbenannte Spalte');
        expect(menuTexts).toContain('Opened (nicht durchsuchbar)');
        expect(menuTexts).toContain('Suche in: Title · Unbenannte Spalte');

        // Multi-field count, record field fallback, status notices, and refusal notices all localize
        toolbar.writeSearch({fields: ['title', 'summary']});
        expect(scopeButton.text).toBe('Ausgewählte Felder (2)');
        toolbar.updateScopeMenu();
        expect(scopeButton.menuList.items.some(item => item.text === 'Suche in: Title · Datensatzfeld: summary')).toBe(true);

        toolbar.writeSearch({fields: ['summary']});
        expect(scopeButton.text).toBe('Datensatzfeld: summary');

        toolbar.writeSearch({value: '   '});
        expect(entries.items.some(item => item.text === 'Suchbegriff eingeben')).toBe(true);

        toolbar.getSearchFilter().disabled = true;
        expect(entries.items.some(item => item.text === 'Suche wurde von der Anwendung deaktiviert')).toBe(true);
        toolbar.getSearchFilter().disabled = false;

        toolbar.writeSearch({fields: []});
        expect(scopeButton.text).toBe('Keine Suchfelder');
        expect(entries.items.some(item => item.text === 'Kein Feld ist durchsuchbar')).toBe(true);
        toolbar.updateScopeMenu();
        expect(scopeButton.menuList.items.some(item => item.text === 'Suche in: keine')).toBe(true);

        toolbar.writeSearch({fields: ['missing']});
        expect(entries.items.some(item => item.text === 'Das ausgewählte Suchfeld ist nicht mehr verfügbar')).toBe(true);
    });

    test('preserves partial app overrides across locale switches and syncs on dynamic adoption', async () => {
        Catalog.clearEngineCatalogs();
        Catalog.registerEngineCatalog('de', {
            'neo.grid.searchToolbar.case.tooltip'     : 'Engine DE Groß-/Kleinschreibung',
            'neo.grid.searchToolbar.clear'            : 'Engine DE Filter leeren',
            'neo.grid.searchToolbar.query.label'      : 'Engine DE Datensätze durchsuchen',
            'neo.grid.searchToolbar.query.placeholder': 'Engine DE Datensätze suchen',
            'neo.grid.searchToolbar.scope.columns'    : 'Engine DE Spalten'
        });

        try {
            const store    = await storeFor(),
                  provider = create(LocaleProvider, {
                      catalogs: {
                          de: {'neo.grid.searchToolbar.clear': 'App DE Filter löschen'}
                      },
                      locale: 'en'
                  }),
                  grid = await initializedGridFor(store, {
                      localeProvider: provider,
                      searchToolbar : {
                          i18nOverrides: {
                              'neo.grid.searchToolbar.query.placeholder': 'Find bookings'
                          }
                      }
                  }),
                  toolbar = grid.searchToolbar,
                  query   = toolbar.getItem('query');

            expect(query.placeholderText).toBe('Find bookings');
            expect(query.getInputEl()['aria-label']).toBe('Search records');

            provider.locale = 'de-AT';

            // Level-1 instance override survives switch; Level-3 app-base beats Engine; untouched keys use Level-5 Engine base
            expect(query.placeholderText).toBe('Find bookings');
            expect(query.labelText).toBe('Engine DE Datensätze durchsuchen');
            expect(query.getInputEl()['aria-label']).toBe('Engine DE Datensätze durchsuchen');
            expect(toolbar.getItem('clear').text).toBe('App DE Filter löschen');
            expect(toolbar.getItem('scope').text).toBe('Engine DE Spalten');
            expect(toolbar.getItem('case').tooltip.text).toBe('Engine DE Groß-/Kleinschreibung');

            // Standalone toolbar adopted into a German container refreshes immediately
            const adoptedStore = await storeFor(),
                  standalone   = await toolbarFor(adoptedStore),
                  germanHost   = create(Container, {
                      appName,
                      localeProvider: {locale: 'de'},
                      items         : []
                  });

            expect(standalone.getItem('scope').text).toBe('All record fields');
            germanHost.add(standalone);
            expect(standalone.getItem('clear').text).toBe('Engine DE Filter leeren');
            expect(standalone.getItem('case').tooltip.text).toBe('Engine DE Groß-/Kleinschreibung');
        } finally {
            Catalog.clearEngineCatalogs()
        }
    });
});
