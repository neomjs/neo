/**
 * @file test/playwright/e2e/grid/CellEditingIdentityCollision.spec.mjs
 * @summary Proves the real keyboard path in a live app: a business key that equals a live internal id
 * must not intercept the edit session's target.
 *
 * The unit spec pins the lookups; this one proves the collision on a live grid created through the Neural Link
 * bridge (the same write path an agent uses), with a namesake record whose business key equals the target's live
 * internal id — the exact shape that made the Store's general lookup answer the wrong record. The proof is the real
 * gesture: a person clicks the cell, presses Enter, types, presses Enter.
 */

import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The grid needs an editable text column over a String-keyed store. `useInternalId` stays the default
 * (true): the collision only exists where the record id a cell carries is the store's internal id.
 */
const GRID_ID = 'nl-edit-collision-grid',
      ROWS    = [{id: 'A', name: 'Alpha'}, {id: 'B', name: 'Beta'}];

test.describe('Neural Link - grid edit identity collision (e2e)', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 1280, height: 720}});

    test('Enter commits the edit to the selected record, never to a namesake business key', async ({page, neuralLink}) => {
        await page.goto('/examples/grid/bigData/index.html');
        await page.waitForSelector('.neo-grid-container', {state: 'visible', timeout: 30000});

        const app = await neuralLink.connectToApp('Neo.examples.grid.bigData');

        const mainContainers = await app.findInstances(
            {className: 'Neo.examples.grid.bigData.MainContainer'},
            ['id']
        );
        const mainContainer = (Array.isArray(mainContainers) ? mainContainers[0] : mainContainers) || {};

        expect(mainContainer.id, 'the live target app must expose a container to create into').toBeTruthy();

        await app.createComponent(mainContainer.id, {
            id          : GRID_ID,
            ntype       : 'grid-container',
            height      : 200,
            minWidth    : 420,
            cellEditing : true,
            wrapperStyle: {height: '260px'},
            store       : {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : ROWS
            },
            columns      : [{dataField: 'name', editable: true, text: 'Name', width: 150}]
        });

        await expect(page.locator(`#${GRID_ID}.neo-grid-container`)).toBeVisible({timeout: 15000});

        // The target cell's DOM record id is what the edit session carries: the internal id.
        const targetCell = page.locator(`#${GRID_ID} .neo-grid-cell[data-field="name"]`)
            .filter({hasText: 'Alpha'})
            .first();

        await expect(targetCell).toBeVisible();

        const recordId = await targetCell.getAttribute('data-record-id');

        expect(recordId, 'the cell carries the internal record id').toBeTruthy();

        // The namesake through the bridge: a record whose BUSINESS KEY equals the target's live internal id.
        const storeId = (await app.getComponent(GRID_ID, ['store.id']))['store.id'];

        expect(storeId, 'the grid exposes its store').toBeTruthy();
        await app.callMethod(storeId, 'add', [{id: recordId, name: 'Gamma'}]);

        // The real gesture: select the target's cell and press Enter.
        await targetCell.click();

        await page.keyboard.press('Enter');

        // The editor must embody exactly the target cell, not the namesake the general lookup would answer.
        await expect.poll(async () => page.evaluate(recordId => {
            const input = document.activeElement,
                  cell  = input?.closest?.('.neo-grid-cell');

            return input?.tagName === 'INPUT' && !!input.closest('.neo-grid-editor') &&
                cell?.dataset.field === 'name' && cell?.dataset.recordId === recordId
        }, recordId), {message: 'the first Enter opens the editor ON THE TARGET, not on the namesake', timeout: 10000}).toBe(true);

        // Commit with the keyboard.
        await page.keyboard.press('Control+a');
        await page.keyboard.type('Alpha v2');
        await page.keyboard.press('Enter');

        // The commit rewrote the target and left the namesake untouched: read the live store through the bridge.
        await expect.poll(async () => {
            const inspected = await app.inspectStore(storeId, 20, 0),
                  items     = inspected.items.map(item => item.data || item);

            return `${items.find(item => item.id === 'A')?.name}|${items.find(item => item.name === 'Gamma')?.id}`
        }, {message: 'the commit rewrites Alpha and leaves the namesake untouched', timeout: 10000})
            .toBe('Alpha v2|' + recordId)
    })
});
