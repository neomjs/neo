/**
 * @file test/playwright/unit/data/History.spec.mjs
 * @summary `Neo.data.History` drives a participant through undo and redo and moves its cursor only inside the seal it
 * hands over; `Neo.data.Store` is its first participant, recording its field edits and its `updateRows` batches.
 *
 * Raw rows are read from `store._items` and `store.allItems._items`: `get()` and `getAt()` create the record.
 *
 * @see Neo.data.History
 * @see Neo.data.Store#history_
 * @see https://github.com/neomjs/neo/issues/23994
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'DataHistoryTest'}});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import DataHistory        from '../../../../src/data/History.mjs';
import Effect             from '../../../../src/core/Effect.mjs';
import Model              from '../../../../src/data/Model.mjs';
import RecordFactory      from '../../../../src/data/RecordFactory.mjs';
import Store              from '../../../../src/data/Store.mjs';
import StoreHistory       from '../../../../src/data/StoreHistory.mjs';
import TransactionHistory from '../../../../src/manager/transaction/History.mjs';
import TreeModel          from '../../../../src/data/TreeModel.mjs';
import TreeStore          from '../../../../src/data/TreeStore.mjs';

/**
 * @summary The owner alone: a test participant stands in for the data owner.
 */
test.describe('Neo.data.History with a participant (#23994)', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(history => history.destroy()));

    // `apply` answers for the participant; `log` lists what it was asked to apply, as [direction, row.n]
    const create = (apply, config={}) => {
        const log     = [],
              history = Neo.create(DataHistory, {
                  participant: {apply: ({direction, row, seal}) => (log.push([direction, row.n]), apply(row, direction, seal))},
                  ...config
              });

        owned.push(history);

        return {history, log}
    };

    const commit = (row, direction, seal) => {
              seal();
              return {status: 'committed'}
          },
          flags = history => [history.canUndo, history.canRedo];

    test('an append adds one row', () => {
        const {history, log} = create(commit);

        expect(flags(history), 'nothing recorded yet').toEqual([false, false]);
        expect(history.append({n: 1})).toBe(true);
        expect(flags(history)).toEqual([true, false]);

        expect(history.undo()).toEqual({status: 'committed'});
        expect(history.undo(), 'one row is one step').toEqual({reason: 'empty', status: 'refused'});
        expect(log).toEqual([['undo', 1]])
    });

    test('undo and redo call apply with their direction and move the cursor only inside seal', () => {
        const states = [];
        let history;

        ({history} = create((row, direction, seal) => {
            const before = flags(history);

            seal();
            states.push([direction, before, flags(history)]);

            return {status: 'committed'}
        }));

        history.append({n: 1});
        history.undo();
        history.redo();

        expect(states).toEqual([
            ['undo', [true, false], [false, true]],
            ['redo', [false, true], [true, false]]
        ])
    });

    test('an append after an undo drops the redo tail', () => {
        const {history, log} = create(commit);

        history.append({n: 1});
        history.append({n: 2});
        history.undo();
        expect(history.canRedo).toBe(true);

        history.append({n: 3});
        expect(history.canRedo, 'the undone row is gone').toBe(false);

        history.undo();
        history.undo();

        expect(log).toEqual([['undo', 2], ['undo', 3], ['undo', 1]])
    });

    test('a stale refusal leaves canUndo, canRedo and the cursor as they were', () => {
        let refuse = false;

        const {history, log} = create((row, direction, seal) => refuse ? {reason: 'stale', status: 'refused'} : commit(row, direction, seal));

        history.append({n: 1});
        history.append({n: 2});

        refuse = true;
        expect(history.undo()).toEqual({reason: 'stale', status: 'refused'});
        expect(flags(history)).toEqual([true, false]);

        refuse = false;
        history.undo();

        refuse = true;
        expect(history.redo()).toEqual({reason: 'stale', status: 'refused'});
        expect(flags(history), 'the redo tail survived the refusal').toEqual([true, true]);

        refuse = false;
        history.redo();

        expect(log, 'each refusal asked for the row the cursor still names').toEqual([
            ['undo', 2], ['undo', 2], ['redo', 2], ['redo', 2]
        ])
    });

    test('a refusal after seal puts the cursor back', () => {
        const {history} = create((row, direction, seal) => {
            seal();
            return {reason: 'stale', status: 'refused'}
        });

        history.append({n: 1});

        expect(history.undo()).toEqual({reason: 'stale', status: 'refused'});
        expect(flags(history)).toEqual([true, false])
    });

    test('an append during apply returns false and a nested undo is refused busy', () => {
        const nested = [];
        let history;

        ({history} = create((row, direction, seal) => {
            nested.push(history.append({n: 9}), history.undo());

            return commit(row, direction, seal)
        }));

        history.append({n: 1});
        history.undo();

        expect(nested).toEqual([false, {reason: 'busy', status: 'refused'}]);
        expect(flags(history), 'the replay was no new action').toEqual([false, true]);

        history.redo();
        expect(flags(history), 'only the first row ever existed').toEqual([true, false])
    });

    for (const sealFirst of [true, false]) {
        test(`an apply that throws ${sealFirst ? 'after' : 'before'} seal leaves the history as it was and rethrows`, () => {
            let broken = true;

            const {history, log} = create((row, direction, seal) => {
                sealFirst && seal();

                if (broken) {
                    throw new Error('boom')
                }

                !sealFirst && seal();

                return {status: 'committed'}
            });

            history.append({n: 1});

            expect(() => history.undo()).toThrow('boom');
            expect(flags(history)).toEqual([true, false]);

            broken = false;
            expect(history.undo(), 'the row is still there').toEqual({status: 'committed'});
            expect(log).toEqual([['undo', 1], ['undo', 1]])
        })
    }

    test('committed without seal throws, and the history stays as it was', () => {
        const {history} = create(() => ({status: 'committed'}));

        history.append({n: 1});

        expect(() => history.undo()).toThrow(/seal/);
        expect(flags(history)).toEqual([true, false])
    });

    test('a step reaches afterSet hooks, and an effect reading both flags runs once per step', () => {
        const hooks = [];

        class Watched extends DataHistory {
            static config = {className: 'Test.data.WatchedHistory'}

            afterSetCanRedo(value, oldValue) {
                hooks.push(['canRedo', value, oldValue])
            }

            afterSetCanUndo(value, oldValue) {
                hooks.push(['canUndo', value, oldValue])
            }
        }

        const history = Neo.create(Neo.setupClass(Watched), {participant: {apply: ({seal}) => (seal(), {status: 'committed'})}});
        let   runs    = 0;
        const effect  = new Effect(() => {
            runs++;
            history.canUndo;
            history.canRedo
        });

        owned.push(history);
        hooks.length = 0;

        history.append({n: 1});

        const afterAppend = runs;

        history.undo();

        expect(hooks).toEqual([['canUndo', true, false], ['canRedo', true, false], ['canUndo', false, true]]);
        expect(runs - afterAppend, 'one pass for a two-flag step').toBe(1);

        effect.destroy()
    });

    test('a step an observer appends while hearing of another is delivered next, in order; an undo there is busy', () => {
        const {history} = create(commit),
              answers   = [],
              heard     = [];

        history.append({n: 1});
        history.observeConfig(history, 'canRedo', value => {
            if (value) {
                answers.push(history.undo().reason);
                history.append({n: 2})
            }
        });
        history.observeConfig(history, 'canUndo', (value, oldValue) => heard.push([value, oldValue]));

        expect(history.undo()).toEqual({status: 'committed'});
        expect(answers).toEqual(['busy']);
        expect(heard, 'the undo, then the append: never inverted').toEqual([[false, true], [true, false]]);
        expect(flags(history), 'the flags match the cursor').toEqual([true, false])
    });

    test('a seal kept from an earlier undo cannot move a later redo', () => {
        let kept;

        const {history} = create((row, direction, seal) => {
            direction === 'undo' && (kept = seal);
            kept();

            return {status: 'committed'}
        });

        history.append({n: 1});
        history.append({n: 2});

        expect(history.undo()).toEqual({status: 'committed'});
        expect(() => history.redo(), 'the earlier seal is refused').toThrow(/its own row/);
        expect(flags(history), 'the cursor did not move').toEqual([true, true])
    });

    test('seal is one-shot and valid only while a row is applied', () => {
        const errors = [];
        let stored;

        const {history} = create((row, direction, seal) => {
            stored = seal;
            seal();

            try {
                seal()
            } catch (error) {
                errors.push(error)
            }

            return {status: 'committed'}
        });

        history.append({n: 1});
        history.append({n: 2});
        history.undo();

        expect(errors, 'the second call threw').toHaveLength(1);
        expect(flags(history), 'and moved nothing').toEqual([true, true]);
        expect(() => stored(), 'a seal kept past apply is spent').toThrow();
        expect(flags(history)).toEqual([true, true])
    });

    test('depth bounds the rows, and a later change is forwarded', () => {
        const {history, log} = create(commit, {depth: 3});

        [1, 2, 3].forEach(n => history.append({n}));
        history.depth = 2;
        history.append({n: 4});

        expect(history.undo()).toEqual({status: 'committed'});
        expect(history.undo()).toEqual({status: 'committed'});
        expect(history.undo(), 'two rows were kept').toEqual({reason: 'empty', status: 'refused'});
        expect(log).toEqual([['undo', 4], ['undo', 3]])
    });

    test('an invalid depth throws at construction and is refused later, so the owner and its rows keep one bound', () => {
        const {logError} = Neo,
              logged     = [],
              instances  = Neo.manager.Instance.getCount();

        expect(() => Neo.create(DataHistory, {depth: 0}), 'throws at construction').toThrow(RangeError);
        expect(Neo.manager.Instance.getCount(), 'no half-built owner stays registered').toBe(instances);

        const {history, log} = create(commit, {depth: 2});

        Neo.logError = message => logged.push(message);

        try {
            history.depth = 1.5
        } finally {
            Neo.logError = logError
        }

        expect(history.depth, 'the bound in force stays').toBe(2);
        expect(logged).toHaveLength(1);

        [1, 2, 3].forEach(n => history.append({n}));

        expect(history.undo()).toEqual({status: 'committed'});
        expect(history.undo()).toEqual({status: 'committed'});
        expect(history.undo(), 'the owned history kept the same bound').toEqual({reason: 'empty', status: 'refused'});
        expect(log).toEqual([['undo', 3], ['undo', 2]])
    })
});

