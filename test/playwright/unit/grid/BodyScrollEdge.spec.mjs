/**
 * @file test/playwright/unit/grid/BodyScrollEdge.spec.mjs
 * @summary Neo.grid.Body announces `scrollEdge` once each time the visible window reaches the store's end.
 *
 * A buffered grid over a remote corpus needs one signal: the viewport reached the loaded end, so
 * the consumer may ask for the next window. The body already computes that in
 * `updateMountedAndVisibleRows()` on every scroll, resize and store change; this file pins that it
 * says so exactly once per entry, re-armed only by a change of the store's count.
 *
 * @see Neo.grid.Body
 * @see https://github.com/neomjs/neo/issues/19356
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
        name             : 'GridBodyScrollEdgeTest',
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
 * A view with a center body and just enough state for the window calculator: `availableRows`,
 * `bufferRowRange`, `startIndex` and `store.count`. Verifies both View emission and center-body forwarding.
 * @param {Number} count
 * @param {Object} config
 * @returns {{body: Neo.grid.Body, bodyEdges: Object[], edges: Object[], view: Neo.grid.View}}
 */
function createView(count, config = {}) {
    const
        edges     = [],
        bodyEdges = [],
        store     = Neo.create(Store, {
            data : Array.from({length: count}, (_, i) => ({id: i + 1, name: 'row ' + (i + 1)})),
            model: {fields: [{name: 'id', type: 'Int'}, {name: 'name', type: 'String'}]}
        }),
        body      = Neo.create(GridBody, {appName: 'GridBodyScrollEdgeTest'}),
        view      = Neo.create(GridView, {
            appName       : 'GridBodyScrollEdgeTest',
            availableRows : 10,
            body,
            bufferRowRange: 3,
            gridContainer : {store},
            selectionModel: null,
            startIndex    : 0,
            ...config
        });

    view.on('scrollEdge', ({count, endIndex, startIndex, total}) => edges.push({count, endIndex, startIndex, total}));
    body.on('scrollEdge', ({count, endIndex, startIndex, total}) => bodyEdges.push({count, endIndex, startIndex, total}));

    return {body, bodyEdges, edges, view}
}

/**
 * Moves the viewport and runs the window calculator, the way a scroll tick does after the
 * `startIndex` write.
 * @param {Neo.grid.View} view
 * @param {Number} startIndex
 */
function scrollTo(view, startIndex) {
    view.startIndex = startIndex;
    view.updateMountedAndVisibleRows()
}

