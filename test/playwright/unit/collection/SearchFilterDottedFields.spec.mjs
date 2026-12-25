import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'SearchFilterDottedFieldsTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import SearchFilter   from '../../../../src/collection/SearchFilter.mjs';
import Collection     from '../../../../src/collection/Base.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Store          from '../../../../src/data/Store.mjs';

/**
 * @summary SearchFilter must resolve dotted nested field paths like Filter#getItemValue does.
 */
test.describe('SearchFilter dotted nested field paths', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(instance => instance.destroy()));

    const create = (module, config) => {
        const instance = Neo.create(module, config);
        owned.push(instance);
        return instance
    };

    const data = [
        {id: 1, user: {name: 'Ada Lovelace'}},
        {id: 2, user: {name: 'Grace Hopper'}}
    ];

    test('a plain-object Collection matches dotted nested paths', () => {
        const collection = create(Collection, {items: data});
        collection.filters = [{module: SearchFilter, fields: ['user.name'], value: 'hopper'}];

        expect([...collection.map.values()].map(item => item.id)).toEqual([2])
    });

    test('a turbo mode Store (autoInitRecords: false) matches dotted nested paths', async () => {
        const store = create(Store, {
            model          : {module: Model, fields: [{name: 'id', type: 'Int'}, {name: 'user.name', type: 'String'}]},
            data,
            autoInitRecords: false,
            filters        : [{module: SearchFilter, fields: ['user.name'], value: 'ada'}]
        });
        await store.ready();

        expect(store.items.map(item => item.id)).toEqual([1])
    });

    test('a record-backed Store matches dotted nested paths', async () => {
        const store = create(Store, {
            model  : {module: Model, fields: [{name: 'id', type: 'Int'}, {name: 'user.name', type: 'String'}]},
            data,
            filters: [{module: SearchFilter, fields: ['user.name'], value: 'grace'}]
        });
        await store.ready();

        expect(store.items.map(item => item.id)).toEqual([2])
    })
});
