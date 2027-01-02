/**
 * @file test/playwright/unit/collection/SorterReconciliation.spec.mjs
 * @summary Reactive sorter config reconciliation: option changes, live instances, and caller array isolation.
 *
 * `beforeSetSorters()` has to preserve instance identity only when the requested sorter behavior matches,
 * adopt live `Sorter` instances without cloning them, and leave the caller's input array untouched.
 *
 * @see Neo.collection.Base#beforeSetSorters
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CollectionSorterReconciliationTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Collection     from '../../../../src/collection/Base.mjs';
import Sorter         from '../../../../src/collection/Sorter.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Store          from '../../../../src/data/Store.mjs';

test.describe('Neo.collection.Base: sorter reconciliation', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.splice(0).reverse().forEach(instance => instance.destroy()));

    const create = (module, config) => {
        const instance = Neo.create(module, config);
        owned.push(instance);
        return instance
    };
    const names = collection => collection.getRange().map(item => item.name);

    test('matching configs reuse the live Sorter instance', () => {
        const collection = create(Collection, {
            items  : [{id: 1, name: 'b'}, {id: 2, name: 'a'}],
            sorters: [{direction: 'ASC', property: 'name'}]
        });
        const original = collection.sorters[0];

        collection.sorters = [{
            direction            : 'ASC',
            property             : 'name',
            reapplyOnRecordChange: false,
            sortBy               : null,
            useTransformValue    : true
        }];

        expect(collection.sorters[0]).toBe(original);
        expect(original.isDestroyed).not.toBe(true);
        expect(names(collection)).toEqual(['a', 'b'])
    });

    test('changed useTransformValue applies and re-sorts with the same property and direction', () => {
        const collection = create(Collection, {
            items  : [{id: 1, name: 'Beta'}, {id: 2, name: 'alpha'}, {id: 3, name: 'Gamma'}],
            sorters: [{direction: 'ASC', property: 'name'}]
        });
        const original = collection.sorters[0];

        expect(names(collection)).toEqual(['alpha', 'Beta', 'Gamma']);

        collection.sorters = [{direction: 'ASC', property: 'name', useTransformValue: false}];

        expect(collection.sorters[0]).not.toBe(original);
        expect(collection.sorters[0].useTransformValue).toBe(false);
        expect(original.isDestroyed).toBe(true);
        expect(names(collection)).toEqual(['Beta', 'Gamma', 'alpha'])
    });

    test('changed sortBy applies, and clearing it restores property sorting', () => {
        const collection = create(Collection, {
            items  : [{id: 1, name: 'a'}, {id: 2, name: 'b'}, {id: 3, name: 'c'}],
            sorters: [{direction: 'ASC', property: 'name'}]
        });
        const original = collection.sorters[0],
              reverse  = (a, b) => b.name.localeCompare(a.name);

        expect(names(collection)).toEqual(['a', 'b', 'c']);

        collection.sorters = [{direction: 'ASC', property: 'name', sortBy: reverse}];

        const custom = collection.sorters[0];

        expect(custom).not.toBe(original);
        expect(custom.sortBy).toBe(reverse);
        expect(original.isDestroyed).toBe(true);
        expect(names(collection)).toEqual(['c', 'b', 'a']);

        collection.sorters = [{direction: 'ASC', property: 'name'}];

        expect(collection.sorters[0]).not.toBe(custom);
        expect(collection.sorters[0].sortBy).toBe(null);
        expect(custom.isDestroyed).toBe(true);
        expect(names(collection)).toEqual(['a', 'b', 'c'])
    });

    test('changed reapplyOnRecordChange applies and reactively re-sorts a Store', async () => {
        const store = create(Store, {
            data   : [{id: 1, score: 1}, {id: 2, score: 2}, {id: 3, score: 3}],
            model  : {module: Model, fields: [{name: 'id', type: 'Int'}, {name: 'score', type: 'Int'}]},
            sorters: [{direction: 'ASC', property: 'score'}]
        });
        await store.ready();

        const original = store.sorters[0],
              ids      = () => store.items.map(record => record.id);

        expect(original.reapplyOnRecordChange).toBe(false);
        expect(ids()).toEqual([1, 2, 3]);

        store.sorters = [{direction: 'ASC', property: 'score', reapplyOnRecordChange: true}];

        expect(store.sorters[0]).not.toBe(original);
        expect(store.sorters[0].reapplyOnRecordChange).toBe(true);
        expect(original.isDestroyed).toBe(true);

        store.get(2).score = 0;

        expect(ids()).toEqual([2, 1, 3])
    });

    test('a live Sorter instance is adopted and mutations reactively re-sort', () => {
        const sorter     = Neo.create(Sorter, {direction: 'ASC', property: 'name'}),
              collection = create(Collection, {
                  items  : [{id: 1, name: 'Beta'}, {id: 2, name: 'alpha'}, {id: 3, name: 'Gamma'}],
                  sorters: [sorter]
              });

        expect(collection.sorters[0]).toBe(sorter);
        expect(names(collection)).toEqual(['alpha', 'Beta', 'Gamma']);

        sorter.direction = 'DESC';

        expect(collection.sorters[0]).toBe(sorter);
        expect(names(collection)).toEqual(['Gamma', 'Beta', 'alpha'])
    });

    test('replacing config sorters with a live Sorter keeps that instance alive across reassignment', () => {
        const collection = create(Collection, {
            items  : [{id: 1, name: 'Beta'}, {id: 2, name: 'alpha'}, {id: 3, name: 'Gamma'}],
            sorters: [{direction: 'ASC', property: 'id'}]
        });
        const sorter   = Neo.create(Sorter, {direction: 'ASC', property: 'name'}),
              previous = collection.sorters[0];

        collection.sorters = [sorter];

        expect(collection.sorters[0]).toBe(sorter);
        expect(previous.isDestroyed).toBe(true);
        expect(sorter.isDestroyed).not.toBe(true);
        expect(names(collection)).toEqual(['alpha', 'Beta', 'Gamma']);

        collection.sorters = [sorter];

        expect(collection.sorters[0]).toBe(sorter);
        expect(sorter.isDestroyed).not.toBe(true);

        sorter.direction = 'DESC';

        expect(names(collection)).toEqual(['Gamma', 'Beta', 'alpha'])
    });

    test('assigning a config array does not mutate the caller array', () => {
        const input = [
            {direction: 'DESC', property: 'name'},
            {direction: 'ASC',  property: 'id'}
        ];
        const collection = create(Collection, {
            items  : [{id: 1, name: 'a'}, {id: 2, name: 'b'}],
            sorters: [{direction: 'ASC', property: 'id'}]
        });
        const first = input[0], second = input[1];

        collection.sorters = input;

        expect(input).toHaveLength(2);
        expect(input[0]).toBe(first);
        expect(input[1]).toBe(second);
        expect(collection.sorters[0].direction).toBe('DESC');
        expect(collection.sorters[0].property).toBe('name');
        expect(collection.sorters[1].direction).toBe('ASC');
        expect(collection.sorters[1].property).toBe('id')
    });

    test('beforeSetSorters clones its input array so the hook does not mutate caller state', () => {
        const collection = create(Collection, {items: [{id: 1, name: 'a'}]}),
              input      = [{direction: 'DESC', property: 'name'}],
              config     = input[0],
              result     = collection.beforeSetSorters(input, collection.sorters);

        expect(result).not.toBe(input);
        expect(input).toHaveLength(1);
        expect(input[0]).toBe(config);
        expect(result[0].direction).toBe('DESC');
        expect(result[0].property).toBe('name');

        result.forEach(sorter => sorter.destroy())
    })
});
