import {setup} from '../../setup.mjs';

const appName = 'StoreDataAssignmentTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Model           from '../../../../src/data/Model.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';

// Once per worker process: unitTestMode refuses a taken namespace
class TestTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.StoreDataAssignment.TestTreeModel',
        fields   : [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]
    }
}

const
    treeModel = Neo.setupClass(TestTreeModel),
    model     = {module: Model, fields: [{name: 'id', type: 'String'}, {name: 'v'}]},
    saved     = [{id: 'a', v: 'saved'}, {id: 'b', v: 'new'}];

/**
 * @summary A `data` assignment replaces what the store holds, wherever its records came from
 */
test.describe('Neo.data.Store data assignment replaces the records the store holds', () => {
    let store;

    test.afterEach(() => store?.destroy());

    // A shared key holds the new values, a key missing from `saved` is gone, the count is `saved.length`
    const expectSaved = () => expect({a: store.get('a')?.v, b: store.get('b')?.v, gone: store.get('gone'), count: store.count})
        .toEqual({a: 'saved', b: 'new', gone: null, count: 2});

    test('after add()', async () => {
        store = Neo.create(Store, {model});
        await store.ready();

        store.add([{id: 'a', v: 'file'}, {id: 'gone', v: 'file'}]);
        store.data = saved;

        expectSaved()
    });

    test('after a load', async () => {
        store = Neo.create(Store, {model});
        await store.ready();

        store.pipeline.read = async () => ({data: [{id: 'a', v: 'file'}, {id: 'gone', v: 'file'}]});
        await store.load();
        expect(store.count).toBe(2);

        store.data = saved;

        expectSaved()
    });

    test('while a filter hides every earlier record', async () => {
        store = Neo.create(Store, {model, filters: [{property: 'v', value: 'shown'}]});
        await store.ready();

        store.add([{id: 'a', v: 'file'}, {id: 'gone', v: 'file'}]);
        expect(store.count).toBe(0);

        store.data    = saved;
        store.filters = [];

        expectSaved()
    });

    test('a first assignment on an empty store fires the events it fired before', async () => {
        store = Neo.create(Store, {model});
        await store.ready();

        const events = [];
        store.on({
            load  : ({items}) => events.push(['load', items.length]),
            mutate: ({addedItems, removedItems}) => events.push(['mutate', addedItems?.length ?? 0, removedItems?.length ?? 0])
        });

        store.data = saved;

        // Nothing to clear: no empty mutation precedes the add
        expect(events).toEqual([['load', 2], ['mutate', 2, 0]])
    })
});

test.describe('Neo.data.TreeStore data assignment replaces the nodes the store holds', () => {
    let store;

    test.afterEach(() => store?.destroy());

    const nodes = [
        {id: 'p', name: 'Parent', isLeaf: false, collapsed: true},
        {id: 'hidden', parentId: 'p', name: 'Child'},
        {id: 'kept', name: 'Old'}
    ];

    test('a collapsed parent\'s hidden child is gone', async () => {
        store = Neo.create(TreeStore, {model: treeModel});
        await store.ready();

        store.add(nodes);
        expect(store.count).toBe(2);
        expect(store.get('hidden')).not.toBeNull();

        store.data = [{id: 'kept', name: 'New'}];

        expect({count: store.count, hidden: store.get('hidden'), kept: store.get('kept')?.name}).toEqual({count: 1, hidden: null, kept: 'New'})
    });

    test('a filter that hides every node', async () => {
        store = Neo.create(TreeStore, {model: treeModel});
        await store.ready();

        store.add(nodes);
        store.filters = [{property: 'name', value: 'none'}];
        expect(store.count).toBe(0);

        store.data    = [{id: 'kept', name: 'New'}];
        store.filters = [];

        expect({count: store.count, hidden: store.get('hidden'), parent: store.get('p'), kept: store.get('kept')?.name})
            .toEqual({count: 1, hidden: null, parent: null, kept: 'New'})
    })
});


