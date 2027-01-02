/**
 * @file test/playwright/unit/selection/ViewSelectionModelLifecycle.spec.mjs
 * @summary Verifies that views register a swapped `selectionModel` immediately after construction
 * (even before `vnodeInitialized`) and destroy their owned `selectionModel` on view teardown.
 *
 * @see Neo.list.Base#afterSetSelectionModel
 * @see Neo.table.Body#afterSetSelectionModel
 * @see Neo.component.Helix#destroy
 * @see Neo.component.Circle#destroy
 * @see Neo.component.Gallery#destroy
 * @see Neo.component.DateSelector#destroy
 * @see Neo.date.SelectorContainer#destroy
 */
import {setup} from '../../setup.mjs';

const appName = 'ViewSelectionModelLifecycleTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        vnodeInitialising: false
    }
});

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../src/Neo.mjs';
import * as core             from '../../../../src/core/_export.mjs';
import Circle                from '../../../../src/component/Circle.mjs';
import CircleModel           from '../../../../src/selection/CircleModel.mjs';
import DateSelector          from '../../../../src/component/DateSelector.mjs';
import DateSelectorContainer from '../../../../src/date/SelectorContainer.mjs';
import DomEventManager       from '../../../../src/manager/DomEvent.mjs';
import Gallery               from '../../../../src/component/Gallery.mjs';
import GalleryModel          from '../../../../src/selection/GalleryModel.mjs';
import Helix                 from '../../../../src/component/Helix.mjs';
import HelixModel            from '../../../../src/selection/HelixModel.mjs';
import List                  from '../../../../src/list/Base.mjs';
import ListModel             from '../../../../src/selection/ListModel.mjs';
import Store                 from '../../../../src/data/Store.mjs';
import TableContainer        from '../../../../src/table/Container.mjs';
import TableRowModel         from '../../../../src/selection/table/RowModel.mjs';

import '../../../../src/manager/Instance.mjs';
import '../../../../src/vdom/Helper.mjs';
import '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

test.describe('View selectionModel post-construct registration and destroy teardown', () => {
    let origMain, origXhr;

    test.beforeEach(() => {
        origMain = Neo.main;
        origXhr  = Neo.Xhr;

        Neo.main = {
            addon: {
                Navigator: {
                    navigateTo () {},
                    subscribe  () {},
                    unsubscribe() {}
                }
            },
            DomEvents: {
                registerPreventDefaultTargets() {}
            }
        };

        Neo.Xhr = {
            promiseJson: () => new Promise(() => {})
        }
    });

    test.afterEach(() => {
        Neo.main = origMain;
        Neo.Xhr  = origXhr
    });

    test('list.Base: swapping selectionModel after construct and before first render registers it, handles clicks, and destroys it on view.destroy()', async () => {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            data       : [
                {id: 'a', name: 'Alpha'},
                {id: 'b', name: 'Beta'}
            ],
            model: {
                fields: [
                    {name: 'id',   type: 'String'},
                    {name: 'name', type: 'String'}
                ]
            }
        });

        const list = Neo.create(List, {
            appName,
            displayField  : 'name',
            selectionModel: ListModel,
            store
        });

        expect(list.isConstructed).toBe(true);
        expect(list.vnodeInitialized).toBe(false);

        const firstModel = list.selectionModel;
        expect(firstModel.view).toBe(list);

        // Replace selectionModel after construction and BEFORE first render (vnodeInitialized === false)
        list.selectionModel = {module: ListModel};

        const secondModel = list.selectionModel;
        expect(secondModel).not.toBe(firstModel);
        expect(firstModel.isDestroyed, 'replaced model is destroyed').toBe(true);
        expect(secondModel.view, 'new model must register immediately after construction').toBe(list);

        // Render and mount the list, then click the first item through the real DomEventManager dispatch path
        await list.initVnode();
        list.mounted = true;

        const firstRecord = store.get('a'),
              itemId      = list.getItemId(firstRecord);

        DomEventManager.fire({
            eventName: 'click',
            data     : {
                id  : itemId,
                path: [
                    {cls: ['neo-list-item'], id: itemId},
                    {cls: ['neo-list'],      id: list.id}
                ]
            }
        });

        expect(secondModel.isSelected(itemId), 'click selects item through the newly registered model').toBe(true);

        // Destroying the list must tear down its owned selectionModel
        list.destroy();

        expect(secondModel.isDestroyed, 'destroying list.Base destroys its selectionModel').toBe(true);
        store.destroy()
    });

    test('table.Body: swapping selectionModel after construct and before first render registers the new model', () => {
        const table = Neo.create(TableContainer, {
            appName,
            bodyConfig: {selectionModel: TableRowModel},
            columns   : [{dataField: 'name', text: 'Name'}],
            store     : {
                keyProperty: 'id',
                data       : [{id: 'a', name: 'Alpha'}],
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
            }
        });

        const {body} = table;

        expect(body.isConstructed).toBe(true);
        expect(body.vnodeInitialized).toBe(false);

        const firstModel = body.selectionModel;
        expect(firstModel.view).toBe(body);

        body.selectionModel = {module: TableRowModel};

        const secondModel = body.selectionModel;
        expect(secondModel).not.toBe(firstModel);
        expect(firstModel.isDestroyed).toBe(true);
        expect(secondModel.view, 'table.Body must register swapped selectionModel before first render').toBe(body);

        secondModel.destroy();
        table.destroy()
    });

    for (const [label, ViewClass, ModelClass, extraConfig] of [
        ['Helix',   Helix,   HelixModel,   {}],
        ['Circle',  Circle,  CircleModel,  {draggable: false}],
        ['Gallery', Gallery, GalleryModel, {}]
    ]) {
        test(`${label}: registers swapped selectionModel before first render and destroys it on view.destroy()`, () => {
            const view = Neo.create(ViewClass, {
                appName,
                selectionModel: ModelClass,
                ...extraConfig
            });

            expect(view.isConstructed).toBe(true);
            expect(view.vnodeInitialized).toBe(false);

            const firstModel = view.selectionModel;
            expect(firstModel.view).toBe(view);

            // Replace selectionModel after construction and before first render
            view.selectionModel = {module: ModelClass};

            const secondModel = view.selectionModel;
            expect(secondModel).not.toBe(firstModel);
            expect(firstModel.isDestroyed).toBe(true);
            expect(secondModel.view, `${label} must register swapped selectionModel before first render`).toBe(view);

            view.destroy();

            expect(secondModel.isDestroyed, `${label}#destroy() must destroy its owned selectionModel`).toBe(true)
        });
    }

    for (const [label, ViewClass] of [
        ['DateSelector',         DateSelector],
        ['date.SelectorContainer', DateSelectorContainer]
    ]) {
        test(`${label}: destroys its owned selectionModel on view.destroy()`, () => {
            const view  = Neo.create(ViewClass, {appName}),
                  model = view.selectionModel;

            expect(model).toBeTruthy();
            expect(model.view).toBe(view);

            view.destroy();

            expect(model.isDestroyed, `${label}#destroy() must destroy its owned selectionModel`).toBe(true)
        });
    }
});
