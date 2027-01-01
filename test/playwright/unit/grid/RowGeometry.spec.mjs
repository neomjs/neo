/**
 * @file test/playwright/unit/grid/RowGeometry.spec.mjs
 * @summary Content-sized rows: the per-view row geometry, and every grid consumer that reads it.
 *
 * `Neo.grid.RowGeometry` replaces `index × rowHeight` while a grid runs with `contentSizedRows`. The model arms
 * pin the prefix offsets, the offset → row lookup and the rebuild on a new store order. The grid arms feed
 * synthetic heights through `grid.View#setRowHeights`, the setter that measurement feeds later, and check that
 * each row-position consumer agrees with the model: row heights and transforms, both scroll extents, the start
 * row, the mounted rows, keyboard scrolling, and the start, center and end bodies of one view.
 *
 * @see Neo.grid.RowGeometry
 * @see Neo.grid.View
 */

import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridRowGeometryTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Collection         from '../../../../src/collection/Base.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import RecordFactory      from '../../../../src/data/RecordFactory.mjs';
import Row                from '../../../../src/grid/Row.mjs';
import RowGeometry        from '../../../../src/grid/RowGeometry.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

const
    rowHeight = 40,
    // The grid is 400px high, and the header row takes one row height
    viewport  = 360;

/**
 * @param {Number} count
 * @returns {Neo.data.Store}
 */
function createStore(count) {
    return Neo.create(Store, {
        data       : Array.from({length: count}, (item, index) => ({id: index, name: `Row ${index}`, note: `Note ${index}`})),
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'},
                {name: 'note', type: 'String'}
            ]
        }
    })
}

/**
 * A mounted grid, with the layout a browser would deliver applied by hand: the header toolbars pass the
 * column positions to their bodies, and every body gets its viewport.
 * @param {Object} config
 * @returns {Promise<Neo.grid.Container>}
 */
async function createGrid(config) {
    let grid = Neo.create(GridContainer, {
        appName       : 'GridRowGeometryTest',
        bufferRowRange: 2,
        columns       : [
            {dataField: 'id',   text: 'ID',   width: 100},
            {dataField: 'name', text: 'Name', width: 200}
        ],
        height: 400,
        rowHeight,
        width : 600,
        ...config
    });

    await grid.initVnode();
    grid.mounted = true;

    let {headerWrapper} = grid;

    for (let toolbar of [headerWrapper?.headerStart, grid.headerToolbar, headerWrapper?.headerEnd]) {
        toolbar && await toolbar.passSizeToBody()
    }

    grid.view.bodies.forEach(body => {
        body.set({containerWidth: 600})
    });
    grid.view.availableHeight = viewport;

    await grid.timeout(50);

    return grid
}

/**
 * Row heights keyed the way a grid keys them: by the record id its rows render, which is the internal id unless
 * the grid sets `useInternalId: false`
 * @param {Neo.grid.Container} grid
 * @param {Object} heights Heights in px by the record's `id` field
 * @returns {Map}
 */
function heightsOf(grid, heights) {
    return new Map(Object.entries(heights).map(([id, height]) => [grid.view.getRecordId(grid.store.get(Number(id))), height]))
}

/**
 * The height and offset in px a row rendered into its VDOM
 * @param {Neo.grid.Row} row
 * @returns {{height: Number, offset: Number}}
 */
