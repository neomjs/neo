/**
 * @file test/playwright/unit/data/TreeStoreBatchProjection.spec.mjs
 * @summary Verifies settled projection ordering in `TreeStore#doSort` and `TreeStore#filter`, single-pass
 * `filter` + `autoSort` reapplication without a duplicate `sort` event, silent sibling-stat writes during
 * `isUpdatingRows` preserving warm/cold Turbo Mode hydration, and `gantt.TaskStore` batch rollup + `isLeaf`
 * synchronization.
 *
 * @see Neo.data.TreeStore#doSort
 * @see Neo.data.TreeStore#filter
 * @see Neo.data.TreeStore#updateSiblingStats
 * @see Neo.data.Store#updateRows
 * @see Neo.gantt.TaskStore#updateSiblingStats
 */
import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name             : 'TreeStoreBatchProjectionTest',
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import TaskModel      from '../../../../src/gantt/TaskModel.mjs';
import TaskStore      from '../../../../src/gantt/TaskStore.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

class BatchProjectionTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Data.TreeStoreBatchProjection.BatchProjectionTreeModel',
        fields   : [
            {name: 'active', type: 'Boolean', defaultValue: true},
            {name: 'group',  type: 'String'},
            {name: 'id',     type: 'String'},
            {name: 'name',   type: 'String'},
            {name: 'score',  type: 'Integer'},
            {name: 'status', type: 'String',  defaultValue: 'match'}
        ]
    }
}

const ProjectionModel = Neo.setupClass(BatchProjectionTreeModel);

class BoundLabel extends Component {
    static config = {
        className: 'Test.Unit.Data.TreeStoreBatchProjection.BoundLabel'
    }

    writes = []

    afterSetText(value, oldValue) {
        super.afterSetText(value, oldValue);

        if (oldValue !== undefined) {
            this.writes.push(value)
        }
    }
}

const ProjectionBoundLabel = Neo.setupClass(BoundLabel);

class BatchProjectionTaskModel extends TaskModel {
    static config = {
        className: 'Test.Unit.Data.TreeStoreBatchProjection.BatchProjectionTaskModel',
        fields   : [
            {name: 'priority', type: 'Integer'}
        ]
    }
}

const ProjectionTaskModel = Neo.setupClass(BatchProjectionTaskModel);

