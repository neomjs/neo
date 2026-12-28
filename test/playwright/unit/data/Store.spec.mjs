import {setup} from '../../setup.mjs';

const appName = 'StoreTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Collection      from '../../../../src/collection/Base.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Model           from '../../../../src/data/Model.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import Store           from '../../../../src/data/Store.mjs';
import StoreHistory    from '../../../../src/data/StoreHistory.mjs';

test.describe('Generated row keys', () => {
    const model  = {module: TreeModel, fields: [{name: 'id'}, {name: 'name'}]},
          folder = () => ({id: 'f', name: 'Folder', isLeaf: false, collapsed: false});

    for (const autoInitRecords of [true, false]) {
        for (const method of ['data', 'add']) {
            test(`tree leaves in one ${method} batch (eager=${autoInitRecords})`, () => {
                const leaves = ['One', 'Two', 'Three'].map(name => ({name, parentId: 'f'})),
                      data   = method === 'data' ? [folder(), ...leaves] : [folder()],
                      tree   = Neo.create(TreeStore, {autoInitRecords, model, data});

                if (method === 'add') tree.add(leaves);

                expect(tree.items.map(row => row.name)).toEqual(['Folder', 'One', 'Two', 'Three']);
                expect(tree.items.map(row => row.id)).toEqual(['f', -1, -2, -3]);
                tree.destroy()
            })
        }

        test(`sequential keys in an empty store (eager=${autoInitRecords})`, () => {
            const store = Neo.create(Store, {autoInitRecords, model});

            expect(store.add([{}, {}, {}]).map(row => row.id)).toEqual([-1, -2, -3]);
            store.destroy()
        });

        for (const kind of ['store', 'filtered store', 'closed tree', 'collection']) {
            if (kind === 'collection' && !autoInitRecords) continue;

            test(`reload a ${kind} (eager=${autoInitRecords})`, () => {
                const first = Neo.create(Store, {autoInitRecords, model});
                first.add({name: 'Ann', parentId: 'f'});
                first.add({name: 'Bea', parentId: 'f'});

                const data = JSON.parse(JSON.stringify(first.items)),
                      tree = kind === 'closed tree';
                first.destroy();

                if (tree) data.unshift({...folder(), collapsed: true});

                const second = kind === 'collection' ? Neo.create(Collection, {items: data})
                    : Neo.create(tree ? TreeStore : Store, {autoInitRecords, model, data});

                if (kind === 'filtered store') second.filters = [{property: 'name', operator: '!==', value: 'Ann'}];
                if (tree || kind === 'filtered store') expect(second.count).toBe(1);

                for (const name of ['Col', 'Dee', 'Eva']) {
                    const [added] = second.add({name});
                    expect(added?.name).toBe(name);
                    expect(second.get(added.id)).toMatchObject({name})
                }

                if (tree) second.expand('f');
                if (kind === 'filtered store') second.clearFilters();
                const rows = second.items.slice(tree ? 1 : 0);
                expect(rows.map(row => row.name)).toEqual(['Ann', 'Bea', 'Col', 'Dee', 'Eva']);
                expect(rows.map(row => row.id)).toEqual([-1, -2, -3, -4, -5]);
                second.destroy()
            })
        }
    }
});

/**
 * @summary Tests for Neo.data.Store
 */
