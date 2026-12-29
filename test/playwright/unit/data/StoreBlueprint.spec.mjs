import {setup} from '../../setup.mjs';

const appName = 'StoreBlueprintTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TreeList        from '../../../../src/tree/List.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';
import Xhr             from '../../../../src/data/connection/Xhr.mjs';

const personModel = {
    fields: [
        {name: 'id',    type: 'Integer'},
        {name: 'name',  type: 'String'},
        {name: 'role',  type: 'String', defaultValue: 'member'},
        {name: 'label', type: 'String', calculate: data => `${data.name} (${data.role})`},
        {name: 'temp',  type: 'String', blueprint: false}
    ]
};

class DefaultPeople extends Store {
    static config = {
        className: 'Test.Unit.Data.StoreBlueprint.DefaultPeople',
        data     : [
            {id: 1, name: 'Ann', role: 'member'},
            {id: 2, name: 'Col', role: 'admin'},
            {id: 3, name: 'Bea'}
        ],
        model: personModel
    }
}

DefaultPeople = Neo.setupClass(DefaultPeople);

class DefaultTree extends TreeStore {
    static config = {
        className: 'Test.Unit.Data.StoreBlueprint.DefaultTree',
        data     : [
            {id: 1, name: 'Docs',     isLeaf: false},
            {id: 2, name: 'Guide',    parentId: 1},
            {id: 3, name: 'Archive',  isLeaf: false},
            {id: 4, name: 'Old Note', parentId: 3}
        ],
        model: {
            fields: [
                ...TreeModel.config.fields,
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        }
    }
}

DefaultTree = Neo.setupClass(DefaultTree);

class CheckedTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.StoreBlueprint.CheckedTreeModel',
        fields   : [
            {name: 'id',      type: 'Integer'},
            {name: 'name',    type: 'String'},
            {name: 'checked', type: 'Boolean', defaultValue: false}
        ]
    }
}

CheckedTreeModel = Neo.setupClass(CheckedTreeModel);

let instances;

/**
 * @summary Creates an instance from JSON-round-tripped config and registers it for teardown.
 * @param {Object} data
 * @param {Object} [config]
 * @returns {Neo.core.Base}
 */
function build(data, config) {
    const instance = Neo.create({...JSON.parse(JSON.stringify(data)), ...config});

    instances.push(instance);

    return instance
}

