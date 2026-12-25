/**
 * @file test/playwright/unit/selection/UnregisterLifecycle.spec.mjs
 * @summary Verifies that every selection model unifies listener teardown inside `unregister()`,
 * guards `destroy()` on `this.view` in `Neo.selection.Model`, and skips repaints on destroying views.
 *
 * @see Neo.selection.Model#destroy
 * @see Neo.selection.Model#unregister
 * @see Neo.selection.GalleryModel#unregister
 * @see Neo.selection.HelixModel#unregister
 * @see Neo.selection.grid.BaseModel#unregister
 */
import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'SelectionUnregisterLifecycleTest'
    }
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../src/Neo.mjs';
import * as core               from '../../../../src/core/_export.mjs';
import CircleModel             from '../../../../src/selection/CircleModel.mjs';
import ComponentManager        from '../../../../src/manager/Component.mjs';
import DateSelectorModel       from '../../../../src/selection/DateSelectorModel.mjs';
import GalleryModel            from '../../../../src/selection/GalleryModel.mjs';
import GridCellColumnModel     from '../../../../src/selection/grid/CellColumnModel.mjs';
import GridCellColumnRowModel  from '../../../../src/selection/grid/CellColumnRowModel.mjs';
import GridCellModel           from '../../../../src/selection/grid/CellModel.mjs';
import GridCellRowModel        from '../../../../src/selection/grid/CellRowModel.mjs';
import GridColumnModel         from '../../../../src/selection/grid/ColumnModel.mjs';
import GridRowModel            from '../../../../src/selection/grid/RowModel.mjs';
import HelixModel              from '../../../../src/selection/HelixModel.mjs';
import ListModel               from '../../../../src/selection/ListModel.mjs';
import MenuListModel           from '../../../../src/selection/menu/ListModel.mjs';
import Observable              from '../../../../src/core/Observable.mjs';
import TableCellColumnModel    from '../../../../src/selection/table/CellColumnModel.mjs';
import TableCellColumnRowModel from '../../../../src/selection/table/CellColumnRowModel.mjs';
import TableCellModel          from '../../../../src/selection/table/CellModel.mjs';
import TableCellRowModel       from '../../../../src/selection/table/CellRowModel.mjs';
import TableColumnModel        from '../../../../src/selection/table/ColumnModel.mjs';
import TableRowModel           from '../../../../src/selection/table/RowModel.mjs';

/**
 * Lightweight Observable container acting as `gridContainer` or `table.Container` parent.
 */
class MockParent extends Neo.core.Base {
    static observable = true;

    static config = {
        className: 'Test.Unit.Selection.UnregisterLifecycle.MockParent'
    }
}
MockParent = Neo.setupClass(MockParent);

/**
 * Lightweight Observable view registered in ComponentManager so `model.view` resolves by id.
 */
class MockView extends Neo.core.Base {
    static observable = true;

    static config = {
        className: 'Test.Unit.Selection.UnregisterLifecycle.MockView',
        windowId_: null
    }

    bodies        = [];
    domListeners  = [];
    gridContainer = null;
    keys          = null;
    parent        = null;
    removedKeys   = [];
    silentSelect  = false;
    updateCalls   = 0;
    wrapperCls    = [];

    construct(config) {
        super.construct(config);

        let me = this;

        me.keys = {
            _keys: [],
            removeKeys(keys) {
                me.removedKeys.push(...keys)
            }
        }
    }

    addDomListeners(listeners) {
        this.domListeners.push(...(Array.isArray(listeners) ? listeners : [listeners]))
    }

    flushRowUpdates() {}

    getNavigableItemSelector() {
        return '.neo-list-item'
    }

    getVdomChild() {
        return null
    }

    update() {
        this.updateCalls++
    }
}
MockView = Neo.setupClass(MockView);

const allModels = [
    CircleModel,
    DateSelectorModel,
    GalleryModel,
    GridCellColumnModel,
    GridCellColumnRowModel,
    GridCellModel,
    GridCellRowModel,
    GridColumnModel,
    GridRowModel,
    HelixModel,
    ListModel,
    MenuListModel,
    TableCellColumnModel,
    TableCellColumnRowModel,
    TableCellModel,
    TableCellRowModel,
    TableColumnModel,
    TableRowModel
];

const gridModelsWithEvents = [
    [GridCellModel,          'cellClick'],
    [GridCellColumnModel,    'cellClick'],
    [GridCellRowModel,       'cellClick'],
    [GridCellColumnRowModel, 'cellClick'],
    [GridColumnModel,        'cellClick'],
    [GridRowModel,           'rowClick']
];

const tableModelsWithEvents = [
    [TableCellModel,          'cellClick'],
    [TableCellColumnModel,    'cellClick'],
    [TableCellRowModel,       'cellClick'],
    [TableCellColumnRowModel, 'cellClick'],
    [TableColumnModel,        'cellClick'],
    [TableRowModel,           'rowClick']
];

