/**
 * @file test/playwright/unit/collection/FindDottedProperty.spec.mjs
 * @summary `find()` and `findFirst()` match dotted property paths on Records of a model with nested `fields`, the
 * same way the collection's filters and sorters read them.
 *
 * @see Neo.collection.Base#find
 * @see Neo.collection.Sorter.getValue
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CollectionFindDottedPropertyTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Collection     from '../../../../src/collection/Base.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';

const fields = () => [
    {name: 'id', type: 'Integer'},
    {name: 'user', fields: [
        {name: 'name', type: 'String'},
        {name: 'address', fields: [
            {name: 'city', type: 'String'}
        ]}
    ]}
];

const items = () => [
    {id: 1, user: {name: 'Ada', address: {city: 'Berlin'}}},
    {id: 2, user: {name: 'Bob', address: {city: 'Paris'}}},
    {id: 3, user: {name: 'Cy',  address: {city: 'Paris'}}}
];

test.describe('Neo.collection.Base#find with dotted property paths', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(instance => instance.destroy()));

    test('a Store of Records finds nested field paths, as its filters do', async () => {
        const store = Neo.create(Store, {
            autoInitRecords: true,
            data           : items(),
            model          : {module: Model, fields: fields()}
        });

        owned.push(store);
        await store.ready();

        expect(store.items.every(item => RecordFactory.isRecord(item))).toBe(true);

        expect(store.find('user.address.city', 'Paris').map(record => record.id)).toEqual([2, 3]);
        expect(store.find({'user.name': 'Bob', 'user.address.city': 'Paris'}).map(record => record.id)).toEqual([2]);
        expect(store.findFirst('user.name', 'Cy')?.id).toBe(3);
        expect(store.find('user.address.city', 'Rome')).toEqual([]);
        expect(store.find('id', 1).map(record => record.id)).toEqual([1]);

        store.filters = [{property: 'user.address.city', value: 'Paris'}];
        expect(store.items.map(record => record.id), 'the filter reads the same path').toEqual([2, 3])
    });

    test('a Store in Turbo Mode and a plain Collection keep finding nested paths on raw objects', async () => {
        const store = Neo.create(Store, {
            autoInitRecords: false,
            data           : items(),
            model          : {module: Model, fields: fields()}
        });

        owned.push(store);
        await store.ready();

        expect(store.find('user.address.city', 'Paris').map(record => record.id)).toEqual([2, 3]);

        const collection = Neo.create(Collection, {items: items()});

        owned.push(collection);

        expect(collection.find('user.address.city', 'Paris').map(item => item.id)).toEqual([2, 3]);
        expect(collection.findFirst({'user.name': 'Ada'})?.id).toBe(1)
    })
});
