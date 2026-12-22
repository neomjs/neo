import {setup} from '../../setup.mjs';

const appName = 'GanttHeaderMenuTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, vnodeInitialising: false}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import AddColumnButton from '../../../../src/gantt/AddColumnButton.mjs';
import Container       from '../../../../src/container/Base.mjs';
import GanttContainer  from '../../../../src/gantt/Container.mjs';
import GanttHeaderMenu from '../../../../src/gantt/HeaderMenu.mjs';
import Grid            from '../../../../src/grid/Container.mjs';
import GridHeaderMenu  from '../../../../src/grid/header/Menu.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import Toolbar         from '../../../../src/toolbar/Base.mjs';
import deCatalog       from '../../../../src/localization/catalogs/de.mjs';

class CustomGanttMenu extends GanttHeaderMenu {
    static config = {
        className: 'Neo.tests.gantt.CustomGanttHeaderMenu'
    }

    getAddTaskColumnItems(ctx) {
        return super.getAddTaskColumnItems(ctx).map(item => ({...item, text: `Field: ${item.text}`}))
    }
}
Neo.setupClass(CustomGanttMenu);

class PlainOverrideMenu extends GridHeaderMenu {
    static config = {
        className: 'Neo.tests.gantt.PlainOverrideHeaderMenu'
    }
}
Neo.setupClass(PlainOverrideMenu);

