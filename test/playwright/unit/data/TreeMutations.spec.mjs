import {setup} from '../../setup.mjs';

const appName = 'TreeMutationsTest';

setup({
    neoConfig: {
        unitTestMode           : true,
        allowVdomUpdatesInTests: false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';

class StringTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.TreeMutations.StringTreeModel',
        fields   : [
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}

StringTreeModel = Neo.setupClass(StringTreeModel);

class NumericTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.TreeMutations.NumericTreeModel',
        fields   : [
            {name: 'id',   type: 'Integer'},
            {name: 'name', type: 'String'}
        ]
    }
}

NumericTreeModel = Neo.setupClass(NumericTreeModel);

/**
 * @summary Returns the ids of the visible projection in order.
 * @param {Neo.data.TreeStore} store
 * @returns {Array<String|Number>}
 */
const visibleIds = store => Array.from({length: store.count}, (_, idx) => store.getAt(idx).id);

/**
 * @summary Creates a fixture TreeStore in either hydrated or Turbo Mode.
 * @param {Boolean} [autoInitRecords=true]
 * @returns {Neo.data.TreeStore}
 */
const createStore = (autoInitRecords=true) => Neo.create(TreeStore, {
    appName,
    autoInitRecords,
    model: StringTreeModel,
    data : [
        {id: 'root-1', name: 'Root 1', isLeaf: false, collapsed: false},
        {id: 'a',      name: 'Node A', parentId: 'root-1', isLeaf: false, collapsed: false},
        {id: 'a-1',    name: 'Node A1', parentId: 'a', isLeaf: false, collapsed: false},
        {id: 'b',      name: 'Node B', parentId: 'root-1', isLeaf: true},
        {id: 'c',      name: 'Node C', parentId: 'root-1', isLeaf: true},
        {id: 'root-2', name: 'Root 2', isLeaf: false, collapsed: false}
    ]
});

for (const autoInitRecords of [true, false]) {
    const modeLabel = autoInitRecords ? 'Hydrated Mode' : 'Turbo Mode (autoInitRecords: false)';

    test.describe(`Neo.data.TreeMutations - ${modeLabel}`, () => {
        let store;

        test.beforeEach(() => {
            store = createStore(autoInitRecords);
        });

        test.afterEach(() => {
            store?.destroy();
        });

        test.describe('insertNode', () => {
            test('inserts at root when parentId is omitted, null, undefined, or empty string', () => {
                const n1 = store.insertNode({id: 'r-omitted', name: 'R Omitted', isLeaf: true});
                const n2 = store.insertNode({id: 'r-null',    name: 'R Null',    parentId: null, isLeaf: true});
                const n3 = store.insertNode({id: 'r-undef',   name: 'R Undef',   parentId: undefined, isLeaf: true});
                const n4 = store.insertNode({id: 'r-empty',   name: 'R Empty',   parentId: '', isLeaf: true});

                expect(n1.id).toBe('r-omitted');
                expect(n1.parentId).toBeNull();
                expect(n1.depth).toBe(0);

                expect(n2.parentId).toBeNull();
                expect(n3.parentId).toBeNull();
                expect(n4.parentId).toBeNull();

                expect(store.getChildCount('root')).toBe(6);
                expect(visibleIds(store)).toEqual([
                    'root-1', 'a', 'a-1', 'b', 'c', 'root-2',
                    'r-omitted', 'r-null', 'r-undef', 'r-empty'
                ]);
            });

            test('inserts nested nodes and positions siblings via afterId, beforeId, and clamped index', () => {
                // Default append under root-1
                store.insertNode({id: 'd', name: 'Node D', isLeaf: true}, {parentId: 'root-1'});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual(['a', 'b', 'c', 'd']);

                // afterId
                store.insertNode({id: 'after-a', name: 'After A', isLeaf: true}, {parentId: 'root-1', afterId: 'a'});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual(['a', 'after-a', 'b', 'c', 'd']);

                // beforeId
                store.insertNode({id: 'before-c', name: 'Before C', isLeaf: true}, {parentId: 'root-1', beforeId: 'c'});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual([
                    'a', 'after-a', 'b', 'before-c', 'c', 'd'
                ]);

                // Negative index clamps to 0
                store.insertNode({id: 'first', name: 'First', isLeaf: true}, {parentId: 'root-1', index: -5});
                expect(store.getKey(store.getRawChildren('root-1')[0])).toBe('first');

                // Oversized index clamps to end
                store.insertNode({id: 'last', name: 'Last', isLeaf: true}, {parentId: 'root-1', index: 999});
                const siblings = store.getRawChildren('root-1');
                expect(store.getKey(siblings[siblings.length - 1])).toBe('last');
            });

            test('refuses invalid/non-object data and duplicate keys', () => {
                const initialCount = store.count;

                expect(store.insertNode(null)).toBeNull();
                expect(store.insertNode(undefined)).toBeNull();
                expect(store.insertNode('invalid')).toBeNull();
                expect(store.insertNode(123)).toBeNull();

                // Duplicate key refusal
                const duplicate = store.insertNode({id: 'a', name: 'Duplicate A', isLeaf: true}, {parentId: 'root-1'});
                expect(duplicate).toBeNull();
                expect(store.get('a').name).toBe('Node A');
                expect(store.count).toBe(initialCount);
            });

            test('emits mutate event unless silent: true is specified', () => {
                const mutateEvents = [];
                store.on('mutate', data => mutateEvents.push(data));

                store.insertNode({id: 'loud', name: 'Loud', isLeaf: true}, {parentId: 'root-1'});
                expect(mutateEvents.length).toBe(1);

                store.insertNode({id: 'quiet', name: 'Quiet', isLeaf: true}, {parentId: 'root-1', silent: true});
                expect(mutateEvents.length).toBe(1);
                expect(store.get('quiet')).toBeTruthy();
            });
        });

        test.describe('moveNode & syncSubtreeDepth', () => {
            test('reparents across levels and recursively updates subtree depth', () => {
                // Initially: root-1 (0) -> a (1) -> a-1 (2)
                // Add a grandchild a-1-1 (3)
                store.insertNode({id: 'a-1-1', name: 'Node A1-1', isLeaf: true}, {parentId: 'a-1'});
                expect(store.get('a').depth).toBe(1);
                expect(store.get('a-1').depth).toBe(2);
                expect(store.get('a-1-1').depth).toBe(3);

                // Move 'a' to root level -> depths become: a (0), a-1 (1), a-1-1 (2)
                const moved = store.moveNode({nodeOrKey: 'a', targetParentId: 'root'});

                expect(moved).toBeTruthy();
                expect(moved.parentId).toBeNull();
                expect(store.get('a').depth).toBe(0);
                expect(store.get('a-1').depth).toBe(1);
                expect(store.get('a-1-1').depth).toBe(2);
                expect(visibleIds(store)).toEqual(['root-1', 'b', 'c', 'root-2', 'a', 'a-1', 'a-1-1']);
            });

            test('reorders siblings within the same parent using afterId, beforeId, and index', () => {
                // Initial root-1 children: ['a', 'b', 'c']
                store.moveNode({nodeOrKey: 'c', targetParentId: 'root-1', options: {index: 0}});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual(['c', 'a', 'b']);

                store.moveNode({nodeOrKey: 'c', targetParentId: 'root-1', options: {afterId: 'a'}});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual(['a', 'c', 'b']);

                store.moveNode({nodeOrKey: 'b', targetParentId: 'root-1', options: {beforeId: 'a'}});
                expect(store.getRawChildren('root-1').map(r => store.getKey(r))).toEqual(['b', 'a', 'c']);
            });

            test('preserves no-op moves without mutating tree state or firing recordChange', () => {
                const events = [];
                store.on('recordChange', data => events.push(data));

                const beforeOrder = visibleIds(store);
                const result      = store.moveNode({nodeOrKey: 'b', targetParentId: 'root-1'});

                expect(result).toBeTruthy();
                expect(result.id).toBe('b');
                expect(visibleIds(store)).toEqual(beforeOrder);
                expect(events.length).toBe(0);
            });

            test('refuses unknown nodes, unknown targets, self-moves, and descendant cycles', () => {
                const beforeOrder = visibleIds(store);

                // Unknown node
                expect(store.moveNode({nodeOrKey: 'non-existent', targetParentId: 'root-1'})).toBeNull();

                // Unknown target parent
                expect(store.moveNode({nodeOrKey: 'b', targetParentId: 'non-existent-parent'})).toBeNull();

                // Direct self-move
                expect(store.moveNode({nodeOrKey: 'a', targetParentId: 'a'})).toBeNull();

                // Direct child cycle
                expect(store.moveNode({nodeOrKey: 'root-1', targetParentId: 'a'})).toBeNull();

                // Multi-level descendant cycle (root-1 -> a -> a-1)
                expect(store.moveNode({nodeOrKey: 'root-1', targetParentId: 'a-1'})).toBeNull();

                expect(visibleIds(store)).toEqual(beforeOrder);
                expect(store.get('root-1').parentId ?? null).toBeNull();
            });

            test('emits recordChange with parentId and depth diffs and suppresses mutate when silent: true', () => {
                const changeEvents = [],
                      mutateEvents = [];

                store.on('recordChange', data => changeEvents.push(data));
                store.on('mutate',       data => mutateEvents.push(data));

                // Move 'a-1' (parentId: 'a', depth: 2) under 'root-2' (parentId: 'root-2', depth: 1)
                store.moveNode({nodeOrKey: 'a-1', targetParentId: 'root-2'});

                const a1Event = changeEvents.find(e => e.record?.id === 'a-1' && e.fields.length === 2);
                expect(a1Event).toBeTruthy();
                expect(a1Event.fields).toEqual([
                    {name: 'parentId', oldValue: 'a', value: 'root-2'},
                    {name: 'depth',    oldValue: 2,   value: 1}
                ]);

                const mutateCountBeforeSilent = mutateEvents.length;

                // Silent move suppresses store mutate events (and skips recordChange on raw Turbo rows)
                store.moveNode({nodeOrKey: 'b', targetParentId: 'root-2', options: {silent: true}});
                expect(mutateEvents.length).toBe(mutateCountBeforeSilent);

                if (!autoInitRecords) {
                    expect(changeEvents.some(e => e.record?.id === 'b')).toBe(false);
                }
            });
        });

        test.describe('numeric 0 parent keys (normalizeParentKey & getChildCount)', () => {
            test('preserves numeric 0 parent keys without hydrating Turbo Mode rows', () => {
                const numStore = Neo.create(TreeStore, {
                    appName,
                    autoInitRecords,
                    model: NumericTreeModel,
                    data : [
                        {id: 0, name: 'Zero Root', isLeaf: false, collapsed: false},
                        {id: 1, name: 'Child One', parentId: 0, isLeaf: true},
                        {id: 2, name: 'Child Two', parentId: 0, isLeaf: true}
                    ]
                });

                expect(numStore.normalizeParentKey(0)).toBe(0);
                expect(numStore.normalizeParentKey(null)).toBe('root');
                expect(numStore.normalizeParentKey(undefined)).toBe('root');
                expect(numStore.normalizeParentKey('')).toBe('root');

                expect(numStore.getChildCount(0)).toBe(2);

                const inserted = numStore.insertNode({id: 3, name: 'Child Three', isLeaf: true}, {parentId: 0});
                expect(inserted.parentId).toBe(0);
                expect(numStore.getChildCount(0)).toBe(3);

                if (!autoInitRecords) {
                    // Unaccessed sibling row (id: 2) in Turbo Mode must remain a raw object, not a Record instance
                    const rawRow2 = numStore.getRow(2);
                    expect(rawRow2.isRecord).toBeUndefined();
                }

                numStore.destroy();
            });
        });
    });
}
