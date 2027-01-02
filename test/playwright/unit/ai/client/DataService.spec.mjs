import {setup}        from '../../../setup.mjs';
import {test, expect} from '@playwright/test';

setup({
    appConfig: {
        name: 'DataServiceTest'
    }
});

import Neo         from '../../../../../src/Neo.mjs';
import * as core   from '../../../../../src/core/_export.mjs';
import Store       from '../../../../../src/data/Store.mjs';
import DataService from '../../../../../src/ai/client/DataService.mjs';

const sampleRows = [
    {id: 1, name: 'Alpha'},
    {id: 2, name: 'Beta'},
    {id: 3, name: 'Gamma'},
    {id: 4, name: 'Delta'}
];

const modelConfig = {
    fields: [
        {name: 'id',   type: 'Integer'},
        {name: 'name', type: 'String'}
    ]
};

test.describe('Neo.ai.client.DataService.inspectStore', () => {
    let service, stores;

    test.beforeEach(() => {
        service = Neo.create(DataService);
        stores  = []
    });

    test.afterEach(() => {
        for (const store of stores) {
            store.destroy()
        }
        service.destroy()
    });

    function createStore(autoInitRecords) {
        const store = Neo.create(Store, {
            autoInitRecords,
            data : sampleRows.map(row => ({...row})),
            model: modelConfig
        });

        stores.push(store);
        return store
    }

    test('browser reads require the admitted Store object and return only the selected items', () => {
        const store   = createStore(false),
              other   = createStore(false),
              context = {webMcpStores: [store]},
              params  = {storeId: store.id, offset: 1, limit: 1};

        expect(service.listStores({}, context).stores.map(item => item.id)).toEqual([store.id]);
        expect(service.inspectStore(params, context)).toEqual({items: [sampleRows[1]]});
        expect(store.items[1].isRecord).toBeUndefined();
        expect(() => service.inspectStore({storeId: other.id}, context)).toThrow('Store not found');
        expect(() => service.inspectStore(params, {webMcpStores: []})).toThrow('Store not found');
        expect(service.inspectStore(params).id).toBe(store.id)
    });

    test('returns identical rows for default and Turbo Mode stores without materializing raw rows', () => {
        const defaultStore = createStore(true),
              turboStore   = createStore(false),
              mixedStore   = createStore(false);

        const defaultResult = service.inspectStore({storeId: defaultStore.id});
        const turboResult   = service.inspectStore({storeId: turboStore.id});

        expect(turboResult.items).toEqual(defaultResult.items);
        expect(turboResult.items).toEqual(sampleRows);

        // Unread rows in Turbo Mode stay plain objects after inspection.
        for (const rawItem of turboStore.items) {
            expect(rawItem.isRecord).toBeUndefined()
        }

        // Reading one row instantiates only that row; inspecting a mixed store
        // still returns all rows identically and leaves unread rows raw.
        const materialized = mixedStore.getAt(1);
        expect(materialized.isRecord).toBe(true);

        const mixedResult = service.inspectStore({storeId: mixedStore.id});
        expect(mixedResult.items).toEqual(defaultResult.items);
        expect(mixedStore.items[0].isRecord).toBeUndefined();
        expect(mixedStore.items[1].isRecord).toBe(true);
        expect(mixedStore.items[2].isRecord).toBeUndefined();
        expect(mixedStore.items[3].isRecord).toBeUndefined()
    })
});
