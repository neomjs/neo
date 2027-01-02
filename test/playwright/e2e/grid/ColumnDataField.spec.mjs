/**
 * @file test/playwright/e2e/grid/ColumnDataField.spec.mjs
 * @summary Whitebox browser E2E for runtime `Neo.grid.column.Base#dataField` changes across component and locked columns.
 *
 * Verifies in real Chromium that mutating `column.dataField` at runtime:
 * 1. Migrates pooled `grid.column.Component` cells in `examples/grid/cellTypes` from `'actionLabel'` to `'name'`,
 *    repaints every mounted row's button with `record.name`, and stays coherent across scrolling with zero duplicate
 *    DOM IDs or worker/page errors.
 * 2. Re-keys locked bodies in `examples/grid/lockedColumns`, repaints every mounted row in `bodyStart` and `bodyEnd`
 *    with their swapped fields' values, and preserves `updateCellPositions` on the re-keyed locked fields.
 *
 * @see Neo.grid.column.Base#afterSetDataField
 * @see Neo.grid.Container#onColumnDataFieldChange
 * @see https://github.com/neomjs/neo/issues/24871
 */
import {expect, test} from '../../fixtures.mjs';

const asArray = value => Array.isArray(value) ? value : [value];

/**
 * Collects uncaught page errors and console errors for the duration of a test.
 * @param {Object} page
 * @returns {String[]}
 */
function trackErrors(page) {
    const errors = [];

    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('console', msg => {
        if (msg.type() === 'error') {
            errors.push(`console.error: ${msg.text()}`)
        }
    });

    return errors
}

/**
 * Finds duplicate DOM `[id]` values inside `.neo-grid-container`.
 * @param {Object} page
 * @returns {Promise<String[]>}
 */
function findDuplicateGridIds(page) {
    return page.evaluate(() => {
        const root = document.querySelector('.neo-grid-container'),
              seen = new Set(),
              dups = [];

        root?.querySelectorAll('[id]').forEach(el => {
            if (seen.has(el.id)) dups.push(el.id);
            seen.add(el.id)
        });

        return dups
    })
}

