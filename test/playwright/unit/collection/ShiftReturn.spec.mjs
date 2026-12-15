import {setup} from '../../setup.mjs';

const appName = 'CollectionShiftReturnTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Collection      from '../../../../src/collection/Base.mjs';
import Store           from '../../../../src/data/Store.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';

const items = () => [{id: 1}, {id: 2}, {id: 3}];

/**
 * @summary `shift()` removes the first item and hands it back — the mirror of `pop()` at the other
 * end of the array. It answers the removed item in object shape, and nothing when the collection is
 * empty.
 */
test.describe('Neo.collection.Base shift()', () => {
    let collection, store;

    test.afterEach(() => {
        collection?.destroy();
        store?.destroy();

        collection = null;
        store      = null
    });

    test('returns the removed item and leaves the rest in their order', () => {
        collection = Neo.create(Collection, {keyProperty: 'id', items: items()});

        const first = collection.get(1);

        expect(collection.shift()).toBe(first);
        expect(collection.count).toBe(2);
        expect(collection.items.map(item => item.id)).toEqual([2, 3]);
        expect(collection.map.has(1)).toBe(false)
    });

    test('returns undefined on an empty collection', () => {
        collection = Neo.create(Collection, {keyProperty: 'id'});

        expect(collection.shift()).toBe(undefined);
        expect(collection.count).toBe(0)
    });

    test('pop() answers the last item as its own mirror contract', () => {
        collection = Neo.create(Collection, {keyProperty: 'id', items: items()});

        const last = collection.get(3);

        expect(collection.pop()).toBe(last);
        expect(collection.items.map(item => item.id)).toEqual([1, 2])
    });

    test('a Store inherits the contract', () => {
        store = Neo.create(Store, {keyProperty: 'id', items: items()});

        expect(store.shift().id).toBe(1);
        expect(store.count).toBe(2);
        expect(store.items.map(item => item.id)).toEqual([2, 3])
    })
});