test.describe('Neo.data.Store explicit data assignment intent', () => {
    let store;

    test.afterEach(() => store?.destroy());

    for (const autoInitRecords of [true, false]) {
        test(`continuation preserves data hooks, filtering and fresh records (eager=${autoInitRecords})`, async () => {
            store = Neo.create(Store, {
                autoInitRecords,
                model  : {module: Model, fields: [{name: 'id', type: 'String'}, {name: 'rank'}, {name: 'hidden'}]},
                sorters: [{property: 'rank', direction: 'ASC'}],
                data   : [{id: 'a', rank: 2}, {id: 'b', rank: 3}]
            });
            await store.ready();
            store.filters = [{filterBy: ({item}) => item.hidden === true}];
            const previous = store.get('a'), loads = [], hooks = [], before = store.beforeSetData;
            store.beforeSetData = function(value, oldValue) {
                hooks.push(value.map(({id, rank, hidden}) => ({id, rank, hidden})));
                return before.call(this, value, oldValue)
            };
            store.on('load', ({postChunkLoad, items}) => loads.push({postChunkLoad, count: items.length}));
            const data = [{id: 'a', rank: 4}, {id: 'b', rank: 1}, {id: 'hidden', rank: 0, hidden: true}];

            store.setData(data, {continuation: true});

            expect(hooks).toEqual([data.map(({id, rank, hidden}) => ({id, rank, hidden}))]);
            expect(store.data.map(item => item.id)).toEqual(data.map(item => item.id));
            expect(store.items.map(item => item.id)).toEqual(['b', 'a']);
            expect(store.allItems.count).toBe(3);
            expect(store.get('a')).not.toBe(previous);
            expect(loads).toEqual([{postChunkLoad: true, count: 2}]);

            loads.length = 0;
            store.setData([{id: 'short', rank: 0}]);
            expect(store.items.map(item => item.id)).toEqual(['short']);
            expect(store.allItems.count).toBe(1);
            expect(loads.every(event => event.postChunkLoad === false)).toBe(true);
            expect(loads.length).toBeGreaterThan(0);

            loads.length = 0;
            store.setData([], {continuation: true});
            expect(store.count).toBe(0);
            expect(store.allItems.count).toBe(0);
            expect(loads).toEqual([{postChunkLoad: true, count: 0}]);

            loads.length = 0;
            store.add({id: 'ordinary', rank: 0});
            expect(loads).toEqual([{postChunkLoad: false, count: 1}]);
            loads.length = 0;
            store.sort('rank');
            expect(loads.length).toBeGreaterThan(0);
            expect(loads.some(event => event.postChunkLoad === true)).toBe(false)
        });
    }

    test('a nested ordinary assignment and later mutation do not inherit continuation', async () => {
        store = Neo.create(Store, {model: {module: Model, fields: [{name: 'id', type: 'String'}]}, data: [{id: 'initial'}]});
        await store.ready();
        const loads  = [];
        let   nested = false;
        store.on('load', ({postChunkLoad}) => {
            loads.push(postChunkLoad);
            if (!nested) {
                nested = true;
                store.setData([{id: 'nested'}]);
            }
        });

        store.setData([{id: 'outer'}], {continuation: true});
        store.add({id: 'later'});

        expect(loads).toEqual([true, false, false]);
        expect(store.items.map(item => item.id)).toEqual(['nested', 'later'])
    });

    test('a rejected config hook restores the continuation context', async () => {
        store = Neo.create(Store, {model: {module: Model, fields: [{name: 'id', type: 'String'}]}, data: [{id: 'initial'}]});
        await store.ready();
        const loads = [], before = store.beforeSetData;
        store.beforeSetData = function(value, oldValue) {
            if (value[0]?.id === 'throw') throw new Error('hook refused');
            return before.call(this, value, oldValue)
        };
        store.on('load', ({postChunkLoad}) => loads.push(postChunkLoad));

        expect(() => store.setData([{id: 'throw'}], {continuation: true})).toThrow('hook refused');
        store.data = [{id: 'ordinary'}];

        expect(loads).toEqual([false]);
        expect(store.items.map(item => item.id)).toEqual(['ordinary'])
    });

    test('asContinuation marks the loads of an add and a splice, returns what its callback returns, and leaves later mutations ordinary', async () => {
        store = Neo.create(Store, {model: {module: Model, fields: [{name: 'id', type: 'String'}]}, data: [{id: 'a'}, {id: 'b'}]});
        await store.ready();
        const loads = [];
        store.on('load', ({postChunkLoad}) => loads.push(postChunkLoad));

        const count = store.asContinuation(() => {
            store.add({id: 'c'});
            store.splice(0, 1);
            return store.count
        });

        expect(count).toBe(2);
        expect(loads).toEqual([true, true]);

        loads.length = 0;
        store.add({id: 'd'});
        expect(loads).toEqual([false])
    });

    test('asContinuation restores the ordinary context after a throw, and an ordinary assignment inside it stays ordinary', async () => {
        store = Neo.create(Store, {model: {module: Model, fields: [{name: 'id', type: 'String'}]}, data: [{id: 'a'}]});
        await store.ready();
        const loads = [];
        store.on('load', ({postChunkLoad}) => loads.push(postChunkLoad));

        expect(() => store.asContinuation(() => {
            store.add({id: 'b'});
            throw new Error('producer failed')
        })).toThrow('producer failed');
        store.add({id: 'c'});
        expect(loads).toEqual([true, false]);

        loads.length = 0;
        store.asContinuation(() => {
            store.setData([{id: 'replaced'}]);
            store.add({id: 'after'})
        });
        expect(loads.length).toBeGreaterThan(1);
        expect(loads.slice(0, -1).every(postChunkLoad => postChunkLoad === false), 'the nested assignment is ordinary').toBe(true);
        expect(loads.at(-1), 'the outer continuation returns after it').toBe(true);
        expect(store.items.map(item => item.id)).toEqual(['replaced', 'after'])
    });
});

