import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import AddColumn       from '../../../../src/gantt/AddColumn.mjs';
import AddColumnButton from '../../../../src/gantt/AddColumnButton.mjs';
import GanttContainer  from '../../../../src/gantt/Container.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';

const appName = 'GanttAddColumnTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

test.describe('Neo.gantt.Container add-column control', () => {
    let gantt;

    const
        FIELD   = AddColumn.addColumnField,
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
        fields  = () => gantt.columns.items.map(col => col.dataField);

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test.afterEach(() => {
        gantt?.destroy();
        gantt = null
    });

    test('is off by default: no add-column cell, and the locked columns are the task columns (AC-4)', () => {
        create();

        expect(gantt.addColumnControl).toBe(false);
        expect(gantt.getTimelineLockedColumns()).toEqual(gantt.taskColumns);
        expect(fields()).not.toContain(FIELD)
    });

    test('switched on, a last task header hosts the add-column button; switched off, it goes', () => {
        create({addColumnControl: true});

        const locked = gantt.columns.lockedStartColumns.map(col => col.dataField);
        expect(locked).toEqual(['title', 'owner', FIELD]);

        const button = gantt.headerWrapper.getButton(FIELD);
        expect(button).toBeInstanceOf(AddColumnButton);
        expect(button.sortable).toBe(false);
        expect(button.resizable).toBe(false);
        expect(button.ariaLabel).toBe('Add column');
        expect(button.getVdomRoot().title).toBe('Add column');
        expect(gantt.taskColumns.map(col => col.dataField)).toEqual(['title', 'owner']);

        gantt.addColumnControl = false;
        expect(fields()).not.toContain(FIELD)
    });

    test('the menu omits columns already shown, and a picked column leaves it (AC-3)', async () => {
        create({addColumnControl: true, addableColumns: {owner: {dataField: 'owner', text: 'Owner'}}});

        expect(Object.keys(gantt.getAddableColumns())).toEqual(['startDate', 'endDate', 'percentDone']);

        const button = gantt.headerWrapper.getButton(FIELD);
        button.updateMenu();
        await button.menuListReady;
        expect(button.menuList.items.map(item => item.text)).toEqual(['Start', 'End', 'Progress']);

        expect(gantt.addTaskColumn('startDate')).toBe(true);
        expect(gantt.addTaskColumn('startDate')).toBe(false);
        expect(gantt.addTaskColumn('owner')).toBe(false);
        expect(Object.keys(gantt.getAddableColumns())).toEqual(['endDate', 'percentDone']);

        gantt.addTaskColumn('endDate');
        gantt.addTaskColumn('percentDone');

        const next = gantt.headerWrapper.getButton(FIELD);
        next.updateMenu();
        await next.menuListReady;
        expect(next.menuList.items.map(item => item.text)).toEqual(['All columns shown']);
        expect(next.menuList.items[0].disabled).toBe(true)
    });

    test('a width the user dragged before the add survives it (AC-2)', () => {
        create({addColumnControl: true});

        // What Resizable#onDragEnd leaves on the header: the width lives on the button, not on the descriptor
        gantt.headerWrapper.getButton('owner').set({flex: 'none', width: 333});

        gantt.addTaskColumn('startDate');

        expect(gantt.taskColumns.map(col => [col.dataField, col.width])).toEqual([
            ['title', 200], ['owner', 333], ['startDate', 110]
        ]);
        expect(gantt.headerWrapper.getButton('owner').width).toBe(333);
        expect(gantt.columns.lockedStartColumns.map(col => col.dataField)).toEqual(['title', 'owner', 'startDate', FIELD])
    });

    test('the add keeps the displayed column order', () => {
        create({addColumnControl: true});

        gantt.columns.move(1, 0);
        gantt.addTaskColumn('endDate');

        expect(gantt.taskColumns.map(col => col.dataField)).toEqual(['owner', 'title', 'endDate'])
    });

    test('renderTaskDate shows the day in the axis time zone', () => {
        create();

        expect(gantt.renderTaskDate({value: '2027-05-17T00:00:00Z'})).toMatch(/17/);
        expect(gantt.renderTaskDate({value: null})).toBe('')
    })
});
