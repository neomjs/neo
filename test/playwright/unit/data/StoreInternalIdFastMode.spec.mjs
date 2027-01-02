import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreInternalIdFastModeTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import {internalId}   from '../../../../src/core/ConfigSymbols.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

/**
 * @summary Builds a plain row object with exact `keyCount` own string keys and zero symbol properties.
 * @param {Number} keyCount Total own string keys including `id`, `firstname`, and `lastname`
 * @param {Number} rowIndex Unique row index
 * @returns {Object}
 */
const buildWideRow = (keyCount, rowIndex) => {
    const row = {id: `row-${rowIndex}`, firstname: `First${rowIndex}`, lastname: `Last${rowIndex}`};

    for (let c = 1; c <= keyCount - 3; c++) {
        row[`number${c}`] = (rowIndex + c) % 100
    }

    return row
};

/**
 * @summary Turbo-Mode stores assign stable internal IDs via RecordFactory's WeakMap side-table without mutating raw POJOs.
 */
test.describe('Neo.data.Store internalId non-mutating raw-row identity', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(store => store.destroy())
    });

    const track = store => {
        owned.push(store);
        return store
    };

    for (const [label, keyCount] of [['50-col (49 keys)', 49], ['200-col (199 keys)', 199]]) {
        test(`Turbo-Mode raw ${label} rows keep zero own symbols and untouched keys across add() and data=`, () => {
            const fields = [{name: 'id', type: 'String'}, {name: 'firstname', type: 'String'}, {name: 'lastname', type: 'String'}];

            for (let c = 1; c <= keyCount - 3; c++) {
                fields.push({name: `number${c}`, type: 'Int'})
            }

            const rawRows      = structuredClone([buildWideRow(keyCount, 0), buildWideRow(keyCount, 1)]),
                  expectedKeys = Object.keys(rawRows[0]),
                  store        = track(Neo.create(Store, {
                      autoInitRecords: false,
                      model          : {module: Model, fields}
                  }));

            store.add(rawRows);

            // Lazy on-demand: zero internal IDs allocated during bulk load until requested
            expect(store.internalIdMap.size).toBe(0);

            for (const raw of rawRows) {
                expect(store.getInternalKey(raw)).toBeNull();
                expect(Object.getOwnPropertySymbols(raw)).toEqual([]);

                const id = store.getInternalId(raw);

                expect(id).toMatch(/^neo-record-\d+$/);
                expect(store.getInternalKey(raw)).toBe(id);
                expect(store.getByInternalId(id)).toBe(raw);
                expect(Object.getOwnPropertySymbols(raw)).toEqual([]);
                expect(Object.keys(raw)).toEqual(expectedKeys)
            }

            const dataStore = track(Neo.create(Store, {
                autoInitRecords: false,
                model          : {module: Model, fields}
            }));

            dataStore.data = structuredClone([buildWideRow(keyCount, 10), buildWideRow(keyCount, 11)]);
            expect(dataStore.internalIdMap.size).toBe(0);

            for (const storedRaw of dataStore._items) {
                expect(dataStore.getInternalKey(storedRaw)).toBeNull();

                const id = dataStore.getInternalId(storedRaw);

                expect(id).toMatch(/^neo-record-\d+$/);
                expect(dataStore.getInternalKey(storedRaw)).toBe(id);
                expect(dataStore.getByInternalId(id)).toBe(storedRaw);
                expect(Object.getOwnPropertySymbols(storedRaw)).toEqual([]);
                expect(Object.keys(storedRaw)).toEqual(expectedKeys)
            }
        });
    }

    test('lazy hydration via get(internalId), getAt(index), and RecordFactory.createRecord preserves exact internalId', () => {
        const model = Neo.create(Model, {
                  fields: [
                      {name: 'id', type: 'String'},
                      {name: 'firstname', type: 'String'},
                      {name: 'lastname', type: 'String'},
                      {name: 'score', type: 'Int'}
                  ]
              }),
              raw0  = {id: 'r0', firstname: 'Ada', lastname: 'Lovelace', score: 10},
              raw1  = {id: 'r1', firstname: 'Grace', lastname: 'Hopper', score: 20},
              raw2  = {id: 'r2', firstname: 'Maryam', lastname: 'Mirzakhani', score: 30},
              store = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model
              }));

        store.add([raw0, raw1]);

        expect(store.internalIdMap.size).toBe(0);
        expect(store.getInternalKey(raw0)).toBeNull();
        expect(store.getInternalKey(raw1)).toBeNull();

        const id0 = store.getInternalId(raw0),
              id1 = store.getInternalId(raw1);

        expect(store.internalIdMap.size).toBe(2);
        expect(Object.getOwnPropertySymbols(raw0)).toEqual([]);
        expect(Object.getOwnPropertySymbols(raw1)).toEqual([]);

        // 1. Hydrate via store.get(internalId)
        const rec0 = store.get(id0);

        expect(RecordFactory.isRecord(rec0)).toBe(true);
        expect(rec0[internalId]).toBe(id0);
        expect(store.getInternalId(rec0)).toBe(id0);
        expect(store.getInternalKey(rec0)).toBe(id0);
        expect(store.getByInternalId(id0)).toBe(rec0);
        expect(store.get(id0)).toBe(rec0);
        expect(store._items[0]).toBe(rec0);
        // Raw row remains unmutated and retains its WeakMap identity for rollback callers
        expect(Object.getOwnPropertySymbols(raw0)).toEqual([]);
        expect(store.getInternalKey(raw0)).toBe(id0);

        // 2. Hydrate via store.getAt(1)
        const rec1 = store.getAt(1);

        expect(RecordFactory.isRecord(rec1)).toBe(true);
        expect(rec1[internalId]).toBe(id1);
        expect(store.getByInternalId(id1)).toBe(rec1);
        expect(store.get(id1)).toBe(rec1);
        expect(Object.getOwnPropertySymbols(raw1)).toEqual([]);
        expect(store.getInternalId(raw1)).toBe(id1);

        // 3. Direct RecordFactory.createRecord preserves WeakMap internalId
        const id2  = RecordFactory.ensureInternalId(raw2),
              rec2 = RecordFactory.createRecord(model, raw2);

        expect(Object.getOwnPropertySymbols(raw2)).toEqual([]);
        expect(rec2[internalId]).toBe(id2);
        expect(RecordFactory.getInternalId(rec2)).toBe(id2);
        expect(RecordFactory.getInternalId(raw2)).toBe(id2);

        model.release()
    });

    test('filtered store allItems projection and lazy hydration heal both internalIdMaps without mutating raw rows', () => {
        const raw0  = {id: 'a', active: true},
              raw1  = {id: 'b', active: false},
              store = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id', type: 'String'},
                          {name: 'active', type: 'Boolean'}
                      ]
                  }
              }));

        store.add([raw0, raw1]);
        expect(store.internalIdMap.size).toBe(0);

        store.filters = [{property: 'active', value: true}];
        expect(store.internalIdMap.size).toBe(0);
        expect(store.allItems.internalIdMap.size).toBe(0);

        // Requesting IDs lazily populates only the collections that hold each row
        const id0 = store.getInternalId(raw0),
              id1 = store.getInternalId(raw1);

        expect(store.getByInternalId(id0)).toBe(raw0);
        expect(store.getByInternalId(id1)).toBeNull();
        expect(store.allItems.getByInternalId(id0)).toBe(raw0);
        expect(store.allItems.getByInternalId(id1)).toBe(raw1);
        expect(Object.getOwnPropertySymbols(raw0)).toEqual([]);
        expect(Object.getOwnPropertySymbols(raw1)).toEqual([]);

        // Clearing and re-applying filters preserves already-assigned lazy IDs
        store.clearFilters();
        expect(store.getByInternalId(id1)).toBe(raw1);
        store.filters = [{property: 'active', value: true}];
        expect(store.getByInternalId(id0)).toBe(raw0);
        expect(store.getByInternalId(id1)).toBeNull();

        const rec0 = store.get(id0);

        expect(rec0[internalId]).toBe(id0);
        expect(store.getByInternalId(id0)).toBe(rec0);
        expect(store.allItems.getByInternalId(id0)).toBe(rec0);
        expect(Object.getOwnPropertySymbols(raw0)).toEqual([])
    });

    test('TreeStore lazy hydration via internalId preserves exact internalId without mutating raw nodes', () => {
        const rootRaw  = {id: 'root-1', name: 'Root', isLeaf: false, collapsed: true},
              childRaw = {id: 'child-1', parentId: 'root-1', name: 'Child', isLeaf: true},
              store    = track(Neo.create(TreeStore, {
                  autoInitRecords: false,
                  model          : {
                      module: TreeModel,
                      fields: [
                          {name: 'id', type: 'String'},
                          {name: 'name', type: 'String'},
                          {name: 'parentId', type: 'String', nullable: true}
                      ]
                  }
              }));

        store.add([rootRaw, childRaw]);
        store.expandAll();

        // Bulk add + expandAll allocate zero internal IDs for untouched raw tree nodes
        expect(store.internalIdMap.size).toBe(0);

        const rawChild = store._items[1];

        expect(store.getInternalKey(rawChild)).toBeNull();

        const childId = store.getInternalId(rawChild);

        expect(childId).toMatch(/^neo-record-\d+$/);
        expect(Object.getOwnPropertySymbols(rawChild)).toEqual([]);
        expect(store.getByInternalId(childId)).toBe(rawChild);

        // Collapse + re-expand preserves the already-requested internalId in internalIdMap
        store.collapseAll();
        expect(store.getByInternalId(childId)).toBeNull();
        store.expandAll();
        expect(store.getByInternalId(childId)).toBe(rawChild);

        const hydrated = store.get(childId);

        expect(RecordFactory.isRecord(hydrated)).toBe(true);
        expect(hydrated[internalId]).toBe(childId);
        expect(store.getInternalId(hydrated)).toBe(childId);
        expect(store.getByInternalId(childId)).toBe(hydrated);
        expect(store._items[1]).toBe(hydrated);
        expect(store.indexOf(hydrated)).toBe(1);
        expect(Object.getOwnPropertySymbols(rawChild)).toEqual([])
    });

    test('pre-tagged [internalId] objects honor their explicit symbol value before and after hydration', () => {
        const customId = 'custom-internal-id',
              tagged   = {id: 1, name: 'Tagged', [internalId]: customId},
              store    = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id', type: 'Int'},
                          {name: 'name', type: 'String'}
                      ]
                  }
              }));

        store.add(tagged);

        expect(store.getInternalKey(tagged)).toBe(customId);
        expect(store.getInternalId(tagged)).toBe(customId);
        expect(store.getByInternalId(customId)).toBe(tagged);

        const record = store.get(customId);

        expect(RecordFactory.isRecord(record)).toBe(true);
        expect(record[internalId]).toBe(customId);
        expect(store.getInternalId(record)).toBe(customId);
        expect(store.getInternalKey(record)).toBe(customId);
        expect(store.getByInternalId(customId)).toBe(record)
    });

    test('getInternalId is idempotent, non-mutating, ignores foreign objects in internalIdMap, and handles null inputs', () => {
        const ownedRow = {id: 'u1', value: 1},
              foreign  = {id: 'u1', value: 42},
              store    = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {module: Model, fields: [{name: 'id', type: 'String'}, {name: 'value', type: 'Int'}]}
              }));

        store.add(ownedRow);

        // Non-allocating lookups return null without mutating
        expect(RecordFactory.getInternalId(null)).toBeNull();
        expect(RecordFactory.getInternalId(undefined)).toBeNull();
        expect(RecordFactory.getInternalId('primitive')).toBeNull();
        expect(RecordFactory.ensureInternalId(null)).toBeNull();
        expect(RecordFactory.ensureInternalId(undefined)).toBeNull();
        expect(RecordFactory.ensureInternalId(123)).toBeNull();
        expect(store.getInternalKey(ownedRow)).toBeNull();
        expect(store.getInternalKey(foreign)).toBeNull();
        expect(Object.getOwnPropertySymbols(foreign)).toEqual([]);

        // Requesting ID for a foreign object with the same key does not pollute store.internalIdMap
        const foreignId = store.getInternalId(foreign);

        expect(foreignId).toMatch(/^neo-record-\d+$/);
        expect(store.getInternalId(foreign)).toBe(foreignId);
        expect(store.getInternalKey(foreign)).toBe(foreignId);
        expect(store.getByInternalId(foreignId)).toBeNull();
        expect(store.internalIdMap.size).toBe(0);
        expect(Object.getOwnPropertySymbols(foreign)).toEqual([]);

        // Requesting ID for the owned row registers it cleanly and is idempotent
        const ownedId = store.getInternalId(ownedRow);

        expect(ownedId).toMatch(/^neo-record-\d+$/);
        expect(ownedId).not.toBe(foreignId);
        expect(store.getInternalId(ownedRow)).toBe(ownedId);
        expect(store.getInternalKey(ownedRow)).toBe(ownedId);
        expect(store.getByInternalId(ownedId)).toBe(ownedRow);
        expect(Object.getOwnPropertySymbols(ownedRow)).toEqual([])
    });

    test('updateRows seal hydration preserves internalId across commit and rollback for flat Store, nested fields, and TreeStore', () => {
        // 1. Flat Store: commit preserves prior internalId; rollback restores raw row under prior internalId
        const flatRaw1  = {id: 1, score: 10},
              flatRaw2  = {id: 2, score: 20},
              flatStore = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id', type: 'Int'},
                          {name: 'score', type: 'Int'}
                      ]
                  }
              }));

        flatStore.add([flatRaw1, flatRaw2]);

        const priorFlatId = flatStore.getInternalId(flatRaw2);

        // Failing seal on a row with prior ID restores raw row; failing seal on an unasked row leaves no stale map entry
        let sealedFlat1 = null,
            sealedFlat2 = null;

        expect(() => flatStore.updateRows(
            [{key: 1, values: {score: 11}}, {key: 2, values: {score: 22}}],
            {
                seal: () => {
                    sealedFlat1 = flatStore.get(1);
                    sealedFlat2 = flatStore.get(2);
                    expect(sealedFlat2[internalId]).toBe(priorFlatId);
                    expect(flatStore.getByInternalId(priorFlatId)).toBe(sealedFlat2);
                    throw new Error('reject seal')
                }
            }
        )).toThrow('reject seal');

        expect(flatStore.getByInternalId(priorFlatId)).toBe(flatRaw2);
        expect(flatStore.getByInternalId(sealedFlat1[internalId])).toBeNull();
        expect(flatStore.internalIdMap.size).toBe(1);

        // Committing seal keeps the exact prior internalId pointing to the hydrated Record
        let committedFlat2 = null;

        expect(flatStore.updateRows(
            [{key: 2, values: {score: 25}}],
            {
                seal: () => {
                    committedFlat2 = flatStore.get(2);
                }
            }
        )).toEqual({errors: [], missing: []});

        expect(RecordFactory.isRecord(committedFlat2)).toBe(true);
        expect(committedFlat2[internalId]).toBe(priorFlatId);
        expect(flatStore.getInternalId(committedFlat2)).toBe(priorFlatId);
        expect(flatStore.getByInternalId(priorFlatId)).toBe(committedFlat2);
        expect(Object.getOwnPropertySymbols(flatRaw2)).toEqual([]);

        // 2. Nested-fields Store (model.hasNestedFields === true)
        const nestedRaw   = {id: 2, meta: {score: 20}},
              nestedStore = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id', type: 'Int'},
                          {name: 'meta.score', type: 'Int'}
                      ]
                  }
              }));

        nestedStore.add(nestedRaw);

        const priorNestedId = nestedStore.getInternalId(nestedRaw);
        let   sealedNested  = null;

        expect(nestedStore.updateRows(
            [{key: 2, values: {'meta.score': 99}}],
            {
                seal: () => {
                    sealedNested = nestedStore.get(2);
                }
            }
        )).toEqual({errors: [], missing: []});

        expect(RecordFactory.isRecord(sealedNested)).toBe(true);
        expect(sealedNested[internalId]).toBe(priorNestedId);
        expect(nestedStore.getByInternalId(priorNestedId)).toBe(sealedNested);
        expect(Object.getOwnPropertySymbols(nestedRaw)).toEqual([]);

        // 3. TreeStore
        const treeRoot  = {id: 'r', name: 'Root', isLeaf: false, collapsed: false},
              treeChild = {id: 'c', parentId: 'r', name: 'Child', isLeaf: true},
              treeStore = track(Neo.create(TreeStore, {
                  autoInitRecords: false,
                  model          : {
                      module: TreeModel,
                      fields: [
                          {name: 'id', type: 'String'},
                          {name: 'name', type: 'String'},
                          {name: 'parentId', type: 'String', nullable: true}
                      ]
                  }
              }));

        treeStore.add([treeRoot, treeChild]);

        const priorTreeId = treeStore.getInternalId(treeChild);
        let   sealedTree  = null;

        expect(treeStore.updateRows(
            [{key: 'c', values: {name: 'Renamed'}}],
            {
                seal: () => {
                    sealedTree = treeStore.get('c');
                }
            }
        )).toEqual({errors: [], missing: []});

        expect(RecordFactory.isRecord(sealedTree)).toBe(true);
        expect(sealedTree[internalId]).toBe(priorTreeId);
        expect(treeStore.getByInternalId(priorTreeId)).toBe(sealedTree);
        expect(treeStore.get(priorTreeId)).toBe(sealedTree);
        expect(Object.getOwnPropertySymbols(treeChild)).toEqual([])
    });

    test('eager createRecord preserves WeakMap internalId across unkeyed row spread without mutating source', () => {
        const raw        = {name: 'Unkeyed'},
              eagerStore = track(Neo.create(Store, {
                  autoInitRecords: true,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id', type: 'String'},
                          {name: 'name', type: 'String'}
                      ]
                  }
              }));

        const priorId = RecordFactory.ensureInternalId(raw);

        expect(Object.getOwnPropertySymbols(raw)).toEqual([]);

        const record = eagerStore.createRecord(raw);

        expect(RecordFactory.isRecord(record)).toBe(true);
        expect(record[internalId]).toBe(priorId);
        expect(eagerStore.getInternalId(record)).toBe(priorId);
        expect(Object.getOwnPropertySymbols(raw)).toEqual([])
    })
});
