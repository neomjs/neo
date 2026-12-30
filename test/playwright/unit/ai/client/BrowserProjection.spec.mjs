import {expect, test} from '@playwright/test';
import {setup}        from '../../../setup.mjs';
import Neo            from '../../../../../src/Neo.mjs';
import '../../../../../src/core/_export.mjs';
import '../../../../../src/manager/Instance.mjs';
import '../../../../../src/manager/Component.mjs';
import Store      from '../../../../../src/data/Store.mjs';
import Projection from '../../../../../src/ai/client/BrowserProjection.mjs';

setup({appConfig: {name: 'BrowserProjection'}});

const healthy = {property: 'status', value: 'healthy'},
      queued  = {property: 'status', value: 'queued'},
      policy  = {filters: [healthy, queued], sort: 'tie', directions: ['ASC', 'DESC']};

async function makeStore(autoInitRecords) {
    const store = Neo.create(Store, {
        autoInitRecords,
        model: {fields: [{name: 'id', type: 'Integer'}, {name: 'status', type: 'String'}, {name: 'tie', type: 'Integer'}]},
        data : [1, 2, 3].map(id => ({id, status: id === 2 ? 'queued' : 'healthy', tie: 7}))
    });
    await store.ready();
    return store
}

for (const autoInitRecords of [false, true]) {
    for (const clear of [false, true]) {
        test('filter-only replay preserves ties, eager='+autoInitRecords+', cleared='+clear, async () => {
            const store = await makeStore(autoInitRecords),
                  entry = {store, policy},
                  ids   = () => store.items.map(row => row.id);
            try {
                store.filters = [healthy];
                store.sort({property: 'id', direction: 'DESC'});
                store.sort({property: 'tie', direction: 'ASC'});
                if (clear) store.clearSorters();
                expect(ids()).toEqual([3, 1]);
                expect(Projection.capture(entry, {filters: [queued]})).toBe(true);
                const {before, after} = entry;
                expect(Projection.apply({entry, from: before, to: after})).toBe(true);
                expect(ids()).toEqual([2]);
                expect(Projection.possible(entry, before)).toBe(true);
                expect(Projection.apply({entry, from: after, to: before})).toBe(true);
                expect(ids()).toEqual([3, 1]);
                expect(Projection.apply({entry, from: before, to: after})).toBe(true);
                expect(ids()).toEqual([2]);
                expect(store.allItems.items.map(row => row.id)).toEqual([1, 2, 3])
            } finally {
                store.destroy()
            }
        })
    }
}

test('foreign code, invented literals and unrepresentable inverses never reach the Store', async () => {
    const store = await makeStore(false);
    try {
        for (const properties of [{data: []}, {filters: false}, {filters: [{...healthy, filterBy: 'run()'}]},
            {sorters: [{property: 'tie', direction: 'desc'}]}, {filters: [healthy], writer: 'person'}]) {
            expect(Projection.capture({store, policy}, properties)).toBe(false)
        }
        store.sort({});
        expect(Projection.capture({store, policy}, {filters: [healthy]})).toBe(false);
        expect(store.allItems).toBeFalsy()
    } finally {
        store.destroy()
    }
});

test('a first sort followed by a filter preserves the original population through both inverses', async () => {
    const store = await makeStore(false), sort = {store, policy}, filter = {store, policy};
    try {
        store.updateRows([{key: 3, values: {tie: 9}}]);
        expect(Projection.capture(sort, {sorters: [{property: 'tie', direction: 'DESC'}]})).toBe(true);
        expect(Projection.apply({entry: sort, from: sort.before, to: sort.after})).toBe(true);
        expect(store.items.map(row => row.id)).toEqual([3, 1, 2]);
        expect(Projection.capture(filter, {filters: [healthy]})).toBe(true);
        expect(Projection.apply({entry: filter, from: filter.before, to: filter.after})).toBe(true);
        expect(store.items.map(row => row.id)).toEqual([3, 1]);
        expect(store.allItems.items.map(row => row.id)).toEqual([1, 2, 3]);
        for (const entry of [filter, sort]) {
            expect(Projection.matches(entry, entry.after)).toBe(true);
            expect(Projection.apply({entry, from: entry.after, to: entry.before})).toBe(true)
        }
        expect(store.items.map(row => row.id)).toEqual([1, 2, 3])
    } finally {
        store.destroy()
    }
});
