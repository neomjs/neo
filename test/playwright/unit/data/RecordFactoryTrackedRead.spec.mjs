/**
 * @file test/playwright/unit/data/RecordFactoryTrackedRead.spec.mjs
 * @summary Covers explicit tracked record-field reads (`Neo.data.RecordFactory#readField`),
 * inert record getters, shared per-instance subscription points, write-origin preservation,
 * virtual and calculated field reactivity, spread-copy instance isolation, sweep release on
 * outermost batch exit and microtask fallback, scroll boundedness, and EffectManager layer purity.
 *
 * @see Neo.data.RecordFactory#readField
 * @see Neo.core.EffectManager#addAfterFlushHook
 */
import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'RecordFactoryTrackedReadTest'
    },
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    }
});

import {readFileSync}     from 'node:fs';
import {test, expect}     from '@playwright/test';
import {internalId}       from '../../../../src/core/ConfigSymbols.mjs';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Config             from '../../../../src/core/Config.mjs';
import Effect             from '../../../../src/core/Effect.mjs';
import EffectManager      from '../../../../src/core/EffectManager.mjs';
import Model              from '../../../../src/data/Model.mjs';
import RecordFactory      from '../../../../src/data/RecordFactory.mjs';
import Store              from '../../../../src/data/Store.mjs';
import StoreHistory       from '../../../../src/data/StoreHistory.mjs';
import FunctionalBase     from '../../../../src/functional/component/Base.mjs';
import useMemo            from '../../../../src/functional/useMemo.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

