import {checkTimelineKeyboardNavigation} from '../utils/timelineKeyboardNavigation.mjs';
import {test, expect}                    from '../../fixtures.mjs';

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
    test(`default drag previews move and resize without changing a booking until release (${theme})`, async ({page, neuralLink}, testInfo) => {
        await page.goto(`/examples/scheduler/basic/index.html?theme=${theme}`);
        const bar = page.locator('.neo-timeline-bar[data-event-id="ev-3"]');
        await expect(bar).toBeVisible();
        const app         = await neuralLink.connectToApp('SchedulerBasic');
        const [scheduler] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
        expect((await app.getComponent(scheduler.id, ['eventDragZoneConfig'])).eventDragZoneConfig).toBeNull();
        await expect.poll(() => page.locator('.neo-scheduler').first().evaluate((el, cls) => !!el.closest(`.${cls}`), theme)).toBe(true);
        const read = async () => {
            const record = await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-3']);
            return [record.startDate, record.endDate, record.resourceId]
        };
        const initial = await read(), original = await bar.boundingBox();
        const proxy   = page.locator('.neo-dragproxy'),
              tooltip         = page.locator('.neo-tooltip');
        const assertUnchanged = async () => expect(await read()).toEqual(initial);

        // A real pointer move (including sweeps completing inside Pointer#delay = 100ms) displays a displaced preview without committing the event.
        const x = original.x + original.width / 2, y = original.y + original.height / 2;
        await page.mouse.move(x, y);
        await expect(tooltip).toContainText('Score mix');
        await page.mouse.down();
        await page.mouse.move(x + 60, y, {steps: 3});
        await expect(proxy).toBeVisible();
        await expect(tooltip).not.toBeVisible();
        await expect.poll(async () => (await proxy.boundingBox())?.x).toBeGreaterThan(original.x + 20);
        expect((await proxy.boundingBox()).width).toBeCloseTo(original.width, 0);
        await assertUnchanged();
        await testInfo.attach(`scheduler-${theme}-move`, {body: await page.screenshot(), contentType: 'image/png'});
        await page.keyboard.press('Escape');
        await expect(proxy).toHaveCount(0);
        await page.mouse.up();
        await assertUnchanged();
        await expect.poll(async () => (await bar.boundingBox())?.x).toBeCloseTo(original.x, 0);

        // Resize from the lower edge so the physical handle and its preview are tested.
        const handle = await bar.locator('.neo-resizable-end').boundingBox();
        const rx     = handle.x + handle.width / 2, ry = original.y + original.height * .8;
        await page.mouse.move(rx, ry);
        await expect(tooltip).toContainText('Score mix');
        await page.mouse.down();
        await page.mouse.move(rx + 60, ry, {steps: 3});
        await expect(proxy).toBeVisible();
        await expect(tooltip).not.toBeVisible();
        await expect.poll(async () => (await proxy.boundingBox())?.width).toBeGreaterThan(original.width + 20);
        expect((await proxy.boundingBox()).x).toBeCloseTo(original.x, 0);
        await assertUnchanged();
        await testInfo.attach(`scheduler-${theme}-resize`, {body: await page.screenshot(), contentType: 'image/png'});
        await page.keyboard.press('Escape');
        await expect(proxy).toHaveCount(0);
        await page.mouse.up();
        await assertUnchanged();
        await expect.poll(async () => (await bar.boundingBox())?.width).toBeCloseTo(original.width, 0);
    });
}

