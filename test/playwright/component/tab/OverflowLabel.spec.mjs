import {test, expect} from '@playwright/test';

const TAB_ID = 'overflow-label-tab-container';

let componentId = null;

/**
 * @summary Creates a full TabContainer whose Overflow plugin hides its trailing headers behind the floating control.
 * @param {Object} page
 * @param {Object} [options]
 * @param {Boolean} [options.withHeaderAction=false] Adds a persistent header action, so the strip must
 * reserve its rail beside the tabs.
 * @returns {Promise<String>}
 */
async function createTabContainer(page, {withHeaderAction = false} = {}) {
    const result = await page.evaluate(async ({id, withHeaderAction}) => {
        const loaded = await Neo.worker.App.loadModule({path: '../tab/plugin/Overflow.mjs'});

        if (!loaded.success) {
            throw new Error(`Overflow module load failed: ${loaded.error?.message}`)
        }

        return Neo.worker.App.createNeoInstance({
            activeIndex  : 0,
            headerToolbar: {
                plugins: [{ntype: 'plugin-tab-overflow'}],
                ...(withHeaderAction && {actions: [{action: 'settings', iconCls: 'fa fa-cog', showOnFocus: false}]})
            },
            height    : 240,
            id,
            importPath: '../tab/Container.mjs',
            items     : [
                ...Array.from({length: 7}, (_, index) => ({header: {text: `Tab ${index + 1}`}, ntype: 'component'})),
                {header: {text: 'Table'}, ntype: 'component'}
            ],
            ntype   : 'tab-container',
            parentId: 'component-test-viewport',
            width   : 380
        })
    }, {id: TAB_ID, withHeaderAction});

    if (!result.success) {
        throw new Error(`TabContainer creation failed: ${result.error.message}`)
    }

    return result.id
}

/**
 * @summary Navigates to the empty-viewport app and creates the default container. Each test replaces
 * `componentId` with its own instance id, so `afterEach` destroys exactly what the test created.
 * @param {Object} page
 * @param {Object} [options]
 * @returns {Promise<String>}
 */
async function setupContainer(page, options) {
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
    componentId = await createTabContainer(page, options);
    await page.waitForSelector(`#${componentId}`, {state: 'attached'});
    return componentId
}

/** @summary Pins that a visible tab which grows later is re-measured without a resize or a tab-set change. */
test.describe('Neo.tab.plugin.Overflow label changes', () => {
    test.beforeEach(async ({page}) => {
        await setupContainer(page)
    });

    test.afterEach(async ({page}) => {
        componentId && await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        componentId = null
    });

    test('a visible tab that grows pushes the tab that no longer fits into the menu', async ({page}) => {
        const control = page.locator('body > .neo-tab-overflow-control'),
              headers = page.locator(`#${componentId} .neo-tab-header-button`);

        await expect(control, 'the narrow bar hides its trailing headers behind the control').toBeVisible();

        const baselineMounted = await headers.count();

        // A first resize settles the bar's resting split, so the label change below is measured
        // without any pending recapture behind it: the drained recapture re-applies the same split
        expect((await page.evaluate(id => Neo.worker.App.setConfigs({id, width: 381}), componentId)).success).toBe(true);
        await expect.poll(async () => await headers.count(),
            {message: 'the resize recapture drained back onto the resting split'}).toBe(baselineMounted);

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
    });

    test('a header action keeps its box inside the bar while a visible tab grows', async ({page}) => {
        await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
        componentId = await setupContainer(page, {withHeaderAction: true});

        const action  = page.locator(`#${componentId} .neo-tab-header-toolbar .neo-button:not(.neo-tab-header-button)`),
              headers = page.locator(`#${componentId} .neo-tab-header-button`);

        await expect(action, 'the persistent header action renders on the bar').toBeVisible();

        const baselineMounted = await headers.count();

        // Growing the first header's text is neither a resize of the bar nor a tab-set change
        const firstId = await headers.first().getAttribute('id');
        expect((await page.evaluate(
            ({id, text}) => Neo.worker.App.setConfigs({id, text}),
            {id: firstId, text: 'Home and garden supplies for every season of the year'}
        )).success).toBe(true);

        // The strip re-partitions on the strength of the label change alone
        await expect.poll(async () => await headers.count(),
            {message: 'the re-partition withheld a tab for the grown label'}).toBeLessThan(baselineMounted);

        // The action's rail is reserved beside the tabs: its rendered box stays inside the bar's
        // right edge — the growth must push tabs into the menu, never the action out of the bar.
        // Polled: a measure window parks the strip's pre-partition geometry for a few frames, so a
        // single box read can catch the action at its un-repartitioned position mid-flight.
        await expect.poll(async () => {
            const actionBox  = await action.boundingBox(),
                  toolbarBox = await page.locator(`#${componentId} .neo-tab-header-toolbar`).boundingBox();

            if (!actionBox || !toolbarBox) return Infinity;

            return (actionBox.x + actionBox.width) - (toolbarBox.x + toolbarBox.width)
        }, {message: 'the action stays inside the toolbar\'s right edge'}).toBeLessThanOrEqual(1)
    })
});
