import {test, expect} from '../../fixtures.mjs';

const FIXTURE = '/test/playwright/component/apps/calendar-basic/index.html',
      WEEK    = '.neo-calendar-weekcomponent:not(.neo-calendar-daycomponent)';

test.use({timezoneId: 'UTC'});

/**
 * @summary Opens the fixed-date Calendar fixture with caller-provided event records and waits for its initial scroll.
 * @param {Object} page
 * @param {Object[]} records
 * @returns {Promise<Object>} The week view locator
 */
async function open(page, records) {
    await page.setViewportSize({width: 1680, height: 1080});
    await page.route(/\/calendar-basic\/data\/events\.json(?:\?|$)/, route => route.fulfill({json: records}));
    await page.goto(FIXTURE);

    const root = page.locator(WEEK).first();
    await expect(root).toBeVisible();
    await expect.poll(() => root.evaluate(el => {
        const columns  = el.querySelector('.neo-c-w-column-container'),
              scroller = el.querySelector('.neo-c-w-scrollcontainer'),
              buffer   = columns.getBoundingClientRect().width / 3;

        return buffer > 0 && Math.abs(scroller.scrollLeft - buffer) < 2
    })).toBe(true);

    return root
}

/**
 * @summary Measures an all-day bar, its lane and the centre of the following rendered day column.
 * @param {Object} root
 * @param {String} title
 * @returns {Promise<Object>} Pointer and lane geometry
 */
async function measureBar(root, title) {
    const bar = root.locator('.neo-allday-event', {hasText: title});
    await expect(bar).toBeVisible();

    return bar.evaluate(el => {
        const box     = el.getBoundingClientRect(),
              lanes   = el.parentElement.getBoundingClientRect(),
              view    = el.closest('.neo-calendar-weekcomponent'),
              columns = [...view.querySelectorAll('.neo-c-w-column')].map(column => {
                  const {left, right, width} = column.getBoundingClientRect();
                  return {left, right, width}
              }),
              x       = box.left + box.width / 2,
              index   = columns.findIndex(column => x >= column.left && x < column.right),
              target  = columns[index + 1];

        return {
            laneBottom: lanes.bottom,
            laneTop   : lanes.top,
            targetX   : target.left + target.width / 2,
            x,
            y         : box.top + box.height / 2
        }
    })
}

test('Week moves an all-day bar with a real pointer and cancels the next drag with Escape (#24518)', async ({page}) => {
    const root = await open(page, [{
              allDay    : true,
              calendarId: 1,
              endDate   : '2024-07-21T23:59:00Z',
              id        : 1,
              startDate : '2024-07-21T00:00:00Z',
              title     : 'Release freeze'
          }]),
          viewId = await root.getAttribute('id'),
          appWorker = () => page.workers().find(worker => worker.url().includes('worker/App')),
          readDates = () => appWorker().evaluate(id => {
              const record = globalThis.Neo.get(id).eventStore.get(1);
              return [record.startDate.toISOString(), record.endDate.toISOString(), record.allDay]
          }, viewId),
          movedDates = ['2024-07-22T00:00:00.000Z', '2024-07-22T23:59:00.000Z', true];

    await expect.poll(() => appWorker()?.evaluate(id =>
        (globalThis.Neo?.manager?.DomEvent?.items?.[id]?.['drag:start']?.length ?? 0) > 0, viewId)).toBe(true);

    await page.screenshot({path: test.info().outputPath('24518-before.png'), fullPage: true});

    let from = await measureBar(root, 'Release freeze');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.targetX, from.y, {steps: 15});

    const proxy = page.locator('.neo-dragproxy');
    await expect(proxy).toHaveCount(1);
    await expect(page.locator('body')).toHaveClass(/neo-cursor-move/);

    const proxyGeometry = await proxy.evaluate(el => {
        const {bottom, top} = el.getBoundingClientRect();
        return {bottom, parentIsLane: el.parentElement.classList.contains('neo-allday-lanes'), top}
    });
    expect(proxyGeometry.parentIsLane).toBe(true);
    expect(proxyGeometry.top).toBeGreaterThanOrEqual(from.laneTop);
    expect(proxyGeometry.bottom).toBeLessThanOrEqual(from.laneBottom + 1);

    await page.mouse.up();
    await expect(proxy).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
    await expect.poll(readDates).toEqual(movedDates);
    await page.screenshot({path: test.info().outputPath('24518-after.png'), fullPage: true});

    from = await measureBar(root, 'Release freeze');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.targetX, from.y, {steps: 15});
    await expect(proxy).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(proxy).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
    await page.mouse.up();

    await expect.poll(readDates).toEqual(movedDates)
});
