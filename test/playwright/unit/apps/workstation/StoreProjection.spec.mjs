import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'WorkstationStoreProjectionTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Feed           from '../../../../../apps/workstation/store/Feed.mjs';
import People         from '../../../../../apps/workstation/store/People.mjs';
import PlanLinks      from '../../../../../apps/workstation/store/PlanLinks.mjs';
import RecordFactory  from '../../../../../src/data/RecordFactory.mjs';
import Scale          from '../../../../../apps/workstation/store/Scale.mjs';
import StoreManager   from '../../../../../src/manager/Store.mjs';
import WorkItems      from '../../../../../apps/workstation/store/WorkItems.mjs';
import '../../../../../src/manager/Instance.mjs';

/**
 * @summary The unfiltered projection (`allItems`) of a Workstation store holds the rows of that store and no others.
 *
 * The first filter creates the projection from the store's own class, so the constructor that seeds an empty store
 * runs for it too. If it seeds there, `count` and the public keys can still look right while a second set of rows
 * stays reachable by internal id. That's why these tests compare objects instead of counts or keys alone.
 */
test.describe('Workstation stores: a filter reuses the rows of the store', () => {
    const
        scale    = {module: Scale, count: 64, config: {amountRows: 64}},
        // Feed never seeds in its constructor, which makes it the control
        stores   = [
            scale,
            {module: People,    count: 6},
            {module: WorkItems, count: 15},
            {module: PlanLinks, count: 13},
            {module: Feed,      count: 6, fill: store => store.appendBatch(6)}
        ],
        seeding  = stores.filter(({fill}) => !fill),
        nameOf   = ({module}) => module.config.className.split('.').pop(),
        filterBy = (store, ...keys) => {
            store.filters = [{property: store.getKeyProperty(), operator: 'included', value: keys}]
        };

    let store;

    test.afterEach(() => {
        store?.destroy();
        store = null
    });

    /** Creates the store under test and returns its rows as it holds them, without hydrating one. */
    const create = ({config, fill, module}) => {
        store = Neo.create(module, {...config});
        fill?.(store);
        return store.getRange()
    };

    /** The store shows exactly `rows`, compared as objects. */
    const expectVisible = (...rows) => {
        expect(store.count).toBe(rows.length);
        expect(store.getRange().every((row, index) => row === rows[index])).toBe(true)
    };

    /** The projection holds exactly `rows`, and both of its indexes lead to these objects and no others. */
    const expectProjectionOf = rows => {
        const
            mirror = store.allItems,
            held   = new Set(mirror.getRange()),
            // Counted, not listed: a Scale that seeds again would print 100,000 ids
            foreign = found => found.filter(row => !held.has(row)).length;

        expect(mirror.count).toBe(rows.length);
        expect(rows.every(row => held.has(row)), 'the projection holds the rows of the store').toBe(true);
        expect(rows.every(row => mirror.getByInternalId(store.getInternalKey(row)) === row), 'each internal id leads to its row').toBe(true);

        expect(foreign([...mirror.internalIdMap.keys()].map(id => mirror.getByInternalId(id))), 'internal ids that lead to another row').toBe(0);
        expect(foreign([...mirror.map.values()]), 'keys that lead to another row').toBe(0);
        expect(mirror.internalIdMap.size).toBe(rows.length);
        expect(mirror.map.size).toBe(rows.length)
    };

    for (const entry of stores) {
        test(`${nameOf(entry)}: the projection holds the store's own rows, whichever filter is set`, () => {
            const
                rows          = create(entry),
                [first, next] = rows,
                firstKey      = store.getKey(first),
                nextKey       = store.getKey(next);

            expect(rows).toHaveLength(entry.count);

            filterBy(store, firstKey);
            expectVisible(first);
            expectProjectionOf(rows);

            filterBy(store, nextKey);
            expectVisible(next);
            expect(store.getRow(firstKey), 'a hidden row stays the same object').toBe(first);
            expectProjectionOf(rows);

            store.filters = [];
            expectVisible(...rows);
            expectProjectionOf(rows);

            filterBy(store, firstKey);
            expectVisible(first);
            expectProjectionOf(rows)
        });

        test(`${nameOf(entry)}: the projection borrows the model, and the store stays its registered owner`, () => {
            create(entry);

            const {id, model} = store;

            filterBy(store, store.getKey(store.getRange()[0]));

            expect(store.allItems.model).toBe(model);
            expect(store.model).toBe(model);
            expect(model.storeId).toBe(id);
            expect(StoreManager.get(id)).toBe(store)
        })
    }

    test('Scale: a hydrated record stays the same record, and untouched rows stay raw', () => {
        create(scale);

        const
            first      = store.get(1),
            rows       = store.getRange(),
            expectSame = () => {
                expect(store.get(1)).toBe(first);
                expectProjectionOf(rows);
                expect(rows.filter(row => RecordFactory.isRecord(row))).toEqual([first])
            };

        expect(rows[0]).toBe(first);

        filterBy(store, 1);
        expectSame();

        filterBy(store, 1, 2);
        expectSame();

        store.filters = [];
        expectSame();

        filterBy(store, 1);
        expectSame();

        // A row that is read later becomes the one record of both collections
        filterBy(store, 2);
        const second = store.get(2);

        expect(RecordFactory.isRecord(second)).toBe(true);
        expectVisible(second);
        expectProjectionOf(rows.with(1, second))
    });

    test('Scale: a filter on the status shows the healthy quarter of the rows', () => {
        const rows = create(scale);

        store.filters = [{property: 'status', operator: '===', value: 'healthy'}];

        expect(store.count).toBe(16);
        expect(store.getRange().every(row => row.status === 'healthy')).toBe(true);
        expectProjectionOf(rows)
    });

    for (const entry of seeding) {
        for (const match of [true, false]) {
            test(`${nameOf(entry)}: initial filter ${match ? 'matches one row' : 'matches no rows'} without losing the population`, () => {
                const original = create(entry), keys = original.map(row => store.getKey(row));
                store.destroy();
                store = Neo.create(entry.module, {
                    ...entry.config,
                    filters: [{property: 'id', operator: 'included', value: [match ? keys[0] : 'missing-row']}]
                });

                const rows = store.allItems.getRange();
                expect(rows).toHaveLength(entry.count);
                expectVisible(...(match ? [rows[0]] : []));
                expectProjectionOf(rows);
                filterBy(store, keys[1]);
                expectVisible(rows[1]);
                expectProjectionOf(rows);
                store.filters = [];
                expectVisible(...rows);
                expectProjectionOf(rows);
                filterBy(store, keys[0]);
                expectVisible(rows[0]);
                expectProjectionOf(rows)
            })
        }

        for (const source of ['items', 'data']) {
            test(`${nameOf(entry)}: rows supplied as ${source} are the only rows, also in the projection`, () => {
                const rows = create({...entry, config: {...entry.config, [source]: [{id: 'own-1'}, {id: 'own-2'}]}});

                expect(rows.map(row => row.id)).toEqual(['own-1', 'own-2']);

                filterBy(store, 'own-1');

                expectVisible(rows[0]);
                expectProjectionOf(rows)
            })

            test(`${nameOf(entry)}: hidden supplied ${source} remains authoritative`, () => {
                store = Neo.create(entry.module, {
                    ...entry.config,
                    [source]: [{id: 'own-1'}, {id: 'own-2'}],
                    filters : [{property: 'id', operator: 'included', value: ['missing-row']}]
                });
                expect(store.count).toBe(0);
                store.filters = [];
                expect(store.getRange().map(row => row.id)).toEqual(['own-1', 'own-2']);
                expectProjectionOf(store.getRange())
            })
        }

        test(`${nameOf(entry)}: explicitly empty data stays empty`, () => {
            store = Neo.create(entry.module, {...entry.config, data: []});
            expect(store.count).toBe(0)
        })
    }

    test('Scale: a saved filtered view reopens with its full population', () => {
        const source = Neo.create(Scale, {amountRows: 64});
        try {
            source.filters = [{property: 'status', value: 'healthy'}];
            store = Neo.create(JSON.parse(JSON.stringify(source.toConfig())));
            expect([store.count, store.allItems.count]).toEqual([16, 64]);
            store.filters = [{property: 'status', value: 'queued'}];
            expect(store.count).toBe(16);
            store.clearFilters();
            expect(store.count).toBe(64)
        } finally {
            source.destroy()
        }
    });

    test('Scale: hydrating an initially hidden row preserves both projections', () => {
        store = Neo.create(Scale, {
            amountRows: 64,
            filters   : [{property: 'id', value: 1}]
        });
        filterBy(store, 2);
        const record = store.get(2);
        expect(RecordFactory.isRecord(record)).toBe(true);
        expect(store.allItems.map.get(2)).toBe(record);
        expectVisible(record);
        filterBy(store, 1);
        filterBy(store, 2);
        expect(store.get(2)).toBe(record)
    });

    test('Scale: a saved sorted view retains all 100,000 rows', () => {
        const source = Neo.create(Scale, {amountRows: 100000});
        try {
            source.filters = [{property: 'status', value: 'healthy'}];
            source.sort({property: 'value', direction: 'DESC'});
            store = Neo.create(JSON.parse(JSON.stringify(source.toConfig())));
            const rows = store.allItems.getRange();
            expect(rows.map(row => row.id)).toEqual(Array.from({length: 100000}, (_, i) => i + 1));
            const check = status => {
                const expected = rows.filter(row => row.status === status).sort((a, b) => b.value - a.value);
                expect(expected).toHaveLength(25000);
                expect(store.getRange().map(row => row.id)).toEqual(expected.map(row => row.id))
            };
            check('healthy');
            store.filters = [{property: 'status', value: 'queued'}];
            check('queued');
            store.clearFilters();
            expect(store.getRange().map(row => row.id)).toEqual(rows.slice().sort((a, b) => b.value - a.value).map(row => row.id));
            expect(store.allItems.getRange().map(row => row.id)).toEqual(Array.from({length: 100000}, (_, i) => i + 1))
        } finally {
            source.destroy()
        }
    });
});
