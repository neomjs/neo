import {setup} from '../../setup.mjs';

const appName = 'FilterEvaluatorTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Collection     from '../../../../src/collection/Base.mjs';
import Filter         from '../../../../src/collection/Filter.mjs';
import SearchFilter   from '../../../../src/collection/SearchFilter.mjs';

/**
 * @summary Pins `Neo.collection.Filter#createEvaluator()`: a scan reads the filter's configs once and decides each
 * item as `isFiltered()` does.
 *
 * A `true` decision means the item is filtered OUT.
 */
test.describe('Neo.collection.Filter#createEvaluator', () => {
    /**
     * `[case, filter config, item, decision]`, one per step of the decision order.
     */
    const CASES = [
        ['disabled keeps every item',                   {disabled: true, property: 'v', value: 1},                        {v: 2},             false],
        ['a missing item is filtered out',              {property: 'v', value: 1},                                         null,               true ],
        ['filterBy decides before an empty value',      {filterBy: ({item}) => item.v > 1, value: null},                   {v: 2},             true ],
        ['an empty value keeps every item',             {property: 'v', operator: 'like', value: ''},                      {v: 'x'},           false],
        ['without includeEmptyValues, empty filters',   {includeEmptyValues: false, property: 'v', value: ''},             {v: 'x'},           true ],
        ['typedIncluded keeps a listed value',          {property: 'v', operator: 'typedIncluded', value: [0, 'a']},       {v: 0},             false],
        ['typedIncluded tells 0 from "0"',              {property: 'v', operator: 'typedIncluded', value: [0]},            {v: '0'},           true ],
        ['two Dates compare by time',                   {property: 'v', value: new Date(5)},                               {v: new Date(5)},   false],
        ['like keeps a substring, ignoring case',       {property: 'v', operator: 'like', value: 'WOR'},                   {v: 'Hello World'}, false],
        ['=== drops a value of another type',           {property: 'v', value: 1},                                         {v: '1'},           true ]
    ];

    test('the evaluator decides each step of the order as isFiltered() does', () => {
        for (const [name, config, item, decision] of CASES) {
            const filter = Neo.create(Filter, config);

            expect(filter.isFiltered(item), `isFiltered: ${name}`).toBe(decision);
            expect(filter.createEvaluator()(item), `evaluator: ${name}`).toBe(decision);

            filter.destroy()
        }
    });

    /**
     * `[record value, filter value, kept]` per operator, a kept and a dropped case each. `includeEmptyValues: false`
     * lets `undefined` and empty filter values reach the operator.
     */
    const OPERATOR_CASES = {
        '=='              : [[1, '1', true],            [1, 2, false]],
        '==='             : [[1, 1, true],              [1, '1', false]],
        '!='              : [[1, 2, true],              [1, '1', false]],
        '!=='             : [[1, '1', true],            [1, 1, false]],
        '<'               : [[1, 2, true],              [2, 1, false]],
        '<='              : [[2, 2, true],              [3, 2, false]],
        '>'               : [[2, 1, true],              [1, 2, false]],
        '>='              : [[2, 2, true],              [1, 2, false]],
        'doesNotStartWith': [['beta', 'al', true],      ['alpha', 'al', false]],
        'endsWith'        : [['report.pdf', '.PDF', true], ['report.doc', '.pdf', false]],
        'excluded'        : [['z', ['a', 'b'], true],   ['b', ['a', 'b'], false]],
        'included'        : [['b', ['a', 'b'], true],   ['z', ['a', 'b'], false]],
        'isDefined'       : [['x', undefined, true],    [undefined, undefined, false]],
        'isUndefined'     : [[undefined, undefined, true], ['x', undefined, false]],
        'like'            : [['Hello World', 'WORLD', true], ['Hello World', 'xyz', false]],
        'startsWith'      : [['alpha', 'AL', true],     ['beta', 'al', false]],
        'typedIncluded'   : [[0, [false, '0', 0], true], [0, [false, '0'], false]]
    };

    test('every operator decides through the evaluator as through isFiltered()', () => {
        // An operator added without a case fails here and names itself
        expect(Object.keys(OPERATOR_CASES)).toEqual(Filter.operators);

        for (const operator of Filter.operators) {
            for (const [recordValue, value, kept] of OPERATOR_CASES[operator]) {
                const filter = Neo.create(Filter, {includeEmptyValues: false, operator, property: 'v', value}),
                      item   = {v: recordValue};

                expect(filter.isFiltered(item), `isFiltered: ${operator} ${String(recordValue)}`).toBe(!kept);
                expect(filter.createEvaluator()(item), `evaluator: ${operator} ${String(recordValue)}`).toBe(!kept);

                filter.destroy()
            }
        }
    });

    test('filterBy receives the scan arguments, its scope and the value', () => {
        const scope  = {},
              calls  = [],
              filter = Neo.create(Filter, {
                  filterBy(args) {calls.push({...args, self: this}); return false},
                  scope,
                  value: 'v'
              }),
              items  = [{id: 1}];

        filter.createEvaluator()(items[0], items, items);

        expect(calls).toEqual([{allItems: items, filteredItems: items, item: items[0], self: scope, value: 'v'}]);

        filter.destroy()
    });

    test('an evaluator keeps the configs it read; the next scan reads the change', () => {
        const filter   = Neo.create(Filter, {property: 'v', value: 1}),
              evaluate = filter.createEvaluator();

        filter.value = 2;

        expect(evaluate({v: 1})).toBe(false);
        expect(filter.createEvaluator()({v: 1})).toBe(true);
        expect(filter.isFiltered({v: 1})).toBe(true);

        filter.destroy()
    });

    test('a subclass that overrides isFiltered() decides through its override', () => {
        const filter   = Neo.create(SearchFilter, {fields: ['name'], value: 'ada'}),
              evaluate = filter.createEvaluator();

        expect(evaluate({name: 'Ada Lovelace'})).toBe(false);
        expect(evaluate({name: 'Grace Hopper'})).toBe(true);

        filter.destroy()
    });

    test('unary operators stay effective with a null value under the default includeEmptyValues (#24757)', () => {
        const definedFilter   = Neo.create(Filter, {operator: 'isDefined', property: 'v'}),
              undefinedFilter = Neo.create(Filter, {operator: 'isUndefined', property: 'v'});

        expect(definedFilter.effective).toBe(true);
        expect(definedFilter.isFiltered({v: 'x'})).toBe(false);
        expect(definedFilter.isFiltered({v: null})).toBe(false);
        expect(definedFilter.isFiltered({v: undefined})).toBe(true);
        expect(definedFilter.createEvaluator()({v: undefined})).toBe(true);

        expect(undefinedFilter.effective).toBe(true);
        expect(undefinedFilter.isFiltered({v: undefined})).toBe(false);
        expect(undefinedFilter.isFiltered({v: 'x'})).toBe(true);

        definedFilter.destroy();
        undefinedFilter.destroy()
    });

    test('resolves dotted property paths on plain items in Filter and Collection (#20284)', () => {
        const rows = [
            {id: 1, tp: 20, stats: {score: 20}, user: {score: 20}},
            {id: 2, tp: 50, stats: {score: 50}, user: {score: 50}}
        ];

        const dottedFilter = Neo.create(Filter, {operator: '>=', property: 'stats.score', value: 30}),
              typedFilter  = Neo.create(Filter, {operator: 'typedIncluded', property: 'user.score', value: [50]});

        expect(dottedFilter.isFiltered(rows[0])).toBe(true);
        expect(dottedFilter.isFiltered(rows[1])).toBe(false);
        expect(dottedFilter.createEvaluator()(rows[0])).toBe(true);
        expect(dottedFilter.createEvaluator()(rows[1])).toBe(false);
        expect(typedFilter.createEvaluator()(rows[0])).toBe(true);
        expect(typedFilter.createEvaluator()(rows[1])).toBe(false);

        const collection = Neo.create(Collection, {
            filters: [{operator: '>=', property: 'stats.score', value: 30}]
        });
        collection.add(rows);

        expect(collection.items.map(item => item.id)).toEqual([2]);

        const filteredCollection = Neo.create(Collection, {items: rows});
        filteredCollection.filters = [{operator: '>=', property: 'stats.score', value: 30}];
        expect(filteredCollection.items.map(item => item.id)).toEqual([2]);

        filteredCollection.filters = [{operator: '>=', property: 'tp', value: 30}];
        expect(filteredCollection.items.map(item => item.id)).toEqual([2]);

        collection.destroy();
        filteredCollection.destroy();
        dottedFilter.destroy();
        typedFilter.destroy()
    });

    test('a Collection re-filters when a filter\'s filterBy changes after construction (#24757)', () => {
        const collection = Neo.create(Collection, {items: [{id: 1, v: 1}, {id: 2, v: 2}]});

        collection.filters = [{filterBy: ({item}) => item.v > 1}];
        const filter = collection.filters[0];

        expect(collection.items.map(item => item.id)).toEqual([1]);

        filter.filterBy = ({item}) => item.v > 3;
        expect(collection.items.map(item => item.id)).toEqual([1, 2]);

        // the reactive path still honors the batching and construction guards of fireChangeEvent
        filter.isUpdating = true;
        filter.filterBy   = ({item}) => item.v > 1;
        expect(collection.items.map(item => item.id)).toEqual([1, 2]);
        filter.isUpdating = false;
        expect(collection.items.map(item => item.id)).toEqual([1]);

        // clearing filterBy removes the filter and keeps every item
        filter.filterBy = null;
        expect(collection.items.map(item => item.id)).toEqual([1, 2]);

        collection.destroy()
    });

    test('a Collection re-filters on default-config unary operators (#24757)', () => {
        const collection = Neo.create(Collection, {items: [{id: 1, email: 'a@x.y'}, {id: 2, email: null}, {id: 3}]});

        collection.filters = [{operator: 'isDefined', property: 'email'}];

        expect(collection.items.map(item => item.id)).toEqual([1, 2]);

        const filter = collection.filters[0];
        filter.operator = 'isUndefined';
        expect(collection.items.map(item => item.id)).toEqual([3]);

        collection.destroy()
    });
});
