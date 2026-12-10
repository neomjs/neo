/**
 * @file test/playwright/unit/grid/ViewConfig.spec.mjs
 * @summary The grid's `view` config: a deep-merge descriptor that configures the View before it exists and merges
 * into it afterwards.
 *
 * `viewConfig`, the former seam, applied once and could not be merged across a subclass and an instance. `view` is
 * the one name: a config object while the grid is configured, the View instance once it exists.
 *
 * @see Neo.grid.Container#view
 * @see Neo.grid.View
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
        name             : 'GridViewConfigTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import CellModel          from '../../../../src/selection/grid/CellModel.mjs';
import GridBody           from '../../../../src/grid/Body.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import GridView           from '../../../../src/grid/View.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const appName = 'GridViewConfigTest',
      columns = [{dataField: 'name', text: 'Name', width: 100}];

class ConfiguredGrid extends GridContainer {
    static config = {
        className: 'Test.Unit.Grid.ViewConfig.ConfiguredGrid',
        view     : {selectedRecordField: 'flag', selectionModel: null}
    }
}

Neo.setupClass(ConfiguredGrid);

class CustomView extends GridView {
    static config = {
        className: 'Test.Unit.Grid.ViewConfig.CustomView'
    }
}

Neo.setupClass(CustomView);

class StripelessView extends GridView {
    static config = {
        className  : 'Test.Unit.Grid.ViewConfig.StripelessView',
        stripedRows: false
    }
}

Neo.setupClass(StripelessView);

class RenderTracingView extends GridView {
    static config = {
        className: 'Test.Unit.Grid.ViewConfig.RenderTracingView'
    }

    forcedRenderStates = []

    /** @summary Records the Grid's construction state when a row refresh is forced. */
    createViewData(silent, force) {
        if (force) {
            this.forcedRenderStates.push(this.gridContainer.isConstructed)
        }

        return super.createViewData(silent, force)
    }
}

Neo.setupClass(RenderTracingView);

class ClassViewGrid extends GridContainer {
    static config = {
        className: 'Test.Unit.Grid.ViewConfig.ClassViewGrid',
        view     : CustomView
    }
}

Neo.setupClass(ClassViewGrid);

const createStore = () => Neo.create(Store, {
    data : [{id: 1, name: 'one'}, {id: 2, name: 'two'}],
    model: {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
});

test.describe('grid.Container#view', () => {
    let grids, store;

    const create = (module, config = {}) => {
        let grid = Neo.create(module, {appName, columns, store, ...config});

        grids.push(grid);
        return grid
    };

    test.beforeEach(() => {
        grids = [];
        store = createStore()
    });

    test.afterEach(() => {
        grids.forEach(grid => grid.destroy());
        store.destroy()
    });

    test('a view config builds the View with it: {selectionModel: null} selects nothing', () => {
        let grid = create(GridContainer, {view: {selectionModel: null}});

        expect(grid.view).toBeInstanceOf(GridView);
        expect(grid.view.selectionModel).toBeNull();
        expect(grid.view.items).toEqual([grid.body])
    });

    test('a subclass\'s view and an instance\'s merge deep, the instance winning', () => {
        let merged    = create(ConfiguredGrid, {view: {selectedRecordField: 'mark'}}),
            inherited = create(ConfiguredGrid);

        expect(merged.view.selectedRecordField).toBe('mark');
        expect(merged.view.selectionModel, 'the subclass key survives the merge').toBeNull();

        expect(inherited.view.selectedRecordField, 'one instance\'s value does not leak into the class').toBe('flag');
        expect(inherited.view.selectionModel).toBeNull()
    });

    test('a View class or a module key names the View the grid creates', () => {
        let byClass  = create(GridContainer, {view: CustomView}),
            byModule = create(GridContainer, {view: {module: CustomView, stripedRows: false}});

        expect(byClass.view).toBeInstanceOf(CustomView);
        expect(byClass.view.gridContainer).toBe(byClass);
        expect(byModule.view).toBeInstanceOf(CustomView);
        expect(byModule.view.stripedRows).toBe(false)
    });

    test('a View class merges like {module: ViewClass}: a subclass\'s class keeps an instance\'s object, and the reverse', () => {
        let classFirst  = create(ClassViewGrid, {view: {selectedRecordField: 'mark'}}),
            objectFirst = create(ConfiguredGrid, {view: CustomView});

        expect(classFirst.view).toBeInstanceOf(CustomView);
        expect(classFirst.view.selectedRecordField).toBe('mark');

        expect(objectFirst.view).toBeInstanceOf(CustomView);
        expect(objectFirst.view.selectedRecordField, 'the subclass object survives').toBe('flag')
    });

    test('a View class default applies unless a body config supplies stripedRows', () => {
        let classDefault = create(GridContainer, {view: StripelessView}),
            bodySeed     = create(GridContainer, {body: {stripedRows: true}, view: StripelessView});

        expect(classDefault.view.stripedRows).toBe(false);
        expect(classDefault.body.stripedRows).toBe(false);

        expect(bodySeed.view.stripedRows, 'a 14.0 body config seeds the View').toBe(true);
        expect(bodySeed.body.stripedRows).toBe(true)
    });

    test('initial View stripes do not force a render before the Grid finishes constructing', () => {
        let grid         = create(GridContainer, {view: {module: RenderTracingView, stripedRows: false}}),
            {body, view} = grid;

        expect(view.stripedRows).toBe(false);
        expect(body.stripedRows).toBe(false);
        expect(view.forcedRenderStates).not.toContain(false);

        let renderCount = view.forcedRenderStates.length;

        view.stripedRows = true;

        expect(body.stripedRows).toBe(true);
        expect(view.forcedRenderStates.slice(renderCount)).toEqual([true])
    });

    test('on a live grid, an object merges into the existing View, which keeps its identity', async () => {
        let grid = create(GridContainer),
            view = grid.view;

        await grid.initVnode();
        grid.mounted = true;
        // A view with rows renders on the stripes change, and its render reads grid.view mid-merge
        grid.body.set({availableWidth: 600, containerWidth: 600});
        view.availableRows = 2;
        await grid.timeout(20);

        expect(view.selectionModel.ntype).toBe('selection-grid-rowmodel');

        grid.view = {selectionModel: {module: CellModel}, stripedRows: false};

        expect(grid.view).toBe(view);
        expect(view.selectionModel.ntype).toBe('selection-grid-cellmodel');
        expect(view.stripedRows).toBe(false);
        expect(grid.body.stripedRows).toBe(false)
    });

    test('a live view object cannot change what the grid owns: the View\'s owner, bodies and place', async () => {
        let grid = create(GridContainer),
            view = grid.view;

        grid.view = {flex: 2, gridContainer: null, items: [], stripedRows: false};

        expect(grid.view).toBe(view);
        expect(view.gridContainer).toBe(grid);
        expect(view.items).toContain(grid.body);
        expect(view.flex).toBe(1);
        expect(grid.body.stripedRows, 'the View-owned key still reaches the bodies').toBe(false);
        expect(() => view.updateBodies()).not.toThrow()
    });

    test('viewConfig is gone: assigning it throws with a pointer to view', () => {
        let grid = create(GridContainer);

        expect(() => {grid.viewConfig = {selectionModel: null}}).toThrow(/grid\.Container has no viewConfig/);
        expect(() => Neo.create(GridContainer, {appName, columns, store, viewConfig: {}})).toThrow(/configure the View through view/)
    })
});