test.describe('Selection model unregister() and destroy() lifecycle', () => {
    for (const ModelClass of allModels) {
        test(`${ModelClass.prototype.className}: unregistered destroy() does not throw`, () => {
            const model = Neo.create(ModelClass);

            expect(() => model.destroy()).not.toThrow();
            expect(model.isDestroyed).toBe(true)
        });
    }

    for (const [ModelClass, itemCls] of [[GalleryModel, 'neo-gallery-item'], [HelixModel, 'neo-helix-item']]) {
        test(`${ModelClass.prototype.className}: unregister() detaches containerClick and itemClick listeners, and destroy() after unregister() is safe`, () => {
            const view  = Neo.create(MockView),
                  model = Neo.create(ModelClass);

            ComponentManager.register(view);
            model.register(view);

            expect(view.toJSON().listeners.containerClick).toHaveLength(1);
            expect(view.toJSON().listeners.itemClick).toHaveLength(1);

            model.unregister();

            expect(model.view).toBeFalsy();
            expect(view.removedKeys).toHaveLength(4);
            expect(view.toJSON().listeners.containerClick).toBeUndefined();
            expect(view.toJSON().listeners.itemClick).toBeUndefined();

            // If containerClick / itemClick stayed attached on view, firing them calls the real handlers on view=null and throws
            expect(() => {
                view.fire('containerClick');
                view.fire('itemClick', {path: [{cls: [itemCls], id: 'item-1'}]})
            }).not.toThrow();

            expect(() => model.destroy()).not.toThrow();

            ComponentManager.unregister(view);
            view.destroy()
        });
    }

    for (const [ModelClass, eventName] of gridModelsWithEvents) {
        test(`${ModelClass.prototype.className}: unregister() detaches ${eventName} from gridContainer and subsequent destroy() does not throw`, () => {
            const parent = Neo.create(MockParent),
                  view   = Neo.create(MockView, {gridContainer: parent}),
                  model  = Neo.create(ModelClass);

            ComponentManager.register(view);
            model.register(view);
            model.selectedRows.push('r1');
            model.selectedColumns.push('c1');

            expect(parent.toJSON().listeners[eventName]).toHaveLength(1);

            model.unregister();

            expect(model.view).toBeFalsy();
            expect(model.selectedRows).toEqual([]);
            expect(model.selectedColumns).toEqual([]);
            expect(parent.toJSON().listeners[eventName]).toBeUndefined();

            // Firing the container event after unregister must neither invoke the model nor throw on view=null
            expect(() => {
                parent.fire(eventName, {data: {path: []}, dataField: 'c1', record: {id: 'r1'}})
            }).not.toThrow();

            expect(() => model.destroy()).not.toThrow();

            ComponentManager.unregister(view);
            view.destroy();
            parent.destroy()
        });
    }

    for (const [ModelClass, eventName] of tableModelsWithEvents) {
        test(`${ModelClass.prototype.className}: unregister() detaches ${eventName} from view.parent and subsequent destroy() does not throw`, () => {
            const parent = Neo.create(MockParent),
                  view   = Neo.create(MockView, {parent}),
                  model  = Neo.create(ModelClass);

            ComponentManager.register(view);
            model.register(view);

            expect(parent.toJSON().listeners[eventName]).toHaveLength(1);

            model.unregister();

            expect(model.view).toBeFalsy();
            expect(parent.toJSON().listeners[eventName]).toBeUndefined();

            // Firing the parent event after unregister must neither invoke the model nor throw on view=null
            expect(() => {
                parent.fire(eventName, {data: {currentTarget: 'cell-1', path: []}})
            }).not.toThrow();

            expect(() => model.destroy()).not.toThrow();

            ComponentManager.unregister(view);
            view.destroy();
            parent.destroy()
        });
    }

    for (const ModelClass of [TableCellRowModel, TableCellColumnModel, TableCellColumnRowModel]) {
        test(`${ModelClass.prototype.className}: unregister() while view is destroying clears selection arrays without calling view.update()`, () => {
            const parent = Neo.create(MockParent),
                  view   = Neo.create(MockView, {parent}),
                  model  = Neo.create(ModelClass);

            ComponentManager.register(view);
            model.register(view);

            if (model.selectedRowIds) {
                model.selectedRowIds.push('row-1')
            }

            if (model.selectedColumnCellIds) {
                model.selectedColumnCellIds.push('cell-1')
            }

            view.isDestroying = true;
            view.updateCalls  = 0;

            expect(() => model.unregister()).not.toThrow();
            expect(view.updateCalls, 'must not call view.update() while view is destroying').toBe(0);
            expect(model.selectedRowIds ?? []).toEqual([]);
            expect(model.selectedColumnCellIds ?? []).toEqual([]);

            expect(() => model.destroy()).not.toThrow();
            ComponentManager.unregister(view);
            view.destroy();
            parent.destroy()
        });
    }

    test('destroy() after the view already left ComponentManager does not throw and cleans up the windowId observer', () => {
        const parent = Neo.create(MockParent),
              view   = Neo.create(MockView, {gridContainer: parent, windowId: 1}),
              model  = Neo.create(GridRowModel);

        ComponentManager.register(view);
        model.register(view);

        expect(model.windowId).toBe(1);

        // Simulate view disappearing before model.destroy() runs: Model#destroy() guards on this.view
        ComponentManager.unregister(view);

        expect(() => model.destroy()).not.toThrow();
        expect(model.isDestroyed).toBe(true);

        view.windowId = 2;
        expect(model.windowId, 'windowId observer was cleaned up by Base#destroy()').toBe(1);

        view.destroy();
        parent.destroy()
    })
});
