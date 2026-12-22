import {expect} from '../../fixtures.mjs';

/**
 * @summary Drives timeline navigation against real Neo models, using the existing Neural Link fixture.
 * @param {Object} fixtures
 * @param {Object} scenario
 */
export async function checkTimelineKeyboardNavigation({page, neuralLink}, {route, appName, className, store, readOnly, tree}) {
    await page.setViewportSize({width: 980, height: 600});
    await page.goto(`/examples/${route}/index.html`);
    const bars = page.locator('.neo-timeline-bar'),
          view = page.locator('.neo-grid-view');

    await expect(bars.first()).toBeVisible();
    const app     = await neuralLink.connectToApp(appName),
          [owner] = await app.findInstances({className}, ['id']),
          count   = (await app.getComponent(owner.id, [store]))[store].count,
          read    = async () => {
              const rows = tree
                  ? await app.callMethod(owner.id, 'collectAllTasks')
                  : await app.callMethod(owner.id, 'eventStore.getRange', [0, count]);

              return rows.map(({id, startDate, endDate, resourceId}) => ({id, startDate, endDate, resourceId}))
          },
          baseline = await read(),
          focused = () => page.locator('.neo-timeline-bar:focus'),
          key = () => focused().getAttribute('data-event-id'),
          row = () => focused().getAttribute('data-resource-id'),
          rowSelectionMatches = () => page.evaluate(() => {
              const focusedRow = document.activeElement?.closest('.neo-grid-row'),
                    selected   = document.querySelector('.neo-grid-row[aria-selected="true"]');
              return Boolean(focusedRow && selected && focusedRow.dataset.recordId === selected.dataset.recordId)
          });

    // The snapshots prove stored dates and resource identities; this observational probe additionally
    // refuses a transient write that gets restored before the next snapshot. No production config is changed.
    const worker = page.workers().find(worker => worker.url().includes('worker/App'));
    expect(worker).toBeTruthy();
    await worker.evaluate(ownerId => {
        const owner = Neo.getComponent(ownerId),
              store = owner.getTimelineRecordStore();
        globalThis.__timelineKeyboardWriteCount = 0;
        store.on('recordChange', () => globalThis.__timelineKeyboardWriteCount++)
    }, owner.id);
    const writes = () => worker.evaluate(() => globalThis.__timelineKeyboardWriteCount);

    expect(baseline.length).toBeGreaterThan(1);
    await expect(view).toHaveAttribute('tabindex', '0');
    await expect(page.locator('.neo-timeline-bar[tabindex="0"]')).toHaveCount(0);

    await view.focus();
    await page.keyboard.press('Enter');
    await expect(focused()).toHaveCount(1);
    const first = await key(), firstRow = await row();
    await page.keyboard.press('ArrowDown');
    await expect.poll(key).not.toBe(first);
    await expect.poll(row).not.toBe(firstRow);
    const second = await key(), secondRow = await row();
    await page.keyboard.press('ArrowRight');

    if (tree) {
        await expect.poll(key).toBe(second)
    } else {
        await expect.poll(key).not.toBe(second);
        await expect.poll(row).toBe(secondRow)
    }

    await expect.poll(rowSelectionMatches).toBe(true);
    await expect.poll(read).toEqual(baseline);
    const current = await key();

    if (readOnly) {
        await page.keyboard.press('Control+ArrowRight');
        await page.keyboard.press('Control+Shift+ArrowLeft');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await expect(page.locator('.neo-timeline-event-editor:visible')).toHaveCount(0);
        await expect.poll(read).toEqual(baseline)
    } else {
        await page.keyboard.press('Space');
        const editor  = page.locator('.neo-timeline-event-editor:visible'),
              endTime = editor.locator('input[name="endDate__time"]');
        await expect(editor).toBeVisible();
        const value = await endTime.inputValue();
        await endTime.fill(value === '12:45' ? '13:45' : '12:45');
        await endTime.press('Tab');
        await page.keyboard.press('Escape');
        await expect.poll(key).toBe(current);
        await expect.poll(read).toEqual(baseline)
    }

    await page.keyboard.press('Escape');
    await expect(view).toBeFocused();
    await expect.poll(writes).toBe(0);
    await expect(page.locator('.neo-timeline-bar[tabindex="0"]')).toHaveCount(0)
}