test.describe('Grid column runtime dataField change (Neural Link)', () => {
    test.setTimeout(90000);

    test('examples/grid/cellTypes: changing component column dataField from actionLabel to name repaints buttons and survives scrolling', async ({page, neuralLink}) => {
        const errors = trackErrors(page);

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/grid/cellTypes/index.html');
        await page.waitForSelector('.neo-grid-cell[data-field="actionLabel"] button', {state: 'visible', timeout: 30000});

        const app            = await neuralLink.connectToApp('Neo.examples.grid.cellTypes'),
              [grid]         = asArray(await app.findInstances({className: 'Neo.grid.Container'}, ['id', 'body.id', 'columns.id', 'headerRowCount', 'store.id'])),
              bodyId         = grid.properties['body.id'],
              columnsId      = grid.properties['columns.id'],
              headerRowCount = grid.properties.headerRowCount,
              storeId        = grid.properties['store.id'],
              storeInfo      = await app.inspectStore(storeId, 50, 0),
              names          = storeInfo.items.map(record => record.name),
              actionCol      = await app.callMethod(columnsId, 'get', ['actionLabel']);

        expect(actionCol?.id, 'actionLabel column must exist').toBeTruthy();
        expect(names.length, 'store records loaded').toBe(32);

        const readMountedRows = () => page.evaluate(headerRows => {
            const rows = [...document.querySelectorAll('.neo-grid-body .neo-grid-row[data-record-id]')];

            return rows.map(row => {
                const actionCells = [...row.querySelectorAll('.neo-grid-cell[data-field="actionLabel"]')],
                      nameCells   = [...row.querySelectorAll('.neo-grid-cell[data-field="name"]')],
                      button      = nameCells[0]?.querySelector('button') || actionCells[0]?.querySelector('button');

                return {
                    actionCount: actionCells.length,
                    buttonText : button?.textContent?.trim() ?? null,
                    nameCount  : nameCells.length,
                    recordId   : row.dataset.recordId,
                    rowIndex   : Number(row.getAttribute('aria-rowindex')) - 1 - headerRows
                }
            })
        }, headerRowCount);

        // Precondition: mounted rows render actionLabel buttons with "+$250"
        const beforeRows = await readMountedRows();

        expect(beforeRows.length, 'mounted rows present before mutation').toBeGreaterThan(0);
        for (const row of beforeRows) {
            expect(row.actionCount, `precondition row ${row.rowIndex}: actionLabel cell mounted`).toBe(1);
            expect(row.nameCount,   `precondition row ${row.rowIndex}: name cell absent`).toBe(0);
            expect(row.buttonText,  `precondition row ${row.rowIndex}: initial button text`).toBe('+$250')
        }

        // Mutate the component column's dataField at runtime
        await app.setProperties(actionCol.id, {dataField: 'name'});

        // Every mounted row must switch from actionLabel to name and display its record's name
        await expect.poll(async () => {
            const rows = await readMountedRows();

            return rows.length > 0 && rows.every(row =>
                row.actionCount === 0 &&
                row.nameCount === 1 &&
                row.buttonText === names[row.rowIndex]
            )
        }, {message: 'every mounted row switches from actionLabel to name with record.name on its button', timeout: 5000}).toBe(true);

        const afterRows = await readMountedRows();

        expect(afterRows.length).toBeGreaterThan(0);
        for (const row of afterRows) {
            expect(row.actionCount, `row ${row.rowIndex}: no stale actionLabel cell`).toBe(0);
            expect(row.nameCount,   `row ${row.rowIndex}: exactly one name cell`).toBe(1);
            expect(row.buttonText,  `row ${row.rowIndex}: button displays record.name`).toBe(names[row.rowIndex])
        }

        expect(await findDuplicateGridIds(page), 'zero duplicate DOM ids after dataField change').toEqual([]);

        const consistencyBeforeScroll = await app.verifyComponentConsistency(bodyId);

        expect(consistencyBeforeScroll.consistent, 'body items/vdom/DOM agree after dataField change').toBe(true);

        // Scroll to the bottom so pooled rows recycle to the tail records
        const beforeRowIndexes = new Set(afterRows.map(row => row.rowIndex));

        await page.evaluate(() => {
            const view = document.querySelector('.neo-grid-view');
            view.scrollTop = view.scrollHeight
        });

        // Non-vacuity control: scrolling must bring the last record (rowIndex 31) into the mounted rows
        await expect.poll(async () => {
            const rows = await readMountedRows();
            return rows.some(row => row.rowIndex === 31 && !beforeRowIndexes.has(row.rowIndex))
        }, {message: 'scrolling recycles rows to the bottom record (rowIndex 31)', timeout: 5000}).toBe(true);

        await expect.poll(async () => {
            const rows = await readMountedRows();

            return rows.length > 0 && rows.every(row =>
                row.actionCount === 0 &&
                row.nameCount === 1 &&
                row.buttonText === names[row.rowIndex]
            )
        }, {message: 'scrolled rows keep valid name component cells matching each record.name', timeout: 5000}).toBe(true);

        expect(await findDuplicateGridIds(page), 'zero duplicate DOM ids after scrolling').toEqual([]);

        const consistencyAfterScroll = await app.verifyComponentConsistency(bodyId);

        expect(consistencyAfterScroll.consistent, 'body items/vdom/DOM agree after scrolling').toBe(true);
        expect(errors, 'zero page or console errors').toEqual([])
    });

    test('examples/grid/lockedColumns: swapping locked-start and locked-end column dataFields repaints both locked bodies and re-keys them', async ({page, neuralLink}) => {
        const errors = trackErrors(page);

        await page.setViewportSize({width: 1920, height: 1080});
        await page.goto('/examples/grid/lockedColumns/index.html');
        await page.waitForSelector('.neo-grid-cell[data-field="login"]', {state: 'visible', timeout: 30000});
        await page.waitForSelector('.neo-grid-cell[data-field="lastUpdated"]', {state: 'visible', timeout: 30000});

        const app         = await neuralLink.connectToApp('Neo.examples.grid.lockedColumns'),
              [grid]      = asArray(await app.findInstances({className: 'Neo.grid.Container'}, ['id', 'bodyEnd.id', 'bodyStart.id', 'columns.id'])),
              bodyEndId   = grid.properties['bodyEnd.id'],
              bodyStartId = grid.properties['bodyStart.id'],
              columnsId   = grid.properties['columns.id'];

        expect(bodyStartId, 'bodyStart must exist').toBeTruthy();
        expect(bodyEndId,   'bodyEnd must exist').toBeTruthy();

        const readBodyCells = (bodyId, field) => page.evaluate(({field, id}) => {
            const body = document.getElementById(id),
                  rows = [...(body?.querySelectorAll('.neo-grid-row[data-record-id]') || [])];

            return rows.map(row => {
                const cells = [...row.querySelectorAll(`.neo-grid-cell[data-field="${field}"]`)];

                return {
                    count: cells.length,
                    text : cells[0]?.textContent?.trim() ?? null,
                    width: cells[0]?.style?.width ?? null
                }
            })
        }, {field, id: bodyId});

        const expectedLogins = ['octocat', 'hubot', 'monalisa', 'devbot', 'codecat', 'mergecat', 'pullbot', 'forkcat'],
              expectedDates  = ['2026-06-01', '2026-05-28', '2026-05-30', '2026-05-21', '2026-06-02', '2026-05-19', '2026-05-25', '2026-05-14'];

        // Precondition: locked-start renders login and locked-end renders lastUpdated across all 8 rows
        expect((await readBodyCells(bodyStartId, 'login')).map(c => c.text), 'precondition bodyStart login').toEqual(expectedLogins);
        expect((await readBodyCells(bodyEndId, 'lastUpdated')).map(c => c.text), 'precondition bodyEnd lastUpdated').toEqual(expectedDates);

        // Swap locked-start ('login') and locked-end ('lastUpdated') dataFields via a temporary unique key
        const loginCol       = await app.callMethod(columnsId, 'get', ['login']),
              lastUpdatedCol = await app.callMethod(columnsId, 'get', ['lastUpdated']);

        expect(loginCol?.id,       'locked-start login column must exist').toBeTruthy();
        expect(lastUpdatedCol?.id, 'locked-end lastUpdated column must exist').toBeTruthy();

        await app.setProperties(loginCol.id,       {dataField: 'swapTemp'});
        await app.setProperties(lastUpdatedCol.id, {dataField: 'login'});
        await app.setProperties(loginCol.id,       {dataField: 'lastUpdated'});

        // bodyStart must now render lastUpdated dates and no login cells; bodyEnd must render logins and no lastUpdated cells
        await expect.poll(async () => {
            const startDates  = await readBodyCells(bodyStartId, 'lastUpdated'),
                  startLogins = await readBodyCells(bodyStartId, 'login'),
                  endLogins   = await readBodyCells(bodyEndId,   'login'),
                  endDates    = await readBodyCells(bodyEndId,   'lastUpdated');

            return startDates.length === 8 &&
                endLogins.length === 8 &&
                startDates.every(c => c.count === 1) &&
                startLogins.every(c => c.count === 0) &&
                endLogins.every(c => c.count === 1) &&
                endDates.every(c => c.count === 0) &&
                JSON.stringify(startDates.map(c => c.text)) === JSON.stringify(expectedDates) &&
                JSON.stringify(endLogins.map(c => c.text))  === JSON.stringify(expectedLogins)
        }, {message: 'both locked bodies repaint with their swapped dataFields and values', timeout: 5000}).toBe(true);

        // Verify columnPositions on both locked bodies were re-keyed by resizing via updateCellPositions
        await app.callMethod(bodyStartId, 'updateCellPositions', ['lastUpdated', 280]);
        await app.callMethod(bodyEndId,   'updateCellPositions', ['login',       180]);

        await expect.poll(async () => {
            const startDates = await readBodyCells(bodyStartId, 'lastUpdated'),
                  endLogins  = await readBodyCells(bodyEndId,   'login');

            return startDates.every(c => c.width === '280px') && endLogins.every(c => c.width === '180px')
        }, {message: 'updateCellPositions resizes both re-keyed locked columns cleanly', timeout: 5000}).toBe(true);

        expect(await findDuplicateGridIds(page), 'zero duplicate DOM ids in locked grid').toEqual([]);

        const startConsistency = await app.verifyComponentConsistency(bodyStartId),
              endConsistency   = await app.verifyComponentConsistency(bodyEndId);

        expect(startConsistency.consistent, 'bodyStart items/vdom/DOM agree after dataField swap').toBe(true);
        expect(endConsistency.consistent,   'bodyEnd items/vdom/DOM agree after dataField swap').toBe(true);
        expect(errors, 'zero page or console errors').toEqual([])
    })
});