test.describe('Neo.data.Store source readiness', () => {
    const stores = [];

    function createStore(config={}) {
        const store = Neo.create(Store, {model, ...config});
        stores.push(store);
        return store
    }

    test.afterEach(() => stores.splice(0).reverse().forEach(store => store.destroy()));

    for (const [state, data] of [['populated', saved], ['empty', []]]) {
        test(`a source-backed Store starts ready with an already loaded ${state} source`, async () => {
            const source = createStore({data});
            await source.ready();

            expect(source.isLoaded).toBe(true);

            const view = createStore({sourceId: source.id}),
                  notifications = [];

            view.on('load', ({items}) => notifications.push({ready: view.isLoaded, ids: items.map(item => item.id)}));
            await view.ready();

            expect(view.isLoaded).toBe(true);
            expect(view.items.map(item => item.id)).toEqual(data.map(item => item.id));
            await expect.poll(() => notifications).toEqual([{ready: true, ids: data.map(item => item.id)}]);
        });
    }

    test('a cold source notifies its view of readiness after the first mirrored records arrive', async () => {
        const source = createStore(),
              view   = createStore({sourceId: source.id}),
              ready  = [];

        await view.ready();
        expect(view.isLoaded).toBe(false);
        view.on('load', ({items}) => {
            if (view.isLoaded) {
                ready.push(items.map(item => item.id))
            }
        });

        source.add(saved);

        await expect.poll(() => ready).toEqual([['a', 'b']]);
        expect(view.get('a')).toBe(source.get('a'));
    });

    test('a payloadless load reports readiness only for the Store that emitted it', async () => {
        const source      = createStore(),
              replacement = createStore(),
              ready       = [];
        let view;

        // Observable snapshots the listeners before dispatch. This one replaces the source
        // before the old source's readiness callback sees the same event.
        source.on('load', () => {view.sourceId = replacement.id});
        view = createStore({sourceId: source.id});
        await view.ready();

        view.on('load', ({items}) => {
            if (view.isLoaded) {
                ready.push(items.length)
            }
        });

        source.isLoaded = true;
        source.fire('load');
        replacement.isLoaded = true;
        await Promise.resolve();

        expect(view.isLoaded).toBe(false);
        expect(ready).toEqual([]);

        replacement.fire('load');

        await expect.poll(() => ready).toEqual([0]);
        expect(view.isLoaded).toBe(true);
    });

    test('a replacement source owns readiness, including an empty load without a mutation', async () => {
        const source      = createStore(),
              replacement = createStore(),
              view        = createStore({sourceId: source.id}),
              ready       = [];

        await view.ready();

        source.add(saved);
        view.sourceId = replacement.id;
        await Promise.resolve();

        expect(view.isLoaded).toBe(false);
        expect(view.count).toBe(0);

        view.on('load', ({items}) => {
            if (view.isLoaded) {
                ready.push(items.length)
            }
        });

        replacement.pipeline.read = async () => ({data: []});
        await replacement.load();

        expect(replacement.isLoaded).toBe(true);
        await expect.poll(() => ready).toEqual([0]);
        expect(view.count).toBe(0);
    });
});

test.describe('Neo.data.Store publishes a fill as loaded (#22844)', () => {
    const stores = [];

    function createStore(config={}) {
        const store = Neo.create(Store, {model, ...config});
        stores.push(store);
        return store
    }

    test.afterEach(() => stores.splice(0).forEach(store => store.destroy()));

    for (const fill of ['data', 'add']) {
        test(`a load listener sees isLoaded inside a ${fill} fill`, async () => {
            const store = createStore(),
                  seen  = [];

            await store.ready();
            store.on('load', () => seen.push(store.isLoaded));

            if (fill === 'data') {
                store.data = saved
            } else {
                store.add(saved)
            }

            expect(seen).toEqual([true])
        })
    }

    test('a chunked add publishes its final load as loaded', async () => {
        const store = createStore({initialChunkSize: 1}),
              seen  = [];

        await store.ready();
        store.on('load', ({postChunkLoad}) => seen.push({loaded: store.isLoaded, postChunkLoad: !!postChunkLoad}));
        store.add(saved, false);

        expect(seen.at(-1)).toEqual({loaded: true, postChunkLoad: true})
    })
});
