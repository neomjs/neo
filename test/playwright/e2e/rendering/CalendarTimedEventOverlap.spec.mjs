import {test, expect} from '../../fixtures.mjs';

const FIXTURE = '/test/playwright/component/apps/calendar-basic/index.html',
      WEEK    = '.neo-calendar-weekcomponent:not(.neo-calendar-daycomponent)',
      DAY     = '.neo-calendar-daycomponent';

test.use({timezoneId: 'UTC'});

/** @summary Builds a timed event on the fixed-date Calendar fixture. */
function event(id, title, start, end, day='21') {
    return {
        allDay    : false,
        calendarId: 1,
        endDate   : `2024-07-${day}T${end}:00Z`,
        id,
        startDate : `2024-07-${day}T${start}:00Z`,
        title
    }
}

/** @summary Waits for the visible day or week to finish its initial scroll. */
async function open(page, records, view) {
    await page.setViewportSize({width: 1680, height: 1080});
    await page.route(/\/calendar-basic\/data\/events\.json(?:\?|$)/, route => route.fulfill({json: records}));
    await page.goto(FIXTURE);
    await expect(page.locator(WEEK).first()).toBeVisible();

    if (view === DAY) {
        await page.getByRole('button', {name: 'Day', exact: true}).click()
    }

    const root = page.locator(view);
    await expectCentered(root);

    return root
}

/** @summary Waits for a mount or resize to center the visible columns in the buffered view. */
async function expectCentered(root) {
    await expect.poll(() => root.evaluate(el => {
        const columns  = el.querySelector('.neo-c-w-column-container'),
              scroller = el.querySelector('.neo-c-w-scrollcontainer'),
              buffer   = columns.getBoundingClientRect().width / 3;

        return buffer > 0 && Math.abs(scroller.scrollLeft - buffer) < 2
    })).toBe(true)
}

/** @summary Finds one named event and measures its actual card and title in the browser. */
function card(root, title) {
    return root.locator('.neo-event', {has: root.page().locator('.neo-event-title', {hasText: title})})
}

/** @summary Reads the geometry of a rendered card and checks whether its heading can receive a pointer. */
function measure(card) {
    return card.evaluate(el => {
        const {bottom, height, left, right, top, width} = el.getBoundingClientRect();

        const column = el.closest('.neo-c-w-column'),
              title  = el.querySelector('.neo-event-title'),
              range  = document.createRange();

        range.selectNodeContents(title);

        const text = range.getBoundingClientRect(),
              x    = text.left + Math.min(text.width, title.clientWidth) / 2,
              y    = text.top + text.height / 2;

        return {
            bottom, height, left, right, top, width, x, y,
            columnWidth: column.getBoundingClientRect().width,
            titleFits  : title.scrollWidth <= title.clientWidth,
            titleHit   : document.elementFromPoint(x, y)?.closest('.neo-event') === el
        }
    }, null, {timeout: 5000})
}

/** @summary Asserts that cards with a colliding title area use separate, individually hittable lanes. */
async function expectSeparateLanes(cards) {
    await expect(async () => {
        const boxes = (await Promise.all(cards.map(measure))).sort((a, b) => a.left - b.left);

        for (const [index, box] of boxes.entries()) {
            expect(box.titleHit, 'the heading is a pointer target').toBe(true);
            expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(1);
            expect(box.width).toBeLessThan(box.columnWidth);

            if (index > 0) {
                expect(box.left).toBeGreaterThanOrEqual(boxes[index - 1].right - 1)
            }
        }
    }).toPass({timeout: 5000})
}

