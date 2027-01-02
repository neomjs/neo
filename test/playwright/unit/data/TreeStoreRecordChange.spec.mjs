/**
 * @file test/playwright/unit/data/TreeStoreRecordChange.spec.mjs
 * @summary `filter()` and `updateSiblingStats()` publish each change to a hydrated node once, with its real old value.
 *
 * Record setters already publish. The store used to publish the same changes again by hand, with `oldValue: undefined`
 * or a hardcoded `true`. Every test compares the full event list, so an additional event fails it.
 *
 * @see Neo.data.TreeStore#filter
 * @see Neo.data.TreeStore#updateSiblingStats
 * @see https://github.com/neomjs/neo/issues/24828
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TreeStoreRecordChangeTest'}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';

class RecordChangeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.TreeStoreRecordChange.RecordChangeModel',
        fields   : [
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}

Neo.setupClass(RecordChangeModel);

test.describe('Neo.data.TreeStore recordChange events (#24828)', () => {
    let store;

    test.afterEach(() => {
        store?.destroy();
        store = null
    });

    /**
     * Creates a store with one root node and collects the `recordChange` events which follow.
     * @param {Object}   data
     * @param {Boolean}  data.autoInitRecords
     * @param {String[]} data.children        The names of the root's children, their ids are '1-1', '1-2', ...
     * @param {Boolean}  [data.collapsed=true] The root's initial state
     * @param {Boolean}  [data.hydrate=true]   False keeps the rows of an `autoInitRecords: false` store raw
     * @returns {Object[]}
     */
    function createStore({autoInitRecords, children, collapsed=true, hydrate=true}) {
        const events = [];

        store = Neo.create(TreeStore, {
            autoInitRecords,
            model: RecordChangeModel,
            data : [
                {id: '1', name: 'Root', isLeaf: false, collapsed},
                ...children.map((name, index) => ({id: `1-${index + 1}`, name, parentId: '1', isLeaf: true}))
            ]
        });

        if (hydrate) {
            ['1', ...children.map((name, index) => `1-${index + 1}`)].forEach(id => {
                expect(store.get(id).isRecord).toBe(true)
            })
        }

        store.on('recordChange', ({fields, record}) => events.push({id: record.id, fields}));

        return events
    }

    for (const autoInitRecords of [true, false]) {
        test.describe(autoInitRecords ? 'autoInitRecords: true' : 'hydrated through get()', () => {
            test('filtering publishes the expanded ancestor, its childCount and the sibling stats once each', () => {
                const events = createStore({autoInitRecords, children: ['Alpha', 'Target']});

                store.filters = [{property: 'name', value: 'Target'}];

                expect(events).toEqual([
                    {id: '1',   fields: [{name: 'collapsed',  oldValue: true, value: false}]},
                    {id: '1',   fields: [{name: 'childCount', oldValue: 2,    value: 1}]},
                    {id: '1-2', fields: [
                        {name: 'siblingCount', oldValue: 2, value: 1},
                        {name: 'siblingIndex', oldValue: 2, value: 1}
                    ]}
                ])
            });

            test('filtering reports the collapsed value the ancestor really had', () => {
                const events = createStore({autoInitRecords, children: ['Target'], collapsed: null});

                store.filters = [{property: 'name', value: 'Target'}];

                expect(events).toEqual([
                    {id: '1', fields: [{name: 'collapsed', oldValue: null, value: false}]}
                ])
            });

            test('removing a node batches the stats of each sibling and leaves out unchanged fields', () => {
                const
                    events    = createStore({autoInitRecords, children: ['Alpha', 'Beta', 'Gamma']}),
                    gamma     = store.get('1-3'),
                    {version} = gamma;

                store.remove('1-2');

                expect(events).toEqual([
                    {id: '1',   fields: [{name: 'childCount',   oldValue: 3, value: 2}]},
                    {id: '1-1', fields: [{name: 'siblingCount', oldValue: 3, value: 2}]},
                    {id: '1-3', fields: [
                        {name: 'siblingCount', oldValue: 3, value: 2},
                        {name: 'siblingIndex', oldValue: 3, value: 2}
                    ]}
                ]);
                expect(gamma.version).toBe(version + 1)
            });

            test('removing the last child publishes the childCount of its parent once', () => {
                const events = createStore({autoInitRecords, children: ['Alpha']});

                store.remove('1-1');

                expect(events).toEqual([
                    {id: '1', fields: [{name: 'childCount', oldValue: 1, value: 0}]}
                ])
            });

            // A removed child leaves an empty child array behind. Removing the parent too drops the array itself.
            test('adding a removed parent back without its child publishes its childCount once', () => {
                const events = createStore({autoInitRecords, children: ['Alpha']});

                store.splice(null, ['1-1', '1'], [store.get('1')]);

                expect(events).toEqual([
                    {id: '1', fields: [{name: 'childCount', oldValue: 1, value: 0}]}
                ])
            })
        })
    }

    test('raw Turbo Mode rows are updated without events', () => {
        const events = createStore({autoInitRecords: false, children: ['Alpha', 'Target'], hydrate: false});

        store.filters = [{property: 'name', value: 'Target'}];

        const
            root   = store.getRow('1'),
            target = store.getRow('1-2');

        expect(root).toMatchObject({childCount: 1, collapsed: false});
        expect(target).toMatchObject({siblingCount: 1, siblingIndex: 1});

        store.filters = [];
        expect(root.childCount).toBe(2);
        expect(target).toMatchObject({siblingCount: 2, siblingIndex: 2});

        store.remove(['1-1', '1-2']);
        expect(root.childCount).toBe(0);

        expect(root.isRecord).toBeUndefined();
        expect(target.isRecord).toBeUndefined();
        expect(events).toEqual([])
    })
});
