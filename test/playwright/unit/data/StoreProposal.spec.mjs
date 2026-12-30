/**
 * @file test/playwright/unit/data/StoreProposal.spec.mjs
 * @summary `Neo.data.StoreProposal` stages canonical scalar edits beside one flat local Store without writing to,
 * scanning, or hydrating the Store, isolating captured authority from caller and config mutations.
 *
 * @see Neo.data.StoreProposal
 * @see https://github.com/neomjs/neo/issues/25220
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreProposalTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';
import StoreProposal  from '../../../../src/data/StoreProposal.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';
import DealModel      from '../../../../examples/board/salesPipeline/DealModel.mjs';
import DealStore      from '../../../../examples/board/salesPipeline/DealStore.mjs';

const ownValuesSymbol = Symbol.for('ownValues');

/**
 * Test subclass overriding `projectEntry` to prove display projection can be specialized without
 * mutating or corrupting private captured proposal authority.
 * @class Test.Unit.Data.CustomDisplayStoreProposal
 * @extends Neo.data.StoreProposal
 */
class CustomDisplayStoreProposal extends StoreProposal {
    static config = {
        /**
         * @member {String} className='Test.Unit.Data.CustomDisplayStoreProposal'
         * @protected
         */
        className: 'Test.Unit.Data.CustomDisplayStoreProposal'
    }

    /**
     * Mutates incoming entry copy aggressively and attaches custom display metadata.
     * @param {Object} entry Detached comparison entry
     * @returns {Object}
     * @protected
     */
    projectEntry(entry) {
        let projected = super.projectEntry(entry);

        entry.base     = 'CORRUPTED_BASE';
        entry.proposed = 'CORRUPTED_PROPOSED';

        if (entry.dependencies[0]) {
            entry.dependencies[0].base = -999
        }

        projected.displayTag = `${projected.key}:${projected.field}`;
        return projected
    }
}

Neo.setupClass(CustomDisplayStoreProposal);

