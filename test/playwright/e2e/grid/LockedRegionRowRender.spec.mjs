import { test, expect } from '../../fixtures.mjs';

/**
 * Whitebox-e2e regression guard: every grid region body renders its rows — including a
 * single-column locked-end region.
 *
 * A single-column region has a width-invariant mounted-column range of [0, 0]. The row render
 * used to be reachable only as a side effect of that range *changing* when the body was measured,
 * so a single-column locked-end body mounted 0 rows while the multi-column center / locked-start
 * bodies rendered all of them. This spec pins each region body to the store's row count via the
 * App-Worker consistency oracle (logical items / vdom / rendered DOM must agree).
 *
 * Run: npx playwright test GridLockedRegionRowRender -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
test.describe('Desktop (1920x1080): lockedColumns Fixture — every region body renders its rows', () => {
    test.setTimeout(90000);
    test.use({ viewport: { width: 1920, height: 1080 } });

    test.beforeEach(async ({ page, neuralLink }) => {
        void neuralLink;
        await page.goto('/examples/grid/lockedColumns/');
        page.on('pageerror', err => console.error('BROWSER JS ERROR:', err));

        await page.waitForSelector('[role="grid"]', { state: 'visible', timeout: 30000 });
        await page.waitForTimeout(500); // settle render before measuring
    });

    test('all three region bodies — incl. single-column locked-end — mount every store row (items/vdom/DOM agree)', async ({ page, neuralLink }) => {
        const app = await neuralLink.connectToApp('Neo.examples.grid.lockedColumns');

        // Worker precondition: a genuine three-region topology with a non-empty locked-end region
        // (the bug's surface). The region column arrays are the engine's own region model.
        // findInstances returns each match as {className, id, properties:{...requested...}}.
        const grids = await app.findInstances({ ntype: 'grid-container' }, ['id', 'store.count', 'lockedStartColumns', 'lockedEndColumns']);
        const grid  = (Array.isArray(grids) ? grids[0] : grids) || {};
        const gp    = grid.properties || {};
        expect(grid.id, 'a grid-container must exist in the bound App Worker').toBeTruthy();

        const rowCount = gp['store.count'];
        expect(rowCount, 'fixture store must have rows').toBeGreaterThan(0);
        expect((gp.lockedStartColumns || []).length, 'fixture has a locked-start region').toBeGreaterThan(0);
        expect((gp.lockedEndColumns   || []).length, 'fixture has a locked-end region (the regression surface)').toBeGreaterThan(0);

        // The three region bodies: locked-start, center, locked-end.
        const bodies = await app.findInstances({ className: 'Neo.grid.Body' }, ['id', 'items.length']);
        expect(bodies.length, 'three region bodies expected (locked-start / center / locked-end)').toBe(3);

        // Worker oracle: each body's logical row pool, vdom and rendered DOM all hold every store row.
        // The single-column locked-end body is the regression target — it used to report 0 here.
        for (const body of bodies) {
            expect(body.properties?.['items.length'], `body ${body.id}: logical row pool`).toBe(rowCount);

            const check = await app.verifyComponentConsistency(body.id);
            expect(check.consistent,   `body ${body.id}: items/vdom/DOM must agree`).toBe(true);
            expect(check.counts.dom,   `body ${body.id}: rendered DOM rows`).toBe(rowCount);
            expect(check.counts.items, `body ${body.id}: logical rows`).toBe(rowCount);
            expect(check.counts.vdom,  `body ${body.id}: vdom rows`).toBe(rowCount);
        }
    });

    test('observeMotion samples a header component and raw row-cell nodes in one trace', async ({ neuralLink }) => {
        const app = await neuralLink.connectToApp('Neo.examples.grid.lockedColumns');

        const
            headers = await app.findInstances({ntype: 'grid-header-button'}, ['id', 'text', 'windowId']),
            header  = (Array.isArray(headers) ? headers[0] : headers) || {};

        expect(header.id, 'a grid-header-button component must exist for the component side of the trace').toBeTruthy();

        const
            bodies = await app.findInstances({className: 'Neo.grid.Body'}, ['id', 'items.length']),
            body   = (Array.isArray(bodies) ? bodies.find(item => item.properties?.['items.length'] > 0) : bodies) || {};

        expect(body.id, 'a rendered grid body must exist for the row-cell side of the trace').toBeTruthy();

        const consistency = await app.verifyComponentConsistency(body.id);

        expect(consistency.consistent, `body ${body.id}: row DOM must agree before sampling cells`).toBe(true);
        expect(consistency.domIds?.length, `body ${body.id}: rendered row ids must be available`).toBeGreaterThan(0);

        const motion = await app.observeMotion({
            cellsOf     : {rowId: consistency.domIds[0]},
            componentIds: [header.id],
            durationMs  : 120,
            intervalMs  : 60
        });

        expect(motion.componentIds).toEqual([header.id]);
        expect(motion.nodeIds.length, 'cellsOf must expand to raw cell node ids').toBeGreaterThan(0);
        expect(motion.targetIds).toEqual([header.id, ...motion.nodeIds]);
        expect(motion.samples.length, 'motion trace must contain at least one rendered-geometry sample').toBeGreaterThan(0);

        for (const sample of motion.samples) {
            expect(sample.rects.length, `sample ${sample.t}: rect count must match sampled targets`).toBe(motion.targetIds.length);

            for (const [index, rect] of sample.rects.entries()) {
                expect(rect, `sample ${sample.t}: ${motion.targetIds[index]} should resolve to a rendered rect`).not.toBeNull();
                expect(rect.width,  `sample ${sample.t}: ${motion.targetIds[index]} width`).toBeGreaterThan(0);
                expect(rect.height, `sample ${sample.t}: ${motion.targetIds[index]} height`).toBeGreaterThan(0);
            }
        }
    });
});

test.describe('Desktop (1920x1080): lockedColumns Fixture — programmatic sort projects the header marker', () => {
    test.setTimeout(120000);
    test.use({ viewport: { width: 1920, height: 1080 } });

    test('the AC-1 stale-header sequence: click, programmatic sorts, assign and clear', async ({ page, neuralLink }) => {
        await page.goto('/examples/grid/lockedColumns/');
        await page.waitForSelector('[role="grid"]', { state: 'visible', timeout: 30000 });

        const app = await neuralLink.connectToApp('Neo.examples.grid.lockedColumns');

        const grids = await app.findInstances({ ntype: 'grid-container' }, ['id', 'store.id']);
        const grid  = (Array.isArray(grids) ? grids[0] : grids) || {};
        expect(grid.id, 'a grid-container must exist in the bound App Worker').toBeTruthy();
        const storeId = grid.properties['store.id'];

        const ariaSortCount = async () => page.locator('[role="columnheader"][aria-sort]').count();

        // AC-1 (1): a user gesture on User holds the initial arrow and aria-sort
        await page.getByRole('columnheader', {name: 'User', exact: true}).click();
        await expect.poll(ariaSortCount).toBeGreaterThan(0);
        await expect(page.getByRole('columnheader', {name: 'User', exact: true})).toHaveAttribute('aria-sort', /ascending|descending/);

        // AC-1 (2): a programmatic sort on Total moves the marker: User releases it, Total carries it
        await app.callMethod(storeId, 'sort', [{property: 'totalContributions', direction: 'ASC'}]);
        const userHeader = page.getByRole('columnheader', {name: 'User', exact: true});
        await expect(userHeader).not.toHaveAttribute('aria-sort', /.+/);
        const totalHeader = page.getByRole('columnheader', {name: 'Total', exact: true});
        await expect(totalHeader).toHaveAttribute('aria-sort', 'ascending');
        await expect(totalHeader).toHaveClass(/neo-sort-asc/);
        await expect.poll(ariaSortCount).toBe(1);

        // AC-1 (3): assigning Updated DESC via sorters moves the marker again
        await app.setProperties(storeId, {sorters: [{property: 'lastUpdated', direction: 'DESC'}]});
        await expect(totalHeader).not.toHaveAttribute('aria-sort', /.+/);
        const updatedHeader = page.getByRole('columnheader', {name: 'Updated', exact: true});
        await expect(updatedHeader).toHaveAttribute('aria-sort', 'descending');
        await expect(updatedHeader).toHaveClass(/neo-sort-desc/);
        await expect.poll(ariaSortCount).toBe(1);

        // AC-1 (4): clearing leaves no marker behind, and the rows stay unique after the re-render
        await app.setProperties(storeId, {sorters: []});
        await expect.poll(ariaSortCount).toBe(0);

        const rowIds = await page.evaluate(() =>
            [...document.querySelectorAll('[data-field="id"][data-record-id]')].map(cell => cell.textContent.trim())
        );
        expect(new Set(rowIds).size, 'every rendered row is unique after clearing').toBe(rowIds.length)
    })
});
