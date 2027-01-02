import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'ManagerTransactionHistoryTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Collection     from '../../../../../src/collection/Base.mjs';
import History        from '../../../../../src/manager/transaction/History.mjs';

/**
 * A Group's history is an append-only authority over frozen plain rows with one cursor. These arms drive the
 * class alone — no manager, no participants: what is admitted, what a retained row refuses, how the cursor
 * moves, what eviction and the redo tail drop, what the serialized bytes are, and that the surface a
 * consumer can reach never mutates a row.
 */
test.describe('Neo.manager.transaction.History — frozen rows and the cursor', () => {
    let history;

    test.beforeEach(() => {
        history = Neo.create(History, {depth: 3})
    });

    test.afterEach(() => {
        history.destroy();
        history = null
    });

    test('append copies, stamps and freezes the descriptor to every depth; the cursor moves onto the row', () => {
        const descriptor = {kind: 'move', payload: {items: ['a', 'b'], nested: {x: 1}}},
              row        = history.append(descriptor);

        expect(row).not.toBe(descriptor);
        expect(row.kind).toBe('move');
        expect(row.payload).toEqual(descriptor.payload);
        expect(typeof row.id).toBe('string');
        expect(row.sequence).toBe(1);
        expect(typeof row.recordedAt).toBe('number');
        expect(Object.isFrozen(row)).toBe(true);
        expect(Object.isFrozen(row.payload)).toBe(true);
        expect(Object.isFrozen(row.payload.items)).toBe(true);
        expect(Object.isFrozen(row.payload.nested)).toBe(true);
        expect(Object.isFrozen(descriptor), 'the writer keeps a mutable descriptor of its own').toBe(false);
        expect(history.count).toBe(1);
        expect(history.cursor).toBe(0);
        expect(history.current).toBe(row);
        expect(history.canUndo).toBe(true);
        expect(history.canRedo).toBe(false);
        expect(history.has(row.id)).toBe(true);
        expect(history.get(row.id), 'keyed by the id the row carried in; the collection wrote nothing onto it').toBe(row);
        expect(history.getAt(0)).toBe(row)
    });

    test('a retained row refuses nested mutation and whole-field replacement; its bytes do not move', () => {
        const row   = history.append({kind: 'split', payload: {size: 0.5, items: ['a']}}),
              bytes = JSON.stringify(row);

        expect(() => { row.kind = 'tab' }).toThrow(TypeError);
        expect(() => { row.payload = {} }).toThrow(TypeError);
        expect(() => { row.payload.size = 1 }).toThrow(TypeError);
        expect(() => { row.payload.items.push('b') }).toThrow(TypeError);
        expect(() => { delete row.payload.size }).toThrow(TypeError);
        expect(() => { row.extra = true }).toThrow(TypeError);
        expect(JSON.stringify(row)).toBe(bytes);
        expect(history.getAt(0)).toBe(row);
        expect(history.cursor).toBe(0)
    });

    test('the reachable surface is read-only: rows is a fresh array, and the authority has no remove, insert, splice or sort', () => {
        const a    = history.append({kind: 'a'}),
              rows = history.rows;

        expect(rows).toEqual([a]);
        expect(history.rows, 'a new array on every read').not.toBe(rows);

        rows.length = 0;
        rows.push({kind: 'forged'});

        expect(history.rows, 'a consumer mutating its copy touches no row').toEqual([a]);
        expect(history.count).toBe(1);

        for (const method of ['remove', 'removeAt', 'insert', 'splice', 'add', 'push', 'pop', 'shift', 'unshift', 'move', 'reverse', 'clear', 'doSort']) {
            expect(typeof history[method], `${method} is not on the authority`).toBe('undefined')
        }
    });

    test('a descriptor that is not plain data, or an id already retained, is refused and nothing changes', () => {
        class Live {}

        const first  = history.append({id: 'row-1', kind: 'a'}),
              cyclic = {kind: 'a'};

        cyclic.self = cyclic;

        for (const bad of [
            null, undefined, 'row', 42, ['a'],
            {kind: 'a', apply: () => {}},
            {kind: 'a', at: new Date()},
            {kind: 'a', live: new Live()},
            {kind: 'a', big: 1n},
            {kind: 'a', map: new Map()},
            {kind: 'a', nested: {deep: {sym: Symbol('s')}}},
            cyclic
        ]) {
            expect(() => history.append(bad), `refused: ${bad && typeof bad === 'object' ? Object.keys(bad).join(',') : String(bad)}`).toThrow(TypeError)
        }

        expect(() => history.append({id: 'row-1', kind: 'again'})).toThrow(/already retained/);
        expect(history.count).toBe(1);
        expect(history.cursor).toBe(0);
        expect(history.sequence, 'a refused row consumes no sequence').toBe(1);
        expect(history.current).toBe(first)
    });

    test('a shared reference is plain data — it serializes twice, as JSON does', () => {
        const shared = {size: 0.5},
              row    = history.append({kind: 'a', left: shared, right: shared});

        expect(row.left).toEqual({size: 0.5});
        expect(row.right).toEqual({size: 0.5});
        expect(JSON.parse(JSON.stringify(row)).right.size).toBe(0.5)
    });

    test('a checkpoint restores a partially admitted append and its redo tail without mutation events, then normal notifications resume', () => {
        const originalAdd = Collection.prototype.add;
        let collection, first;

        try {
            Collection.prototype.add = function(item) {
                collection = this;
                return originalAdd.call(this, item)
            };
            first = history.append({id: 'a', payload: {value: 1}})
        } finally {
            Collection.prototype.add = originalAdd
        }

        const
            rows          = [first, history.append({id: 'b'}), history.append({id: 'c'})],
            notifications = [],
            scope         = {id: 'history-checkpoint-observer'};

        history.undo();
        history.undo();

        const checkpoint = history.captureState(),
              bytes      = JSON.stringify(history);

        collection.on('mutate', event => {
            notifications.push(event);
            if (event.addedItems?.some(row => row.id === 'failed')) {
                throw new Error('failure after Collection admission')
            }
        }, scope);

        expect(() => history.append({id: 'failed'})).toThrow('failure after Collection admission');
        expect(history.rows.map(row => row.id)).toEqual(['a', 'failed']);
        notifications.length = 0;

        history.restoreState(checkpoint);

        expect(JSON.stringify(history)).toBe(bytes);
        history.rows.forEach((row, index) => expect(row).toBe(rows[index]));
        expect(history.get('failed')).toBeNull();
        expect(history.canRedo).toBe(true);
        expect(notifications).toEqual([]);

        // A restore error must release its silent bracket and leave the checkpoint retryable.
        const retry  = history.captureState(),
              splice = collection.splice;

        history.redo();
        collection.splice = () => { throw new Error('restore fault') };

        try {
            expect(() => history.restoreState(retry)).toThrow('restore fault')
        } finally {
            collection.splice = splice
        }

        history.restoreState(retry);
        expect(JSON.stringify(history)).toBe(bytes);
        expect(notifications).toEqual([]);

        history.append({id: 'next'});
        expect(notifications.some(event => event.addedItems?.some(row => row.id === 'next'))).toBe(true)
    });

    test('checkpoints restore evicted row identities, cursor moves and an empty initial history', () => {
        const empty = history.captureState(),
              rows  = ['a', 'b', 'c'].map(id => history.append({id, payload: {id}}));

        history.undo();

        const checkpoint = history.captureState(),
              bytes      = JSON.stringify(history);

        expect(Object.isFrozen(checkpoint)).toBe(true);
        expect(() => { checkpoint.rows = [] }).toThrow(TypeError);

        history.redo();
        history.append({id: 'd'});
        history.append({id: 'e'});
        history.undo();
        expect(history.has('a')).toBe(false);

        history.restoreState(checkpoint);

        expect(JSON.stringify(history)).toBe(bytes);
        rows.forEach((row, index) => expect(history.getAt(index)).toBe(row));
        expect(history.peek('redo')).toBe(rows[2]);

        history.restoreState(empty);

        expect(history.rows).toEqual([]);
        expect(history.count).toBe(0);
        expect(history.cursor).toBe(-1);
        expect(history.sequence).toBe(0);
        expect(history.canUndo).toBe(false);
        expect(history.canRedo).toBe(false);
        expect(history.append({id: 'first-again'}).sequence).toBe(1)
    });

    test('foreign, forged, consumed and retired checkpoints cannot mutate a History', () => {
        const other = Neo.create(History, {depth: 3});

        try {
            history.append({id: 'owned'});
            const checkpoint = history.captureState(),
                  bytes      = JSON.stringify(history);

            for (const invalid of [null, {}, {...checkpoint}, other.captureState()]) {
                expect(() => history.restoreState(invalid)).toThrow(/belong to this live history/);
                expect(JSON.stringify(history)).toBe(bytes)
            }

            history.restoreState(checkpoint);
            expect(() => history.restoreState(checkpoint)).toThrow(/belong to this live history/);

            const retired = other.captureState();

            other.destroy();
            expect(() => other.restoreState(retired)).toThrow(/belong to this live history/);
            expect(() => other.captureState()).toThrow(/retired history/)
        } finally {
            !other.isDestroyed && other.destroy()
        }
    });

    test('append after undo drops the redo tail, and only the tail', () => {
        const a = history.append({kind: 'a'}),
              b = history.append({kind: 'b'}),
              c = history.append({kind: 'c'});

        expect(history.undo()).toBe(c);
        expect(history.undo()).toBe(b);
        expect(history.cursor).toBe(0);
        expect(history.canRedo).toBe(true);

        const d = history.append({kind: 'd'});

        expect(history.rows).toEqual([a, d]);
        expect(history.cursor).toBe(1);
        expect(history.canRedo).toBe(false);
        expect(history.redo(), 'the dropped tail cannot come back').toBeNull();
        expect(d.sequence, 'sequence counts admissions, not retained rows').toBe(4)
    });

    test('undo and redo walk the cursor deterministically and return the row to apply; peek shows it without moving', () => {
        const rows = ['a', 'b', 'c'].map(kind => history.append({kind}));

        expect(history.peek('redo'), 'nothing ahead of the newest row').toBeNull();
        expect(history.peek('undo')).toBe(rows[2]);
        expect(history.cursor, 'peek moved nothing').toBe(2);
        expect(history.redo()).toBeNull();
        expect(history.undo()).toBe(rows[2]);
        expect(history.undo()).toBe(rows[1]);
        expect(history.peek('undo')).toBe(rows[0]);
        expect(history.peek('redo')).toBe(rows[1]);
        expect(history.undo()).toBe(rows[0]);
        expect(history.cursor).toBe(-1);
        expect(history.current).toBeNull();
        expect(history.canUndo).toBe(false);
        expect(history.peek('undo')).toBeNull();
        expect(history.undo(), 'nothing behind the first row').toBeNull();
        expect(history.redo()).toBe(rows[0]);
        expect(history.redo()).toBe(rows[1]);
        expect(history.cursor).toBe(1);
        expect(history.current).toBe(rows[1]);
        expect(history.count, 'undo and redo retain every row').toBe(3);
        expect(() => history.peek('sideways')).toThrow(RangeError)
    });

    test('past the depth the oldest row is evicted and the cursor follows; a sequence is never reused', () => {
        const rows = ['a', 'b', 'c', 'd', 'e'].map(kind => history.append({kind}));

        expect(history.count).toBe(3);
        expect(history.rows).toEqual(rows.slice(2));
        expect(history.cursor).toBe(2);
        expect(history.current).toBe(rows[4]);
        expect(rows.map(row => row.sequence)).toEqual([1, 2, 3, 4, 5]);
        expect(history.undo()).toBe(rows[4]);
        expect(history.undo()).toBe(rows[3]);
        expect(history.undo()).toBe(rows[2]);
        expect(history.undo(), 'an evicted row is not undoable').toBeNull();
        expect(history.get(rows[0].id), 'evicted rows leave the authority').toBeNull();
        expect(history.has(rows[0].id)).toBe(false)
    });

    test('an append behind the newest row drops the tail first, then evicts from the front; the cursor stays on its row', () => {
        const rows = ['a', 'b', 'c'].map(kind => history.append({kind}));

        history.undo();

        const d = history.append({kind: 'd'});

        expect(history.rows, 'c dropped, nothing evicted at depth 3').toEqual([rows[0], rows[1], d]);

        const e = history.append({kind: 'e'});

        expect(history.rows, 'a evicted').toEqual([rows[1], d, e]);
        expect(history.cursor).toBe(2);
        expect(history.current).toBe(e)
    });

    test('the bound is a finite positive integer: refused with a throw at construction, refused and logged on assignment; a valid bound evicts exactly', () => {
        for (const depth of [0, -1, 1.5, Infinity, NaN, '3', null]) {
            expect(() => Neo.create(History, {depth}), `depth ${String(depth)} refused`).toThrow(RangeError)
        }

        const logged   = [],
              logError = Neo.logError;

        Neo.logError = (...args) => logged.push(args.join(' '));

        try {
            for (const depth of [Infinity, NaN, 1.5, 0]) {
                history.depth = depth;
                expect(history.depth, `assignment of ${String(depth)} keeps the bound in force`).toBe(3)
            }
        } finally {
            Neo.logError = logError
        }

        expect(logged).toHaveLength(4);
        expect(logged[0]).toMatch(/depth must be a positive integer, got Infinity — keeping 3/);

        history.depth = 4;
        expect(history.depth, 'a valid bound is taken').toBe(4);

        const two = Neo.create(History, {depth: 2});

        ['a', 'b', 'c', 'd', 'e'].forEach(kind => two.append({kind}));

        expect(two.count).toBe(2);
        expect(two.rows.map(row => row.kind)).toEqual(['d', 'e']);
        two.destroy()
    });

    test('a descriptor that reads as plain data but cannot be copied is refused with the log untouched — rows, bytes, cursor, sequence and the redo tail', () => {
        const a = history.append({kind: 'a'}),
              b = history.append({kind: 'b'});

        history.undo();

        const before = {
            bytes   : JSON.stringify(history.rows),
            cursor  : history.cursor,
            sequence: history.sequence,
            canRedo : history.canRedo,
            ids     : history.rows.map(row => row.id)
        };

        expect(before).toMatchObject({cursor: 0, sequence: 2, canRedo: true, ids: [a.id, b.id]});

        // A Proxy over a plain object passes every structural read and fails only the structured copy.
        expect(() => history.append({kind: 'bad', nested: new Proxy({value: 1}, {})})).toThrow(TypeError);

        expect({
            bytes   : JSON.stringify(history.rows),
            cursor  : history.cursor,
            sequence: history.sequence,
            canRedo : history.canRedo,
            ids     : history.rows.map(row => row.id)
        }).toEqual(before);

        expect(history.redo(), 'the redo tail survived the refusal').toBe(b);
        expect(history.append({kind: 'c'}).sequence, 'the next admission continues the sequence unbroken').toBe(3)
    });

    test('toJSON carries the frozen rows in order, the count, the cursor, the bound and the sequence', () => {
        const a = history.append({id: 'first', kind: 'a'});

        history.append({id: 'second', kind: 'b'});
        history.undo();

        const json = JSON.parse(JSON.stringify(history));

        expect(json.className).toBe('Neo.manager.transaction.History');
        expect(json.count).toBe(2);
        expect(json.cursor).toBe(0);
        expect(json.depth).toBe(3);
        expect(json.sequence).toBe(2);
        expect(json.rows.map(row => row.id)).toEqual(['first', 'second']);
        expect(json.rows[0]).toEqual(JSON.parse(JSON.stringify(a)));
        expect(json.rows[1].kind).toBe('b')
    });

    test('destroy releases the rows; the surface answers empty instead of throwing', () => {
        history.append({kind: 'a'});
        history.destroy();

        expect(history.count).toBe(0);
        expect(history.rows).toEqual([]);
        expect(history.get('x')).toBeNull();
        expect(history.has('x')).toBe(false);

        history = Neo.create(History, {depth: 3})
    });

    test('exportState returns strictly plain JSON data without Base metadata and stays detached from retained rows', () => {
        expect(history.exportState()).toEqual({
            version : 1,
            cursor  : -1,
            depth   : 3,
            sequence: 0,
            rows    : []
        });

        const first  = history.append({id: 'row-1', kind: 'move', payload: {items: ['a', 'b'], nested: {x: 1}}}),
              second = history.append({id: 'row-2', kind: 'edit', payload: {value: 42}});

        history.undo();

        const exported  = history.exportState(),
              roundTrip = JSON.parse(JSON.stringify(exported)),
              cloned    = structuredClone(exported);

        expect(Object.keys(exported).sort()).toEqual(['cursor', 'depth', 'rows', 'sequence', 'version']);
        expect(exported).toEqual({
            version : 1,
            cursor  : 0,
            depth   : 3,
            sequence: 2,
            rows    : [
                JSON.parse(JSON.stringify(first)),
                JSON.parse(JSON.stringify(second))
            ]
        });
        expect(exported.className).toBeUndefined();
        expect(exported.count).toBeUndefined();
        expect(roundTrip).toEqual(exported);
        expect(cloned).toEqual(exported);

        exported.rows[0].payload.items.push('mutated');
        exported.rows.push({id: 'forged', sequence: 99});

        expect(history.count).toBe(2);
        expect(history.getAt(0)).toBe(first);
        expect(first.payload.items).toEqual(['a', 'b']);

        const retired = Neo.create(History, {depth: 2});

        retired.destroy();
        expect(() => retired.exportState()).toThrow(/retired history/)
    });

    test('hydrateState round-trips across JSON serialization, deep-freezes rows, preserves cursor and supports subsequent edits', () => {
        const originalAdd = Collection.prototype.add;
        let collection;

        const source = Neo.create(History, {depth: 3});

        try {
            ['r1', 'r2', 'r3', 'r4'].forEach(id => source.append({
                id,
                kind   : 'patch',
                payload: {tags: [id], meta: {step: id}}
            }));
            source.undo();

            const jsonSnapshot = JSON.parse(JSON.stringify(source.exportState()));

            let target;

            try {
                Collection.prototype.add = function(item) {
                    collection = this;
                    return originalAdd.call(this, item)
                };
                target = Neo.create(History, {depth: 5});
                target.append({id: 'stale', kind: 'old'})
            } finally {
                Collection.prototype.add = originalAdd
            }

            const notifications = [],
                  scope         = {id: 'history-hydrate-observer'};

            collection.on('mutate', event => notifications.push(event), scope);

            target.hydrateState(jsonSnapshot);

            // Mutating the caller's snapshot after hydration must not affect retained rows.
            jsonSnapshot.rows[0].payload.tags.push('external');

            expect(notifications).toEqual([]);
            expect(target.depth).toBe(3);
            expect(target.count).toBe(3);
            expect(target.cursor).toBe(1);
            expect(target.sequence).toBe(4);
            expect(target.canUndo).toBe(true);
            expect(target.canRedo).toBe(true);
            expect(target.rows.map(row => row.id)).toEqual(['r2', 'r3', 'r4']);
            expect(target.current.id).toBe('r3');
            expect(target.has('stale')).toBe(false);
            expect(target.get('r2').payload.tags).toEqual(['r2']);

            for (const row of target.rows) {
                expect(Object.isFrozen(row)).toBe(true);
                expect(Object.isFrozen(row.payload)).toBe(true);
                expect(Object.isFrozen(row.payload.tags)).toBe(true);
                expect(Object.isFrozen(row.payload.meta)).toBe(true)
            }

            expect(() => { target.getAt(0).payload.meta.step = 'mutated' }).toThrow(TypeError);

            expect(target.undo().id).toBe('r3');
            expect(target.redo().id).toBe('r3');

            const appended = target.append({id: 'r5', kind: 'next'});

            expect(appended.sequence).toBe(5);
            expect(target.rows.map(row => row.id)).toEqual(['r2', 'r3', 'r5']);
            expect(target.canRedo).toBe(false);
            expect(notifications.some(event => event.addedItems?.some(row => row.id === 'r5'))).toBe(true);

            // Hydrating an empty stack (cursor: -1) clears existing rows cleanly.
            target.hydrateState({
                version : 1,
                cursor  : -1,
                depth   : 3,
                sequence: 0,
                rows    : []
            });

            expect(target.rows).toEqual([]);
            expect(target.count).toBe(0);
            expect(target.cursor).toBe(-1);
            expect(target.sequence).toBe(0);
            expect(target.canUndo).toBe(false);
            expect(target.canRedo).toBe(false);
            expect(target.append({id: 'fresh'}).sequence).toBe(1);

            target.destroy()
        } finally {
            source.destroy()
        }
    });

    test('hydrateState validates all invariants before mutating anything and leaves prior history untouched on failure', () => {
        class Live {}

        const first  = history.append({id: 'a', kind: 'one'}),
              second = history.append({id: 'b', kind: 'two'});

        history.undo();

        const beforeBytes = JSON.stringify(history),
              cyclicRow   = {id: 'c', sequence: 3, kind: 'bad'},
              validBase   = () => ({
                  version : 1,
                  cursor  : 0,
                  depth   : 3,
                  sequence: 2,
                  rows    : [
                      {id: 'x', sequence: 1, kind: 'x'},
                      {id: 'y', sequence: 2, kind: 'y'}
                  ]
              });

        cyclicRow.self = cyclicRow;

        const sparseArray = [];

        sparseArray[1] = 1;

        const invalidPayloads = [
            null, undefined, 'state', 42, ['not-an-object'], new Date(), new Live(),
            {...validBase(), version: 2},
            {...validBase(), version: '1'},
            {...validBase(), version: undefined},
            {...validBase(), depth: 0},
            {...validBase(), depth: -1},
            {...validBase(), depth: 1.5},
            {...validBase(), depth: Infinity},
            {...validBase(), depth: NaN},
            {...validBase(), depth: '3'},
            {...validBase(), rows: null},
            {...validBase(), rows: {}},
            {...validBase(), depth: 1},
            {...validBase(), cursor: -2},
            {...validBase(), cursor: 2},
            {...validBase(), cursor: 1.5},
            {...validBase(), cursor: NaN},
            {...validBase(), cursor: '0'},
            {version: 1, cursor: 0, depth: 3, sequence: 0, rows: []},
            {...validBase(), sequence: -1},
            {...validBase(), sequence: 1.5},
            {...validBase(), sequence: NaN},
            {...validBase(), sequence: 1},
            {...validBase(), rows: [null]},
            {...validBase(), rows: [['arr']]},
            {...validBase(), rows: [{id: 'x', sequence: 1, missing: undefined}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, items: [undefined]}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, items: sparseArray}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: NaN}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: Infinity}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: -Infinity}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, fn: () => {}}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, sym: Symbol('s')}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, at: new Date()}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, inst: new Live()}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, big: 1n}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, map: new Map()}]},
            {...validBase(), rows: [cyclicRow]},
            {...validBase(), rows: [{id: 'x', sequence: 1, proxy: new Proxy({v: 1}, {})}]},
            {...validBase(), rows: [{sequence: 1}]},
            {...validBase(), rows: [{id: null, sequence: 1}]},
            {...validBase(), rows: [{id: undefined, sequence: 1}]},
            {...validBase(), rows: [{id: true, sequence: 1}]},
            {...validBase(), rows: [{id: false, sequence: 1}]},
            {...validBase(), rows: [{id: {}, sequence: 1}]},
            {...validBase(), rows: [{id: ['arr'], sequence: 1}]},
            {...validBase(), rows: [{id: NaN, sequence: 1}]},
            {...validBase(), rows: [{id: Infinity, sequence: 1}]},
            {...validBase(), rows: [{id: -Infinity, sequence: 1}]},
            {...validBase(), rows: [{id: 'dup', sequence: 1}, {id: 'dup', sequence: 2}]},
            {...validBase(), rows: [{id: 7, sequence: 1}, {id: 7, sequence: 2}]},
            {...validBase(), rows: [{id: 0, sequence: 1}, {id: -0, sequence: 2}]},
            {...validBase(), rows: [{id: 'x', sequence: 0}]},
            {...validBase(), rows: [{id: 'x', sequence: 1}, {id: 'y', sequence: 1}]},
            {...validBase(), rows: [{id: 'x', sequence: 3}, {id: 'y', sequence: 2}], sequence: 3}
        ];

        for (const bad of invalidPayloads) {
            expect(() => history.hydrateState(bad)).toThrow(Error);
            expect(JSON.stringify(history)).toBe(beforeBytes)
        }

        for (const badJsonOrId of [
            {...validBase(), rows: [{id: 'x', sequence: 1, missing: undefined}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, items: [undefined]}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: NaN}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: Infinity}]},
            {...validBase(), rows: [{id: 'x', sequence: 1, num: -Infinity}]},
            {...validBase(), rows: [{id: null, sequence: 1}]},
            {...validBase(), rows: [{id: undefined, sequence: 1}]},
            {...validBase(), rows: [{id: true, sequence: 1}]},
            {...validBase(), rows: [{id: {}, sequence: 1}]},
            {...validBase(), rows: [{id: [], sequence: 1}]},
            {...validBase(), rows: [{id: NaN, sequence: 1}]},
            {...validBase(), rows: [{id: Infinity, sequence: 1}]},
            {...validBase(), rows: [{id: -Infinity, sequence: 1}]}
        ]) {
            expect(() => history.hydrateState(badJsonOrId)).toThrow(TypeError);
            expect(JSON.stringify(history)).toBe(beforeBytes)
        }

        expect(history.current).toBe(first);
        expect(history.redo()).toBe(second);

        const retired = Neo.create(History, {depth: 2});

        retired.destroy();
        expect(() => retired.hydrateState(validBase())).toThrow(/retired history/)
    });

    test('exportState and hydrateState preserve empty-string and finite numeric IDs and keep 7 distinct from "7"', () => {
        const source = Neo.create(History, {depth: 5}),
              target = Neo.create(History, {depth: 5});

        try {
            source.append({id: 0, kind: 'zero'});
            source.append({id: 7, kind: 'num-seven'});
            source.append({id: '7', kind: 'str-seven'});
            source.append({id: '', kind: 'empty-str'});
            source.undo();

            const exported = source.exportState(),
                  jsonText = JSON.stringify(exported),
                  parsed   = JSON.parse(jsonText);

            expect(exported.rows.map(row => row.id)).toEqual([0, 7, '7', '']);
            expect(typeof exported.rows[0].id).toBe('number');
            expect(typeof exported.rows[1].id).toBe('number');
            expect(typeof exported.rows[2].id).toBe('string');
            expect(typeof exported.rows[3].id).toBe('string');

            target.hydrateState(parsed);

            expect(target.count).toBe(4);
            expect(target.cursor).toBe(2);
            expect(target.has(0)).toBe(true);
            expect(target.has(7)).toBe(true);
            expect(target.has('7')).toBe(true);
            expect(target.has('')).toBe(true);
            expect(target.get(0).kind).toBe('zero');
            expect(target.get(7).kind).toBe('num-seven');
            expect(target.get('7').kind).toBe('str-seven');
            expect(target.get('').kind).toBe('empty-str');
            expect(typeof target.get(7).id).toBe('number');
            expect(typeof target.get('7').id).toBe('string');
            expect(target.current.id).toBe('7');
            expect(target.redo().id).toBe('')
        } finally {
            source.destroy();
            target.destroy()
        }
    });

    test('exportState refuses non-JSON values and unsupported IDs with TypeError without affecting append() or isPlainData()', () => {
        const sparse = [],
              cyclic = {kind: 'bad'};

        sparse[1]   = 'x';
        cyclic.self = cyclic;

        class Live {}

        // Existing isPlainData() and append() contracts stay unchanged.
        expect(History.isPlainData({a: undefined, b: NaN, c: Infinity, d: -Infinity})).toBe(true);
        expect(History.isJsonData(null)).toBe(true);
        expect(History.isJsonData(true)).toBe(true);
        expect(History.isJsonData('ok')).toBe(true);
        expect(History.isJsonData(0)).toBe(true);
        expect(History.isJsonData(-42.5)).toBe(true);
        expect(History.isJsonData(Object.assign(Object.create(null), {a: [1, true, null, 'x']}))).toBe(true);

        for (const nonJson of [
            undefined, NaN, Infinity, -Infinity,
            [undefined], sparse,
            {a: undefined}, {a: NaN}, {a: Infinity}, {a: -Infinity},
            {fn: () => {}}, {sym: Symbol('s')}, {big: 1n}, {at: new Date()}, {live: new Live()},
            cyclic
        ]) {
            expect(History.isJsonData(nonJson)).toBe(false)
        }

        for (const validId of ['', 'abc', '7', 0, 7, -3.5]) {
            expect(History.isPersistableId(validId)).toBe(true)
        }

        for (const invalidId of [null, undefined, true, false, {}, [], NaN, Infinity, -Infinity, 1n, Symbol('s'), () => {}]) {
            expect(History.isPersistableId(invalidId)).toBe(false)
        }

        const nonJsonPayloads = [
            {id: 'u-prop', kind: 'a', val: undefined},
            {id: 'u-arr', kind: 'a', items: [undefined]},
            {id: 'nan', kind: 'a', val: NaN},
            {id: 'inf', kind: 'a', val: Infinity},
            {id: 'ninf', kind: 'a', val: -Infinity}
        ];

        for (const descriptor of nonJsonPayloads) {
            const h   = Neo.create(History, {depth: 2}),
                  row = h.append(descriptor);

            try {
                expect(row.id).toBe(descriptor.id);
                expect(() => h.exportState()).toThrow(TypeError)
            } finally {
                h.destroy()
            }
        }

        for (const badId of [true, false, {k: 1}, ['x'], NaN, Infinity, -Infinity]) {
            const h   = Neo.create(History, {depth: 2}),
                  row = h.append({id: badId, kind: 'bad-id'});

            try {
                expect(row).toBeDefined();
                expect(() => h.exportState()).toThrow(TypeError)
            } finally {
                h.destroy()
            }
        }
    });

    test('validateHydrateState serves as a protected override seam for subclasses', () => {
        class CustomValidatedHistory extends History {
            static config = {
                className: 'Test.Unit.Manager.Transaction.CustomValidatedHistory'
            }

            validateHydrateState(state) {
                super.validateHydrateState(state);

                if (state.rows.some(row => row.kind === 'forbidden')) {
                    throw new Error('custom validation rejected forbidden row')
                }
            }
        }

        const CustomHistory = Neo.setupClass(CustomValidatedHistory),
              custom        = Neo.create(CustomHistory, {depth: 3});

        try {
            custom.append({id: 'keep', kind: 'ok'});
            const bytes = JSON.stringify(custom);

            expect(() => custom.hydrateState({
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: 1,
                rows    : [{id: 'bad', sequence: 1, kind: 'forbidden'}]
            })).toThrow(/custom validation rejected forbidden row/);

            expect(JSON.stringify(custom)).toBe(bytes);

            custom.hydrateState({
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: 2,
                rows    : [{id: 'good', sequence: 2, kind: 'allowed'}]
            });

            expect(custom.rows.map(row => row.id)).toEqual(['good']);
            expect(custom.sequence).toBe(2)
        } finally {
            custom.destroy()
        }
    });

    test('hydrateState completes silent row replacement and retires prior checkpoints before depth observers run', () => {
        history.append({id: 'stale', kind: 'old'});

        const oldCheckpoint = history.captureState(),
              observations  = [];

        history.observeConfig(history, 'depth', (newDepth, oldDepth) => {
            let restoreError = null;

            try {
                history.restoreState(oldCheckpoint)
            } catch (error) {
                restoreError = error
            }

            observations.push({
                canRedo  : history.canRedo,
                count    : history.count,
                currentId: history.current?.id,
                cursor   : history.cursor,
                newDepth,
                oldDepth,
                redoId   : history.peek('redo')?.id,
                restoreError,
                rowIds   : history.rows.map(row => row.id),
                sequence : history.sequence
            })
        });

        history.hydrateState({
            version : 1,
            cursor  : 2,
            depth   : 5,
            sequence: 10,
            rows    : [
                {id: 0, sequence: 7, kind: 'zero'},
                {id: 7, sequence: 8, kind: 'num'},
                {id: '7', sequence: 9, kind: 'str'},
                {id: '', sequence: 10, kind: 'empty'}
            ]
        });

        expect(observations).toHaveLength(1);
        expect(observations[0]).toMatchObject({
            canRedo  : true,
            count    : 4,
            currentId: '7',
            cursor   : 2,
            newDepth : 5,
            oldDepth : 3,
            redoId   : '',
            rowIds   : [0, 7, '7', ''],
            sequence : 10
        });
        expect(observations[0].restoreError).toBeInstanceOf(TypeError);
        expect(observations[0].restoreError.message).toMatch(/belong to this live history/);

        expect(history.exportState()).toEqual({
            version : 1,
            cursor  : 2,
            depth   : 5,
            sequence: 10,
            rows    : [
                {id: 0, sequence: 7, kind: 'zero'},
                {id: 7, sequence: 8, kind: 'num'},
                {id: '7', sequence: 9, kind: 'str'},
                {id: '', sequence: 10, kind: 'empty'}
            ]
        });

        // A rejected import must leave an issued checkpoint usable.
        const liveCheckpoint = history.captureState(),
              beforeBytes    = JSON.stringify(history);

        expect(() => history.hydrateState({
            version : 1,
            cursor  : 0,
            depth   : 6,
            sequence: Number.MAX_SAFE_INTEGER,
            rows    : [{id: 'bad', sequence: Number.MAX_SAFE_INTEGER}]
        })).toThrow(RangeError);

        expect(JSON.stringify(history)).toBe(beforeBytes);

        history.append({id: 'after-reject', kind: 'next'});
        history.restoreState(liveCheckpoint);
        expect(JSON.stringify(history)).toBe(beforeBytes)
    });

    test('exportState and hydrateState reject arrays with extra enumerable properties while keeping dense arrays and shared acyclic references valid', () => {
        const withUnit      = Object.assign([1], {unit: 'ms'}),
              withUndef     = Object.assign([1], {unit: undefined}),
              emptyWithProp = Object.assign([], {unit: 'ms'}),
              nonEnumIndex  = Object.defineProperty(Object.assign([1], {unit: 'ms'}), 0, {value: 1, enumerable: false}),
              sharedArray   = [1, 'two', {nested: true}],
              sharedWrapper = {left: sharedArray, right: sharedArray};

        expect(History.isJsonData(withUnit)).toBe(false);
        expect(History.isJsonData(withUndef)).toBe(false);
        expect(History.isJsonData(emptyWithProp)).toBe(false);
        expect(History.isJsonData(nonEnumIndex)).toBe(false);
        expect(History.isJsonData([1, 2, {ok: true}])).toBe(true);
        expect(History.isJsonData(sharedWrapper)).toBe(true);

        // append() / isPlainData() stay unchanged, while exportState() refuses lossy array expandos.
        for (const badArray of [withUnit, withUndef, emptyWithProp]) {
            const h = Neo.create(History, {depth: 2});

            try {
                const row = h.append({id: 'arr', data: badArray});

                expect(row.id).toBe('arr');
                expect(() => h.exportState()).toThrow(TypeError)
            } finally {
                h.destroy()
            }
        }

        // hydrateState() refuses array expandos and leaves prior state untouched.
        history.append({id: 'keep', kind: 'ok'});
        const beforeBytes = JSON.stringify(history);

        for (const badArray of [withUnit, withUndef, emptyWithProp, nonEnumIndex]) {
            expect(() => history.hydrateState({
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: 1,
                rows    : [{id: 'bad', sequence: 1, data: badArray}]
            })).toThrow(TypeError);
            expect(JSON.stringify(history)).toBe(beforeBytes)
        }

        // Shared acyclic arrays round-trip cleanly.
        const source = Neo.create(History, {depth: 3});

        try {
            source.append({id: 'shared', payload: sharedWrapper});
            const exported = source.exportState();

            history.hydrateState(JSON.parse(JSON.stringify(exported)));
            expect(history.get('shared').payload).toEqual(sharedWrapper)
        } finally {
            source.destroy()
        }
    });

    test('hydrateState rejects exhausted or unsafe sequence counters while keeping the existing id domain separate', () => {
        history.append({id: 'keep', kind: 'ok'});
        const beforeBytes = JSON.stringify(history);

        for (const badSnapshot of [
            {
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: 9007199254740992,
                rows    : [{id: 'unsafe', sequence: 9007199254740992}]
            },
            {
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: Number.MAX_SAFE_INTEGER,
                rows    : [{id: 'exhausted', sequence: Number.MAX_SAFE_INTEGER}]
            },
            {
                version : 1,
                cursor  : 0,
                depth   : 3,
                sequence: Number.MAX_SAFE_INTEGER,
                rows    : [{id: 'exhausted-head', sequence: 1}]
            },
            {
                version : 1,
                cursor  : -1,
                depth   : 3,
                sequence: Number.MAX_SAFE_INTEGER,
                rows    : []
            }
        ]) {
            expect(() => history.hydrateState(badSnapshot)).toThrow(RangeError);
            expect(JSON.stringify(history)).toBe(beforeBytes)
        }

        // One below MAX_SAFE_INTEGER is still incrementable by append() without duplicating sequence.
        const nearLimit = Number.MAX_SAFE_INTEGER - 1;

        history.hydrateState({
            version : 1,
            cursor  : 0,
            depth   : 3,
            sequence: nearLimit,
            rows    : [{id: 9007199254740992, sequence: nearLimit}]
        });

        expect(History.isPersistableId(9007199254740992)).toBe(true);
        expect(history.has(9007199254740992)).toBe(true);

        const next = history.append({id: 'next', kind: 'after-near-limit'});

        expect(next.sequence).toBe(Number.MAX_SAFE_INTEGER);
        expect(next.sequence).toBeGreaterThan(nearLimit)
    })
});
