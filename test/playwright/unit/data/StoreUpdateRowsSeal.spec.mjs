/**
 * @file test/playwright/unit/data/StoreUpdateRowsSeal.spec.mjs
 * @summary Verifies atomic `{seal}` support on `Neo.data.Store#updateRows`, nested shared-`History`
 * rollback, empty sealed batches, strict all-keys validation, re-entrant and mutual-exclusion guards,
 * warm identity retention, converter parity through first hydration, and sparse/broad lazy controls.
 *
 * @see Neo.data.Store#updateRows
 * @see Neo.data.StoreSeal
 * @see Neo.data.History
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreUpdateRowsSealTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

test.describe('Store#updateRows atomic {seal} and nested History rollback', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(instance => !instance.isDestroyed && instance.destroy())
    });

    const createStore = async (config={}, StoreClass=Store) => {
        const store = Neo.create(StoreClass, {
            autoInitRecords: false,
            model          : {
                module: Model,
                fields: [
                    {name: 'id',        type: 'Integer'},
                    {name: 'score',     type: 'Integer'},
                    {name: 'active',    type: 'Boolean'},
                    {name: 'double',    type: 'Integer', calculate: data => data.score * 2},
                    {name: 'ms',        convert: value => value * 1000},
                    {name: 'startDate', type: 'Date'},
                    {name: 'details',   fields: [{name: 'rank', type: 'Integer'}]}
                ]
            },
            data: Array.from({length: 5}, (_, index) => ({
                active   : index % 2 === 0,
                details  : {rank: index + 1},
                id       : index + 1,
                ms       : index + 1,
                score    : index + 1,
                startDate: `2026-01-0${index + 1}T00:00:00.000Z`
            })),
            ...config
        });

        owned.push(store);
        await store.ready();
        return store
    };

    const hydratedCount = store => (store.allItems || store)._items.filter(item => RecordFactory.isRecord(item)).length;

    const recordStoreEvents = store => {
        const events = [];

        store.on({
            filter      : () => events.push(['filter']),
            recordChange: data => events.push(['record', data.record.id, data.isBatch, data.origin, store.isUpdatingRows]),
            rowsChange  : data => events.push(['rows', [...data.keys], data.origin, store.isUpdatingRows]),
            sort        : () => events.push(['sort'])
        });

        return events
    };

    test('positive control: sibling reads written warm and raw rows inside seal and commits cleanly', async () => {
        const store   = await createStore({history: {module: StoreHistory}}),
              sibling = await createStore({data: [{id: 10, score: 10, active: true, ms: 1, details: {rank: 1}}]}),
              warm1   = store.get(1),
              events  = recordStoreEvents(store),
              seen    = [];

        const result = store.updateRows([
            {key: 1, values: {score: 100}},
            {key: 2, values: {score: 200}}
        ], {
            seal: rows => {
                seen.push({
                    isUpdatingRows: store.isUpdatingRows,
                    keys          : rows.map(row => row.key),
                    rawScore      : store.getRow(2).score,
                    warmScore     : store.getRow(1).score
                });
                sibling.updateRows([{key: 10, values: {score: 300}}])
            }
        });

        expect(result).toEqual({errors: [], missing: []});
        expect(seen).toEqual([{
            isUpdatingRows: true,
            keys          : [1, 2],
            rawScore      : 200,
            warmScore     : 100
        }]);
        expect(sibling.getRow(10).score).toBe(300);
        expect(warm1.score).toBe(100);
        expect(store.getRow(2).score).toBe(200);
        expect(RecordFactory.isRecord(store.getRow(2))).toBe(false);
        expect(events).toEqual([
            ['record', 1, true, 'local', true],
            ['rows', [1, 2], 'local', false]
        ]);
        expect(store.history.sequence).toBe(1);
        expect(store.history.canUndo).toBe(true);

        expect(store.history.undo()).toEqual({status: 'committed'});
        expect([warm1.score, store.getRow(2).score]).toEqual([1, 2]);
        expect(store.history.redo()).toEqual({status: 'committed'});
        expect([warm1.score, store.getRow(2).score]).toEqual([100, 200])
    });

    test('nested multi-store sealed chain commits on success and rolls back all stores on inner throw', async () => {
        const storeA = await createStore({history: {module: StoreHistory}}),
              storeB = await createStore({history: {module: StoreHistory}}),
              storeC = await createStore({history: {module: StoreHistory}}),
              warmA  = storeA.get(1),
              warmB  = storeB.get(1),
              warmC  = storeC.get(1),
              events = [recordStoreEvents(storeA), recordStoreEvents(storeB), recordStoreEvents(storeC)];

        expect(() => storeA.updateRows([{key: 1, values: {score: 11}}, {key: 2, values: {score: 22}}], {
            seal: () => storeB.updateRows([{key: 1, values: {score: 33}}, {key: 2, values: {score: 44}}], {
                seal: () => storeC.updateRows([{key: 1, values: {score: 55}}, {key: 999, values: {score: 66}}], {
                    seal: () => {}
                })
            })
        })).toThrow(/target row not found: 999/);

        expect([warmA.score, storeA.getRow(2).score]).toEqual([1, 2]);
        expect([warmB.score, storeB.getRow(2).score]).toEqual([1, 2]);
        expect([warmC.score, storeC.getRow(2).score]).toEqual([1, 2]);
        expect(events).toEqual([[], [], []]);
        expect([storeA.history.sequence, storeB.history.sequence, storeC.history.sequence]).toEqual([0, 0, 0]);

        storeA.updateRows([{key: 1, values: {score: 11}}, {key: 2, values: {score: 22}}], {
            seal: () => storeB.updateRows([{key: 1, values: {score: 33}}, {key: 2, values: {score: 44}}], {
                seal: () => storeC.updateRows([{key: 1, values: {score: 55}}, {key: 2, values: {score: 66}}], {
                    seal: () => {}
                })
            })
        });

        expect([warmA.score, storeA.getRow(2).score]).toEqual([11, 22]);
        expect([warmB.score, storeB.getRow(2).score]).toEqual([33, 44]);
        expect([warmC.score, storeC.getRow(2).score]).toEqual([55, 66]);
        expect([storeA.history.sequence, storeB.history.sequence, storeC.history.sequence]).toEqual([1, 1, 1])
    });

    test('1-arg writeRows subclass override keeps seal contract, hides post-super derived state, and broken override fails closed', async () => {
        class DerivedAfterSuperStore extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreUpdateRowsSeal.DerivedAfterSuperStore'
            }

            argCount = 0

            writeRows(rows) {
                this.argCount = arguments.length;
                let errors  = super.writeRows(rows),
                    summary = this.getRow(5);

                summary.score = this.getRow(1).score + this.getRow(2).score;
                rows.push({item: summary, key: 5, values: {score: summary.score}});
                return errors
            }
        }

        DerivedAfterSuperStore = Neo.setupClass(DerivedAfterSuperStore);

        const derivedStore = await createStore({history: {module: StoreHistory}}, DerivedAfterSuperStore),
              events       = recordStoreEvents(derivedStore);
        let   seenInSeal = null;

        derivedStore.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}], {
            seal: rows => {
                seenInSeal = {
                    keys        : rows.map(row => row.key),
                    summaryScore: derivedStore.getRow(5).score
                }
            }
        });

        expect(derivedStore.argCount).toBe(1);
        expect(seenInSeal, 'seal runs before post-super derived rows').toEqual({
            keys        : [1, 2],
            summaryScore: 5
        });
        expect(derivedStore.getRow(5).score).toBe(30);
        expect(events).toEqual([['rows', [1, 2, 5], 'local', false]]);

        class BrokenWriteRowsStore extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreUpdateRowsSeal.BrokenWriteRowsStore'
            }

            writeRows() {
                return []
            }
        }

        BrokenWriteRowsStore = Neo.setupClass(BrokenWriteRowsStore);

        const brokenStore  = await createStore({history: {module: StoreHistory}}, BrokenWriteRowsStore),
              brokenEvents = recordStoreEvents(brokenStore),
              deltas       = [];
        let   sealCalled = false;

        brokenStore.registerDeltaObserver(delta => deltas.push(delta));

        expect(() => brokenStore.updateRows([{key: 1, values: {score: 10}}], {
            seal: () => {
                sealCalled = true
            }
        })).toThrow(/without consuming updateRows seal/);

        expect(sealCalled).toBe(false);
        expect(brokenEvents).toEqual([]);
        expect(deltas).toEqual([]);
        expect(brokenStore.history.admitting).toBe(false);
        expect(brokenStore.history.sequence).toBe(0);
        expect(brokenStore.hasPendingRowSeal()).toBe(false)
    });

    test('validates seal options, enforces strict all-keys validation, preserves unsealed missing behavior, and shares helper with updateRowsReviewed', async () => {
        const store  = await createStore({history: {module: StoreHistory}}),
              warm1  = store.get(1),
              events = recordStoreEvents(store);
        let   calls = 0;

        for (const badOptions of ['bad', 42, [], {seal: null}, {seal: 123}, {seal: {}}, {seal: async () => { calls++ }}]) {
            expect(() => store.updateRows([{key: 1, values: {score: 10}}], badOptions)).toThrow(TypeError)
        }

        expect(calls).toBe(0);
        expect(warm1.score).toBe(1);
        expect(events).toEqual([]);

        // Missing key throws before any write or seal call
        expect(() => store.updateRows([
            {key: 1, values: {score: 10}},
            {key: 999, values: {score: 20}}
        ], {
            seal: () => {
                calls++
            }
        })).toThrow(/target row not found: 999/);

        expect(calls).toBe(0);
        expect(warm1.score).toBe(1);
        expect(events).toEqual([]);
        expect(store.history.sequence).toBe(0);

        // Unsealed updateRows keeps partial {errors, missing} behavior (including options: undefined / {})
        expect(store.updateRows([{key: 999, values: {score: 20}}, {key: 1, values: {score: 11}}], {})).toEqual({
            errors : [],
            missing: [999]
        });
        expect(warm1.score).toBe(11);

        // Shared all-keys validation helper is reused by BOTH updateRows({seal}) and updateRowsReviewed
        let   helperCalls = 0;
        const origAssert  = store.assertAllRowKeys;

        store.assertAllRowKeys = function(...args) {
            helperCalls++;
            return origAssert.apply(this, args)
        };

        try {
            expect(() => store.updateRows([{key: 999, values: {score: 1}}], {seal: () => {}})).toThrow();
            expect(helperCalls).toBe(1);

            expect(() => store.updateRowsReviewed([{key: 999, values: {score: 1}}], {})).toThrow(/target row is missing/);
            expect(helperCalls).toBe(2);

            expect(() => store.updateRowsReviewed([], {})).toThrow(/target row is missing/);
            expect(helperCalls).toBe(3)
        } finally {
            store.assertAllRowKeys = origAssert
        }
    });

    test('local admission throw prevents seal execution with zero sibling mutations, notifications, or history steps', async () => {
        const ThrowingModel = Neo.setupClass(class extends Model {
            static config = {
                className: 'Test.Unit.Data.StoreUpdateRowsSeal.ThrowingModel',
                fields   : [
                    {name: 'id',    type: 'Integer'},
                    {name: 'score', type: 'Integer'},
                    {name: 'grade', convert: value => {
                        if (value === 'bad') {
                            throw new Error('converter boom')
                        }
                        return value
                    }}
                ]
            }
        });

        const store = await createStore({
                  data   : [{grade: 'A', id: 1, score: 1}, {grade: 'A', id: 2, score: 2}, {grade: 'A', id: 3, score: 3}],
                  history: {module: StoreHistory},
                  model  : ThrowingModel
              }),
              sibling = await createStore(),
              warm1   = store.get(1),
              events  = recordStoreEvents(store),
              deltas  = [];
        let   seals = 0;

        store.registerDeltaObserver(delta => deltas.push(delta));

        // 1. Hydrated record converter throw
        expect(() => store.updateRows([
            {key: 1, values: {grade: 'bad', score: 10}},
            {key: 2, values: {score: 20}}
        ], {
            seal: () => {
                seals++;
                sibling.updateRows([{key: 1, values: {score: 99}}])
            }
        })).toThrow('converter boom');

        expect([seals, sibling.getRow(1).score, warm1.score, store.getRow(2).score]).toEqual([0, 1, 1, 2]);
        expect(events).toEqual([]);
        expect(deltas).toEqual([]);
        expect(store.history.sequence).toBe(0);

        // 2. Raw row prepareRawRow throw (frozen raw row)
        Object.freeze(store.getRow(3));

        expect(() => store.updateRows([
            {key: 1, values: {score: 10}},
            {key: 2, values: {score: 20}},
            {key: 3, values: {score: 30}}
        ], {
            seal: () => {
                seals++;
                sibling.updateRows([{key: 1, values: {score: 99}}])
            }
        })).toThrow();

        expect([seals, sibling.getRow(1).score, warm1.score, store.getRow(2).score, store.getRow(3).score]).toEqual([0, 1, 1, 2, 3]);
        expect(events).toEqual([]);
        expect(deltas).toEqual([]);
        expect(store.history.sequence).toBe(0);

        // 3. History recordBatch / bindMemberships throw inside admitRowBatch
        const origBind = store.history.bindMemberships;

        store.history.bindMemberships = () => {
            throw new Error('history admission boom')
        };

        try {
            expect(() => store.updateRows([
                {key: 1, values: {score: 10}},
                {key: 2, values: {score: 20}}
            ], {
                seal: () => {
                    seals++;
                    sibling.updateRows([{key: 1, values: {score: 99}}])
                }
            })).toThrow('history admission boom')
        } finally {
            store.history.bindMemberships = origBind
        }

        expect([seals, sibling.getRow(1).score, warm1.score, store.getRow(2).score]).toEqual([0, 1, 1, 2]);
        expect(events).toEqual([]);
        expect(deltas).toEqual([]);
        expect(store.history.sequence).toBe(0);
        expect(store.history.canUndo).toBe(false)
    });

    test('caller seal throw and Promise/thenable rejections roll back warm/raw rows, Soft Hydration cache, history, and unstaged deltas', async () => {
        const store = await createStore({
                  history: {module: StoreHistory},
                  model  : {
                      module             : Model,
                      trackModifiedFields: true,
                      fields             : [
                          {name: 'id',        type: 'Integer'},
                          {name: 'score',     type: 'Integer'},
                          {name: 'active',    type: 'Boolean'},
                          {name: 'double',    type: 'Integer', calculate: data => data.score * 2},
                          {name: 'ms',        convert: value => value * 1000},
                          {name: 'startDate', type: 'Date'},
                          {name: 'details',   fields: [{name: 'rank', type: 'Integer'}]}
                      ]
                  }
              }),
              warm1      = store.get(1),
              raw2       = store.getRow(2),
              events     = recordStoreEvents(store),
              deltas     = [],
              histEvents = [];

        expect(warm1.isModified).toBe(false);

        store.registerDeltaObserver(delta => deltas.push(delta));
        store.history.on('stateChange', event => histEvents.push(event));

        // Seed Soft Hydration cache on raw2 before sealed writes
        expect(store.resolveField(raw2, 'double')).toBe(4);

        const initialVersion = warm1.version;
        let   thenInvoked    = false;

        const cases = [
            {
                label: 'sync throw after resolveField',
                seal : () => {
                    // Reading a calculated field inside seal writes Soft Hydration cache that rollback must clean up
                    expect(store.resolveField(raw2, 'double')).toBe(400);
                    throw new Error('seal rejected')
                },
                match: /seal rejected/
            },
            {
                label: 'resolved Promise return',
                seal : () => Promise.resolve('nope'),
                match: /must be synchronous/
            },
            {
                label: 'rejected Promise return',
                seal : () => Promise.reject(new Error('late rejection')),
                match: /must be synchronous/
            },
            {
                label: 'lazy object thenable return',
                seal : () => ({then() { thenInvoked = true }}),
                match: /must be synchronous/
            },
            {
                label: 'lazy callable thenable return',
                seal : () => Object.assign(() => {}, {then() { thenInvoked = true }}),
                match: /must be synchronous/
            }
        ];

        for (const testCase of cases) {
            expect(() => store.updateRows([
                {key: 1, values: {score: 100}},
                {key: 2, values: {score: 200}}
            ], {seal: testCase.seal}), testCase.label).toThrow(testCase.match);

            expect(thenInvoked, testCase.label).toBe(false);
            expect(warm1.score, testCase.label).toBe(1);
            expect(warm1.version, testCase.label).toBe(initialVersion);
            expect(warm1.isModified, testCase.label).toBe(false);
            expect(raw2.score, testCase.label).toBe(2);
            expect(store.resolveField(raw2, 'double'), testCase.label).toBe(4);
            expect(events, testCase.label).toEqual([]);
            expect(deltas, testCase.label).toEqual([]);
            expect(histEvents, testCase.label).toEqual([]);
            expect(store.history.sequence, testCase.label).toBe(0);
            expect(store.history.canUndo, testCase.label).toBe(false)
        }

        // Verify stagedRowBatches was popped: a subsequent no-op write and a real write see ZERO leaked deltas
        store.updateRows([{key: 1, values: {score: 1}}]);
        expect(deltas).toEqual([]);

        store.updateRows([{key: 3, values: {score: 30}}]);
        expect(deltas).toEqual([{
            origin : 'local',
            records: [{after: {score: 30}, before: {score: 3}, key: 3}]
        }])
    });

    test('nested shared-History admission rolls back cleanly on both local admission throw and caller seal throw while preserving cursor and full Redo', async () => {
        const store      = await createStore({history: {module: StoreHistory}}),
              {history}  = store,
              warm1      = store.get(1),
              raw2       = store.getRow(2),
              events     = recordStoreEvents(store),
              histEvents = [],
              flagCalls  = [];

        // Step 1 and Step 2
        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);
        store.updateRows([{key: 1, values: {score: 100}}, {key: 2, values: {score: 200}}]);

        // Undo step 2 -> cursor 0, canRedo true
        expect(history.undo()).toEqual({status: 'committed'});
        expect([warm1.score, raw2.score]).toEqual([10, 20]);
        expect([history.cursor, history.sequence, history.canUndo, history.canRedo]).toEqual([0, 2, true, true]);

        events.length = 0;
        history.on('stateChange', event => histEvents.push(event));
        store.observeConfig(history, 'canUndo', value => flagCalls.push(['canUndo', value]));
        store.observeConfig(history, 'canRedo', value => flagCalls.push(['canRedo', value]));

        // Arm A: local admission throw AFTER history.recordBatch mutated #history inside open history.admit()
        const origBuildDelta = store.buildDeltaRecords;

        store.registerDeltaObserver(() => {});
        store.buildDeltaRecords = () => {
            throw new Error('late local admission throw')
        };

        let caughtLocal = null;

        history.admit();
        try {
            store.updateRows([{key: 1, values: {score: 901}}, {key: 2, values: {score: 902}}], {
                seal: () => {
                    throw new Error('seal must not execute')
                }
            })
        } catch (error) {
            caughtLocal = error
        } finally {
            store.buildDeltaRecords = origBuildDelta
        }

        expect(caughtLocal?.message).toBe('late local admission throw');
        history.deliver();

        expect([warm1.score, raw2.score]).toEqual([10, 20]);
        expect(events).toEqual([]);
        expect(histEvents).toEqual([]);
        expect(flagCalls).toEqual([]);
        expect([history.cursor, history.sequence, history.canUndo, history.canRedo]).toEqual([0, 2, true, true]);

        // Full Redo restores step 2 intact
        expect(history.redo()).toEqual({status: 'committed'});
        expect([warm1.score, raw2.score]).toEqual([100, 200]);

        // Undo back to cursor 0 for Arm B: caller seal throw inside open history.admit()
        expect(history.undo()).toEqual({status: 'committed'});
        events.length     = 0;
        histEvents.length = 0;
        flagCalls.length  = 0;

        let caughtSeal = null;

        history.admit();
        try {
            store.updateRows([{key: 1, values: {score: 801}}, {key: 2, values: {score: 802}}], {
                seal: () => {
                    throw new Error('caller seal boom')
                }
            })
        } catch (error) {
            caughtSeal = error
        }

        expect(caughtSeal?.message).toBe('caller seal boom');
        history.deliver();

        expect([warm1.score, raw2.score]).toEqual([10, 20]);
        expect(events).toEqual([]);
        expect(histEvents).toEqual([]);
        expect(flagCalls).toEqual([]);
        expect([history.cursor, history.sequence, history.canUndo, history.canRedo]).toEqual([0, 2, true, true]);

        // Full Redo restores step 2 intact
        expect(history.redo()).toEqual({status: 'committed'});
        expect([warm1.score, raw2.score]).toEqual([100, 200]);

        // Arm C: outer admission already recorded step A before an inner sealed batch fails -> step A survives delivery
        expect(history.undo()).toEqual({status: 'committed'});
        events.length     = 0;
        histEvents.length = 0;
        flagCalls.length  = 0;

        history.admit();
        store.updateRows([{key: 3, values: {score: 33}}]);

        let caughtNested = null;

        try {
            store.updateRows([{key: 1, values: {score: 777}}], {
                seal: () => {
                    throw new Error('inner nested throw')
                }
            })
        } catch (error) {
            caughtNested = error
        }

        expect(caughtNested?.message).toBe('inner nested throw');
        history.deliver();

        expect([warm1.score, store.getRow(3).score]).toEqual([10, 33]);
        expect(histEvents.length).toBe(1);
        expect(histEvents[0].action).toBe('append');
        expect(history.cursor).toBe(1);
        expect(history.canRedo).toBe(false)
    });

    test('empty sealed batch updateRows([], {seal}) owns History admission, nested rollback, thenable rejection, and re-entry guard', async () => {
        const store      = await createStore({history: {module: StoreHistory}}),
              {history}  = store,
              warm1      = store.get(1),
              events     = recordStoreEvents(store),
              histEvents = [];
        let   seenRows = null;

        // 1. Standalone empty sealed batch opens and delivers shared History admission
        history.on('stateChange', event => histEvents.push(event));

        const res = store.updateRows([], {
            seal: rows => {
                seenRows = rows;
                expect(store.isUpdatingRows).toBe(false);
                expect(history.admitting).toBe(true);
                expect(() => { warm1.score = 99 }).toThrow();
                expect(() => store.updateRows([{key: 2, values: {score: 99}}])).toThrow();
                history.append({records: [{after: {score: 1}, before: {score: 1}, key: 1}]})
            }
        });

        expect(res).toEqual({errors: [], missing: []});
        expect(seenRows).toEqual([]);
        expect(events).toEqual([]);
        expect(histEvents.length).toBe(1);
        expect(history.admitting).toBe(false);
        expect(history.cursor).toBe(0);

        // 2. Empty sealed batch reverts opened admission on throw and thenable rejection
        histEvents.length = 0;

        expect(() => store.updateRows([], {
            seal: () => {
                history.append({records: [{after: {score: 2}, before: {score: 2}, key: 2}]});
                throw new Error('empty seal failed')
            }
        })).toThrow('empty seal failed');

        expect(histEvents).toEqual([]);
        expect(history.admitting).toBe(false);
        expect(history.cursor).toBe(0);

        expect(() => store.updateRows([], {
            seal: () => Promise.resolve()
        })).toThrow(TypeError);

        expect(histEvents).toEqual([]);
        expect(history.admitting).toBe(false);
        expect(history.cursor).toBe(0);

        // 3. Nested empty sealed batch inside open history.admit() preserves cursor and Redo tail
        store.updateRows([{key: 1, values: {score: 10}}]);
        expect(history.undo()).toEqual({status: 'committed'});
        expect([history.cursor, history.canRedo]).toEqual([0, true]);

        histEvents.length = 0;
        let caughtEmpty = null;

        history.admit();
        try {
            store.updateRows([], {
                seal: () => {
                    history.append({records: [{after: {score: 3}, before: {score: 3}, key: 3}]});
                    throw new Error('nested empty seal boom')
                }
            })
        } catch (error) {
            caughtEmpty = error
        }

        expect(caughtEmpty?.message).toBe('nested empty seal boom');
        history.deliver();

        expect(histEvents).toEqual([]);
        expect([history.cursor, history.canRedo]).toEqual([0, true]);
        expect(history.redo()).toEqual({status: 'committed'});
        expect(warm1.score).toBe(10);

        // 4. Empty sealed batch works cleanly without history configured
        const plainStore = await createStore();
        let   plainRan   = false;

        expect(plainStore.updateRows([], {
            seal: rows => {
                plainRan = rows.length === 0
            }
        })).toEqual({errors: [], missing: []});
        expect(plainRan).toBe(true)
    });

    test('refuses all re-entrant warm and raw writes to the sealed Store while seal runs', async () => {
        const store = await createStore({
                  filters: [{property: 'active', value: true}],
                  model  : {
                      module             : Model,
                      trackModifiedFields: true,
                      fields             : [
                          {name: 'id',        type: 'Integer'},
                          {name: 'score',     type: 'Integer'},
                          {name: 'active',    type: 'Boolean'},
                          {name: 'double',    type: 'Integer', calculate: data => data.score * 2},
                          {name: 'ms',        convert: value => value * 1000},
                          {name: 'startDate', type: 'Date'},
                          {name: 'details',   fields: [{name: 'rank', type: 'Integer'}]}
                      ]
                  }
              }),
              warm1 = store.get(1),
              warm3 = store.get(3),
              raw2  = store.getRow(2);

        const attempts = [];

        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}], {
            seal: () => {
                const ops = [
                    ['warm-in-batch assign',      () => { warm1.score = 99 },                                                /adopting prepared fields/],
                    ['warm-in-batch set',         () => warm1.set({score: 99}),                                              /adopting prepared fields/],
                    ['warm-in-batch setSilent',   () => warm1.setSilent({score: 99}),                                        /adopting prepared fields/],
                    ['warm-in-batch reset',       () => warm1.reset(),                                                       /adopting prepared fields/],
                    ['warm-outside-batch assign', () => { warm3.score = 99 },                                                /updateRows seal is running/],
                    ['warm-outside-batch set',    () => warm3.set({score: 99}),                                              /updateRows seal is running/],
                    ['warm-outside-batch silent', () => warm3.setSilent({score: 99}),                                        /updateRows seal is running/],
                    ['warm-outside-batch reset',  () => warm3.reset(),                                                       /adopting prepared fields/],
                    ['applyPreparedFields',       () => RecordFactory.applyPreparedFields(store.model, [{fields: {score: 99}, record: warm3}]), /updateRows seal is running/],
                    ['store.updateRows',          () => store.updateRows([{key: 2, values: {score: 99}}]),                   /updateRows seal is running/],
                    ['store.updateRows seal',     () => store.updateRows([{key: 2, values: {score: 99}}], {seal: () => {}}), /updateRows seal is running/],
                    ['store.updateRowBatch',      () => store.updateRowBatch([{key: 2, values: {score: 99}}]),               /updateRows seal is running/],
                    ['store.writeRows',           () => store.writeRows([{item: raw2, key: 2, values: {score: 99}}]),        /updateRows seal is running/],
                    ['store.set',                 () => store.set({totalCount: 99}),                                         /updateRows seal is running/],
                    ['store.data assign',         () => { store.data = [] },                                                 /updateRows seal is running/],
                    ['store.add',                 () => store.add({active: true, id: 99, score: 1}),                         /updateRows seal is running/],
                    ['store.remove',              () => store.remove(3),                                                     /updateRows seal is running/],
                    ['store.splice',              () => store.splice(0, 1),                                                  /updateRows seal is running/],
                    ['store.updateKey',           () => store.updateKey(warm3, 99),                                          /updateRows seal is running/],
                    ['allItems.updateRows',       () => store.allItems.updateRows([{key: 2, values: {score: 99}}]),          /updateRows seal is running/]
                ];

                for (const [label, fn, pattern] of ops) {
                    let message = null;

                    try {
                        fn()
                    } catch (error) {
                        message = error.message
                    }

                    attempts.push([label, message, pattern])
                }
            }
        });

        for (const [label, message, pattern] of attempts) {
            expect(message, `re-entrant write "${label}" must throw matching error`).toMatch(pattern)
        }

        expect([warm1.score, raw2.score, warm3.score]).toEqual([10, 20, 3])
    });

    test('enforces mutual exclusion across updateRows({seal}), updateRowsSealed, and updateRowsReviewed in both directions', async () => {
        const store = await createStore({history: {module: StoreHistory}});

        // 1. updateRows({seal}) inside updateRowsSealed (inside seal callback AND inside writeOrigin='history')
        let nestedSealError = null;

        store.updateRowsSealed([{key: 1, values: {score: 10}}], () => {
            try {
                store.updateRows([{key: 2, values: {score: 20}}], {seal: () => {}})
            } catch (error) {
                nestedSealError = error
            }
        });
        expect(nestedSealError?.message).toMatch(/history replay seal/);

        let historyOriginError = null;

        store.runWithWriteOrigin('history', () => {
            try {
                store.updateRows([], {seal: () => {}})
            } catch (error) {
                historyOriginError = error
            }
        });
        expect(historyOriginError?.message).toMatch(/history replay seal/);

        // 2. updateRowsSealed and updateRowsReviewed inside updateRows({seal})
        let sealedInsideError   = null,
            reviewedInsideError = null;

        store.updateRows([{key: 1, values: {score: 11}}], {
            seal: () => {
                try {
                    store.updateRowsSealed([{key: 2, values: {score: 22}}], () => {})
                } catch (error) {
                    sealedInsideError = error
                }

                try {
                    store.updateRowsReviewed([{key: 2, values: {score: 22}}], {
                        expectedAdopted  : new Map([[2, new Map([['score', 22]])]]),
                        expectedEffective: new Map([[2, new Map([['score', {base: 2, proposed: 22}]])]]),
                        history          : store.history
                    })
                } catch (error) {
                    reviewedInsideError = error
                }
            }
        });

        expect(sealedInsideError?.message).toMatch(/updateRows seal/);
        expect(reviewedInsideError?.message).toMatch(/updateRows seal/);

        // 3. updateRows({seal}) inside updateRowsReviewed (verifyPrerequisites)
        let sealInsideReviewedError = null;

        store.updateRowsReviewed([{key: 1, values: {score: 12}}], {
            expectedAdopted    : new Map([[1, new Map([['score', 12]])]]),
            expectedEffective  : new Map([[1, new Map([['score', {base: 11, proposed: 12}]])]]),
            history            : store.history,
            verifyPrerequisites: () => {
                try {
                    store.updateRows([{key: 2, values: {score: 22}}], {seal: () => {}})
                } catch (error) {
                    sealInsideReviewedError = error
                }
            }
        });
        expect(sealInsideReviewedError?.message).toMatch(/updateRowsReviewed/);

        // 4. Pending carrier mutual exclusion inside subclass writeRows before super.writeRows
        //    + control: unsealed nested updateRows before super.writeRows does NOT steal outer seal
        class PendingProbeStore extends Store {
            static config = {
                className: 'Test.Unit.Data.StoreUpdateRowsSeal.PendingProbeStore'
            }

            didProbe            = false
            nestedReviewedError = null
            nestedSealError     = null
            nestedSealedError   = null

            writeRows(rows) {
                let me = this;

                if (!me.didProbe) {
                    me.didProbe = true;

                    try {
                        me.updateRows([{key: 3, values: {score: 30}}], {seal: () => {}})
                    } catch (error) {
                        me.nestedSealError = error
                    }

                    try {
                        me.updateRowsSealed([{key: 3, values: {score: 30}}], () => {})
                    } catch (error) {
                        me.nestedSealedError = error
                    }

                    try {
                        me.updateRowsReviewed([{key: 3, values: {score: 30}}], {})
                    } catch (error) {
                        me.nestedReviewedError = error
                    }

                    // Control: ordinary unsealed nested updateRows must run without stealing outer carrier
                    me.updateRows([{key: 4, values: {score: 44}}])
                }

                return super.writeRows(rows)
            }
        }

        PendingProbeStore = Neo.setupClass(PendingProbeStore);

        const probeStore = await createStore({history: {module: StoreHistory}}, PendingProbeStore);
        let   outerKeys  = null;

        probeStore.updateRows([{key: 1, values: {score: 15}}], {
            seal: rows => {
                outerKeys = rows.map(row => row.key)
            }
        });

        expect(probeStore.nestedSealError?.message).toMatch(/another active updateRows seal/);
        expect(probeStore.nestedSealedError?.message).toMatch(/active updateRows seal/);
        expect(probeStore.nestedReviewedError?.message).toMatch(/active updateRows seal/);
        expect(outerKeys).toEqual([1]);
        expect([probeStore.getRow(1).score, probeStore.getRow(4).score]).toEqual([15, 44])
    });

    test('preserves warm record identity, cold raw rows, and converter parity through first hydration without double-conversion', async () => {
        const store = await createStore(),
              warm1 = store.get(1),
              raw2  = store.getRow(2),
              raw3  = store.getRow(3);

        // Soft-hydrate raw2 and raw3 before the sealed update
        expect(store.resolveField(raw2, 'ms')).toBe(2000);
        expect(store.resolveField(raw3, 'ms')).toBe(3000);

        store.updateRows([
            {key: 1, values: {ms: 5, score: '42', startDate: '2026-06-01T00:00:00.000Z'}},
            {key: 2, values: {ms: 5, score: '42', startDate: '2026-06-01T00:00:00.000Z'}}
        ], {
            seal: rows => {
                expect(rows.length).toBe(2);
                expect(warm1.ms).toBe(5000);
                expect(store.resolveField(raw2, 'ms')).toBe(5000)
            }
        });

        // Warm identity retained; cold rows stayed raw
        expect(store.get(1)).toBe(warm1);
        expect(RecordFactory.isRecord(store.getRow(2))).toBe(false);
        expect(RecordFactory.isRecord(store.getRow(3))).toBe(false);
        expect(hydratedCount(store)).toBe(1);

        // First hydration preserves exact converter parity with zero double-conversion
        const hydrated2 = store.get(2),
              hydrated3 = store.get(3);

        expect(hydrated2.ms).toBe(warm1.ms);
        expect(hydrated2.ms).toBe(5000);
        expect(hydrated2.score).toBe(42);
        expect(hydrated2.startDate.toISOString()).toBe('2026-06-01T00:00:00.000Z');
        expect(hydrated2.startDate.toISOString()).toBe(warm1.startDate.toISOString());
        expect(hydrated3.ms).toBe(3000)
    });

    test('sparse (1-8 rows) and broad (10k rows) lazy controls bound touched rows, events, and avoid unnecessary hydration', async () => {
        const total = 10000,
              data  = Array.from({length: total}, (_, index) => ({
                  active: index % 2 === 0,
                  id    : index + 1,
                  ms    : 1,
                  score : index + 1
              })),
              store = await createStore({data}),
              warm1 = store.get(1),
              warm2 = store.get(2);

        expect(hydratedCount(store)).toBe(2);

        // Sparse batch: 4 rows (1 warm + 3 cold raw)
        let recordEvents = 0,
            rowsEvents   = [],
            sealCount    = 0;

        store.on({
            recordChange: () => recordEvents++,
            rowsChange  : event => rowsEvents.push(event.keys.length)
        });

        store.updateRows([
            {key: 1,    values: {score: 1001}},
            {key: 3,    values: {score: 1003}},
            {key: 5,    values: {score: 1005}},
            {key: 9999, values: {score: 19999}}
        ], {
            seal: rows => {
                sealCount = rows.length
            }
        });

        expect(sealCount).toBe(4);
        expect(recordEvents).toBe(1);
        expect(rowsEvents).toEqual([4]);
        expect(hydratedCount(store)).toBe(2);
        expect(store.get(1)).toBe(warm1);
        expect(RecordFactory.isRecord(store.getRow(9999))).toBe(false);
        expect(store.getRow(9999).score).toBe(19999);

        // Broad batch: all 10,000 rows (2 warm + 9,998 cold raw)
        recordEvents = 0;
        rowsEvents   = [];
        sealCount    = 0;

        const broadChanges = Array.from({length: total}, (_, index) => ({
            key   : index + 1,
            values: {score: (index + 1) * 10}
        }));

        store.updateRows(broadChanges, {
            seal: rows => {
                sealCount = rows.length
            }
        });

        expect(sealCount).toBe(total);
        expect(recordEvents).toBe(2);
        expect(rowsEvents).toEqual([total]);
        expect(hydratedCount(store)).toBe(2);
        expect([warm1.score, warm2.score]).toEqual([10, 20]);
        expect(RecordFactory.isRecord(store.getRow(5000))).toBe(false);
        expect(RecordFactory.isRecord(store.getRow(10000))).toBe(false);
        expect(store.getRow(5000).score).toBe(50000);
        expect(store.getRow(10000).score).toBe(100000)
    });

    test('opted-in filter and sorter reapplication skips on seal throw and runs once on seal commit', async () => {
        const store = await createStore({
                  filters: [{property: 'active', reapplyOnRecordChange: true, value: true}],
                  sorters: [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}]
              }),
              events = recordStoreEvents(store);

        expect(store.items.map(item => item.id)).toEqual([5, 3, 1]);

        expect(() => store.updateRows([
            {key: 2, values: {active: true, score: 50}},
            {key: 5, values: {active: false}}
        ], {
            seal: () => {
                throw new Error('abort filter update')
            }
        })).toThrow('abort filter update');

        expect(events).toEqual([]);
        expect(store.items.map(item => item.id)).toEqual([5, 3, 1]);
        expect([store.getRow(2).active, store.getRow(2).score, store.getRow(5).active]).toEqual([false, 2, true]);

        store.updateRows([
            {key: 2, values: {active: true, score: 50}},
            {key: 5, values: {active: false}}
        ], {
            seal: rows => {
                expect(rows.length).toBe(2);
                expect(store.getRow(2).active).toBe(true)
            }
        });

        expect(events).toEqual([
            ['filter'],
            ['rows', [2, 5], 'local', false]
        ]);
        expect(store.items.map(item => item.id)).toEqual([2, 3, 1]);
        expect(hydratedCount(store)).toBe(0)
    });

    test('History nested admission checkpoints reject misuse and restore appendRow binding failures inside open admit()', async () => {
        const store     = await createStore({history: {module: StoreHistory}}),
              {history} = store;

        expect(() => history.captureAdmissionCheckpoint()).toThrow(/without an active admission/);

        store.updateRows([{key: 1, values: {score: 10}}]);
        store.updateRows([{key: 1, values: {score: 20}}]);
        expect(history.undo()).toEqual({status: 'committed'});

        const histEvents = [];

        history.on('stateChange', event => histEvents.push(event));

        history.admit();
        const checkpoint = history.captureAdmissionCheckpoint();

        expect(() => history.appendRow({records: [{after: {score: 30}, before: {score: 10}, key: 1}]}, () => {
            throw new Error('nested bind failure')
        })).toThrow('nested bind failure');

        // Outer admission stayed open, and appendRow restored its own sub-checkpoint cleanly
        expect(history.admitting).toBe(true);
        expect([history.cursor, history.sequence, history.canRedo]).toEqual([0, 2, true]);

        history.restoreAdmissionCheckpoint(checkpoint);
        // Reusing a consumed checkpoint token must fail closed
        expect(() => history.restoreAdmissionCheckpoint(checkpoint)).toThrow(TypeError);

        history.deliver();
        expect(histEvents).toEqual([]);
        expect([history.cursor, history.sequence, history.canRedo]).toEqual([0, 2, true]);
        expect(history.redo()).toEqual({status: 'committed'});
        expect(store.getRow(1).score).toBe(20)
    });

    test('rolls back touched raw rows hydrated via get, getAt, or filtered allItems during failing seal without projection bleed or orphan leaks', async () => {
        const modes = [
            {
                label   : 'unfiltered get(2) + sync throw',
                filters : [],
                readRow : store => store.get(2),
                failSeal: () => { throw new Error('abort after get') },
                errMatch: /abort after get/,
                isHidden: false
            },
            {
                label   : 'unfiltered getAt(1) + rejected Promise',
                filters : [],
                readRow : store => store.getAt(1),
                failSeal: () => Promise.reject(new Error('rejected promise')),
                errMatch: /must be synchronous/,
                isHidden: false
            },
            {
                label   : 'unfiltered get(2) + lazy thenable',
                filters : [],
                readRow : store => store.get(2),
                failSeal: () => ({then() {}}),
                errMatch: /must be synchronous/,
                isHidden: false
            },
            {
                label   : 'unfiltered get(2) + inner sibling refusal',
                filters : [],
                readRow : store => store.get(2),
                failSeal: (_, sibling) => sibling.updateRows([{key: 1, values: {score: 50}}, {key: 999, values: {score: 60}}], {seal: () => {}}),
                errMatch: /target row not found: 999/,
                isHidden: false
            },
            {
                label   : 'filtered hidden allItems.get(2) + sync throw',
                filters : [{property: 'active', value: true}],
                readRow : store => store.allItems.get(2),
                failSeal: () => { throw new Error('abort hidden allItems') },
                errMatch: /abort hidden allItems/,
                isHidden: true
            },
            {
                label   : 'filtered hidden allItems.getAt(1) + sync throw',
                filters : [{property: 'active', value: true}],
                readRow : store => store.allItems.getAt(1),
                failSeal: () => { throw new Error('abort hidden allItems getAt') },
                errMatch: /abort hidden allItems getAt/,
                isHidden: true
            },
            {
                label   : 'filtered hidden allItems.get(2) + inner sibling seal throw',
                filters : [{property: 'active', value: true}],
                readRow : store => store.allItems.get(2),
                failSeal: (_, sibling) => sibling.updateRows([{key: 2, values: {score: 77}}], {
                    seal: () => {
                        expect(sibling.get(2).score).toBe(77);
                        throw new Error('sibling hydrated boom')
                    }
                }),
                errMatch: /sibling hydrated boom/,
                isHidden: true
            },
            {
                label   : 'filtered visible allItems.get(2) + sync throw',
                filters : [{property: 'score', operator: '<=', value: 3}],
                readRow : store => store.allItems.get(2),
                failSeal: () => { throw new Error('abort visible allItems') },
                errMatch: /abort visible allItems/,
                isHidden: false
            },
            {
                label  : 'filtered visible allItems.get(2) then store.get(2) + sync throw',
                filters: [{property: 'score', operator: '<=', value: 3}],
                readRow: store => {
                    const fromAll = store.allItems.get(2),
                          fromVis = store.get(2);

                    expect(fromVis).toBe(fromAll);
                    return fromVis
                },
                failSeal: () => { throw new Error('abort dual read') },
                errMatch: /abort dual read/,
                isHidden: false
            }
        ];

        for (const mode of modes) {
            const store = await createStore({
                      filters: mode.filters,
                      history: {module: StoreHistory},
                      model  : {
                          module             : Model,
                          trackModifiedFields: true,
                          fields             : [
                              {name: 'id',        type: 'Integer'},
                              {name: 'score',     type: 'Integer'},
                              {name: 'active',    type: 'Boolean'},
                              {name: 'double',    type: 'Integer', calculate: data => data.score * 2},
                              {name: 'tag',       type: 'String',  defaultValue: 'default-tag'},
                              {name: 'ms',        convert: value => value * 1000},
                              {name: 'startDate', type: 'Date'},
                              {name: 'details',   fields: [{name: 'rank', type: 'Integer'}]}
                          ]
                      }
                  }),
                  sibling    = await createStore(),
                  warm1      = store.get(1),
                  raw2       = store.getRow(2),
                  raw3       = store.getRow(3),
                  siblingRaw = sibling.getRow(2),
                  token2     = store.captureMembership(2),
                  sibToken2  = sibling.captureMembership(2),
                  internal2  = store.getInternalId(raw2),
                  visCount   = store.count,
                  events     = recordStoreEvents(store),
                  deltas     = [],
                  histEvents = [];

            store.registerDeltaObserver(delta => deltas.push(delta));
            store.history.on('stateChange', event => histEvents.push(event));

            // Seed Soft Hydration cache on raw2 before the failing batch
            expect(store.resolveField(raw2, 'double'), mode.label).toBe(4);
            expect(Object.hasOwn(raw2, 'tag'), mode.label).toBe(false);

            let observedScore = null,
                orphaned      = null;

            expect(() => store.updateRows([
                {key: 1, values: {score: 7}},
                {key: 2, values: {score: 14}}
            ], {
                seal: () => {
                    orphaned      = mode.readRow(store);
                    observedScore = orphaned.score;
                    return mode.failSeal(store, sibling)
                }
            }), mode.label).toThrow(mode.errMatch);

            expect(observedScore, mode.label).toBe(14);
            expect(warm1.score, mode.label).toBe(1);
            expect(store.getRow(2), mode.label).toBe(raw2);
            expect(RecordFactory.isRecord(store.getRow(2)), mode.label).toBe(false);
            expect(raw2.score, mode.label).toBe(2);
            expect(Object.hasOwn(raw2, 'tag'), mode.label).toBe(false);
            expect(store.resolveField(raw2, 'double'), mode.label).toBe(4);
            expect(store.hasMembership(2, token2), mode.label).toBe(true);
            expect(store.getRow(3), mode.label).toBe(raw3);
            expect(RecordFactory.isRecord(store.getRow(3)), mode.label).toBe(false);
            expect(hydratedCount(store), mode.label).toBe(1);
            expect(store.count, mode.label).toBe(visCount);

            if (mode.isHidden) {
                expect(store.get(2), mode.label).toBeNull();
                expect(store.map.has(2), mode.label).toBe(false);
                expect(store._items.includes(raw2), mode.label).toBe(false);
                expect(store._items.includes(orphaned), mode.label).toBe(false);
                expect(store.allItems.map.get(2), mode.label).toBe(raw2);
                expect(store.allItems.internalIdMap.get(internal2), mode.label).toBe(raw2);
                expect(store.allItems.getByInternalId(internal2), mode.label).toBe(raw2);
                expect(store.allItems._items.includes(raw2), mode.label).toBe(true)
            } else {
                expect(store.map.get(2), mode.label).toBe(raw2);
                expect(store.internalIdMap.get(internal2), mode.label).toBe(raw2);
                expect(store.getByInternalId(internal2), mode.label).toBe(raw2);
                expect(store._items.includes(raw2), mode.label).toBe(true);
                if (store.allItems) {
                    expect(store.allItems.map.get(2), mode.label).toBe(raw2);
                    expect(store.allItems.internalIdMap.get(internal2), mode.label).toBe(raw2);
                    expect(store.allItems._items.includes(raw2), mode.label).toBe(true)
                }
            }

            // Sibling store also rolled back cleanly if hydrated inside nested seal
            expect(sibling.getRow(2), mode.label).toBe(siblingRaw);
            expect(RecordFactory.isRecord(sibling.getRow(2)), mode.label).toBe(false);
            expect(siblingRaw.score, mode.label).toBe(2);
            expect(sibling.hasMembership(2, sibToken2), mode.label).toBe(true);

            // Zero publication across store, history, and delta observers
            expect(events, mode.label).toEqual([]);
            expect(deltas, mode.label).toEqual([]);
            expect(histEvents, mode.label).toEqual([]);
            expect(store.history.sequence, mode.label).toBe(0);

            // Mutating a caller-retained reference to the orphaned Record leaks nothing into store or History
            orphaned.score = 999;
            orphaned.set({score: 888});
            orphaned.reset();
            orphaned.reset({score: 777});
            expect(() => RecordFactory.applyPreparedFields(store.model, [{fields: {score: 666}, record: orphaned}]), mode.label)
                .toThrow(TypeError);

            expect(store.getRow(2), mode.label).toBe(raw2);
            expect(raw2.score, mode.label).toBe(2);
            expect(events, mode.label).toEqual([]);
            expect(deltas, mode.label).toEqual([]);
            expect(histEvents, mode.label).toEqual([]);
            expect(store.history.sequence, mode.label).toBe(0);

            // Later fresh hydration reads the clean rolled-back raw row
            const fresh2 = mode.isHidden ? store.allItems.get(2) : store.get(2);

            expect(fresh2, mode.label).not.toBe(orphaned);
            expect(fresh2.score, mode.label).toBe(2);
            expect(fresh2.tag, mode.label).toBe('default-tag');
            expect(store.hasMembership(2, token2), mode.label).toBe(true)
        }
    });

    test('nested History admit + failing seal reading touched raw row via get, getAt, or allItems preserves real Redo', async () => {
        const scenarios = [
            {
                label   : 'get(2) + sync throw',
                filters : [],
                readRow : store => store.get(2),
                failSeal: () => { throw new Error('nested get fail') }
            },
            {
                label   : 'getAt(1) + sync throw',
                filters : [],
                readRow : store => store.getAt(1),
                failSeal: () => { throw new Error('nested getAt fail') }
            },
            {
                label   : 'filtered hidden allItems.get(2) + sync throw',
                filters : [{property: 'active', value: true}],
                readRow : store => store.allItems.get(2),
                failSeal: () => { throw new Error('nested allItems hidden fail') }
            },
            {
                label   : 'filtered visible allItems.get(2) + rejected Promise',
                filters : [{property: 'score', operator: '<=', value: 250}],
                readRow : store => store.allItems.get(2),
                failSeal: () => Promise.reject(new Error('nested rejected'))
            },
            {
                label   : 'get(2) + inner sibling failure',
                filters : [],
                readRow : store => store.get(2),
                failSeal: sibling => sibling.updateRows([{key: 999, values: {score: 1}}], {seal: () => {}})
            }
        ];

        for (const scenario of scenarios) {
            const store      = await createStore({filters: scenario.filters, history: {module: StoreHistory}}),
                  sibling    = await createStore(),
                  {history}  = store,
                  warm1      = store.get(1),
                  raw2       = store.getRow(2),
                  token2     = store.captureMembership(2),
                  events     = recordStoreEvents(store),
                  histEvents = [],
                  flagCalls  = [];

            // Two committed steps: 10/20 then 100/200
            store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);
            store.updateRows([{key: 1, values: {score: 100}}, {key: 2, values: {score: 200}}]);

            // Undo step 2 -> live scores 10/20, cursor 0, canRedo true
            expect(history.undo(), scenario.label).toEqual({status: 'committed'});
            expect([warm1.score, raw2.score], scenario.label).toEqual([10, 20]);
            expect(RecordFactory.isRecord(store.getRow(2)), scenario.label).toBe(false);

            events.length = 0;
            history.on('stateChange', event => histEvents.push(event));
            store.observeConfig(history, 'canUndo', value => flagCalls.push(['canUndo', value]));
            store.observeConfig(history, 'canRedo', value => flagCalls.push(['canRedo', value]));

            let caught = null;

            history.admit();
            try {
                store.updateRows([
                    {key: 1, values: {score: 7}},
                    {key: 2, values: {score: 14}}
                ], {
                    seal: () => {
                        expect(scenario.readRow(store).score, scenario.label).toBe(14);
                        return scenario.failSeal(sibling)
                    }
                })
            } catch (error) {
                caught = error
            }

            expect(caught, scenario.label).toBeTruthy();
            history.deliver();

            expect([warm1.score, store.getRow(2).score], scenario.label).toEqual([10, 20]);
            expect(store.getRow(2), scenario.label).toBe(raw2);
            expect(RecordFactory.isRecord(store.getRow(2)), scenario.label).toBe(false);
            expect(store.hasMembership(2, token2), scenario.label).toBe(true);
            expect(events, scenario.label).toEqual([]);
            expect(histEvents, scenario.label).toEqual([]);
            expect(flagCalls, scenario.label).toEqual([]);
            expect([history.cursor, history.sequence, history.canUndo, history.canRedo], scenario.label).toEqual([0, 2, true, true]);

            // Real Redo must commit and restore 100/200 (never refuse stale)
            expect(history.redo(), scenario.label).toEqual({status: 'committed'});
            expect([warm1.score, store.getRow(2).score], scenario.label).toEqual([100, 200]);
            expect(store.getRow(2), scenario.label).toBe(raw2);
            expect(RecordFactory.isRecord(store.getRow(2)), scenario.label).toBe(false)
        }
    });

    test('successful reads through get, getAt, and filtered allItems inside seal keep hydrated records, reapply sorters, and leave untouched cold rows raw', async () => {
        // 1. Unfiltered store with opted-in sorter: reading get(2) inside seal keeps rec2 live, reapplies sort, and leaves key 3 raw
        const store = await createStore({
                  history: {module: StoreHistory},
                  sorters: [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}]
              }),
              warm1  = store.get(1),
              token2 = store.captureMembership(2),
              events = recordStoreEvents(store);
        let   rec2 = null;

        store.updateRows([
            {key: 1, values: {score: 7}},
            {key: 2, values: {score: 14}}
        ], {
            seal: () => {
                rec2 = store.get(2);
                expect(rec2.score).toBe(14);
                // Re-entrant write on the newly hydrated record inside seal is still refused
                expect(() => { rec2.score = 999 }).toThrow(/updateRows seal is running/)
            }
        });

        expect(RecordFactory.isRecord(rec2)).toBe(true);
        expect(store.getRow(2)).toBe(rec2);
        expect(store.get(2)).toBe(rec2);
        expect(rec2.score).toBe(14);
        expect(warm1.score).toBe(7);
        expect(store.hasMembership(2, token2)).toBe(true);
        expect(RecordFactory.isRecord(store.getRow(3))).toBe(false);
        expect(hydratedCount(store)).toBe(2);
        expect(store.items.map(item => item.id)).toEqual([2, 1, 5, 4, 3]);
        expect(events).toEqual([
            ['record', 1, true, 'local', true],
            ['sort'],
            ['rows', [1, 2], 'local', false]
        ]);

        // Undo & Redo operate cleanly on the hydrated rec2
        expect(store.history.undo()).toEqual({status: 'committed'});
        expect([warm1.score, rec2.score]).toEqual([1, 2]);
        expect(store.history.redo()).toEqual({status: 'committed'});
        expect([warm1.score, rec2.score]).toEqual([7, 14]);

        // 2. Filtered store: reading hidden key 2 via allItems.get(2) succeeds, preserves hidden projection and untouched raw rows
        const filtered = await createStore({
                  filters: [{property: 'active', value: true}],
                  history: {module: StoreHistory}
              }),
              fToken2  = filtered.captureMembership(2),
              fEvents  = recordStoreEvents(filtered);
        let   hidden2 = null;

        filtered.updateRows([{key: 2, values: {score: 14}}], {
            seal: () => {
                hidden2 = filtered.allItems.get(2);
                expect(hidden2.score).toBe(14)
            }
        });

        expect(RecordFactory.isRecord(hidden2)).toBe(true);
        expect(filtered.getRow(2)).toBe(hidden2);
        expect(filtered.get(2)).toBeNull();
        expect(filtered.hasMembership(2, fToken2)).toBe(true);
        expect(RecordFactory.isRecord(filtered.getRow(3))).toBe(false);
        expect(RecordFactory.isRecord(filtered.getRow(4))).toBe(false);
        expect(hydratedCount(filtered)).toBe(1);
        expect(fEvents).toEqual([['rows', [2], 'local', false]]);

        expect(filtered.history.undo()).toEqual({status: 'committed'});
        expect(hidden2.score).toBe(2);
        expect(filtered.history.redo()).toEqual({status: 'committed'});
        expect(hidden2.score).toBe(14);

        // 3. getAt read inside seal succeeds and leaves untouched rows raw
        const atStore = await createStore(),
              aToken2 = atStore.captureMembership(2);
        let   atRec2 = null;

        atStore.updateRows([{key: 2, values: {score: 14}}], {
            seal: () => {
                atRec2 = atStore.getAt(1);
                expect(atRec2.score).toBe(14)
            }
        });

        expect(atStore.getRow(2)).toBe(atRec2);
        expect(atRec2.score).toBe(14);
        expect(atStore.hasMembership(2, aToken2)).toBe(true);
        expect(RecordFactory.isRecord(atStore.getRow(1))).toBe(false);
        expect(RecordFactory.isRecord(atStore.getRow(3))).toBe(false)
    });

    test('refuses re-entrant Store writes before mutating contents, order, projection, config, or notifications on both non-empty and empty sealed batches', async () => {
        const otherStore = await createStore(),
              otherModel = Neo.create(Model, {fields: [{name: 'id', type: 'Integer'}, {name: 'score', type: 'Integer'}]});

        owned.push(otherModel);

        for (const isEmpty of [false, true]) {
            const batchLabel = isEmpty ? 'empty seal' : 'non-empty seal',
                  changes    = isEmpty ? [] : [{key: 1, values: {score: 7}}, {key: 2, values: {score: 14}}];

            // A. Unfiltered store controls (contents, order, sorters, filters, configs, structural methods)
            const store = await createStore({
                      currentPage: 3,
                      history    : {module: StoreHistory},
                      pageSize   : 10
                  }),
                  warm1 = store.get(1);

            store.isLoaded = false;

            const events = [];

            store.on({
                filter      : () => events.push('filter'),
                load        : () => events.push('load'),
                mutate      : () => events.push('mutate'),
                recordChange: () => events.push('recordChange'),
                rowsChange  : () => events.push('rowsChange'),
                sort        : () => events.push('sort'),
                updateKey   : () => events.push('updateKey')
            });

            const initialOrder    = store._items.map(item => store.getKey(item)),
                  initialKeyIndex = store.keyPropertyIndex,
                  initialModel    = store.model,
                  initialHistory  = store.history;

            const unfilteredOps = [
                ['clearSilent()',            () => store.clearSilent()],
                ['clearSilent(false)',       () => store.clearSilent(false)],
                ['clear()',                  () => store.clear()],
                ['clear(false)',             () => store.clear(false)],
                ['move(2, 0)',               () => store.move(2, 0)],
                ['move(0, 0)',               () => store.move(0, 0)],
                ['reverse()',                () => store.reverse()],
                ['items =',                  () => { store.items = [{active: true, id: 99, score: 99}] }],
                ['sort(DESC)',               () => store.sort({direction: 'DESC', property: 'score'})],
                ['sort()',                   () => store.sort()],
                ['doSort()',                 () => store.doSort()],
                ['sorters =',                () => { store.sorters = [{direction: 'DESC', property: 'score'}] }],
                ['clearSorters()',           () => store.clearSorters()],
                ['clearSorters(true)',       () => store.clearSorters(true)],
                ['filter()',                 () => store.filter()],
                ['filters =',                () => { store.filters = [{property: 'active', value: true}] }],
                ['setFilter(new)',           () => store.setFilter({property: 'active', value: true})],
                ['removeFilter(miss)',       () => store.removeFilter({property: 'active'})],
                ['clearFilters()',           () => store.clearFilters()],
                ['clearFilters(true)',       () => store.clearFilters(true)],
                ['totalCount =',             () => { store.totalCount = 99 }],
                ['data =',                   () => { store.data = [{active: true, id: 99, score: 99}] }],
                ['currentPage =',            () => { store.currentPage = 2 }],
                ['pageSize =',               () => { store.pageSize = 5 }],
                ['sourceId =',               () => { store.sourceId = otherStore.id }],
                ['remoteFilter =',           () => { store.remoteFilter = true }],
                ['remoteSort =',             () => { store.remoteSort = true }],
                ['autoSort =',               () => { store.autoSort = false }],
                ['url =',                    () => { store.url = 'https://example.test/data.json' }],
                ['model =',                  () => { store.model = otherModel }],
                ['history =',                () => { store.history = null }],
                ['pipeline =',               () => { store.pipeline = null }],
                ['api =',                    () => { store.api = 'MyApp.Service' }],
                ['count =',                  () => { store.count = 0 }],
                ['valueBandingFields =',     () => { store.valueBandingFields = ['score'] }],
                ['writeOrigin =',            () => { store.writeOrigin = 'sync' }],
                ['runWithWriteOrigin()',     () => store.runWithWriteOrigin('sync', () => {})],
                ['setData()',                () => store.setData([{active: true, id: 99, score: 99}])],
                ['addLoadedItems()',         () => store.addLoadedItems([{active: true, id: 99, score: 99}])],
                ['add()',                    () => store.add({active: true, score: 99})],
                ['insert()',                 () => store.insert(0, {active: true, score: 99})],
                ['remove()',                 () => store.remove(3)],
                ['removeAt()',               () => store.removeAt(0)],
                ['pop()',                    () => store.pop()],
                ['shift()',                  () => store.shift()],
                ['push()',                   () => store.push({active: true, id: 99, score: 99})],
                ['unshift()',                () => store.unshift({active: true, id: 99, score: 99})],
                ['splice()',                 () => store.splice(0, 1)],
                ['startUpdate()',            () => store.startUpdate()],
                ['endUpdate()',              () => store.endUpdate()],
                ['updateKey()',              () => store.updateKey(warm1, 99)],
                ['set()',                    () => store.set({totalCount: 99})],
                ['onPipelinePush()',         () => store.onPipelinePush({id: 1, score: 99})],
                ['destroy()',                () => store.destroy()]
            ];

            store.updateRows(changes, {
                seal: () => {
                    for (const [label, op] of unfilteredOps) {
                        expect(op, `${batchLabel}: ${label}`).toThrow(/updateRows seal is running/);
                        expect(store._items.map(item => store.getKey(item)), `${batchLabel} order after ${label}`).toEqual(initialOrder);
                        expect(store.count, `${batchLabel} count after ${label}`).toBe(5);
                        expect(store.allItems, `${batchLabel} allItems after ${label}`).toBeNull();
                        expect(store.totalCount, `${batchLabel} totalCount after ${label}`).toBe(0);
                        expect(store.currentPage, `${batchLabel} currentPage after ${label}`).toBe(3);
                        expect(store.pageSize, `${batchLabel} pageSize after ${label}`).toBe(10);
                        expect(store.sourceId, `${batchLabel} sourceId after ${label}`).toBeNull();
                        expect(store.remoteFilter, `${batchLabel} remoteFilter after ${label}`).toBe(false);
                        expect(store.remoteSort, `${batchLabel} remoteSort after ${label}`).toBe(false);
                        expect(store.autoSort, `${batchLabel} autoSort after ${label}`).toBe(true);
                        expect(store.url, `${batchLabel} url after ${label}`).toBeNull();
                        expect(store.model, `${batchLabel} model after ${label}`).toBe(initialModel);
                        expect(store.history, `${batchLabel} history after ${label}`).toBe(initialHistory);
                        expect(store.api, `${batchLabel} api after ${label}`).toBeNull();
                        expect(store.filters.length, `${batchLabel} filters after ${label}`).toBe(0);
                        expect(store.sorters.length, `${batchLabel} sorters after ${label}`).toBe(0);
                        expect(store.isLoaded, `${batchLabel} isLoaded after ${label}`).toBe(false);
                        expect(store.keyPropertyIndex, `${batchLabel} keyPropertyIndex after ${label}`).toBe(initialKeyIndex);
                        expect(store.writeOrigin, `${batchLabel} writeOrigin after ${label}`).toBe('local');
                        expect(store.isDestroying, `${batchLabel} isDestroying after ${label}`).toBe(false);
                        expect(Boolean(store.isDestroyed), `${batchLabel} isDestroyed after ${label}`).toBe(false);
                        expect(events, `${batchLabel} zero events during ${label}`).toEqual([])
                    }
                }
            });

            if (isEmpty) {
                expect(events, `${batchLabel} post-commit events`).toEqual([])
            } else {
                expect(events, `${batchLabel} post-commit events`).toEqual(['recordChange', 'rowsChange']);
                expect([warm1.score, store.getRow(2).score]).toEqual([7, 14])
            }

            // B. Filtered + sorted store controls (existing Filter/Sorter preservation + allItems direct mutations + own totalCount)
            const filtered = await createStore({
                      currentPage: 2,
                      filters    : [{property: 'active', value: true}],
                      sorters    : [{direction: 'ASC', property: 'score'}]
                  });

            filtered.totalCount = 42;

            const fEvents      = [],
                  origFilter   = filtered.filters[0],
                  origSorter   = filtered.sorters[0],
                  origVisOrder = filtered._items.map(item => filtered.getKey(item)),
                  origAllOrder = filtered.allItems._items.map(item => filtered.getKey(item));

            filtered.on({
                filter: () => fEvents.push('filter'),
                load  : () => fEvents.push('load'),
                mutate: () => fEvents.push('mutate'),
                sort  : () => fEvents.push('sort')
            });

            const filteredOps = [
                ['filtered clearSilent()',        () => filtered.clearSilent()],
                ['filtered clearSilent(false)',   () => filtered.clearSilent(false)],
                ['filtered setFilter(existing)',  () => filtered.setFilter({property: 'active', value: false})],
                ['filtered removeFilter(match)',  () => filtered.removeFilter({property: 'active'})],
                ['filtered clearFilters()',       () => filtered.clearFilters()],
                ['filtered clearSorters()',       () => filtered.clearSorters()],
                ['filtered totalCount (own) =',   () => { filtered.totalCount = 99 }],
                ['filtered onFilterChange()',     () => filtered.onFilterChange({})],
                ['filtered onSorterChange()',     () => filtered.onSorterChange({})],
                ['allItems.clearSilent()',        () => filtered.allItems.clearSilent()],
                ['allItems.move(1, 0)',           () => filtered.allItems.move(1, 0)],
                ['allItems.reverse()',            () => filtered.allItems.reverse()],
                ['allItems.splice(0, 1)',         () => filtered.allItems.splice(0, 1)],
                ['allItems.items =',              () => { filtered.allItems.items = [] }],
                ['allItems.totalCount =',         () => { filtered.allItems.totalCount = 99 }]
            ];

            filtered.updateRows(changes, {
                seal: () => {
                    for (const [label, op] of filteredOps) {
                        expect(op, `${batchLabel}: ${label}`).toThrow(/updateRows seal is running/);
                        expect(filtered._items.map(item => filtered.getKey(item)), `${batchLabel} visible order after ${label}`).toEqual(origVisOrder);
                        expect(filtered.allItems._items.map(item => filtered.getKey(item)), `${batchLabel} allItems order after ${label}`).toEqual(origAllOrder);
                        expect(filtered.filters[0], `${batchLabel} filter ref after ${label}`).toBe(origFilter);
                        expect(origFilter.value, `${batchLabel} filter value after ${label}`).toBe(true);
                        expect(filtered.sorters[0], `${batchLabel} sorter ref after ${label}`).toBe(origSorter);
                        expect(origSorter.direction, `${batchLabel} sorter dir after ${label}`).toBe('ASC');
                        expect(filtered.currentPage, `${batchLabel} currentPage after ${label}`).toBe(2);
                        expect(filtered.totalCount, `${batchLabel} own totalCount after ${label}`).toBe(42);
                        expect(filtered.allItems.totalCount, `${batchLabel} allItems totalCount after ${label}`).toBe(0);
                        expect(fEvents, `${batchLabel} zero events after ${label}`).toEqual([])
                    }
                }
            })
        }
    });

    test('preserves all ordinary Store writes after seal exits (both committed and throwing, non-empty and empty)', async () => {
        for (const mode of [
            {changes: [{key: 1, values: {score: 7}}, {key: 2, values: {score: 14}}], label: 'non-empty commit', throws: false},
            {changes: [{key: 1, values: {score: 7}}, {key: 2, values: {score: 14}}], label: 'non-empty throw',  throws: true},
            {changes: [],                                                             label: 'empty commit',     throws: false},
            {changes: [],                                                             label: 'empty throw',      throws: true}
        ]) {
            const store  = await createStore(),
                  events = [];

            store.on({
                filter: () => events.push('filter'),
                sort  : () => events.push('sort')
            });

            if (mode.throws) {
                expect(() => store.updateRows(mode.changes, {
                    seal: () => {
                        expect(() => { store.totalCount = 99 }).toThrow(/updateRows seal is running/);
                        throw new Error('exit seal via throw')
                    }
                }), mode.label).toThrow('exit seal via throw')
            } else {
                store.updateRows(mode.changes, {
                    seal: () => {
                        expect(() => { store.totalCount = 99 }).toThrow(/updateRows seal is running/)
                    }
                })
            }

            // Direct non-reactive and reactive config assignments work after guard exit
            store.totalCount   = 99;
            store.remoteFilter = true;
            store.remoteSort   = true;
            store.currentPage  = 4;
            store.pageSize     = 25;
            expect([store.totalCount, store.remoteFilter, store.remoteSort, store.currentPage, store.pageSize], mode.label)
                .toEqual([99, true, true, 4, 25]);

            store.remoteFilter = false;
            store.remoteSort   = false;

            // move + sort + filter + setFilter + removeFilter + clearFilters + items + clearSilent all work normally
            const beforeMove = store._items.map(item => store.getKey(item));

            store.move(2, 0);
            expect(store._items.map(item => store.getKey(item))[0], mode.label).toBe(beforeMove[2]);

            store.sort({direction: 'DESC', property: 'score'});
            expect(events.includes('sort'), mode.label).toBe(true);
            expect(store.sorters[0].direction, mode.label).toBe('DESC');

            store.filters = [{property: 'active', value: true}];
            expect(events.includes('filter'), mode.label).toBe(true);
            expect(store.count, mode.label).toBe(3);

            store.setFilter({property: 'active', value: false});
            expect(store.count, mode.label).toBe(2);

            expect(store.removeFilter({property: 'active'}), mode.label).toBe(true);
            expect(store.count, mode.label).toBe(5);

            store.items = [{active: true, details: {rank: 1}, id: 50, ms: 1, score: 50}];
            expect(store.count, mode.label).toBe(1);
            expect(store.get(50).score, mode.label).toBe(50);

            store.clearSilent();
            expect(store.count, mode.label).toBe(0);
            expect(store.allItems.count, mode.label).toBe(0)
        }
    });

    const createTreeStore = async (config={}) => {
        const tree = Neo.create(TreeStore, {
            autoInitRecords: false,
            model          : {
                module: TreeModel,
                fields: [
                    {name: 'id',    type: 'String'},
                    {name: 'score', type: 'Integer'}
                ]
            },
            data: [
                {id: 'p', score: 0, isLeaf: false, collapsed: true},
                {id: 'a', parentId: 'p', score: 1},
                {id: 'b', parentId: 'p', score: 2}
            ],
            ...config
        });

        owned.push(tree);
        await tree.ready();
        return tree
    };

    test('TreeStore: rolls back seal-hydrated raw rows in #allRecordsMap and #childrenMap across collapsed and expanded parents', async () => {
        // 1. Collapsed parent: get('a') inside failing seal restores raw row, score 1, structural maps, and membership
        const collapsed = await createTreeStore(),
              cEvents   = recordStoreEvents(collapsed),
              cRawA     = collapsed.getRow('a'),
              cTokenA   = collapsed.captureMembership('a');
        let   cLeaked = null;

        expect(collapsed._items.map(item => item.id)).toEqual(['p']);

        expect(() => collapsed.updateRows([{key: 'a', values: {score: 7}}], {
            seal: () => {
                cLeaked = collapsed.get('a');
                expect(RecordFactory.isRecord(cLeaked)).toBe(true);
                expect(cLeaked.score).toBe(7);
                throw new Error('collapsed tree seal failed')
            }
        })).toThrow('collapsed tree seal failed');

        expect(collapsed.getRow('a')).toBe(cRawA);
        expect(RecordFactory.isRecord(collapsed.getRow('a'))).toBe(false);
        expect(collapsed.getRow('a').score).toBe(1);
        expect(collapsed.hasMembership('a', cTokenA)).toBe(true);
        expect(collapsed.getRawChildren('p')[0]).toBe(cRawA);
        expect(collapsed._items.map(item => item.id)).toEqual(['p']);
        expect(cEvents).toEqual([]);

        // Displaced record is retired and cannot leak store events
        cLeaked.score = 999;
        expect(cEvents).toEqual([]);
        expect(collapsed.getRow('a').score).toBe(1);

        // Expanding after rollback projects the original raw row at score 1 with intact membership
        await collapsed.expand('p');
        expect(collapsed._items.map(item => item.id)).toEqual(['p', 'a', 'b']);
        expect(collapsed.getRow('a')).toBe(cRawA);
        expect(collapsed.getRow('a').score).toBe(1);
        expect(collapsed.hasMembership('a', cTokenA)).toBe(true);

        // 2. Expanded parent: getAt(1) inside failing seal rolls back and survives collapse('p') + expand('p')
        const expanded = await createTreeStore({
                  data: [
                      {id: 'p', score: 0, isLeaf: false, collapsed: false},
                      {id: 'a', parentId: 'p', score: 1},
                      {id: 'b', parentId: 'p', score: 2}
                  ]
              }),
              eEvents  = recordStoreEvents(expanded),
              eRawA    = expanded.getRow('a'),
              eTokenA  = expanded.captureMembership('a');
        let   eLeaked = null;

        expect(expanded._items.map(item => item.id)).toEqual(['p', 'a', 'b']);

        expect(() => expanded.updateRows([{key: 'a', values: {score: 7}}], {
            seal: () => {
                eLeaked = expanded.getAt(1);
                expect(RecordFactory.isRecord(eLeaked)).toBe(true);
                expect(eLeaked.score).toBe(7);
                throw new Error('expanded tree seal failed')
            }
        })).toThrow('expanded tree seal failed');

        expect(expanded.getRow('a')).toBe(eRawA);
        expect(RecordFactory.isRecord(expanded.getRow('a'))).toBe(false);
        expect(expanded.getRow('a').score).toBe(1);
        expect(expanded.hasMembership('a', eTokenA)).toBe(true);
        expect(expanded.getRawChildren('p')[0]).toBe(eRawA);
        expect(eEvents).toEqual([]);

        expanded.collapse('p');
        await expanded.expand('p');
        expect(expanded._items.map(item => item.id)).toEqual(['p', 'a', 'b']);
        expect(expanded.getRow('a')).toBe(eRawA);
        expect(RecordFactory.isRecord(expanded.getRow('a'))).toBe(false);
        expect(expanded.getRow('a').score).toBe(1);
        expect(expanded.hasMembership('a', eTokenA)).toBe(true);

        eEvents.length = 0;
        eLeaked.score = 999;
        expect(eEvents).toEqual([]);

        // 3. getChildren('p') inside failing seal restores structural child array and membership
        const viaChildren = await createTreeStore(),
              chRawA      = viaChildren.getRow('a'),
              chTokenA    = viaChildren.captureMembership('a');

        expect(() => viaChildren.updateRows([{key: 'a', values: {score: 7}}], {
            seal: () => {
                const children = viaChildren.getChildren('p');

                expect(children[0].score).toBe(7);
                throw new Error('children seal failed')
            }
        })).toThrow('children seal failed');

        expect(viaChildren.getRow('a')).toBe(chRawA);
        expect(viaChildren.getRow('a').score).toBe(1);
        expect(viaChildren.getRawChildren('p')[0]).toBe(chRawA);
        expect(viaChildren.hasMembership('a', chTokenA)).toBe(true);

        // 4. Committing seal that reads get('a') while collapsed keeps hydrated record live across expand('p')
        const committed = await createTreeStore(),
              cmTokenA  = committed.captureMembership('a');
        let   cmRecA = null;

        committed.updateRows([{key: 'a', values: {score: 7}}], {
            seal: () => {
                cmRecA = committed.get('a');
                expect(cmRecA.score).toBe(7)
            }
        });

        expect(committed.getRow('a')).toBe(cmRecA);
        expect(committed.hasMembership('a', cmTokenA)).toBe(true);
        expect(RecordFactory.isRecord(committed.getRow('b'))).toBe(false);

        await committed.expand('p');
        expect(committed.getRow('a')).toBe(cmRecA);
        expect(committed.getRow('a').score).toBe(7);
        expect(committed.hasMembership('a', cmTokenA)).toBe(true);
        expect(RecordFactory.isRecord(committed.getRow('b'))).toBe(false)
    });

    test('TreeStore: refuses filter() and doSort() before mutating tree contents, order, visibility, or count on populated and empty seals', async () => {
        for (const isEmpty of [false, true]) {
            const label   = isEmpty ? 'empty seal' : 'populated seal',
                  changes = isEmpty ? [] : [{key: 'a', values: {score: 7}}];

            // A. filter() with scores < 4 refuses before mutating _items, _keptNodes, count, or firing 'filter'
            const filteredTree = await createTreeStore({
                      filters: [{operator: '<', property: 'score', value: 4}],
                      data   : [
                          {id: 'a', score: 1},
                          {id: 'b', score: 2},
                          {id: 'c', score: 3}
                      ]
                  }),
                  fEvents      = recordStoreEvents(filteredTree);

            expect(filteredTree._items.map(item => item.id), `${label} initial visible`).toEqual(['a', 'b', 'c']);
            expect(filteredTree.count, `${label} initial count`).toBe(3);

            expect(() => filteredTree.updateRows(changes, {
                seal: () => {
                    filteredTree.filter()
                }
            }), `${label}: filter()`).toThrow(/updateRows seal is running/);

            expect(filteredTree._items.map(item => item.id), `${label} items unchanged after filter()`).toEqual(['a', 'b', 'c']);
            expect(filteredTree.count, `${label} count unchanged after filter()`).toBe(3);
            expect(filteredTree.isKept('a'), `${label} a stays kept`).toBe(true);
            expect(filteredTree.getRow('a').score, `${label} a score rolled back`).toBe(1);
            expect(fEvents, `${label} zero filter events`).toEqual([]);

            // B. doSort() ascending refuses before reordering #childrenMap or _items, and rolls back a to 1
            const sortedTree = await createTreeStore({
                      sorters: [{direction: 'ASC', property: 'score'}],
                      data   : [
                          {id: 'a', score: 1},
                          {id: 'b', score: 2},
                          {id: 'c', score: 3}
                      ]
                  }),
                  sEvents    = recordStoreEvents(sortedTree);

            expect(sortedTree._items.map(item => item.id), `${label} initial sort order`).toEqual(['a', 'b', 'c']);

            expect(() => sortedTree.updateRows(changes, {
                seal: () => {
                    sortedTree.doSort()
                }
            }), `${label}: doSort()`).toThrow(/updateRows seal is running/);

            expect(sortedTree._items.map(item => item.id), `${label} _items order unchanged after doSort()`).toEqual(['a', 'b', 'c']);
            expect(sortedTree.getRawChildren('root').map(item => item.id), `${label} #childrenMap order unchanged after doSort()`).toEqual(['a', 'b', 'c']);
            expect(sortedTree._items.map(item => item.score), `${label} scores rolled back after doSort()`).toEqual([1, 2, 3]);
            expect(sortedTree.count, `${label} count unchanged after doSort()`).toBe(3);
            expect(sEvents, `${label} zero sort events`).toEqual([])
        }
    });

    test('TreeStore: refuses all TreeStore mutator overrides before hydration or structural mutation during seal', async () => {
        for (const isEmpty of [false, true]) {
            const label   = isEmpty ? 'empty seal' : 'populated seal',
                  changes = isEmpty ? [] : [{key: 'a', values: {score: 7}}],
                  tree    = await createTreeStore({
                      data: [
                          {id: 'p', score: 0, isLeaf: false, collapsed: false},
                          {id: 'a', parentId: 'p', score: 1},
                          {id: 'b', parentId: 'p', score: 2},
                          {id: 'q', score: 5, isLeaf: false, collapsed: true},
                          {id: 'c', parentId: 'q', score: 3}
                      ]
                  }),
                  events  = [];

            tree.on({
                filter    : () => events.push('filter'),
                load      : () => events.push('load'),
                mutate    : () => events.push('mutate'),
                rowsChange: () => events.push('rowsChange'),
                sort      : () => events.push('sort'),
                updateKey : () => events.push('updateKey')
            });

            const ops = [
                ['filter()',            () => tree.filter()],
                ['doSort()',            () => tree.doSort()],
                ['clearFilters()',      () => tree.clearFilters()],
                ['clear()',             () => tree.clear()],
                ['clearSilent()',       () => tree.clearSilent()],
                ['collapse(p)',         () => tree.collapse('p')],
                ['collapseAll()',       () => tree.collapseAll()],
                ['expand(q)',           () => tree.expand('q')],
                ['expandAll()',         () => tree.expandAll()],
                ['toggle(p)',           () => tree.toggle('p')],
                ['toggle(q)',           () => tree.toggle('q')],
                ['splice(0, 1)',        () => tree.splice(0, 1)],
                ['remove(a)',           () => tree.remove('a')],
                ['add(x)',              () => tree.add({id: 'x', score: 9})],
                ['insertNode(x)',       () => tree.insertNode({id: 'x', score: 9}, {parentId: 'p'})],
                ['moveNode(a -> q)',    () => tree.moveNode({nodeOrKey: 'a', targetParentId: 'q'})],
                ['moveNode(no-op)',     () => tree.moveNode({nodeOrKey: 'a', targetParentId: 'p'})],
                ['materializePath()',   () => tree.materializePath('Group/Leaf')],
                ['updateKey(a -> z)',   () => tree.updateKey(tree.getRow('a'), 'z')],
                ['updateKeyMaps(same)', () => tree.updateKeyMaps(tree.getRow('a'), 'a')],
                ['updateSiblingStats',  () => tree.updateSiblingStats('p')],
                ['pathNormalizer =',    () => { tree.pathNormalizer = {separator: '.'} }],
                ['history =',           () => { tree.history = {module: StoreHistory} }],
                ['singleExpand =',      () => { tree.singleExpand = true }],
                ['destroy()',           () => tree.destroy()]
            ];

            tree.updateRows(changes, {
                seal: () => {
                    for (const [opLabel, op] of ops) {
                        expect(op, `${label}: ${opLabel}`).toThrow(/updateRows seal is running/);
                        expect(tree._items.map(item => item.id), `${label} visible after ${opLabel}`).toEqual(['p', 'a', 'b', 'q']);
                        expect(tree.count, `${label} count after ${opLabel}`).toBe(4);
                        expect(tree.getRawChildren('p').map(item => item.id), `${label} p children after ${opLabel}`).toEqual(['a', 'b']);
                        expect(tree.getRawChildren('q').map(item => item.id), `${label} q children after ${opLabel}`).toEqual(['c']);
                        expect(RecordFactory.isRecord(tree.getRow('p')), `${label} p stays raw after ${opLabel}`).toBe(false);
                        expect(RecordFactory.isRecord(tree.getRow('q')), `${label} q stays raw after ${opLabel}`).toBe(false);
                        expect(tree.getRow('p').collapsed, `${label} p stays expanded after ${opLabel}`).toBe(false);
                        expect(tree.getRow('q').collapsed, `${label} q stays collapsed after ${opLabel}`).toBe(true);
                        expect(tree.pathNormalizer, `${label} pathNormalizer after ${opLabel}`).toBeNull();
                        expect(tree.singleExpand, `${label} singleExpand after ${opLabel}`).toBe(false);
                        expect(Boolean(tree.isDestroyed), `${label} not destroyed after ${opLabel}`).toBe(false);
                        expect(events, `${label} zero events after ${opLabel}`).toEqual([])
                    }
                }
            });

            if (isEmpty) {
                expect(events).toEqual([])
            } else {
                expect(events).toEqual(['rowsChange']);
                expect(tree.getRow('a').score).toBe(7)
            }
        }
    });

    test('TreeStore: ordinary filter(), doSort(), collapse(), expand(), and get() continue working normally after seal exits', async () => {
        for (const mode of [
            {changes: [{key: 'a', values: {score: 7}}], label: 'populated commit', throws: false},
            {changes: [{key: 'a', values: {score: 7}}], label: 'populated throw',  throws: true},
            {changes: [],                               label: 'empty commit',     throws: false},
            {changes: [],                               label: 'empty throw',      throws: true}
        ]) {
            const tree = await createTreeStore({
                data: [
                    {id: 'p', score: 10, isLeaf: false, collapsed: true},
                    {id: 'a', parentId: 'p', score: 1},
                    {id: 'b', parentId: 'p', score: 3},
                    {id: 'c', parentId: 'p', score: 2}
                ]
            });

            if (mode.throws) {
                expect(() => tree.updateRows(mode.changes, {
                    seal: () => {
                        expect(() => tree.filter()).toThrow(/updateRows seal is running/);
                        throw new Error('exit tree seal')
                    }
                }), mode.label).toThrow('exit tree seal')
            } else {
                tree.updateRows(mode.changes, {
                    seal: () => {
                        expect(() => tree.doSort()).toThrow(/updateRows seal is running/)
                    }
                })
            }

            await tree.expand('p');
            expect(tree._items.map(item => item.id), mode.label).toEqual(['p', 'a', 'b', 'c']);

            tree.sorters = [{direction: 'ASC', property: 'score'}];
            tree.doSort();
            const expectedSorted = !mode.throws && mode.changes.length ? ['p', 'c', 'b', 'a'] : ['p', 'a', 'c', 'b'];

            expect(tree._items.map(item => item.id), mode.label).toEqual(expectedSorted);

            tree.filters = [{operator: '<', property: 'score', value: 3}];
            expect(tree.isKept('b'), mode.label).toBe(false);
            expect(tree.isKept('c'), mode.label).toBe(true);
            tree.clearFilters();
            expect(tree.count, mode.label).toBe(4);

            tree.collapse('p');
            expect(tree._items.map(item => item.id), mode.label).toEqual(['p']);

            const recA = tree.get('a');

            expect(RecordFactory.isRecord(recA), mode.label).toBe(true);
            expect(recA.score, mode.label).toBe(!mode.throws && mode.changes.length ? 7 : 1)
        }
    })
});