/**
 * @summary The Store as the participant: edits record, undo and redo replay them as one `updateRows` batch.
 */
test.describe('Neo.data.Store history (#23994)', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(store => store.destroy()));

    const create = async (config={}) => {
        const store = Neo.create(Store, {
            history: {},
            model  : {module: Model, fields: [
                {name: 'id', type: 'Integer'},
                {name: 'name', type: 'String'},
                {name: 'score', type: 'Integer'},
                {name: 'active', type: 'Boolean'},
                {name: 'due', type: 'Date'},
                {name: 'meta', type: 'Object'},
                {name: 'double', type: 'Integer', calculate: data => data.score * 2}
            ]},
            data: Array.from({length: 4}, (_, i) => ({
                active: i % 2 === 0,
                due   : new Date(Date.UTC(2026, 0, i + 1)),
                id    : i + 1,
                meta  : {tags: ['row ' + (i + 1)]},
                name  : 'row ' + (i + 1),
                score : i + 1
            })),
            ...config
        });

        owned.push(store);
        await store.ready();

        return store
    };

    const flags     = history => [history.canUndo, history.canRedo],
          rawRow    = (store, id) => (store.allItems || store)._items.find(item => item.id === id),
          recording = store => {
              const events = [];

              store.on({
                  recordChange: data => events.push(['record', data.record.id, data.isBatch]),
                  rowsChange  : data => events.push(['rows', ...data.keys])
              });

              return events
          };

    test('a listener on the first change of an edit, an undo and a redo reads the final history state', async () => {
        const store = await create(),
              seen  = [];

        store.on('recordChange', () => seen.push(flags(store.history)));

        store.get(1).score = 10;
        store.history.undo();
        store.history.redo();

        expect(seen).toEqual([[true, false], [false, true], [true, false]])
    });

    test('a filter the edit re-applies observes first, and reads the final state too', async () => {
        const store = await create({filters: [{property: 'active', reapplyOnRecordChange: true, value: true}]}),
              seen  = [];

        store.on({
            filter      : () => seen.push(['filter', ...flags(store.history)]),
            recordChange: () => seen.push(['record', ...flags(store.history)])
        });

        store.get(1).active = false;
        store.history.undo();
        store.history.redo();

        expect(seen).toEqual([
            ['filter', true, false], ['record', true, false],
            ['record', false, true], ['filter', false, true],
            ['record', true, false], ['filter', true, false]
        ]);
        expect(store.allItems.history, 'the unfiltered projection holds no history of its own').toBeNull()
    });

    test('a field edit undoes and redoes to identical record data, under the same key', async () => {
        const store  = await create(),
              record = store.get(2),
              start  = record.toJSON();

        record.set({name: 'renamed', score: 20});

        const edited = record.toJSON();

        expect(edited.double, 'the calculated field followed the edit').toBe(40);

        expect(store.history.undo()).toEqual({status: 'committed'});
        expect(record.toJSON()).toEqual(start);
        expect(store.get(2), 'the record keeps its identity').toBe(record);
        expect(store.getKey(record)).toBe(2);

        expect(store.history.redo()).toEqual({status: 'committed'});
        expect(record.toJSON()).toEqual(edited)
    });

    test('an updateRows batch over a record and a never-hydrated Turbo row undoes and redoes as one step', async () => {
        const store  = await create({autoInitRecords: false}),
              record = store.get(1),
              events = recording(store);

        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);
        events.length = 0;

        expect(store.history.undo()).toEqual({status: 'committed'});
        expect([record.score, rawRow(store, 2).score]).toEqual([1, 2]);
        expect(events, 'one batch: its record, then one rowsChange').toEqual([['record', 1, true], ['rows', 1, 2]]);
        expect(RecordFactory.isRecord(rawRow(store, 2)), 'the raw row stays raw').toBe(false);
        expect(flags(store.history), 'the batch was one step').toEqual([false, true]);

        events.length = 0;

        expect(store.history.redo()).toEqual({status: 'committed'});
        expect([record.score, rawRow(store, 2).score]).toEqual([10, 20]);
        expect(events).toEqual([['record', 1, true], ['rows', 1, 2]]);
        expect(flags(store.history)).toEqual([true, false])
    });

    for (const operation of ['edit', 'undo', 'redo']) {
        test(`a frozen third row rolls back a mixed ${operation} and permits retry`, async () => {
            const store   = await create({autoInitRecords: false}),
                  record  = store.get(1),
                  second  = rawRow(store, 2),
                  third   = rawRow(store, 3),
                  history = store.history,
                  edit    = () => store.updateRows([1, 2, 3].map(key => ({key, values: {score: key * 10}}))),
                  run     = () => operation === 'edit' ? edit() : history[operation](),
                  scores  = () => [record.score, second.score, rawRow(store, 3).score];

            if (operation !== 'edit') edit();
            if (operation === 'redo') history.undo();

            const events = recording(store),
                  before = [...scores(), ...flags(history), record.version, record.isModified];

            Object.freeze(third);
            expect(run).toThrow();
            expect([...scores(), ...flags(history), record.version, record.isModified]).toEqual(before);
            expect(store.getRow(1)).toBe(record);
            expect(store.getRow(2)).toBe(second);
            expect(store.getRow(3)).toBe(third);
            expect(events).toEqual([]);

            store.splice(2, 1, {...third});
            run();
            expect(scores()).toEqual(operation === 'undo' ? [1, 2, 3] : [10, 20, 30]);
            expect(flags(history)).toEqual(operation === 'undo' ? [false, true] : [true, false])
        })
    }

    test('raw refusal and failed admission restore shared paths, absent fields and Soft Hydration', async () => {
        class RejectingHistory extends StoreHistory {
            static config = {className: 'Test.data.RejectingHistory'}

            /**
             * @summary Rejects the batch after the tentative append.
             * @param {Object[]} rows
             * @param {Object[]} before
             */
            recordBatch(rows, before) {
                super.recordBatch(rows, before);
                throw new Error('admission failed')
            }
        }

        const details = {label: 'shared'},
              store   = await create({
                  autoInitRecords: false,
                  history        : {module: Neo.setupClass(RejectingHistory)},
                  model          : {module: Model, trackModifiedFields: true, fields: [
                      {name: 'id', type: 'Integer'},
                      {name: 'score', type: 'Integer'},
                      {name: 'name', type: 'String'},
                      {name: 'details', fields: [{name: 'rank', type: 'Integer'}]},
                      {name: 'double', type: 'Integer', calculate: data => data.score * 2}
                  ]},
                  data: [{id: 1, score: 1}, {id: 2, score: 2}, {id: 3, score: 3}, {id: 4}]
              }),
              record  = store.get(1),
              raw     = rawRow(store, 2),
              other   = rawRow(store, 4),
              edit    = () => store.updateRows([
                  {key: 1, values: {score: 10}},
                  {key: 2, values: {score: 20, name: 'added', 'details.rank': 5}},
                  {key: 3, values: {'details.rank': 6, score: 30}}
              ]);

        raw.details = other.details = details;
        record.score = 5;
        expect(store.resolveField(raw, 'double')).toBe(4);

        const cache   = raw[Symbol.for('ownValues')],
              version = record.version,
              events  = recording(store);

        Object.freeze(rawRow(store, 3));

        for (const failure of [TypeError, 'admission failed']) {
            const last = rawRow(store, 3);

            expect(edit).toThrow(failure);
            expect([record.score, record.double, record.version, record.isModified]).toEqual([5, 10, version, true]);
            expect(store.getRow(2)).toBe(raw);
            expect(raw.details).toBe(details);
            expect(other.details).toBe(details);
            expect(Object.hasOwn(details, 'rank')).toBe(false);
            expect(Object.hasOwn(raw, 'name')).toBe(false);
            expect(Object.hasOwn(last, 'details')).toBe(false);
            expect([raw.score, raw.double, last.score]).toEqual([2, 4, 3]);
            expect(raw[Symbol.for('ownValues')]).toBe(cache);
            expect(store.resolveField(raw, 'double')).toBe(4);
            expect(events).toEqual([]);
            expect(flags(store.history)).toEqual([true, false]);

            if (Object.isFrozen(last)) store.splice(2, 1, {...last})
        }

        store.history.undo();
        expect([record.score, record.isModified]).toEqual([1, false])
    });

    test('the first listener sees the whole mixed edit and throwing leaves exactly one step', async () => {
        const store  = await create({autoInitRecords: false}),
              record = store.get(1),
              seen   = [];

        store.on('recordChange', () => {
            seen.push([record.score, rawRow(store, 2).score, ...flags(store.history)]);
            if (seen.length === 1) throw new Error('listener failed')
        });

        const {errors, missing} = store.updateRows([
            {key: 1, values: {score: 10}}, {key: 2, values: {score: 15}},
            {key: 9, values: {score: 90}}, {key: 2, values: {score: 20}}
        ]);

        expect(errors.map(error => error.message)).toEqual(['listener failed']);
        expect(missing).toEqual([9]);
        expect(seen).toEqual([[10, 20, true, false]]);
        expect(RecordFactory.isRecord(rawRow(store, 4))).toBe(false);
        store.history.undo();
        expect(seen[1]).toEqual([1, 2, false, true])
    });

    test('the observers of canUndo hear of a batch once its raw rows hold their values, and never of a rolled-back one', async () => {
        const store  = await create({autoInitRecords: false}),
              record = store.get(1),
              heard  = [];

        store.observeConfig(store.history, 'canUndo', value => heard.push([value, record.score, rawRow(store, 2).score]));
        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);

        expect(heard, 'one delivery, after the raw row was written').toEqual([[true, 10, 20]]);

        Object.freeze(rawRow(store, 3));

        expect(() => store.updateRows([{key: 1, values: {score: 100}}, {key: 3, values: {score: 300}}]), 'a frozen raw row refuses its write').toThrow();
        expect([record.score, rawRow(store, 3).score], 'the batch rolled back').toEqual([10, 3]);
        expect(store.history.undo(), 'its step went with it: the batch before is the one undone').toEqual({status: 'committed'});
        expect([record.score, rawRow(store, 2).score]).toEqual([1, 2])
    });

    test('an observer that throws is logged, and the committed batch and its step stand', async () => {
        const store      = await create({autoInitRecords: false}),
              record     = store.get(1),
              logged     = [],
              {logError} = Neo;

        store.observeConfig(store.history, 'canUndo', () => {throw new Error('observer')});
        Neo.logError = error => logged.push(error.message);

        try {
            store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);

            expect([record.score, rawRow(store, 2).score]).toEqual([10, 20]);
            expect(flags(store.history)).toEqual([true, false]);
            expect(store.history.undo()).toEqual({status: 'committed'});
            expect(logged, 'both deliveries logged the throw').toEqual(['observer', 'observer'])
        } finally {
            Neo.logError = logError
        }
    });

    test('an undo from a listener of the edit it would undo is refused busy; once published, the edit undoes', async () => {
        const store   = await create(),
              answers = [];

        store.on('recordChange', () => answers.length === 0 && answers.push(store.history.undo()));
        store.get(1).score = 10;

        expect(answers, 'refused inside the publication').toEqual([{reason: 'busy', status: 'refused'}]);
        expect(store.history.undo()).toEqual({status: 'committed'});
        expect(store.get(1).score).toBe(1)
    });

    test('a cyclic value stays unrecorded and publishes; a recording that throws is reverted, logged and published', async () => {
        const store      = await create(),
              record     = store.get(1),
              events     = recording(store),
              cycle      = {},
              logged     = [],
              {logError} = Neo;

        cycle.self  = cycle;
        record.meta = cycle;

        expect(events, 'it published').toEqual([['record', 1, undefined]]);
        expect(flags(store.history), 'and is no step').toEqual([false, false]);

        store.history.recordEdits = () => {throw new Error('recording')};
        Neo.logError = error => logged.push(error.message);

        try {
            record.score = 10
        } finally {
            Neo.logError = logError;
            delete store.history.recordEdits
        }

        expect(logged).toEqual(['recording']);
        expect([record.score, events.at(-1)], 'the write stands and published').toEqual([10, ['record', 1, undefined]]);
        expect(store.history.admitting, 'no admission is left open').toBe(false);

        record.score = 20;

        expect(store.history.undo(), 'later edits still undo').toEqual({status: 'committed'});
        expect(record.score).toBe(10)
    });

    test('a batch reaches the history\'s observers after its whole publication, and its listeners are refused busy', async () => {
        const store   = await create({filters: [{property: 'active', reapplyOnRecordChange: true, value: true}]}),
              heard   = [],
              answers = [];

        store.observeConfig(store.history, 'canUndo', value => heard.push([value, store.isUpdatingRows, store.getCount()]));
        store.on({
            filter    : () => answers.push(['filter', store.history.undo().reason]),
            rowsChange: () => answers.push(['rows', store.history.undo().reason])
        });

        store.updateRows([{key: 1, values: {active: false}}]);

        expect(heard, 'once rowsChange fired: no batch running, the filtered count').toEqual([[true, false, 1]]);
        expect(answers).toEqual([['filter', 'busy'], ['rows', 'busy']])
    });

    test('a nested field round-trips for a record and for a Turbo row', async () => {
        const store = await create({
                  autoInitRecords: false,
                  data           : [{details: {rank: 1}, id: 1}, {details: {rank: 2}, id: 2}],
                  model          : {module: Model, fields: [
                      {name: 'id', type: 'Integer'},
                      {name: 'details', fields: [{name: 'rank', type: 'Integer'}]}
                  ]}
              }),
              record = store.get(1);

        store.updateRows([{key: 1, values: {'details.rank': 10}}, {key: 2, values: {'details.rank': 20}}]);
        expect([record.get('details.rank'), rawRow(store, 2).details.rank]).toEqual([10, 20]);

        store.history.undo();
        expect([record.get('details.rank'), rawRow(store, 2).details.rank]).toEqual([1, 2]);

        store.history.redo();
        expect([record.get('details.rank'), rawRow(store, 2).details.rank]).toEqual([10, 20])
    });

    test('a filtered-out Turbo row takes its undo too', async () => {
        const store = await create({autoInitRecords: false, filters: [{property: 'active', value: true}]});

        expect(store.items.map(item => item.id), 'rows 2 and 4 are filtered out').toEqual([1, 3]);

        store.updateRows([{key: 2, values: {score: 20}}]);
        expect(rawRow(store, 2).score).toBe(20);

        store.history.undo();
        expect(rawRow(store, 2).score).toBe(2);

        store.history.redo();
        expect(rawRow(store, 2).score).toBe(20)
    });

    test('a later edit to another record survives an undo', async () => {
        const store = await create();

        store.get(1).score = 10;
        store.get(2).setSilent({score: 20}); // a later edit, which no history row holds

        expect(store.history.undo()).toEqual({status: 'committed'});
        expect([store.get(1).score, store.get(2).score], 'only the rows of the undone step moved').toEqual([1, 20]);

        expect(store.history.redo()).toEqual({status: 'committed'});
        expect([store.get(1).score, store.get(2).score]).toEqual([10, 20])
    });

    test('an undo whose fields changed since refuses stale and writes nothing', async () => {
        const store  = await create(),
              record = store.get(1),
              events = recording(store);

        record.score = 10;
        record.setSilent({score: 99});
        events.length = 0;

        expect(store.history.undo()).toEqual({reason: 'stale', status: 'refused'});
        expect(record.score, 'the later value stays').toBe(99);
        expect(events).toEqual([]);
        expect(flags(store.history), 'the cursor stayed').toEqual([true, false]);

        record.setSilent({score: 10});
        expect(store.history.undo(), 'the same step applies once its fields hold what it recorded').toEqual({status: 'committed'});
        expect(record.score).toBe(1)
    });

    test('a record the Store no longer holds refuses stale', async () => {
        const store = await create();

        store.get(1).score = 10;
        store.remove(1);

        expect(store.history.undo()).toEqual({reason: 'stale', status: 'refused'});
        expect(flags(store.history)).toEqual([true, false])
    });

    test('a batch whose Turbo row changed since refuses stale as a whole', async () => {
        const store  = await create({autoInitRecords: false}),
              record = store.get(1),
              events = recording(store);

        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);
        rawRow(store, 2).score = 99;
        events.length = 0;

        expect(store.history.undo()).toEqual({reason: 'stale', status: 'refused'});
        expect([record.score, rawRow(store, 2).score], 'not even the row that still matched was written').toEqual([10, 99]);
        expect(events).toEqual([]);
        expect(flags(store.history)).toEqual([true, false])
    });

    test('a Date field round-trips through an edit and a batch', async () => {
        const store   = await create(),
              record  = store.get(1),
              start   = record.due.getTime(),
              edited  = Date.UTC(2026, 5, 15, 12, 30, 45, 123),
              batched = '2027-02-03T04:05:06.007Z';

        record.due = new Date(edited);

        store.history.undo();
        expect(record.due.getTime()).toBe(start);
        store.history.redo();
        expect(record.due.getTime()).toBe(edited);

        store.updateRows([{key: 1, values: {due: batched}}]);
        expect(record.due.toISOString()).toBe(batched);

        store.history.undo();
        expect(record.due.getTime(), 'the batch undid, not the edit').toBe(edited);
        store.history.redo();
        expect(record.due.toISOString()).toBe(batched)
    });

    test('a batch records what its records hold, not what the caller wrote', async () => {
        const store  = await create(),
              record = store.get(1);

        store.updateRows([{key: 1, values: {score: '10'}}]);
        expect(record.score, 'the record parsed the value').toBe(10);

        expect(store.history.undo(), 'the row holds 10, so the record still matches it').toEqual({status: 'committed'});
        expect(record.score).toBe(1);

        expect(store.history.redo()).toEqual({status: 'committed'});
        expect(record.score).toBe(10)
    });

    test('an object field undoes to a copy, never to the frozen row', async () => {
        const store  = await create(),
              record = store.get(1);

        record.meta = {tags: ['changed']};
        store.history.undo();

        expect(record.meta).toEqual({tags: ['row 1']});
        expect(Object.isFrozen(record.meta), 'the record adopted a thawed copy').toBe(false);

        record.meta.tags.push('mutable');
        expect(record.meta.tags, 'and the record can still change it in place').toEqual(['row 1', 'mutable'])
    });

    test('a write no row can hold is not recorded and still applies; a key write and an unchanged batch are no step', async () => {
        const store  = await create(),
              record = store.get(1),
              events = recording(store);

        class Probe {}

        record.meta = {run() {}};
        record.meta = new Probe();
        record.due  = new Date(NaN);

        expect(events.filter(([name]) => name === 'record'), 'all three published').toHaveLength(3);
        expect(flags(store.history), 'and none was recorded').toEqual([false, false]);

        store.updateKey(store.get(2), 20);
        expect(store.get(20).name, 'the key moved').toBe('row 2');
        expect(flags(store.history), 'a key edit is no step').toEqual([false, false]);

        store.updateRows([{key: 3, values: {score: 3}}]);
        expect(flags(store.history), 'a batch that changes nothing is no step').toEqual([false, false])
    });

    test('a field a record never held records its absence as null', async () => {
        const store  = await create(),
              record = store.add({id: 5, score: 5})[0];

        record.name = 'late';
        expect(flags(store.history), 'recorded although no value came before').toEqual([true, false]);

        store.history.undo();
        expect(record.name, 'a record cannot unset a field: null stands for the absence').toBeNull();

        store.history.redo();
        expect(record.name).toBe('late')
    });

    test('a listener that throws while a row replays is logged, and the replay stands', async () => {
        const store      = await create(),
              record     = store.get(1),
              logged     = [],
              {logError} = Neo;

        record.score = 10;
        Neo.logError = error => logged.push(error.message);

        try {
            // a record listener: the batch collects its error and publishes on
            store.on('recordChange', ({isBatch}) => {
                if (isBatch) throw new Error('record listener failed')
            });

            expect(store.history.undo()).toEqual({status: 'committed'});
            expect([record.score, ...flags(store.history)], 'applied, and the cursor moved with it').toEqual([1, false, true]);

            // a rowsChange listener: it throws out of updateRows(), after the cursor moved
            store.on('rowsChange', () => {throw new Error('rows listener failed')});

            expect(store.history.redo()).toEqual({status: 'committed'});
            expect([record.score, ...flags(store.history)]).toEqual([10, true, false])
        } finally {
            Neo.logError = logError
        }

        expect(logged).toEqual(['record listener failed', 'rows listener failed'])
    });

    test('a history call that throws leaves records, raw rows and the cursor as they were', async () => {
        const store  = await create({autoInitRecords: false}),
              first  = store.get(1),
              events = recording(store);

        first.score = 5;
        store.updateRows([{key: 1, values: {score: 10}}, {key: 2, values: {score: 20}}]);
        events.length = 0;

        // replay fails after raw writes
        store.history.seal = () => {throw new Error('seal failed')};
        expect(() => store.history.undo()).toThrow('seal failed');
        delete store.history.seal;

        expect([first.score, rawRow(store, 2).score], 'neither the record nor the raw row moved').toEqual([10, 20]);
        expect(events).toEqual([]);
        expect(flags(store.history), 'the cursor stayed').toEqual([true, false]);

        // recording fails at append
        store.history.append = () => {throw new Error('append failed')};
        expect(() => store.updateRows([{key: 1, values: {score: 30}}, {key: 3, values: {score: 40}}])).toThrow('append failed');
        delete store.history.append;

        expect([first.score, rawRow(store, 3).score], 'neither the record nor the raw row moved').toEqual([10, 3]);
        expect(events).toEqual([]);

        store.history.undo();
        store.history.undo();
        expect([first.score, rawRow(store, 2).score], 'the failed batch left no step: the two before it undo').toEqual([1, 2])
    });

    test('two Stores with their own history never move each other, nor a standalone transaction History', async () => {
        const first   = await create(),
              second  = await create(),
              history = Neo.create(TransactionHistory, {}),
              rows    = (history.append({n: 1}), history.rows);

        first.get(1).score = 10;
        second.get(1).score = 30;
        first.history.undo();

        expect(first.get(1).score).toBe(1);
        expect(second.get(1).score, 'the other Store kept its edit').toBe(30);
        expect(flags(first.history)).toEqual([false, true]);
        expect(flags(second.history), 'and its cursor').toEqual([true, false]);

        second.history.undo();
        second.history.redo();

        expect([history.cursor, history.count, history.sequence, history.rows], 'the standalone history is where it was')
            .toEqual([0, 1, 1, rows]);

        history.destroy()
    });

    test('a Store without history records nothing', async () => {
        const store  = await create({history: null}),
              events = recording(store);

        store.get(1).score = 10;
        store.updateRows([{key: 2, values: {score: 20}}]);

        expect(store.history).toBeNull();
        expect(events, 'its edits publish as ever').toEqual([['record', 1, undefined], ['record', 2, true], ['rows', 2]])
    });

    test('a TreeStore refuses a history: a collapse toggle must never become an undo step', () => {
        const {logError} = Neo,
              logged     = [];

        Neo.logError = message => logged.push(message);

        try {
            const store = Neo.create(TreeStore, {
                data   : [{id: 1, collapsed: true, isLeaf: false, parentId: null}],
                history: {},
                model  : {module: TreeModel}
            });

            owned.push(store);

            expect(store.history).toBeNull();
            expect(logged, 'the refusal says why').toEqual([`${store.className}: a TreeStore does not support history`])
        } finally {
            Neo.logError = logError
        }
    });

    test('the Store names its history class and never imports it: unloaded, the config says so and records nothing', async () => {
        const Unloaded = Neo.data.StoreHistory,
              logged   = [],
              {error}  = console;

        delete Neo.data.StoreHistory;
        console.error = message => logged.push(message);

        try {
            const store = await create();

            expect(store.history).toBeNull()
        } finally {
            console.error = error;
            Neo.data.StoreHistory = Unloaded
        }

        expect(logged[0]).toContain('Neo.data.StoreHistory')
    });

    test('an instance becomes the Store\'s own history, and a replaced or retired one is destroyed', async () => {
        const own   = Neo.create(StoreHistory, {}),
              store = await create({filters: [{property: 'active', value: true}], history: own});

        expect(store.history).toBe(own);
        expect(store.allItems.history, 'the unfiltered projection did not take it').toBeNull();

        store.get(1).score = 10;

        expect(own.undo(), 'the Store is its participant').toEqual({status: 'committed'});
        expect(store.get(1).score).toBe(1);

        store.history = {};
        expect(own.isDestroyed).toBe(true);

        const next = store.history;

        store.destroy();
        expect(next.isDestroyed).toBe(true)
    })
});
