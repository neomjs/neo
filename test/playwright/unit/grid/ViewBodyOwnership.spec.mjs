/**
 * @file test/playwright/unit/grid/ViewBodyOwnership.spec.mjs
 * @summary `grid.View` creates and owns all 1-3 bodies (`region: 'start'|'center'|'end'`) and
 * `grid.header.Wrapper` creates and owns all 1-3 header toolbars from `grid.Container`'s configs.
 *
 * Covers:
 * - `grid.Body#region` config contract (`'start' | 'center' | 'end'`)
 * - `body: {module: X}` across every region, including `Gantt` (`GanttBody`)
 * - Center-only `id` / `reference` preservation and lock-change body + row-id retention
 * - Config-only rejection of pre-created `body` / `headerToolbar` instances and live-grid config merging
 * - Locked component-cell `StateProvider` lookup pin (`column/Component.mjs:177`)
 *
 * @see Neo.grid.Container
 * @see Neo.grid.View
 * @see Neo.grid.header.Wrapper
 * @see Neo.grid.Body#region
 */
import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridViewBodyOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Component          from '../../../../src/component/Base.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import Store              from '../../../../src/data/Store.mjs';
import GridBody           from '../../../../src/grid/Body.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import HeaderToolbar      from '../../../../src/grid/header/Toolbar.mjs';
import GanttBody          from '../../../../src/gantt/Body.mjs';
import GanttContainer     from '../../../../src/gantt/Container.mjs';
import TaskStore          from '../../../../src/gantt/TaskStore.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const appName = 'GridViewBodyOwnershipTest';

class CustomBody extends GridBody {
    static config = {
        className: 'Test.Unit.Grid.ViewBodyOwnership.CustomBody'
    }
}
Neo.setupClass(CustomBody);

class CustomGanttBody extends GanttBody {
    static config = {
        className: 'Test.Unit.Grid.ViewBodyOwnership.CustomGanttBody'
    }
}
Neo.setupClass(CustomGanttBody);

class CustomToolbar extends HeaderToolbar {
    static config = {
        className: 'Test.Unit.Grid.ViewBodyOwnership.CustomToolbar'
    }
}
Neo.setupClass(CustomToolbar);

class BoundCellLabel extends Component {
    static config = {
        className: 'Test.Unit.Grid.ViewBodyOwnership.BoundCellLabel'
    }
}
Neo.setupClass(BoundCellLabel);

const createStore = () => Neo.create(Store, {
    data : [
        {id: 1, code: 'A1', name: 'Alpha', status: 'open'},
        {id: 2, code: 'B2', name: 'Beta',  status: 'closed'},
        {id: 3, code: 'C3', name: 'Gamma', status: 'open'}
    ],
    model: {
        fields: [
            {name: 'id',     type: 'Integer'},
            {name: 'code',   type: 'String'},
            {name: 'name',   type: 'String'},
            {name: 'status', type: 'String'}
        ]
    }
});

