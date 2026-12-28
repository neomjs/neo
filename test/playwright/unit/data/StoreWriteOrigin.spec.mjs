/**
 * @file test/playwright/unit/data/StoreWriteOrigin.spec.mjs
 * @summary Covers write-origin tagging (`local`, `history`, `hydrate`, `sync`), synchronous scope enforcement,
 * history suppression for non-local writes, and record-observer propagation on `Neo.data.Store`.
 *
 * @see Neo.data.Store#runWithWriteOrigin
 * @see Neo.data.RecordFactory#onRecordChange
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreWriteOriginTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Config         from '../../../../src/core/Config.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';

/**
 * @summary Verifies Store write-origin propagation across record, batch, history, and observer seams.
 */
test.describe('Neo.data.Store writeOrigin & runWithWriteOrigin', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(item => !item.isDestroyed && item.destroy())
    });

    const createStore = (config={}) => {
        const store = Neo.create(Store, {
            model: {
                module: Model,
                fields: [
                    {name: 'id',     type: 'Integer'},
                    {name: 'name',   type: 'String'},
                    {name: 'score',  type: 'Integer'},
                    {name: 'active', type: 'Boolean', defaultValue: true}
                ]
            },
            data: [
                {id: 1, name: 'Alpha', score: 10, active: true},
                {id: 2, name: 'Beta',  score: 20, active: true},
                {id: 3, name: 'Gamma', score: 30, active: false}
            ],
            history: {module: StoreHistory},
            ...config
        });

        owned.push(store);

        return store
    };

    test('ordinary record writes, updateRows, updateRecords, and detached records emit origin "local"', () => {
        const store        = createStore(),
              record       = store.get(1),
              recordEvents = [],
              rowEvents    = [],
              observed     = [],
              stop         = RecordFactory.observeRecord(record, data => observed.push({
                  fields: data.fields.map(field => field.name),
                  origin: data.origin
              }));

        store.on({
            recordChange: data => recordEvents.push({id: data.record.id, isBatch: Boolean(data.isBatch), origin: data.origin}),
            rowsChange  : data => rowEvents.push({keys: data.keys, origin: data.origin})
        });

        try {
            expect(store.writeOrigin).toBe('local');

            record.name = 'Alpha-1';
            store.updateRows([{key: 1, values: {score: 15}}, {key: 2, values: {score: 25}}]);
            store.updateRecords([{id: 1, name: 'Alpha-2'}]);

            expect(recordEvents).toEqual([
                {id: 1, isBatch: false, origin: 'local'},
                {id: 1, isBatch: true,  origin: 'local'},
                {id: 2, isBatch: true,  origin: 'local'},
                {id: 1, isBatch: true,  origin: 'local'}
            ]);
            expect(rowEvents).toEqual([
                {keys: [1, 2], origin: 'local'},
                {keys: [1],    origin: 'local'}
            ]);
            expect(observed).toEqual([
                {fields: ['name'],  origin: 'local'},
                {fields: ['score'], origin: 'local'},
                {fields: ['name'],  origin: 'local'}
            ]);
            expect(store.history.exportState().rows).toHaveLength(3);

            // Detached record (no owning Store) still publishes origin: 'local' to record observers.
            const detachedModel = Neo.create(Model, {fields: [{name: 'id'}, {name: 'name'}]}),
                  detached      = RecordFactory.createRecord(detachedModel, {id: 'd1', name: 'Detached'}),
                  detachedSeen  = [],
                  stopDetached  = RecordFactory.observeRecord(detached, data => detachedSeen.push(data.origin));

            owned.push(detachedModel);

            try {
                detached.name = 'Updated';
                expect(detachedSeen).toEqual(['local'])
            } finally {
                stopDetached()
            }
        } finally {
            stop()
        }
    });

    for (const autoInitRecords of [true, false]) {
        test(`StoreHistory undo/redo emits origin "history" and preserves rollback/stale invariants (eager=${autoInitRecords})`, () => {
            const store        = createStore({autoInitRecords}),
                  recordEvents = [],
                  rowEvents    = [],
                  observed     = [];

            let stop = () => {};

            if (autoInitRecords) {
                stop = RecordFactory.observeRecord(store.get(1), data => observed.push(data.origin))
            }

            store.on({
                recordChange: data => recordEvents.push({id: data.record.id, isBatch: Boolean(data.isBatch), origin: data.origin}),
                rowsChange  : data => rowEvents.push({keys: data.keys, origin: data.origin})
            });

            try {
                store.updateRows([{key: 1, values: {name: 'Changed', score: 99}}]);
                expect(store.history.canUndo).toBe(true);
                expect(rowEvents.at(-1)).toEqual({keys: [1], origin: 'local'});

                recordEvents.length = rowEvents.length = observed.length = 0;

                expect(store.history.undo()).toEqual({status: 'committed'});
                expect(store.writeOrigin).toBe('local');
                expect(rowEvents).toEqual([{keys: [1], origin: 'history'}]);

                if (autoInitRecords) {
                    expect(recordEvents).toEqual([{id: 1, isBatch: true, origin: 'history'}]);
                    expect(observed).toEqual(['history'])
                }

                expect(store.history.canUndo).toBe(false);
                expect(store.history.canRedo).toBe(true);

                recordEvents.length = rowEvents.length = observed.length = 0;

                expect(store.history.redo()).toEqual({status: 'committed'});
                expect(store.writeOrigin).toBe('local');
                expect(rowEvents).toEqual([{keys: [1], origin: 'history'}]);

                if (autoInitRecords) {
                    expect(recordEvents).toEqual([{id: 1, isBatch: true, origin: 'history'}]);
                    expect(observed).toEqual(['history'])
                }

                // Replacement row stays rejected as stale and never leaks writeOrigin.
                store.remove(1);
                store.add({id: 1, name: 'Changed', score: 99, active: true});
                expect(store.history.undo()).toEqual({reason: 'stale', status: 'refused'});
                expect(store.writeOrigin).toBe('local');

                // Failed batch rolls back raw/record rows without corrupting writeOrigin.
                expect(() => store.updateRows([
                    {key: 1, values: {name: 'WillRollBack'}},
                    {key: 2, values: {undeclaredField: 1}}
                ])).toThrow(TypeError);
                expect(store.getRow(1).name).toBe('Changed');
                expect(store.writeOrigin).toBe('local')
            } finally {
                stop()
            }
        })
    }

    for (const origin of ['hydrate', 'sync']) {
        test(`"${origin}" origin suppresses StoreHistory while keeping events, observers, filter/sort, and Effects live`, () => {
            const store = createStore({
                      filters: [{property: 'active', reapplyOnRecordChange: true, value: true}],
                      sorters: [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}]
                  }),
                  record         = store.get(1),
                  recordEvents   = [],
                  rowEvents      = [],
                  observed       = [],
                  historyChanges = [],
                  projectedScore = new Config(record.score),
                  effectLog      = [],
                  versionBefore  = record.version,
                  stop           = RecordFactory.observeRecord(record, data => {
                      observed.push(data.origin);
                      projectedScore.set(data.record.score)
                  }),
                  effect         = new Effect(() => {
                      effectLog.push(projectedScore.get())
                  });

            owned.push(effect);

            store.history.on('stateChange', event => historyChanges.push(event));
            store.on({
                recordChange: data => recordEvents.push({id: data.record.id, isBatch: Boolean(data.isBatch), origin: data.origin}),
                rowsChange  : data => rowEvents.push({keys: data.keys, origin: data.origin})
            });

            try {
                expect(effectLog).toEqual([10]);

                const returned = store.runWithWriteOrigin(origin, () => {
                    expect(store.writeOrigin).toBe(origin);
                    record.score = 50;
                    store.updateRows([{key: 2, values: {score: 60}}]);
                    store.updateRecords([{id: 1, name: `From-${origin}`}]);
                    return 'done'
                });

                expect(returned).toBe('done');
                expect(store.writeOrigin).toBe('local');
                expect(store.history.canUndo).toBe(false);
                expect(store.history.exportState().rows).toEqual([]);
                expect(historyChanges).toEqual([]);

                expect(recordEvents).toEqual([
                    {id: 1, isBatch: false, origin},
                    {id: 2, isBatch: true,  origin},
                    {id: 1, isBatch: true,  origin}
                ]);
                expect(rowEvents).toEqual([
                    {keys: [2], origin},
                    {keys: [1], origin}
                ]);
                expect(observed).toEqual([origin, origin]);

                // Reactive sorter re-ordered rows (score 60 > 50), record version bumped, and Effect re-ran with 50.
                expect(store.items.map(item => item.id)).toEqual([2, 1]);
                expect(record.name).toBe(`From-${origin}`);
                expect(record.version).toBeGreaterThan(versionBefore);
                expect(effectLog).toEqual([10, 50]);

                // Turbo Mode raw rows also emit the active origin and skip StoreHistory without hydrating rows.
                const turboStore = createStore({autoInitRecords: false}),
                      turboRows  = [];

                turboStore.on('rowsChange', data => turboRows.push({keys: data.keys, origin: data.origin}));
                turboStore.runWithWriteOrigin(origin, () => {
                    turboStore.updateRows([{key: 1, values: {score: 77}}])
                });
                expect(turboRows).toEqual([{keys: [1], origin}]);
                expect(turboStore.getRow(1).score).toBe(77);
                expect(RecordFactory.isRecord(turboStore.getRow(1))).toBe(false);
                expect(turboStore.history.canUndo).toBe(false);

                // A filtered-out row mutated via allItems inside runWithWriteOrigin carries the parent Store's origin.
                const hidden     = store.allItems.get(3),
                      hiddenSeen = [],
                      stopHidden = RecordFactory.observeRecord(hidden, data => hiddenSeen.push(data.origin));

                recordEvents.length = 0;

                try {
                    store.runWithWriteOrigin(origin, () => {
                        hidden.active = true
                    });

                    expect(recordEvents).toEqual([{id: 3, isBatch: false, origin}]);
                    expect(hiddenSeen).toEqual([origin]);
                    expect(store.items.map(item => item.id)).toContain(3);
                    expect(store.history.canUndo).toBe(false)
                } finally {
                    stopHidden()
                }
            } finally {
                stop()
            }
        })
    }

    test('nested runWithWriteOrigin and thrown errors cleanly restore prior origins without observer bleed', () => {
        const store        = createStore(),
              record1      = store.get(1),
              record2      = store.get(2),
              origins      = [],
              observerLog  = [],
              stopObserver = RecordFactory.observeRecord(record1, data => observerLog.push(data.origin));

        store.on('recordChange', data => {
            origins.push([data.record.id, data.origin]);

            // Nested origin switch inside a store listener must not overwrite the outer write's observer origin.
            if (data.record === record1 && data.origin === 'local' && record2.name === 'Beta') {
                store.runWithWriteOrigin('sync', () => {
                    record2.name = 'Beta-Sync'
                })
            }
        });

        try {
            // Outer local write triggers nested sync write; record1's record observer still receives 'local'.
            record1.name = 'Alpha-Local';
            expect(origins).toEqual([
                [1, 'local'],
                [2, 'sync']
            ]);
            expect(observerLog).toEqual(['local']);
            expect(store.writeOrigin).toBe('local');
            expect(store.history.exportState().rows).toHaveLength(1);

            origins.length = 0;

            // Nested hydrate -> sync (throws) -> local -> hydrate -> local restoration.
            store.runWithWriteOrigin('hydrate', () => {
                expect(store.writeOrigin).toBe('hydrate');
                record1.score = 11;

                expect(() => store.runWithWriteOrigin('sync', () => {
                    expect(store.writeOrigin).toBe('sync');
                    record2.score = 22;
                    throw new Error('sync boom')
                })).toThrow('sync boom');

                expect(store.writeOrigin).toBe('hydrate');

                store.runWithWriteOrigin('local', () => {
                    expect(store.writeOrigin).toBe('local');
                    record1.score = 12
                });

                expect(store.writeOrigin).toBe('hydrate');
                record2.score = 23
            });

            expect(store.writeOrigin).toBe('local');
            expect(origins).toEqual([
                [1, 'hydrate'],
                [2, 'sync'],
                [1, 'local'],
                [2, 'hydrate']
            ]);
            // Only the 2 local writes (Alpha-Local + inner local score=12) recorded StoreHistory entries.
            expect(store.history.exportState().rows).toHaveLength(2);

            // Direct 'history' origin suppresses recording a new undo step.
            origins.length = 0;
            store.runWithWriteOrigin('history', () => {
                record1.score = 13
            });
            expect(origins).toEqual([[1, 'history']]);
            expect(store.history.exportState().rows).toHaveLength(2)
        } finally {
            stopObserver()
        }
    });

    test('updateKey inside runWithWriteOrigin preserves the active origin on deferred recordChange', () => {
        const store  = createStore(),
              record = store.get(1),
              events = [];

        store.on('recordChange', data => events.push({id: data.record.id, origin: data.origin}));

        store.runWithWriteOrigin('sync', () => {
            store.updateKey(record, 101)
        });

        expect(store.writeOrigin).toBe('local');
        expect(events).toEqual([{id: 101, origin: 'sync'}]);
        expect(store.history.canUndo).toBe(false)
    });

    test('rejects invalid origins, non-functions, async callbacks, and lazy thenables without starting deferred work', async () => {
        const store        = createStore(),
              record       = store.get(1),
              recordEvents = [],
              observerSeen = [],
              stopObserver = RecordFactory.observeRecord(record, data => observerSeen.push(data.origin));

        store.on('recordChange', data => recordEvents.push({id: data.record.id, origin: data.origin}));

        let invoked   = false,
            thenCalls = 0;

        try {
            for (const invalid of ['unknown', '', null, undefined, 42]) {
                expect(() => store.runWithWriteOrigin(invalid, () => {
                    invoked = true
                })).toThrow(TypeError);
            }

            expect(invoked).toBe(false);
            expect(store.writeOrigin).toBe('local');

            for (const badFn of [null, undefined, {}, 'noop']) {
                expect(() => store.runWithWriteOrigin('sync', badFn)).toThrow(TypeError);
            }

            expect(store.writeOrigin).toBe('local');

            // Actual Promises (resolving and rejecting) throw synchronously, restore prior origin, and leave no unhandled rejections.
            store.runWithWriteOrigin('hydrate', () => {
                expect(() => store.runWithWriteOrigin('sync', async () => 'async-result')).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate');

                expect(() => store.runWithWriteOrigin('sync', async () => {
                    throw new Error('async rejection')
                })).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate');

                expect(() => store.runWithWriteOrigin('sync', () => Promise.reject(new Error('direct rejection')))).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate');

                // Lazy object thenable must be rejected WITHOUT calling its .then() or scheduling late local edits.
                const lazyObjectThenable = {
                    then(resolve) {
                        thenCalls++;
                        record.score = 72;
                        resolve()
                    }
                };

                expect(() => store.runWithWriteOrigin('sync', () => lazyObjectThenable)).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate');

                // Lazy callable thenable must also be rejected WITHOUT invoking .then().
                const callableThenable = () => {};
                callableThenable.then = resolve => {
                    thenCalls++;
                    record.score = 73;
                    resolve()
                };

                expect(() => store.runWithWriteOrigin('sync', () => callableThenable)).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate');

                // Forged Promise.prototype object with lazy .then() must not invoke .then() either.
                const forgedPromiseThenable = Object.assign(Object.create(Promise.prototype), {
                    then(resolve) {
                        thenCalls++;
                        record.score = 74;
                        resolve()
                    }
                });

                expect(() => store.runWithWriteOrigin('sync', () => forgedPromiseThenable)).toThrow(/synchronous/i);
                expect(store.writeOrigin).toBe('hydrate')
            });

            expect(store.writeOrigin).toBe('local');

            // Flush microtasks and a macrotask turn to verify zero deferred then() invocations, edits, events, or undo steps.
            await Promise.resolve();
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(thenCalls).toBe(0);
            expect(record.score).toBe(10);
            expect(recordEvents).toEqual([]);
            expect(observerSeen).toEqual([]);
            expect(store.history.canUndo).toBe(false)
        } finally {
            stopObserver()
        }
    });

    for (const autoInitRecords of [true, false]) {
        test(`rejects runWithWriteOrigin on filtered allItems projection while owning Store succeeds (autoInitRecords=${autoInitRecords})`, () => {
            const store = createStore({
                      autoInitRecords,
                      filters: [{property: 'active', value: true}]
                  }),
                  projection   = store.allItems,
                  hidden       = projection.get(3),
                  parentEvents = [],
                  rowEvents    = [],
                  observerSeen = [],
                  stopObserver = RecordFactory.observeRecord(hidden, data => observerSeen.push(data.origin));

            store.on('recordChange', data => parentEvents.push({id: data.record.id, origin: data.origin}));
            store.on('rowsChange', data => rowEvents.push({keys: data.keys, origin: data.origin}));

            let callbackRan = false;

            try {
                // Direct mutation via projection scope must fail before running callback and point callers to owning Store.
                expect(() => projection.runWithWriteOrigin('sync', () => {
                    callbackRan  = true;
                    hidden.score = 41
                })).toThrow(/owning Store/i);

                // Batch mutation via projection scope must also fail before running callback.
                expect(() => projection.runWithWriteOrigin('sync', () => {
                    callbackRan = true;
                    projection.updateRows([{key: 3, values: {score: 41}}])
                })).toThrow(/owning Store/i);

                expect(callbackRan).toBe(false);
                expect(hidden.score).toBe(30);
                expect(parentEvents).toEqual([]);
                expect(rowEvents).toEqual([]);
                expect(observerSeen).toEqual([]);
                expect(store.writeOrigin).toBe('local');
                expect(projection.writeOrigin).toBe('local');
                expect(store.history.canUndo).toBe(false);

                // Paired parent control: scoping on the owning Store propagates 'sync' across parent and record observer with zero undo steps.
                store.runWithWriteOrigin('sync', () => {
                    hidden.score = 41
                });

                expect(hidden.score).toBe(41);
                expect(parentEvents).toEqual([{id: 3, origin: 'sync'}]);
                expect(observerSeen).toEqual(['sync']);
                expect(store.writeOrigin).toBe('local');
                expect(store.history.canUndo).toBe(false)
            } finally {
                stopObserver()
            }
        })
    }
});