function renderedGeometry(row) {
    let {height, transform} = row.vdom.style;

    return {height: parseFloat(height), offset: parseFloat(/calc\((-?[\d.]+)px/.exec(transform)[1])}
}

/**
 * Every row a body renders sits where the geometry puts its index, at its height without its extra: the extra is
 * room below the row, inside its slot
 * @param {Neo.grid.Body} body
 * @param {Neo.grid.RowGeometry} geometry
 */
function expectRowsOnGeometry(body, geometry) {
    let rows = body.items.filter(row => row.record);

    expect(rows.length).toBeGreaterThan(0);

    rows.forEach(row => {
        expect(renderedGeometry(row), `row ${row.rowIndex}`).toEqual({
            height: geometry.heightAt(row.rowIndex) - geometry.extraHeightAt(row.rowIndex),
            offset: geometry.offsetAt(row.rowIndex)
        })
    })
}

/**
 * Every row that intersects the viewport at the given scroll position is rendered by a pooled row
 * @param {Neo.grid.Body} body
 * @param {Number} scrollTop
 * @param {Neo.grid.RowGeometry} geometry
 */
function expectViewportCovered(body, scrollTop, geometry) {
    let rendered = new Set(body.items.filter(row => row.record).map(row => row.rowIndex)),
        last     = geometry.indexAt(scrollTop + viewport),
        i        = geometry.indexAt(scrollTop);

    for (; i <= last; i++) {
        expect(rendered.has(i), `row ${i} is rendered`).toBe(true)
    }
}

test.describe('Neo.grid.RowGeometry', () => {
    let geometry, store;

    test.beforeEach(() => {
        store    = createStore(5);
        geometry = Neo.create(RowGeometry, {estimate: rowHeight, getRecordId: record => record.id, store})
    });

    test.afterEach(() => {
        geometry.destroy();
        store.destroy()
    });

    test('a row without a known height takes the estimate', () => {
        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 80, 120, 160, 200]);
        expect(geometry.heightAt(3)).toBe(40);
        expect(geometry.minHeight).toBe(40);
        expect(geometry.totalHeight).toBe(200)
    });

    test('a known height moves every later row, and only a real change reports true', () => {
        expect(geometry.setHeights(new Map([[1, 100], [3, 10]]))).toBe(true);

        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 140, 180, 190, 230]);
        expect(geometry.heightAt(1)).toBe(100);
        expect(geometry.heightAt(3)).toBe(10);
        expect(geometry.minHeight).toBe(10);
        expect(geometry.totalHeight).toBe(230);

        expect(geometry.setHeights(new Map([[1, 100]]))).toBe(false)
    });

    test('the measured mean counts known records once and never substitutes for their heights', () => {
        expect(geometry.measuredMean).toBe(null);

        geometry.setHeights(new Map([[1, 100], [3, 60]]));
        expect(geometry.measuredMean).toBe(80);
        geometry.estimate = geometry.measuredMean;
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([80, 100, 80, 60, 80]);

        geometry.setHeights(new Map([[1, 100]]));
        expect(geometry.measuredMean).toBe(80);
        geometry.setHeights(new Map([[1, 120]]));
        expect(geometry.measuredMean).toBe(90);

        geometry.clearHeights();
        expect(geometry.measuredMean).toBe(null)
    });

    test('a replacement store starts a new measured mean', () => {
        let replacement = createStore(5);

        geometry.setHeights(new Map([[1, 100]]));
        geometry.store = replacement;
        expect(geometry.measuredMean).toBe(null);
        geometry.setHeights(new Map([[1, 60]]));
        expect(geometry.measuredMean).toBe(60);
        replacement.destroy()
    });

    test('an offset maps back to the row that covers it', () => {
        geometry.setHeights(new Map([[1, 100], [3, 10]]));

        // offsets: 0, 40, 140, 180, 190 | total 230
        expect([-5, 0, 39.9, 40, 139, 140, 185, 190, 229, 230, 10000].map(offset => geometry.indexAt(offset)))
            .toEqual([0, 0, 0, 1, 1, 2, 3, 4, 4, 4, 4]);

        store.filters = [{property: 'id', operator: '<', value: 0}];

        expect(geometry.count).toBe(0);
        expect(geometry.indexAt(50)).toBe(0);
        expect(geometry.totalHeight).toBe(0)
    });

    test('a later height batch only sums the offsets again, without a full pass', () => {
        let fullPasses = 0;

        // The first batch runs the full pass that resolves the record ids
        geometry.setHeights(new Map([[1, 100]]));
        expect(geometry.totalHeight).toBe(260);

        geometry.rebuild = function() {
            fullPasses++;
            return RowGeometry.prototype.rebuild.call(this)
        };

        expect(geometry.setHeights(new Map([[3, 10], [4, 55]]))).toBe(true);
        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 140, 180, 190, 245]);
        expect(geometry.minHeight).toBe(10);
        expect(fullPasses).toBe(0)
    });

    test('a height set while its record is filtered out applies once the record returns', () => {
        geometry.totalHeight;
        store.filters = [{property: 'id', operator: '<', value: 3}];

        geometry.setHeights(new Map([[1, 100], [4, 70]]));
        expect(geometry.totalHeight).toBe(180);

        store.filters = [];
        expect(geometry.heightAt(4)).toBe(70);
        expect(geometry.totalHeight).toBe(290)
    });

    test('a lazy store keeps its records raw through a full pass and an extra read', () => {
        let lazy = Neo.create(Store, {
                autoInitRecords: false,
                data           : Array.from({length: 50}, (item, index) => ({id: index, name: `Row ${index}`})),
                keyProperty    : 'id'
            }),
            other = Neo.create(RowGeometry, {estimate: rowHeight, getRecordId: record => lazy.getKey(record), store: lazy});

        other.setHeights(new Map([[7, 90]]));
        other.setExtraHeights(new Map([[9, 30]]));

        expect(other.offsetAt(8)).toBe(7 * 40 + 90);
        expect(other.extraHeightAt(9)).toBe(30);
        // getAt() hydrates the record it reads: the full pass and the extra read both read `items`
        expect(lazy.items.filter(item => RecordFactory.isRecord(item))).toEqual([]);

        other.destroy();
        lazy.destroy()
    });

    test('a new store starts from the estimate, also where its record ids repeat the old store\'s', () => {
        // The same ids 0-4, naming other records
        let other = createStore(5);

        geometry.setHeights(new Map([[1, 100], [3, 10]]));
        expect(geometry.totalHeight).toBe(230);

        geometry.store = other;

        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 80, 120, 160, 200]);
        expect(geometry.heightAt(1)).toBe(40);
        expect(geometry.totalHeight).toBe(200);

        // Heights set for the new store apply as before
        geometry.setHeights(new Map([[1, 70]]));
        expect(geometry.heightAt(1)).toBe(70);

        geometry.store = store;
        other.destroy()
    });

    test('heights follow their records through a sort and a filter', () => {
        geometry.setHeights(new Map([[1, 100], [3, 10]]));

        store.sort({direction: 'DESC', property: 'id'});

        // ids 4, 3, 2, 1, 0
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 10, 40, 100, 40]);
        expect(geometry.offsetAt(4)).toBe(190);
        expect(geometry.totalHeight).toBe(230);

        store.filters = [{property: 'id', operator: '<', value: 3}];

        // ids 2, 1, 0
        expect([0, 1, 2].map(index => geometry.heightAt(index))).toEqual([40, 100, 40]);
        expect(geometry.totalHeight).toBe(180)
    });

    test('an extra height adds to its row and leaves the measured mean alone', () => {
        geometry.setHeights(new Map([[1, 32], [2, 32]]));

        expect(geometry.setExtraHeights(new Map([[1, 300]]))).toBe(true);
        expect(geometry.measuredMean).toBe(32);
        expect(geometry.hasHeight(1)).toBe(true);
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 332, 32, 40, 40]);
        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 372, 404, 444, 484]);
        expect(geometry.totalHeight).toBe(484);

        // A measured height under an extra changes only the measured part
        geometry.setHeights(new Map([[1, 50]]));
        expect(geometry.heightAt(1)).toBe(350);
        expect(geometry.measuredMean).toBe(41);

        expect(geometry.setExtraHeights(new Map([[1, 300]]))).toBe(false);

        // 0 and null both remove an extra, and removing one restores the offsets
        expect(geometry.setExtraHeights(new Map([[1, 0]]))).toBe(true);
        expect(geometry.heightAt(1)).toBe(50);
        expect(geometry.totalHeight).toBe(202);

        geometry.setExtraHeights(new Map([[2, 100]]));
        expect(geometry.totalHeight).toBe(302);
        expect(geometry.setExtraHeights(new Map([[2, null]]))).toBe(true);
        expect(geometry.totalHeight).toBe(202);
        expect(geometry.setExtraHeights(new Map([[2, null]]))).toBe(false)
    });

    test('an extra height on a row without a known height adds to the estimate', () => {
        expect(geometry.setExtraHeights(new Map([[2, 100]]))).toBe(true);

        expect(geometry.measuredMean).toBe(null);
        expect(geometry.hasHeight(2)).toBe(false);
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 40, 140, 40, 40]);
        expect(geometry.totalHeight).toBe(300);

        geometry.estimate = 50;
        expect(geometry.heightAt(2)).toBe(150);
        expect(geometry.totalHeight).toBe(350)
    });

    test('a later extra height batch only sums the offsets again, without a full pass', () => {
        let fullPasses = 0;

        geometry.setHeights(new Map([[1, 100]]));
        expect(geometry.totalHeight).toBe(260);

        geometry.rebuild = function() {
            fullPasses++;
            return RowGeometry.prototype.rebuild.call(this)
        };

        expect(geometry.setExtraHeights(new Map([[3, 200]]))).toBe(true);
        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 140, 180, 420, 460]);
        expect(fullPasses).toBe(0)
    });

    test('clearing the known heights keeps the extra heights', () => {
        geometry.setHeights(new Map([[1, 32], [2, 32]]));
        geometry.setExtraHeights(new Map([[1, 300]]));

        geometry.clearHeights();

        expect(geometry.measuredMean).toBe(null);
        expect(geometry.hasHeight(1)).toBe(false);
        expect([0, 1, 2].map(index => geometry.heightAt(index))).toEqual([40, 340, 40]);
        expect(geometry.totalHeight).toBe(500)
    });

    test('extra heights follow their records through a sort and a filter, and a new store starts without any', () => {
        let other = createStore(5);

        geometry.setHeights(new Map([[3, 10]]));
        geometry.setExtraHeights(new Map([[1, 100], [3, 20]]));

        store.sort({direction: 'DESC', property: 'id'});

        // ids 4, 3, 2, 1, 0
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 30, 40, 140, 40]);
        expect(geometry.totalHeight).toBe(290);

        store.filters = [{property: 'id', operator: '<', value: 3}];

        // ids 2, 1, 0
        expect([0, 1, 2].map(index => geometry.heightAt(index))).toEqual([40, 140, 40]);

        // An extra set while its record is filtered out applies once the record returns
        geometry.setExtraHeights(new Map([[4, 60]]));
        expect(geometry.totalHeight).toBe(220);
        store.filters = [];
        expect(geometry.heightAt(0)).toBe(100);

        // The same ids 0-4, naming other records
        geometry.store = other;
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 40, 40, 40, 40]);
        expect(geometry.totalHeight).toBe(200);

        geometry.store = store;
        other.destroy()
    });

    test('the extra of a row reads by its index and follows its record', () => {
        geometry.setExtraHeights(new Map([[1, 100], [3, 20]]));

        expect([-1, 0, 1, 2, 3, 4, 5].map(index => geometry.extraHeightAt(index))).toEqual([0, 0, 100, 0, 20, 0, 0]);

        store.sort({direction: 'DESC', property: 'id'});

        // ids 4, 3, 2, 1, 0
        expect([0, 1, 2, 3, 4].map(index => geometry.extraHeightAt(index))).toEqual([0, 20, 0, 100, 0]);

        store.filters = [{property: 'id', operator: '<', value: 3}];

        // ids 2, 1, 0
        expect([0, 1, 2].map(index => geometry.extraHeightAt(index))).toEqual([0, 100, 0])
    });

    test('a re-keyed record carries its known and extra heights to its new key, leaving other rows untouched', () => {
        geometry.setHeights(new Map([[1, 100]]));
        geometry.setExtraHeights(new Map([[1, 30]]));
        expect(geometry.totalHeight).toBe(290);

        store.updateKey(store.get(1), 9);

        expect(geometry.hasHeight(1)).toBe(false);
        expect(geometry.hasHeight(9)).toBe(true);
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([40, 130, 40, 40, 40]);
        expect(geometry.extraHeightAt(1)).toBe(30);
        expect(geometry.totalHeight).toBe(290);

        // A later measurement under the new key lands on the same row, offsets still agree
        geometry.setHeights(new Map([[9, 70]]));
        expect([0, 1, 2, 3, 4, 5].map(index => geometry.offsetAt(index))).toEqual([0, 40, 140, 180, 220, 260]);
        expect(geometry.measuredMean).toBe(70)
    });

    test('a re-keyed record with no known height only moves its resolved index', () => {
        geometry.setHeights(new Map([[0, 80]]));
        expect(geometry.totalHeight).toBe(240);

        store.updateKey(store.get(4), 8);

        expect(geometry.hasHeight(4)).toBe(false);
        expect(geometry.hasHeight(8)).toBe(false);
        expect([0, 1, 2, 3, 4].map(index => geometry.heightAt(index))).toEqual([80, 40, 40, 40, 40]);

        geometry.setHeights(new Map([[8, 120]]));
        expect(geometry.heightAt(4)).toBe(120);
        expect(geometry.totalHeight).toBe(320)
    });

    test('a store listener bound before the geometry already reads the new order', () => {
        let reads = [],
            other = createStore(3),
            later;

        // A grid body binds its store long before a view creates the geometry, and re-renders on the load
        // the store fires for a sort
        other.on('load', () => {later && reads.push(later.heightAt(0))});

        later = Neo.create(RowGeometry, {estimate: rowHeight, getRecordId: record => record.id, store: other});
        later.setHeights(new Map([[2, 90]]));
        later.totalHeight; // the offsets are built for the initial order

        other.sort({direction: 'DESC', property: 'id'});

        expect(reads).toEqual([90]);

        later.destroy();
        other.destroy()
    })
});