test.describe('Neo.data.TreeStore settled sort/filter projection and batch sibling stats', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(store => store.destroy())
    });

    const track = store => {
        owned.push(store);
        return store
    };

    const countHydrated = (store, ids) => ids.filter(id => RecordFactory.isRecord(store.getRow(id))).length;

    test('doSort settles _items, count, key map, indexOf, isSorted, and value bands before updateSiblingStats runs', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords   : true,
            model             : ProjectionModel,
            valueBandingFields: ['group'],
            data              : [
                {id: 'p1', name: 'Folder B', score: 20, group: 'A', isLeaf: false, collapsed: false},
                {id: 'c1', parentId: 'p1', name: 'Item Z', score: 30, group: 'B', isLeaf: true},
                {id: 'c2', parentId: 'p1', name: 'Item A', score: 10, group: 'A', isLeaf: true},
                {id: 'p2', name: 'Folder A', score: 10, group: 'B', isLeaf: false, collapsed: false},
                {id: 'c3', parentId: 'p2', name: 'Item Y', score: 20, group: 'B', isLeaf: true},
                {id: 'c4', parentId: 'p2', name: 'Item X', score: 10, group: 'A', isLeaf: true}
            ]
        }));

        await store.ready();

        const expectedOrder = ['p2', 'c4', 'c3', 'p1', 'c2', 'c1'],
              expectedBands = {p2: true, c4: false, c3: true, p1: false, c2: false, c1: true},
              statSnaps     = [],
              changeSnaps   = [],
              origStats     = store.updateSiblingStats.bind(store);

        store.updateSiblingStats = parentId => {
            statSnaps.push({
                bands   : Object.fromEntries([...store.valueBandsMap.entries()].map(([k, v]) => [k, v.group])),
                count   : store.count,
                indexC2 : store.indexOf(store.get('c2')),
                indexP2 : store.indexOf(store.get('p2')),
                isSorted: store.isSorted(),
                items   : store._items.map(item => store.getKey(item)),
                parentId
            });

            return origStats(parentId)
        };

        store.on('recordChange', event => {
            changeSnaps.push({
                band    : store.valueBandsMap.get(event.record.id)?.group,
                count   : store.count,
                id      : event.record.id,
                index   : event.index,
                isSorted: store.isSorted(),
                items   : store._items.map(item => store.getKey(item))
            })
        });

        store.sorters = [{property: 'score', direction: 'ASC'}];

        expect(statSnaps.length).toBeGreaterThan(0);

        for (const snap of statSnaps) {
            expect(snap.items).toEqual(expectedOrder);
            expect(snap.count).toBe(expectedOrder.length);
            expect(snap.isSorted).toBe(true);
            expect(snap.indexP2).toBe(0);
            expect(snap.indexC2).toBe(4);
            expect(snap.bands).toEqual(expectedBands)
        }

        expect(changeSnaps.length).toBeGreaterThan(0);

        for (const snap of changeSnaps) {
            expect(snap.items).toEqual(expectedOrder);
            expect(snap.count).toBe(expectedOrder.length);
            expect(snap.isSorted).toBe(true);
            expect(snap.index).toBe(expectedOrder.indexOf(snap.id));
            expect(snap.band).toBe(expectedBands[snap.id])
        }
    });

    test('filter applies active autoSort before projecting and defers auto-expand recordChange until projection settles', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords   : true,
            model             : ProjectionModel,
            sorters           : [{property: 'score', direction: 'ASC'}],
            valueBandingFields: ['group'],
            data              : [
                {id: 'p1', name: 'Parent 1', score: 20, group: 'G1', active: false, isLeaf: false, collapsed: true},
                {id: 'c1', parentId: 'p1', name: 'Child 1', score: 30, group: 'G1', active: true, isLeaf: true},
                {id: 'c2', parentId: 'p1', name: 'Child 2', score: 10, group: 'G2', active: true, isLeaf: true},
                {id: 'r1', name: 'Root High', score: 5, group: 'G2', active: true, isLeaf: true}
            ]
        }));

        await store.ready();

        // Silently invert scores so filtering must re-apply active autoSort before projecting
        store.get('r1').setSilent({score: 50});
        store.get('c1').setSilent({score: 1});
        store.get('c2').setSilent({score: 99});

        const events        = [],
              changeSnaps   = [],
              expectedOrder = ['p1', 'c1', 'c2', 'r1'],
              expectedBands = {p1: true, c1: true, c2: false, r1: false};

        store.on({
            filter      : () => events.push('filter'),
            sort        : () => events.push('sort'),
            recordChange: event => {
                changeSnaps.push({
                    band    : store.valueBandsMap.get(event.record.id)?.group,
                    count   : store.count,
                    fields  : event.fields.map(f => ({name: f.name, oldValue: f.oldValue, value: f.value})),
                    id      : event.record.id,
                    index   : event.index,
                    isSorted: store.isSorted(),
                    items   : store._items.map(item => store.getKey(item))
                })
            }
        });

        store.filters = [{property: 'active', value: true}];

        expect(events).toEqual(['filter']);
        expect(store._items.map(item => item.id)).toEqual(expectedOrder);

        // Auto-expand notification fires first and observes already-settled sorted + filtered projection
        expect(changeSnaps[0].id).toBe('p1');
        expect(changeSnaps[0].fields).toEqual([{name: 'collapsed', oldValue: true, value: false}]);

        for (const snap of changeSnaps) {
            expect(snap.items).toEqual(expectedOrder);
            expect(snap.count).toBe(expectedOrder.length);
            expect(snap.isSorted).toBe(true);
            expect(snap.index).toBe(expectedOrder.indexOf(snap.id));
            expect(snap.band).toBe(expectedBands[snap.id])
        }

        // With autoSort disabled, filtering preserves declaration order
        const manualStore = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            autoSort       : false,
            model          : ProjectionModel,
            sorters        : [{property: 'score', direction: 'ASC'}],
            data           : [
                {id: 'z', name: 'Z', score: 30, active: true, isLeaf: true},
                {id: 'a', name: 'A', score: 10, active: true, isLeaf: true},
                {id: 'h', name: 'H', score: 5,  active: false, isLeaf: true}
            ]
        }));

        await manualStore.ready();

        manualStore.filters = [{property: 'active', value: true}];

        expect(manualStore._items.map(item => item.id)).toEqual(['z', 'a'])
    });

    for (const autoInitRecords of [false, true]) {
        test(`reapply(true, true) via updateRows fires exactly 1 filter and 0 sort events on TreeStore (eager=${autoInitRecords})`, async () => {
            const store = track(Neo.create(TreeStore, {
                autoInitRecords,
                model  : ProjectionModel,
                sorters: [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
                data   : [
                    {id: 'p',  name: 'Parent', score: 1, active: false, isLeaf: false, collapsed: true},
                    {id: 'c1', parentId: 'p', name: 'Child 1', score: 20, active: false, isLeaf: true},
                    {id: 'c2', parentId: 'p', name: 'Child 2', score: 10, active: true,  isLeaf: true},
                    {id: 'r1', name: 'Root 1', score: 5,  active: true,  isLeaf: true}
                ]
            }));

            await store.ready();
            store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];
            expect(store._items.map(item => item.id)).toEqual(['p', 'c2', 'r1']);

            const events = [];

            store.on({
                filter      : () => events.push(['filter']),
                recordChange: data => events.push(['record', data.record.id, data.isBatch]),
                rowsChange  : data => events.push(['rows', ...data.keys]),
                sort        : () => events.push(['sort'])
            });

            store.updateRows([
                {key: 'c1', values: {active: true, score: 1}},
                {key: 'r1', values: {score: 0}}
            ]);

            expect(events.filter(([type]) => type === 'filter')).toHaveLength(1);
            expect(events.filter(([type]) => type === 'sort')).toHaveLength(0);
            expect(events.filter(([type, , isBatch]) => type === 'record' && isBatch !== true)).toEqual([]);
            expect(events.at(-1)).toEqual(['rows', 'c1', 'r1']);
            expect(store._items.map(item => item.id)).toEqual(['r1', 'p', 'c1', 'c2']);
            expect(store.getRow('c1').siblingIndex).toBe(1);
            expect(store.getRow('c1').siblingCount).toBe(2);
            expect(store.getRow('c2').siblingIndex).toBe(2);
            expect(store.getRow('c2').siblingCount).toBe(2);

            if (!autoInitRecords) {
                expect(countHydrated(store, ['p', 'c1', 'c2', 'r1'])).toBe(0)
            }
        })
    }

    test('single record edit reapplying both filter and sorter fires 1 filter and 0 sort events without recursive filtering', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            sorters        : [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
            data           : [
                {id: 'p',  name: 'Parent', score: 1, active: false, isLeaf: false, collapsed: true},
                {id: 'c1', parentId: 'p', name: 'Child 1', score: 20, active: true, isLeaf: true},
                {id: 'c2', parentId: 'p', name: 'Child 2', score: 10, active: true, isLeaf: true}
            ]
        }));

        await store.ready();
        store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];
        expect(store._items.map(item => item.id)).toEqual(['p', 'c2', 'c1']);

        const events = [];

        store.on({
            filter: () => events.push('filter'),
            sort  : () => events.push('sort')
        });

        // Visible record c1 edits its sorted field while an opted-in filter is also active
        store.get('c1').set({score: 1});

        expect(events).toEqual(['filter']);
        expect(store._items.map(item => item.id)).toEqual(['p', 'c1', 'c2'])
    });

    test('isUpdatingRows publishes hydrated sibling stats once with isBatch: true before rowsChange and preserves 2/9 warm/cold hydration', async () => {
        const allIds = ['p1', 'c1', 'c2', 'c3', 'p2', 'd1', 'd2', 'd3', 'r3'],
              store  = track(Neo.create(TreeStore, {
                  autoInitRecords: false,
                  model          : ProjectionModel,
                  sorters        : [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
                  data           : [
                      {id: 'p1', name: 'Group 1', score: 1,  active: false, isLeaf: false, collapsed: false},
                      {id: 'c1', parentId: 'p1', name: 'C1', score: 10, active: true, isLeaf: true},
                      {id: 'c2', parentId: 'p1', name: 'C2', score: 20, active: true, isLeaf: true},
                      {id: 'c3', parentId: 'p1', name: 'C3', score: 30, active: true, isLeaf: true},
                      {id: 'p2', name: 'Group 2', score: 2,  active: false, isLeaf: false, collapsed: false},
                      {id: 'd1', parentId: 'p2', name: 'D1', score: 10, active: true, isLeaf: true},
                      {id: 'd2', parentId: 'p2', name: 'D2', score: 20, active: true, isLeaf: true},
                      {id: 'd3', parentId: 'p2', name: 'D3', score: 30, active: true, isLeaf: true},
                      {id: 'r3', name: 'Root Leaf', score: 50, active: true, isLeaf: true}
                  ]
              }));

        await store.ready();
        store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];

        // Warm exactly 2 of the 9 rows before the batch
        const warmP1 = store.get('p1'),
              warmC1 = store.get('c1');

        expect(countHydrated(store, allIds)).toBe(2);

        const events = [];

        store.on({
            filter      : () => events.push(['filter']),
            recordChange: data => events.push(['record', data.record.id, data.isBatch, data.fields.map(f => f.name)]),
            rowsChange  : data => events.push(['rows', ...data.keys]),
            sort        : () => events.push(['sort'])
        });

        // Batch edits only cold rows, yet changes warmP1.childCount and warmC1.siblingCount/siblingIndex
        store.updateRows([
            {key: 'c3', values: {score: 5}},
            {key: 'c2', values: {active: false}},
            {key: 'd3', values: {score: 1}}
        ]);

        expect(events).toEqual([
            ['filter'],
            ['record', 'p1', true, ['childCount']],
            ['record', 'c1', true, ['siblingCount', 'siblingIndex']],
            ['rows', 'c3', 'c2', 'd3']
        ]);
        expect(countHydrated(store, allIds), 'still exactly 2 of 9 rows hydrated').toBe(2);
        expect(store.getRow('p1')).toBe(warmP1);
        expect(store.getRow('c1')).toBe(warmC1);
        expect(warmP1.childCount).toBe(2);
        expect(warmC1.siblingCount).toBe(2);
        expect(warmC1.siblingIndex).toBe(2);
        expect(store.getRow('c3').siblingCount).toBe(2);
        expect(store.getRow('c3').siblingIndex).toBe(1);
        expect(store._items.map(item => item.id)).toEqual(['p1', 'c3', 'c1', 'p2', 'd3', 'd1', 'd2', 'r3']);

        // Second batch touching warmC1 publishes isBatch: true for its score write and settled siblingIndex
        events.length = 0;

        store.updateRows([
            {key: 'c1', values: {score: 1}}
        ]);

        expect(events).toEqual([
            ['record', 'c1', true, ['score']],
            ['sort'],
            ['record', 'c1', true, ['siblingIndex']],
            ['rows', 'c1']
        ]);
        expect(countHydrated(store, allIds)).toBe(2);
        expect(store.getRow('c1')).toBe(warmC1);
        expect(warmC1.siblingIndex).toBe(1);
        expect(store.getRow('c3').siblingIndex).toBe(2)
    });

    test('RA-1 filter half: non-projection edit inside a recordChange listener during filter re-filters while projection-only writes never recurse', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            data           : [
                {id: 'p', name: 'Parent', status: 'other', isLeaf: false, collapsed: true},
                {id: 'c', parentId: 'p', name: 'Child', status: 'match', isLeaf: true},
                {id: 'r', name: 'Root', status: 'match', isLeaf: true}
            ]
        }));

        await store.ready();

        let reacted = false;

        store.on('recordChange', ({fields, record}) => {
            if (!reacted && record.id === 'p' && fields.some(f => f.name === 'collapsed' && f.value === false)) {
                reacted = true;
                store.get('c').status = 'other'
            }
        });

        store.filters = [{property: 'status', value: 'match', reapplyOnRecordChange: true}];

        expect(reacted).toBe(true);
        expect(store._items.map(item => item.id)).toEqual(['r']);

        // Projection-only auto-expand + sibling stat writes on a large branch still emit 1 filter event (no recursion)
        const bulkData = [{id: 'root-p', name: 'Bulk Parent', status: 'other', isLeaf: false, collapsed: true}];

        for (let i = 0; i < 200; i++) {
            bulkData.push({id: `n-${i}`, parentId: 'root-p', name: `N${i}`, status: 'match', isLeaf: true})
        }

        const bulkStore = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            data           : bulkData
        }));

        await bulkStore.ready();

        let filterCount = 0;
        bulkStore.on('filter', () => filterCount++);
        bulkStore.filters = [{property: 'status', value: 'match', reapplyOnRecordChange: true}];

        expect(filterCount).toBe(1);
        expect(bulkStore.count).toBe(201)
    });

    test('RA-1 sort half: renaming a node inside a recordChange listener during doSort re-sorts to c, b, a', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            data           : [
                {id: 'a', name: 'b', isLeaf: true},
                {id: 'b', name: 'a', isLeaf: true},
                {id: 'c', name: 'c', isLeaf: true}
            ]
        }));

        await store.ready();

        let renamed = false;

        store.on('recordChange', ({fields}) => {
            if (!renamed && fields.some(f => f.name === 'siblingIndex')) {
                renamed = true;
                store.get('b').name = 'bb'
            }
        });

        store.sorters = [{property: 'name', direction: 'DESC', reapplyOnRecordChange: true}];

        expect(renamed).toBe(true);
        expect(store._items.map(item => item.id)).toEqual(['c', 'b', 'a']);
        expect(store._items.map(item => item.siblingIndex)).toEqual([1, 2, 3])
    });

    test('RA-1 sorter guard: direct doSort and filter with an opaque sortBy sorter never recurse on sibling stat writes', async () => {
        const sortStore = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            data           : [
                {id: 'a', name: 'A', score: 30, isLeaf: true},
                {id: 'b', name: 'B', score: 20, isLeaf: true},
                {id: 'c', name: 'C', score: 10, isLeaf: true}
            ]
        }));

        await sortStore.ready();

        let sortEvents = 0;
        sortStore.on('sort', () => sortEvents++);

        // Direct sorter assignment runs doSort() outside Store#sortingRecordChange;
        // without TreeStore#shouldReapplySorters, siblingIndex writes trigger extra sorts
        sortStore.sorters = [{reapplyOnRecordChange: true, sortBy: (a, b) => a.score - b.score}];

        expect(sortEvents).toBe(1);
        expect(sortStore._items.map(item => item.id)).toEqual(['c', 'b', 'a']);
        expect(sortStore._items.map(item => item.siblingIndex)).toEqual([1, 2, 3]);

        // Filtering with an active opaque sortBy sorter also fires 0 spurious sort events
        const filterStore = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            sorters        : [{reapplyOnRecordChange: true, sortBy: (a, b) => a.score - b.score}],
            data           : [
                {id: 'p',  name: 'Parent', score: 1,  active: false, isLeaf: false, collapsed: true},
                {id: 'c1', parentId: 'p', name: 'C1', score: 20, active: true,  isLeaf: true},
                {id: 'c2', parentId: 'p', name: 'C2', score: 10, active: true,  isLeaf: true},
                {id: 'c3', parentId: 'p', name: 'C3', score: 5,  active: false, isLeaf: true}
            ]
        }));

        await filterStore.ready();

        const events = [];
        filterStore.on({
            filter: () => events.push('filter'),
            sort  : () => events.push('sort')
        });

        filterStore.filters = [{property: 'active', value: true}];

        expect(events).toEqual(['filter']);
        expect(filterStore._items.map(item => item.id)).toEqual(['p', 'c2', 'c1'])
    });

    for (const autoInitRecords of [false, true]) {
        test(`RA-2: Neo.state.Provider and bound label see settled childCount and auto-expanded collapsed once before rowsChange (eager=${autoInitRecords})`, async () => {
            const store = track(Neo.create(TreeStore, {
                autoInitRecords,
                model  : ProjectionModel,
                sorters: [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
                data   : [
                    {id: 'p1', name: 'Parent', score: 1,  active: true,  isLeaf: false, collapsed: true},
                    {id: 'c1', parentId: 'p1', name: 'Child 1', score: 10, active: true,  isLeaf: true},
                    {id: 'c2', parentId: 'p1', name: 'Child 2', score: 20, active: true,  isLeaf: true}
                ]
            }));

            await store.ready();
            store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];

            // Hydrate only the selected parent record; children stay raw in lazy mode
            const selected = store.get('p1');

            expect(selected.childCount).toBe(2);
            expect(selected.collapsed).toBe(true);

            const provider = track(Neo.create(StateProvider, {
                data: {selected}
            }));

            const label = track(Neo.create(ProjectionBoundLabel, {
                bind         : {text: data => `${data['selected.name']}:${data['selected.childCount']}:${data['selected.collapsed']}`},
                stateProvider: provider
            }));

            expect(provider.getData('selected.childCount')).toBe(2);
            expect(provider.getData('selected.collapsed')).toBe(true);
            expect(label.text).toBe('Parent:2:true');

            const timeline   = [],
                  p1Changes  = [],
                  origSetTxt = label.afterSetText.bind(label);

            label.afterSetText = (value, oldValue) => {
                origSetTxt(value, oldValue);
                timeline.push(['label', value, store.isUpdatingRows])
            };

            store.on({
                recordChange: data => {
                    if (data.record === selected) {
                        p1Changes.push({
                            fields : data.fields.map(f => ({name: f.name, oldValue: f.oldValue, value: f.value})),
                            isBatch: data.isBatch
                        })
                    }
                },
                rowsChange: () => {
                    timeline.push([
                        'rowsChange',
                        provider.getData('selected.childCount'),
                        provider.getData('selected.collapsed'),
                        label.text
                    ])
                }
            });

            // Batch 1: p1 stops matching itself (auto-expands collapsed: true -> false) and c2 drops out (childCount: 2 -> 1)
            store.updateRows([
                {key: 'p1', values: {active: false}},
                {key: 'c2', values: {active: false}}
            ]);

            expect(selected.childCount).toBe(1);
            expect(selected.collapsed).toBe(false);
            expect(provider.getData('selected.childCount')).toBe(1);
            expect(provider.getData('selected.collapsed')).toBe(false);
            expect(label.text).toBe('Parent:1:false');

            // Derived fields (collapsed + childCount) coalesced into one isBatch: true publication on p1
            expect(p1Changes).toHaveLength(2);
            expect(p1Changes[0].isBatch).toBe(true);
            expect(p1Changes[0].fields.map(f => f.name)).toEqual(['active']);
            expect(p1Changes[1].isBatch).toBe(true);
            expect(p1Changes[1].fields).toEqual([
                {name: 'collapsed',  oldValue: true, value: false},
                {name: 'childCount', oldValue: 2,    value: 1}
            ]);

            // Bound label flushed once with isUpdatingRows === false strictly before rowsChange
            expect(timeline).toEqual([
                ['label', 'Parent:1:false', false],
                ['rowsChange', 1, false, 'Parent:1:false']
            ]);

            // Batch 2: edit only a cold child (p1 is NOT in updateRows) -> p1.childCount rises 1 -> 2 and provider updates once
            timeline.length  = 0;
            p1Changes.length = 0;

            store.updateRows([{key: 'c2', values: {active: true}}]);

            expect(p1Changes).toEqual([{
                fields : [{name: 'childCount', oldValue: 1, value: 2}],
                isBatch: true
            }]);
            expect(timeline).toEqual([
                ['label', 'Parent:2:false', false],
                ['rowsChange', 2, false, 'Parent:2:false']
            ]);

            if (!autoInitRecords) {
                expect(countHydrated(store, ['p1', 'c1', 'c2'])).toBe(1)
            }
        })
    }

    test('filter(true) updates the filtered projection and sibling stats silently without firing filter', async () => {
        const store = track(Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : ProjectionModel,
            data           : [
                {id: 'p',  name: 'Parent', active: false, isLeaf: false, collapsed: true},
                {id: 'c1', parentId: 'p', name: 'Child 1', active: true, isLeaf: true},
                {id: 'c2', parentId: 'p', name: 'Child 2', active: true, isLeaf: true}
            ]
        }));

        await store.ready();
        store.filters = [{property: 'active', value: true}];
        expect(store._items.map(item => item.id)).toEqual(['p', 'c1', 'c2']);
        expect(store.get('p').childCount).toBe(2);

        store.get('c2').setSilent({active: false});

        let filterEvents = 0;
        store.on('filter', () => filterEvents++);

        store.filter(true);

        expect(filterEvents).toBe(0);
        expect(store.isFiltered()).toBe(true);
        expect(store._items.map(item => item.id)).toEqual(['p', 'c1']);
        expect(store.count).toBe(2);
        expect(store.get('p').childCount).toBe(1);
        expect(store.get('c1').siblingCount).toBe(1);

        store.filter();
        expect(filterEvents).toBe(1)
    });

    test('gantt.TaskStore batch reordering updates rollups, sibling stats, and isLeaf without unflagged mid-batch recordChange', async () => {
        const store = track(Neo.create(TaskStore, {
            autoInitRecords: true,
            model          : ProjectionTaskModel,
            rollupParents  : true,
            sorters        : [{property: 'startDate', direction: 'ASC', reapplyOnRecordChange: true}],
            data           : [
                {id: 'p', isLeaf: false, collapsed: false, startDate: '2026-01-01T00:00Z', endDate: '2026-01-10T00:00Z'},
                {id: 'a', parentId: 'p', isLeaf: true, startDate: '2026-01-02T00:00Z', endDate: '2026-01-03T00:00Z', percentDone: 100},
                {id: 'b', parentId: 'p', isLeaf: true, startDate: '2026-01-04T00:00Z', endDate: '2026-01-06T00:00Z', percentDone: 0}
            ]
        }));

        await store.ready();

        const parent   = store.get('p'),
              taskA    = store.get('a'),
              taskB    = store.get('b'),
              provider = track(Neo.create(StateProvider, {data: {selected: parent}})),
              events   = [],
              seenInUs = [],
              origUs   = store.updateSiblingStats.bind(store);

        expect(store._items.map(item => item.id)).toEqual(['p', 'a', 'b']);
        expect([taskA.siblingIndex, taskB.siblingIndex]).toEqual([1, 2]);
        expect(provider.getData('selected.isLeaf')).toBe(false);

        store.updateSiblingStats = parentId => {
            seenInUs.push({
                isSorted: store.isSorted(),
                items   : store._items.map(item => item.id),
                parentId
            });

            return origUs(parentId)
        };

        store.on({
            recordChange: data => events.push(['record', data.record.id, data.isBatch, data.fields.map(f => f.name)]),
            rowsChange  : data => events.push(['rows', ...data.keys]),
            sort        : () => events.push(['sort'])
        });

        // Move task B earlier than task A and attempt to set parent isLeaf: true inside the same batch
        store.updateRows([
            {key: 'b', values: {endDate: new Date('2026-01-02T00:00Z'), percentDone: 50, startDate: new Date('2026-01-01T00:00Z')}},
            {key: 'p', values: {isLeaf: true}}
        ]);

        // Task A was NOT in rowsChange.keys, yet its siblingIndex updated from 1 to 2 and published with isBatch: true
        const rowsEvent = events.find(([type]) => type === 'rows');

        expect(rowsEvent).toBeDefined();
        expect(rowsEvent.slice(1)).not.toContain('a');
        expect(new Set(rowsEvent.slice(1))).toEqual(new Set(['b', 'p']));

        // Zero unflagged mid-batch recordChange events (neither for sibling A nor for parent.isLeaf correction)
        expect(events.filter(([type, , isBatch]) => type === 'record' && isBatch !== true)).toEqual([]);

        // Sibling stats, parent rollup envelope, TaskStore isLeaf override, and provider mirror all settled cleanly
        expect(store._items.map(item => item.id)).toEqual(['p', 'b', 'a']);
        expect(taskB.siblingIndex).toBe(1);
        expect(taskB.siblingCount).toBe(2);
        expect(taskA.siblingIndex).toBe(2);
        expect(taskA.siblingCount).toBe(2);
        expect(parent.isLeaf).toBe(false);
        expect(provider.getData('selected.isLeaf')).toBe(false);
        expect(parent.startDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
        expect(parent.endDate.toISOString()).toBe('2026-01-03T00:00:00.000Z');
        expect(parent.percentDone).toBe(75);

        // TaskStore#updateSiblingStats observed the already-settled sorted projection
        expect(seenInUs.length).toBeGreaterThan(0);
        for (const snap of seenInUs) {
            expect(snap.isSorted).toBe(true);
            expect(snap.items).toEqual(['p', 'b', 'a'])
        }
    })
});