test.describe('Neo.grid.View — scrollEdge fires once per entry into the store\'s end (#19356)', () => {
    // No `NEO_TEST_SKIP_CI` guard: the unit CI job sets that variable, and a guarded arm is green
    // by not running. Nothing here needs more than a view, body, and store.

    test('scrolling to the end announces the edge once on View and forwards on center body; further ticks at the edge announce nothing', () => {
        const {body, bodyEdges, edges, view} = createView(50);

        scrollTo(view, 0);
        expect(edges, 'the top of 50 rows is not the edge').toEqual([]);

        scrollTo(view, 36);
        expect(edges, 'visible end 46, buffer 3: not yet').toEqual([]);

        scrollTo(view, 37);
        expect(edges, 'visible end 47 + buffer 3 reaches 50').toEqual([{count: 50, endIndex: 47, startIndex: 37, total: 50}]);
        expect(bodyEdges, 'center body forwards scrollEdge for existing consumers').toEqual(edges);

        scrollTo(view, 38);
        scrollTo(view, 40);
        view.updateMountedAndVisibleRows();
        expect(edges, 'parked at the edge: quiet').toHaveLength(1);
        expect(bodyEdges).toHaveLength(1);

        body.destroy();
        view.destroy()
    });

    test('leaving the edge and returning announces it again', () => {
        const {body, edges, view} = createView(50);

        scrollTo(view, 40);
        scrollTo(view, 10);
        scrollTo(view, 40);

        expect(edges.map(edge => edge.startIndex)).toEqual([40, 40]);

        body.destroy();
        view.destroy()
    });

    test('appending rows while the viewport stays at the edge announces once more, for the new count', () => {
        const {body, edges, view} = createView(50);

        scrollTo(view, 40);
        expect(edges).toHaveLength(1);

        // the consumer appended a short window; the viewport (40..50) still touches the new end
        view.store.add(Array.from({length: 2}, (_, i) => ({id: 51 + i, name: 'row ' + (51 + i)})));
        view.updateMountedAndVisibleRows();
        expect(edges.at(-1), 're-armed by the count change').toEqual({count: 52, endIndex: 50, startIndex: 40, total: 52});
        expect(edges).toHaveLength(2);

        // a long window moves the end away; reaching it announces for that count
        view.store.add(Array.from({length: 48}, (_, i) => ({id: 53 + i, name: 'row ' + (53 + i)})));
        view.updateMountedAndVisibleRows();
        expect(edges, '50 + 3 < 100: away from the edge').toHaveLength(2);
        scrollTo(view, 90);
        expect(edges.at(-1)).toEqual({count: 100, endIndex: 100, startIndex: 90, total: 100});

        body.destroy();
        view.destroy()
    });

    test('a store shorter than one window announces on its first layout; an empty store never does', () => {
        const short = createView(5);

        short.view.updateMountedAndVisibleRows();
        short.view.updateMountedAndVisibleRows();
        expect(short.edges, 'five rows under a ten-row window').toEqual([{count: 5, endIndex: 5, startIndex: 0, total: 5}]);
        short.body.destroy();
        short.view.destroy();

        const empty = createView(0);

        empty.view.updateMountedAndVisibleRows();
        expect(empty.edges, 'nothing loaded is not an edge').toEqual([]);
        empty.body.destroy();
        empty.view.destroy()
    });

    test('an append a filter hides entirely does not re-arm the edge: the viewport saw nothing move, and the total travels as information (#19359)', () => {
        const {body, edges, view} = createView(1);

        // the same filter shape the pooling specs use: only id 1 passes
        view.store.filters = [{property: 'id', operator: '<', value: 2}];
        expect(view.store.count, 'one visible row').toBe(1);

        scrollTo(view, 0);
        expect(edges, 'a one-row store is at its edge from the first layout').toEqual([{count: 1, endIndex: 1, startIndex: 0, total: 1}]);

        // an append lands in the filtered view until the filter runs again; the consumer's
        // projection re-filters on every landed window, so the arm does the same here
        view.store.add(Array.from({length: 10}, (_, i) => ({id: 100 + i, name: 'hidden ' + i})));
        view.store.filter();
        expect(view.store.count, 'still one visible row').toBe(1);
        expect(view.store.allItems.getCount()).toBe(11);

        view.updateMountedAndVisibleRows();
        view.updateMountedAndVisibleRows();
        expect(edges, 'nothing the viewport can reach moved: quiet').toHaveLength(1);

        // the rows become visible (the consumer's thread expands): a visible change re-arms as usual
        view.store.filters = [];
        expect(view.store.count).toBe(11);
        scrollTo(view, 1);
        expect(edges.at(-1), 'the visible change announced, with the total beside the count').toEqual({count: 11, endIndex: 11, startIndex: 1, total: 11});

        body.destroy();
        view.destroy()
    });

    test('shrinking the store re-arms the edge for the smaller count', () => {
        const {body, edges, view} = createView(50);

        scrollTo(view, 40);
        view.store.removeAt(49);
        expect(view.store.count, 'the store shrank').toBe(49);
        scrollTo(view, 39);

        expect(edges.map(edge => edge.count)).toEqual([50, 49]);

        body.destroy();
        view.destroy()
    });

    test('a view that mounts re-arms the edge: a count announced while it was unmounted announces again on the next layout (#19361)', () => {
        const {body, edges, view} = createView(5);

        // a store load reaching an unmounted view runs the calculator with its last geometry: in the
        // browser this is a window landing behind a hidden grid; here it is the first layout itself
        scrollTo(view, 0);
        expect(edges, 'announced into the unmounted view').toEqual([{count: 5, endIndex: 5, startIndex: 0, total: 5}]);
        view.updateMountedAndVisibleRows();
        expect(edges, 'control: while nothing mounts, the count stays latched').toHaveLength(1);

        view.mounted = true;
        view.updateMountedAndVisibleRows();
        expect(edges, 'mounted: the edge is announced again to the viewport that can act on it').toHaveLength(2);
        expect(edges[1]).toEqual({count: 5, endIndex: 5, startIndex: 0, total: 5});

        view.updateMountedAndVisibleRows();
        expect(edges, 'and latched again').toHaveLength(2);

        body.destroy();
        view.destroy()
    });
});
