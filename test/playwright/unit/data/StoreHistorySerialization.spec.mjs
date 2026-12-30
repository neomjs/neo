/**
 * @summary Public history snapshots, commit events and Store membership after recovery.
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreHistorySerializationTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import History        from '../../../../src/data/History.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';

const owned    = [],
      first    = '2026-01-01T01:02:03.004Z',
      second   = '2026-02-02T02:03:04.005Z',
      snapshot = history => JSON.parse(JSON.stringify(history.exportState())),
      create   = async (autoInitRecords=true, score=1, due=first) => {
          const store = Neo.create(Store, {
              autoInitRecords,
              data   : [{id: 1, score, due: new Date(due)}, {id: 2, score: 2}],
              history: {depth: 4},
              model  : {module: Model, fields: [
                  {name: 'id', type: 'Integer'},
                  {name: 'score', type: 'Integer'},
                  {name: 'due', type: 'Date'}
              ]}
          });

          owned.push(store);
          await store.ready();

          return store
      };

test.afterEach(() => owned.splice(0).reverse().forEach(owner => owner.destroy()));

for (const eager of [true, false]) {
    test(`mid-stack JSON restores Date and primitive fields, eager=${eager}`, async () => {
        const source = await create(eager);

        source.updateRows([{key: 1, values: {due: new Date(second), score: 3}}]);
        source.updateRows([{key: 1, values: {score: 4}}]);
        source.history.undo();

        const state     = snapshot(source.history),
              store     = await create(eager, 3, second),
              {history} = store,
              recover   = history.onHydratedRows.bind(history),
              timing    = [],
              check     = (score, due) => {
                  const row = store.getRow(1);

                  expect(RecordFactory.isRecord(row)).toBe(eager);
                  expect(row.score).toBe(score);
                  expect(row.due).toEqual(new Date(due))
              };

        history.depth = 1;
        history.onHydratedRows = rows => {
            recover(rows);
            timing.push('bound')
        };
        for (const flag of ['canUndo', 'canRedo', 'depth']) {
            history.observeConfig(history, flag, () => timing.push(flag))
        }
        history.on({stateChange: event => timing.push(event.action)});
        history.hydrateState(state);
        expect(timing[0]).toBe('bound');
        expect(timing.slice(1, 4).sort()).toEqual(['canRedo', 'canUndo', 'depth']);
        expect(timing[4]).toBe('hydrate');
        expect(history.exportState()).toEqual(state);
        expect(Reflect.ownKeys(state.rows[0]).sort()).toEqual(['id', 'recordedAt', 'records', 'sequence']);
        expect([history.depth, history.canUndo, history.canRedo]).toEqual([4, true, true]);
        expect(state.rows[0].records).toEqual([{key: 1, before: {due: first, score: 1}, after: {due: second, score: 3}}]);
        expect(history.undo()).toEqual({status: 'committed'});
        check(1, first);
        expect(history.redo()).toEqual({status: 'committed'});
        check(3, second);
        expect(history.redo()).toEqual({status: 'committed'});
        check(4, second)
    })
}

test('binding precedes flags and commits expose the same frozen step after delivery', () => {
    const events  = [],
          order   = [],
          applied = [],
          history = Neo.create(History, {participant: {
              apply({row, seal}) {
                  applied.push(row);
                  expect(history.append({})).toBe(false);
                  expect(history.appendRow({})).toBeNull();
                  expect(() => history.exportState()).toThrow(/busy/);
                  expect(() => history.hydrateState(state)).toThrow(/busy/);
                  seal();
                  return {status: 'committed'}
              }
          }}),
          state = snapshot(history);

    owned.push(history);
    history.observeConfig(history, 'canUndo', () => order.push('flag'));
    history.on({stateChange(event) {
        order.push(event.action);
        events.push([event, history.admitting, history.applying, history.exportState().cursor])
    }});

    const retained = history.appendRow({data: [1]}, row => order.push(row));

    expect(order[0]).toBe(retained);
    expect(Object.isFrozen(retained.data)).toBe(true);
    history.undo();
    expect(() => history.appendRow({}, () => {throw new Error('binding')})).toThrow('binding');
    history.admit();
    expect(history.append({})).toBe(true);
    expect(() => history.exportState()).toThrow(/busy/);
    expect(() => history.hydrateState(state)).toThrow(/busy/);
    history.revert();
    history.redo();

    expect(order.slice(1)).toEqual(['flag', 'append', 'flag', 'undo', 'flag', 'redo']);
    expect(applied).toHaveLength(2);
    for (const row of applied) expect(row).toBe(retained);
    for (const [i, [event, admitting, applying, cursor]] of events.entries()) {
        expect(event.row).toBe(retained);
        expect(event.sequence).toBe(1);
        expect([admitting, applying, cursor, event.cursor]).toEqual([false, false, i === 1 ? -1 : 0, cursor])
    }
});

test('each admitted movement survives a throwing listener and observer appends stay ordered', () => {
    const history    = Neo.create(History, {}),
          events     = [],
          logged     = [],
          {logError} = Neo;

    owned.push(history);
    history.observeConfig(history, 'canUndo', () => history.append({n: 3}));
    history.on({stateChange({cursor, row, sequence}) {
        events.push([cursor, row.n, sequence, history.exportState().cursor]);
        throw new Error('listener')
    }});

    Neo.logError = error => logged.push(error.message);
    try {
        history.admit();
        history.append({n: 1});
        history.append({n: 2});
        expect(events).toEqual([]);
        history.deliver();
        expect(events).toEqual([[0, 1, 1, 2], [1, 2, 2, 2], [2, 3, 3, 2]]);
        expect(logged).toEqual(['listener', 'listener', 'listener'])
    } finally {
        Neo.logError = logError
    }
});

test('synchronous replay from the first listener follows the append for every listener', async () => {
    const store     = await create(),
          {history} = store,
          bind      = history.bindMemberships.bind(history),
          seen      = [];
    let bound, result;

    history.bindMemberships = row => {
        bind(row);
        bound = row
    };
    history.observeConfig(history, 'canUndo', () => seen.push(bound));
    history.on({stateChange({action}) {
        if (action === 'append') result = history.undo()
    }});
    history.on({stateChange: event => seen.push(event)});
    store.get(1).score = 3;

    expect(result).toEqual({status: 'committed'});
    expect(store.get(1).score).toBe(1);
    expect(seen[0]).toBe(bound);
    expect(seen[1]).toBe(bound);
    expect(seen.slice(2).map(event => event.action)).toEqual(['append', 'undo']);
    expect(seen[2].row).toBe(bound);
    expect(seen[3].row).toBe(bound)
});

test('a refused seal drops its pending notification', () => {
    const history = Neo.create(History, {participant: {
        apply({seal}) {
            seal();
            return {status: 'refused', reason: 'stale'}
        }
    }}), events = [];

    owned.push(history);
    history.append({});
    history.on({stateChange: event => events.push(event)});
    history.undo();
    expect(events).toEqual([]);
    expect(history.exportState().cursor).toBe(0)
});

test('restored neighbours keep exact identity and membership through every rejection and a retry', async () => {
    const store     = await create(),
          {history} = store,
          events    = [],
          order     = [],
          bind      = history.onHydratedRows.bind(history);

    store.get(1).score = 2;
    store.get(1).score = 3;
    history.undo();

    const state = snapshot(history);
    let retained, reject = false;

    history.onHydratedRows = rows => {
        order.push(['bind', history.exportState()]);
        bind(rows);
        if (reject) throw new Error('binding');
        retained = rows
    };
    history.on({stateChange(event) {
        order.push([event.action, history.exportState()]);
        events.push(event)
    }});
    for (const flag of ['canRedo', 'canUndo', 'depth']) {
        history.observeConfig(history, flag, () => order.push([flag]))
    }

    history.hydrateState(state);
    const original = retained,
          next     = {...state, depth: 7, cursor: -1};

    order.length = events.length = 0;
    reject = true;
    expect(() => history.hydrateState({...next, rows: [{records: []}]})).toThrow();
    expect(() => history.hydrateState({...next, version: 9})).toThrow();
    expect(order).toEqual([]);
    expect(() => history.hydrateState(next)).toThrow('binding');
    expect(order).toEqual([['bind', state]]);
    expect(history.exportState()).toEqual(state);
    expect([history.depth, history.canUndo, history.canRedo]).toEqual([4, true, true]);

    for (const [action, index] of [['redo', 1], ['undo', 1], ['undo', 0], ['redo', 0]]) {
        expect(history[action]()).toEqual({status: 'committed'});
        expect(events.at(-1).row).toBe(original[index])
    }

    reject = false;
    order.length = events.length = 0;
    history.hydrateState({...next, cursor: 0});
    expect(order).toEqual([['bind', state], ['depth'], ['hydrate', {...next, cursor: 0}]]);
    expect(events[0]).toMatchObject({action: 'hydrate', cursor: 0, sequence: 2});
    expect(events[0]).not.toHaveProperty('row');
    expect(retained[1]).not.toBe(original[1]);
    expect(Object.isFrozen(retained[1].records[0].before)).toBe(true);
    expect(history.redo()).toEqual({status: 'committed'});
    expect(events[1].row).toBe(retained[1])
});

test('invalid Store steps never reach membership binding', async () => {
    const store     = await create(),
          {history} = store;

    store.get(1).score = 3;
    const state = snapshot(history),
          row   = state.rows[0],
          edit  = row.records[0],
          calls = [];

    history.onHydratedRows = () => calls.push('bind');
    for (const invalid of [null, [], {rows: {}}, {...state, cursor: 1}]) {
        expect(() => history.hydrateState(invalid)).toThrow()
    }
    for (const records of [null, {}, [], [null], [edit, edit], ...[
        {key: null}, {key: {}}, {key: '1'}, {after: null}, {before: []}, {before: 1},
        {before: {}, after: {}}, {before: {id: 1}, after: {id: 2}}, {after: {other: 3}},
        {before: {score: Symbol()}}, {after: {score: new Date()}}, {proof: Symbol()}
    ].map(change => [{...edit, ...change}])]) {
        expect(() => history.hydrateState({...state, rows: [{...row, records}]})).toThrow()
    }
    expect(calls).toEqual([]);
    expect(history.exportState()).toEqual(state)
});

for (const direction of ['undo', 'redo']) {
    for (const scenario of ['missing', 'diverged', 'replaced']) {
        test(`restored ${direction} refuses a ${scenario} second target without writing either row`, async () => {
            const source = await create(false),
                  store  = await create(false),
                  events = [];

            source.updateRows([1, 2].map(key => ({key, values: {score: 5}})));
            if (direction === 'redo') source.history.undo();

            const state = snapshot(source.history),
                  score = direction === 'undo' ? 5 : 2;

            store.getRow(1).score = direction === 'undo' ? 5 : 1;
            store.getRow(2).score = scenario === 'diverged' ? 9 : score;
            if (scenario === 'missing') store.splice(null, [2], null, true);
            store.history.hydrateState(state);
            if (scenario === 'replaced') store.splice(null, [2], [{id: 2, score}], true);

            const before = store._items.map(row => row.score);

            store.on({rowsChange: () => events.push('write')});
            store.history.on({stateChange: () => events.push('commit')});
            expect(store.history[direction]()).toEqual({status: 'refused', reason: 'stale'});
            expect(store._items.map(row => row.score)).toEqual(before);
            expect(store.history.exportState()).toEqual(state);
            expect(events).toEqual([])
        })
    }
}
