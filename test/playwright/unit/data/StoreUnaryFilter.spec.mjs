import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreUnaryFilterTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Store          from '../../../../src/data/Store.mjs';

/**
 * @summary Stores must consult Filter#effective for unary filters on construction and record edits.
 */
test.describe('Store unary filter contract', () => {
    const makeStore = async (config={}) => {
        const store = Neo.create(Store, {
            model: {module: Model, fields: [{name: 'id', type: 'Int'}, {name: 'note'}]},
            data : [{id: 1, note: 'a'}, {id: 2, note: 'b'}, {id: 3}],
            ...config
        });
        await store.ready();
        return store
    };

    test('a store constructed with a unary filter applies it to the initial data', async () => {
        const store = await makeStore({filters: [{property: 'note', operator: 'isUndefined', reapplyOnRecordChange: true}]});

        expect(store.filters[0].effective).toBe(true);
        expect(store.items.map(item => item.id)).toEqual([3]);
        expect(store.count).toBe(1)
    });

    test('a record edit that satisfies an isDefined filter reapplies and shows the record', async () => {
        const store = await makeStore({filters: [{property: 'note', operator: 'isDefined', reapplyOnRecordChange: true}]});

        expect(store.items.map(item => item.id).sort()).toEqual([1, 2]);

        store.allItems.get(3).set({note: 'c'});

        expect(store.items.map(item => item.id).sort()).toEqual([1, 2, 3])
    });

    test('a record edit that dissatisfies an isUndefined filter reapplies and hides the record', async () => {
        const store = await makeStore({filters: [{property: 'note', operator: 'isUndefined', reapplyOnRecordChange: true}]});

        expect(store.items.map(item => item.id)).toEqual([3]);

        store.get(3).set({note: 'c'});

        expect(store.items.map(item => item.id)).toEqual([])
    })
});
