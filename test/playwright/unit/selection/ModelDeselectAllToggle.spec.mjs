import {setup} from '../../setup.mjs';

const appName = 'ModelDeselectAllToggleTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
// registers Neo.get — list.Base resolves registered instances through it; without this the spec
// crashes in isolation (green only when a sibling in the shared worker imported it first)
import Instance from '../../../../src/manager/Instance.mjs';
import List     from '../../../../src/list/Base.mjs';
import Model    from '../../../../src/data/Model.mjs';
import Store    from '../../../../src/data/Store.mjs';

/**
 * @summary The selection.Model contract behind `deselectAll` and `toggleSelection`: a custom
 * `itemCollection` must be the collection that gets emptied and reported, and records or plain
 * objects must toggle through the same `getSelectionItemId` normalization that `select()` and
 * `deselect()` already apply — asserted through a real List so the view owns the record→id mapping.
 */
test.describe('Neo.selection.Model — deselectAll itemCollection and toggleSelection records', () => {
    class TestModel extends Model {
        static config = {
            className: 'Test.Unit.Selection.DeselectAllToggle.Model',
            fields   : [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]
        }
    }
    Neo.setupClass(TestModel);

    class TestStore extends Store {
        static config = {
            className  : 'Test.Unit.Selection.DeselectAllToggle.Store',
            model      : TestModel,
            keyProperty: 'id'
        }
    }
    Neo.setupClass(TestStore);

    const createList = (selectionModel = {}) => Neo.create(List, {
        appName,
        displayField: 'name',
        selectionModel,
        store       : Neo.create(TestStore, {
            data: [
                {id: 'a', name: 'Alpha'},
                {id: 'b', name: 'Beta'}
            ]
        })
    });

    const itemId = (list, recordId) => list.getItemId(list.store.get(recordId));

    test('deselectAll empties the given itemCollection, leaves model.items untouched and reports that collection', () => {
        const list   = createList(),
              model  = list.selectionModel,
              idA    = itemId(list, 'a'),
              idB    = itemId(list, 'b'),
              custom = [],
              events = [];

        model.on('selectionChange', data => events.push(data));

        model.select([idA, idB], custom);
        expect(custom, 'custom collection holds the selections').toHaveLength(2);
        expect(model.items, 'model.items stays untouched by the custom select').toHaveLength(0);

        model.deselectAll(false, custom);

        expect(custom, 'custom collection is emptied').toHaveLength(0);
        expect(model.items, 'model.items is still untouched').toHaveLength(0);
        expect(events.at(-1).selection, 'selectionChange reports the custom collection').toBe(custom);

        list.store.destroy();
        list.destroy()
    });

    test('toggleSelection with a record selects then deselects it', () => {
        const list   = createList(),
              model  = list.selectionModel,
              record = list.store.get('a');

        model.toggleSelection(record);
        expect(model.isSelected(itemId(list, 'a')), 'first toggle selects').toBe(true);

        model.toggleSelection(record);
        expect(model.hasSelection(), 'second toggle deselects').toBe(false);

        list.store.destroy();
        list.destroy()
    });

    test('toggleSelection with a plain object selects then deselects it', () => {
        const list  = createList(),
              model = list.selectionModel,
              item  = {id: 'a'};

        model.toggleSelection(item);
        expect(model.hasSelection(), 'first toggle selects').toBe(true);
        expect(model.isSelected(model.getSelectionItemId(item)), 'stored under the normalized id').toBe(true);

        model.toggleSelection(item);
        expect(model.hasSelection(), 'second toggle deselects').toBe(false);

        list.store.destroy();
        list.destroy()
    });

    test('toggleSelection with a string vdom id keeps its behavior', () => {
        const list  = createList(),
              model = list.selectionModel,
              id    = itemId(list, 'a');

        model.toggleSelection(id);
        expect(model.isSelected(id), 'first toggle selects').toBe(true);

        model.toggleSelection(id);
        expect(model.hasSelection(), 'second toggle deselects').toBe(false);

        list.store.destroy();
        list.destroy()
    })
});
