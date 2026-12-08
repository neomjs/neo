import {test, expect} from '../../fixtures.mjs';

/**
 * Real-pointer drag on an unscheduled Gantt row schedules the task; Neural Link reads the dates.
 */
test('dragging an unscheduled Gantt row schedules the task via Neural Link', async ({page, neuralLink}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto('/examples/gantt/basic/index.html?theme=neo-theme-neo-light');
    await expect(page.locator('.neo-timeline-bar[data-event-id="shed"]')).toBeVisible();

    const app     = await neuralLink.connectToApp('GanttBasic');
    const [gantt] = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']);
    await app.setProperties(gantt.id, {animateCascade: false});

    // Clear dates on a leaf with no dependency edges so the row becomes an empty neo-draggable track
    await page.workers().find(w => w.url().includes('worker/App')).evaluate(() => {
        const gantt = [...Neo.manager.Instance.items.values()].find(i => i.className === 'Neo.gantt.Container');
        const record = gantt.store.get('shed');
        record.set({startDate: null, endDate: null});
    });

    await expect(page.locator('.neo-timeline-bar[data-event-id="shed"]')).toHaveCount(0);
    const track = page.locator('.neo-timeline-track.neo-draggable');
    await expect(track).toHaveCount(1);
    const box = await track.boundingBox();
    expect(box).toBeTruthy();

    const y       = box.y + box.height / 2;
    const preview = page.locator('.neo-dragproxy');
    await page.mouse.move(box.x + 96, y);
    await page.mouse.down();
    // the Mouse sensor arms once delay AND minDistance are both satisfied
    await page.waitForTimeout(130);
    await page.mouse.move(box.x + 96 + 12, y, {steps: 4});
    await expect(preview).toBeVisible();
    const firstBox = await preview.boundingBox();
    expect(firstBox).toBeTruthy();
    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['shed']);
        return task?.startDate == null && task?.endDate == null;
    }).toBe(true);
    await page.mouse.move(box.x + 168, y, {steps: 12});
    const secondBox = await preview.boundingBox();
    expect(secondBox).toBeTruthy();
    expect(secondBox.width !== firstBox.width || secondBox.x !== firstBox.x).toBe(true);
    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['shed']);
        return task?.startDate == null && task?.endDate == null;
    }).toBe(true);
    await page.mouse.up();

    // Expected dates from the example time axis at the drag offsets (not invented px/ISO).
    const expected = await page.workers().find(w => w.url().includes('worker/App')).evaluate(() => {
        const gantt = [...Neo.manager.Instance.items.values()].find(i => i.className === 'Neo.gantt.Container');
        const axis = gantt.timeAxis;
        const startDate = axis.snap(axis.offsetToDate(96));
        const endDate = axis.snap(axis.offsetToDate(168));
        return {start: startDate.toISOString(), end: endDate.toISOString()};
    });

    await expect.poll(async () => {
        const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['shed']);
        return Boolean(task?.startDate && task?.endDate);
    }).toBe(true);

    const task = await app.callMethod(gantt.id, 'resolveTaskRecord', ['shed']);
    expect(new Date(task.startDate).toISOString()).toBe(expected.start);
    expect(new Date(task.endDate).toISOString()).toBe(expected.end);
    expect(new Date(task.endDate).getTime()).toBeGreaterThan(new Date(task.startDate).getTime());
    await expect(page.locator('.neo-timeline-bar[data-event-id="shed"]')).toBeVisible();

    // Reused zone must not keep _emptyTrackSeed: ordinary milestone drag uses the clone path.
    const milestone = page.locator('.neo-gantt-bar-milestone[data-event-id="water-ready"]');
    await expect(milestone).toBeVisible();
    const mbox = await milestone.boundingBox();
    expect(mbox).toBeTruthy();
    const previewAfter = page.locator('.neo-dragproxy');
    await page.mouse.move(mbox.x + mbox.width / 2, mbox.y + mbox.height / 2);
    await page.mouse.down();
    // the Pointer sensor arms once delay AND minDistance are both satisfied
    await page.waitForTimeout(130);
    await page.mouse.move(mbox.x + mbox.width / 2 + 12, mbox.y + mbox.height / 2, {steps: 4});
    await expect(previewAfter).toBeVisible();
    await expect(previewAfter.locator('.neo-gantt-bar-milestone')).toBeVisible();
    await page.mouse.move(mbox.x + mbox.width / 2 + 40, mbox.y + mbox.height / 2, {steps: 8});
    await expect(previewAfter.locator('.neo-gantt-bar-milestone')).toBeVisible();
    await page.mouse.up();
});