test('bookings move by keyboard and pointer and survive a reload', async ({page, neuralLink}) => {
    await page.goto('/examples/scheduler/basic/index.html');
    const bar   = page.locator('.neo-timeline-bar[data-event-id="ev-1"]');
    const other = page.locator('.neo-timeline-bar[data-event-id="ev-2"]');
    await expect(bar).toBeVisible();
    await expect(other).toBeVisible();
    await expect(bar).toHaveAttribute('data-lane-count', '2');
    const app         = await neuralLink.connectToApp('SchedulerBasic');
    const [scheduler] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    expect(scheduler.id).toBeTruthy();

    const header   = page.locator('.neo-scheduler .neo-grid-header-toolbar');
    const resource = await header.locator('.neo-grid-header-button.neo-locked-start').boundingBox();
    const timeline = await header.locator('.neo-timeline-header').boundingBox();
    expect(resource.y).toEqual(timeline.y);
    expect(resource.height).toEqual(timeline.height);
    expect(resource.height).toBeGreaterThanOrEqual((await header.first().boundingBox()).height - 2);

    // A single-lane booking exposes the full resize edge, including the area below its grip.
    const scoreMix = page.locator('.neo-timeline-bar[data-event-id="ev-3"]');
    const handle   = scoreMix.locator('.neo-resizable-end');
    const fullBar  = await scoreMix.boundingBox();
    const edge     = await handle.boundingBox();
    expect(edge.height).toBeGreaterThanOrEqual(fullBar.height - 2);
    const endX = edge.x + edge.width / 2, lowerY = fullBar.y + fullBar.height * 0.8;
    await page.mouse.move(endX, lowerY);
    await page.mouse.down();
    await page.mouse.move(endX + 30, lowerY, {steps: 12});
    const resizing = page.locator('.neo-dragproxy');
    await expect(resizing).toBeVisible();
    await expect.poll(async () => (await resizing.boundingBox())?.width).toBeCloseTo(fullBar.width + 30, 0);
    const resizePreview = await resizing.boundingBox();
    expect((await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-3'])).endDate).toBe('2026-11-09T08:00:00.000Z');
    await page.mouse.up();
    await expect.poll(async () => {
        const record = await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-3']);
        return [record.startDate, record.endDate, record.resourceId]
    }).toEqual(['2026-11-09T05:00:00.000Z', '2026-11-09T09:00:00.000Z', 'r-2']);
    await expect.poll(async () => (await scoreMix.boundingBox())?.width).toBeCloseTo(resizePreview.width, 0);

    await bar.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(async () => (await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-1'])).startDate)
        .toBe('2026-11-09T00:30:00.000Z');
    await expect(page.getByText('Saved on this device')).toBeVisible();

    const box       = await bar.boundingBox();
    const target    = page.locator('.neo-grid-row').filter({hasText: 'Mixing suite'});
    const targetBox = await target.boundingBox();
    expect(box).not.toBeNull();
    expect(targetBox).not.toBeNull();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 15, y, {steps: 5});
    const proxy = page.locator('.neo-dragproxy');
    await expect(proxy).toBeVisible();
    await expect(proxy.locator('.neo-scheduler-drag-preview'))
        .toHaveCSS('background-color', await bar.evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(page.locator('.neo-scheduler')).toHaveClass(/neo-is-dragging/);
    const firstProxy = await proxy.boundingBox();
    expect(firstProxy).not.toBeNull();
    await page.mouse.move(x + 60, targetBox.y + targetBox.height / 2, {steps: 15});
    await expect.poll(async () => (await proxy.boundingBox())?.x).toBeGreaterThan(firstProxy.x + 20);
    await expect(proxy).toBeVisible();
    const dropPreview = await proxy.boundingBox();
    expect((await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-1'])).startDate).toBe('2026-11-09T00:30:00.000Z');
    await page.mouse.up();
    await expect.poll(async () => {
        const record = await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-1']);
        return [record.startDate, record.resourceId]
    }).toEqual(['2026-11-09T02:30:00.000Z', 'r-2']);
    await expect.poll(async () => (await bar.boundingBox())?.x).toBeCloseTo(dropPreview.x, 0);
    await expect(proxy).toHaveCount(0);
    await expect(bar.locator('xpath=ancestor::*[contains(@class,"neo-grid-row")][1]'))
        .toHaveAttribute('data-record-id', await target.getAttribute('data-record-id'));
    await expect(page.getByText('Saved on this device')).toBeVisible();

    await bar.focus();
    await page.keyboard.press('Control+Shift+ArrowRight');
    await expect.poll(async () => (await app.callMethod(scheduler.id, 'resolveEventRecord', ['ev-1'])).endDate)
        .toBe('2026-11-09T07:00:00.000Z');
    await expect(page.getByText('Saved on this device')).toBeVisible();

    await page.reload();
    await expect(bar).toBeVisible();
    const restoredApp         = await neuralLink.connectToApp('SchedulerBasic');
    const [restoredScheduler] = await restoredApp.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    await expect.poll(async () => {
        const record = await restoredApp.callMethod(restoredScheduler.id, 'resolveEventRecord', ['ev-1']);
        return [record?.startDate, record?.endDate, record?.resourceId]
    }).toEqual(['2026-11-09T02:30:00.000Z', '2026-11-09T07:00:00.000Z', 'r-2']);
    await expect(bar).toHaveCSS('left', '75px')
});

test('Restore sample resets edits by keyboard, survives reload, preserves theme/scale/other storage, and allows later saves', async ({page, neuralLink}) => {
    const storageKey   = 'neo-examples-scheduler-studio-bookings-v1';
    const unrelatedKey = 'neo-examples-scheduler-unrelated-test-key';

    await page.goto('/examples/scheduler/basic/index.html?theme=neo-theme-neo-dark');
    const scoreMix = page.locator('.neo-timeline-bar[data-event-id="ev-3"]');
    const quartet  = page.locator('.neo-timeline-bar[data-event-id="ev-1"]');
    await expect(scoreMix).toBeVisible();
    await expect(quartet).toBeVisible();

    await page.evaluate(([key]) => window.localStorage.setItem(key, 'keep'), [unrelatedKey]);

    const hourBtn    = page.getByRole('button', {name: 'Hour'});
    const restoreBtn = page.getByRole('button', {name: 'Restore sample'});
    await expect(restoreBtn).toBeVisible();
    await hourBtn.click();
    await expect(hourBtn).toHaveClass(/pressed/);

    const app         = await neuralLink.connectToApp('SchedulerBasic');
    const [scheduler] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    const readRecord  = async (instance, schedId, eventId) => {
        const record = await instance.callMethod(schedId, 'resolveEventRecord', [eventId]);
        return [record?.startDate, record?.endDate, record?.resourceId]
    };

    const originalScoreMix = await readRecord(app, scheduler.id, 'ev-3');
    const originalQuartet  = await readRecord(app, scheduler.id, 'ev-1');

    // Move and resize bookings in Hour scale (15-minute snap), confirm saved in storage.
    await scoreMix.focus();
    await page.keyboard.press('Control+ArrowRight');
    await page.keyboard.press('Control+Shift+ArrowRight');
    await expect.poll(() => readRecord(app, scheduler.id, 'ev-3'))
        .toEqual(['2026-11-09T05:15:00.000Z', '2026-11-09T08:30:00.000Z', 'r-2']);

    await quartet.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(() => readRecord(app, scheduler.id, 'ev-1'))
        .toEqual(['2026-11-09T00:15:00.000Z', '2026-11-09T04:15:00.000Z', 'r-1']);
    await expect(page.getByText('Saved on this device')).toBeVisible();

    // Activate Restore sample via keyboard.
    await restoreBtn.focus();
    await expect(restoreBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Sample bookings restored')).toBeVisible();

    // Verify immediate restore, preserved theme & time scale, and surgical storage deletion.
    await expect.poll(() => readRecord(app, scheduler.id, 'ev-3')).toEqual(originalScoreMix);
    await expect.poll(() => readRecord(app, scheduler.id, 'ev-1')).toEqual(originalQuartet);
    await expect(hourBtn).toHaveClass(/pressed/);
    await expect.poll(() => page.locator('.neo-scheduler').first().evaluate(el => !!el.closest('.neo-theme-neo-dark'))).toBe(true);
    expect(await page.evaluate(([key]) => window.localStorage.getItem(key), [storageKey])).toBeNull();
    expect(await page.evaluate(([key]) => window.localStorage.getItem(key), [unrelatedKey])).toBe('keep');

    // Reload and verify the restored sample schedule persists.
    await page.reload();
    await expect(scoreMix).toBeVisible();
    const afterReloadApp         = await neuralLink.connectToApp('SchedulerBasic');
    const [afterReloadScheduler] = await afterReloadApp.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    await expect.poll(() => readRecord(afterReloadApp, afterReloadScheduler.id, 'ev-3')).toEqual(originalScoreMix);
    await expect.poll(() => readRecord(afterReloadApp, afterReloadScheduler.id, 'ev-1')).toEqual(originalQuartet);

    // A later intentional move saves and reloads normally without bringing back older cleared edits.
    await scoreMix.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(() => readRecord(afterReloadApp, afterReloadScheduler.id, 'ev-3'))
        .toEqual(['2026-11-09T05:30:00.000Z', '2026-11-09T08:30:00.000Z', 'r-2']);
    await expect(page.getByText('Saved on this device')).toBeVisible();

    await page.reload();
    await expect(scoreMix).toBeVisible();
    const finalApp         = await neuralLink.connectToApp('SchedulerBasic');
    const [finalScheduler] = await finalApp.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    await expect.poll(() => readRecord(finalApp, finalScheduler.id, 'ev-3'))
        .toEqual(['2026-11-09T05:30:00.000Z', '2026-11-09T08:30:00.000Z', 'r-2']);
    await expect.poll(() => readRecord(finalApp, finalScheduler.id, 'ev-1')).toEqual(originalQuartet);
});

test('Restore sample wins over an in-flight save and reports storage removal failures honestly', async ({page, neuralLink}) => {
    const storageKey = 'neo-examples-scheduler-studio-bookings-v1';

    await page.goto('/examples/scheduler/basic/index.html');
    const scoreMix   = page.locator('.neo-timeline-bar[data-event-id="ev-3"]');
    const restoreBtn = page.getByRole('button', {name: 'Restore sample'});
    await expect(scoreMix).toBeVisible();
    await expect(restoreBtn).toBeVisible();

    const app         = await neuralLink.connectToApp('SchedulerBasic');
    const [scheduler] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    const readScore   = async (instance, schedId) => {
        const record = await instance.callMethod(schedId, 'resolveEventRecord', ['ev-3']);
        return [record?.startDate, record?.endDate, record?.resourceId]
    };
    const originalScoreMix = await readScore(app, scheduler.id);

    // Hold the first storage write open so Restore sample is genuinely activated while saving is still in progress.
    await page.evaluate(() => {
        const addon = Neo.main.addon.LocalStorage;
        const orig  = addon.updateLocalStorageItem.bind(addon);
        window.__holdNextSave = true;
        window.__releaseSave  = null;
        addon.updateLocalStorageItem = opts => {
            if (window.__holdNextSave) {
                window.__holdNextSave = false;
                return new Promise(resolve => {
                    window.__releaseSave = () => {
                        orig(opts);
                        resolve()
                    }
                })
            }
            return orig(opts)
        }
    });

    await scoreMix.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect.poll(() => readScore(app, scheduler.id))
        .toEqual(['2026-11-09T05:30:00.000Z', '2026-11-09T08:30:00.000Z', 'r-2']);
    await expect(page.getByText('Saving…')).toBeVisible();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseSave === 'function')).toBe(true);

    // Activate Restore sample via keyboard (Space) while the earlier save is still pending.
    await restoreBtn.focus();
    await expect(restoreBtn).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(() => readScore(app, scheduler.id)).toEqual(originalScoreMix);

    // Release the slow save; the queued destroy must run after it and win on reload and in the status line.
    await page.evaluate(() => window.__releaseSave());
    await expect(page.getByText('Sample bookings restored')).toBeVisible();
    expect(await page.evaluate(([key]) => window.localStorage.getItem(key), [storageKey])).toBeNull();

    await page.reload();
    await expect(scoreMix).toBeVisible();
    const reloadedApp         = await neuralLink.connectToApp('SchedulerBasic');
    const [reloadedScheduler] = await reloadedApp.findInstances({className: 'Neo.scheduler.Container'}, ['id']);
    await expect.poll(() => readScore(reloadedApp, reloadedScheduler.id)).toEqual(originalScoreMix);

    // Move again so browser storage holds an edit, then force localStorage.removeItem to refuse.
    await scoreMix.focus();
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.getByText('Saved on this device')).toBeVisible();

    await page.evaluate(() => {
        Storage.prototype.removeItem = () => {
            throw new DOMException('Storage blocked', 'SecurityError')
        };
    });

    await restoreBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Sample restored here, but saved edits could not be cleared from browser storage')).toBeVisible();
    await expect(page.getByText('Sample bookings restored')).toHaveCount(0);
    await expect.poll(() => readScore(reloadedApp, reloadedScheduler.id)).toEqual(originalScoreMix);
});


test('scheduler/basic: native keyboard navigation does not write, and editing is explicit', async ({page, neuralLink}) => {
    await checkTimelineKeyboardNavigation({page, neuralLink}, {route: 'scheduler/basic', appName: 'SchedulerBasic', className: 'Neo.scheduler.Container', store: 'eventStore'})
});


test('scheduler/barRenderer: native keyboard navigation does not write, and editing is explicit', async ({page, neuralLink}) => {
    await checkTimelineKeyboardNavigation({page, neuralLink}, {route: 'scheduler/barRenderer', appName: 'SchedulerBarRenderer', className: 'Neo.scheduler.Container', store: 'eventStore', readOnly: true})
});


test('read-only timeline keyboard navigation materializes horizontal and vertical offscreen bars', async ({page, neuralLink}) => {
    await page.setViewportSize({width: 660, height: 325});
    await page.goto('/examples/scheduler/barRenderer/index.html');
    const view   = page.locator('.neo-grid-view'),
          active = page.locator('.neo-timeline-bar:focus'),
          key    = () => active.getAttribute('data-event-id'),
          row    = () => active.getAttribute('data-resource-id');

    await expect(view).toBeVisible();
    const app     = await neuralLink.connectToApp('SchedulerBarRenderer'),
          [owner] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']),
          read    = async () => (await app.callMethod(owner.id, 'eventStore.getRange', [0, 40]))
              .map(({id, startDate, endDate, resourceId}) => ({id, startDate, endDate, resourceId})),
          baseline = await read();

    expect(baseline).toHaveLength(40);
    await view.focus();
    await page.keyboard.press('Enter');
    await expect.poll(key).toBe('job-1');
    // Far right jobs lie outside the original visible center track.
    await expect(page.locator('.neo-timeline-bar[data-event-id="job-5"]')).not.toBeInViewport();

    for (let i = 2; i <= 5; i++) {
        await page.keyboard.press('ArrowRight');
        await expect.poll(key).toBe(`job-${i}`);
        await expect(active).toBeInViewport()
    }

    // Last press is not in the initial vertical viewport. Navigate logical resources, not recycled row ids.
    for (let i = 2; i <= 8; i++) {
        await page.keyboard.press('ArrowDown');
        await expect.poll(row).toBe(`press-${i}`);
        await expect(active).toBeInViewport()
    }

    await expect.poll(read).toEqual(baseline);
    await page.keyboard.press('Escape');
    await expect(view).toBeFocused()
});

test('focus follows the booking, the editor suppresses hover and each Escape returns one level', async ({page, neuralLink}) => {
    await page.goto('/examples/scheduler/basic/index.html');
    const view    = page.locator('.neo-grid-view'),
          first   = page.locator('[data-event-id="ev-1"].neo-timeline-bar'),
          second  = page.locator('[data-event-id="ev-2"].neo-timeline-bar'),
          tooltip = page.locator('.neo-tooltip'),
          editor  = page.locator('.neo-timeline-event-editor');

    await expect(first).toBeVisible();
    const app     = await neuralLink.connectToApp('SchedulerBasic'),
          [owner] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']),
          booking = await app.callMethod(owner.id, 'resolveEventRecord', ['ev-1']);

    await first.hover();
    await expect(tooltip).toBeVisible();
    const lines = (await tooltip.innerText()).split('\n');
    expect(lines).toEqual([booking.title, 'Recording studio', expect.any(String)]);
    await expect(first).toHaveAttribute('aria-label', `${lines[0]} (${lines[2]})`);

    await page.mouse.move(0, 0);
    await expect(tooltip).not.toBeVisible();
    await view.focus();
    await page.keyboard.press('Enter');
    await expect(first).toBeFocused();
    await expect(tooltip).toContainText(booking.title);
    await page.keyboard.press('ArrowRight');
    await expect(second).toBeFocused();
    await expect(tooltip).toContainText('Piano overdubs');
    await page.keyboard.press('Space');
    await expect(editor).toBeVisible();
    await expect(tooltip).not.toBeVisible();
    const {x, y} = await first.boundingBox();
    await page.mouse.move(x + 10, y + 5);
    await page.waitForTimeout(400);
    await expect(tooltip).not.toBeVisible();
    await page.mouse.move(0, 0);
    await page.keyboard.press('Escape');
    await expect(second).toBeFocused();
    await expect(tooltip).toContainText('Piano overdubs');
    await page.keyboard.press('Escape');
    await expect(tooltip).not.toBeVisible();
    await expect(view).toBeFocused()
});

test('sorting and replacing bookings retire stale details even when the bar key survives', async ({page, neuralLink}) => {
    await page.goto('/examples/scheduler/basic/index.html');
    const bar     = page.locator('.neo-timeline-bar[data-event-id="ev-1"]'),
          tooltip = page.locator('.neo-tooltip');

    await bar.hover();
    await expect(tooltip).toContainText('Quartet recording');
    const app     = await neuralLink.connectToApp('SchedulerBasic'),
          [owner] = await app.findInstances({className: 'Neo.scheduler.Container'}, ['id']);

    await app.callMethod(owner.id, 'store.sort', [{property: 'name', direction: 'ASC'}]);
    await expect(tooltip).not.toBeVisible();
    await page.mouse.move(0, 0);
    await bar.hover();
    await expect(tooltip).toContainText('Quartet recording');
    await app.setProperties(owner.id, {eventStore: {data: [{
        id: 'ev-1', resourceId: 'r-1', title: 'New session', startDate: '2026-11-09T00:00Z', endDate: '2026-11-09T04:00Z'
    }]}});
    await expect(tooltip).not.toBeVisible();
    await page.mouse.move(0, 0);
    await bar.hover();
    await expect(tooltip).toContainText('New session');
    const {x, y, width} = await bar.boundingBox();
    await page.mouse.move(x + width + 60, y + 10);
    await expect(tooltip).not.toBeVisible();

    // Keep the sorted row visible so hover cannot trigger a vertical scroll that dismisses the tooltip.
    await page.setViewportSize({width: 900, height: 720});
    await expect(bar).toBeInViewport({ratio: 1});
    await bar.hover();
    await expect(tooltip).toContainText('New session');
    await page.mouse.wheel(400, 0);
    await expect(bar).not.toBeInViewport();
    await expect(tooltip).not.toBeVisible()
});
