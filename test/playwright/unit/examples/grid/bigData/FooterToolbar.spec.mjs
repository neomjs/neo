import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'BigDataFooterTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import FooterToolbar  from '../../../../../../examples/grid/bigData/FooterToolbar.mjs';
import GridContainer  from '../../../../../../examples/grid/bigData/GridContainer.mjs';
import MainModel      from '../../../../../../examples/grid/bigData/MainModel.mjs';
import MainStore      from '../../../../../../examples/grid/bigData/MainStore.mjs';

test.describe('examples/grid/bigData FooterToolbar', () => {
    test('a store assigned after its load sets the readout without waiting for another event', () => {
        // Both stores generate their rows while they are created, so their load is over before the footer sees them
        const first  = Neo.create(MainStore, {amountColumns: 10, amountRows: 10}),
              second = Neo.create(MainStore, {amountColumns: 10, amountRows: 4}),
              footer = Neo.create(FooterToolbar, {store: first});

        expect(footer.getItem('size').text).toBe('10 rows × 10 columns = 100 cells');

        footer.store = second;
        expect(footer.getItem('size').text).toBe('4 rows × 10 columns = 40 cells');
        expect(footer.getItem('max').hidden).toBe(false);

        // The footer borrows its stores: destroying it leaves them intact
        footer.destroy();
        expect(first.isDestroyed).not.toBe(true);
        expect(second.getCount()).toBe(4);

        first.destroy();
        second.destroy()


    });

    test('filtering after resizing 50 → 200 preserves the shared model fields and last cell', () => {
        const store = Neo.create(MainStore, {amountColumns: 50, amountRows: 1000}),
              grid  = Neo.create(GridContainer, {
                  appName      : 'BigDataFooterTest',
                  amountColumns: 50,
                  store
              });

        grid.amountColumns = 200;

        store.getFilter('firstname').value = 'Max';

        const filteredCount = store.getCount();
        expect(filteredCount).toBeGreaterThan(0);
        expect(filteredCount).toBeLessThan(1000);
        expect(store.model.amountColumns).toBe(200);
        expect(store.model.fields.length).toBe(200);
        expect(typeof store.items[0].number199).toBe('number');
        expect(store.getAt(0).number199).toBe(store.items[0].number199);
        expect(grid.footerToolbar.getItem('size').text)
            .toBe(`${filteredCount} of 1,000 rows × 200 columns = ${(filteredCount * 200).toLocaleString('en-US')} cells`);

        store.getFilter('firstname').value = null;

        expect(store.getCount()).toBe(1000);
        expect(store.model.amountColumns).toBe(200);
        expect(store.model.fields.length).toBe(200);
        expect(typeof store.items[0].number199).toBe('number');
        expect(store.getAt(0).number199).toBe(store.items[0].number199);

        grid.destroy();
        store.destroy()
    });

    test('fresh construction aligns model fields, grid columns, last value, and footer across all widths', () => {
        for (const width of MainStore.amountColumnsOptions) {
            const store = Neo.create(MainStore, {amountColumns: width, amountRows: 1000}),
                  grid  = Neo.create(GridContainer, {
                      appName      : 'BigDataFooterTest',
                      amountColumns: width,
                      store
                  }),
                  lastField  = 'number' + (width - 1),
                  dataFields = grid.columns.items.map(col => col.dataField),
                  rawValue   = store.items[999][lastField],
                  record     = store.getAt(999);

            expect(store.model.amountColumns).toBe(width);
            expect(store.model.fields.length).toBe(width);
            expect(grid.columns.count).toBe(width);
            expect(new Set(dataFields).size).toBe(width);
            expect(dataFields).toContain('countAction');
            expect(dataFields).toContain('nestedCell');
            expect(typeof rawValue).toBe('number');
            expect(record[lastField]).toBe(rawValue);
            expect(grid.footerToolbar.getItem('size').text)
                .toBe(`1,000 rows × ${width} columns = ${(1000 * width).toLocaleString('en-US')} cells`);

            grid.destroy();
            store.destroy()
        }
    });

    test('resizing 200 → 10 → 200 keeps columns, model fields, and hydrated values aligned', () => {
        const store = Neo.create(MainStore, {amountColumns: 200, amountRows: 100}),
              grid  = Neo.create(GridContainer, {
                  appName      : 'BigDataFooterTest',
                  amountColumns: 200,
                  store
              });

        for (const width of [10, 200]) {
            grid.amountColumns = width;

            const lastField = 'number' + (width - 1),
                  rawValue  = store.items[99][lastField],
                  record    = store.getAt(99);

            expect(grid.columns.count).toBe(width);
            expect(store.model.amountColumns).toBe(width);
            expect(store.model.fields.length).toBe(width);
            expect(typeof rawValue).toBe('number');
            expect(record[lastField]).toBe(rawValue)
        }

        grid.destroy();
        store.destroy()
    });

    test('width 10 ends on Dec 2025 with repeatable values and accurate filtered footer', () => {
        const storeA = Neo.create(MainStore, {amountColumns: 10, amountRows: 20}),
              storeB = Neo.create(MainStore, {amountColumns: 10, amountRows: 20}),
              grid   = Neo.create(GridContainer, {
                  appName      : 'BigDataFooterTest',
                  amountColumns: 10,
                  store        : storeA
              }),
              firstMonthField = 'number' + MainModel.firstMonthColumn,
              lastMonthField  = 'number9',
              monthHeaders    = grid.columns.items.slice(MainModel.firstMonthColumn).map(col => col.text);

        expect(monthHeaders).toEqual(['Oct 2025', 'Nov 2025', 'Dec 2025']);
        expect(typeof storeA.getAt(0)[firstMonthField]).toBe('number');
        expect(typeof storeA.getAt(0)[lastMonthField]).toBe('number');
        expect(storeA.getAt(0)[firstMonthField]).toBe(storeB.getAt(0)[firstMonthField]);
        expect(storeA.getAt(0)[lastMonthField]).toBe(storeB.getAt(0)[lastMonthField]);

        const targetName = storeA.getAt(0).firstname;
        storeA.getFilter('firstname').value = targetName;

        const visibleRows = storeA.getCount();
        expect(visibleRows).toBeGreaterThan(0);
        expect(visibleRows).toBeLessThan(20);
        expect(grid.footerToolbar.getItem('size').text)
            .toBe(`${visibleRows} of 20 rows × 10 columns = ${visibleRows * 10} cells`);

        grid.destroy();
        storeA.destroy();
        storeB.destroy()
    });

});
