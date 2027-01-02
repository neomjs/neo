/**
 * @file test/playwright/unit/data/StoreHydrateHiddenScan.spec.mjs
 * @summary Verifies that lazy hydration skips the O(N) visible `_items` linear scan via O(1) `map` membership
 * for hidden rows in `TreeStore` and filtered `Store` projections while preserving `allItems` mirror healing,
 * atomic `{seal}` rollback, key-variant visibility matching, and explicit `index` pass-through.
 *
 * @see Neo.data.Store#hydrateRecord
 * @see Neo.data.StoreSeal#healHydratedCollections
 * @see Neo.data.TreeStore#hydrateRecord
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreHydrateHiddenScanTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

test.describe('Store#hydrateRecord skips visible _items scan for hidden rows', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(instance => !instance.isDestroyed && instance.destroy())
    });

    const createFlatStore = async (config={}) => {
        const store = Neo.create(Store, {
            autoInitRecords: false,
            model          : {
                module: Model,
                fields: [
                    {name: 'id',      type: 'Integer'},
                    {name: 'name',    type: 'String'},
                    {name: 'visible', type: 'Boolean'}
                ]
            },
            ...config
        });

        owned.push(store);
        await store.ready();
        return store
    };

    const createTreeStore = async (config={}) => {
        const store = Neo.create(TreeStore, {
            autoInitRecords: false,
            model          : {
                module: TreeModel,
                fields: [
                    {name: 'id',   type: 'String'},
                    {name: 'name', type: 'String'}
                ]
            },
            ...config
        });

        owned.push(store);
        await store.ready();
        return store
    };

    /**
     * Instruments two completely separate real `_items.indexOf` linear-scan counters:
     * one on `store._items` (visible projection) and one on `store.allItems._items` (unfiltered mirror).
     * Because `Collection#indexOf`, `indexOfItem`, and `indexOfKey` all scan `collection._items.indexOf`,
     * wrapping the backing arrays directly traps every real linear scan without double-counting.
     * @param {Neo.data.Store} store
     */
    const instrumentScanCounters = store => {
        const
            counts       = {mirrorScans: 0, visibleScans: 0},
            visibleItems = store._items,
            mirrorItems  = store.allItems?._items ?? null;

        if (mirrorItems && mirrorItems === visibleItems) {
            throw new Error('Expected distinct backing arrays for visible _items and allItems._items')
        }

        const wrapArrayIndexOf = (items, counterKey) => {
            if (!items) return () => {};

            const nativeIndexOf = Array.prototype.indexOf;

            Object.defineProperty(items, 'indexOf', {
                configurable: true,
                enumerable  : false,
                value(...args) {
                    counts[counterKey]++;
                    return nativeIndexOf.apply(this, args)
                },
                writable: true
            });

            return () => {
                delete items.indexOf
            }
        };

        const
            restoreVisible = wrapArrayIndexOf(visibleItems, 'visibleScans'),
            restoreMirror  = wrapArrayIndexOf(mirrorItems,  'mirrorScans');

        return {
            counts,
            assertArraysUnchanged() {
                expect(store._items, 'visible _items backing array stayed instrumented').toBe(visibleItems);

                if (mirrorItems) {
                    expect(store.allItems?._items, 'allItems _items backing array stayed instrumented').toBe(mirrorItems)
                }
            },
            reset() {
                counts.visibleScans = 0;
                counts.mirrorScans  = 0
            },
            restore() {
                restoreVisible();
                restoreMirror()
            }
        }
    };

    test('collapsed TreeStore descendant hydration performs 0 visible scans across 10,000 visible rows', async () => {
        const
            visibleRootCount = 10000,
            hiddenChildCount = 20,
            data             = [
                {id: 'folder-collapsed', name: 'Collapsed Folder', isLeaf: false, collapsed: true}
            ];

        for (let i = 0; i < hiddenChildCount; i++) {
            data.push({
                id      : `hidden-child-${i}`,
                isLeaf  : true,
                name    : `Hidden Child ${i}`,
                parentId: 'folder-collapsed'
            })
        }

        for (let i = 0; i < visibleRootCount - 1; i++) {
            data.push({
                id    : `visible-root-${i}`,
                isLeaf: true,
                name  : `Visible Root ${i}`
            })
        }

        const store = await createTreeStore({data});

        expect(store.count).toBe(visibleRootCount);
        expect(store.allItems).toBeNull();
        expect(store.map.has('hidden-child-0')).toBe(false);
        expect(RecordFactory.isRecord(store.getRow('hidden-child-0'))).toBe(false);

        const counters = instrumentScanCounters(store);

        const hydrated = store.get('hidden-child-0');

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(0);
        expect(counters.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(hydrated)).toBe(true);
        expect(hydrated.name).toBe('Hidden Child 0');
        expect(store.map.has('hidden-child-0')).toBe(false);
        expect(store.getRow('hidden-child-0')).toBe(hydrated);

        // Hydrating every collapsed sibling via getChildren() also skips visible _items completely
        const children = store.getChildren('folder-collapsed');

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(0);
        expect(counters.counts.mirrorScans).toBe(0);
        expect(children).toHaveLength(hiddenChildCount);
        expect(children[0]).toBe(hydrated);

        // Positive proof on the exact same instrumented TreeStore: hydrating a visible row scans once
        const visibleRecord = store.get('visible-root-5000');

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(1);
        expect(counters.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(visibleRecord)).toBe(true);
        expect(store._items[5001]).toBe(visibleRecord);

        counters.restore();

        // Expanding the collapsed parent projects the exact already-hydrated Record instances
        await store.expand('folder-collapsed');

        expect(store.count).toBe(visibleRootCount + hiddenChildCount);
        expect(store._items[1]).toBe(hydrated);
        expect(store.getAt(1)).toBe(hydrated);
        expect(store.get('hidden-child-0')).toBe(hydrated);
        expect(store.indexOf(hydrated)).toBe(1)
    });

    test('collapsed TreeStore descendant hydration inside a refused updateRows({seal}) performs 0 scans and rolls back cleanly', async () => {
        const data = [
            {id: 'folder-collapsed', name: 'Collapsed Folder', isLeaf: false, collapsed: true},
            {id: 'hidden-leaf',      name: 'Original Value',   isLeaf: true,  parentId: 'folder-collapsed'}
        ];

        for (let i = 0; i < 1000; i++) {
            data.push({
                id    : `visible-root-${i}`,
                isLeaf: true,
                name  : `Visible Root ${i}`
            })
        }

        const
            store        = await createTreeStore({data}),
            rawHidden    = store.getRow('hidden-leaf'),
            recordEvents = [];

        store.on('recordChange', event => recordEvents.push(event));

        expect(store.count).toBe(1001);
        expect(store.allItems).toBeNull();
        expect(RecordFactory.isRecord(rawHidden)).toBe(false);

        const counters       = instrumentScanCounters(store);
        let   hydratedInSeal = null;

        expect(() => store.updateRows([
            {key: 'hidden-leaf', values: {name: 'Refused Update'}}
        ], {
            seal: () => {
                hydratedInSeal = store.get('hidden-leaf');
                expect(RecordFactory.isRecord(hydratedInSeal)).toBe(true);
                expect(hydratedInSeal.name).toBe('Refused Update');
                throw new Error('refuse seal')
            }
        })).toThrow('refuse seal');

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(0);
        expect(counters.counts.mirrorScans).toBe(0);
        expect(store.map.has('hidden-leaf')).toBe(false);
        expect(store.getRow('hidden-leaf')).toBe(rawHidden);
        expect(RecordFactory.isRecord(store.getRow('hidden-leaf'))).toBe(false);
        expect(store.getRow('hidden-leaf').name).toBe('Original Value');
        expect(recordEvents).toEqual([]);

        // Mutating the retired record from the aborted seal must not leak into the store
        hydratedInSeal.name = 'Orphan Mutation';
        expect(recordEvents).toEqual([]);
        expect(store.getRow('hidden-leaf').name).toBe('Original Value');

        counters.restore();

        await store.expand('folder-collapsed');

        const expandedRecord = store.get('hidden-leaf');

        expect(RecordFactory.isRecord(expandedRecord)).toBe(true);
        expect(expandedRecord).not.toBe(hydratedInSeal);
        expect(expandedRecord.name).toBe('Original Value');
        expect(store._items[1]).toBe(expandedRecord);
        expect(store.indexOf(expandedRecord)).toBe(1)
    });

    test('filtered-out flat Store row hydration performs 0 visible scans and 1 allItems mirror scan across 10,000 visible rows', async () => {
        const
            visibleCount = 10000,
            hiddenCount  = 5,
            data         = [];

        for (let i = 1; i <= visibleCount; i++) {
            data.push({id: i, name: `Visible ${i}`, visible: true})
        }

        for (let i = 1; i <= hiddenCount; i++) {
            data.push({id: visibleCount + i, name: `Hidden ${i}`, visible: false})
        }

        const store = await createFlatStore({
            data,
            filters        : [{property: 'visible', value: true}],
            trackInternalId: true
        });

        const
            hiddenKey = visibleCount + 1,
            rawHidden = store.getRow(hiddenKey);

        expect(store.count).toBe(visibleCount);
        expect(store.allItems.count).toBe(visibleCount + hiddenCount);
        expect(store.map.has(hiddenKey)).toBe(false);
        expect(RecordFactory.isRecord(rawHidden)).toBe(false);

        const counters = instrumentScanCounters(store);

        const hydrated = store.hydrateRecord(rawHidden);

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(0);
        expect(counters.counts.mirrorScans).toBe(1);
        expect(RecordFactory.isRecord(hydrated)).toBe(true);
        expect(hydrated.id).toBe(hiddenKey);
        expect(hydrated.name).toBe('Hidden 1');

        // Must not leak into visible projection maps while filtered
        expect(store.count).toBe(visibleCount);
        expect(store.map.has(hiddenKey)).toBe(false);
        expect(store.internalIdMap.has(store.getInternalKey(hydrated))).toBe(false);

        // Must update allItems slot and maps cleanly
        expect(store.allItems._items[visibleCount]).toBe(hydrated);
        expect(store.allItems.map.get(hiddenKey)).toBe(hydrated);

        counters.restore();

        // Clearing filters reveals the exact same hydrated Record instance without re-hydrating
        store.clearFilters();

        expect(store.count).toBe(visibleCount + hiddenCount);
        expect(store._items[visibleCount]).toBe(hydrated);
        expect(store.get(hiddenKey)).toBe(hydrated);
        expect(store.indexOf(hydrated)).toBe(visibleCount);
        expect(RecordFactory.isRecord(store.getRow(visibleCount + 2))).toBe(false)
    });

    test('filtered allItems.get(hiddenKey) mirror-first hydration performs 0 visible scans and 1 mirror scan', async () => {
        const
            data = [
                {id: 1, name: 'Visible 1', visible: true},
                {id: 2, name: 'Hidden 2',  visible: false},
                {id: 3, name: 'Visible 3', visible: true},
                {id: 4, name: 'Hidden 4',  visible: false},
                {id: 5, name: 'Visible 5', visible: true}
            ],
            store = await createFlatStore({
                data,
                filters: [{property: 'visible', value: true}]
            });

        expect(store.count).toBe(3);
        expect(store.allItems.count).toBe(5);
        expect(store.map.has(4)).toBe(false);
        expect(RecordFactory.isRecord(store.getRow(4))).toBe(false);

        const counters = instrumentScanCounters(store);

        const hydrated = store.allItems.get(4);

        counters.assertArraysUnchanged();
        expect(counters.counts.visibleScans).toBe(0);
        expect(counters.counts.mirrorScans).toBe(1);
        expect(RecordFactory.isRecord(hydrated)).toBe(true);
        expect(hydrated.name).toBe('Hidden 4');
        expect(store.map.has(4)).toBe(false);
        expect(store.allItems._items[3]).toBe(hydrated);
        expect(store.allItems.map.get(4)).toBe(hydrated);

        counters.restore();

        store.clearFilters();

        expect(store.count).toBe(5);
        expect(store._items[3]).toBe(hydrated);
        expect(store.get(4)).toBe(hydrated);
        expect(store.indexOf(hydrated)).toBe(3)
    });

    test('visible row hydration positive controls heal in place across canonical, string-coerced, converted, mapped, and filtered keys', async () => {
        // 1. Numeric key queried via string ('42' vs 42) on an unfiltered flat store
        const
            unfilteredData = Array.from({length: 100}, (_, index) => ({
                id     : index + 1,
                name   : `Row ${index + 1}`,
                visible: true
            })),
            unfiltered     = await createFlatStore({data: unfilteredData}),
            unfilteredCnt  = instrumentScanCounters(unfiltered);

        const numericRecord = unfiltered.get('42');

        unfilteredCnt.assertArraysUnchanged();
        expect(unfilteredCnt.counts.visibleScans).toBe(1);
        expect(unfilteredCnt.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(numericRecord)).toBe(true);
        expect(unfiltered._items[41]).toBe(numericRecord);

        unfilteredCnt.restore();

        expect(unfiltered.get(42)).toBe(numericRecord);
        expect(unfiltered.get('42')).toBe(numericRecord);
        expect(unfiltered.indexOf(numericRecord)).toBe(41);

        // 2. Converted key where rawKey ('42') in store.map differs from hydrated pk (42)
        const converted = await createFlatStore({
            data : [
                {id: '10', name: 'Ten',       visible: true},
                {id: '42', name: 'Forty Two', visible: true},
                {id: '99', name: 'Ninety',    visible: true}
            ],
            model: {
                module: Model,
                fields: [
                    {name: 'id',      type: 'Integer', convert: value => Number(value)},
                    {name: 'name',    type: 'String'},
                    {name: 'visible', type: 'Boolean'}
                ]
            }
        });

        expect(converted.map.has('42')).toBe(true);
        expect(converted.map.has(42)).toBe(false);

        const convertedCnt = instrumentScanCounters(converted);

        const convertedRecord = converted.get('42');

        convertedCnt.assertArraysUnchanged();
        expect(convertedCnt.counts.visibleScans).toBe(1);
        expect(convertedCnt.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(convertedRecord)).toBe(true);
        expect(convertedRecord.id).toBe(42);
        expect(converted._items[1]).toBe(convertedRecord);
        expect(converted.map.has('42')).toBe(false);
        expect(converted.map.get(42)).toBe(convertedRecord);

        convertedCnt.restore();

        expect(converted.get(42)).toBe(convertedRecord);
        expect(converted.indexOf(convertedRecord)).toBe(1);

        // 3. Mapped key where rawPropertyKey is undefined while rawKey and pk match
        const mapped = await createFlatStore({
            data : [
                {rawId: 'alpha', name: 'Alpha', visible: true},
                {rawId: 'beta',  name: 'Beta',  visible: true}
            ],
            model: {
                module: Model,
                fields: [
                    {name: 'id',      type: 'String', mapping: 'rawId'},
                    {name: 'name',    type: 'String'},
                    {name: 'visible', type: 'Boolean'}
                ]
            }
        });

        const mappedCnt = instrumentScanCounters(mapped);

        const mappedRecord = mapped.get('beta');

        mappedCnt.assertArraysUnchanged();
        expect(mappedCnt.counts.visibleScans).toBe(1);
        expect(mappedCnt.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(mappedRecord)).toBe(true);
        expect(mapped._items[1]).toBe(mappedRecord);

        mappedCnt.restore();

        expect(mapped.get('beta')).toBe(mappedRecord);
        expect(mapped.indexOf(mappedRecord)).toBe(1);

        // 4. Filtered flat store visible row heals both visible _items and allItems mirror
        const filtered = await createFlatStore({
            data   : Array.from({length: 10}, (_, index) => ({
                id     : index + 1,
                name   : `Row ${index + 1}`,
                visible: (index + 1) % 2 === 0
            })),
            filters: [{property: 'visible', value: true}]
        });

        const filteredCnt = instrumentScanCounters(filtered);

        const visibleFilteredRecord = filtered.get('6');

        filteredCnt.assertArraysUnchanged();
        expect(filteredCnt.counts.visibleScans).toBe(1);
        expect(filteredCnt.counts.mirrorScans).toBe(1);
        expect(RecordFactory.isRecord(visibleFilteredRecord)).toBe(true);
        expect(filtered._items[2]).toBe(visibleFilteredRecord);
        expect(filtered.allItems._items[5]).toBe(visibleFilteredRecord);

        filteredCnt.restore();

        expect(filtered.get(6)).toBe(visibleFilteredRecord);
        expect(filtered.indexOf(visibleFilteredRecord)).toBe(2);
        expect(filtered.allItems.get(6)).toBe(visibleFilteredRecord);

        // 5. Explicit index (non-negative and -1) bypasses visible _items scan directly
        const
            explicitStore = await createFlatStore({
                data: [
                    {id: 1, name: 'One',   visible: true},
                    {id: 2, name: 'Two',   visible: true},
                    {id: 3, name: 'Three', visible: true}
                ]
            }),
            explicitCnt   = instrumentScanCounters(explicitStore);

        const byIndexRecord = explicitStore.getAt(1);

        explicitCnt.assertArraysUnchanged();
        expect(explicitCnt.counts.visibleScans).toBe(0);
        expect(explicitCnt.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(byIndexRecord)).toBe(true);
        expect(explicitStore._items[1]).toBe(byIndexRecord);
        expect(explicitStore.map.get(2)).toBe(byIndexRecord);

        const detachedRecord = explicitStore.hydrateRecord({id: 999, name: 'Detached', visible: false}, -1);

        explicitCnt.assertArraysUnchanged();
        expect(explicitCnt.counts.visibleScans).toBe(0);
        expect(explicitCnt.counts.mirrorScans).toBe(0);
        expect(RecordFactory.isRecord(detachedRecord)).toBe(true);
        expect(explicitStore.map.has(999)).toBe(false);

        explicitCnt.restore()
    })
});
