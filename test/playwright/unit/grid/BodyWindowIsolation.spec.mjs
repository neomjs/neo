/**
 * @file test/playwright/unit/grid/BodyWindowIsolation.spec.mjs
 * @summary Each Neo.grid.Body owns its virtualization windows, so one grid cannot resize another's.
 *
 * `mountedRows`, `visibleRows` and `visibleColumns` are declared in `static config` as array
 * literals, and the two window calculators write through them BY INDEX rather than reassigning
 * (`me.mountedRows[0] = …` — "update the array inline"). A non-reactive config holding an array
 * hands every instance the same object, so before the fix every grid body on a page shared one
 * window and the last body to measure decided what all the others believed was mounted.
 *
 * Nothing reports that. `onStoreRecordChange()` and `getRow()` both treat an index outside the
 * window as "nothing to do" — no row update, no warning — so on a page with two grids, a record
 * change beyond the borrowed window reaches the store and never reaches the DOM. The store stays
 * correct, which is what makes it hard to see: only the paint is missing.
 *
 * Observed on a page holding a tall grid and a short one, where the short grid clamped the tall
 * grid to six mounted rows and every row below the sixth stopped repainting.
 *
 * @see Neo.grid.Body
 * @see https://github.com/neomjs/neo/issues/18198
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
        name             : 'GridBodyWindowIsolationTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GridBody       from '../../../../src/grid/Body.mjs';
import GridView       from '../../../../src/grid/View.mjs';
import Store          from '../../../../src/data/Store.mjs';

/**
 * A view and body pair with just enough state for the row and column window calculators.
 * @param {Object} config
 * @returns {{body: Neo.grid.Body, store: Neo.data.Store, view: Neo.grid.View}}
 */
const createPair = config => {
    const store = Neo.create(Store, {
        data: Array.from({length: 500}, (_, i) => ({id: i + 1, name: 'row ' + (i + 1)}))
    });
    const view = Neo.create(GridView, {
        appName       : 'GridBodyWindowIsolationTest',
        gridContainer : {store},
        selectionModel: null,
        ...config
    });
    const body = Neo.create(GridBody, {
        appName      : 'GridBodyWindowIsolationTest',
        gridContainer: {view}
    });

    return {body, store, view}
};

test.describe('Neo.grid.View / Body — one grid cannot resize another grid\'s window (#18198)', () => {
    let feed, scale;

    test.beforeEach(() => {
        // Deliberately unequal geometries, mirroring the Workstation: a tall grid and a short one.
        // Equal geometries would produce equal windows and the arm would pass while sharing.
        scale = createPair({availableRows: 7, bufferRowRange: 10, startIndex: 0});
        feed  = createPair({availableRows: 1, bufferRowRange: 2,  startIndex: 0})
    });

    test.afterEach(() => {
        scale?.body?.destroy?.();
        scale?.view?.destroy?.();
        scale?.store?.destroy?.();
        feed?.body?.destroy?.();
        feed?.view?.destroy?.();
        feed?.store?.destroy?.()
    });

    test('two views and bodies do not share the array objects their windows are written through', () => {
        // Identity, asserted directly. The inline writes mean sharing the object IS the defect —
        // every behavioural symptom below is downstream of this one fact.
        expect(scale.view.mountedRows,    'mountedRows is per instance').not.toBe(feed.view.mountedRows);
        expect(scale.view.visibleRows,    'visibleRows is per instance').not.toBe(feed.view.visibleRows);
        expect(scale.body.visibleColumns, 'visibleColumns is per instance').not.toBe(feed.body.visibleColumns)
    });

    test('recomputing the tall grid\'s window leaves the short grid\'s window untouched', () => {
        feed.view.updateMountedAndVisibleRows();

        const feedWindow  = [...feed.view.mountedRows],
              feedVisible = [...feed.view.visibleRows];

        // The short grid's own geometry can only ever produce a 5-row window
        // (availableRows 1 + 2 * bufferRowRange 2). Stating it makes the arm non-vacuous: if the
        // calculator ever stops running, the assertions below would compare two untouched
        // defaults and pass without measuring anything.
        expect(feedWindow, 'the short grid measured its own geometry').toEqual([0, 5]);

        scale.view.updateMountedAndVisibleRows();

        // The tall grid reaches a window the short one cannot produce: availableRows 7 puts the
        // visible end at 7, and bufferRowRange 10 extends the mounted end to 27.
        expect(scale.view.mountedRows, 'the tall grid measured its own geometry').toEqual([0, 27]);
        expect(scale.view.visibleRows, 'and its own visible range').toEqual([0, 7]);

        // The point of the file: measuring one grid must not move the other.
        expect(feed.view.mountedRows, 'the short grid keeps its window').toEqual(feedWindow);
        expect(feed.view.visibleRows, 'and its visible range').toEqual(feedVisible)
    });

    test('the order the grids measure in does not decide what either believes is mounted', () => {
        // The defect was order-dependent, so asserting one order proves only that order. Whichever
        // measures last, both must end on their own numbers.
        scale.view.updateMountedAndVisibleRows();
        feed.view.updateMountedAndVisibleRows();

        expect(scale.view.mountedRows, 'tall grid, measured first').toEqual([0, 27]);
        expect(feed.view.mountedRows,  'short grid, measured last').toEqual([0, 5])
    });

    for (const [owner, key] of [['view', 'mountedRows'], ['view', 'visibleRows'], ['body', 'visibleColumns']]) {
        test(`an index-write through ${key} is observable on the instance`, () => {
            scale[owner][key][0] = 3;
            scale[owner][key][1] = 9;

            expect(scale[owner][key], 'the write reached the stored array').toEqual([3, 9]);

            // And it must not have reached anything else, which is what pairs `cloneOnGet: 'none'`
            // with `clone: 'shallow'`: a live reference per instance, not one shared live reference.
            expect(feed[owner][key], 'without touching the other grid').toEqual([0, 0])
        })
    }

    test('mountedColumns is per instance, like its three siblings', () => {
        expect(scale.body.mountedColumns, 'not the same array as the other body').not.toBe(feed.body.mountedColumns);

        scale.body.mountedColumns = [2, 8];

        expect(feed.body.mountedColumns, 'the sibling keeps its own').toEqual([0, 0])
    });

    test('assigning mountedColumns still reaches afterSetMountedColumns, which drives the repaint', () => {
        let renders = 0;

        scale.view.createViewData = () => {renders++};

        // A fresh array with different values: the setter's equality check must see a change.
        scale.body.mountedColumns = [1, 6];

        expect(scale.body.mountedColumns, 'the assignment landed').toEqual([1, 6]);
        expect(renders, 'and it triggered the render the hook owns').toBe(1);

        // The negative half, and the reason this config is excluded from the index-write loop: a
        // write that does not go through the setter moves the value without repainting. Asserted
        // so the assign-only contract is enforced by the suite rather than only by a comment.
        scale.body.mountedColumns[0] = 4;

        expect(renders, 'an index-write does NOT repaint — assign, never index-write').toBe(1)
    })
});
