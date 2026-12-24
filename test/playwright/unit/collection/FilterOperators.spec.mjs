import {setup} from '../../setup.mjs';

const appName = 'FilterOperatorsTest';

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

/**
 * @summary Tests for the Neo.collection.Filter operator matrix
 *
 * The operator matrix is unpinned. The indirect specs elsewhere in this tier assert *that* filtering
 * happened, never *what an operator decided*, so an operator could start returning `true` for a case
 * it used to reject and nothing would notice.
 *
 * Every expectation below was read off a live `Filter` before it was written down, at the boundary
 * value rather than the middle of a range, and the values are literal and deterministic: no
 * `new Date()` without an argument, no locale, no dependence on test order.
 *
 * Two facts drive the shapes here. `isFiltered` calls `Filter[operator](recordValue, filterValue)`,
 * so the RECORD is the first argument; and it returns `!Filter[operator](...)`, so a `true` return
 * means the item is filtered OUT. Both are easy to read backwards.
 */
test.describe('Neo.collection.Filter operators', () => {
    /**
     * The declared operators, in `static operators` order. Named here only to
     * assert the array's contents are stable; every implementation check iterates the array itself.
     */
    const EXPECTED_OPERATORS = [
        '==', '===', '!=', '!==', '<', '<=', '>', '>=', 'doesNotStartWith', 'endsWith', 'excluded',
        'included', 'isDefined', 'isUndefined', 'like', 'startsWith', 'typedIncluded'
    ];

    /**
     * A true case and a false case per operator, as `[operator, recordValue, filterValue]`.
     *
     * The two argument orders are not interchangeable: for `included` and `excluded` the collection
     * is the SECOND value, since `isFiltered` passes the record first and the filter value second.
     */
    const CASES = [
        ['==',                1,              '1'                    ],
        ['===',               1,              1                      ],
        ['!=',                1,              2                      ],
        ['!==',               1,              '1'                    ],
        ['<',                 1,              2                      ],
        ['<=',                2,              2                      ],
        ['>',                 2,              1                      ],
        ['>=',                2,              2                      ],
        ['doesNotStartWith',  'beta',         'al'                   ],
        ['endsWith',          'report.pdf',   '.PDF'                 ],
        ['excluded',          'z',            ['a', 'b', 'c']        ],
        ['included',          'b',            ['a', 'b', 'c']        ],
        ['isDefined',         'x',            undefined              ],
        ['isUndefined',       undefined,      undefined              ],
        ['like',              'Hello World',  'WORLD'                ],
        ['startsWith',        'alpha',        'AL'                   ],
        ['typedIncluded',     0,              [false, '0', 0]        ]
    ];

    /**
     * The false case for each operator above, chosen to differ in exactly one way from its true
     * case so a failure names the operator rather than the fixture.
     */
    const NEGATIVES = {
        '=='              : [1,              2          ],
        '==='             : [1,              '1'        ],
        '!='              : [1,              '1'        ],
        '!=='             : [1,              1          ],
        '<'               : [2,              1          ],
        '<='              : [3,              2          ],
        '>'               : [1,              2          ],
        '>='              : [1,              2          ],
        'doesNotStartWith': ['alpha',        'al'       ],
        'endsWith'        : ['report.doc',   '.pdf'     ],
        'excluded'        : ['b',            ['a','b','c']],
        'included'        : ['z',            ['a','b','c']],
        'isDefined'       : [undefined,      undefined  ],
        'isUndefined'     : ['x',            undefined  ],
        'like'            : ['Hello World',  'xyz'      ],
        'startsWith'      : ['beta',         'al'       ],
        'typedIncluded'   : [0,              [false, '0']]
    };

    test('every listed operator has an implementation', () => {
        // Iterated rather than hand-listed, so an operator added to the array without a matching
        // static function fails here and names itself. This assertion alone is worth more than any
        // individual case below.
        expect(Filter.operators).toEqual(EXPECTED_OPERATORS);

        const unimplemented = Filter.operators.filter(operator => typeof Filter[operator] !== 'function');

        expect(unimplemented).toEqual([]);
    });

    test('each operator returns true for its true case and false for its false case', () => {
        for (const [operator, recordValue, filterValue] of CASES) {
            expect(
                Filter[operator](recordValue, filterValue),
                `${operator} should match`
            ).toBe(true);

            const [nRecord, nFilter] = NEGATIVES[operator];

            expect(
                Filter[operator](nRecord, nFilter),
                `${operator} should not match`
            ).toBe(false);
        }
    });

    test('like is case-insensitive and coerces a non-string record', () => {
        expect(Filter['like']('Hello World', 'hello')).toBe(true);
        // A substring that only appears once the record has been stringified.
        expect(Filter['like'](12345, '234')).toBe(true);
        // Every string contains the empty string, which is the boundary a naive implementation misses.
        expect(Filter['like']('abc', '')).toBe(true);
    });

    test('included and excluded take the collection as the second argument', () => {
        const collection = ['a', 'b', 'c'];

        expect(Filter['included']('b', collection)).toBe(true);
        expect(Filter['included']('z', collection)).toBe(false);
        expect(Filter['excluded']('z', collection)).toBe(true);
        expect(Filter['excluded']('b', collection)).toBe(false);

        // The empty collection is the boundary: nothing is included, and everything is excluded.
        expect(Filter['included']('b', [])).toBe(false);
        expect(Filter['excluded']('b', [])).toBe(true);
    });

    test('isDefined and isUndefined separate null from undefined', () => {
        // The distinction the pair exists for: null is DEFINED, only undefined is not.
        expect(Filter['isDefined'](null)).toBe(true);
        expect(Filter['isDefined'](undefined)).toBe(false);
        expect(Filter['isUndefined'](null)).toBe(false);
        expect(Filter['isUndefined'](undefined)).toBe(true);
    });

    test('doesNotStartWith is the exact inverse of startsWith, case folded', () => {
        // It is absent from the class doc comment and undocumented, so it is pinned as it behaves.
        const probes = [
            ['alpha', 'al'],
            ['beta',  'al'],
            ['Hello', 'he'],
            [123,     '1'],
            ['abc',   '']
        ];

        for (const [a, b] of probes) {
            expect(
                Filter['doesNotStartWith'](a, b),
                `doesNotStartWith(${JSON.stringify(a)}, ${JSON.stringify(b)})`
            ).toBe(!Filter['startsWith'](a, b));
        }

        // Spelled out for the two that surprise: an empty prefix means every string starts with it,
        // and a non-string record is stringified rather than rejected.
        expect(Filter['doesNotStartWith']('abc', '')).toBe(false);
        expect(Filter['doesNotStartWith'](123, '1')).toBe(false);
    });

    test('isFiltered returns the negation, so true means the item is filtered out', () => {
        const filter = Neo.create(Filter, {operator: '===', property: 'name', value: 'Rich'});

        // The line most likely to be misread later: a matching item is NOT filtered.
        expect(filter.isFiltered({name: 'Rich'})).toBe(false);
        expect(filter.isFiltered({name: 'Nils'})).toBe(true);

        // A missing item is filtered without consulting the operator at all.
        expect(filter.isFiltered(null)).toBe(true);
    });

    test('both-Date values are coerced with valueOf before the operator runs', () => {
        const ISO = '2026-03-01T00:00:00.000Z';
        const ms  = new Date(ISO).valueOf();

        // Both sides Date: the coercion applies, so two Date objects for the same instant are equal
        // under ===, which they would not be without it.
        const bothDates = Neo.create(Filter, {operator: '===', property: 'when', value: new Date(ISO)});
        expect(bothDates.isFiltered({when: new Date(ISO)})).toBe(false);

        // The boundary: a Date against a number does NOT take that path, so the same instant is not
        // equal and the item is filtered out. This is the case the coercion's condition excludes.
        const mixed = Neo.create(Filter, {operator: '===', property: 'when', value: ms});
        expect(mixed.isFiltered({when: new Date(ISO)})).toBe(true);

        // And both numbers, where no coercion is needed and equality holds again.
        const bothNumbers = Neo.create(Filter, {operator: '===', property: 'when', value: ms});
        expect(bothNumbers.isFiltered({when: ms})).toBe(false);
    });

    test('text operators treat null and undefined as empty strings, never as the words "null" or "undefined"', () => {
        for (const missing of [null, undefined]) {
            expect(Filter['like'](missing, 'nu')).toBe(false);
            expect(Filter['like'](missing, 'un')).toBe(false);
            expect(Filter['startsWith'](missing, 'u')).toBe(false);
            expect(Filter['startsWith'](missing, 'n')).toBe(false);
            expect(Filter['endsWith'](missing, 'll')).toBe(false);
            expect(Filter['endsWith'](missing, 'ed')).toBe(false);
            expect(Filter['doesNotStartWith'](missing, 'n')).toBe(true);
            expect(Filter['doesNotStartWith'](missing, 'u')).toBe(true);

            // An empty (or nullish) query still matches every empty record value, and its negation drops it.
            for (const query of ['', null, undefined]) {
                expect(Filter['like'](missing, query)).toBe(true);
                expect(Filter['startsWith'](missing, query)).toBe(true);
                expect(Filter['endsWith'](missing, query)).toBe(true);
                expect(Filter['doesNotStartWith'](missing, query)).toBe(false);
                expect(Filter['doesNotStartWith'](missing, query)).toBe(!Filter['startsWith'](missing, query));
            }
        }

        // Literal strings "null" and "undefined" still match normally, and nullish queries match strings as empty text.
        expect(Filter['like']('null', 'nu')).toBe(true);
        expect(Filter['startsWith']('undefined', 'u')).toBe(true);
        expect(Filter['endsWith']('null', 'll')).toBe(true);
        expect(Filter['doesNotStartWith']('null', 'n')).toBe(false);
        expect(Filter['like']('Nils', null)).toBe(true);
        expect(Filter['like']('Nils', undefined)).toBe(true);
        expect(Filter['doesNotStartWith']('Nils', null)).toBe(false);

        // Falsy non-nullish primitives still stringify rather than collapsing to empty text.
        expect(Filter['like'](0, '0')).toBe(true);
        expect(Filter['startsWith'](false, 'fa')).toBe(true);
        expect(Filter['endsWith'](12345, '45')).toBe(true);
        expect(Filter['doesNotStartWith'](0, '0')).toBe(false);

        // End-to-end collection filtering with both active queries and includeEmptyValues: false empty queries.
        const collection = Neo.create(Collection, {
            items: [{id: 1, name: 'Nils'}, {id: 2, name: 'Rich'}, {id: 3, name: null}, {id: 4}]
        });

        collection.filters = [{property: 'name', operator: 'like', value: 'nu'}];
        expect(collection.items.map(item => item.id)).toEqual([]);

        collection.filters = [{property: 'name', operator: 'like', value: 'n'}];
        expect(collection.items.map(item => item.id)).toEqual([1]);

        for (const operator of ['like', 'startsWith', 'endsWith']) {
            collection.filters = [{includeEmptyValues: false, operator, property: 'name', value: ''}];
            expect(collection.items.map(item => item.id), `${operator} with empty query`).toEqual([1, 2, 3, 4]);
        }

        collection.filters = [{includeEmptyValues: false, operator: 'doesNotStartWith', property: 'name', value: ''}];
        expect(collection.items.map(item => item.id)).toEqual([]);

        collection.destroy()
    });
});