test('Neo.grid.RowGeometry follows a plain Collection through order changes and replacement', () => {
    const collection = Neo.create(Collection, {
            keyProperty: 'key',
            items      : [{key: 'a', rank: 3}, {key: 'b', rank: 1}, {key: 'c', rank: 2}]
        }),
        replacement = Neo.create(Collection, {keyProperty: 'key', items: [{key: 'a'}, {key: 'f'}]}),
        geometry = Neo.create(RowGeometry, {
            estimate   : rowHeight,
            getRecordId: record => record.key,
            store      : collection
        });

    try {
        geometry.setHeights(new Map([['a', 80], ['c', 20]]));
        expect([0, 1, 2, 3].map(index => geometry.offsetAt(index))).toEqual([0, 80, 120, 140]);
        expect(geometry.totalHeight).toBe(140);
        expect([79, 80, 120, 140].map(offset => geometry.indexAt(offset))).toEqual([0, 1, 2, 2]);

        collection.splice(1, 1, [{key: 'd', rank: 4}, {key: 'e', rank: 0}]);
        expect(collection.items.map(record => record.key)).toEqual(['a', 'd', 'e', 'c']);
        expect([0, 1, 2, 3, 4].map(index => geometry.offsetAt(index))).toEqual([0, 80, 120, 160, 180]);
        expect(geometry.totalHeight).toBe(180);
        expect([79, 80, 120, 160, 180].map(offset => geometry.indexAt(offset))).toEqual([0, 1, 2, 3, 3]);

        collection.sorters = [{property: 'rank', direction: 'ASC'}];
        expect(collection.items.map(record => record.key)).toEqual(['e', 'c', 'a', 'd']);
        expect([0, 1, 2, 3, 4].map(index => geometry.offsetAt(index))).toEqual([0, 40, 60, 140, 180]);
        expect(geometry.totalHeight).toBe(180);
        expect([39, 40, 60, 140].map(offset => geometry.indexAt(offset))).toEqual([0, 1, 2, 3]);

        collection.filters = [{property: 'rank', operator: '<', value: 3}];
        expect(collection.items.map(record => record.key)).toEqual(['e', 'c']);
        expect([0, 1, 2].map(index => geometry.offsetAt(index))).toEqual([0, 40, 60]);
        expect(geometry.totalHeight).toBe(60);
        expect([39, 40, 60].map(offset => geometry.indexAt(offset))).toEqual([0, 1, 1]);
        expect(geometry.hasHeight('a')).toBe(true);

        collection.clearFilters();
        expect(collection.items.map(record => record.key)).toEqual(['e', 'c', 'a', 'd']);
        expect([0, 1, 2, 3, 4].map(index => geometry.offsetAt(index))).toEqual([0, 40, 60, 140, 180]);
        expect(geometry.totalHeight).toBe(180);
        expect([40, 60, 140].map(offset => geometry.indexAt(offset))).toEqual([1, 2, 3]);

        geometry.store = replacement;
        expect(geometry.hasHeight('a')).toBe(false);
        expect(geometry.measuredMean).toBe(null);
        expect([0, 1, 2].map(index => geometry.offsetAt(index))).toEqual([0, 40, 80]);
        expect(geometry.totalHeight).toBe(80);
        expect([39, 40, 80].map(offset => geometry.indexAt(offset))).toEqual([0, 1, 1]);

        geometry.setHeights(new Map([['a', 90]]));
        expect(geometry.totalHeight).toBe(130);
        geometry.store = null;
        expect(geometry.count).toBe(0);
        expect(geometry.hasHeight('a')).toBe(false);
        expect(geometry.offsetAt(0)).toBe(0);
        expect(geometry.totalHeight).toBe(0);
        expect(geometry.indexAt(40)).toBe(0)
    } finally {
        geometry.destroy();
        collection.destroy();
        replacement.destroy()
    }
});

