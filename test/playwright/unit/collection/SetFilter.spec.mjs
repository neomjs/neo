/**
 * @file test/playwright/unit/collection/SetFilter.spec.mjs
 * @summary `setFilter()` and `removeFilter()` change one filter of a shared list, without a caller copying that list.
 *
 * Every contract runs on a plain Collection, a Store and a TreeStore. The collection fires `filter` once per pass over
 * its items, so the counts below pin that one call filters once, or not at all when it changes nothing.
 *
 * @see Neo.collection.Base#setFilter
 * @see Neo.collection.Base#removeFilter
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CollectionSetFilterTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Collection     from '../../../../src/collection/Base.mjs';
import Filter         from '../../../../src/collection/Filter.mjs';
import SearchFilter   from '../../../../src/collection/SearchFilter.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Store          from '../../../../src/data/Store.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

const
    fields = [{name: 'id', type: 'Int'}, {name: 'name', type: 'String'}, {name: 'size', type: 'Int'}],
    rows   = () => [
        {id: 1, name: 'ash',   size: 1},
        {id: 2, name: 'birch', size: 2},
        {id: 3, name: 'cedar', size: 3},
        {id: 4, name: 'aspen', size: 2}
    ],
    targets = {
        'a Collection': () => Neo.create(Collection, {items: rows()}),
        'a Store'     : () => Neo.create(Store,      {data: rows(), model: {module: Model, fields}}),
        'a TreeStore' : () => Neo.create(TreeStore,  {
            data : rows().map(row => ({...row, isLeaf: true, parentId: null})),
            model: {module: Model, fields: [...fields, {name: 'isLeaf', type: 'Boolean'}, {name: 'parentId'}]}
        })
    };

for (const [name, createTarget] of Object.entries(targets)) {
    test.describe(`${name}: setFilter() and removeFilter()`, () => {
        let passes, target;

        const ids = () => target.items.map(item => item.id);

        test.beforeEach(() => {
            passes = 0;
            target = createTarget();
            target.on('filter', () => passes++)
        });

        test.afterEach(() => target.destroy());

        test('the first call creates the filter, the next one changes the same instance', () => {
            const filter = target.setFilter({operator: 'like', ownerRole: 'search', property: 'name', value: 'as'});

            expect(filter).toBeInstanceOf(Filter);
            expect(target.filters).toEqual([filter]);
            expect(target.getFilter('name', 'search')).toBe(filter);
            expect(ids()).toEqual([1, 4]);
            expect(passes).toBe(1);

            expect(target.setFilter({ownerRole: 'search', property: 'name', value: 'asp'})).toBe(filter);
            expect(target.filters).toEqual([filter]);
            expect(filter.operator).toBe('like');
            expect(ids()).toEqual([4]);
            expect(passes).toBe(2)
        });

        test('one call filters once, also for several configs, and not at all when nothing changes', () => {
            const filter = target.setFilter({property: 'size', value: 1});

            passes = 0;
            target.setFilter({disabled: false, operator: '>=', property: 'size', value: 2});
            expect(ids()).toEqual([2, 3, 4]);
            expect(passes).toBe(1);

            target.setFilter({operator: '>=', property: 'size', value: 2});
            expect(passes).toBe(1);
            expect(filter.isUpdating).toBe(false);

            // The flag is back, so a direct write on the instance still filters
            filter.value = 3;
            expect(ids()).toEqual([3]);
            expect(passes).toBe(2)
        });

        test('filters of other roles and properties keep their instance and their place', () => {
            target.filters = [
                {operator: 'like', property: 'name', value: 'a'},
                {operator: 'like', ownerRole: 'search', property: 'name', value: 'a'},
                {operator: '>=', ownerRole: 'search', property: 'size', value: 1}
            ];

            const before = target.filters;

            target.setFilter({ownerRole: 'search', property: 'name', value: 'as'});
            expect(target.filters).toEqual(before);
            expect(before[0].value).toBe('a');
            expect(before[1].value).toBe('as');

            const added = target.setFilter({ownerRole: 'picker', property: 'name', value: 'ash'});
            expect(target.filters).toEqual([...before, added]);

            expect(target.removeFilter({ownerRole: 'search', property: 'name'})).toBe(true);
            expect(target.filters).toEqual([before[0], before[2], added]);
            expect([before[0], before[2], added].some(filter => filter.isDestroyed)).toBe(false)
        });

        test('ownerRole: null and no ownerRole mean the same filter', () => {
            target.setFilter({ownerRole: 'search', property: 'name', value: 'ash'});

            const filter = target.setFilter({property: 'name', value: 'birch'});

            expect(target.setFilter({ownerRole: null, property: 'name', value: 'cedar'})).toBe(filter);
            expect(target.setFilter({property: 'name', value: 'ash'})).toBe(filter);
            expect(target.filters.length).toBe(2);

            expect(target.removeFilter({property: 'name'})).toBe(true);
            expect(target.filters.map(({ownerRole}) => ownerRole)).toEqual(['search'])
        });

        test('operator and value change together in both directions, in either key order', () => {
            const other = target.setFilter({operator: '<=', ownerRole: 'other', property: 'size', value: 2});

            for (const reverse of [false, true]) {
                const
                    order  = config => Object.fromEntries(reverse ? Object.entries(config).reverse() : Object.entries(config)),
                    change = config => target.setFilter({ownerRole: 'picker', property: 'size', ...order(config)}),
                    filter = change({operator: '===', value: 1});

                expect(ids()).toEqual([1]);
                passes = 0;

                expect(change({operator: 'typedIncluded', value: [1, 2, 3]})).toBe(filter);
                expect(filter.value).toEqual([1, 2, 3]);
                expect(ids()).toEqual([1, 2, 4]);
                expect(passes).toBe(1);

                expect(change({operator: '===', value: 1})).toBe(filter);
                expect(filter.value).toBe(1);
                expect(ids()).toEqual([1]);
                expect(passes).toBe(2);

                expect(target.filters).toEqual([other, filter]);
                expect(other.value).toBe(2)
            }
        });

        test('a refused config throws the error of its setter or of the filters config, and changes no filter', () => {
            const filter = target.setFilter({ownerRole: 'picker', property: 'size', value: 2});

            expect(() => target.setFilter({operator: 'typedIncluded', ownerRole: 'picker', property: 'size', value: 3}))
                .toThrow('typedIncluded requires an array of scalar values');
            expect([filter.isUpdating, filter.operator, filter.value]).toEqual([false, '===', 2]);

            expect(() => target.setFilter({ownerRole: '', property: 'name', value: 'ash'}))
                .toThrow('Filter ownerRole must be a nonempty string or null');
            expect(() => target.setFilter({module: Collection, property: 'name'}))
                .toThrow('Filter module must be Neo.collection.Filter or a subclass');

            expect(target.filters).toEqual([filter]);
            expect(ids()).toEqual([2, 4])
        });

        test('an update which throws or gets refused leaves the filter as it was and does not filter', () => {
            const
                config = {disabled: false, filterBy: null, includeEmptyValues: true, operator: '>=', property: 'size', value: 2},
                filter = target.setFilter(config),
                same   = values => expect(filter).toMatchObject({...config, isUpdating: false, ...values});

            passes = 0;

            // `disabled` and `includeEmptyValues` are valid, and already set when the value gets rejected
            expect(() => target.setFilter({disabled: true, includeEmptyValues: false, operator: 'typedIncluded', property: 'size', value: 3}))
                .toThrow('typedIncluded requires an array of scalar values');
            same();

            target.setFilter({operator: 'notAnOperator', property: 'size'});
            target.setFilter({filterBy: 123, property: 'size'});
            same();
            expect(ids()).toEqual([2, 3, 4]);
            expect(passes).toBe(0);

            // A valid value next to a refused operator still applies
            target.setFilter({operator: 'notAnOperator', property: 'size', value: 3});
            same({value: 3});
            expect(ids()).toEqual([3]);
            expect(passes).toBe(1);

            // The flag is back in all cases, so a direct write on the instance filters
            filter.value = 1;
            expect(passes).toBe(2)
        });

        test('a class which is no filter throws, also when the filter exists', () => {
            const
                config = {ownerRole: 'picker', property: 'size', value: 1},
                filter = target.setFilter(config);

            passes = 0;

            for (const wrong of [{module: Collection}, {className: 'Neo.collection.Base'}, {className: 'Neo.collection.Missing'}]) {
                expect(() => target.setFilter({...config, ...wrong, value: 3}))
                    .toThrow('Filter module must be Neo.collection.Filter or a subclass')
            }

            expect(target.filters).toEqual([filter]);
            expect(filter.value).toBe(1);
            expect(passes).toBe(0)
        });

        test('a SearchFilter is found again by the default property of its class', () => {
            const
                search = value => target.setFilter({fields: ['name'], module: SearchFilter, ownerRole: 'search', value}),
                filter = search('ce');

            expect(filter).toBeInstanceOf(SearchFilter);
            expect(ids()).toEqual([3]);

            expect(search('b')).toBe(filter);
            expect(target.setFilter({className: 'Neo.collection.SearchFilter', ownerRole: 'search', value: 'bi'})).toBe(filter);
            expect(target.filters).toEqual([filter]);
            expect(ids()).toEqual([2]);

            expect(target.removeFilter({ownerRole: 'search', property: null})).toBe(true);
            expect(ids()).toEqual([1, 2, 3, 4])
        });

        test('removeFilter() takes an instance or its identity, filters once and destroys the filter', () => {
            for (const byInstance of [true, false]) {
                const
                    identity = {ownerRole: 'search', property: 'name'},
                    filter   = target.setFilter({...identity, value: 'ash'});

                passes = 0;
                expect(target.removeFilter(byInstance ? filter : identity)).toBe(true);
                expect(filter.isDestroyed).toBe(true);
                expect(target.filters).toEqual([]);
                expect(ids()).toEqual([1, 2, 3, 4]);
                expect(passes).toBe(1);

                expect(target.removeFilter(byInstance ? filter : identity)).toBe(false);
                expect(passes).toBe(1)
            }
        });

        test('removeFilter() returns false for null and undefined, as when getFilter() finds nothing', () => {
            const filter = target.setFilter({property: 'size', value: 1});

            passes = 0;

            expect(target.removeFilter(target.getFilter('name', 'search'))).toBe(false);
            expect(target.removeFilter(null)).toBe(false);
            expect(target.removeFilter(undefined)).toBe(false);
            expect(target.filters).toEqual([filter]);
            expect(passes).toBe(0)
        });

        test('removeFilter() leaves the filter of another collection alone', () => {
            const
                other  = Neo.create(Collection, {items: rows()}),
                filter = other.setFilter({property: 'name', value: 'ash'});

            target.setFilter({property: 'name', value: 'ash'});

            expect(target.removeFilter(filter)).toBe(false);
            expect(target.filters.length).toBe(1);
            expect(filter.isDestroyed).not.toBe(true);

            other.destroy()
        });

        test('a removed filter no longer reaches the collection, and its successor filters once per change', () => {
            const filter = target.setFilter({property: 'name', value: 'ash'});

            target.removeFilter(filter);
            passes = 0;
            filter.fire('change', {});
            expect(passes).toBe(0);

            const next = target.setFilter({property: 'name', value: 'ash'});
            expect(next).not.toBe(filter);

            passes = 0;
            next.value = 'birch';
            expect(ids()).toEqual([2]);
            expect(passes).toBe(1)
        })
    })
}