/**
 * @summary An equal data assignment must not raise `isLoading`: a skipped assignment leaves an idle Store idle and
 * preserves a real outstanding load's pending state, so later opted-in edits keep re-sorting and re-filtering.
 */
test.describe('Neo.data.Store equal data assignment loading flag', () => {
    let store;

    test.afterEach(() => store?.destroy());

    const initialData = () => [{id: 'A', rank: 3, active: true}, {id: 'B', rank: 8, active: true}];

    const createStore = async (autoInitRecords, config={}) => {
        store = Neo.create(Store, {
            autoInitRecords,
            model: {module: Model, fields: [
                {name: 'id',     type: 'String'},
                {name: 'rank',   type: 'Integer'},
                {name: 'active', type: 'Boolean'}
            ]},
            data: initialData(),
            ...config
        });
        await store.ready();
        return store
    };

    const ids = () => store.items.map(item => item.id);

    const optInProjections = () => {
        store.sorters = [{property: 'rank', direction: 'ASC', reapplyOnRecordChange: true}];
        store.filters = [{property: 'active', operator: '===', value: true, reapplyOnRecordChange: true}]
    };

    /** @summary Controls request settlement without timers or transport infrastructure. */
    function deferred() {
        let resolve, reject;
        const promise = new Promise((yes, no) => {resolve = yes; reject = no});
        return {promise, resolve, reject}
    }

    for (const autoInitRecords of [true, false]) {
        for (const [label, assign] of [
            ['setData(store.data)',                       s => s.setData(s.data)],
            ['a fresh equal array to store.data',         s => {s.data = initialData()}],
            ['setData(store.data, {continuation: true})', s => s.setData(s.data, {continuation: true})],
            ['no equal assignment (control)',             () => {}]
        ]) {
            test(`${label} leaves an idle store idle and later edits reapply (eager=${autoInitRecords})`, async () => {
                await createStore(autoInitRecords, {history: {}});
                const heldRow = store.getRow('A'), loads = [];
                store.on('load', () => loads.push(1));

                assign(store);

                expect(store.getRow('A'), 'the same row object survives').toBe(heldRow);
                if (!autoInitRecords) {
                    expect(RecordFactory.isRecord(store.getRow('A')), 'the assignment keeps the Turbo row raw').toBe(false)
                }
                expect(store.isLoading, 'isLoading stays false').toBe(false);
                expect(loads, 'no load event from the assignment').toHaveLength(0);
                expect(store.history.canUndo, 'no history step from the assignment').toBe(false);

                optInProjections();

                store.updateRows([{key: 'A', values: {rank: 9}}]);
                expect(ids(), 'after the rank edit').toEqual(['B', 'A']);
                if (!autoInitRecords) {
                    expect(RecordFactory.isRecord(store.getRow('A')), 'the rank edit keeps the Turbo row raw').toBe(false)
                }

                store.updateRows([{key: 'A', values: {active: false}}]);
                expect(ids(), 'after the active edit').toEqual(['B']);
                if (!autoInitRecords) {
                    expect(RecordFactory.isRecord(store.getRow('A')), 'the active edit keeps the Turbo row raw').toBe(false)
                }
            });
        }

        test(`undo and redo replay the edits after an equal assignment (eager=${autoInitRecords})`, async () => {
            await createStore(autoInitRecords, {history: {}});
            const events = [];
            store.on({
                recordChange: ({record}) => events.push(['record', record.id]),
                rowsChange  : ({keys})   => events.push(['rows', ...keys])
            });

            store.setData(store.data);

            expect(store.isLoading).toBe(false);
            expect(store.history.canUndo).toBe(false);

            optInProjections();

            store.updateRows([{key: 'A', values: {rank: 9}}]);
            expect(ids()).toEqual(['B', 'A']);

            store.updateRows([{key: 'A', values: {active: false}}]);
            expect(ids()).toEqual(['B']);
            expect(store.history.canUndo).toBe(true);
            expect(store.history.canRedo).toBe(false);

            events.length = 0;
            expect(store.history.undo()).toEqual({status: 'committed'});
            expect(ids(), 'undo restores membership').toEqual(['B', 'A']);
            expect(store.get('A').active, 'undo restores the value').toBe(true);
            expect(events.length, 'undo publishes notifications').toBeGreaterThan(0);

            events.length = 0;
            expect(store.history.redo()).toEqual({status: 'committed'});
            expect(ids(), 'redo re-applies the filter change').toEqual(['B']);
            expect(store.allItems.get('A').active, 'redo re-applies the value').toBe(false);
            expect(events.length, 'redo publishes notifications').toBeGreaterThan(0)
        });
    }

    test('a genuinely different array replaces data with normal load signalling', async () => {
        await createStore(true);
        const loads = [];
        store.on('load', ({postChunkLoad}) => loads.push(postChunkLoad));

        store.setData([{id: 'C', rank: 1, active: true}]);
        expect(ids()).toEqual(['C']);
        expect(store.isLoading).toBe(false);
        expect(loads.length).toBeGreaterThan(0);
        expect(loads.every(flag => flag === false)).toBe(true);

        loads.length = 0;
        store.setData([{id: 'D', rank: 2, active: false}], {continuation: true});
        expect(ids()).toEqual(['D']);
        expect(store.isLoading).toBe(false);
        expect(loads).toEqual([true])
    });

    test('an equal assignment during an in-flight load preserves the pending state and normal settlement', async () => {
        const read = deferred();
        store = Neo.create(Store, {
            model: {module: Model, fields: [
                {name: 'id',     type: 'String'},
                {name: 'rank',   type: 'Integer'},
                {name: 'active', type: 'Boolean'}
            ]},
            data: initialData()
        });
        await store.ready();
        store.pipeline.read = () => read.promise;

        const loading = store.load();
        expect(store.isLoading).toBe(true);
        expect(store.isLoadPending).toBe(true);

        store.pipeline.fire('data', initialData());

        const rows = store.items;
        expect(ids()).toEqual(['A', 'B']);
        expect(store.isLoading).toBe(false);
        expect(store.isStreaming).toBe(true);
        expect(store.isLoadPending).toBe(true);

        store.setData(store.data);

        expect(store.items).toEqual(rows);
        expect(store.isLoading, 'the equal assignment preserves the progressive loading state').toBe(false);
        expect(store.isStreaming, 'the equal assignment preserves streaming').toBe(true);
        expect(store.isLoadPending, 'the request stays pending').toBe(true);

        read.resolve({data: initialData(), totalCount: 2});
        await loading;
        expect(store.isLoading).toBe(false);
        expect(store.isLoadPending).toBe(false);
        expect(ids()).toEqual(['A', 'B'])
    });

    test('reapplication stays disabled when the sorter and filter do not opt in', async () => {
        await createStore(true);

        store.setData(store.data);
        expect(store.isLoading).toBe(false);

        store.sorters = [{property: 'rank', direction: 'ASC'}];
        store.filters = [{property: 'active', operator: '===', value: true}];

        store.updateRows([{key: 'A', values: {rank: 9}}]);
        expect(ids(), 'no re-sort without opt-in').toEqual(['A', 'B']);

        store.updateRows([{key: 'A', values: {active: false}}]);
        expect(ids(), 'no re-filter without opt-in').toEqual(['A', 'B'])
    });
});