test.describe('Neo.gantt.HeaderMenu', () => {
    let owned;

    const
        baseColumns = () => [
            {type: 'tree', dataField: 'title', text: 'Task',  width: 200, locked: 'start'},
            {dataField: 'owner',               text: 'Owner', width: 120, locked: 'start'}
        ],
        createStore = () => {
            let store = Neo.create(TaskStore, {
                data: [{
                    id       : 'survey',
                    title    : 'Survey',
                    owner    : 'kofi',
                    startDate: '2027-05-17T00:00:00Z',
                    endDate  : '2027-05-20T00:00:00Z'
                }]
            });
            owned.push(store);
            return store
        },
        createGantt = (config={}) => {
            let gantt = Neo.create(GanttContainer, {
                appName,
                store      : config.store || createStore(),
                taskColumns: baseColumns(),
                timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'},
                ...config
            });
            owned.push(gantt);
            return gantt
        },
        fields      = chart => chart.columns.items.map(col => col.dataField),
        openMenu    = (menu, button=null) => {
            menu.alignTo = async () => {};
            menu.openFor(button);
            menu.mounted = true;
            return menu
        },
        openAddSub  = menu => {
            let row = menu.store.items.find(item => item.id.endsWith('-action-addTaskColumn'));
            expect(row).toBeTruthy();
            expect(row.disabled).toBe(false);
            expect(row.items?.length).toBeGreaterThan(0);
            menu.showSubMenu(menu.getItemId(row.id), row, false);
            let sub = menu.activeSubMenu;
            sub.alignTo = async () => {};
            sub.mounted = true;
            return {row, sub}
        };

    test.beforeEach(() => {
        owned = [];
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test.afterEach(() => {
        owned.reverse().forEach(item => {
            if (!item.isDestroyed) item.destroy()
        })
    });

    test('resolves GanttHeaderMenu via protected loadHeaderMenuModule while keeping Grid clean and explicit modules authoritative', async () => {
        const gantt = createGantt();

        // Off by default on Gantt; loadHeaderMenuModule is not invoked while disabled
        let   loads    = 0;
        const origLoad = gantt.loadHeaderMenuModule.bind(gantt);
        gantt.loadHeaderMenuModule = async () => {
            loads++;
            return origLoad()
        };
        expect(gantt.headerMenu).toBe(false);
        expect(gantt.headerMenuInstance).toBeNull();
        expect(loads).toBe(0);

        // Enabling headerMenu resolves Neo.gantt.HeaderMenu lazily
        gantt.headerMenu = true;
        const menu = await gantt.headerMenuReady;
        expect(loads).toBe(1);
        expect(menu).toBeInstanceOf(GanttHeaderMenu);

        // Class shorthand and {module} both override loadHeaderMenuModule without calling it
        gantt.headerMenu = PlainOverrideMenu;
        const shorthand = await gantt.headerMenuReady;
        expect(loads).toBe(1);
        expect(shorthand).toBeInstanceOf(PlainOverrideMenu);
        expect(shorthand).not.toBeInstanceOf(GanttHeaderMenu);

        gantt.headerMenu = {module: CustomGanttMenu};
        const explicit = await gantt.headerMenuReady;
        expect(loads).toBe(1);
        expect(explicit).toBeInstanceOf(CustomGanttMenu);

        // Rapid toggle cancels a superseded late import
        gantt.headerMenu = false;
        await gantt.headerMenuReady;
        gantt.headerMenu = true;
        const staleFlight = gantt.headerMenuReady;
        gantt.headerMenu = false;
        const [staleResult, finalResult] = await Promise.all([staleFlight, gantt.headerMenuReady]);
        expect(staleResult).toBeNull();
        expect(finalResult).toBeNull();
        expect(gantt.headerMenuInstance).toBeNull();

        // Core Grid header menu remains free of Gantt actions
        const grid = Neo.create(Grid, {
            appName,
            columns   : [{dataField: 'title', text: 'Title', width: 160}],
            headerMenu: true,
            store     : createStore()
        });
        owned.push(grid);
        const gridMenu = await grid.headerMenuReady;
        expect(gridMenu).toBeInstanceOf(GridHeaderMenu);
        expect(gridMenu).not.toBeInstanceOf(GanttHeaderMenu);
        expect(Object.hasOwn(GridHeaderMenu.defaultActions, 'addTaskColumn')).toBe(false)
    });

    test('orders Add task column immediately after Columns, supports direct overrides, localization, and subclassing', async () => {
        const gantt = createGantt({
            headerMenu    : true,
            localeProvider: {locale: 'en', catalogs: {de: deCatalog}}
        });
        const menu  = await gantt.headerMenuReady;
        const owner = gantt.getButton('owner');

        openMenu(menu, owner);
        const actionKeys = () => menu.store.items.map(row => row.id.replace(/^\d+-action-/, ''));
        expect(actionKeys().indexOf('addTaskColumn')).toBe(actionKeys().indexOf('columns') + 1);
        expect(menu.store.items.find(row => row.id.endsWith('-action-addTaskColumn')).text).toBe('Add task column');

        // Reordering via actions works; null removes it; {} restores defaults
        menu.actions = {addTaskColumn: {weight: 15}};
        expect(actionKeys().indexOf('addTaskColumn')).toBeLessThan(actionKeys().indexOf('columns'));

        menu.actions = {addTaskColumn: null};
        expect(actionKeys()).not.toContain('addTaskColumn');

        menu.actions = {};
        expect(actionKeys().indexOf('addTaskColumn')).toBe(actionKeys().indexOf('columns') + 1);

        // German localization translates the command label while descriptors keep their own text
        gantt.localeProvider.locale = 'de';
        const deRow = menu.store.items.find(row => row.id.endsWith('-action-addTaskColumn'));
        expect(deRow.text).toBe('Aufgabenspalte hinzufügen');
        expect(deRow.items.map(item => item.text)).toEqual(['Start', 'End', 'Progress']);

        // Subclass can override getAddTaskColumnItems without copying createActionItems
        const customGantt = createGantt({headerMenu: {module: CustomGanttMenu}});
        const customMenu  = await customGantt.headerMenuReady;
        openMenu(customMenu);
        const customRow = customMenu.store.items.find(row => row.id.endsWith('-action-addTaskColumn'));
        expect(customRow.items.map(item => item.text)).toEqual(['Field: Start', 'Field: End', 'Field: Progress'])
    });

    test('maps catalog key to dataField, disables Add task column when empty, and restores hidden fields via Columns only (AC-1)', async () => {
        const gantt = createGantt({
            addableColumns: {
                addStart   : {dataField: 'startDate', text: 'Planned Start', width: 88, renderer: 'renderTaskDate'},
                endDate    : null,
                percentDone: null,
                startDate  : null
            },
            headerMenu: true
        });
        const menu = await gantt.headerMenuReady;

        const initialColCount = gantt.ariaWrapper.vdom['aria-colcount'];
        openMenu(menu);

        const {sub}       = openAddSub(menu);
        const startRecord = sub.store.items.find(item => item.text === 'Planned Start');
        expect(startRecord.id).toBe(`${menu.opening}-add-addStart`);

        // Activate via the submenu record handler
        startRecord.handler(startRecord);

        expect(fields(gantt)).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(gantt.ariaWrapper.vdom['aria-colcount']).toBe(initialColCount + 1);
        expect(gantt.columns.get('startDate').width).toBe(88);
        expect(gantt.columns.get('startDate').text).toBe('Planned Start');
        expect(Object.keys(gantt.getAddableColumns())).toEqual([]);

        // Re-opening shows Start checked under Columns and disables Add task column (empty catalog)
        openMenu(menu);
        const startChoice = menu.store.items.find(item => item.text === 'Planned Start');
        const addAction   = menu.store.items.find(item => item.id.endsWith('-action-addTaskColumn'));
        expect(startChoice.checked).toBe(true);
        expect(addAction.disabled).toBe(true);
        expect(addAction.items).toBeUndefined();

        // Hiding Start does NOT re-offer addStart; restoring via Columns does not add a duplicate descriptor
        gantt.columns.get('startDate').hidden = true;
        expect(Object.keys(gantt.getAddableColumns())).toEqual([]);
        expect(menu.store.items.find(item => item.text === 'Planned Start').checked).toBe(false);
        expect(menu.store.items.find(item => item.id.endsWith('-action-addTaskColumn')).disabled).toBe(true);

        gantt.columns.get('startDate').hidden = false;
        expect(fields(gantt)).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(gantt.ariaWrapper.vdom['aria-colcount']).toBe(initialColCount + 1)
    });

    test('refreshes open menu on addableColumns changes and fences former invocation, retired record, remapped key, and rebound chart', async () => {
        const
            store  = createStore(),
            ganttA = createGantt({
                store,
                addableColumns: {
                    addStart   : {dataField: 'startDate', text: 'Start A', width: 90, renderer: 'renderTaskDate'},
                    endDate    : null,
                    percentDone: null,
                    startDate  : null
                },
                headerMenu: true
            }),
            ganttB = createGantt({
                store,
                addableColumns: {
                    addStart   : {dataField: 'startDate', text: 'Start B', width: 90, renderer: 'renderTaskDate'},
                    endDate    : null,
                    percentDone: null,
                    startDate  : null
                },
                headerMenu: true
            }),
            menuA  = await ganttA.headerMenuReady;

        // 1. Live catalog refresh & retired record + remapped key fencing
        openMenu(menuA);
        const {sub}            = openAddSub(menuA);
        const staleStartRecord = sub.store.items[0];
        expect(staleStartRecord.text).toBe('Start A');

        // Remap catalog key `addStart` to `endDate` while menu + submenu are open
        ganttA.addableColumns = {
            addStart   : {dataField: 'endDate', text: 'Finish A', width: 95, renderer: 'renderTaskDate'},
            endDate    : null,
            percentDone: null,
            startDate  : null
        };

        // Open submenu refreshed live in place to Finish A
        expect(sub.store.items.map(item => item.text)).toEqual(['Finish A']);

        // Old captured record (retired + remapped field) cannot add either field
        staleStartRecord.handler(staleStartRecord);
        expect(fields(ganttA)).toEqual(['title', 'owner', 'timeline']);

        // 2. Former invocation fencing: reopening invalidates previous invocation's record
        const finishFromOpening1 = sub.store.items[0];
        menuA.activeSubMenu = null;
        menuA.unmount();
        openMenu(menuA);
        openAddSub(menuA);
        finishFromOpening1.handler(finishFromOpening1);
        expect(fields(ganttA)).toEqual(['title', 'owner', 'timeline']);

        // 3. Rebound chart fencing: changing parentComponent invalidates captured handler
        const boundRecord = menuA.activeSubMenu.store.items[0];
        menuA.parentComponent = ganttB;
        boundRecord.handler(boundRecord);
        expect(fields(ganttA)).toEqual(['title', 'owner', 'timeline']);
        expect(fields(ganttB)).toEqual(['title', 'owner', 'timeline']);
        menuA.parentComponent = ganttA;

        // 4. Emptying addableColumns while open disables Add task column and closes the submenu
        ganttA.addableColumns = {endDate: null, percentDone: null, startDate: null};
        expect(menuA.store.items.find(item => item.id.endsWith('-action-addTaskColumn')).disabled).toBe(true);
        expect(menuA.activeSubMenu).toBeNull()
    });

    test('isolates two sibling Gantt charts sharing one Store and keeps menu-off AddColumnButton working (AC-2, AC-3)', async () => {
        const
            store = createStore(),
            host  = Neo.create(Container, {
                appName,
                items: [{
                    module: Toolbar,
                    items : [{module: AddColumnButton, gantt: 'gantt-off', reference: 'app-add-btn'}]
                }, {
                    module     : GanttContainer,
                    reference  : 'gantt-a',
                    headerMenu : true,
                    store,
                    taskColumns: baseColumns(),
                    timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
                }, {
                    module     : GanttContainer,
                    reference  : 'gantt-b',
                    headerMenu : true,
                    store,
                    taskColumns: baseColumns(),
                    timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
                }, {
                    module          : GanttContainer,
                    reference       : 'gantt-off',
                    addColumnControl: true,
                    headerMenu      : false,
                    store,
                    taskColumns     : baseColumns(),
                    timeAxis        : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
                }]
            });
        owned.push(host);

        const
            ganttA   = host.getReference('gantt-a'),
            ganttB   = host.getReference('gantt-b'),
            ganttOff = host.getReference('gantt-off'),
            appBtn   = host.getReference('app-add-btn'),
            menuA    = await ganttA.headerMenuReady,
            menuB    = await ganttB.headerMenuReady;

        // Add Start on chart A only
        ganttA.columns.get('owner').hidden = true;
        openMenu(menuA);
        const {sub: subA} = openAddSub(menuA);
        const startA      = subA.store.items.find(item => item.text === 'Start');
        startA.handler(startA);

        expect(fields(ganttA)).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(ganttA.columns.get('owner').hidden).toBe(true);
        expect(fields(ganttB)).toEqual(['title', 'owner', 'timeline']);
        expect(Object.keys(ganttB.getAddableColumns())).toEqual(['startDate', 'endDate', 'percentDone']);

        // Chart B's menu still offers Start cleanly
        openMenu(menuB);
        expect(menuB.store.items.find(item => item.id.endsWith('-action-addTaskColumn')).items.map(i => i.text))
            .toEqual(['Start', 'End', 'Progress']);

        // With headerMenu: false, both application-hosted AddColumnButton and standalone addColumnControl work
        expect(ganttOff.headerMenuInstance).toBeNull();
        appBtn.focus = () => {};
        expect(appBtn.selectColumn({key: 'startDate'})).toBe(true);
        expect(fields(ganttOff)).toEqual(['title', 'owner', 'startDate', 'timeline']);

        const standaloneBtn = ganttOff.addColumnToolbar.getReference('add-column-button');
        standaloneBtn.focus = () => {};
        expect(standaloneBtn.selectColumn({key: 'endDate'})).toBe(true);
        expect(fields(ganttOff)).toEqual(['title', 'owner', 'startDate', 'endDate', 'timeline'])
    });

    for (const headerMenu of [false, true]) {
        test(`a chart with headerMenu: ${headerMenu} leaves no component behind`, async () => {
            const
                count = () => Neo.manager.Component.getCount(),
                start = count(),
                gantt = createGantt({headerMenu});

            await gantt.headerMenuReady;

            // The first rows bring the dependency layer into the body's vdom
            gantt.view.availableHeight = 200;
            gantt.body.createRowPool();
            expect(gantt.body.getVdomRoot().cn.at(-1).componentId).toBe(gantt.dependencyLayer.id);

            gantt.destroy();
            expect(count()).toBe(start)
        })
    }
});