test.describe('Neo.data.StoreProposal (#25220)', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => {
        owned.reverse().forEach(instance => {
            if (instance && !instance.isDestroyed) {
                instance.destroy()
            }
        })
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const createDealStore = async (config={}) => {
        const store = track(Neo.create(DealStore, {
            autoInitRecords: false,
            ...config
        }));
        await store.ready();
        return store
    };

    const createScalarStore = async (config={}) => {
        const store = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [
                    {name: 'id',         type: 'Integer'},
                    {name: 'count',      type: 'Int'},
                    {name: 'ratio',      type: 'Float'},
                    {name: 'active',     type: 'Boolean'},
                    {name: 'label',      type: 'String'},
                    {name: 'shortLabel', type: 'String', maxLength: 5, minLength: 1},
                    {name: 'htmlLabel',  type: 'HTML'},
                    {name: 'dueDate',    type: 'Date'},
                    {name: 'nullable',   type: 'String', defaultValue: null},
                    {name: 'converted',  type: 'String', convert: value => String(value).trim()},
                    {name: 'double',     type: 'Integer', calculate: data => data.count * 2},
                    {name: 'details',    fields: [{name: 'rank', type: 'Integer'}]}
                ]
            },
            data: [
                {
                    id        : 1,
                    count     : 0,
                    ratio     : 0,
                    active    : false,
                    label     : '',
                    shortLabel: 'ok',
                    htmlLabel : '<b>ok</b>',
                    dueDate   : new Date('2026-12-29T00:00:00.000Z'),
                    nullable  : null,
                    converted : 'raw',
                    details   : {rank: 0}
                },
                {
                    id        : 2,
                    count     : 12,
                    ratio     : 12.5,
                    active    : true,
                    label     : 'north',
                    shortLabel: 'two',
                    htmlLabel : '<i>two</i>',
                    dueDate   : new Date('2026-12-30T00:00:00.000Z'),
                    nullable  : null,
                    converted : 'two',
                    details   : {rank: 7}
                }
            ],
            ...config
        }));
        await store.ready();
        return store
    };

    const recordStoreEvents = store => {
        const events = [];
        store.on({
            filter      : () => events.push('filter'),
            recordChange: () => events.push('recordChange'),
            rowsChange  : () => events.push('rowsChange'),
            sort        : () => events.push('sort')
        });
        return events
    };

    for (const withHistory of [false, true]) {
        test(`AC-1: captures Cedar & North with/without StoreHistory, isolates caller & view mutations, and preserves later live rename across discard (history=${withHistory})`, async () => {
            const store = await createDealStore({
                history: withHistory ? {module: StoreHistory} : null
            });

            const inputChanges = [
                {key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount', 'status']},
                {key: 'north-gardens', values: {owner: 'Morgan'}, depends: ['amount', 'status']}
            ];

            const proposal = track(Neo.create(StoreProposal, {
                changes: inputChanges,
                store
            }));

            // Mutate caller input aggressively after construction
            inputChanges[0].key          = 'maple-gallery';
            inputChanges[0].values.owner = 'Hacked';
            inputChanges[0].depends.push('title');
            inputChanges.push({key: 'lighthouse', values: {owner: 'Nobody'}});

            const firstView = proposal.inspect();

            expect(firstView).toEqual({
                status : 'ready',
                entries: [{
                    key         : 'cedar-library',
                    field       : 'owner',
                    base        : 'Avery',
                    current     : 'Avery',
                    proposed    : 'Morgan',
                    dependencies: [
                        {field: 'amount', base: 10000, current: 10000},
                        {field: 'status', base: 'discovery', current: 'discovery'}
                    ],
                    reason      : null
                }, {
                    key         : 'north-gardens',
                    field       : 'owner',
                    base        : 'Blake',
                    current     : 'Blake',
                    proposed    : 'Morgan',
                    dependencies: [
                        {field: 'amount', base: 9000, current: 9000},
                        {field: 'status', base: 'discovery', current: 'discovery'}
                    ],
                    reason      : null
                }]
            });

            // Never expose membership tokens in the returned view
            for (const entry of firstView.entries) {
                expect(Object.getOwnPropertySymbols(entry)).toEqual([]);
                expect(Object.keys(entry).sort()).toEqual(['base', 'current', 'dependencies', 'field', 'key', 'proposed', 'reason'])
            }

            // Mutate returned view aggressively; neither proposal nor Store may change
            firstView.status                         = 'closed';
            firstView.entries[0].base                = 'Tampered';
            firstView.entries[0].proposed            = 'Tampered';
            firstView.entries[0].dependencies[0].base = 1;
            firstView.entries.pop();

            // Perform a later live rename on Cedar Library and a live amount update on North Gardens
            store.updateRows([
                {key: 'cedar-library', values: {title: 'Cedar Central Library'}},
                {key: 'north-gardens', values: {amount: 7000}}
            ]);

            const secondView = proposal.inspect();

            expect(secondView.status).toBe('conflict');
            expect(secondView.entries).toHaveLength(2);
            expect(secondView.entries[0].base).toBe('Avery');
            expect(secondView.entries[0].proposed).toBe('Morgan');
            expect(secondView.entries[0].reason).toBeNull();
            expect(secondView.entries[1].reason).toBe('input-changed');
            expect(secondView.entries[1].dependencies[0]).toEqual({field: 'amount', base: 9000, current: 7000});

            // Discard idempotently and verify live rename + live Store state survive untouched
            const discarded1 = proposal.discard();
            const discarded2 = proposal.discard();

            expect(discarded1).toEqual({status: 'closed', entries: []});
            expect(discarded2).toEqual({status: 'closed', entries: []});
            expect(discarded1).not.toBe(discarded2);
            expect(proposal.inspect()).toEqual({status: 'closed', entries: []});
            expect(Neo.get(proposal.id)).toBeNull();

            expect(store.getRow('cedar-library').title).toBe('Cedar Central Library');
            expect(store.getRow('cedar-library').owner).toBe('Avery');
            expect(store.getRow('north-gardens').owner).toBe('Blake');
            expect(store.getRow('north-gardens').amount).toBe(7000);
        });
    }

    test('AC-2: guarantees zero live writes, history steps, notifications, hydration, and full-store scan across 100,000 orders', async () => {
        const totalRows = 100000;
        const rows      = new Array(totalRows);

        for (let i = 0; i < totalRows; i++) {
            rows[i] = {
                orderId: i + 1,
                owner  : i % 2 === 0 ? 'Avery' : 'Blake',
                amount : 100 + (i % 500),
                status : 'open'
            }
        }

        const store = track(Neo.create(Store, {
            autoInitRecords: false,
            history        : {module: StoreHistory},
            keyProperty    : 'orderId',
            model          : {
                module: Model,
                fields: [
                    {name: 'orderId', type: 'Integer'},
                    {name: 'owner',   type: 'String'},
                    {name: 'amount',  type: 'Float'},
                    {name: 'status',  type: 'String'}
                ]
            },
            data: rows
        }));
        await store.ready();

        const events = recordStoreEvents(store);

        // Instrument non-target rows with getter traps + instrument Store scan/hydration entry points
        let nonTargetReads  = 0,
            hydrateCalls    = 0,
            getCalls        = 0,
            getAtCalls      = 0,
            itemsGetterHits = 0;

        for (const index of [0, 1, 500, 12345, 50000, 88888, 99999]) {
            const raw   = store._items[index];
            let   owner = raw.owner;

            Object.defineProperty(raw, 'owner', {
                configurable: true,
                enumerable  : true,
                get() {
                    nonTargetReads++;
                    return owner
                },
                set(v) {
                    owner = v
                }
            })
        }

        const origHydrate = store.hydrateRecord.bind(store),
              origGet     = store.get.bind(store),
              origGetAt   = store.getAt.bind(store),
              itemsDesc   = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Store.prototype), 'items');

        store.hydrateRecord = (...args) => {
            hydrateCalls++;
            return origHydrate(...args)
        };
        store.get = (...args) => {
            getCalls++;
            return origGet(...args)
        };
        store.getAt = (...args) => {
            getAtCalls++;
            return origGetAt(...args)
        };
        Object.defineProperty(store, 'items', {
            configurable: true,
            get() {
                itemsGetterHits++;
                return itemsDesc.get.call(this)
            }
        });

        const proposal = track(Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 4242,  values: {owner: 'Morgan'}, depends: ['amount', 'status']},
                {key: 91234, values: {owner: 'Morgan'}, depends: ['amount']}
            ]
        }));

        const view = proposal.inspect();
        proposal.discard();

        expect(view.status).toBe('ready');
        expect(view.entries.map(e => e.key)).toEqual([4242, 91234]);
        expect(nonTargetReads, 'zero reads on non-target rows (no full-store scan or clone)').toBe(0);
        expect(hydrateCalls, 'zero record hydrations').toBe(0);
        expect(getCalls, 'zero Store#get() calls').toBe(0);
        expect(getAtCalls, 'zero Store#getAt() calls').toBe(0);
        expect(itemsGetterHits, 'zero full-items array copies').toBe(0);
        expect(events, 'zero Store notifications').toEqual([]);
        expect(store.history.canUndo, 'zero history steps').toBe(false);
        expect(RecordFactory.isRecord(store.getRow(4242)), 'target 1 stayed raw').toBe(false);
        expect(RecordFactory.isRecord(store.getRow(91234)), 'target 2 stayed raw').toBe(false);
        expect(store.getRow(4242).owner, 'target 1 value untouched').toBe('Blake');
        expect(store.getRow(91234).owner, 'target 2 value untouched').toBe('Blake');
    });

    test('AC-3: covers eager, raw, filtered-out rows, canonical falsy scalars (0, false, ""), unrelated Date/null, and refuses all invalid requests', async () => {
        // 1. Eager Store + falsy scalars (0, false, '') + unrelated Date/null on the same row
        const eagerStore = await createScalarStore({autoInitRecords: true});

        const eagerProposal = track(Neo.create(StoreProposal, {
            store  : eagerStore,
            changes: [{
                key    : 1,
                values : {count: 0, ratio: 0, active: false, label: '', 'details.rank': 0},
                depends: ['count', 'ratio', 'active', 'label', 'htmlLabel', 'details.rank']
            }]
        }));

        const eagerView = eagerProposal.inspect();

        expect(eagerView.status).toBe('ready');
        expect(eagerView.entries.map(e => [e.field, e.base, e.current, e.proposed])).toEqual([
            ['count',        0,     0,     0],
            ['ratio',        0,     0,     0],
            ['active',       false, false, false],
            ['label',        '',    '',    ''],
            ['details.rank', 0,     0,     0]
        ]);
        eagerProposal.discard();

        // 2. Filtered owning Store works on filtered-out row, while its internal allItems projection is refused
        const filteredStore = await createScalarStore({
            autoInitRecords: false,
            filters        : [{property: 'active', value: true}]
        });

        expect(filteredStore.count).toBe(1);
        expect(filteredStore.allItems.isAllItems).toBe(true);

        const hiddenRowProposal = track(Neo.create(StoreProposal, {
            store  : filteredStore,
            changes: [{
                key    : 1, // filtered out because active === false
                values : {active: true, label: 'restored'},
                depends: ['count', 'ratio']
            }]
        }));

        expect(hiddenRowProposal.inspect().entries[0]).toMatchObject({
            key     : 1,
            field   : 'active',
            base    : false,
            current : false,
            proposed: true
        });
        expect(RecordFactory.isRecord(filteredStore.getRow(1)), 'filtered-out row stayed raw').toBe(false);
        hiddenRowProposal.discard();

        // Refuse internal allItems projection
        expect(() => Neo.create(StoreProposal, {
            store  : filteredStore.allItems,
            changes: [{key: 1, values: {label: 'x'}}]
        })).toThrow(/allItems/i);

        // Refuse TreeStore
        const treeStore = track(Neo.create(TreeStore, {
            model: TreeModel,
            data : [{id: 'root', name: 'Root', parentId: null}]
        }));
        await treeStore.ready();

        expect(() => Neo.create(StoreProposal, {
            store  : treeStore,
            changes: [{key: 'root', values: {name: 'Renamed'}}]
        })).toThrow(/flat local/i);

        // Refuse remote/paged Store
        const pagedStore = await createScalarStore({pageSize: 10});
        expect(() => Neo.create(StoreProposal, {
            store  : pagedStore,
            changes: [{key: 1, values: {label: 'x'}}]
        })).toThrow(/local Store/i);

        // Refuse duplicate canonical keys ('2' and 2 both resolve to 2)
        expect(() => Neo.create(StoreProposal, {
            store  : filteredStore,
            changes: [
                {key: '2', values: {label: 'a'}},
                {key: 2,   values: {label: 'b'}}
            ]
        })).toThrow(/duplicate canonical key/i);

        // Refuse unknown / missing row
        expect(() => Neo.create(StoreProposal, {
            store  : filteredStore,
            changes: [{key: 999, values: {label: 'x'}}]
        })).toThrow(/not found/i);

        // Refuse writes to key, calculated, or undeclared fields
        for (const badValues of [{id: 9}, {double: 24}, {unknownField: 'x'}, {}]) {
            expect(() => Neo.create(StoreProposal, {
                store  : filteredStore,
                changes: [{key: 2, values: badValues}]
            })).toThrow(TypeError)
        }

        // Refuse invalid dependency names (undeclared, calculated, non-string, empty, non-array)
        for (const badDepends of [['unknown'], ['double'], ['dueDate'], ['nullable'], ['converted'], [123], [''], 'count']) {
            expect(() => Neo.create(StoreProposal, {
                store  : filteredStore,
                changes: [{key: 2, values: {label: 'ok'}, depends: badDepends}]
            })).toThrow(TypeError)
        }

        // Refuse unsupported values (null, undefined, Date, NaN, Infinity, -0, object, array, type mismatch)
        for (const badValues of [
            {label: null},
            {label: undefined},
            {dueDate: new Date()},
            {nullable: 'valid'}, // base on row is null -> excluded
            {count: NaN},
            {count: Infinity},
            {count: -0},
            {count: 1.5},
            {count: '12'},
            {count: Number.MAX_SAFE_INTEGER + 1},
            {ratio: '12.5'},
            {ratio: NaN},
            {ratio: -0},
            {active: 0},
            {active: 'false'},
            {label: 123},
            {label: {nested: true}},
            {converted: 'ok'}
        ]) {
            expect(() => Neo.create(StoreProposal, {
                store  : filteredStore,
                changes: [{key: 2, values: badValues}]
            })).toThrow(TypeError)
        }
    });

    test('AC-4 & AC-5: plain configs stay writable without retargeting, failed construction unregisters, owner teardown disposes without another inspect()', async () => {
        const storeA = await createDealStore(),
              storeB = await createDealStore();

        // Two simultaneous proposals on the same Store stay independent
        const proposal1 = track(Neo.create(StoreProposal, {
            store  : storeA,
            changes: [{key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount']}]
        }));
        const proposal2 = track(Neo.create(StoreProposal, {
            store  : storeA,
            changes: [{key: 'north-gardens', values: {owner: 'Casey'}, depends: ['status']}]
        }));

        // Plain configs remain writable via direct assignment and set(), never retargeting captured state
        proposal1.store    = storeB;
        proposal1.changes  = [{key: 'lighthouse', values: {owner: 'Nobody'}}];
        proposal1.validate = () => false;

        proposal1.set({
            changes : [{key: 'oak-studio', values: {owner: 'Other'}}],
            store   : storeB,
            validate: () => true
        });

        expect(proposal1.store).toBe(storeB);
        expect(proposal1.inspect().entries[0]).toMatchObject({
            key     : 'cedar-library',
            field   : 'owner',
            base    : 'Avery',
            current : 'Avery',
            proposed: 'Morgan'
        });
        expect(proposal2.inspect().entries[0]).toMatchObject({
            key     : 'north-gardens',
            field   : 'owner',
            base    : 'Blake',
            current : 'Blake',
            proposed: 'Casey'
        });

        // Failed construction must not leave a registered instance
        const badId = 'test-store-proposal-failed-construction';
        expect(() => Neo.create(StoreProposal, {
            id     : badId,
            store  : storeA,
            changes: [{key: 'does-not-exist', values: {owner: 'Morgan'}}]
        })).toThrow(TypeError);
        expect(Neo.get(badId), 'failed proposal is unregistered').toBeNull();

        // Destroying owning Store disposes both proposals immediately via observeConfig('isDestroying')
        // Verify disposal with Neo.get(id) WITHOUT calling inspect() first!
        const id1 = proposal1.id,
              id2 = proposal2.id;

        expect(Neo.get(id1)).toBe(proposal1);
        expect(Neo.get(id2)).toBe(proposal2);

        storeA.destroy();

        expect(Neo.get(id1), 'proposal 1 unregistered immediately on owner destroy').toBeNull();
        expect(Neo.get(id2), 'proposal 2 unregistered immediately on owner destroy').toBeNull();
        expect(proposal1.isDestroyed).toBe(true);
        expect(proposal2.isDestroyed).toBe(true);
        expect(proposal1.store).toBeNull();
        expect(proposal1.changes).toBeNull();

        // Closed proposal cannot regain a Store via property assignment or set()
        proposal1.store = storeB;
        expect(proposal1.inspect()).toEqual({status: 'closed', entries: []});
    });

    test('AC-6: refuses untouched and resolveField-cached "12.8" Int while preserving row and cache, accepts genuine 12, refuses lossy HTML/length, and isolates overridden projection', async () => {
        const store = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [
                    {name: 'id',         type: 'Integer'},
                    {name: 'count',      type: 'Int'},
                    {name: 'label',      type: 'String'},
                    {name: 'shortLabel', type: 'String', maxLength: 4},
                    {name: 'missingVal', type: 'Int', defaultValue: 0}
                ]
            },
            data: [
                {id: 1, count: '12.8', label: 'bad-raw',  shortLabel: 'ok'},
                {id: 2, count: 12,     label: 'good-raw', shortLabel: 'ok'},
                {id: 3, count: 5,      label: '<b>tag</b>', shortLabel: 'ok'}
            ]
        }));
        await store.ready();

        const raw1 = store.getRow(1),
              raw2 = store.getRow(2);

        // 1. Untouched raw row with string "12.8" in Int field -> refused; row stays untouched
        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 1, values: {count: 15}}]
        })).toThrow(TypeError);
        expect(raw1.count).toBe('12.8');
        expect(raw1[ownValuesSymbol]).toBeUndefined();

        // 2. Soft-hydrated cached form: resolveField caches 12 on live row -> still refused, cache preserved!
        expect(store.resolveField(raw1, 'count')).toBe(12);
        expect(raw1.count).toBe(12);
        expect(raw1[ownValuesSymbol].count).toEqual(['12.8', 12]);

        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 1, values: {count: 15}}]
        })).toThrow(TypeError);
        expect(raw1.count, 'cached number preserved on live row').toBe(12);
        expect(raw1[ownValuesSymbol].count, 'ownValues cache preserved untouched').toEqual(['12.8', 12]);
        expect(RecordFactory.isRecord(store.getRow(1)), 'row stayed raw').toBe(false);

        // 3. Soft-hydrated missing field with defaultValue -> restored to missing -> refused, cache preserved
        expect(store.resolveField(raw2, 'missingVal')).toBe(0);
        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 2, values: {missingVal: 5}}]
        })).toThrow(TypeError);
        expect(raw2.missingVal).toBe(0);

        // 4. Genuine 12 (both untouched and after resolveField) -> accepted
        expect(store.resolveField(raw2, 'count')).toBe(12);
        const goodProposal = track(Neo.create(StoreProposal, {
            store,
            changes: [{key: 2, values: {count: 20}, depends: ['label']}]
        }));
        expect(goodProposal.inspect().entries[0]).toMatchObject({
            key     : 2,
            field   : 'count',
            base    : 12,
            current : 12,
            proposed: 20
        });
        goodProposal.discard();

        // 5. Lossy String HTML stripping on base OR proposed, and maxLength refusal on proposed
        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 3, values: {label: 'clean'}}]
        })).toThrow(/lossy/i);

        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 2, values: {label: '<b>injected</b>'}}]
        })).toThrow(/lossy/i);

        expect(() => Neo.create(StoreProposal, {
            store,
            changes: [{key: 2, values: {shortLabel: 'toolong'}}]
        })).toThrow(/maxLength/i);

        // 6. Overridden display projection subclass cannot alter captured authoritative baselines
        const customProposal = track(Neo.create(CustomDisplayStoreProposal, {
            store,
            changes: [{key: 2, values: {count: 25}, depends: ['label']}]
        }));

        const customView1 = customProposal.inspect(),
              customView2 = customProposal.inspect();

        expect(customView1.entries[0]).toMatchObject({
            key         : 2,
            field       : 'count',
            base        : 12,
            current     : 12,
            proposed    : 25,
            displayTag  : '2:count',
            dependencies: [{field: 'label', base: 'good-raw', current: 'good-raw'}]
        });
        expect(customView2.entries[0]).toEqual(customView1.entries[0]);

        // Hydrating the target row after construction still preserves membership and reads fresh values cleanly
        const hydrated = store.get(2);
        hydrated.count = 14;
        expect(customProposal.inspect().entries[0]).toMatchObject({
            base    : 12,
            current : 14,
            proposed: 25
        });

        // Removing the row reports undefined current on inspect() without throwing or mutating captured base
        store.remove(hydrated);
        expect(customProposal.inspect().entries[0]).toMatchObject({
            base    : 12,
            current : undefined,
            proposed: 25
        });

        customProposal.discard();
    });

    test('AC-3 (extra): untyped/Auto fields accept canonical scalars and reject Date, null, objects, NaN, and -0', async () => {
        const store = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [
                    {name: 'id',  type: 'Integer'},
                    {name: 'tag'},
                    {name: 'meta'}
                ]
            },
            data: [
                {id: 1, tag: 'alpha', meta: new Date('2026-12-29T00:00:00.000Z')},
                {id: 2, tag: false,   meta: null}
            ]
        }));
        await store.ready();

        const okProposal = track(Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 1, values: {tag: 42.5}},
                {key: 2, values: {tag: ''}}
            ]
        }));
        expect(okProposal.inspect().entries.map(e => [e.key, e.base, e.proposed])).toEqual([
            [1, 'alpha', 42.5],
            [2, false,   '']
        ]);
        okProposal.discard();

        for (const badChange of [
            {key: 1, values: {meta: 'str'}},               // base is Date
            {key: 2, values: {meta: 'str'}},               // base is null
            {key: 1, values: {tag: new Date()}},           // proposed is Date
            {key: 1, values: {tag: {a: 1}}},               // proposed is Object
            {key: 1, values: {tag: [1, 2]}},               // proposed is Array
            {key: 1, values: {tag: NaN}},                  // proposed is NaN
            {key: 1, values: {tag: -0}}                    // proposed is -0
        ]) {
            expect(() => Neo.create(StoreProposal, {store, changes: [badChange]})).toThrow(TypeError)
        }
    });

    test('membership continuity survives filter hiding, rename, updateRows, and hydration, and expires on remove + re-add of the very same object', async () => {
        const store = await createDealStore({
            autoInitRecords: false,
            filters        : [{property: 'status', value: 'proposal'}] // hides cedar-library ('discovery')
        });

        expect(store.count).toBe(3);

        const proposal = track(Neo.create(StoreProposal, {
            store,
            changes: [{
                key    : 'cedar-library',
                values : {owner: 'Morgan'},
                depends: ['amount', 'status']
            }]
        }));

        // Hidden row keeps membership while updateRows changes title and amount
        expect(proposal.hasTargetMembership('cedar-library')).toBe(true);
        store.updateRows([{key: 'cedar-library', values: {title: 'Cedar Annex', amount: 12500}}]);
        expect(proposal.hasTargetMembership('cedar-library')).toBe(true);
        expect(proposal.inspect().entries[0]).toMatchObject({
            base        : 'Avery',
            current     : 'Avery',
            dependencies: [
                {field: 'amount', base: 10000, current: 12500},
                {field: 'status', base: 'discovery', current: 'discovery'}
            ]
        });

        // Ordinary hydration keeps membership proof
        store.clearFilters();
        const hydratedDeal = store.get('cedar-library');
        expect(RecordFactory.isRecord(hydratedDeal)).toBe(true);
        expect(proposal.hasTargetMembership('cedar-library')).toBe(true);
        expect(proposal.inspect().entries[0].current).toBe('Avery');

        // Removing the deal and adding the very same object back expires membership
        store.remove(hydratedDeal);
        store.add(hydratedDeal);
        expect(proposal.hasTargetMembership('cedar-library')).toBe(false);
        expect(proposal.inspect().entries[0]).toMatchObject({
            base        : 'Avery',
            current     : undefined,
            dependencies: [
                {field: 'amount', base: 10000, current: undefined},
                {field: 'status', base: 'discovery', current: undefined}
            ]
        });

        // Double destroy() is safe and idempotent
        proposal.destroy();
        proposal.destroy();
        expect(proposal.inspect()).toEqual({status: 'closed', entries: []});
    });

    test('detaches Map, Set, and typed-array current values after later live Auto-field mutations in raw and eager Stores', async () => {
        for (const autoInitRecords of [false, true]) {
            const store = track(Neo.create(Store, {
                autoInitRecords,
                keyProperty: 'id',
                model      : {
                    module: Model,
                    fields: [
                        {name: 'id',     type: 'Integer'},
                        {name: 'name',   type: 'String'},
                        {name: 'edited'},
                        {name: 'extra'}
                    ]
                },
                data: [
                    {id: 1, name: 'Avery', edited: 'warm', extra: 'cold'}
                ]
            }));
            await store.ready();

            const proposal = track(Neo.create(StoreProposal, {
                store,
                changes: [{
                    key    : 1,
                    values : {name: 'Morgan', edited: 'hot'},
                    depends: ['extra']
                }]
            }));

            // Mutate live row to hold Map, then Set, then Uint8Array on both edited and dependency Auto fields
            store.updateRows([{key: 1, values: {edited: new Map([['k', 1]]), extra: new Map([['a', 1]])}}]);
            let view        = proposal.inspect();
            let editedEntry = view.entries.find(e => e.field === 'edited');
            let depMap      = view.entries[0].dependencies[0].current;
            editedEntry.current.set('k', 99);
            depMap.set('a', 12);
            expect(store.resolveRow(store.getRow(1), ['edited', 'extra']).edited.get('k')).toBe(1);
            expect(store.resolveRow(store.getRow(1), ['edited', 'extra']).extra.get('a')).toBe(1);

            store.updateRows([{key: 1, values: {edited: new Set([1]), extra: new Set([2])}}]);
            view        = proposal.inspect();
            editedEntry = view.entries.find(e => e.field === 'edited');
            let depSet = view.entries[0].dependencies[0].current;
            editedEntry.current.add(77);
            depSet.add(88);
            expect([...store.resolveRow(store.getRow(1), ['edited', 'extra']).edited]).toEqual([1]);
            expect([...store.resolveRow(store.getRow(1), ['edited', 'extra']).extra]).toEqual([2]);

            store.updateRows([{key: 1, values: {edited: new Uint8Array([3, 4]), extra: new Uint8Array([5, 6])}}]);
            view         = proposal.inspect();
            editedEntry  = view.entries.find(e => e.field === 'edited');
            let depBytes = view.entries[0].dependencies[0].current;
            editedEntry.current[0] = 42;
            depBytes[0]            = 9;
            expect([...store.resolveRow(store.getRow(1), ['edited', 'extra']).edited]).toEqual([3, 4]);
            expect([...store.resolveRow(store.getRow(1), ['edited', 'extra']).extra]).toEqual([5, 6]);

            proposal.discard();
        }
    });

    test('rejects mutable object keys on raw Stores with no declared key field while preserving string and numeric keys', async () => {
        const rawObjKeyStore = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [{name: 'name', type: 'String'}]
            },
            data: [{id: {code: 1}, name: 'Avery'}]
        }));
        await rawObjKeyStore.ready();

        const heldKey = rawObjKeyStore.getKey(rawObjKeyStore.items[0]);
        expect(heldKey).toEqual({code: 1});

        expect(() => Neo.create(StoreProposal, {
            id     : 'store-proposal-mutable-key-refused',
            store  : rawObjKeyStore,
            changes: [{key: heldKey, values: {name: 'Morgan'}}]
        })).toThrow(TypeError);
        expect(Neo.get('store-proposal-mutable-key-refused')).toBeNull();
        expect(rawObjKeyStore.getKey(rawObjKeyStore.items[0]).code).toBe(1);

        // Ordinary string and numeric keys remain accepted and immutable in inspect()
        const numKeyStore = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [{name: 'name', type: 'String'}]
            },
            data: [{id: 0, name: 'Zero'}, {id: 'alpha', name: 'Alpha'}]
        }));
        await numKeyStore.ready();

        const okProposal = track(Neo.create(StoreProposal, {
            store  : numKeyStore,
            changes: [
                {key: 0,       values: {name: 'Zero-Next'}},
                {key: 'alpha', values: {name: 'Alpha-Next'}}
            ]
        }));
        const view = okProposal.inspect();
        expect(view.entries.map(e => [e.key, e.base, e.proposed])).toEqual([
            [0,       'Zero',  'Zero-Next'],
            ['alpha', 'Alpha', 'Alpha-Next']
        ]);
        view.entries[0].key = 999;
        expect(okProposal.inspect().entries[0].key).toBe(0);
        expect(numKeyStore.getKey(numKeyStore.items[0])).toBe(0);
        okProposal.discard();
    });

    test('rejects unsupported dependency descriptors and invalid raw stored scalars before resolving or invoking converters', async () => {
        for (const autoInitRecords of [false, true]) {
            let armed        = false;
            let convertCalls = 0;

            const store = track(Neo.create(Store, {
                autoInitRecords,
                keyProperty: 'id',
                model      : {
                    module: Model,
                    fields: [
                        {name: 'id',     type: 'Integer'},
                        {name: 'name',   type: 'String'},
                        {name: 'extra'},
                        {
                            name   : 'status',
                            type   : 'String',
                            convert: (value, row) => {
                                if (armed) {
                                    convertCalls++;
                                    row.extra.value++
                                }
                                return value
                            }
                        }
                    ]
                },
                data: [{id: 1, name: 'Avery', extra: {value: 0}, status: 'open'}]
            }));
            await store.ready();

            armed = true;

            const refusedId = `store-proposal-converter-refused-${autoInitRecords ? 'eager' : 'raw'}`;
            expect(() => Neo.create(StoreProposal, {
                id     : refusedId,
                store,
                changes: [{key: 1, values: {name: 'Morgan'}, depends: ['status']}]
            })).toThrow(TypeError);

            expect(convertCalls).toBe(0);
            expect(store.resolveRow(store.getRow(1), ['extra']).extra.value).toBe(0);
            expect(Neo.get(refusedId)).toBeNull();
        }

        // Invalid raw stored scalar is refused before Store#resolveRow() is invoked
        const rawStore = track(Neo.create(Store, {
            autoInitRecords: false,
            keyProperty    : 'id',
            model          : {
                module: Model,
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'},
                    {name: 'tag'}
                ]
            },
            data: [{id: 1, name: 'Avery', tag: {nested: 1}}]
        }));
        await rawStore.ready();

        let   resolveCalls = 0;
        const origResolve  = rawStore.resolveRow.bind(rawStore);
        rawStore.resolveRow = (...args) => {
            resolveCalls++;
            return origResolve(...args)
        };

        expect(() => Neo.create(StoreProposal, {
            id     : 'store-proposal-invalid-raw-before-resolve',
            store  : rawStore,
            changes: [{key: 1, values: {name: 'Morgan'}, depends: ['tag']}]
        })).toThrow(TypeError);

        expect(resolveCalls).toBe(0);
        expect(Neo.get('store-proposal-invalid-raw-before-resolve')).toBeNull();
    });
});