test.describe('Neo.data.Store', () => {
    let store;

    test.beforeEach(() => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            model: {
                module: Model,
                fields: [
                    {name: 'id',   type: 'String'},
                    {name: 'name', type: 'String'}
                ]
            },
            items: [
                {id: '1', name: 'Item 1'},
                {id: '2', name: 'Item 2'}
            ]
        });
    });

    test('Add items (init=true by default)', () => {
        const result = store.add({id: '3', name: 'Item 3'});

        expect(store.count).toBe(3);
        expect(result.length).toBe(1);
        expect(RecordFactory.isRecord(result[0])).toBe(true);
        expect(result[0].name).toBe('Item 3');
    });

    test('Add items (init=false)', () => {
        const result = store.add({id: '4', name: 'Item 4'}, false);

        expect(store.count).toBe(3); // count is 3 because we added 1 to the initial 2
        expect(result.length).toBe(1);
        expect(RecordFactory.isRecord(result[0])).toBe(false);
        expect(result[0].name).toBe('Item 4');
    });

    test('initRecord with raw object', () => {
        const raw = {id: '5', name: 'Item 5'};
        // Manually add raw item first so it's in the store (initRecord retrieves it)
        store.add(raw, false);

        const record = store.initRecord(raw);

        expect(RecordFactory.isRecord(record)).toBe(true);
        expect(record.name).toBe('Item 5');
        // Verify it replaced the raw item in the store
        expect(store.get('5')).toBe(record);
    });

    test('initRecord with existing record (Optimization)', () => {
        const raw = {id: '6', name: 'Item 6'};
        store.add(raw, false);
        const record = store.initRecord(raw); // Create the record

        // Now call initRecord again with the record instance
        const sameRecord = store.initRecord(record);

        expect(sameRecord).toBe(record);
        expect(RecordFactory.isRecord(sameRecord)).toBe(true);
    });

    test('autoInitRecords config', () => {
        const lazyStore = Neo.create(Store, {
            autoInitRecords: false,
            keyProperty: 'id',
            model: {
                module: Model,
                fields: [{name: 'id'}, {name: 'name'}]
            }
        });

        const result = lazyStore.add({id: 'lazy1', name: 'Lazy Item'});
        expect(RecordFactory.isRecord(result[0])).toBe(false);

        const insertResult = lazyStore.insert(0, {id: 'lazy2', name: 'Lazy Insert'});
        expect(RecordFactory.isRecord(insertResult[0])).toBe(false);

        // Test data config
        lazyStore.data = [{id: 'lazy3', name: 'Lazy Data'}];

        // Check internal map directly to verify it is stored as a raw object (lazy)
        const rawItem = lazyStore.map.get('lazy3');
        expect(RecordFactory.isRecord(rawItem)).toBe(false);

        // Accessing via get() should instantiate the record
        const record = lazyStore.get('lazy3');
        expect(RecordFactory.isRecord(record)).toBe(true);
    });

    // forEach hands its callbacks one shared copy of the items: these pin what that copy holds
    test.describe('forEach callback items', () => {
        function createLazyStore() {
            return Neo.create(Store, {
                autoInitRecords: false,
                keyProperty    : 'id',
                model          : {module: Model, fields: [{name: 'id'}, {name: 'name'}]},
                data           : [{id: 1, name: 'a'}, {id: 2, name: 'b'}]
            })
        }

        test('every reached entry is the Record the callback receives', () => {
            const lazyStore = createLazyStore();

            lazyStore.forEach((record, index, items) => {
                expect(RecordFactory.isRecord(record)).toBe(true);
                expect(items[index]).toBe(record)
            });

            lazyStore.destroy()
        });

        test('mutating the items copy leaves the store untouched', () => {
            const
                lazyStore = createLazyStore(),
                seen      = [];

            lazyStore.forEach((record, index, items) => {
                index === 0 && items.pop();
                seen.push(record.id);
                expect(items[index]).toBe(record)
            });

            expect(seen).toEqual([1, 2]);
            expect(lazyStore.count).toBe(2);

            lazyStore.destroy()
        });

        test('a record a callback adds is visited and appears in the next copy', () => {
            const
                lazyStore = createLazyStore(),
                seen      = [];

            lazyStore.forEach((record, index, items) => {
                index === 0 && lazyStore.add({id: 3, name: 'c'});
                seen.push(record.id);
                index === 2 && expect(items).toHaveLength(3)
            });

            expect(seen).toEqual([1, 2, 3]);

            lazyStore.destroy()
        })
    });

    test.describe('Temporary negative record IDs (#3559)', () => {
        test('assigns clean, non-mutating temporary IDs in eager mode with String keys', () => {
            const
                rawInitial = {name: 'Alpha'},
                rawAdded   = {name: 'Beta'},
                rawCreated = {name: 'Gamma'},
                changes    = [];

            const stringKeyStore = Neo.create(Store, {
                model: {
                    module             : Model,
                    trackModifiedFields: true,
                    fields             : [
                        {name: 'id',   type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data     : [rawInitial],
                listeners: {
                    recordChange: data => changes.push(data)
                }
            });

            // Caller raw object must remain untouched
            expect(rawInitial.id).toBeUndefined();

            const firstRecord = stringKeyStore.getAt(0);
            expect(firstRecord.id).toBe('-1');
            expect(stringKeyStore.get('-1')).toBe(firstRecord);
            expect(firstRecord.isModified).toBe(false);
            expect(firstRecord.isModifiedField('id')).toBe(false);
            expect(firstRecord.version).toBe(2);

            // Adding a keyless item returns the created record and indexes by converted String key
            const addedRecords = stringKeyStore.add(rawAdded);
            expect(rawAdded.id).toBeUndefined();
            expect(addedRecords).toHaveLength(1);
            expect(addedRecords[0]).not.toBeNull();
            expect(addedRecords[0].id).toBe('-2');
            expect(stringKeyStore.get('-2')).toBe(addedRecords[0]);
            expect(addedRecords[0].isModified).toBe(false);
            expect(addedRecords[0].isModifiedField('id')).toBe(false);
            expect(addedRecords[0].version).toBe(2);
            expect(changes).toHaveLength(0);

            // Direct createRecord() also assigns temporary negative key before instantiation
            const standaloneRecord = stringKeyStore.createRecord(rawCreated);
            expect(rawCreated.id).toBeUndefined();
            expect(standaloneRecord.id).toBe('-3');
            expect(standaloneRecord.isModified).toBe(false);
            expect(standaloneRecord.version).toBe(2);

            stringKeyStore.destroy()
        });

        test('assigns numeric temporary IDs for Integer key fields', () => {
            const intKeyStore = Neo.create(Store, {
                model: {
                    module: Model,
                    fields: [
                        {name: 'id',   type: 'Integer'},
                        {name: 'name', type: 'String'}
                    ]
                }
            });

            const [r1, r2] = intKeyStore.add([{name: 'One'}, {name: 'Two'}]);

            expect(r1.id).toBe(-1);
            expect(r2.id).toBe(-2);
            expect(intKeyStore.get(-1)).toBe(r1);
            expect(intKeyStore.get(-2)).toBe(r2);
            expect(r1.version).toBe(1);
            expect(r2.version).toBe(1);

            intKeyStore.destroy()
        });

        test('respects mapped keys when present and assigns temporary ID when mapped key is absent', () => {
            const mappedStore = Neo.create(Store, {
                model: {
                    module: Model,
                    fields: [
                        {name: 'id',   type: 'String', mapping: 'meta.uid'},
                        {name: 'name', type: 'String'}
                    ]
                }
            });

            const [mappedRecord, unmappedRecord] = mappedStore.add([
                {meta: {uid: 'ext-42'}, name: 'Mapped'},
                {name: 'Unmapped'}
            ]);

            expect(mappedRecord.id).toBe('ext-42');
            expect(mappedStore.get('ext-42')).toBe(mappedRecord);
            expect(unmappedRecord.id).toBe('-1');
            expect(mappedStore.get('-1')).toBe(unmappedRecord);

            mappedStore.destroy()
        });

        test('re-keys map and allItems.map on hydration in Turbo Mode with String keys', () => {
            const lazyStringStore = Neo.create(Store, {
                autoInitRecords: false,
                model          : {
                    module: Model,
                    fields: [
                        {name: 'id',   type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                filters: [{property: 'name', operator: '!==', value: 'Hidden'}],
                data   : [{name: 'Visible'}, {name: 'Hidden'}]
            });

            const hydrated = lazyStringStore.getAt(0);
            expect(RecordFactory.isRecord(hydrated)).toBe(true);
            expect(hydrated.id).toBe('-1');
            expect(lazyStringStore.get('-1')).toBe(hydrated);
            expect(lazyStringStore.map.has(-1)).toBe(false);

            lazyStringStore.clearFilters();
            expect(lazyStringStore.get('-1')).toBe(hydrated);

            lazyStringStore.destroy()
        })
    });

    test.describe('Turbo Mode soft hydration with filterBy filters (#20267)', () => {
        test('Store#filter and Store#isFilteredItem soft-hydrate declared fields for an enabled filterBy filter without a value', () => {
            const lazyStore = Neo.create(Store, {
                autoInitRecords: false,
                model          : {
                    module: Model,
                    fields: [
                        {name: 'id',      type: 'Integer'},
                        {name: 'amount',  type: 'Integer'},
                        {name: 'doubled', type: 'Integer', calculate: data => data.amount * 2}
                    ]
                },
                data: [
                    {id: 1, amount: 5},
                    {id: 2, amount: 12}
                ]
            });

            // Configure a filterBy filter without a value -> triggers Store#filter() soft hydration
            lazyStore.filters = [{
                fields  : ['doubled'],
                filterBy: ({item}) => item.doubled < 20
            }];

            expect(lazyStore.count).toBe(1);
            expect(lazyStore.getAt(0).id).toBe(2);

            // Store#isFilteredItem on a fresh raw item also soft-hydrates declared fields
            const rawKept        = {id: 3, amount: 15},
                  rawFilteredOut = {id: 4, amount: 4};

            expect(lazyStore.isFilteredItem(rawKept)).toBe(false);
            expect(rawKept.doubled).toBe(30);

            expect(lazyStore.isFilteredItem(rawFilteredOut)).toBe(true);
            expect(rawFilteredOut.doubled).toBe(8);

            lazyStore.destroy()
        })
    });

    test.describe('Filtering by dotted property paths in Record and Turbo Mode (#20284)', () => {
        class DottedFilterModel extends Model {
            static config = {
                className: 'Test.Unit.Data.Store.DottedFilterModel',
                fields   : [
                    {name: 'id',    type: 'Integer'},
                    {name: 'tp',    type: 'Integer'},
                    {name: 'stats', type: 'Object'},
                    {
                        name  : 'user',
                        fields: [
                            {name: 'score', type: 'Integer'}
                        ]
                    },
                    {
                        name     : 'computed',
                        type     : 'Object',
                        calculate: data => ({score: (data.stats?.score ?? 0) * 2})
                    }
                ]
            }
        }

        Neo.setupClass(DottedFilterModel);

        const makeRows = () => [
            {id: 1, tp: 20, stats: {score: 20}, user: {score: 20}},
            {id: 2, tp: 50, stats: {score: 50}, user: {score: 50}}
        ];

        for (const autoInitRecords of [true, false]) {
            test(`matches flat, undeclared Object path, declared nested field, and calculated Object path (autoInitRecords=${autoInitRecords})`, () => {
                for (const [property, threshold] of [['tp', 30], ['stats.score', 30], ['user.score', 30], ['computed.score', 60]]) {
                    const s = Neo.create(Store, {
                        autoInitRecords,
                        model  : DottedFilterModel,
                        data   : makeRows(),
                        filters: [{operator: '>=', property, value: threshold}]
                    });

                    expect(s.items.map(item => item.id), `${property} (autoInitRecords=${autoInitRecords})`).toEqual([2]);

                    if (!autoInitRecords) {
                        expect(s.items.some(item => Object.hasOwn(item, 'stats.score'))).toBe(false);
                        expect(s.items.some(item => Object.hasOwn(item, 'user.score'))).toBe(false);
                        expect(s.items.some(item => Object.hasOwn(item, 'computed.score'))).toBe(false)
                    }

                    s.destroy()
                }
            });

            test(`matches flat field filled by defaultValue on load and add (autoInitRecords=${autoInitRecords})`, () => {
                const s = Neo.create(Store, {
                    autoInitRecords,
                    model: {
                        module: Model,
                        fields: [
                            {name: 'id',     type: 'Integer'},
                            {name: 'status', type: 'String', defaultValue: 'open'}
                        ]
                    },
                    data   : [{id: 1, status: 'open'}, {id: 2}],
                    filters: [{operator: '===', property: 'status', value: 'open'}]
                });

                expect(s.items.map(item => item.id), `load path (autoInitRecords=${autoInitRecords})`).toEqual([1, 2]);

                s.add({id: 3});
                expect(s.items.map(item => item.id), `add path (autoInitRecords=${autoInitRecords})`).toEqual([1, 2, 3]);

                s.destroy()
            })
        }
    });

    // 'two' sits between two rows the filter hides, so its visible index differs from its original one
    test.describe('One record per row across the filtered view and allItems', () => {
        const makeRows = () => [{id: 'one', units: 20}, {id: 'two', units: 80}, {id: 'three', units: 50}];

        for (const autoInitRecords of [true, false]) {
            for (const first of ['filtered', 'all']) {
                test(`both reads share one record, each edit notifies once, clearFilters keeps it (autoInitRecords=${autoInitRecords}, first read: ${first})`, () => {
                    const s = Neo.create(Store, {
                        autoInitRecords,
                        model: {module: Model, fields: [{name: 'id', type: 'String'}, {name: 'units', type: 'Integer'}]},
                        data : makeRows()
                    });

                    s.filters = [{property: 'id', value: 'two'}];
                    first === 'filtered' && s.getAt(0);

                    const mirror  = s.allItems.get('two'),
                          visible = s.getAt(0),
                          events  = [];

                    expect(visible).toBe(mirror);

                    s.on('recordChange', ({record}) => events.push(record));
                    mirror.units  = 75;
                    visible.units = 60;

                    expect([mirror.units, visible.units]).toEqual([60, 60]);
                    expect(events).toHaveLength(2);
                    expect(events[0]).toBe(mirror);
                    expect(events[1]).toBe(mirror);
                    expect(s.get('one')).toBeNull();

                    if (!autoInitRecords) {
                        expect(s.allItems._items.map(item => RecordFactory.isRecord(item)), 'unvisited rows stay raw').toEqual([false, true, false])
                    }

                    s.clearFilters();
                    expect(s.get('two')).toBe(mirror);
                    expect(s.get('two').units).toBe(60);

                    s.destroy()
                })
            }
        }
    })
});

test.describe('Neo.data.Store Model ownership', () => {
    class OwnershipModel extends Model {
        static config = {
            className: 'Test.Unit.Data.StoreModelOwnership.Model',
            fields   : [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]
        }
    }
    OwnershipModel = Neo.setupClass(OwnershipModel);

    const data          = () => [{id: 1, name: 'a'}, {id: 2, name: 'b'}],
          recordClassOf = model => Neo.ns(`${RecordFactory.recordNamespace}.${model.className}`)?.[model.id];

    // Released: nothing global keeps the Model reachable, while a retained record still reads and writes through it
    const expectReleased = (model, record) => {
        expect(Neo.get(model.id)).toBeNull();
        expect(recordClassOf(model)).toBeUndefined();
        expect(model.isDestroyed).not.toBe(true);
        expect(record.get('name')).toBe(record.name);
        expect(() => {record.name = 'changed'}).not.toThrow();
        expect(record.name).toBe('changed')
    };

    for (const [label, model] of [['class', () => OwnershipModel], ['config', () => ({module: OwnershipModel})]]) {
        test(`destroy() releases a Model the Store created from a ${label}`, () => {
            const store            = Neo.create(Store, {model: model(), data: data()}),
                  record           = store.get(1),
                  {model: created} = store;

            expect(Neo.get(created.id)).toBe(created);
            expect(recordClassOf(created)).toBeTruthy();

            store.destroy();

            expectReleased(created, record)
        })
    }

    test('replacing a Model the Store created releases it; its records keep working', () => {
        const store   = Neo.create(Store, {model: OwnershipModel, data: data()}),
              record  = store.get(1),
              created = store.model,
              passed  = Neo.create(OwnershipModel);

        store.model = passed;
        expectReleased(created, record);

        store.destroy();
        expect(Neo.get(passed.id)).toBe(passed);

        passed.destroy()
    });

    test('a passed Model instance stays its owner\'s, on destroy and on replacement', () => {
        const shared = Neo.create(OwnershipModel),
              first  = Neo.create(Store, {model: shared, data: data()});

        first.destroy();
        expect(Neo.get(shared.id)).toBe(shared);

        const second = Neo.create(Store, {model: shared, data: data()});
        second.model = OwnershipModel;
        expect(shared.isDestroyed).not.toBe(true);
        expect(Neo.get(shared.id)).toBe(shared);

        second.destroy();
        expect(recordClassOf(shared)).toBeTruthy();

        shared.destroy();
        expect(recordClassOf(shared)).toBeUndefined()
    });

    // Before Neo.manager.Instance loads, instances register in Neo.idMap: both registries keep a successor's entry
    for (const bootstrap of [false, true]) {
        test(`a released Model whose id a successor reused retires nothing of the successor's (${bootstrap ? 'bootstrap id map' : 'instance manager'})`, () => {
            const Base      = Neo.core.Base,
                  available = Base.instanceManagerAvailable,
                  id        = `test-unit-data-store-model-ownership-reused-id-${bootstrap}`,
                  holder    = () => (bootstrap ? Neo.idMap?.[id] : Neo.get(id)) ?? null;

            Base.instanceManagerAvailable = !bootstrap;

            try {
                const first    = Neo.create(Store, {model: {module: OwnershipModel, id}, data: data()}),
                      released = first.model;

                expect(holder(), 'positive control: the created Model is registered').toBe(released);

                first.destroy();
                expect(holder()).toBeNull();

                const successor = Neo.create(OwnershipModel, {id}),
                      second    = Neo.create(Store, {model: successor, data: data()}),
                      ownClass  = recordClassOf(successor);

                expect(holder()).toBe(successor);
                expect(ownClass).toBeTruthy();

                released.release();
                expect(holder(), 'a late release').toBe(successor);
                expect(recordClassOf(successor), 'a late release').toBe(ownClass);

                released.destroy();
                expect(holder(), 'the first destroy').toBe(successor);
                expect(recordClassOf(successor), 'the first destroy').toBe(ownClass);

                second.destroy();
                successor.destroy();
                expect(holder()).toBeNull();
                expect(recordClassOf(successor)).toBeUndefined()
            } finally {
                Base.instanceManagerAvailable = available
            }
        })
    }
});
