import {test, expect} from '@playwright/test';

/**
 * @summary A list that opens again from its data leaves the focus where the person is.
 *
 * Run: npm run test-components -- list/SavedFocus
 */
test('a list built from the data of a used list does not take the focus', async ({page}) => {
    // A dedicated App worker, so that the test can reach the running list
    await page.route('**/examples/list/base/neo-config.json', async route => {
        const response = await route.fetch();

        await route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
    });

    await page.goto('/examples/list/base/index.html');

    const items = page.locator('.neo-example-container .neo-list-item'),
          field = page.locator('input[type="number"]').first();

    await items.nth(1).click();
    await expect(items.nth(1)).toBeFocused();

    const worker = page.workers().find(worker => worker.url().includes('/worker/App'));

    const focusIndex = await worker.evaluate(() => Object.values(Neo.apps)[0].mainView.exampleComponent.focusIndex);

    expect(focusIndex).toBe(1);

    await field.click();
    await expect(field).toBeFocused();

    const {id, oldId} = await worker.evaluate(() => {
        const view   = Object.values(Neo.apps)[0].mainView,
              list   = view.exampleComponent,
              parent = list.parent,
              index  = parent.items.indexOf(list),
              data   = JSON.parse(JSON.stringify(list.toConfig())),
              oldId  = list.id;

        parent.remove(list);

        return {id: parent.insert(index, data).id, oldId}
    });

    expect(id).not.toBe(oldId);
    await expect(page.locator(`[id="${oldId}"]`)).toHaveCount(0);
    await expect(page.locator(`[id="${id}"] .neo-list-item`).nth(1)).toBeVisible();

    // A list asks for the focus when it mounts. This answer from the main thread comes after that request.
    await expect.poll(() => worker.evaluate(id => Neo.getComponent(id).mounted, id)).toBe(true);
    await worker.evaluate(async id => {
        const {windowId} = Neo.getComponent(id);

        await Neo.main.DomAccess.getBoundingClientRect({id, windowId})
    }, id);

    await expect(field).toBeFocused()
});
