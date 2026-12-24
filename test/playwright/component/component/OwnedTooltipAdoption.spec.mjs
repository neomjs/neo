import {test, expect} from '@playwright/test';

/**
 * A component may be preconstructed while it has neither app nor window. Its dedicated tooltip is outside the
 * owner's VDOM tree, so adoption needs to supply that tooltip's rendering context too.
 */
test('a preconstructed target brings its dedicated tooltip into the adopted window', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && /App Worker:|initVnode error/.test(message.text())) errors.push(message.text())
    });
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeVisible();
    const worker = page.workers().find(worker => worker.url().includes('/worker/App'));
    expect(worker).toBeTruthy();
    const receipt = await worker.evaluate(async () => {
        await import('/src/tooltip/Base.mjs');
        const {default: Button} = await import('/src/button/Base.mjs'),
              owner             = Neo.create(Button, {
                  id     : 'adopted-tooltip-target', text: 'Tooltip target', style: {width: '180px'},
                  tooltip: {ownInstance: true, text: 'Dedicated adopted tooltip', showDelay: 0}
              }),
              tooltip = owner.tooltip,
              before = {appName: tooltip.appName, windowId: tooltip.windowId};
        Neo.getComponent('component-test-viewport').add(owner);
        return {before, owner: {appName: owner.appName, windowId: owner.windowId},
            tooltip: {appName: tooltip.appName, windowId: tooltip.windowId, id: tooltip.id}, same: owner.tooltip === tooltip}
    });
    expect(receipt.before).toEqual({appName: null, windowId: null});
    expect(receipt.owner.appName).toBeTruthy();
    expect(receipt.owner.windowId).toBeTruthy();
    expect(receipt.same).toBe(true);
    expect(receipt.tooltip.appName).toBe(receipt.owner.appName);
    expect(receipt.tooltip.windowId).toBe(receipt.owner.windowId);
    const target  = page.getByText('Tooltip target', {exact: true}),
          tooltip = page.locator(`[id="${receipt.tooltip.id}"]`);
    await expect(target).toBeVisible();
    await target.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('Dedicated adopted tooltip');
    expect(errors).toEqual([])
});

test('a preconstructed Gantt renders its delegated bar tooltip after adoption', async ({page}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error' && /App Worker:|initVnode error/.test(message.text())) errors.push(message.text())
    });
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeVisible();
    const worker = page.workers().find(worker => worker.url().includes('/worker/App'));
    expect(worker).toBeTruthy();
    const receipt = await worker.evaluate(async () => {
        const {default: Gantt}     = await import('/src/gantt/Container.mjs'),
              {default: TaskStore} = await import('/src/gantt/TaskStore.mjs'),
              chart                = Neo.create(Gantt, {
                  id      : 'adopted-tooltip-gantt', flex: 1,
                  store   : Neo.create(TaskStore, {data: [{id: 'survey', title: 'Adopted survey', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-10T00:00:00Z'}]}),
                  timeAxis: {start: '2026-11-09', end: '2026-11-12', timeZone: 'UTC', tickUnit: 'day'}
              }),
              tooltip = chart.barTooltipInstance,
              before = {appName: tooltip.appName, windowId: tooltip.windowId};
        Neo.getComponent('component-test-viewport').add(chart);
        return {before, chart: {appName: chart.appName, windowId: chart.windowId},
            tooltip: {appName: tooltip.appName, windowId: tooltip.windowId, id: tooltip.id}, same: chart.barTooltipInstance === tooltip}
    });
    expect(receipt.before).toEqual({appName: null, windowId: null});
    expect(receipt.same).toBe(true);
    expect(receipt.tooltip.appName).toBe(receipt.chart.appName);
    expect(receipt.tooltip.windowId).toBe(receipt.chart.windowId);
    const bar     = page.locator('.neo-timeline-bar[data-event-id="survey"]'),
          tooltip = page.locator(`[id="${receipt.tooltip.id}"]`);
    await expect(bar).toBeVisible();
    await bar.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('Adopted survey');
    expect(errors).toEqual([])
});
