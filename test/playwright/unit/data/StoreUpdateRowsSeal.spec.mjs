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
    })
});