test.describe('Calendar timed event overlap (#23148)', () => {
    for (const [name, view] of [['Day', DAY], ['Week', WEEK]]) {
        test(`${name} keeps overlapping headings and their click targets visible`, async ({page}) => {
            const root = await open(page, [
                      event(1, 'Alpha',    '08:00', '09:00'),
                      event(2, 'Beta',     '08:00', '10:00'),
                      event(3, 'Workshop', '10:00', '12:00'),
                      event(4, 'Call',     '11:00', '13:00'),
                      event(5, 'Near A',   '13:00', '14:00'),
                      event(6, 'Near B',   '13:05', '14:00'),
                      event(7, 'One',      '14:00', '15:00'),
                      event(8, 'Two',      '14:00', '15:30'),
                      event(9, 'Three',    '14:00', '16:00'),
                      event(10, 'Solo',    '16:00', '17:00')
                  ], view),
                  alpha    = card(root, 'Alpha'),
                  beta     = card(root, 'Beta'),
                  workshop = card(root, 'Workshop'),
                  call     = card(root, 'Call');

            await expectSeparateLanes([alpha, beta]);
            const pair = await Promise.all([alpha, beta].map(measure));
            expect(Math.abs(pair[0].top - pair[1].top)).toBeLessThan(1);

            const [earlier, later] = await Promise.all([workshop, call].map(measure));

            const ticks = await root.locator('.neo-c-w-timeaxis-item').evaluateAll(items =>
                items.slice(0, 2).map(item => item.getBoundingClientRect().top));
            const hourHeight = ticks[1] - ticks[0];

            expect(Math.abs(pair[0].height - hourHeight)).toBeLessThan(3);
            expect(Math.abs(pair[1].height - 2 * hourHeight)).toBeLessThan(3);
            expect(Math.abs(later.top - earlier.top - hourHeight)).toBeLessThan(2);
            expect(later.top).toBeGreaterThan(earlier.top);
            expect(later.top).toBeLessThan(earlier.bottom);
            expect(later.left).toBeGreaterThan(earlier.left);
            expect(later.left).toBeLessThan(earlier.right);
            expect(earlier.width).toBeGreaterThan(earlier.columnWidth / 2);
            expect(later.width).toBeGreaterThan(later.columnWidth / 2);

            await expectSeparateLanes(['Near A', 'Near B'].map(title => card(root, title)));
            await expectSeparateLanes(['One', 'Two', 'Three'].map(title => card(root, title)));

            const solo = await measure(card(root, 'Solo'));
            expect(solo.columnWidth - solo.width).toBeLessThan(3);

            const editor = page.locator('.neo-calendar-edit-event-container');
            for (const [title, box] of [['Workshop', earlier], ['Call', later]]) {
                expect(box.titleFits).toBe(true);
                expect(box.titleHit).toBe(true);
                await page.mouse.dblclick(box.x, box.y);
                await expect(editor.locator('input[name="title"]')).toHaveValue(title);
                await root.locator('.neo-calendar-timeaxis').click({position: {x: 12, y: 12}});
                await expect(editor).toBeHidden()
            }
        })
    }

    test('Week recomputes narrow lanes and both columns after moving a timed event', async ({page}) => {
        const root = await open(page, [
                  event(1, 'Workshop', '08:00', '10:00'),
                  event(2, 'Call',     '09:00', '11:00'),
                  event(3, 'Review',   '09:00', '10:00', '22')
              ], WEEK),
              workshop = card(root, 'Workshop'),
              call     = card(root, 'Call'),
              review   = card(root, 'Review'),
              viewId   = await root.getAttribute('id');

        const appWorker = () => page.workers().find(worker => worker.url().includes('worker/App'));

        const readDates = () => appWorker().evaluate(id => {
            const record = globalThis.Neo.get(id).eventStore.get(2);
            return [record.startDate.toISOString(), record.endDate.toISOString()]
        }, viewId);

        // The one-hour separation permits an inset at the wide size, but the same pair needs lanes at 1000px.
        const wideWidth = (await measure(call)).columnWidth;
        expect((await measure(call)).width).toBeGreaterThan(wideWidth / 2);

        await page.setViewportSize({width: 1000, height: 1080});
        await expectCentered(root);
        await expect.poll(async () => {
            const box = await measure(call);
            return box.columnWidth < wideWidth && box.width <= box.columnWidth / 2
        }).toBe(true);
        await expectSeparateLanes([workshop, call]);

        await page.setViewportSize({width: 1680, height: 1080});
        await expectCentered(root);
        await expect.poll(async () => (await measure(call)).width).toBeGreaterThan(wideWidth / 2);
        expect(await readDates()).toEqual(['2024-07-21T09:00:00.000Z', '2024-07-21T11:00:00.000Z']);

        await expect.poll(() => appWorker()?.evaluate(id =>
            (globalThis.Neo?.manager?.DomEvent?.items?.[id]?.['drag:start']?.length ?? 0) > 0, viewId)).toBe(true);

        const from = await measure(call),
              to   = await measure(review);

        expect(from.titleHit).toBe(true);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, from.y, {steps: 15});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect.poll(readDates).toEqual(['2024-07-22T09:00:00.000Z', '2024-07-22T11:00:00.000Z']);

        await expectSeparateLanes([call, review]);
        await expect.poll(async () => {
            const isolated = await measure(workshop);
            return isolated.columnWidth - isolated.width
        }).toBeLessThan(3)
    })
});
