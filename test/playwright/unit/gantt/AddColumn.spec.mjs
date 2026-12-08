import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import AddColumnButton from '../../../../src/gantt/AddColumnButton.mjs';
import Container       from '../../../../src/container/Base.mjs';
import GanttContainer  from '../../../../src/gantt/Container.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import Toolbar         from '../../../../src/toolbar/Base.mjs';

const appName = 'GanttAddColumnTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

test.describe('Neo.gantt.Container add-column control', () => {
    let gantt, host;

    const
        columns = () => [
            {type: 'tree', dataField: 'title', text: 'Task',  width: 200, locked: 'start'},
            {dataField: 'owner',               text: 'Owner', width: 120, locked: 'start'}
        ],
        create  = config => gantt = Neo.create(GanttContainer, {
            appName,
            store      : Neo.create(TaskStore, {data: [{
                id: 'survey', title: 'Survey', startDate: '2027-05-17T00:00:00Z', endDate: '2027-05-20T00:00:00Z'
            }]}),
            taskColumns: columns(),
            timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'},
            ...config
        }),
        fields  = (chart=gantt) => chart.columns.items.map(col => col.dataField);

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test.afterEach(() => {
        host?.destroy();
        host = null;
        gantt?.destroy();
        gantt = null
    });

    test('is off by default: no chrome toolbar and locked columns are strictly real task columns (AC-4)', () => {
        create();

        expect(gantt.addColumnControl).toBe(false);
        expect(gantt.addColumnToolbar).toBeNull();
        expect(gantt.getTimelineLockedColumns()).toEqual(gantt.taskColumns);
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['title', 'owner']);
        expect(fields()).toEqual(['title', 'owner', 'timeline'])
    });

    test('toggling addColumnControl mounts chrome outside ariaWrapper and never rebuilds columns or shifts aria-colcount (AC-1)', () => {
        create();

        const
            initialColumns  = [...gantt.columns.items],
            initialHeaders  = [...gantt.headerWrapper.headerStart.items],
            initialColCount = gantt.ariaWrapper.vdom['aria-colcount'];

        gantt.addColumnControl = true;

        expect(gantt.addColumnToolbar).toBeInstanceOf(Toolbar);
        expect(gantt.items.indexOf(gantt.addColumnToolbar)).toBeLessThan(gantt.items.indexOf(gantt.ariaWrapper));
        expect(gantt.ariaWrapper.items).not.toContain(gantt.addColumnToolbar);

        const button = gantt.addColumnToolbar.getReference('add-column-button');
        expect(button).toBeInstanceOf(AddColumnButton);
        expect(button.text).toBe('Add column');
        expect(button.resolveGantt()).toBe(gantt);

        // Zero dummy column added; real column and header instances plus aria-colcount stay untouched
        expect(gantt.columns.items).toEqual(initialColumns);
        expect(gantt.headerWrapper.headerStart.items).toEqual(initialHeaders);
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['title', 'owner']);
        expect(gantt.ariaWrapper.vdom['aria-colcount']).toBe(initialColCount);

        gantt.addColumnControl = false;

        expect(gantt.addColumnToolbar).toBeNull();
        expect(gantt.columns.items).toEqual(initialColumns);
        expect(gantt.headerWrapper.headerStart.items).toEqual(initialHeaders);
        expect(gantt.ariaWrapper.vdom['aria-colcount']).toBe(initialColCount)
    });

    test('construct-time addColumnControl mounts chrome outside ariaWrapper with zero dummy column and cleans up on destroy', async () => {
        create({addColumnControl: true});

        const
            toolbar = gantt.addColumnToolbar,
            button  = toolbar.getReference('add-column-button');

        expect(toolbar).toBeInstanceOf(Toolbar);
        expect(gantt.items.indexOf(toolbar)).toBeLessThan(gantt.items.indexOf(gantt.ariaWrapper));
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['title', 'owner']);
        expect(fields()).toEqual(['title', 'owner', 'timeline']);

        button.updateMenu();
        await button.menuListReady;
        const menuList = button.menuList;

        gantt.destroy();
        gantt = null;

        expect(toolbar.isDestroyed).toBe(true);
        expect(button.isDestroyed).toBe(true);
        expect(menuList.isDestroyed).toBe(true)
    });

    test('picking a column adds exactly one real column, increments aria-colcount by one, omits shown columns, and restores focus (AC-2, AC-3)', async () => {
        create({addColumnControl: true, addableColumns: {owner: {dataField: 'owner', text: 'Owner'}}});

        expect(Object.keys(gantt.getAddableColumns())).toEqual(['startDate', 'endDate', 'percentDone']);

        const
            button          = gantt.addColumnToolbar.getReference('add-column-button'),
            initialColCount = gantt.ariaWrapper.vdom['aria-colcount'];
        let focusCalls = 0;

        button.focus = () => { focusCalls++ };

        button.updateMenu();
        await button.menuListReady;
        expect(button.menuList.items.map(item => item.text)).toEqual(['Start', 'End', 'Progress']);

        // Selecting via the persistent button adds exactly one real column and returns focus to the same button
        expect(button.selectColumn({key: 'startDate'})).toBe(true);
        expect(focusCalls).toBe(1);
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['title', 'owner', 'startDate']);
        expect(fields()).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(gantt.ariaWrapper.vdom['aria-colcount']).toBe(initialColCount + 1);

        // Escape dismissal returns focus to the same persistent button
        button.onMenuKeyDown({key: 'Escape'});
        expect(focusCalls).toBe(2);

        // Already-shown, unknown, and inherited prototype keys are rejected
        expect(gantt.addTaskColumn('startDate')).toBe(false);
        expect(gantt.addTaskColumn('owner')).toBe(false);
        expect(gantt.addTaskColumn('toString')).toBe(false);
        expect(Object.keys(gantt.getAddableColumns())).toEqual(['endDate', 'percentDone']);

        gantt.addTaskColumn('endDate');
        gantt.addTaskColumn('percentDone');

        button.updateMenu();
        await button.menuListReady;
        expect(button.menuList.items.map(item => item.text)).toEqual(['All columns shown']);
        expect(button.menuList.items[0].disabled).toBe(true)
    });

    test('a width the user dragged and displayed column order survive addTaskColumn (AC-2)', () => {
        create({addColumnControl: true});

        // What Resizable#onDragEnd leaves on the header: the width lives on the button, not on the descriptor
        gantt.headerWrapper.getButton('owner').set({flex: 'none', width: 333});
        gantt.columns.move(1, 0);

        gantt.addTaskColumn('startDate');

        expect(gantt.taskColumns.map(col => [col.dataField, col.width])).toEqual([
            ['owner', 333], ['title', 200], ['startDate', 110]
        ]);
        expect(gantt.headerWrapper.getButton('owner').width).toBe(333);
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['owner', 'title', 'startDate'])
    });

    test('adding a task field preserves a grouped hidden leaf and its resized width', () => {
        create({taskColumns: [columns()[0], {text: 'Details', columns: [
            columns()[1], {dataField: 'days', text: 'Days', width: 70}
        ]}]});
        gantt.getButton('owner').set({width: 219, flex: 'none'});
        gantt.columns.get('owner').hidden = true;
        gantt.addTaskColumn('startDate');
        const owner = gantt.columns.get('owner');
        expect(owner.hidden).toBe(true);
        expect(owner.headerGroup.text).toBe('Details');
        owner.hidden = false;
        expect(gantt.getButton('owner').width).toBe(219)
    });

    test('explicit gantt binding isolates two sibling Gantt charts and refuses missing targets (AC-2)', () => {
        const makeGantt = ref => ({
            module   : GanttContainer,
            reference: ref,
            store    : Neo.create(TaskStore, {data: [{
                id: 'survey', title: 'Survey', startDate: '2027-05-17T00:00:00Z', endDate: '2027-05-20T00:00:00Z'
            }]}),
            taskColumns: columns(),
            timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
        });

        host = Neo.create(Container, {
            appName,
            items: [{
                module: Toolbar,
                items : [
                    {module: AddColumnButton, gantt: 'gantt-a', reference: 'btn-a'},
                    {module: AddColumnButton, gantt: 'gantt-b', reference: 'btn-b'},
                    {module: AddColumnButton, gantt: 'missing', reference: 'btn-missing'}
                ]
            }, makeGantt('gantt-a'), makeGantt('gantt-b')]
        });

        const
            ganttA     = host.getReference('gantt-a'),
            ganttB     = host.getReference('gantt-b'),
            btnA       = host.getReference('btn-a'),
            btnB       = host.getReference('btn-b'),
            btnMissing = host.getReference('btn-missing');

        btnA.focus = () => {};
        btnB.focus = () => {};

        expect(btnA.resolveGantt()).toBe(ganttA);
        expect(btnB.resolveGantt()).toBe(ganttB);
        expect(btnMissing.resolveGantt()).toBeNull();

        expect(btnA.selectColumn({key: 'startDate'})).toBe(true);
        expect(fields(ganttA)).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(fields(ganttB)).toEqual(['title', 'owner', 'timeline']);

        expect(btnB.selectColumn({key: 'endDate'})).toBe(true);
        expect(fields(ganttA)).toEqual(['title', 'owner', 'startDate', 'timeline']);
        expect(fields(ganttB)).toEqual(['title', 'owner', 'endDate', 'timeline'])
    });

    test('rebinding gantt dismisses stale menu and fences stale item handlers across charts', async () => {
        const makeChart = (ref, extraField, extraText) => ({
            module        : GanttContainer,
            reference     : ref,
            addableColumns: {
                extra: {dataField: extraField, text: extraText, width: 110, renderer: 'renderTaskDate'}
            },
            store      : Neo.create(TaskStore, {data: [{
                id: 'survey', title: 'Survey', startDate: '2027-05-17T00:00:00Z', endDate: '2027-05-20T00:00:00Z'
            }]}),
            taskColumns: columns(),
            timeAxis   : {start: '2027-05-17', end: '2027-05-24', timeZone: 'UTC', tickUnit: 'day'}
        });

        host = Neo.create(Container, {
            appName,
            items: [
                {
                    module: Toolbar,
                    items : [{module: AddColumnButton, reference: 'shared-btn'}]
                },
                makeChart('chart-a', 'startDate', 'Chart A Start'),
                makeChart('chart-b', 'endDate',   'Chart B End')
            ]
        });

        const
            chartA = host.getReference('chart-a'),
            chartB = host.getReference('chart-b'),
            button = host.getReference('shared-btn');

        button.focus = () => {};
        button.gantt = chartA;

        button.updateMenu();
        await button.menuListReady;
        button.menuList.hidden = false;

        const staleExtraItem = button.menuList.items.find(item => item.id === 'extra');
        expect(staleExtraItem?.text).toBe('Chart A Start');
        expect(typeof staleExtraItem?.handler).toBe('function');

        // Rebind to chartB while chartA's menu was open
        button.gantt = chartB;

        // (a) Stale menu is dismissed and cleared on target switch
        expect(button.menuList.hidden).toBe(true);
        expect(button.menuList.items).toEqual([]);

        // (b) Invoking the captured stale handler from chartA returns false and mutates neither chart
        expect(staleExtraItem.handler()).toBe(false);
        expect(fields(chartA)).toEqual(['title', 'owner', 'timeline']);
        expect(fields(chartB)).toEqual(['title', 'owner', 'timeline']);

        // Mismatched expectedDataField is also fenced even when expectedGantt matches
        expect(button.selectColumn({expectedDataField: 'startDate', expectedGantt: chartB, key: 'extra'})).toBe(false);
        expect(fields(chartB)).toEqual(['title', 'owner', 'timeline']);

        // (c) Rebuilding/opening menu on chartB shows chartB's descriptor and adds chartB's endDate column
        button.updateMenu();
        await button.menuListReady;
        button.menuList.hidden = false;

        const freshExtraItem = button.menuList.items.find(item => item.id === 'extra');
        expect(freshExtraItem?.text).toBe('Chart B End');
        expect(freshExtraItem.handler()).toBe(true);
        expect(fields(chartA)).toEqual(['title', 'owner', 'timeline']);
        expect(fields(chartB)).toEqual(['title', 'owner', 'endDate', 'timeline']);

        // Direct selectColumn({key}) without optional expected args still targets the current chart
        expect(button.selectColumn({key: 'startDate'})).toBe(true);
        expect(fields(chartB)).toEqual(['title', 'owner', 'endDate', 'startDate', 'timeline']);
        expect(fields(chartA)).toEqual(['title', 'owner', 'timeline'])
    });

    test('renderTaskDate shows the day in the axis time zone and returns null when empty', () => {
        create();

        let epochFormatted = gantt.renderTaskDate({value: new Date(0)});

        expect(gantt.renderTaskDate({value: new Date('2027-05-17T00:00:00Z')})).toMatch(/17/);
        expect(gantt.renderTaskDate({value: '2027-05-17T00:00:00Z'})).toMatch(/17/);
        expect(epochFormatted).toBeTruthy();
        expect(gantt.renderTaskDate({value: 0})).toBe(epochFormatted);
        expect(gantt.renderTaskDate({value: null})).toBe(null);
        expect(gantt.renderTaskDate({value: ''})).toBe(null)
    })
});
