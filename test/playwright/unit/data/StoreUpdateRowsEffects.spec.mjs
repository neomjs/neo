/**
 * @file test/playwright/unit/data/StoreUpdateRowsEffects.spec.mjs
 * @summary Verifies that `Neo.data.Store#updateRowBatch` pauses `EffectManager` across row adoption and
 * filter/sorter reapplication, flushes queued reactive `Effect`s once with settled visible state and
 * `isUpdatingRows === false` strictly before `rowsChange` (or defers to any enclosing `EffectManager.pause()`
 * such as `Neo.batch()`, an outer `set()`, or an `afterSet…()` hook), keeps unrelated visible-only effects
 * asleep on hidden-row batches, returns effect errors in `result.errors`, and logs queued effect errors on
 * abnormal throw-out.
 *
 * @see Neo.data.Store#updateRowBatch
 * @see Neo.core.EffectManager#resume
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreUpdateRowsEffectsTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Base           from '../../../../src/core/Base.mjs';
import Config         from '../../../../src/core/Config.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';

class BatchTriggerHost extends Base {
    static config = {
        className: 'Test.Unit.Data.StoreUpdateRowsEffects.BatchTriggerHost',
        onTrigger: null,
        step_    : 0
    }

    afterSetStep(value, oldValue) {
        if (oldValue !== undefined) {
            this.onTrigger?.(value)
        }
    }
}

BatchTriggerHost = Neo.setupClass(BatchTriggerHost);

test.describe('Store#updateRowBatch Effect pause and flush', () => {
    let owned, cleanups;

    test.beforeEach(() => {
        owned    = [];
        cleanups = []
    });

    test.afterEach(() => {
        cleanups.reverse().forEach(fn => fn());
        owned.reverse().forEach(instance => instance && !instance.isDestroyed && instance.destroy())
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const ids = store => store.items.map(item => item.id);

    const createFixture = async (config={}) => {
        const store = track(Neo.create(Store, {
            autoInitRecords: false,
            filters        : [{property: 'active', value: true, reapplyOnRecordChange: true}],
            sorters        : [{property: 'score', direction: 'DESC', reapplyOnRecordChange: true}],
            model          : {
                module: Model,
                fields: [
                    {name: 'id',     type: 'Integer'},
                    {name: 'score',  type: 'Integer'},
                    {name: 'active', type: 'Boolean'},
                    {name: 'double', type: 'Integer', calculate: data => data.score * 2}
                ]
            },
            data: Array.from({length: 6}, (_, i) => ({
                id    : i + 1,
                score : i + 1,
                active: i % 2 === 0
            })),
            ...config
        }));

        await store.ready();

        const visibleKeys = new Config(ids(store)),
              syncVisible = () => visibleKeys.set(ids(store));

        store.on({
            filter: syncVisible,
            mutate: syncVisible,
            sort  : syncVisible
        });

        return {store, visibleKeys}
    };

    for (const autoInitRecords of [false, true]) {
        test(`settled state and pre-rowsChange ordering on mixed-row sort/filter batch (eager=${autoInitRecords})`, async () => {
            const {store, visibleKeys} = await createFixture({autoInitRecords}),
                  row1                 = store.get(1),
                  provider             = track(Neo.create(StateProvider, {data: {row1}})),
                  timeline             = [],
                  recordSnapshots      = [],
                  visibleSnapshots     = [],
                  combinedSnapshots    = [];

            expect(ids(store)).toEqual([5, 3, 1]);

            const recordEffect = track(new Effect(() => {
                const score = provider.getData('row1.score');
                recordSnapshots.push({
                    ids           : ids(store),
                    isUpdatingRows: store.isUpdatingRows,
                    score
                });
                timeline.push(['effect:record', score, ids(store), store.isUpdatingRows])
            }));

            const visibleEffect = track(new Effect(() => {
                const visible = visibleKeys.get();
                visibleSnapshots.push({
                    ids           : ids(store),
                    isUpdatingRows: store.isUpdatingRows,
                    score         : row1.score,
                    visible
                });
                timeline.push(['effect:visible', row1.score, visible, store.isUpdatingRows])
            }));

            const combinedEffect = track(new Effect(() => {
                const score   = provider.getData('row1.score'),
                      visible = visibleKeys.get();

                combinedSnapshots.push({
                    ids           : ids(store),
                    isUpdatingRows: store.isUpdatingRows,
                    score,
                    visible
                });
                timeline.push(['effect:combined', score, visible, store.isUpdatingRows])
            }));

            store.on('rowsChange', data => {
                timeline.push(['rowsChange', row1.score, ids(store), store.isUpdatingRows, data.origin])
            });

            // Reset initial construction runs
            timeline.length          = 0;
            recordSnapshots.length   = 0;
            visibleSnapshots.length  = 0;
            combinedSnapshots.length = 0;

            store.updateRows([
                {key: 1, values: {score: 9}},
                {key: 2, values: {active: true}},
                {key: 5, values: {active: false}}
            ]);

            expect(recordSnapshots, 'record Effect wakes once with settled [1, 3, 2], score 9, isUpdatingRows=false').toEqual([
                {ids: [1, 3, 2], isUpdatingRows: false, score: 9}
            ]);
            expect(visibleSnapshots, 'visible Effect wakes once with settled [1, 3, 2], score 9, isUpdatingRows=false').toEqual([
                {ids: [1, 3, 2], isUpdatingRows: false, score: 9, visible: [1, 3, 2]}
            ]);
            expect(combinedSnapshots, 'combined Effect wakes once (never twice) with settled state').toEqual([
                {ids: [1, 3, 2], isUpdatingRows: false, score: 9, visible: [1, 3, 2]}
            ]);
            expect(timeline, 'all woken Effects execute strictly before rowsChange').toEqual([
                ['effect:record',   9, [1, 3, 2], false],
                ['effect:combined', 9, [1, 3, 2], false],
                ['effect:visible',  9, [1, 3, 2], false],
                ['rowsChange',      9, [1, 3, 2], false, 'local']
            ]);
            expect(EffectManager.pauseCounter).toBe(0);

            if (!autoInitRecords) {
                const raw2 = store.allItems._items.find(item => item.id === 2),
                      raw5 = store.allItems._items.find(item => item.id === 5);

                expect(RecordFactory.isRecord(raw2), 'raw row 2 stayed raw').toBe(false);
                expect(RecordFactory.isRecord(raw5), 'raw row 5 stayed raw').toBe(false)
            }

            expect(recordEffect.isDestroyed).toBe(false);
            expect(visibleEffect.isDestroyed).toBe(false);
            expect(combinedEffect.isDestroyed).toBe(false)
        })
    }

    test('single-wake and pre-rowsChange ordering hold across all 4 write origins (local, history, hydrate, sync)', async () => {
        const {store, visibleKeys} = await createFixture({autoInitRecords: true, history: {module: StoreHistory}}),
              row1                 = store.get(1),
              scoreConfig          = new Config(row1.score),
              timeline             = [];

        cleanups.push(RecordFactory.observeRecord(row1, data => scoreConfig.set(data.record.score)));

        track(new Effect(() => {
            const score = scoreConfig.get();
            timeline.push(['effect:record', score, ids(store), store.isUpdatingRows])
        }));

        track(new Effect(() => {
            const visible = visibleKeys.get();
            timeline.push(['effect:visible', row1.score, visible, store.isUpdatingRows])
        }));

        track(new Effect(() => {
            const score   = scoreConfig.get(),
                  visible = visibleKeys.get();

            timeline.push(['effect:combined', score, visible, store.isUpdatingRows])
        }));

        store.on('rowsChange', data => {
            timeline.push(['rowsChange', row1.score, ids(store), store.isUpdatingRows, data.origin])
        });

        // 1. local origin
        timeline.length = 0;
        store.updateRows([
            {key: 1, values: {score: 9}},
            {key: 2, values: {active: true}},
            {key: 5, values: {active: false}}
        ]);

        expect(timeline, 'local origin flushes each Effect once before rowsChange').toEqual([
            ['effect:record',   9, [1, 3, 2], false],
            ['effect:combined', 9, [1, 3, 2], false],
            ['effect:visible',  9, [1, 3, 2], false],
            ['rowsChange',      9, [1, 3, 2], false, 'local']
        ]);

        // 2. history origin (undo + redo via StoreHistory -> updateRowsSealed)
        timeline.length = 0;
        expect(store.history.undo()).toEqual({status: 'committed'});

        expect(timeline, 'history undo flushes each Effect once before rowsChange').toEqual([
            ['effect:record',   1, [5, 3, 1], false],
            ['effect:combined', 1, [5, 3, 1], false],
            ['effect:visible',  1, [5, 3, 1], false],
            ['rowsChange',      1, [5, 3, 1], false, 'history']
        ]);

        timeline.length = 0;
        expect(store.history.redo()).toEqual({status: 'committed'});

        expect(timeline, 'history redo flushes each Effect once before rowsChange').toEqual([
            ['effect:record',   9, [1, 3, 2], false],
            ['effect:combined', 9, [1, 3, 2], false],
            ['effect:visible',  9, [1, 3, 2], false],
            ['rowsChange',      9, [1, 3, 2], false, 'history']
        ]);

        // 3. hydrate origin
        timeline.length = 0;
        store.runWithWriteOrigin('hydrate', () => {
            store.updateRows([
                {key: 1, values: {score: 2}},
                {key: 4, values: {active: true}},
                {key: 2, values: {active: false}}
            ])
        });

        expect(timeline, 'hydrate origin flushes each Effect once before rowsChange').toEqual([
            ['effect:record',   2, [4, 3, 1], false],
            ['effect:combined', 2, [4, 3, 1], false],
            ['effect:visible',  2, [4, 3, 1], false],
            ['rowsChange',      2, [4, 3, 1], false, 'hydrate']
        ]);

        // 4. sync origin
        timeline.length = 0;
        store.runWithWriteOrigin('sync', () => {
            store.updateRows([
                {key: 1, values: {score: 10}},
                {key: 6, values: {active: true}},
                {key: 4, values: {active: false}}
            ])
        });

        expect(timeline, 'sync origin flushes each Effect once before rowsChange').toEqual([
            ['effect:record',   10, [1, 6, 3], false],
            ['effect:combined', 10, [1, 6, 3], false],
            ['effect:visible',  10, [1, 6, 3], false],
            ['rowsChange',      10, [1, 6, 3], false, 'sync']
        ]);
        expect(EffectManager.pauseCounter).toBe(0)
    });

    test('outer caller Neo.batch fires rowsChange synchronously per write and flushes Effects once on exit', async () => {
        const {store, visibleKeys} = await createFixture({autoInitRecords: true}),
              row1                 = store.get(1),
              provider             = track(Neo.create(StateProvider, {data: {row1}})),
              timeline             = [];

        track(new Effect(() => {
            const score = provider.getData('row1.score');
            timeline.push(['effect:record', score, ids(store), store.isUpdatingRows])
        }));

        track(new Effect(() => {
            const visible = visibleKeys.get();
            timeline.push(['effect:visible', row1.score, visible, store.isUpdatingRows])
        }));

        store.on('rowsChange', () => {
            timeline.push(['rowsChange', row1.score, ids(store), store.isUpdatingRows])
        });

        timeline.length = 0;

        Neo.batch(() => {
            store.updateRows([
                {key: 1, values: {score: 9}},
                {key: 2, values: {active: true}},
                {key: 5, values: {active: false}}
            ]);

            expect(timeline, 'first write emits rowsChange synchronously at 9 without flushing Effects').toEqual([
                ['rowsChange', 9, [1, 3, 2], false]
            ]);

            store.updateRows([
                {key: 1, values: {score: 8}},
                {key: 4, values: {active: true}}
            ]);

            expect(timeline, 'second write emits rowsChange synchronously at 8 without flushing Effects').toEqual([
                ['rowsChange', 9, [1, 3, 2], false],
                ['rowsChange', 8, [1, 4, 3, 2], false]
            ])
        });

        expect(timeline, 'both Effects flush once at 8 when outer Neo.batch exits').toEqual([
            ['rowsChange',     9, [1, 3, 2], false],
            ['rowsChange',     8, [1, 4, 3, 2], false],
            ['effect:record',  8, [1, 4, 3, 2], false],
            ['effect:visible', 8, [1, 4, 3, 2], false]
        ]);
        expect(EffectManager.pauseCounter).toBe(0);

        // Enclosing Base#set() / afterSet…() hook also defers effect flush until the outermost pause ends
        timeline.length = 0;

        const host = track(Neo.create(BatchTriggerHost, {
            onTrigger: value => {
                store.updateRows([{key: 1, values: {score: value}}]);
                expect(timeline, 'rowsChange fires synchronously inside afterSet while Effects stay deferred').toEqual([
                    ['rowsChange', value, [1, 4, 3, 2], false]
                ])
            }
        }));

        host.set({step: 12});

        expect(timeline, 'Effect flushes once after enclosing set()/afterSet exits').toEqual([
            ['rowsChange',    12, [1, 4, 3, 2], false],
            ['effect:record', 12, [1, 4, 3, 2], false]
        ]);
        expect(EffectManager.pauseCounter).toBe(0)
    });

    test('hidden-sibling silence: visible-only Effects stay asleep when a batch only updates hidden rows', async () => {
        // Case A: default filterMode ('primitive'), hidden rows updated on sorted field
        const {store, visibleKeys} = await createFixture({autoInitRecords: true}),
              provider             = track(Neo.create(StateProvider, {
                  data: {
                      row1: store.get(1),
                      row2: store.allItems.get(2),
                      row3: store.get(3),
                      row5: store.get(5)
                  }
              }));

        let visibleRecordRuns = 0,
            visibleKeysRuns   = 0,
            visibleCountRuns  = 0,
            hiddenRecordRuns  = 0;

        track(new Effect(() => {
            visibleRecordRuns++;
            provider.getData('row1.score');
            provider.getData('row3.score');
            provider.getData('row5.score')
        }));

        track(new Effect(() => {
            visibleKeysRuns++;
            visibleKeys.get()
        }));

        track(new Effect(() => {
            visibleCountRuns++;
            store.count
        }));

        track(new Effect(() => {
            hiddenRecordRuns++;
            provider.getData('row2.score')
        }));

        visibleRecordRuns = visibleKeysRuns = visibleCountRuns = hiddenRecordRuns = 0;

        store.updateRows([
            {key: 2, values: {score: 99}},
            {key: 4, values: {score: 88}},
            {key: 6, values: {score: 77}}
        ]);

        expect(visibleRecordRuns, 'visible-record Effect stays asleep').toBe(0);
        expect(visibleKeysRuns, 'visible-keys Effect stays asleep').toBe(0);
        expect(visibleCountRuns, 'visible-count Effect stays asleep').toBe(0);
        expect(hiddenRecordRuns, 'control: hidden-row Effect wakes once').toBe(1);
        expect(ids(store)).toEqual([5, 3, 1]);

        // Case B: opted-in score filter re-evaluates on hidden rows without changing visible membership/order
        const reevalStore = track(Neo.create(Store, {
            autoInitRecords: true,
            filters        : [{
                operator             : '>=',
                property             : 'score',
                reapplyOnRecordChange: true,
                value                : 10
            }],
            sorters: [{property: 'score', direction: 'DESC', reapplyOnRecordChange: true}],
            model  : {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'score', type: 'Integer'}
                ]
            },
            data: [
                {id: 1, score: 10},
                {id: 2, score: 2},
                {id: 3, score: 30},
                {id: 4, score: 4},
                {id: 5, score: 50}
            ]
        }));

        await reevalStore.ready();
        expect(ids(reevalStore)).toEqual([5, 3, 1]);

        const reevalVisibleKeys = new Config(ids(reevalStore)),
              syncReevalVisible = () => reevalVisibleKeys.set(ids(reevalStore)),
              hidden2           = reevalStore.allItems.get(2),
              hidden2Score      = new Config(hidden2.score);

        reevalStore.on({filter: syncReevalVisible, mutate: syncReevalVisible, sort: syncReevalVisible});
        cleanups.push(RecordFactory.observeRecord(hidden2, data => hidden2Score.set(data.record.score)));

        let reevalItemsRuns   = 0,
            reevalVisibleRuns = 0,
            reevalHiddenRuns  = 0;

        track(new Effect(() => {
            reevalItemsRuns++;
            reevalStore.items.map(item => item.id);
            reevalStore.count
        }));

        track(new Effect(() => {
            reevalVisibleRuns++;
            reevalVisibleKeys.get()
        }));

        track(new Effect(() => {
            reevalHiddenRuns++;
            hidden2Score.get()
        }));

        reevalItemsRuns = reevalVisibleRuns = reevalHiddenRuns = 0;

        // Re-order hidden rows 2 and 4 beneath the filter threshold: filter reapplies, visible [5, 3, 1] is unchanged
        reevalStore.updateRows([
            {key: 2, values: {score: 8}},
            {key: 4, values: {score: 1}}
        ]);

        expect(reevalItemsRuns, 'store.items/count Effect stays asleep when hidden rows stay filtered out').toBe(0);
        expect(reevalVisibleRuns, 'visibleKeys Effect stays asleep when filter pass preserves visible order').toBe(0);
        expect(reevalHiddenRuns, 'control: hidden row Effect still wakes once').toBe(1);
        expect(ids(reevalStore)).toEqual([5, 3, 1])
    });

    test('sibling-survives-throw, rowsChange delivery, errors returned in result.errors, and pauseCounter balance', async () => {
        const {store, visibleKeys} = await createFixture({autoInitRecords: true, history: {module: StoreHistory}}),
              row1                 = store.get(1),
              provider             = track(Neo.create(StateProvider, {data: {row1}})),
              recordErr            = new Error('recordChange listener boom'),
              err1                 = new Error('effect 1 boom'),
              err3                 = new Error('effect 3 boom'),
              timeline             = [];

        let failRecord  = false,
            failEffect1 = true,
            failEffect3 = false;

        store.on('recordChange', data => {
            if (failRecord && data.record === row1) {
                throw recordErr
            }
        });

        track(new Effect(() => {
            const score = provider.getData('row1.score');

            if (score > 1) {
                timeline.push(['effect:1', score, ids(store), store.isUpdatingRows]);

                if (failEffect1) {
                    throw err1
                }
            }
        }));

        track(new Effect(() => {
            const visible = visibleKeys.get(),
                  score   = provider.getData('row1.score');

            if (score > 1) {
                timeline.push(['effect:2', score, visible, store.isUpdatingRows])
            }
        }));

        track(new Effect(() => {
            const score = provider.getData('row1.score');

            if (score > 1 && failEffect3) {
                timeline.push(['effect:3', score, ids(store), store.isUpdatingRows]);
                throw err3
            }
        }));

        store.on('rowsChange', () => {
            timeline.push(['rowsChange', row1.score, ids(store), store.isUpdatingRows])
        });

        // 1. Single throwing Effect: returned in result.errors (no throw), sibling Effect and rowsChange still run
        timeline.length = 0;

        const singleResult = store.updateRows([
            {key: 1, values: {score: 9}},
            {key: 2, values: {active: true}},
            {key: 5, values: {active: false}}
        ]);

        expect(singleResult, 'single throwing effect is returned in result.errors without throwing').toEqual({
            errors : [err1],
            missing: []
        });
        expect(timeline, 'sibling effect runs with settled state and rowsChange still fires after effects').toEqual([
            ['effect:1',   9, [1, 3, 2], false],
            ['effect:2',   9, [1, 3, 2], false],
            ['rowsChange', 9, [1, 3, 2], false]
        ]);
        expect(EffectManager.pauseCounter).toBe(0);
        expect(store.isUpdatingRows).toBe(false);
        expect(store.history.admitting).toBe(false);

        // 2. Two throwing Effects + throwing recordChange subscriber: all returned in order in result.errors
        timeline.length = 0;
        failRecord      = true;
        failEffect1     = true;
        failEffect3     = true;

        const multiResult = store.updateRows([
            {key: 1, values: {score: 8}},
            {key: 4, values: {active: true}}
        ]);

        expect(multiResult, 'recordChange and multiple Effect errors come back in order in result.errors').toEqual({
            errors : [recordErr, err1, err3],
            missing: []
        });
        expect(timeline).toEqual([
            ['effect:1',   8, [1, 4, 3, 2], false],
            ['effect:2',   8, [1, 4, 3, 2], false],
            ['effect:3',   8, [1, 4, 3, 2], false],
            ['rowsChange', 8, [1, 4, 3, 2], false]
        ]);
        expect(EffectManager.pauseCounter).toBe(0);
        expect(store.isUpdatingRows).toBe(false);
        expect(store.history.admitting).toBe(false);

        // 3. Store is not wedged: subsequent healthy batch succeeds cleanly with empty errors
        timeline.length = 0;
        failRecord      = false;
        failEffect1     = false;
        failEffect3     = false;

        const cleanResult = store.updateRows([{key: 1, values: {score: 7}}]);

        expect(cleanResult).toEqual({errors: [], missing: []});
        expect(timeline).toEqual([
            ['effect:1',   7, [1, 4, 3, 2], false],
            ['effect:2',   7, [1, 4, 3, 2], false],
            ['rowsChange', 7, [1, 4, 3, 2], false]
        ]);
        expect(EffectManager.pauseCounter).toBe(0)
    });

    test('abnormal throw-out balances pauseCounter and logs queued Effect errors via Neo.logError without masking the write exception', async () => {
        // 1. Mid-batch converter throw inside writeRows (no Effects queued -> Neo.logError not called)
        const store = track(Neo.create(Store, {
            autoInitRecords: true,
            model          : {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'score', type: 'Integer'},
                    {name: 'grade', convert: value => {
                        if (value === 'refused') throw new Error('refused grade');
                        return value
                    }}
                ]
            },
            data: [
                {id: 1, score: 1, grade: 'A'},
                {id: 2, score: 2, grade: 'B'}
            ]
        }));

        await store.ready();

        const provider = track(Neo.create(StateProvider, {data: {row1: store.get(1)}})),
              seen     = [],
              logSpy   = Neo.logError,
              logged   = [];

        track(new Effect(() => seen.push(provider.getData('row1.score'))));
        seen.length = 0;

        Neo.logError = error => logged.push(error);

        try {
            expect(() => store.updateRows([
                {key: 1, values: {score: 10}},
                {key: 2, values: {grade: 'refused'}}
            ])).toThrow('refused grade')
        } finally {
            Neo.logError = logSpy
        }

        expect(logged, 'rolled-back writeRows queued no Effects to log').toEqual([]);
        expect(EffectManager.pauseCounter, 'pauseCounter balanced after writeRows failure').toBe(0);
        expect(store.isUpdatingRows).toBe(false);
        expect(seen, 'rolled-back batch did not wake Effect').toEqual([]);

        // Subsequent batch still flushes normally
        expect(store.updateRows([{key: 1, values: {score: 15}}])).toEqual({errors: [], missing: []});
        expect(seen).toEqual([15]);
        expect(EffectManager.pauseCounter).toBe(0);

        // 2. Mid-batch throw inside #reapply after writeRows queued a throwing Effect and a healthy sibling Effect
        let   explodeFilter = false;
        const filterErr     = new Error('filter exploded'),
              effectErr     = new Error('queued effect boom'),
              siblingSeen   = [];

        const reapplyStore = track(Neo.create(Store, {
            autoInitRecords: true,
            history        : {module: StoreHistory},
            filters        : [{
                fields  : ['score'],
                filterBy: () => {
                    if (explodeFilter) throw filterErr;
                    return false
                },
                reapplyOnRecordChange: true
            }],
            model: {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'score', type: 'Integer'}
                ]
            },
            data: [{id: 1, score: 1}]
        }));

        await reapplyStore.ready();

        const reapplyProvider = track(Neo.create(StateProvider, {data: {row1: reapplyStore.get(1)}}));

        track(new Effect(() => {
            if (reapplyProvider.getData('row1.score') === 99) {
                throw effectErr
            }
        }));

        track(new Effect(() => {
            const score = reapplyProvider.getData('row1.score');

            if (score === 99) {
                siblingSeen.push(score)
            }
        }));

        explodeFilter = true;
        logged.length = 0;
        Neo.logError  = error => logged.push(error);

        try {
            expect(() => reapplyStore.updateRows([{key: 1, values: {score: 99}}])).toThrow(filterErr)
        } finally {
            Neo.logError = logSpy
        }

        expect(logged, 'queued Effect error is logged via Neo.logError instead of swallowed or masking filterErr').toEqual([effectErr]);
        expect(siblingSeen, 'healthy sibling Effect still flushed during abnormal resume').toEqual([99]);
        expect(EffectManager.pauseCounter, 'pauseCounter balanced after #reapply failure').toBe(0);
        expect(reapplyStore.isUpdatingRows).toBe(false);
        expect(reapplyStore.history.admitting, 'history admission still delivered after #reapply failure').toBe(false)
    })
});