test.describe('Grid View body ownership and Wrapper toolbar ownership', () => {
    let instances;

    const track = instance => {
        instances.push(instance);
        return instance
    };

    test.beforeEach(() => {
        instances = []
    });

    test.afterEach(() => {
        for (let i = instances.length - 1; i >= 0; i--) {
            instances[i]?.isDestroyed || instances[i]?.destroy?.()
        }
    });

    test('grid.Body#region is a config defaulting to center and assigned per region by grid.View', () => {
        const standalone = track(Neo.create(GridBody, {appName}));
        const explicit   = track(Neo.create(GridBody, {appName, region: 'start'}));

        expect(standalone.region).toBe('center');
        expect(explicit.region).toBe('start');

        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            columns: [
                {dataField: 'id',     locked: 'start', text: 'ID',     width: 60},
                {dataField: 'name',                    text: 'Name',   width: 200},
                {dataField: 'status', locked: 'end',   text: 'Status', width: 100}
            ],
            store
        }));

        expect(grid.view.body).toBe(grid.body);
        expect(grid.view.bodyStart).toBe(grid.bodyStart);
        expect(grid.view.bodyEnd).toBe(grid.bodyEnd);
        expect(grid.headerWrapper.headerToolbar).toBe(grid.headerToolbar);
        expect(grid.bodyStart.region).toBe('start');
        expect(grid.body.region).toBe('center');
        expect(grid.bodyEnd.region).toBe('end')
    });

    test('body: {module: X} yields that class in every region, and Gantt uses it', () => {
        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            body   : {module: CustomBody},
            columns: [
                {dataField: 'id',     locked: 'start', text: 'ID',     width: 60},
                {dataField: 'name',                    text: 'Name',   width: 200},
                {dataField: 'status', locked: 'end',   text: 'Status', width: 100}
            ],
            store
        }));

        expect(grid.bodyStart).toBeInstanceOf(CustomBody);
        expect(grid.body).toBeInstanceOf(CustomBody);
        expect(grid.bodyEnd).toBeInstanceOf(CustomBody);

        const taskStore = track(Neo.create(TaskStore, {
            data: [{
                id       : 't1',
                title    : 'Task 1',
                startDate: '2026-11-09T08:00:00Z',
                endDate  : '2026-11-10T08:00:00Z'
            }]
        }));

        const gantt = track(Neo.create(GanttContainer, {
            appName,
            store      : taskStore,
            taskColumns: [
                {dataField: 'title', locked: 'start', text: 'Task', width: 180},
                {dataField: 'id',    locked: 'end',   text: 'ID',   width: 80}
            ]
        }));

        expect(gantt.bodyStart).toBeInstanceOf(GanttBody);
        expect(gantt.body).toBeInstanceOf(GanttBody);
        expect(gantt.bodyEnd).toBeInstanceOf(GanttBody);
        expect(gantt.bodyStart.region).toBe('start');
        expect(gantt.body.region).toBe('center');
        expect(gantt.bodyEnd.region).toBe('end');

        const customGantt = track(Neo.create(GanttContainer, {
            appName,
            body       : {module: CustomGanttBody},
            store      : taskStore,
            taskColumns: [
                {dataField: 'title', locked: 'start', text: 'Task', width: 180},
                {dataField: 'id',    locked: 'end',   text: 'ID',   width: 80}
            ]
        }));

        expect(customGantt.bodyStart).toBeInstanceOf(CustomGanttBody);
        expect(customGantt.body).toBeInstanceOf(CustomGanttBody);
        expect(customGantt.bodyEnd).toBeInstanceOf(CustomGanttBody)
    });

    test('id in body or headerToolbar names center only, and a lock change keeping a region keeps its body and row ids', async () => {
        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            body         : {id: 'custom-center-body', reference: 'centerBody'},
            headerToolbar: {id: 'custom-center-header', reference: 'centerHeader'},
            columns      : [
                {dataField: 'id',     locked: 'start', text: 'ID',     width: 60},
                {dataField: 'code',   locked: 'start', text: 'Code',   width: 80},
                {dataField: 'name',                    text: 'Name',   width: 200},
                {dataField: 'status', locked: 'end',   text: 'Status', width: 100}
            ],
            height   : 300,
            rowHeight: 32,
            store,
            width    : 600
        }));

        await grid.initVnode();
        grid.mounted = true;
        grid.bodyStart.set({availableRows: 3, availableWidth: 140, containerWidth: 600});
        grid.body.set({availableRows: 3, availableWidth: 200, containerWidth: 600});
        grid.bodyEnd.set({availableRows: 3, availableWidth: 100, containerWidth: 600});
        await grid.timeout(20);

        expect(grid.body.id).toBe('custom-center-body');
        expect(grid.body.reference).toBe('centerBody');
        expect(grid.bodyStart.id).not.toBe('custom-center-body');
        expect(grid.bodyEnd.id).not.toBe('custom-center-body');
        expect(new Set([grid.bodyStart.id, grid.body.id, grid.bodyEnd.id]).size).toBe(3);
        expect(grid.bodyStart.reference).toBeNull();
        expect(grid.bodyEnd.reference).toBeNull();

        expect(grid.headerToolbar.id).toBe('custom-center-header');
        expect(grid.headerToolbar.reference).toBe('centerHeader');
        expect(grid.headerWrapper.headerStart.id).not.toBe('custom-center-header');
        expect(grid.headerWrapper.headerEnd.id).not.toBe('custom-center-header');
        expect(new Set([
            grid.headerWrapper.headerStart.id,
            grid.headerToolbar.id,
            grid.headerWrapper.headerEnd.id
        ]).size).toBe(3);
        expect(grid.headerWrapper.headerStart.reference).toBeNull();
        expect(grid.headerWrapper.headerEnd.reference).toBeNull();

        const startBodyBefore  = grid.bodyStart,
              centerBodyBefore = grid.body,
              startRowIds      = startBodyBefore.items.map(row => row.id),
              centerRowIds     = centerBodyBefore.items.map(row => row.id);

        expect(startRowIds.length).toBeGreaterThan(0);
        expect(centerRowIds.length).toBeGreaterThan(0);

        // Unlock one of two start-locked columns: the start region remains and must retain its body & row ids.
        grid.columns.get('code').locked = null;
        await grid.timeout(30);

        expect(grid.bodyStart).toBe(startBodyBefore);
        expect(grid.body).toBe(centerBodyBefore);
        expect(grid.bodyStart.items.map(row => row.id)).toEqual(startRowIds);
        expect(grid.body.items.map(row => row.id)).toEqual(centerRowIds)
    });

    test('body and headerToolbar reject pre-created instances and merge live config writes across all regions', async () => {
        const prebuiltBody   = track(Neo.create(GridBody, {appName}));
        const prebuiltHeader = track(Neo.create(HeaderToolbar, {appName, dragResortable: false}));
        const store          = track(createStore());

        expect(() => Neo.create(GridContainer, {appName, body: prebuiltBody, columns: []}))
            .toThrow(/config object/);
        expect(() => Neo.create(GridContainer, {appName, headerToolbar: prebuiltHeader, columns: []}))
            .toThrow(/config object/);

        const grid = track(Neo.create(GridContainer, {
            appName,
            columns: [
                {dataField: 'id',   locked: 'start', text: 'ID',   width: 60},
                {dataField: 'name',                  text: 'Name', width: 200},
                {dataField: 'status',                text: 'Status', width: 100}
            ],
            store
        }));

        expect(() => { grid.body = prebuiltBody }).toThrow(/config object/);
        expect(() => { grid.headerToolbar = prebuiltHeader }).toThrow(/config object/);

        const centerBodyId   = grid.body.id,
              centerHeaderId = grid.headerToolbar.id;

        grid.body = {highlightModifiedCells: true, id: 'forbidden-id', region: 'end', flex: 9};
        grid.headerToolbar = {sortable: false, id: 'forbidden-header', layoutLock: 'end', flex: 9};

        expect(grid.body.highlightModifiedCells).toBe(true);
        expect(grid.bodyStart.highlightModifiedCells).toBe(true);
        expect(grid.body.id).toBe(centerBodyId);
        expect(grid.body.region).toBe('center');
        expect(grid.body.flex).toBe(1);

        expect(grid.headerToolbar.sortable).toBe(false);
        expect(grid.headerWrapper.headerStart.sortable).toBe(false);
        expect(grid.headerToolbar.id).toBe(centerHeaderId);
        expect(grid.headerToolbar.flex).toBe(1);

        // A locked region created later inherits the merged live configs
        grid.columns.get('status').locked = 'end';
        await grid.timeout(30);

        expect(grid.bodyEnd.highlightModifiedCells).toBe(true);
        expect(grid.bodyEnd.region).toBe('end');
        expect(grid.headerWrapper.headerEnd.sortable).toBe(false);
        expect(grid.headerWrapper.headerEnd.layoutLock).toBe('end')
    });

    test('AC-6 pin: a binding-enabled component cell in a locked region resolves the center body StateProvider', async () => {
        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            columns: [
                {
                    dataField  : 'code',
                    locked     : 'start',
                    text       : 'Badge',
                    type       : 'component',
                    useBindings: true,
                    width      : 120,
                    component  : () => ({
                        module: BoundCellLabel,
                        bind  : {text: data => data.label}
                    })
                },
                {dataField: 'name', text: 'Name', width: 200}
            ],
            height   : 200,
            rowHeight: 32,
            store,
            width    : 400
        }));

        const centerProvider = track(Neo.create(StateProvider, {
            appName,
            data  : {label: 'center-initial'},
            parent: grid.body
        }));
        const lockedProvider = track(Neo.create(StateProvider, {
            appName,
            data  : {label: 'locked-provider'},
            parent: grid.bodyStart
        }));

        grid.body.stateProvider      = centerProvider;
        grid.bodyStart.stateProvider = lockedProvider;

        expect(grid.body.getStateProvider()).toBe(centerProvider);
        expect(grid.bodyStart.getStateProvider()).toBe(lockedProvider);

        await grid.initVnode();
        grid.mounted = true;

        grid.bodyStart.columnPositions.add({dataField: 'code', width: 120, x: 0});
        grid.body.columnPositions.add({dataField: 'name', width: 200, x: 0});
        grid.bodyStart.set({availableRows: 3, availableWidth: 120, containerWidth: 400});
        grid.body.set({availableRows: 3, availableWidth: 200, containerWidth: 400});
        grid.bodyStart.updateMountedAndVisibleColumns();
        grid.bodyStart.createViewData(false, true);
        await grid.timeout(20);

        const lockedCell = grid.bodyStart.items[0]?.components?.code;

        expect(lockedCell).toBeInstanceOf(BoundCellLabel);
        expect(lockedCell.text, 'locked cell reads center body provider').toBe('center-initial');

        centerProvider.setData('label', 'center-updated');
        await grid.timeout(20);

        expect(lockedCell.text, 'center provider mutation reaches mounted locked cell').toBe('center-updated');
        expect(lockedProvider.getData('label')).toBe('locked-provider')
    });

    test('a header toolbar created later takes the center toolbar\'s current header-wide values', async () => {
        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            headerToolbar: {sortable: false},
            columns      : [
                {dataField: 'id',     locked: 'start', text: 'ID',     width: 60},
                {dataField: 'name',                    text: 'Name',   width: 200},
                {dataField: 'status',                  text: 'Status', width: 100}
            ],
            store
        }));

        // The toolbar config wins over the grid's value at creation
        expect(grid.sortable).toBe(true);
        expect(grid.headerToolbar.sortable).toBe(false);
        expect(grid.headerWrapper.headerStart.sortable).toBe(false);

        // A grid-level write reaches every toolbar, and one created afterwards
        grid.sortable = false;
        grid.sortable = true;
        grid.columns.get('status').locked = 'end';
        await grid.timeout(30);

        expect(grid.headerWrapper.headerEnd.sortable).toBe(true);

        // A write on the live center toolbar reaches a toolbar created afterwards
        grid.columns.get('status').locked = null;
        await grid.timeout(30);

        expect(grid.headerWrapper.headerEnd).toBeNull();

        grid.headerToolbar.set({
            showHeaderFilters : true,
            sortable          : false,
            useTriStateSorting: true
        });
        grid.columns.get('status').locked = 'end';
        await grid.timeout(30);

        expect(grid.headerWrapper.headerEnd.sortable).toBe(false);
        expect(grid.headerWrapper.headerEnd.showHeaderFilters).toBe(true);
        expect(grid.headerWrapper.headerEnd.useTriStateSorting).toBe(true)
    });

    test('a Body or Toolbar class is the shorthand for {module: Class} in every region', () => {
        const store = track(createStore());
        const grid  = track(Neo.create(GridContainer, {
            appName,
            body         : CustomBody,
            headerToolbar: CustomToolbar,
            columns      : [
                {dataField: 'id',     locked: 'start', text: 'ID',     width: 60},
                {dataField: 'name',                    text: 'Name',   width: 200},
                {dataField: 'status', locked: 'end',   text: 'Status', width: 100}
            ],
            store
        }));

        expect(grid.bodyStart).toBeInstanceOf(CustomBody);
        expect(grid.body).toBeInstanceOf(CustomBody);
        expect(grid.bodyEnd).toBeInstanceOf(CustomBody);

        expect(grid.headerWrapper.headerStart).toBeInstanceOf(CustomToolbar);
        expect(grid.headerToolbar).toBeInstanceOf(CustomToolbar);
        expect(grid.headerWrapper.headerEnd).toBeInstanceOf(CustomToolbar)
    })
});