test.describe('Grid content-sized rows', () => {
    let grid, store;

    test.beforeEach(async () => {
        store = createStore(200);
        grid  = await createGrid({contentSizedRows: true, store})
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid?.destroy();
        store?.destroy()
    });

    test('without contentSizedRows the grid keeps index × rowHeight', async () => {
        let fixed = await createGrid({store});

        expect(fixed.view.rowGeometry).toBeNull();
        expect(fixed.body.rowGeometry).toBeNull();
        expect(fixed.verticalScrollbar.rowGeometry).toBeNull();
        expect(fixed.view.setRowHeights(new Map([[0, 100]]))).toBe(false);
        expect(fixed.view.setRowExtraHeights(new Map([[0, 100]]))).toBe(false);

        expect(fixed.view.availableRows).toBe(Math.ceil(viewport / rowHeight) - 1);
        expect(fixed.body.vdom.height).toBe(`${(store.count + 1) * rowHeight}px`);
        // The rows alone, without the extent's extra row: where a header drag's proxy ends
        expect(fixed.view.getContentHeight()).toBe(store.count * rowHeight);

        fixed.body.items.filter(row => row.record).forEach(row => {
            expect(renderedGeometry(row)).toEqual({height: rowHeight, offset: row.rowIndex * rowHeight})
        });

        await fixed.timeout(20);
        fixed.destroy()
    });

    test('synthetic heights drive the row transforms, both extents and the start row', async () => {
        let {body, verticalScrollbar, view} = grid,
            geometry                        = view.rowGeometry,
            scrollTop;

        expect(body.rowGeometry).toBe(geometry);
        expect(verticalScrollbar.rowGeometry).toBe(geometry);

        expect(view.setRowHeights(heightsOf(grid, {0: 100, 3: 20, 7: 75}))).toBe(true);
        await view.promiseUpdate();

        expect([0, 3, 7].map(index => geometry.heightAt(index))).toEqual([100, 20, 75]);
        expectRowsOnGeometry(body, geometry);

        // One extra estimated row below the last one, as the fixed-height extent keeps one extra row
        expect(body.vdom.height).toBe(`${geometry.totalHeight + rowHeight}px`);
        expect(view.getContentHeight()).toBe(geometry.totalHeight);
        expect(verticalScrollbar.vdom.cn[0].height).toBe(body.vdom.height);

        scrollTop = geometry.offsetAt(7) + 10;
        view.syncBodies(scrollTop);
        await view.promiseUpdate();

        expect(view.startIndex).toBe(7);
        expect(view.visibleRows).toEqual([7, geometry.indexAt(scrollTop + viewport)]);
        expectRowsOnGeometry(body, geometry)
    });

    test('a tall row scrolled mostly out of view leaves no row of the viewport unrendered', async () => {
        let {body, view} = grid,
            geometry     = view.rowGeometry,
            scrollTop;

        view.setRowHeights(heightsOf(grid, {10: 600}));
        expect(geometry.heightAt(10)).toBe(600);

        // 50px of the tall row stay visible, and short rows fill the other 310px
        scrollTop = geometry.offsetAt(11) - 50;
        view.syncBodies(scrollTop);
        await view.promiseUpdate();

        expect(view.startIndex).toBe(10);
        expectViewportCovered(body, scrollTop, geometry);
        expectRowsOnGeometry(body, geometry)
    });

    test('the row pool holds every row a viewport of the shortest rows can show', async () => {
        let {body, view} = grid,
            geometry     = view.rowGeometry;

        // 40px rows cut at both edges, so 10 rows intersect the 360px viewport: at the top, mid-list, and one row
        // further, where the start row has to follow at once for the mounted rows to stay within the pool
        for (let scrollTop of [20, geometry.offsetAt(100) + 20, geometry.offsetAt(101) + 20]) {
            view.syncBodies(scrollTop);
            await view.promiseUpdate();

            expect(view.mountedRows[1] - view.mountedRows[0]).toBeLessThanOrEqual(body.items.length);
            expect(view.startIndex).toBe(geometry.indexAt(scrollTop));
            expectViewportCovered(body, scrollTop, geometry)
        }

        expect(view.availableRows).toBe(Math.ceil(viewport / geometry.minHeight))
    });

    test('revealing a row without stepping uses the nearest viewport edge', () => {
        let calls = [],
            stub  = {
                availableHeight  : 360,
                availableRows    : 9,
                mountedRows      : [0, 40],
                rowHeight        : 40,
                scrollRowIntoView: (index, edge) => calls.push([index, edge]),
                scrollToOffset   : offset => calls.push(offset),
                store            : {count: 100},
                visibleRows      : [10, 19]
            },
            scroll = (index, step) => grid.view.scrollByRows.call(stub, index, step);

        scroll(0, 0);
        scroll(12, 0);
        scroll(20, 0);
        expect(calls).toEqual([0, 480]);

        calls.length = 0;
        stub.rowGeometry = grid.view.rowGeometry;
        scroll(2, 0);
        scroll(12, 0);
        scroll(20, 0);
        expect(calls).toEqual([[2, 'top'], [20, 'bottom']]);

        calls.length = 0;
        scroll(0, -1);
        scroll(99, 1);
        expect(calls).toEqual([[99, 'bottom'], [0, 'top']]);

        calls.length = 0;
        stub.store.count = 0;
        scroll(0, 1);
        scroll(0, -1);
        expect(calls).toEqual([])
    });

    test('scrollByRows scrolls through the offsets and reaches the final row fully visible', async () => {
        let {body, view} = grid,
            geometry     = view.rowGeometry,
            count        = store.count,
            target;

        view.setRowHeights(heightsOf(grid, {5: 120, 30: 500, [count - 1]: 90}));
        await view.promiseUpdate();

        // Down: the row the viewport bottom cuts brings its bottom to the viewport bottom. Rows 0-4 and 6
        // take 40px and row 5 takes 120px, so row 7 starts at the 360px edge.
        target = view.visibleRows[1];
        expect(target).toBe(7);

        view.scrollByRows(target - 1, 1);
        expect(view.scrollTop).toBe(geometry.offsetAt(target + 1) - viewport);

        // Down onto a row taller than the viewport: its top shows
        view.scrollByRows(29, 1);
        expect(view.scrollTop).toBe(geometry.offsetAt(30));

        // Up: the row above the visible rows brings its top to the viewport top
        view.syncBodies(geometry.offsetAt(50));
        await view.promiseUpdate();

        view.scrollByRows(50, -1);
        expect(view.scrollTop).toBe(geometry.offsetAt(49));

        // The final row: fully visible, and the extent lets the view scroll that far
        view.scrollByRows(count - 2, 1);

        expect(geometry.heightAt(count - 1)).toBe(90);
        expect(view.scrollTop).toBe(geometry.totalHeight - viewport);
        expect(geometry.offsetAt(count - 1)).toBeGreaterThanOrEqual(view.scrollTop);
        expect(parseFloat(body.vdom.height) - viewport).toBeGreaterThanOrEqual(view.scrollTop)
    });

    test('a page key moves by the rows one view height holds, and by one past a row taller than that', async () => {
        let {view}   = grid,
            geometry = view.rowGeometry,
            {count}  = store,
            fits     = (from, to) => geometry.offsetAt(to) - geometry.offsetAt(from) <= viewport,
            index, step;

        view.setRowHeights(heightsOf(grid, {5: 120, 12: 75, 30: 500}));
        await view.promiseUpdate();

        for (index of [0, 3, 11, 40, count - 3]) {
            step = view.getPageStep(index, 1);

            // The rows after this one, up to the target, fit. One more would not, unless it is the last
            expect(fits(index + 1, index + step + 1), `down from ${index}`).toBe(true);
            expect(index + step === count - 1 || !fits(index + 1, index + step + 2), `down from ${index}, one more`).toBe(true)
        }

        for (index of [count - 1, 40, 14, 2]) {
            step = view.getPageStep(index, -1);

            expect(fits(index + step, index), `up from ${index}`).toBe(true);
            expect(index + step === 0 || !fits(index + step - 1, index), `up from ${index}, one more`).toBe(true)
        }

        expect(view.getPageStep(29, 1),   'onto the tall row').toBe(1);
        expect(view.getPageStep(31, -1), 'back onto it').toBe(-1)
    });

    test('the start, center and end bodies of a view share each row height, and none renders the extra', async () => {
        let locked = await createGrid({
                columns         : [
                    {dataField: 'id',   locked: 'start', text: 'ID',   width: 100},
                    {dataField: 'name',                  text: 'Name', width: 200},
                    {dataField: 'note', locked: 'end',   text: 'Note', width: 100}
                ],
                contentSizedRows: true,
                store
            }),
            {view}   = locked,
            geometry = view.rowGeometry;

        expect(view.bodies.length).toBe(3);

        view.setRowHeights(heightsOf(locked, {1: 90, 4: 15}));
        view.setRowExtraHeights(heightsOf(locked, {1: 50}));
        await view.promiseUpdate();

        expect(geometry.heightAt(1)).toBe(140);

        view.bodies.forEach(body => {
            expect(body.rowGeometry).toBe(geometry);
            expect(renderedGeometry(body.items.find(row => row.rowIndex === 1)).height).toBe(90);
            expectRowsOnGeometry(body, geometry)
        });

        await locked.timeout(20);
        locked.destroy()
    });

    test('a store replaced on the grid starts from the estimate, also with natural record ids', async () => {
        let natural      = await createGrid({contentSizedRows: true, store, useInternalId: false}),
            other        = createStore(200),
            {body, view} = natural;

        view.setRowHeights(heightsOf(natural, {7: 120}));
        await view.promiseUpdate();
        expect(view.rowGeometry.heightAt(7)).toBe(120);

        // The new store holds other records under the same ids, and its data arrives
        natural.store = other;
        other.fire('load', {items: other.items});
        await natural.timeout(50);

        expect(view.rowGeometry.heightAt(7)).toBe(rowHeight);
        expect(body.vdom.height).toBe(`${(other.count + 1) * rowHeight}px`);

        body.items.filter(row => row.record).forEach(row => {
            expect(renderedGeometry(row), `row ${row.rowIndex}`).toEqual({height: rowHeight, offset: row.rowIndex * rowHeight})
        });

        await natural.timeout(20);
        natural.destroy();
        other.destroy()
    });

    test('two grids at different widths on one store keep independent geometries', async () => {
        let other = await createGrid({contentSizedRows: true, store, width: 300});

        grid.view.setRowHeights(heightsOf(grid, {3: 100}));
        other.view.setRowHeights(heightsOf(other, {3: 60}));
        await grid.view.promiseUpdate();
        await other.view.promiseUpdate();

        expect(other.view.rowGeometry).not.toBe(grid.view.rowGeometry);
        expect(grid.view.rowGeometry.heightAt(3)).toBe(100);
        expect(other.view.rowGeometry.heightAt(3)).toBe(60);

        expectRowsOnGeometry(grid.body, grid.view.rowGeometry);
        expectRowsOnGeometry(other.body, other.view.rowGeometry);

        await other.timeout(20);
        other.destroy()
    });

    test('a sort or a filter re-renders the rows on the offsets of the new order', async () => {
        let {body, verticalScrollbar, view} = grid,
            geometry                        = view.rowGeometry;

        view.setRowHeights(heightsOf(grid, {0: 100, 1: 20, 2: 75}));
        await view.promiseUpdate();

        expect(geometry.heightAt(0)).toBe(100);

        store.sort({direction: 'DESC', property: 'id'});
        await grid.timeout(50);

        // The heights travel with their records: id 0 is the last row now
        expect(geometry.heightAt(store.count - 1)).toBe(100);
        expectRowsOnGeometry(body, geometry);

        store.filters = [{property: 'id', operator: '<', value: 3}];
        await grid.timeout(50);

        // ids 2, 1, 0
        expect(store.count).toBe(3);
        expectRowsOnGeometry(body, geometry);
        expect(body.vdom.height).toBe(`${75 + 20 + 100 + rowHeight}px`);
        expect(verticalScrollbar.vdom.cn[0].height).toBe(body.vdom.height)
    });

    test('a row renders at its height without the extra, which stays room below it in its slot', async () => {
        let {body, view} = grid,
            geometry     = view.rowGeometry,
            rowAt        = index => body.items.find(row => row.rowIndex === index);

        view.setRowHeights(heightsOf(grid, {0: 32}));
        view.setRowExtraHeights(heightsOf(grid, {0: 300}));
        await view.promiseUpdate();

        expect(renderedGeometry(rowAt(0))).toEqual({height: 32, offset: 0});
        expect(renderedGeometry(rowAt(1))).toEqual({height: rowHeight, offset: 332});
        expect(geometry.heightAt(0)).toBe(332);
        expectRowsOnGeometry(body, geometry)
    });

    test('a row stays current while only its extra changes, and the rows below it move', async () => {
        let {body, view} = grid,
            geometry     = view.rowGeometry,
            rowAt        = index => body.items.find(row => row.rowIndex === index);

        view.setRowHeights(heightsOf(grid, {0: 32}));
        view.setRowExtraHeights(heightsOf(grid, {0: 300}));
        await view.promiseUpdate();

        expect([0, 1].map(index => rowAt(index).hasStaleGeometry())).toEqual([false, false]);

        // Straight on the geometry, so no render catches up: the row keeps its own height and offset
        geometry.setExtraHeights(heightsOf(grid, {0: 200}));
        expect([0, 1].map(index => rowAt(index).hasStaleGeometry())).toEqual([false, true]);

        // The measured height is the row's own
        geometry.setHeights(heightsOf(grid, {0: 50}));
        expect(rowAt(0).hasStaleGeometry()).toBe(true)
    });

    test('a height change moves the rows without re-rendering their cells', async () => {
        let {body, view} = grid,
            original     = Row.prototype.applyRendererOutput,
            renders      = 0;

        Row.prototype.applyRendererOutput = function(...args) {
            renders++;
            return original.apply(this, args)
        };

        try {
            view.setRowHeights(heightsOf(grid, {0: 100}));
            await view.promiseUpdate()
        } finally {
            Row.prototype.applyRendererOutput = original
        }

        expect(renders).toBe(0);
        expect(renderedGeometry(body.items.find(row => row.rowIndex === 1)).offset).toBe(100);
        expectRowsOnGeometry(body, view.rowGeometry)
    });

    test('switching the mode at runtime re-renders every row in the other geometry', async () => {
        let {body, verticalScrollbar, view} = grid;

        view.setRowHeights(heightsOf(grid, {0: 100}));
        await view.promiseUpdate();

        expect(renderedGeometry(body.items.find(row => row.rowIndex === 1)).offset).toBe(100);

        grid.contentSizedRows = false;
        await view.promiseUpdate();

        expect(view.rowGeometry).toBeNull();
        expect(verticalScrollbar.rowGeometry).toBeNull();
        expect(body.vdom.height).toBe(`${(store.count + 1) * rowHeight}px`);

        body.items.filter(row => row.record).forEach(row => {
            expect(renderedGeometry(row)).toEqual({height: rowHeight, offset: row.rowIndex * rowHeight})
        });

        grid.contentSizedRows = true;
        await view.promiseUpdate();

        expect(verticalScrollbar.rowGeometry).toBe(view.rowGeometry);
        expectRowsOnGeometry(body, view.rowGeometry)
    });

    test('rowHeight stays the estimate for every row without a known height', async () => {
        let {body, verticalScrollbar, view} = grid,
            geometry                        = view.rowGeometry;

        view.setRowHeights(heightsOf(grid, {0: 100}));
        grid.rowHeight = 50;
        await view.promiseUpdate();

        expect(geometry.estimate).toBe(50);
        expect(geometry.heightAt(0)).toBe(100);
        expect(geometry.heightAt(1)).toBe(50);
        expect(body.vdom.height).toBe(`${geometry.totalHeight + 50}px`);
        expect(verticalScrollbar.vdom.cn[0].height).toBe(body.vdom.height);
        expectRowsOnGeometry(body, geometry)
    });

    test('content-sized grid with useInternalId: false follows updateKey without double counting', async () => {
        grid.destroy();

        const keyStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [
                {id: 'temp-1', name: 'Row 1'},
                {id: 'temp-2', name: 'Row 2'}
            ]
        });

        grid = await createGrid({
            contentSizedRows: true,
            store           : keyStore,
            useInternalId   : false
        });

        let {body, view} = grid,
            geometry     = view.rowGeometry;

        view.setRowHeights(new Map([['temp-1', 60], ['temp-2', 120]]));
        await view.promiseUpdate();

        keyStore.updateKey(keyStore.get('temp-1'), 'srv-1');
        keyStore.updateKey(keyStore.get('temp-2'), 'srv-2');
        await view.promiseUpdate();

        expect(geometry.hasHeight('temp-1')).toBe(false);
        expect(geometry.hasHeight('temp-2')).toBe(false);
        expect(geometry.heightAt(0)).toBe(60);
        expect(geometry.heightAt(1)).toBe(120);

        view.setRowHeights(new Map([['srv-2', 150]]));
        keyStore.add({id: 'srv-3', name: 'Row 3'});
        await view.promiseUpdate();

        expect(geometry.heightAt(0)).toBe(60);
        expect(geometry.heightAt(1)).toBe(150);
        expect(geometry.heightAt(2)).toBe(40);
        expect(geometry.measuredMean).toBe(105);

        // AC-4 control: default useInternalId: true grid keeps heights intact across updateKey.
        grid.destroy();

        const defaultStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [
                {id: 'temp-1', name: 'Row 1'},
                {id: 'temp-2', name: 'Row 2'}
            ]
        });

        grid = await createGrid({
            contentSizedRows: true,
            store           : defaultStore
        });

        let defaultView = grid.view,
            defaultGeom = defaultView.rowGeometry,
            id1         = defaultStore.getInternalId(defaultStore.get('temp-1')),
            id2         = defaultStore.getInternalId(defaultStore.get('temp-2'));

        defaultView.setRowHeights(new Map([[id1, 60], [id2, 120]]));
        await defaultView.promiseUpdate();

        defaultStore.updateKey(defaultStore.get('temp-1'), 'srv-1');
        defaultStore.updateKey(defaultStore.get('temp-2'), 'srv-2');
        await defaultView.promiseUpdate();

        expect(defaultGeom.heightAt(0)).toBe(60);
        expect(defaultGeom.heightAt(1)).toBe(120);
        expect(defaultGeom.measuredMean).toBe(90)
    })
});
