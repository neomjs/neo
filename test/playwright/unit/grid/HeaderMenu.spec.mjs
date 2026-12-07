import {setup} from '../../setup.mjs';
const appName = 'GridHeaderMenuTest';
setup({neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, vnodeInitialising: false}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import DomEvent        from '../../../../src/manager/DomEvent.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';
import Grid            from '../../../../src/grid/Container.mjs';
import Store           from '../../../../src/data/Store.mjs';
import Filter          from '../../../../src/collection/Filter.mjs';
import HeaderMenu      from '../../../../src/grid/header/Menu.mjs';
import Menu            from '../../../../src/grid/header/plugin/Menu.mjs';
import NumberContainer from '../../../../src/filter/NumberContainer.mjs';
import VNodeUtil       from '../../../../src/util/VNode.mjs';

class ReducedMenu extends HeaderMenu {
    static config = {className: 'Neo.tests.grid.header.ReducedCommands'}
    static defaultActions = {...HeaderMenu.defaultActions, sortDesc: null, archivedCommand: null}

    placeControl() {}
}
Neo.setupClass(ReducedMenu);

/** @summary Real host composition, typed ownership and source projection before browser input evidence. */
test.describe('Grid header value menu', () => {
    let owned, locale;
    const storeFor = (data=[{id: 1, status: 'Open'}, {id: 2, status: 'Closed'}], config={}) => {
        const store = Neo.create(Store, {keyProperty: 'id', data,
            model: {fields: [{name: 'id'}, {name: 'status'}, {name: 'other'}]}, ...config});
        owned.push(store);
        return store
    };
    const gridFor = (store, config={}) => {
        const grid = Neo.create(Grid, {appName, store, width: 400, height: 160,
            columns: [{dataField: 'status', text: 'Status', width: 180}, {dataField: 'other', text: 'Other', width: 180}], ...config});
        owned.push(grid);
        return grid
    };
    const menuFor = async grid => {
        const header = grid.getButton('status');
        await expect.poll(() => header.getPlugin('plugin-grid-header-menu')).toBeTruthy();
        const menu = header.getPlugin('plugin-grid-header-menu');
        menu.createSurface();
        menu.refreshOptions();
        return {header, menu}
    };
    test.beforeEach(() => {
        owned = [];
        locale = {present: Object.hasOwn(Neo.config, 'locale'), value: Neo.config.locale}
    });
    test.afterEach(() => {
        owned.reverse().forEach(item => {if (!item.isDestroyed) item.destroy()});
        if (locale.present) Neo.config.locale = locale.value;
        else delete Neo.config.locale
    });

    test('default stays native; opt-in composes sibling buttons inside one columnheader and keeps native focus identity', async () => {
        const source = storeFor(), grid = gridFor(source), header = grid.getButton('status');
        expect(header.vdom.tag).toBe('button');
        expect(header.vdom.role).toBe('columnheader');
        expect(header.vdom['aria-colindex']).toBe(1);
        expect(header.getPlugin('plugin-grid-header-menu')).toBeNull();
        grid.columnMenu = true;
        const {menu} = await menuFor(grid);
        expect(header.vdom.id).toBe(`${header.id}__wrapper`);
        expect(header.vdom.role).toBe('columnheader');
        expect(header.vdom['aria-labelledby']).toBe(header.id);
        expect(header.vdom['aria-colindex']).toBe(1);
        expect(header.parent.getVdomItemsRoot().cn.find(node => node.componentId === header.id).id).toBe(header.vdom.id);
        expect(header.getVdomRoot().id).toBe(header.id);
        expect(header.getVdomRoot().tag).toBe('button');
        expect(header.getVdomRoot().role).toBeUndefined();
        expect(header.getVdomRoot()['aria-colindex']).toBeUndefined();
        expect(header.vdom.cls).toContain('neo-draggable');
        expect(menu.trigger.getVdomRoot().tag).toBe('button');
        expect(header.vdom.cn[1].componentId).toBe(menu.trigger.id);
        header.width = 210;
        expect(header.wrapperStyle.width).toBe('210px');
        expect(header.getVdomRoot().width).toBeUndefined();
        grid.columnMenu = false;
        expect(menu.isDestroyed).toBe(true);
        expect(header.getPlugin('plugin-grid-header-menu')).toBeNull()
    });

    test('a subclass can remove default commands and open on a header without a toolbar control', async () => {
        const grid   = gridFor(storeFor(), {headerMenu: {module: ReducedMenu}}),
              menu   = await grid.headerMenuReady,
              button = grid.getButton('status'),
              ctx    = {button, column: grid.columns.get('status'), store: grid.store},
              ids    = context => menu.getActionItems(context).map(row => row.id);
        expect(ids(ctx)).toContain('0-action-sortAsc');
        expect(ids(ctx)).not.toContain('0-action-sortDesc');
        expect(ids({store: grid.store})).not.toContain('0-action-archivedCommand');
        menu.actions = {sortDesc: {text: 'Restored', handler: 'sortDescending'}};
        expect(ids(ctx)).toContain('0-action-sortDesc');
        expect(menu.control).toBeNull();
        menu.alignTo = async () => {}; // No main-thread layout in the unit runtime.
        menu.openFor(button);
        expect(menu.invocation.button).toBe(button);
        expect(menu.align.target).toBe(button.id)
    });

    test('rapid headerMenu toggles install one recovery control and disabling retires it', async () => {
        const grid = gridFor(storeFor()), toolbarCount = grid.items.length;
        grid.headerMenu = true;
        const first = grid.headerMenuReady;
        grid.headerMenu = false;
        grid.headerMenu = true;
        const [, current] = await Promise.all([first, grid.headerMenuReady]);
        expect(grid.items.filter(item => item.cls.includes('neo-grid-columns-control'))).toEqual([current.control]);
        for (const column of grid.columns.items) column.hidden = true;
        expect(grid.centerColumns).toHaveLength(0);
        const control = current.control;
        grid.headerMenu = false;
        await grid.headerMenuReady;
        expect(current.isDestroyed).toBe(true);
        expect(control.isDestroyed).toBe(true);
        expect(grid.headerMenuInstance).toBeNull();
        expect(grid.items).toHaveLength(toolbarCount);
        expect(grid.centerColumns.map(column => column.dataField)).toEqual(['status'])
    });

    test('disabling rendered menus retires trigger references before the next flight, and re-enabling creates live triggers', async () => {
        const grid       = gridFor(storeFor(), {columnMenu: true, showHeaderFilters: true}),
              headers    = ['status', 'other'].map(field => grid.getButton(field)),
              menusReady = () => headers.every(header => header.getPlugin('plugin-grid-header-menu'));

        await expect.poll(menusReady).toBe(true);
        await grid.initVnode();
        grid.mounted = true;
        await grid.headerToolbar.promiseUpdate();

        const retiredIds = headers.map(header => header.getPlugin('plugin-grid-header-menu').trigger.id);
        for (const id of retiredIds) {
            expect(VNodeUtil.createMap(grid.vnode).has(id)).toBe(true)
        }

        grid.columnMenu = false;
        for (const id of retiredIds) expect(InstanceManager.get(id)).toBeNull();
        for (const header of headers) expect(header.getPlugin('plugin-grid-header-menu')).toBeNull();
        // An ancestor can land before the headers' removal flight: its walk must already be safe.
        expect(() => VNodeUtil.createMap(grid.headerToolbar.vnode)).not.toThrow();
        await grid.headerToolbar.promiseUpdate();
        const disabledMap = VNodeUtil.createMap(grid.vnode);
        for (const id of retiredIds) expect(disabledMap.has(id)).toBe(false);

        grid.columnMenu = true;
        await expect.poll(menusReady).toBe(true);
        await grid.headerToolbar.promiseUpdate();
        const triggers   = headers.map(header => header.getPlugin('plugin-grid-header-menu').trigger),
              enabledMap = VNodeUtil.createMap(grid.vnode);
        for (const trigger of triggers) {
            expect(retiredIds).not.toContain(trigger.id);
            expect(enabledMap.has(trigger.id)).toBe(true);
            expect(InstanceManager.get(trigger.id)).toBe(trigger)
        }

        const liveIds = triggers.map(trigger => trigger.id);
        expect(() => grid.destroy()).not.toThrow();
        for (const id of liveIds) expect(InstanceManager.get(id)).toBeNull()
    });

    test('typed undefined survives options normalization; inline and application contributions remain intact', async () => {
        const source = storeFor([{id: 1, status: undefined}, {id: 2, status: null}, {id: 3, status: 'Open'}]);
        source.filters = [{property: 'status', operator: '!=', value: 'Closed'},
            {property: 'status', ownerRole: 'header-inline', operator: 'like', value: null},
            {property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [undefined]}];
        const before = source.filters.filter(filter => filter.ownerRole !== 'header-picker'),
            {menu}   = await menuFor(gridFor(source, {columnMenu: true}));
        menu.onSelectionChange({selection: [menu.getOptionKey(undefined)]});
        expect(source.getFilter('status', 'header-picker').value).toEqual([undefined]);
        expect(source.filters).toEqual([...before, source.getFilter('status', 'header-picker')]);
        menu.onSelectionChange({selection: []});
        expect(source.filters).toEqual(before)
    });

    test('a combined source/columns/menu batch settles lazy configs before updating physical headers', async () => {
        const grid = gridFor(storeFor());
        grid.set({store: storeFor(), columns: [
            {dataField: 'status', text: 'Status', width: 180}, {dataField: 'other', text: 'Other', width: 180}
        ], columnMenu: true});
        const {header} = await menuFor(grid);
        expect(header.columnMenu).toBe(true);
        expect(grid.toJSON().columnMenu).toBe(true);
        expect(grid.columns.items[0].toJSON().columnMenu).toBeNull();
        expect(header.toJSON().columnMenu).toBe(true)
    });

    test('the inline writer accepts a default Auto field beside the picker contribution', () => {
        const source = storeFor(), grid = gridFor(source);
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Open']}];
        grid.getButton('status').changeFilterValue({value: 'Open'});
        expect(source.getFilter('status', 'header-inline').value).toBe('Open');
        expect(source.getFilter('status', 'header-picker').value).toEqual(['Open'])
    });

    test('column overrides and locked field retarget use the same observable physical header', async () => {
        const grid = gridFor(storeFor(), {columnMenu: true, columns: [
            {dataField: 'status', text: 'Status', width: 180, locked: 'start', columnMenu: false},
            {dataField: 'other', text: 'Other', width: 180}
        ]}), header = grid.getButton('status');
        expect(header.columnMenu).toBe(false);
        grid.columnMenu = false;
        grid.columnMenu = true;
        expect(header.columnMenu).toBe(false);
        grid.columns.items.find(column => column.dataField === 'status').dataField = 'id';
        expect(grid.getButton('id')).toBe(header);
        expect(header.dataField).toBe('id')
    });

    test('two hosts share selection and contextual counts, including selected zero-count values', async () => {
        const source = storeFor();
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Missing']}];
        const a   = await menuFor(gridFor(source, {columnMenu: true})), b = await menuFor(gridFor(source, {columnMenu: true}));
        const key = a.menu.getOptionKey('Missing');
        expect(a.menu.valuePicker.selection).toEqual([key]);
        expect(b.menu.valuePicker.selection).toEqual([key]);
        expect(a.menu.optionsStore.get(key).count).toBe(0);
        expect(b.menu.optionsStore.get(key).count).toBe(0);
        expect(a.menu.optionsStore.count).toBe(3);
        a.menu.onSelectionChange({selection: []});
        b.menu.refreshOptions();
        expect(b.menu.valuePicker.selection).toEqual([])
    });

    test('each open-surface toggle counts once across contribution creation, edits and removal', async () => {
        const source = storeFor(), {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        menu.surface.align = null;
        menu.surface.hidden = false;
        const getValues = source.getFilterValues.bind(source);
        let   counts    = 0;
        source.getFilterValues = (...args) => {counts++; return getValues(...args)};
        for (const values of [['Open'], ['Open'], ['Open', 'Closed'], ['Closed'], [], []]) {
            counts = 0;
            const selection = values.map(value => menu.getOptionKey(value));
            menu.onSelectionChange({selection});
            await Promise.resolve();
            expect(counts).toBe(1);
            expect(menu.valuePicker.selection).toEqual(selection);
            expect(menu.surface.getItem('clear').hidden).toBe(!selection.length)
        }
    });

    test('outside mouse and touch observers use global transport and detach on each close', async () => {
        const grid = gridFor(storeFor(), {columnMenu: true}), {menu} = await menuFor(grid),
              app  = grid.app, previous = app.mainView;
        app.mainView = grid;
        try {
            for (let cycle=0; cycle<2; cycle++) {
                menu.syncOutsideListener(true);
                for (const name of ['mousedown', 'touchstart']) {
                    const listeners = DomEvent.items[grid.id][name];
                    expect(listeners.filter(listener => listener.scope === menu)).toHaveLength(1);
                    expect(listeners.find(listener => listener.scope === menu).mounted).toBe(true)
                }
                menu.syncOutsideListener(false);
                for (const name of ['mousedown', 'touchstart']) {
                    expect(DomEvent.items[grid.id][name].filter(listener => listener.scope === menu)).toEqual([])
                }
            }
        } finally {
            app.mainView = previous
        }
    });

    test('numeric options sort numerically, including selected zero-count values and infinities', async () => {
        const source = storeFor([20, 2, 100, 10, 1, Infinity, -Infinity].map((status, id) => ({id, status})));
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [3]}];
        const {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(
            [-Infinity, 1, 2, 3, 10, 20, 100, Infinity].map(value => menu.getOptionKey(value)));
        expect(menu.optionsStore.get(menu.getOptionKey(3)).count).toBe(0);
        expect(menu.valuePicker.selection).toEqual([menu.getOptionKey(3)])
    });

    test('Date options sort by epoch rather than weekday labels', async () => {
        const values = ['2026-10-16', '2026-10-13', '2026-10-12'].map(value => new Date(value + 'T12:00:00Z')),
              source = storeFor(values.map((status, id) => ({id, status}))),
              {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(
            [values[2], values[1], values[0]].map(value => menu.getOptionKey(value)))
    });

    test('Date labels show local dates at exact midnight and time for every other timestamp', async () => {
        Neo.config.locale = 'en-US';
        const midnight = new Date(2026, 0, 15), timed = new Date(2026, 0, 15, 13, 14, 15),
              second   = new Date(2026, 0, 15, 0, 0, 1), millisecond = new Date(2026, 0, 15, 0, 0, 0, 1),
              absent   = new Date(2026, 0, 16, 13, 14, 15),
              source   = storeFor([timed, midnight, millisecond, second, new Date(midnight)]
                  .map((status, id) => ({id, status})));
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [absent]}];
        const {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        for (const [value, label, count] of [
            [midnight, 'Jan 15, 2026', 2], [millisecond, 'Jan 15, 2026, 12:00:00 AM', 1],
            [second, 'Jan 15, 2026, 12:00:01 AM', 1], [timed, 'Jan 15, 2026, 1:14:15 PM', 1],
            [absent, 'Jan 16, 2026, 1:14:15 PM', 0]
        ]) {
            const option = menu.optionsStore.get(menu.getOptionKey(value));
            expect(option.label).toBe(label);
            expect(option.value).toBeInstanceOf(Date);
            expect(option.value.getTime()).toBe(value.getTime());
            expect(option.count).toBe(count)
        }
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(
            [midnight, millisecond, second, timed, absent].map(value => menu.getOptionKey(value)));
        menu.onSelectionChange({selection: [menu.getOptionKey(timed)]});
        expect(source.getFilter('status', 'header-picker').value).toEqual([timed]);
        expect(source.count).toBe(1)
    });

    test('UTC-midnight Date labels preserve calendar days and keep local-midnight keys distinct', async () => {
        Neo.config.locale = 'en-US';
        const calendar = new Date('2026-10-13'), local = new Date(2026, 9, 13), absent = new Date('2026-10-14'),
              timed    = ['01:00:00', '00:01:00', '00:00:01', '00:00:00.001']
                  .map(time => new Date(`2026-10-13T${time}Z`)).filter(value => value.getTime() !== local.getTime()),
              source   = storeFor(['2026-10-13', new Date(calendar), local, ...timed]
                  .map((status, id) => ({id, status})), {model: {fields: [
                      {name: 'id'}, {name: 'status', type: 'Date'}, {name: 'other'}
                  ]}});
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [absent]}];
        const {menu}   = await menuFor(gridFor(source, {columnMenu: true})), calendarKey = menu.getOptionKey(calendar),
              localKey = menu.getOptionKey(local), distinct = calendar.getTime() !== local.getTime();
        expect(menu.optionsStore.get(calendarKey).label).toBe('Oct 13, 2026');
        expect(menu.optionsStore.get(calendarKey).value.getTime()).toBe(calendar.getTime());
        expect(menu.optionsStore.get(calendarKey).count).toBe(distinct ? 2 : 3);
        expect(menu.optionsStore.get(localKey).label).toBe('Oct 13, 2026');
        expect(menu.optionsStore.get(menu.getOptionKey(absent)).label).toBe('Oct 14, 2026');
        expect(menu.optionsStore.get(menu.getOptionKey(absent)).count).toBe(0);
        for (const value of timed) {
            const option = menu.optionsStore.get(menu.getOptionKey(value));
            expect(option.label).toBe(new Intl.DateTimeFormat('en-US', {dateStyle: 'medium', timeStyle: 'medium'}).format(value));
            expect(option.value.getTime()).toBe(value.getTime());
            expect(option.count).toBe(1)
        }
        if (distinct) {
            expect(localKey).not.toBe(calendarKey);
            menu.onSelectionChange({selection: [localKey]});
            expect(source.getFilter('status', 'header-picker').value).toEqual([local]);
            expect(source.count).toBe(1)
        }
        menu.onSelectionChange({selection: [calendarKey]});
        expect(source.getFilter('status', 'header-picker').value).toEqual([calendar]);
        expect(source.count).toBe(distinct ? 2 : 3);
        Neo.config.locale = 'de-DE';
        menu.refreshOptions();
        expect(menu.optionsStore.get(calendarKey).label).toBe('13.10.2026');
        expect(menu.valuePicker.selection).toEqual([calendarKey])
    });

    test('blank, null and undefined labels keep distinct typed keys and filter values', async () => {
        const values = ['', null, undefined, '(blank)', 'null', 'undefined'],
              source = storeFor(values.map((status, id) => ({id, status})), {autoInitRecords: false}),
              {menu} = await menuFor(gridFor(source, {columnMenu: true})),
              keys   = values.map(value => menu.getOptionKey(value));
        expect(new Set(keys).size).toBe(values.length);
        expect(keys.map(key => menu.optionsStore.get(key).label)).toEqual(
            ['(blank)', '(null)', '(undefined)', '(blank)', 'null', 'undefined']);
        for (let index=0; index<values.length; index++) {
            menu.onSelectionChange({selection: [keys[index]]});
            expect(source.getFilter('status', 'header-picker').value[0]).toBe(values[index]);
            expect(source.count).toBe(1);
            expect(menu.optionsStore.get(keys[index]).count).toBe(1)
        }
        expect(source.allItems.items.map(item => item.status)).toEqual(values)
    });

    test('other scalar labels keep their plain string form without calling the column renderer', async () => {
        const values = ['<em>literal</em>', ' ', 12.5, -Infinity, Infinity, false, true],
              source = storeFor(values.map((status, id) => ({id, status}))),
              grid   = gridFor(source, {columnMenu: true});
        let renders = 0;
        grid.columns.items[0].renderer = () => {renders++; return 'Rendered cell'};
        const {menu} = await menuFor(grid);
        expect(values.map(value => menu.optionsStore.get(menu.getOptionKey(value)).label)).toEqual(
            ['<em>literal</em>', ' ', '12.5', '-Infinity', 'Infinity', 'false', 'true']);
        menu.refreshOptions();
        expect(renders).toBe(0)
    });

    test('existing Date options follow locale changes while their identity, counts and selection stay intact', async () => {
        Neo.config.locale = 'en-US';
        const midnight = new Date(2026, 0, 15), timed = new Date(2026, 0, 15, 13, 14, 15),
              source   = storeFor([midnight, timed].map((status, id) => ({id, status})));
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [timed]}];
        const {menu} = await menuFor(gridFor(source, {columnMenu: true})),
              keys   = [midnight, timed].map(value => menu.getOptionKey(value)),
              labels = () => keys.map(key => menu.optionsStore.get(key).label);
        expect(labels()).toEqual(['Jan 15, 2026', 'Jan 15, 2026, 1:14:15 PM']);
        Neo.config.locale = 'de-DE';
        menu.refreshOptions();
        expect(labels()).toEqual(['15.01.2026', '15.01.2026, 13:14:15']);
        Neo.config.locale = 'default';
        menu.refreshOptions();
        expect(labels()).toEqual([
            new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'}).format(midnight),
            new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'medium'}).format(timed)
        ]);
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(keys);
        expect(keys.map(key => menu.optionsStore.get(key).count)).toEqual([1, 1]);
        expect(menu.valuePicker.selection).toEqual([keys[1]]);
        expect(source.getFilter('status', 'header-picker').value).toEqual([timed])
    });

    test('mixed types stay grouped and label fallback uses natural numeric collation', async () => {
        const date = new Date('2026-10-12T12:00:00Z'), values = ['Value 10', undefined, 10, null, date,
            'Value 2', true, 2, false, 'Value 02'], source = storeFor(values.map((status, id) => ({id, status})), {autoInitRecords: false}),
            {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(
            [false, true, date, null, 2, 10, 'Value 02', 'Value 2', 'Value 10', undefined].map(value => menu.getOptionKey(value)));
        source.data = [...values].reverse().map((status, id) => ({id, status}));
        menu.refreshOptions();
        expect(menu.optionsStore.items.map(item => item.key)).toEqual(
            [false, true, date, null, 2, 10, 'Value 02', 'Value 2', 'Value 10', undefined].map(value => menu.getOptionKey(value)))
    });

    test('a high-cardinality options population keeps offscreen records raw beyond the visible cap', async () => {
        const source   = storeFor(Array.from({length: 1003}, (_, id) => ({id, status: `Value ${id}`}))),
            {menu}     = await menuFor(gridFor(source, {columnMenu: true})),
            population = menu.optionsStore.allItems || menu.optionsStore;
        expect(menu.optionsStore.autoInitRecords).toBe(false);
        expect(population.count).toBe(1003);
        expect(menu.optionsStore.count).toBe(1000);
        const tail = population._items[1002];
        expect(tail.isRecord).toBeFalsy();
        expect(menu.optionsStore.get(menu.getOptionKey('Value 0')).isRecord).toBe(true);
        expect(population._items[1002]).toBe(tail);
        expect(tail.isRecord).toBeFalsy()
    });

    test('source replacement, field retarget and external replacement read current intent without writes', async () => {
        const first = storeFor(), second = storeFor([{id: 3, status: 'Next', other: 'Else'}]),
            grid    = gridFor(first, {columnMenu: true}), {header, menu} = await menuFor(grid);
        menu.onSelectionChange({selection: [menu.getOptionKey('Open')]});
        const previous = first.getFilter('status', 'header-picker');
        grid.store = second;
        menu.refreshOptions();
        expect(menu.valuePicker.selection).toEqual([]);
        expect(first.getFilter('status', 'header-picker')).toBe(previous);
        second.filters = [{property: 'other', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Else']}];
        header.dataField = 'other';
        menu.refreshOptions();
        expect(menu.valuePicker.selection).toEqual([menu.getOptionKey('Else')]);
        second.filters = [{property: 'other', ownerRole: 'application', operator: 'typedIncluded', value: ['Else']}];
        menu.refreshOptions();
        expect(menu.valuePicker.selection).toEqual([]);
        expect(second.getFilter('other', 'header-picker')).toBeNull()
    });

    test('disposing the host leaves its source contribution alive', async () => {
        const source = storeFor(), {menu} = await menuFor(gridFor(source, {columnMenu: true}));
        menu.onSelectionChange({selection: [menu.getOptionKey('Open')]});
        const filter = source.getFilter('status', 'header-picker'), optionsStore = menu.optionsStore, surface = menu.surface;
        menu.destroy();
        expect(source.isDestroyed).toBeFalsy();
        expect(source.getFilter('status', 'header-picker')).toBe(filter);
        expect(optionsStore.isDestroyed).toBe(true);
        expect(surface.isDestroyed).toBe(true)
    });

    test('opening waits for the composed header and retirement cancels the pending surface', async () => {
        const source = storeFor(), grid = gridFor(source, {columnMenu: true}), header = grid.getButton('status');
        await expect.poll(() => header.getPlugin('plugin-grid-header-menu')).toBeTruthy();
        const menu = header.getPlugin('plugin-grid-header-menu');
        let settle;
        header.parent.promiseUpdate = () => new Promise(resolve => {settle = resolve});
        const flight = menu.open();
        await Promise.resolve();
        expect(menu.surface).toBeNull();
        header.columnMenu = false;
        settle();
        await expect(flight).rejects.toBe(Neo.isDestroyed);
        expect(menu.isDestroyed).toBe(true);
        expect(source.filters).toEqual([])
    });

    test('Escape at the header cancels a pending open before it allocates the surface', async () => {
        const source = storeFor(), grid = gridFor(source, {columnMenu: true}), header = grid.getButton('status');
        await expect.poll(() => header.getPlugin('plugin-grid-header-menu')).toBeTruthy();
        const menu = header.getPlugin('plugin-grid-header-menu');
        let settle;
        header.parent.promiseUpdate = () => new Promise(resolve => {settle = resolve});
        const flight = menu.open();
        menu.onHeaderKeyDown({key: 'Escape'});
        settle();
        await flight;
        expect(menu.surface).toBeNull();
        expect(source.filters).toEqual([])
    });

    for (const reason of ['remote-projection', 'incomplete-population', 'raw-complex-fields', 'noncanonical-field',
        'unsupported-value', 'tree-population', 'unknown-field']) {
        test(`refusal ${reason} renders a message and admits no contribution`, async () => {
            const source = storeFor();
            source.getFilterValues = () => ({refused: true, reason});
            const {menu} = await menuFor(gridFor(source, {columnMenu: true}));
            expect(menu.surface.getItem('status').hidden).toBe(false);
            expect(menu.valuePicker.hidden).toBe(true);
            menu.onSelectionChange({selection: [menu.getOptionKey('Open')]});
            expect(source.filters.length).toBe(0)
        })
    }

    test('a captured intent cannot cross source or field identity even when labels are equal', async () => {
        const first = storeFor(), second = storeFor([{id: 3, status: 'Open', other: 'Open'}]),
            grid    = gridFor(first, {columnMenu: true}), {header, menu} = await menuFor(grid), oldKey = menu.getOptionKey('Open');
        grid.store = second;
        menu.refreshOptions();
        menu.onSelectionChange({selection: [oldKey]});
        expect(second.getFilter('status', 'header-picker')).toBeNull();
        const statusKey = menu.getOptionKey('Open');
        second.filters = [{property: 'other', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Open']}];
        header.dataField = 'other';
        menu.refreshOptions();
        menu.onSelectionChange({selection: [statusKey]});
        const current = second.getFilter('other', 'header-picker');
        menu.onSelectionChange({selection: [], removed: [statusKey]});
        expect(second.getFilter('other', 'header-picker')).toBe(current);
        expect(current.value).toEqual(['Open'])
    });

    test('a closed surface discards captured intents when its source tuple changes', async () => {
        const first = storeFor(), second = storeFor(), grid = gridFor(first, {columnMenu: true}),
            {menu}  = await menuFor(grid), oldKey = menu.getOptionKey('Open');
        second.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Closed']}];
        const intended = second.getFilter('status', 'header-picker');
        expect(menu.surface.hidden).toBe(true);
        grid.store = second;
        menu.onSelectionChange({selection: [oldKey]});
        menu.onSelectionChange({selection: [], removed: [oldKey]});
        expect(second.getFilter('status', 'header-picker')).toBe(intended);
        expect(intended.value).toEqual(['Closed']);
        menu.refreshOptions();
        expect(menu.valuePicker.selection).toEqual([menu.getOptionKey('Closed')])
    });

    test('option identity and literal labels survive Model normalization', async () => {
        const source = storeFor(), value = '<em>retained</em>';
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: [value]}];
        const {menu} = await menuFor(gridFor(source, {columnMenu: true})), key = menu.getOptionKey(value);
        expect(menu.optionsStore.get(key).label).toBe(value);
        expect(menu.valuePicker.selection).toEqual([key]);
        menu.onSelectionChange({selection: [key]});
        expect(source.getFilter('status', 'header-picker').value).toEqual([value])
    });

    test('the host writes a Date bucket as a Date and keeps its numeric epoch option distinct', async () => {
        const date = new Date('2026-01-01T00:00:00Z'), source = storeFor([
            {id: 1, status: date}, {id: 2, status: date.getTime()}, {id: 3, status: new Date(date)}
        ]), {menu} = await menuFor(gridFor(source, {columnMenu: true})), key = menu.getOptionKey(date);
        expect(key).not.toBe(menu.getOptionKey(date.getTime()));
        menu.onSelectionChange({selection: [key]});
        const value = source.getFilter('status', 'header-picker').value[0];
        expect(value).toBeInstanceOf(Date);
        expect(value.getTime()).toBe(date.getTime());
        expect(source.count).toBe(2)
    });

    test('operator-capable inline controls repaint both children without echo events', () => {
        const field = Neo.create(NumberContainer, {appName, value: 12, operator: '>', fieldConfig: {disabledChars: null}});
        owned.push(field);
        let events = 0;
        field.on('change', () => events++);
        field.on('operatorChange', () => events++);
        field.suspendEvents = true;
        field.set({value: 34, operator: '<'});
        field.suspendEvents = false;
        expect(field.items[0].value).toBe('<');
        expect(field.items[0].text).toBe('<');
        expect(field.items[1].value).toBe(34);
        expect(events).toBe(0)
    });

    test('a header marks only an effective header-owned contribution on its field, with or without a menu', () => {
        const source = storeFor(), grid = gridFor(source, {showHeaderFilters: true}), header = grid.getButton('status'),
            other    = grid.getButton('other'), marked = () => header.cls.includes('neo-grid-column-filtered');
        expect([header.isFiltered, marked()]).toEqual([false, false]);
        header.changeFilterValue({value: 'Op'});
        expect([header.isFiltered, marked(), other.isFiltered]).toEqual([true, true, false]);
        // A cleared field keeps its contribution with an empty value, which no longer narrows the rows
        header.changeFilterValue({value: ''});
        expect(source.getFilter('status', 'header-inline').value).toBe('');
        expect([header.isFiltered, marked()]).toEqual([false, false]);
        source.filters = [...source.filters, {property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Open']}];
        expect([header.isFiltered, marked()]).toEqual([true, true]);
        // Application predicates and the record search are not a column's own state
        source.filters = [{property: 'status', operator: '!=', value: 'Closed'}, {property: 'other', ownerRole: 'application', value: 'x'}];
        expect([header.isFiltered, other.isFiltered]).toEqual([false, false])
    });

    test('the trigger label and glyph follow the header state, which the menu does not own', async () => {
        const source = storeFor(), {header, menu} = await menuFor(gridFor(source, {columnMenu: true})),
            label    = () => menu.trigger.vdom['aria-label'];
        expect([label(), menu.trigger.text]).toEqual(['Filter Status', '▿']);
        // The surface is closed: its own refresh path is inert, the header's state still follows the Store
        menu.surface.hidden = true;
        source.filters = [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Open']}];
        expect([header.isFiltered, label(), menu.trigger.text]).toEqual([true, 'Filter Status, active', '▾']);
        source.filters = [];
        expect([header.isFiltered, label(), menu.trigger.text]).toEqual([false, 'Filter Status', '▿'])
    });

    test('a recreated header and a swapped Store start from the current contributions', () => {
        const picker = value => ({property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value}),
            source   = storeFor(undefined, {filters: [picker(['Open'])]}), grid = gridFor(source);
        expect(grid.getButton('status').isFiltered).toBe(true);
        grid.columns = [{dataField: 'other', text: 'Other', width: 180}, {dataField: 'status', text: 'Status', width: 180}];
        expect(grid.getButton('status').isFiltered).toBe(true);
        const next = storeFor();
        grid.store = next;
        expect(grid.getButton('status').isFiltered).toBe(false);
        next.filters = [picker(['Closed'])];
        expect(grid.getButton('status').isFiltered).toBe(true);
        source.filters = [];
        expect(grid.getButton('status').isFiltered).toBe(true)
    });

    test('a locked header follows its column filters like a centre one', () => {
        const picker = (property, value) => ({property, ownerRole: 'header-picker', operator: 'typedIncluded', value}),
            source   = storeFor(), grid = gridFor(source, {columns: [
                {dataField: 'status', text: 'Status', width: 120, locked: 'start'},
                {dataField: 'other',  text: 'Other',  width: 120},
                {dataField: 'id',     text: 'Id',     width: 120, locked: 'end'}]}),
            filtered = () => ['status', 'other', 'id'].map(field => grid.getButton(field).isFiltered);
        // The locked headers live in their own region toolbars, outside the centre one
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(['other']);
        source.filters = [picker('status', ['Open']), picker('id', [1])];
        expect(filtered()).toEqual([true, false, true]);
        source.filters = [];
        expect(filtered()).toEqual([false, false, false])
    });

    test('a header rebound to another field derives that field\'s state, in both directions', () => {
        const source = storeFor(undefined, {filters: [{property: 'status', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Open']}]}),
            grid     = gridFor(source), status = grid.getButton('status'), other = grid.getButton('other'),
            column   = field => grid.columns.items.find(item => item.dataField === field);
        expect([status.isFiltered, other.isFiltered]).toEqual([true, false]);
        // No Store event fires: the rebind alone must move the state with the field
        column('status').dataField = 'id';
        expect(status.isFiltered).toBe(false);
        column('other').dataField = 'status';
        expect(other.isFiltered).toBe(true)
    });

    test('a filtered header describes itself as filtered, with or without a menu', () => {
        const source  = storeFor(), grid = gridFor(source, {columnMenu: true, showHeaderFilters: true}), header = grid.getButton('status'),
            described = () => header.vdom['aria-description'];
        expect(described()).toBe(undefined);
        header.changeFilterValue({value: 'Op'});
        expect(described()).toBe('Filtered');
        expect(header.getVdomRoot()['aria-description']).toBeUndefined();
        header.changeFilterValue({value: ''});
        expect(described()).toBe(undefined)
    });

    test('menu-disabled headers show the off hint only when the grid has at least one menu-enabled column', async () => {
        const prevAlign = Neo.main.DomAccess.align;
        Neo.main.DomAccess.align = async () => {};
        try {
            const source = storeFor(),
                grid     = gridFor(source, {
                    columns: [
                        {dataField: 'status', text: 'Status', width: 180, columnMenu: false},
                        {dataField: 'other',  text: 'Other',  width: 180}
                    ]
                }),
                wrapper  = grid.headerWrapper,
                status   = grid.getButton('status'),
                other    = grid.getButton('other');

            status.parent.promiseUpdate = () => Promise.resolve();

            // Default-off grid: zero menu-enabled columns -> no prevent-default class and no hint surface
            expect(wrapper.hasColumnMenus()).toBe(false);
            expect(status.cls).not.toContain('neo-grid-menu-hint');
            expect(other.cls).not.toContain('neo-grid-menu-hint');
            wrapper.onHeaderContextMenu({path: [{id: status.id, cls: status.cls}]});
            wrapper.onHeaderKeyDown({key: 'ContextMenu', path: [{id: status.id, cls: status.cls}]});
            expect(wrapper.getMenuPlugin()).toBeNull();

            // Enable menus on the grid: `other` inherits true, `status` keeps explicit false and gets `neo-grid-menu-hint`
            grid.columnMenu = true;
            await expect.poll(() => other.getPlugin('plugin-grid-header-menu')).toBeTruthy();
            expect(wrapper.hasColumnMenus()).toBe(true);
            expect(status.cls).toContain('neo-grid-menu-hint');
            expect(other.cls).not.toContain('neo-grid-menu-hint');
            expect(wrapper.cls).not.toContain('neo-grid-has-column-menus');
            expect(status.columnMenu).toBe(false);
            expect(status.menuRootWrapped).toBe(false);
            expect(status.getPlugin('plugin-grid-header-menu')).toBeNull();

            // Opening the value menu on `other`, then right-clicking `status` reuses `otherMenu.surface` in hint mode
            const otherMenu = other.getPlugin('plugin-grid-header-menu');
            otherMenu.createSurface();
            otherMenu.refreshOptions();
            otherMenu.surface.align = null;
            otherMenu.surface.hidden = false;

            wrapper.onHeaderContextMenu({path: [{id: status.id, cls: status.cls}]});
            await expect.poll(() => otherMenu.hintTarget === status && otherMenu.surface.hidden === false).toBe(true);
            expect(otherMenu.surface.cls).toContain('neo-grid-column-menu-hint');
            expect(otherMenu.surface.cls).not.toContain('neo-grid-column-menu');
            expect(otherMenu.surface.align).toMatchObject({edgeAlign: 't0-b0', axisLock: true, target: status.id});
            expect(otherMenu.surface.vdom['aria-label']).toBe('Filter Status');
            expect(otherMenu.surface.getItem('search').hidden).toBe(true);
            expect(otherMenu.valuePicker.hidden).toBe(true);
            expect(otherMenu.surface.getItem('status').hidden).toBe(false);
            expect(otherMenu.surface.getItem('status').html).toBe('Value filtering is off for this column.');

            // Escape dismisses the hint; Shift+F10 reopens it; right-clicking `other` closes the hint
            wrapper.onHeaderKeyDown({key: 'Escape', path: [{id: status.id, cls: status.cls}]});
            expect(otherMenu.surface.hidden).toBe(true);
            expect(otherMenu.hintTarget).toBeNull();

            wrapper.onHeaderKeyDown({key: 'F10', shiftKey: true, path: [{id: status.id, cls: status.cls}]});
            await expect.poll(() => otherMenu.hintTarget === status && otherMenu.surface.hidden === false).toBe(true);

            wrapper.onHeaderContextMenu({path: [{id: other.id, cls: other.cls}]});
            expect(otherMenu.surface.hidden).toBe(true);
            expect(otherMenu.hintTarget).toBeNull();

            // Inline filter field contextmenu inside a menu-disabled header is not intercepted as a header hint
            status.showHeaderFilter = true;
            wrapper.onHeaderContextMenu({path: [{id: status.filterField.id, cls: status.filterField.cls}, {id: status.id, cls: status.cls}]});
            expect(otherMenu.surface.hidden).toBe(true);

            // Disabling all column menus removes `neo-grid-menu-hint` and closes any open hint
            await otherMenu.openHint(status);
            const surface = otherMenu.surface;
            expect(surface.hidden).toBe(false);
            grid.columnMenu = false;
            expect(wrapper.hasColumnMenus()).toBe(false);
            expect(status.cls).not.toContain('neo-grid-menu-hint');
            expect(otherMenu.isDestroyed).toBe(true);
            expect(surface.isDestroyed).toBe(true)
        } finally {
            Neo.main.DomAccess.align = prevAlign
        }
    });

    test('enabling columnMenu at runtime wraps headers synchronously and coalesces sibling hint sync (#19965)', async () => {
        const errors    = [],
              origError = console.error;
        console.error = (...args) => {
            errors.push(args);
            origError(...args)
        };

        try {
            const source = storeFor(),
                  grid   = gridFor(source),
                  status = grid.getButton('status'),
                  other  = grid.getButton('other');

            await grid.initVnode();
            grid.mounted = true;

            let   otherHintToggles = 0;
            const origOtherToggle  = other.toggleCls.bind(other);
            other.toggleCls = (cls, add) => {
                if (cls === 'neo-grid-menu-hint' && add === true) otherHintToggles++;
                return origOtherToggle(cls, add)
            };

            // 1. Grid-wide runtime enable: `other` never transiently receives `neo-grid-menu-hint` mid-loop,
            // and both headers wrap synchronously before their plugins finish loading.
            grid.columnMenu = true;
            expect(otherHintToggles).toBe(0);
            expect(status.menuRootWrapped).toBe(true);
            expect(other.menuRootWrapped).toBe(true);
            await expect.poll(() => status.getPlugin('plugin-grid-header-menu') && other.getPlugin('plugin-grid-header-menu')).toBeTruthy();
            await grid.headerToolbar.promiseUpdate();
            expect(status.vnode.id).toBe(`${status.id}__wrapper`);
            expect(other.vnode.id).toBe(`${other.id}__wrapper`);

            // 2. Single-button runtime transition from `neo-grid-menu-hint` -> `columnMenu: true`:
            // wraps root before `syncColumnMenuState` strips `neo-grid-menu-hint` so no child root-mismatch diff occurs.
            const grid2 = gridFor(source, {
                      columnMenu: true,
                      columns   : [
                          {dataField: 'status', text: 'Status', width: 180},
                          {dataField: 'other',  text: 'Other',  width: 180, columnMenu: false}
                      ]
                  }),
                  other2 = grid2.getButton('other');

            await grid2.initVnode();
            grid2.mounted = true;
            expect(other2.cls).toContain('neo-grid-menu-hint');
            expect(other2.menuRootWrapped).toBe(false);

            other2.columnMenu = true;
            expect(other2.menuRootWrapped).toBe(true);
            expect(other2.cls).not.toContain('neo-grid-menu-hint');
            await expect.poll(() => other2.getPlugin('plugin-grid-header-menu')).toBeTruthy();
            await grid2.headerToolbar.promiseUpdate();
            expect(other2.vnode.id).toBe(`${other2.id}__wrapper`);
            expect(errors).toEqual([])
        } finally {
            console.error = origError
        }
    })
});
