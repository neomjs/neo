import {test, expect} from '../../fixtures.mjs';

test('Basic keeps editing separate from opt-in selection across drag, resize and recycled rows (#25134)', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 700});
    await page.goto('/examples/scheduler/basic/index.html');

    const bar    = page.locator('.neo-timeline-bar[data-event-id="ev-3"]'),
          chosen = page.locator('.neo-timeline-bar[aria-pressed="true"]'),
          editor = page.locator('.neo-timeline-event-editor'),
          view   = page.locator('.neo-scheduler .neo-grid-view');

    await bar.click();
    await expect(bar).not.toHaveAttribute('aria-pressed');
    await bar.press('Enter');
    await expect(editor).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();

    const worker = page.workers().find(candidate => candidate.url().includes('worker/App'));

    await worker.evaluate(() => {
        const scheduler = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.className === 'Neo.scheduler.Container');

        scheduler.selectableEvents = true;
        scheduler.store.add(Array.from({length: 60}, (_, i) => ({id: 'extra-' + i, name: 'Room ' + i})));
        scheduler.eventStore.add({id: 'last', resourceId: 'extra-59', startDate: '2026-11-09T05:00Z', endDate: '2026-11-09T08:00Z'})
    });
    await expect(bar).toHaveAttribute('aria-pressed', 'false');

    for (const target of [bar, bar.locator('.neo-resizable-end')]) {
        const box = await target.boundingBox(),
              x   = box.x + box.width / 2,
              y   = box.y + box.height / 2;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 60, y, {steps: 5});
        await expect(page.locator('.neo-dragproxy')).toBeVisible();
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(bar).toHaveAttribute('aria-pressed', 'false')
    }

    await bar.click();
    await expect(chosen).toHaveAttribute('data-event-id', 'ev-3');
    await view.evaluate(el => el.scrollTop = el.scrollHeight);
    await expect(page.locator('.neo-timeline-bar[data-event-id="last"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(bar).toHaveCount(0);
    await expect(chosen).toHaveCount(0);
    await view.evaluate(el => el.scrollTop = 0);
    await expect(chosen).toHaveAttribute('data-event-id', 'ev-3')
});
