import {test, expect} from '@playwright/test';

const TAB_ID = 'overflow-label-tab-container';

let componentId = null;

/**
 * @summary Creates a full TabContainer whose Overflow plugin hides its trailing headers behind the floating control.
 * @param {Object} page
 * @returns {Promise<String>}
 */
async function createTabContainer(page) {
    const result = await page.evaluate(async id => {
        const loaded = await Neo.worker.App.loadModule({path: '../tab/plugin/Overflow.mjs'});

        if (!loaded.success) {
            throw new Error(`Overflow module load failed: ${loaded.error?.message}`)
        }

        return Neo.worker.App.createNeoInstance({
            activeIndex  : 0,
            headerToolbar: {plugins: [{ntype: 'plugin-tab-overflow'}]},
            height       : 240,
            id,
            importPath   : '../tab/Container.mjs',
            items        : [
                ...Array.from({length: 7}, (_, index) => ({header: {text: `Tab ${index + 1}`}, ntype: 'component'})),
                {header: {text: 'Table'}, ntype: 'component'}
            ],
            ntype   : 'tab-container',
            parentId: 'component-test-viewport',
            width   : 380
        })
    }, TAB_ID);

    if (!result.success) {
        throw new Error(`TabContainer creation failed: ${result.error.message}`)
    }

    return result.id
}

/** @summary Pins that a visible tab which grows later is re-measured without a resize or a tab-set change. */
test.describe('Neo.tab.plugin.Overflow label changes', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});
        componentId = await createTabContainer(page);
        await page.waitForSelector(`#${componentId}`, {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        componentId && await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        componentId = null
    });

    test('a visible tab that grows pushes the tab that no longer fits into the menu', async ({page}) => {
        const control = page.locator('body > .neo-tab-overflow-control'),
              headers = page.locator(`#${componentId} .neo-tab-header-button`);

        await expect(control, 'the narrow bar hides its trailing headers behind the control').toBeVisible();

        // A first resize settles the bar's resting split, so the label change below is measured
        // without any pending recapture behind it
        expect((await page.evaluate(id => Neo.worker.App.setConfigs({id, width: 381}), componentId)).success).toBe(true);
        await page.waitForTimeout(150);

        const baselineMounted = await headers.count();

        // Growing the first header's text is neither a resize of the bar nor a tab-set change
        const firstId = await headers.first().getAttribute('id');
        const result  = await page.evaluate(
            ({id, text}) => Neo.worker.App.setConfigs({id, text}),
            {id: firstId, text: 'Home and garden supplies for every season of the year'}
        );
        expect(result.success).toBe(true);

        // The grown tab is measured on the strength of its label change alone: the strip re-partitions
        await expect.poll(async () => await headers.count(),
            {message: 'the tab that no longer fits left the bar'}).toBeLessThan(baselineMounted);

        // What left the bar is reachable behind the control: the grown tab stays (active never hides),
        // and the menu holds exactly the tabs the strip no longer fits beside the previously hidden one
        await control.click();
        const menuItems    = page.locator('.neo-tab-overflow-menu:visible .neo-list-item'),
              afterMounted = await headers.count();

        await expect(menuItems.filter({hasText: 'Table'}), 'the previously hidden tab stays reachable').toHaveCount(1);
        await expect(menuItems.filter({hasNotText: 'Table'}),
            'the menu reaches every tab the strip no longer fits').toHaveCount(7 - afterMounted)
    })
});