test.describe('StoreBlueprint', () => {
    test.beforeEach(() => {
        instances = []
    });

    test.afterEach(() => {
        instances.forEach(instance => instance.destroy())
    });

    test('rename, add(), and remove() round-trip cleanly', () => {
        const store = build({className: DefaultPeople.config.className});

        store.get(1).name = 'Anna';
        store.add({id: 4, name: 'Dee', role: 'editor', temp: 'skip'});
        store.remove(3);

        const saved = store.toConfig();

        expect(saved.data).toEqual([
            {id: 1, name: 'Anna'},
            {id: 2, name: 'Col', role: 'admin'},
            {id: 4, name: 'Dee', role: 'editor'}
        ]);

        const copy = build(saved);

        expect(copy.items.map(r => ({id: r.id, name: r.name, role: r.role}))).toEqual([
            {id: 1, name: 'Anna', role: 'member'},
            {id: 2, name: 'Col',  role: 'admin'},
            {id: 4, name: 'Dee',  role: 'editor'}
        ]);
        expect(copy.toConfig()).toEqual(saved)
    });

    test('tree round-trip preserves new parentId, opened folder, and renamed node inside closed folder', () => {
        const tree = build({className: DefaultTree.config.className});

        tree.expand(1);
        tree.get(4).name = 'Renamed Note';
        tree.moveNode({nodeOrKey: 2, targetParentId: 3});

        const saved = tree.toConfig();

        expect(saved.data.map(({id}) => id)).toEqual([1, 3, 4, 2]);
        expect(saved.data.find(row => row.id === 1).collapsed).toBe(false);
        expect(saved.data.find(row => row.id === 4).name).toBe('Renamed Note');
        expect(saved.data.find(row => row.id === 2).parentId).toBe(3);

        // Derived TreeModel fields stay out
        saved.data.forEach(row => {
            ['childCount', 'depth', 'hasError', 'isLoading', 'siblingCount', 'siblingIndex'].forEach(field => {
                expect(Object.hasOwn(row, field)).toBe(false)
            })
        });

        const copy = build(saved);

        expect(copy.get(1).collapsed).toBe(false);
        expect(copy.get(4).name).toBe('Renamed Note');
        expect(copy.get(2).parentId).toBe(3);
        expect(copy.toConfig().data).toEqual(saved.data)
    });

    test('untouched store and tree store emit no data, including when a sorter or filter is set later', () => {
        const store = build({className: DefaultPeople.config.className});
        const tree  = build({className: DefaultTree.config.className});

        expect(store.toConfig()).toEqual({className: DefaultPeople.config.className});
        expect(tree.toConfig()).toEqual({className: DefaultTree.config.className});

        store.sorters = [{property: 'name', direction: 'DESC'}];
        expect(store.toConfig().data).toBeUndefined();

        store.filters = [{property: 'name', value: 'Ann'}];
        expect(store.toConfig().data).toBeUndefined();

        tree.sorters = [{property: 'name', direction: 'DESC'}];
        expect(tree.toConfig().data).toBeUndefined();

        // Filter on a root node: matching a child inside a collapsed folder auto-expands its parent (TreeStore#filter)
        tree.filters = [{property: 'name', value: 'Docs'}];
        expect(tree.toConfig().data).toBeUndefined()
    });

    test('filtered store emits all rows and sorted store keeps given order', () => {
        const store = build({
            className: 'Neo.data.Store',
            data     : [{id: 1, name: 'Col'}, {id: 2, name: 'Ann'}, {id: 3, name: 'Bea'}],
            filters  : [{property: 'name', operator: '!==', value: 'Ann'}],
            model    : personModel,
            sorters  : [{property: 'name', direction: 'ASC'}]
        });

        expect(store.items.map(r => r.name)).toEqual(['Bea', 'Col']);

        const saved = store.toConfig();

        expect(saved.data).toEqual([
            {id: 1, name: 'Col'},
            {id: 2, name: 'Ann'},
            {id: 3, name: 'Bea'}
        ])
    });

    test('rows without an id come back without one, while trees keep generated ids', () => {
        const flat = build({
            className: 'Neo.data.Store',
            data     : [{name: 'Ann'}],
            model    : personModel
        });

        const flatSaved = flat.toConfig();
        expect(flatSaved.data).toEqual([{name: 'Ann'}]);

        const flatCopy = build(flatSaved);
        flatCopy.add({name: 'Bea'});
        expect(flatCopy.items.map(r => r.name)).toEqual(['Ann', 'Bea']);
        expect(new Set(flatCopy.items.map(r => flatCopy.getKey(r))).size).toBe(2);

        const tree = build({
            className: 'Neo.data.TreeStore',
            data     : [{name: 'Folder', isLeaf: false}],
            model    : DefaultTree.config.model
        });

        const rootId = tree.getKey(tree.items[0]);
        tree.insertNode({name: 'Child'}, {parentId: rootId});

        const treeSaved = tree.toConfig();
        expect(treeSaved.data.every(row => row.id != null)).toBe(true);
        expect(treeSaved.data.find(row => row.name === 'Child').parentId).toBe(rootId);

        const treeCopy = build(treeSaved);
        treeCopy.insertNode({name: 'Second'}, {parentId: rootId});
        expect(treeCopy.getChildren(rootId).map(r => r.name)).toEqual(['Child', 'Second'])
    });

    test('store with a url emits no data, and a row keeps an undeclared key', () => {
        const remote = build({
            className: 'Neo.data.Store',
            model    : personModel,
            url      : 'people.json'
        });

        expect(remote.toConfig().data).toBeUndefined();

        const local = build({
            className: 'Neo.data.Store',
            data     : [{id: 1, name: 'Ann', extra: 'kept'}],
            model    : personModel
        });

        local.get(1).name = 'Anna';

        expect(local.toConfig().data).toEqual([{id: 1, name: 'Anna', extra: 'kept'}])
    });

    test('store with class default rows keeps exact row count after clear(), data = [], and data = null', () => {
        const cleared = build({className: DefaultPeople.config.className});
        cleared.clear();
        expect(cleared.toConfig().data).toEqual([]);
        expect(build(cleared.toConfig()).count).toBe(0);

        const emptied = build({className: DefaultPeople.config.className});
        emptied.data = [];
        expect(emptied.toConfig().data).toEqual([]);
        expect(build(emptied.toConfig()).count).toBe(0);

        const nulled = build({className: DefaultPeople.config.className});
        nulled.data = null;
        expect(build(nulled.toConfig()).count).toBe(nulled.count)
    });

    test('tree with useCheckBoxes and a checked field preserves checked state in copy', () => {
        const list = build({
            className    : 'Neo.tree.List',
            useCheckBoxes: true,
            store        : {
                className: 'Neo.data.TreeStore',
                model    : CheckedTreeModel.config.className,
                data     : [
                    {id: 1, name: 'Alpha', isLeaf: false},
                    {id: 2, name: 'Beta',  parentId: 1, checked: true},
                    {id: 3, name: 'Gamma', parentId: 1}
                ]
            }
        }, {appName});

        list.store.get(3).checked = true;

        const saved = list.toConfig();
        const copy  = build(saved, {appName});

        expect(copy.store.get(2).checked).toBe(true);
        expect(copy.store.get(3).checked).toBe(true)
    });

    test('RA-1: tree move + ASC sorter keeps parents before children on JSON round-trip', () => {
        const tree = build({
            className: 'Neo.data.TreeStore',
            data     : [
                {id: 1, name: 'B', isLeaf: false},
                {id: 2, name: 'C', parentId: 1},
                {id: 3, name: 'A', isLeaf: false}
            ],
            model: DefaultTree.config.model
        });

        tree.moveNode({nodeOrKey: 2, targetParentId: 3});
        tree.sorters = [{property: 'name', direction: 'ASC'}];

        const copy = build(tree.toConfig());

        expect(copy.get(2).parentId).toBe(3)
    });

    test('RA-1: flat class with unkeyed default rows keeps data implicit when sorted and preserves given order on edit', () => {
        class UnkeyedPeople extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreBlueprint.UnkeyedPeople',
                data     : [{name: 'Z'}, {name: 'A'}],
                model    : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
            }
        }

        UnkeyedPeople = Neo.setupClass(UnkeyedPeople);

        const store = build({className: UnkeyedPeople.config.className});

        store.sorters = [{property: 'name', direction: 'ASC'}];
        expect(store.toConfig().data).toBeUndefined();

        store.getAt(0).name = 'A1';
        expect(store.toConfig().data).toEqual([{name: 'Z'}, {name: 'A1'}])
    });

    test('RA-2: explicitly supplied negative key is preserved while generated flat ids are omitted', () => {
        const store = build({
            className: 'Neo.data.Store',
            data     : [{id: 1, name: 'Seed'}],
            model    : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
        });

        store.add({id: -42, name: 'userKey'});
        store.add({name: 'generated'});

        const saved = store.toConfig();

        expect(saved.data).toEqual([
            {id: 1, name: 'Seed'},
            {id: -42, name: 'userKey'},
            {name: 'generated'}
        ]);

        const copy = build(saved);

        expect(copy.get(-42)?.name).toBe('userKey');
        expect(copy.count).toBe(3)
    });

    test('RA-3: blueprint: false excludes non-cloneable functions before cloning while ordinary functions report missing', () => {
        const model = {
            fields: [
                {name: 'id',      type: 'Integer'},
                {name: 'name',    type: 'String'},
                {name: 'handler', blueprint: false},
                {name: 'action'}
            ]
        };

        const excludedOnly = build({
            className: 'Neo.data.Store',
            model
        });

        excludedOnly.add({id: 1, name: 'Safe', handler: () => 'omit'});

        const missingNone = [];
        const savedSafe   = excludedOnly.toConfig({missing: missingNone});

        expect(savedSafe.data).toEqual([{id: 1, name: 'Safe'}]);
        expect(missingNone).toEqual([]);

        const withAction = build({
            className: 'Neo.data.Store',
            model
        });

        withAction.add({id: 2, name: 'Warn', action: () => 'keep'});

        const missingAction = [];
        const savedWarn     = withAction.toConfig({missing: missingAction});

        expect(savedWarn.data).toEqual([{id: 2, name: 'Warn'}]);
        expect(missingAction).toEqual(['data[0].action'])
    });

    test('RA-3: nested dot-path field with blueprint: false omits only that property without mutating source', () => {
        const sourceProfile = {temp: 'omit', other: 'keep'};
        const store         = Neo.create(Store, {
            model: {
                fields: [
                    {name: 'id',           type: 'Integer'},
                    {name: 'profile',      type: 'Object'},
                    {name: 'profile.temp', type: 'String', blueprint: false}
                ]
            }
        });

        instances.push(store);
        store.add({id: 1, profile: sourceProfile});

        const saved = store.toConfig();

        expect(saved.data).toEqual([{id: 1, profile: {other: 'keep'}}]);
        expect(sourceProfile).toEqual({temp: 'omit', other: 'keep'})
    });

    test('RA-4: defaultValue factory functions are never invoked during save and actual value survives reopen', () => {
        let count = 0;

        class FactoryStore extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreBlueprint.FactoryStore',
                data     : [{id: 1}],
                model    : {
                    fields: [
                        {name: 'id',  type: 'Integer'},
                        {name: 'seq', type: 'String', defaultValue: () => 'sequence-' + ++count}
                    ]
                }
            }
        }

        FactoryStore = Neo.setupClass(FactoryStore);

        const store = build({className: FactoryStore.config.className});

        expect(count).toBe(1);

        const firstSave  = store.toConfig();
        const secondSave = store.toConfig();

        expect(count).toBe(1);
        expect(firstSave.data).toEqual([{id: 1, seq: 'sequence-1'}]);
        expect(secondSave.data).toEqual([{id: 1, seq: 'sequence-1'}]);

        const copy = build(firstSave);

        expect(copy.get(1).seq).toBe('sequence-1')
    });

    test('RA-1: mixed keyed and unkeyed default rows stay implicit when sorted and keep original order on edit', () => {
        class MixedPeople extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreBlueprint.MixedPeople',
                data     : [{name: 'Z'}, {id: 54, name: 'A'}],
                model    : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
            }
        }

        MixedPeople = Neo.setupClass(MixedPeople);

        const store = build({className: MixedPeople.config.className});

        store.sorters = [{property: 'name', direction: 'ASC'}];
        expect(store.toConfig().data).toBeUndefined();

        store.get(54).name = 'A2';
        expect(store.toConfig().data).toEqual([{name: 'Z'}, {id: 54, name: 'A2'}])
    });

    test('RA-2: explicit negative key matching a previously generated key after clear() is preserved', () => {
        const store = build({
            className: 'Neo.data.Store',
            model    : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
        });

        for (let i = 0; i < 42; i++) {
            store.add({name: `gen-${i}`})
        }

        store.clear();
        store.add({id: -42, name: 'userKey'});

        const saved = store.toConfig();

        expect(saved.data).toEqual([{id: -42, name: 'userKey'}]);

        const copy = build(saved);

        expect(copy.get(-42)?.name).toBe('userKey')
    })
});
