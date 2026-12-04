import {setup} from '../../setup.mjs';

setup({neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: 'GridMountBudgetTest', vnodeInitialising: false}});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import Grid               from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VDomUpdate         from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary The operation budget of a content-sized grid from mount to rest: update batches, deltas and measured
 * cells, with the row geometry it ends on.
 *
 * The harness of `PremeasureRows.spec.mjs`, with the real `scheduleRowMeasure()` and a layout read that derives every
 * shown and hidden text cell's height from its record: 20px per line, so a row is its tallest cell plus 5px of chrome.
 */
test.describe('Grid content-sized mount budget', () => {
    const originalUpdateBatch = VdomHelper.updateBatch,
          sleep               = ms => new Promise(resolve => setTimeout(resolve, ms));

    let counts, grid, oldAccess, store;

    // Rows of 40 (the rowHeight minimum), 45, 65 and 85px, repeating: the note column wraps one to four lines
    const expectedHeight = index => Math.max(40, 20 * (1 + index % 4) + 5);

    const cellOf = id => {
        for (const body of grid.view.bodies) {
            for (const row of body.items) {
                const cell = row.vdom.cn.find(item => item.cn?.[0]?.id === id);
                if (cell) return {cell, record: row.record}
            }

            for (const row of body.rowMeasureVdom?.cn || []) {
                const cell = row.cn.find(item => item.cn[0].id === id);
                if (cell) return {cell, record: store.items.find(item => grid.view.getRecordId(item) === cell.data.recordId)}
            }
        }
    };

    // Waits until no update is in flight or pending and no batch or measurement has run for 60ms
    const rest = async () => {
        let last;

        do {
            last = `${counts.batches}/${counts.cells}`;
            await sleep(60)
        } while (last !== `${counts.batches}/${counts.cells}` || VDomUpdate.inFlightUpdateMap.size > 0)
    };

    test.beforeEach(async () => {
        counts = {batches: 0, cells: 0, deltas: 0, measures: 0};

        VdomHelper.updateBatch = async function(data) {
            counts.batches++;
            const response = await originalUpdateBatch.call(this, data);
            counts.deltas += response.deltas?.length || 0;
            return response
        };

        store = Neo.create(Store, {keyProperty: 'id', data: Array.from({length: 80}, (_, id) =>
            ({id, name: `Name ${id}`, note: `Note ${id}`, nameLines: 1, noteLines: 1 + id % 4})),
            model: {fields: ['id', 'name', 'note', 'nameLines', 'noteLines'].map(name => ({name}))}});
        grid = Neo.create(Grid, {appName: 'GridMountBudgetTest', height: 400, width: 600,
            bufferRowRange: 2, rowHeight: 40, contentSizedRows: true, store,
            columns       : [{dataField: 'name', text: 'Name', locked: 'start', width: 150, wrapText: true},
                {dataField: 'id', text: 'ID', width: 80}, {dataField: 'note', text: 'Note', width: 200, wrapText: true}]});

        grid.view.contentSizedRowsReady.then(plugin => {
            const measure = plugin.measureRowHeights;
            plugin.measureRowHeights = function() {counts.measures++; return measure.apply(this, arguments)}
        });

        oldAccess = Neo.main.DomAccess;
        Neo.main.DomAccess = {...oldAccess,
            getComputedStyle: async () => ({'padding-top': '2px', 'padding-bottom': '2px', 'border-bottom-width': '1px'}),
            getLayoutRect   : async ({id}) => id.map(value => {
                const hit = cellOf(value);

                if (hit) {
                    counts.cells++;
                    return {width: parseFloat(hit.cell.style.width), height: hit.record[`${hit.cell.data.field}Lines`] * 20}
                }

                return {width: 600, height: value === grid.headerToolbar.id ? 40 : value === grid.view.id ? 360 : 400}
            })};

        await grid.initVnode();
        grid.mounted = true;

        for (let toolbar of [grid.headerWrapper.headerStart, grid.headerToolbar, grid.headerWrapper.headerEnd]) {
            toolbar && await toolbar.passSizeToBody()
        }

        grid.view.bodies.forEach(body => body.set({containerWidth: 600}));
        grid.view.availableHeight = 360;
        await rest()
    });

    test.afterEach(() => {
        VdomHelper.updateBatch = originalUpdateBatch;
        grid?.destroy();
        store?.destroy();
        Neo.main.DomAccess = oldAccess
    });

    test('mount to rest stays within its batch, delta and measurement budget and ends on content heights', () => {
        const {rowGeometry} = grid.view,
              rows          = grid.view.mountedRows;

        // Measured on dev, 2026-11-30: 9 batches, 111 deltas, 40 cells read
        expect(counts.batches).toBeLessThanOrEqual(9);
        expect(counts.deltas).toBeLessThanOrEqual(111);
        expect(counts.cells).toBeLessThanOrEqual(40);

        for (let index = rows[0]; index <= rows[1]; index++) {
            expect(rowGeometry.heightAt(index), `row ${index}`).toBe(expectedHeight(index))
        }
    });

    test('renders of a covering ancestor that change nothing schedule no measurement pass', async () => {
        const before = {...counts};

        for (let i = 0; i < 10; i++) {
            grid.updateDepth = -1;
            await grid.promiseUpdate()
        }

        await rest();

        expect(counts.batches - before.batches).toBe(10);
        expect(counts.deltas - before.deltas).toBe(0);
        expect(counts.measures - before.measures).toBe(0)
    });
});