test.describe('Neo.data.RecordFactory explicit tracked record-field reads', () => {
    let owned, cleanups;

    test.beforeEach(() => {
        owned    = [];
        cleanups = []
    });

    test.afterEach(async () => {
        cleanups.reverse().forEach(fn => fn());
        owned.reverse().forEach(instance => instance && !instance.isDestroyed && instance.destroy());
        await Promise.resolve();
        expect(EffectManager.pauseCounter).toBe(0);
        expect(EffectManager.isFlushing()).toBe(false);
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0)
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const createDealStore = (config={}) => track(Neo.create(Store, {
        history: {module: StoreHistory},
        model  : {
            module: Model,
            fields: [
                {name: 'id',       type: 'Integer'},
                {name: 'price',    type: 'Integer'},
                {name: 'quantity', type: 'Integer', defaultValue: 10},
                {name: 'status',   type: 'String',  defaultValue: 'open'},
                {name: 'details',  fields: [{name: 'city', type: 'String'}]}
            ]
        },
        data: [
            {id: 1, price: 10000, quantity: 10, status: 'open', details: {city: 'Berlin'}}
        ],
        ...config
    }));

    test('explicit readField tracks direct, updateRows, and undo writes while plain getters stay inert', () => {
        const store         = createDealStore(),
              deal          = store.get(1),
              trackedPrices = [],
              inertPrices   = [],
              mixedLog      = [],
              nestedCities  = [];

        const trackedEffect = track(new Effect(() => {
            trackedPrices.push(RecordFactory.readField(deal, 'price'))
        }));

        const inertEffect = track(new Effect(() => {
            inertPrices.push(deal.price)
        }));

        const mixedEffect = track(new Effect(() => {
            const price  = RecordFactory.readField(deal, 'price'),
                  status = deal.status;

            mixedLog.push(`${price}:${status}`)
        }));

        const nestedEffect = track(new Effect(() => {
            nestedCities.push(RecordFactory.readField(deal, 'details.city'))
        }));

        expect(trackedEffect.dependencies.size).toBe(1);
        expect(inertEffect.dependencies.size).toBe(0);
        expect(mixedEffect.dependencies.size).toBe(1);
        expect(nestedEffect.dependencies.size).toBe(1);

        // Progression: 10000 -> direct edit 11000 -> updateRows 6000 -> history.undo() 11000
        deal.price = 11000;
        store.updateRows([{key: 1, values: {price: 6000}}]);
        expect(store.history.undo()).toEqual({status: 'committed'});

        expect(trackedPrices).toEqual([10000, 11000, 6000, 11000]);
        expect(inertPrices, 'plain getter read never re-runs').toEqual([10000]);
        expect(mixedLog).toEqual(['10000:open', '11000:open', '6000:open', '11000:open']);

        // Plain read of `status` inside mixedEffect did not subscribe to `status`
        deal.status = 'filled';
        expect(mixedLog).toHaveLength(4);
        expect(trackedPrices).toHaveLength(4);

        // Nested dotted field reacts to both dotted setter and nested object set()
        deal['details.city'] = 'Munich';
        deal.set({details: {city: 'Hamburg'}});
        expect(nestedCities).toEqual(['Berlin', 'Munich', 'Hamburg']);

        // Multi-field bulk set() wakes an effect reading both changed fields exactly once
        const multiSeen = [];

        track(new Effect(() => {
            multiSeen.push([
                RecordFactory.readField(deal, 'price'),
                RecordFactory.readField(deal, 'quantity')
            ])
        }));

        multiSeen.length = 0;
        deal.set({price: 12500, quantity: 25});
        expect(multiSeen).toEqual([[12500, 25]]);

        // Store#updateRows flushes readField effects once with settled projection strictly before rowsChange
        const sortedStore = track(Neo.create(Store, {
            sorters: [{direction: 'DESC', property: 'price', reapplyOnRecordChange: true}],
            model  : {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'price', type: 'Integer'}
                ]
            },
            data: [
                {id: 1, price: 100},
                {id: 2, price: 200}
            ]
        }));

        const r1       = sortedStore.get(1),
              timeline = [];

        track(new Effect(() => {
            const price = RecordFactory.readField(r1, 'price');

            timeline.push(['effect', price, sortedStore.items.map(item => item.id), sortedStore.isUpdatingRows])
        }));

        sortedStore.on('rowsChange', data => {
            timeline.push(['rowsChange', r1.price, sortedStore.items.map(item => item.id), sortedStore.isUpdatingRows, data.origin])
        });

        timeline.length = 0;
        sortedStore.updateRows([{key: 1, values: {price: 500}}]);

        expect(timeline).toEqual([
            ['effect',     500, [1, 2], false],
            ['rowsChange', 500, [1, 2], false, 'local']
        ])
    });

    test('shares one point and observer across readers, ignores unread/silent writes, and allocates zero on fast paths', async () => {
        const store  = createDealStore(),
              deal   = store.get(1),
              before = RecordFactory.getTrackedFieldStats();

        // 1. Zero-allocation fast paths outside Effect, inside pauseTracking, and on non-records
        expect(RecordFactory.readField(deal, 'price')).toBe(10000);
        expect(RecordFactory.readField({price: 42}, 'price')).toBe(42);
        expect(RecordFactory.readField(null, 'price')).toBeUndefined();

        const rawStore = track(Neo.create(Store, {
            autoInitRecords: false,
            model          : {module: Model, fields: [{name: 'id'}, {name: 'price'}]},
            data           : [{id: 1, price: 77}]
        }));
        const rawRow       = rawStore.getRow(1);
        let   fastPathRuns = 0;

        const fastPathEffect = track(new Effect(() => {
            fastPathRuns++;
            expect(RecordFactory.readField(rawRow, 'price')).toBe(77);

            EffectManager.pauseTracking();
            try {
                expect(RecordFactory.readField(deal, 'price')).toBe(10000)
            } finally {
                EffectManager.resumeTracking()
            }
        }));

        expect(fastPathRuns).toBe(1);
        expect(fastPathEffect.dependencies.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats()).toEqual(before);

        // 2. Two Effects reading (deal, 'price') share 1 point and 1 observer
        const seenA = [],
              seenB = [];

        const effectA = track(new Effect(() => seenA.push(RecordFactory.readField(deal, 'price')))),
              effectB = track(new Effect(() => seenB.push(RecordFactory.readField(deal, 'price'))));

        const afterTwo = RecordFactory.getTrackedFieldStats();

        expect(afterTwo.createdObservers - before.createdObservers).toBe(1);
        expect(afterTwo.createdPoints - before.createdPoints).toBe(1);
        expect(afterTwo.liveObservers).toBe(1);
        expect(afterTwo.livePoints).toBe(1);

        // Unread field write triggers 0 runs
        deal.status = 'settled';
        expect(seenA).toEqual([10000]);
        expect(seenB).toEqual([10000]);

        // setSilent() triggers 0 runs
        deal.setSilent({price: 9999});
        expect(deal.price).toBe(9999);
        expect(seenA).toEqual([10000]);
        expect(seenB).toEqual([10000]);

        // Destroying one Effect keeps the shared point and survivor live
        effectA.destroy();
        await Promise.resolve();

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);

        deal.price = 10500;
        expect(seenA).toEqual([10000]);
        expect(seenB).toEqual([10000, 10500]);

        // Destroying the last subscriber sweeps both point and observer on the next microtask
        effectB.destroy();
        await Promise.resolve();

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        // Dynamic branch switch drops the abandoned field point while keeping the record observer alive
        const branchLog    = [],
              branchEffect = track(new Effect(() => {
                  const status = RecordFactory.readField(deal, 'status'),
                        value  = status === 'settled'
                            ? RecordFactory.readField(deal, 'price')
                            : RecordFactory.readField(deal, 'quantity');

                  branchLog.push(`${status}:${value}`)
              }));

        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(2);

        const statsBeforeSwitch = RecordFactory.getTrackedFieldStats();

        deal.status = 'open';
        await Promise.resolve();

        expect(branchLog).toEqual(['settled:10500', 'open:10']);
        expect(RecordFactory.getTrackedFieldStats().createdObservers - statsBeforeSwitch.createdObservers, 'record observer reused across branch switch').toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints, 'dropped price point swept while status + quantity stay live').toBe(2);

        // Writing the abandoned `price` field wakes nothing
        deal.price = 10999;
        expect(branchLog).toHaveLength(2);
        branchEffect.destroy()
    });

    test('notifies tracked points across all 4 write origins while keeping origin intact on sinks', () => {
        const store           = createDealStore(),
              deal            = store.get(1),
              trackedValues   = [],
              observerOrigins = [],
              recordOrigins   = [],
              rowsOrigins     = [];

        cleanups.push(RecordFactory.observeRecord(deal, data => observerOrigins.push(data.origin)));

        store.on({
            recordChange: data => recordOrigins.push(data.origin),
            rowsChange  : data => rowsOrigins.push(data.origin)
        });

        track(new Effect(() => {
            trackedValues.push(RecordFactory.readField(deal, 'price'))
        }));

        // 1. local
        deal.price = 11000;
        store.updateRows([{key: 1, values: {price: 12000}}]);

        // 2. history (undo + redo)
        expect(store.history.undo()).toEqual({status: 'committed'});
        expect(store.history.redo()).toEqual({status: 'committed'});

        // 3. hydrate
        store.runWithWriteOrigin('hydrate', () => {
            store.updateRows([{key: 1, values: {price: 13000}}])
        });

        // 4. sync (direct + batch)
        store.runWithWriteOrigin('sync', () => {
            deal.price = 14000;
            store.updateRows([{key: 1, values: {price: 15000}}])
        });

        expect(trackedValues).toEqual([10000, 11000, 12000, 11000, 12000, 13000, 14000, 15000]);
        expect(observerOrigins).toEqual(['local', 'local', 'history', 'history', 'hydrate', 'sync', 'sync']);
        expect(recordOrigins).toEqual(['local', 'local', 'history', 'history', 'hydrate', 'sync', 'sync']);
        expect(rowsOrigins).toEqual(['local', 'history', 'history', 'hydrate', 'sync']);

        // Detached (store-less) record still notifies tracked effects and preserves 'local' origin
        const detachedModel  = track(Neo.create(Model, {fields: [{name: 'id'}, {name: 'price', type: 'Integer'}]})),
              detached       = RecordFactory.createRecord(detachedModel, {id: 'd1', price: 50}),
              detachedSeen   = [],
              detachedOrigin = [];

        cleanups.push(RecordFactory.observeRecord(detached, data => detachedOrigin.push(data.origin)));
        track(new Effect(() => detachedSeen.push(RecordFactory.readField(detached, 'price'))));

        detached.price = 75;
        expect(detachedSeen).toEqual([50, 75]);
        expect(detachedOrigin).toEqual(['local'])
    });

    test('wakes virtual fields on any committed field change and non-virtual calculated fields only when they change', () => {
        const store = track(Neo.create(Store, {
            model: {
                module: Model,
                fields: [
                    {name: 'id',       type: 'Integer'},
                    {name: 'price',    type: 'Integer'},
                    {name: 'quantity', type: 'Integer'},
                    {name: 'note',     type: 'String'},
                    {name: 'subtotal', type: 'Integer', calculate: data => data.price * data.quantity},
                    {
                        name     : 'virtualSummary',
                        virtual  : true,
                        calculate: (data, record) => `${data.price}x${data.quantity}=${record.subtotal}`
                    }
                ]
            },
            data: [{id: 1, price: 100, quantity: 2, note: 'init'}]
        }));

        const record         = store.get(1),
              virtualValues  = [],
              subtotalValues = [],
              combinedValues = [];

        track(new Effect(() => {
            virtualValues.push(RecordFactory.readField(record, 'virtualSummary'))
        }));

        track(new Effect(() => {
            subtotalValues.push(RecordFactory.readField(record, 'subtotal'))
        }));

        track(new Effect(() => {
            combinedValues.push([
                RecordFactory.readField(record, 'price'),
                RecordFactory.readField(record, 'virtualSummary')
            ])
        }));

        expect(virtualValues).toEqual(['100x2=200']);
        expect(subtotalValues).toEqual([200]);
        expect(combinedValues).toEqual([[100, '100x2=200']]);

        // Updating price wakes virtual, calculated subtotal, and combined effect (once, not twice)
        record.price = 150;
        expect(virtualValues).toEqual(['100x2=200', '150x2=300']);
        expect(subtotalValues).toEqual([200, 300]);
        expect(combinedValues).toEqual([[100, '100x2=200'], [150, '150x2=300']]);

        // Updating quantity wakes virtual and subtotal
        store.updateRows([{key: 1, values: {quantity: 4}}]);
        expect(virtualValues).toEqual(['100x2=200', '150x2=300', '150x4=600']);
        expect(subtotalValues).toEqual([200, 300, 600]);
        expect(combinedValues).toEqual([[100, '100x2=200'], [150, '150x2=300'], [150, '150x4=600']]);

        // Updating unrelated stored field wakes virtual field but keeps non-virtual subtotal asleep
        record.note = 'updated';
        expect(virtualValues).toHaveLength(4);
        expect(subtotalValues).toEqual([200, 300, 600]);

        // setSilent() keeps even virtual points silent
        record.setSilent({price: 999});
        expect(virtualValues).toHaveLength(4)
    });

    test('keys subscription points strictly by record instance identity across spread-copy replacements', async () => {
        // 1. Eager store replacement reusing the exact same Store internalId symbol
        const store = createDealStore(),
              row1  = store.get(1),
              seen1 = [],
              seen2 = [];

        const effect1 = track(new Effect(() => seen1.push(RecordFactory.readField(row1, 'price'))));

        row1.price = 10100;
        expect(seen1).toEqual([10000, 10100]);

        effect1.destroy();
        await Promise.resolve();

        const copiedPayload = {...row1.toJSON(), [internalId]: row1[internalId], price: 20000};

        store.remove(1);
        const [replacement] = store.add(copiedPayload);

        expect(replacement).not.toBe(row1);
        expect(replacement[internalId]).toBe(row1[internalId]);
        expect(store.getKey(replacement)).toBe(store.getKey(row1));

        track(new Effect(() => seen2.push(RecordFactory.readField(replacement, 'price'))));
        expect(seen2).toEqual([20000]);

        // Mutating the retired record triggers 0 callbacks on replacement
        row1.price = 99999;
        expect(seen2).toEqual([20000]);

        // Mutating the replacement wakes replacement
        replacement.price = 21000;
        expect(seen2).toEqual([20000, 21000]);

        // 2. Turbo raw-row replacement sharing internalId with two simultaneously live Effects
        const rawRow     = {id: 10, price: 500},
              turboStore = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {module: Model, fields: [{name: 'id', type: 'Integer'}, {name: 'price', type: 'Integer'}]},
                  data           : [rawRow]
              }));

        const storedRawRow = turboStore.getRow(10),
              firstRecord  = turboStore.get(10),
              rawCopy      = {...storedRawRow, [internalId]: firstRecord[internalId], price: 600};

        turboStore.remove(10);
        turboStore.add(rawCopy);
        const secondRecord = turboStore.get(10);

        expect(secondRecord).not.toBe(firstRecord);
        expect(secondRecord[internalId]).toBe(firstRecord[internalId]);

        const firstSeen  = [],
              secondSeen = [];

        track(new Effect(() => firstSeen.push(RecordFactory.readField(firstRecord, 'price'))));
        track(new Effect(() => secondSeen.push(RecordFactory.readField(secondRecord, 'price'))));

        firstRecord.price = 550;
        expect(firstSeen).toEqual([500, 550]);
        expect(secondSeen).toEqual([600]);

        secondRecord.price = 650;
        expect(firstSeen).toEqual([500, 550]);
        expect(secondSeen).toEqual([600, 650])
    });

    test('scroll falsifier: 50-row window across 10,000 rows stays window-sized with 0 point/observer re-creation on re-runs', () => {
        const totalRows  = 10000,
              windowSize = 50,
              rows       = Array.from({length: totalRows}, (_, i) => ({
                  id      : i + 1,
                  price   : (i + 1) * 10,
                  quantity: 1
              })),
              store = track(Neo.create(Store, {
                  autoInitRecords: false,
                  model          : {
                      module: Model,
                      fields: [
                          {name: 'id',       type: 'Integer'},
                          {name: 'price',    type: 'Integer'},
                          {name: 'quantity', type: 'Integer'}
                      ]
                  },
                  data: rows
              }));

        let activeEffects = [],
            maxLiveObs    = 0,
            maxLivePts    = 0;

        // Scroll 50-row mounted window across all 10,000 rows (200 windows)
        for (let start = 0; start < totalRows; start += windowSize) {
            Neo.batch(() => {
                for (const effect of activeEffects) {
                    effect.destroy()
                }

                activeEffects = [];

                for (let idx = start; idx < start + windowSize; idx++) {
                    const record = store.getAt(idx);

                    activeEffects.push(new Effect(() => {
                        RecordFactory.readField(record, 'price');
                        RecordFactory.readField(record, 'quantity')
                    }))
                }
            });

            const stats = RecordFactory.getTrackedFieldStats();

            if (stats.liveObservers > maxLiveObs) maxLiveObs = stats.liveObservers;
            if (stats.livePoints > maxLivePts) maxLivePts = stats.livePoints;

            expect(stats.pendingSweepPoints, 'batch exit swept previous window synchronously').toBe(0)
        }

        expect(maxLiveObs).toBe(windowSize);
        expect(maxLivePts).toBe(windowSize * 2);

        // Trigger 1 direct write per mounted row (outside batch): 0 new points, 0 new observers
        const mountedRecords  = Array.from({length: windowSize}, (_, i) => store.getAt(totalRows - windowSize + i)),
              beforeDirectRun = RecordFactory.getTrackedFieldStats();

        for (const record of mountedRecords) {
            record.price += 1
        }

        const afterDirectRun = RecordFactory.getTrackedFieldStats();

        expect(afterDirectRun.createdObservers - beforeDirectRun.createdObservers, '0 observers created on direct re-runs').toBe(0);
        expect(afterDirectRun.createdPoints - beforeDirectRun.createdPoints, '0 points created on direct re-runs').toBe(0);
        expect(afterDirectRun.liveObservers).toBe(windowSize);
        expect(afterDirectRun.livePoints).toBe(windowSize * 2);

        // Trigger 1 batched write per mounted row via updateRows: 0 new points, 0 new observers
        const beforeBatchRun = RecordFactory.getTrackedFieldStats();

        store.updateRows(mountedRecords.map(record => ({
            key   : record.id,
            values: {price: record.price + 1}
        })));

        const afterBatchRun = RecordFactory.getTrackedFieldStats();

        expect(afterBatchRun.createdObservers - beforeBatchRun.createdObservers, '0 observers created on batched re-runs').toBe(0);
        expect(afterBatchRun.createdPoints - beforeBatchRun.createdPoints, '0 points created on batched re-runs').toBe(0);
        expect(afterBatchRun.liveObservers).toBe(windowSize);
        expect(afterBatchRun.livePoints).toBe(windowSize * 2);
        expect(afterBatchRun.pendingSweepPoints).toBe(0);

        // Teardown batch with ZERO queued effects still sweeps synchronously on batch exit
        Neo.batch(() => {
            for (const effect of activeEffects) {
                effect.destroy()
            }

            activeEffects = [];
            expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(windowSize * 2)
        });

        const afterTeardown = RecordFactory.getTrackedFieldStats();

        expect(afterTeardown.liveObservers).toBe(0);
        expect(afterTeardown.livePoints).toBe(0);
        expect(afterTeardown.pendingSweepPoints).toBe(0)
    });

    test('nested Neo.batch, microtask pause-deferral, and EffectManager after-flush hook error contracts', async () => {
        const store = createDealStore(),
              deal  = store.get(1);

        // 1. Nested Neo.batch defers sweep until the outermost batch exits
        const effect1 = track(new Effect(() => RecordFactory.readField(deal, 'price')));

        Neo.batch(() => {
            Neo.batch(() => {
                effect1.destroy();
                expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(1)
            });

            // Inner batch ended, outer batch is still paused -> NOT swept yet
            expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);
            expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(1)
        });

        // Outermost batch exited -> swept synchronously
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);

        // 2. Microtask sweep defers if EffectManager becomes paused before microtask fires, then sweeps on resume
        const effect2 = track(new Effect(() => RecordFactory.readField(deal, 'price')));

        effect2.destroy();
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(1);

        EffectManager.pause();
        try {
            await Promise.resolve();
            expect(RecordFactory.getTrackedFieldStats().livePoints, 'microtask did not sweep mid-pause').toBe(1);
            expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(1)
        } finally {
            EffectManager.resume()
        }

        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);

        // 3. EffectManager.addAfterFlushHook validation, unregister, inner flush deferral, and error handling
        expect(() => EffectManager.addAfterFlushHook(null)).toThrow(TypeError);

        let hookCalls = 0;

        const stopHook = EffectManager.addAfterFlushHook(() => {
            hookCalls++
        });

        cleanups.push(stopHook);

        // Unmatched resume() when not paused does not run after-flush hooks
        EffectManager.resume();
        expect(hookCalls).toBe(0);

        Neo.batch(() => {});
        expect(hookCalls).toBe(1);

        // Inner Neo.batch() running inside a flushed effect does not fire hooks until the outer flush completes
        const flushTrigger = new Config(0),
              flushOrder   = [];

        const outerFlushEffect1 = track(new Effect(() => {
            if (flushTrigger.get() > 0) {
                flushOrder.push('effect1:before-inner');
                Neo.batch(() => {
                    flushOrder.push('effect1:inner-batch')
                });
                flushOrder.push(`effect1:after-inner:hooks=${hookCalls}`)
            }
        }));

        const outerFlushEffect2 = track(new Effect(() => {
            if (flushTrigger.get() > 0) {
                flushOrder.push(`effect2:hooks=${hookCalls}`)
            }
        }));

        Neo.batch(() => {
            flushTrigger.set(1)
        });

        expect(flushOrder).toEqual([
            'effect1:before-inner',
            'effect1:inner-batch',
            'effect1:after-inner:hooks=1',
            'effect2:hooks=1'
        ]);
        expect(hookCalls, 'after-flush hook ran once after the outermost flush settled').toBe(2);

        outerFlushEffect1.destroy();
        outerFlushEffect2.destroy();

        stopHook();
        Neo.batch(() => {});
        expect(hookCalls).toBe(2);

        // Error collection on resume(errors) runs all hooks and collects hook errors
        const hookErr   = new Error('after-flush hook boom'),
              collected = [],
              effect3   = track(new Effect(() => RecordFactory.readField(deal, 'price'))),
              stopBad   = EffectManager.addAfterFlushHook(() => {
                  throw hookErr
              });

        cleanups.push(stopBad);

        EffectManager.pause();
        effect3.destroy();
        EffectManager.resume(collected);

        expect(collected).toEqual([hookErr]);
        expect(RecordFactory.getTrackedFieldStats().livePoints, 'RecordFactory sweep still ran alongside throwing hook').toBe(0);

        // Default resume() propagates hook error after running remaining hooks
        const effect4 = track(new Effect(() => RecordFactory.readField(deal, 'price')));

        EffectManager.pause();
        effect4.destroy();
        expect(() => EffectManager.resume()).toThrow(hookErr);
        expect(RecordFactory.getTrackedFieldStats().livePoints, 'RecordFactory sweep still ran before hook error propagated').toBe(0);

        // When an effect throws during default resume(), hook errors are logged rather than masking the effect error
        const effectErr  = new Error('effect boom'),
              trigger    = new Config(0),
              logged     = [],
              origLogErr = Neo.logError;

        const throwingEffect = track(new Effect(() => {
            if (trigger.get() > 0) {
                throw effectErr
            }
        }));

        const effect5 = track(new Effect(() => RecordFactory.readField(deal, 'price')));

        Neo.logError = error => logged.push(error);

        try {
            EffectManager.pause();
            trigger.set(1);
            effect5.destroy();
            expect(() => EffectManager.resume()).toThrow(effectErr)
        } finally {
            Neo.logError = origLogErr;
            throwingEffect.destroy();
            stopBad()
        }

        expect(logged).toEqual([hookErr]);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0)
    });

    test('works inside a functional component useMemo: renders, recomputes on field change, caches on unrelated changes, and sweeps on destroy', async () => {
        const realApplyDeltas = Neo.applyDeltas;

        Neo.applyDeltas = async () => {};
        cleanups.push(() => {
            Neo.applyDeltas = realApplyDeltas
        });

        const store = createDealStore(),
              deal  = store.get(1);

        let computeCount = 0,
            renderCount  = 0;

        class DealPriceCard extends FunctionalBase {
            static config = {
                className: 'Neo.Test.RecordFactoryTrackedRead.DealPriceCard',
                record_  : null
            }

            createVdom(config) {
                renderCount++;

                const status = RecordFactory.readField(config.record, 'status'),
                      label  = useMemo(() => {
                          computeCount++;
                          return `$${RecordFactory.readField(config.record, 'price')}`
                      });

                return {
                    tag: 'div',
                    id : config.id,
                    cn : [
                        {tag: 'span', id: `${config.id}-price`,  text: label},
                        {tag: 'span', id: `${config.id}-status`, text: status}
                    ]
                }
            }
        }

        const CardClass = Neo.setupClass(DealPriceCard),
              component = track(Neo.create(CardClass, {
                  appName: 'RecordFactoryTrackedReadTest',
                  id     : 'tracked-read-usememo-card',
                  record : deal
              }));

        await component.initVnode();
        component.mounted = true;

        // 1. First render computes and renders the memoized value
        expect(renderCount).toBe(1);
        expect(computeCount).toBe(1);
        expect(component.vnode.childNodes[0].textContent).toBe('$10000');
        expect(component.vnode.childNodes[1].textContent).toBe('open');
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(2);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(1);

        // 2. Updating the tracked field re-runs the memo and updates VDOM
        deal.price = 12500;
        await component.timeout(20);
        expect(renderCount).toBe(2);
        expect(computeCount).toBe(2);
        expect(component.vnode.childNodes[0].textContent).toBe('$12500');

        // 3. Updating another tracked field re-renders createVdom, but useMemo keeps the cached value via point.get()/isEqual()
        deal.status = 'filled';
        await component.timeout(20);
        expect(renderCount).toBe(3);
        expect(computeCount).toBe(2);
        expect(component.vnode.childNodes[0].textContent).toBe('$12500');
        expect(component.vnode.childNodes[1].textContent).toBe('filled');

        // 4. Updating an untracked field triggers neither createVdom nor useMemo
        deal.quantity = 99;
        await component.timeout(20);
        expect(renderCount).toBe(3);
        expect(computeCount).toBe(2);

        // 5. Updating price again after the cached render proves point.get() re-registered the dependency across the cache hit
        store.updateRows([{key: 1, values: {price: 15000}}]);
        await component.timeout(20);
        expect(renderCount).toBe(4);
        expect(computeCount).toBe(3);
        expect(component.vnode.childNodes[0].textContent).toBe('$15000');

        // 6. Virtual object-returning field exercises point.isEqual() (Object.is is false, Neo.isEqual is true -> keeps cache!)
        const objectStore = track(Neo.create(Store, {
            model: {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'price', type: 'Integer'},
                    {name: 'note',  type: 'String'},
                    {
                        name     : 'priceBox',
                        virtual  : true,
                        calculate: data => ({amount: data.price})
                    }
                ]
            },
            data: [{id: 1, price: 250, note: 'a'}]
        }));

        const boxRecord       = objectStore.get(1);
        let   boxComputeCount = 0,
              boxRenderCount  = 0;

        class BoxPriceCard extends FunctionalBase {
            static config = {
                className: 'Neo.Test.RecordFactoryTrackedRead.BoxPriceCard',
                record_  : null
            }

            createVdom(config) {
                boxRenderCount++;

                const formatted = useMemo(() => {
                    boxComputeCount++;
                    return `Box:${RecordFactory.readField(config.record, 'priceBox').amount}`
                });

                return {
                    tag : 'span',
                    id  : config.id,
                    text: formatted
                }
            }
        }

        const BoxCardClass = Neo.setupClass(BoxPriceCard),
              boxComponent = track(Neo.create(BoxCardClass, {
                  appName: 'RecordFactoryTrackedReadTest',
                  id     : 'tracked-read-usememo-box-card',
                  record : boxRecord
              }));

        await boxComponent.initVnode();
        boxComponent.mounted = true;

        expect(boxRenderCount).toBe(1);
        expect(boxComputeCount).toBe(1);
        expect(boxComponent.vnode.textContent).toBe('Box:250');

        // Unrelated field wakes virtual point -> calculate returns a new {amount: 250} object -> point.isEqual keeps cache
        boxRecord.note = 'b';
        await boxComponent.timeout(20);
        expect(boxRenderCount).toBe(2);
        expect(boxComputeCount).toBe(1);
        expect(boxComponent.vnode.textContent).toBe('Box:250');

        // Changing price returns {amount: 300} -> point.isEqual returns false -> recomputes memo
        boxRecord.price = 300;
        await boxComponent.timeout(20);
        expect(boxRenderCount).toBe(3);
        expect(boxComputeCount).toBe(2);
        expect(boxComponent.vnode.textContent).toBe('Box:300');

        // 7. Destroying both functional components releases all points and observers cleanly
        component.destroy();
        boxComponent.destroy();
        await Promise.resolve();
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);
        expect(EffectManager.afterFlushHooks.size).toBe(0)
    });

    test('lazily registers EffectManager after-flush hook only while idle points await batch or flush exit', async () => {
        const store = createDealStore(),
              deal  = store.get(1);

        // No hook registered at rest or during empty batches
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        Neo.batch(() => {
            expect(EffectManager.afterFlushHooks.size).toBe(0)
        });
        expect(EffectManager.afterFlushHooks.size).toBe(0);

        // Active subscriptions keep afterFlushHooks empty
        const effect1 = track(new Effect(() => RecordFactory.readField(deal, 'price')));

        expect(EffectManager.afterFlushHooks.size).toBe(0);

        // First idle point inside a batch registers the hook; batch exit sweeps and unregisters it
        Neo.batch(() => {
            effect1.destroy();
            expect(EffectManager.afterFlushHooks.size).toBe(1)
        });
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);

        // Idle point re-subscribed during batch flush leaves pendingSweepPoints === 0 and still unregisters the hook
        const effect2     = track(new Effect(() => RecordFactory.readField(deal, 'price'))),
              statsBefore = RecordFactory.getTrackedFieldStats();
        let   effect3;

        Neo.batch(() => {
            effect2.destroy();
            expect(EffectManager.afterFlushHooks.size).toBe(1);
            effect3 = track(new Effect(() => RecordFactory.readField(deal, 'price')))
        });
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().createdPoints - statsBefore.createdPoints, 'reused point during flush').toBe(0);

        // Batched write re-running effect3 registers hook during flush and removes it when flush settles
        store.updateRows([{key: 1, values: {price: 11111}}]);
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1);

        // Unbatched destroy keeps afterFlushHooks empty; pausing before the microtask registers the hook and resume clears it
        effect3.destroy();
        expect(EffectManager.afterFlushHooks.size).toBe(0);

        EffectManager.pause();
        try {
            await Promise.resolve();
            expect(EffectManager.afterFlushHooks.size).toBe(1);
            expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(1)
        } finally {
            EffectManager.resume()
        }

        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0)
    });

    test('EffectManager remains layer-pure with zero imports from src/data or RecordFactory', () => {
        const source = readFileSync(new URL('../../../../src/core/EffectManager.mjs', import.meta.url), 'utf8');

        expect(source).not.toMatch(/from\s+['"][^'"]*data\//);
        expect(source).not.toMatch(/RecordFactory/)
    })
});
