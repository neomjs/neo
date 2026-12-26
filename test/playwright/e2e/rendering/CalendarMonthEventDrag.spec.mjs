import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Verifies real-pointer dragging and Escape cancellation of events in the calendar week and month views.
 *
 * Both views scroll their container after mount: the week view scrolls horizontally to the active week
 * (`afterSetMounted`: a 100ms timeout, a DOM-rect round trip, then `scrollTo`), while the month view scrolls
 * vertically to the active month (`updateHeaderHeight(true)`: a timeout, a DOM-rect round trip, then `scrollTo`).
 * The spec waits for each mount scroll and `drag:start` listener registration before measuring coordinates.
 */
test.describe('Neo.calendar event drag, drop, and Escape cancel', () => {
    test('Escape mid-drag aborts the move in week and month views while a completed drop moves the event', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 720});
        await page.goto('/test/playwright/component/apps/calendar-basic/index.html');

        const getAppWorker = () => page.workers().find(w => w.url().includes('worker/App'));

        const readRecordDates = (viewId, eventId) => getAppWorker().evaluate(({viewId, eventId}) => {
            const view   = globalThis.Neo.get(viewId),
                  record = view.eventStore.get(globalThis.Neo.util.VDom.find(view.vdom, eventId).vdom.flag);

            return {
                endDate  : record.endDate.toISOString(),
                startDate: record.startDate.toISOString()
            };
        }, {viewId, eventId});

        // 1. Week view: wait for horizontal mount scroll and drag:start registration
        const weekFirstEvent = page.locator('.neo-calendar-weekcomponent .neo-event').first();
        await expect(weekFirstEvent).toBeVisible();

        await expect.poll(() => page.evaluate(() => {
            const week     = document.querySelector('.neo-calendar-weekcomponent'),
                  scroller = week?.querySelector('.neo-c-w-scrollcontainer'),
                  colCnt   = week?.querySelector('.neo-c-w-column-container');

            if (!scroller || !colCnt) return false;

            const expectedScrollLeft = colCnt.getBoundingClientRect().width / 3;
            return expectedScrollLeft > 0 && Math.abs(scroller.scrollLeft - expectedScrollLeft) < 2;
        }), {message: 'the week view scrolled to its active week'}).toBe(true);

        const weekTargets = await page.evaluate(() => {
            const weekCmp       = document.querySelector('.neo-calendar-weekcomponent'),
                  allColumns    = [...weekCmp.querySelectorAll('.neo-c-w-column')],
                  activeColumns = allColumns.slice(7, 14),
                  sourceCol     = activeColumns.find(col => col.querySelector('.neo-event')),
                  sourceIdx     = activeColumns.indexOf(sourceCol),
                  eventEl       = sourceCol.querySelector('.neo-event'),
                  targetCol     = activeColumns[sourceIdx + 1] || activeColumns[sourceIdx - 1],
                  eventRect     = eventEl.getBoundingClientRect(),
                  targetRect    = targetCol.getBoundingClientRect();

            return {
                endX       : targetRect.left + targetRect.width / 2,
                endY       : eventRect.top + eventRect.height / 2,
                eventId    : eventEl.id,
                sourceDayId: sourceCol.id,
                startX     : eventRect.left + eventRect.width / 2,
                startY     : eventRect.top + eventRect.height / 2,
                targetDayId: targetCol.id,
                weekId     : weekCmp.id
            };
        });

        expect(weekTargets.sourceDayId).not.toBe(weekTargets.targetDayId);
        expect(await page.evaluate(({startX, startY}) => document.elementFromPoint(startX, startY)?.closest('.neo-event')?.id, weekTargets),
            'the week press point hits the measured event').toBe(weekTargets.eventId);

        await expect.poll(() => getAppWorker()?.evaluate(weekId => {
            return (globalThis.Neo?.manager?.DomEvent?.items?.[weekId]?.['drag:start']?.length ?? 0) > 0;
        }, weekTargets.weekId)).toBe(true);

        const initialWeekDates = await readRecordDates(weekTargets.weekId, weekTargets.eventId);

        // 1a. Week view Escape mid-drag: record dates and DOM day remain unchanged
        await page.mouse.move(weekTargets.startX, weekTargets.startY);
        await page.mouse.down();
        await page.mouse.move(weekTargets.endX, weekTargets.endY, {steps: 15});

        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.keyboard.press('Escape');
        await page.mouse.up();

        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
        expect(await readRecordDates(weekTargets.weekId, weekTargets.eventId)).toEqual(initialWeekDates);
        await expect(page.locator(`#${weekTargets.sourceDayId} #${weekTargets.eventId}`)).toHaveCount(1);
        await expect(page.locator(`#${weekTargets.targetDayId} #${weekTargets.eventId}`)).toHaveCount(0);

        // 1b. Week view completed drop: moves the event to the target column and updates record dates
        await page.mouse.move(weekTargets.startX, weekTargets.startY);
        await page.mouse.down();
        await page.mouse.move(weekTargets.endX, weekTargets.endY, {steps: 15});

        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.mouse.up();

        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
        await expect(page.locator(`#${weekTargets.targetDayId} #${weekTargets.eventId}`)).toHaveCount(1);
        await expect(page.locator(`#${weekTargets.sourceDayId} #${weekTargets.eventId}`)).toHaveCount(0);
        expect(await readRecordDates(weekTargets.weekId, weekTargets.eventId)).not.toEqual(initialWeekDates);

        // 2. Month view: switch to Month and wait for vertical mount scroll
        await page.getByRole('button', {name: 'Month', exact: true}).click();

        const firstEvent = page.locator('.neo-calendar-monthcomponent .neo-event').first();
        await expect(firstEvent).toBeVisible();

        // The view's mount scroll targets the scroll container's height minus the days header's height
        await expect.poll(() => page.evaluate(() => {
            const month    = document.querySelector('.neo-calendar-monthcomponent'),
                  scroller = month.querySelector('.neo-c-m-scrollcontainer'),
                  header   = month.querySelector('.neo-days-header');

            return Math.abs(scroller.scrollTop - (scroller.getBoundingClientRect().height - header.getBoundingClientRect().height)) < 1
        }), {message: 'the month view scrolled to its active month'}).toBe(true);

        await firstEvent.scrollIntoViewIfNeeded();

        const dragTargets = await firstEvent.evaluate(el => {
            const monthCmp  = el.closest('.neo-calendar-monthcomponent'),
                  sourceDay = el.closest('.neo-day'),
                  weekRow   = el.closest('.neo-week'),
                  days      = [...weekRow.querySelectorAll(':scope > .neo-day')],
                  sourceIdx = days.indexOf(sourceDay),
                  targetDay = days[sourceIdx + 2] || days[sourceIdx - 2],
                  eventRect = el.getBoundingClientRect(),
                  dayRect   = targetDay.getBoundingClientRect();

            return {
                eventId    : el.id,
                monthId    : monthCmp.id,
                sourceDayId: sourceDay.id,
                targetDayId: targetDay.id,
                startX     : eventRect.left + eventRect.width / 2,
                startY     : eventRect.top + eventRect.height / 2,
                endX       : dayRect.left + dayRect.width / 2,
                endY       : dayRect.top + dayRect.height / 2
            };
        });

        expect(dragTargets.sourceDayId).not.toBe(dragTargets.targetDayId);
        expect(await page.evaluate(({startX, startY}) => document.elementFromPoint(startX, startY)?.closest('.neo-event')?.id, dragTargets),
            'the press point hits the measured event').toBe(dragTargets.eventId);

        await expect.poll(() => getAppWorker()?.evaluate(monthId => {
            return (globalThis.Neo?.manager?.DomEvent?.items?.[monthId]?.['drag:start']?.length ?? 0) > 0;
        }, dragTargets.monthId)).toBe(true);

        const initialMonthDates = await readRecordDates(dragTargets.monthId, dragTargets.eventId);

        // 2a. Month view Escape mid-drag: record dates and DOM day remain unchanged
        await page.mouse.move(dragTargets.startX, dragTargets.startY);
        await page.mouse.down();
        await page.mouse.move(dragTargets.endX, dragTargets.endY, {steps: 15});

        await expect(page.locator('body')).toHaveClass(/neo-drag-active/);
        await expect(page.locator('body')).toHaveClass(/neo-cursor-move/);
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.keyboard.press('Escape');
        await page.mouse.up();

        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
        expect(await readRecordDates(dragTargets.monthId, dragTargets.eventId)).toEqual(initialMonthDates);
        await expect(page.locator(`#${dragTargets.sourceDayId} #${dragTargets.eventId}`)).toHaveCount(1);
        await expect(page.locator(`#${dragTargets.targetDayId} #${dragTargets.eventId}`)).toHaveCount(0);

        // 2b. Month view completed drop: moves the event into the target day cell and updates record dates
        await page.mouse.move(dragTargets.startX, dragTargets.startY);
        await page.mouse.down();
        await page.mouse.move(dragTargets.endX, dragTargets.endY, {steps: 15});

        await expect(page.locator('body')).toHaveClass(/neo-drag-active/);
        await expect(page.locator('body')).toHaveClass(/neo-cursor-move/);
        await expect(page.locator('.neo-dragproxy')).toHaveCount(1);

        await page.mouse.up();

        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
        await expect(page.locator(`#${dragTargets.targetDayId} #${dragTargets.eventId}`)).toHaveCount(1);
        await expect(page.locator(`#${dragTargets.sourceDayId} #${dragTargets.eventId}`)).toHaveCount(0);
        expect(await readRecordDates(dragTargets.monthId, dragTargets.eventId)).not.toEqual(initialMonthDates);
    });

    test('month drops preserve chronological DOM order and the scrolled week window', async ({page}, info) => {
        await page.setViewportSize({width: 1280, height: 720});
        await page.goto('/test/playwright/component/apps/calendar-basic/index.html');
        await page.getByRole('button', {name: 'Month', exact: true}).click();

        const month    = page.locator('.neo-calendar-monthcomponent'),
              scroller = month.locator('.neo-c-m-scrollcontainer'),
              monthId  = await month.getAttribute('id');

        await expect(month.locator('.neo-event').first()).toBeVisible();
        await expect.poll(() => scroller.evaluate(el => {
            const header = el.closest('.neo-calendar-monthcomponent').querySelector('.neo-days-header');

            return Math.abs(el.scrollTop - (el.getBoundingClientRect().height - header.getBoundingClientRect().height)) < 1
        }), {message: 'the month view scrolled to its active month'}).toBe(true);

        const getAppWorker = () => page.workers().find(w => w.url().includes('worker/App'));

        await expect.poll(() => getAppWorker()?.evaluate(id => {
            return (globalThis.Neo?.manager?.DomEvent?.items?.[id]?.['drag:start']?.length ?? 0) > 0;
        }, monthId)).toBe(true);

        async function snapshot() {
            return scroller.evaluate(el => ({
                clientHeight: el.clientHeight,
                rows        : [...el.querySelectorAll(':scope > .neo-week')].map(row => row.id)
            }))
        }

        async function expectWindow(expected, message) {
            await expect.poll(async () => (await snapshot()).rows, {message}).toEqual(expected.rows)
        }

        const initial      = await snapshot(),
              headerHeight = await month.locator('.neo-days-header').evaluate(el => el.getBoundingClientRect().height),
              seat         = 2 * (initial.clientHeight - headerHeight) - 20;

        await scroller.evaluate((el, scrollTop) => {el.scrollTop = scrollTop}, seat);

        const seated = await snapshot(),
              box    = await scroller.boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 1);
        await expect.poll(async () => (await snapshot()).rows[0]).not.toBe(seated.rows[0]);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

        const shifted = await snapshot();

        expect(shifted.rows).not.toEqual(initial.rows);

        await getAppWorker().evaluate(id => {
            globalThis.Neo.get(id).eventStore.get(7).set({title: 'Breakfast edited'})
        }, monthId);
        await expect(month.locator('.neo-event', {hasText: 'Breakfast edited'})).toHaveCount(1);
        await expectWindow(shifted, 'a record edit preserves the shifted week window');

        const draggedEvent = month.locator('.neo-event').filter({hasText: 'Lunch Break 2'});
        await draggedEvent.scrollIntoViewIfNeeded();

        const beforeDrag = await snapshot();

        async function measureDraggedEvent() {
            return draggedEvent.evaluate(el => {
                const sourceDay = el.closest('.neo-day'),
                      days      = [...el.closest('.neo-week').querySelectorAll(':scope > .neo-day')],
                      targetDay = days[days.indexOf(sourceDay) - 1],
                      eventRect = el.getBoundingClientRect(),
                      dayRect   = targetDay.getBoundingClientRect(),
                      startX    = eventRect.left + eventRect.width / 2,
                      startY    = eventRect.top + eventRect.height / 2;

                return {
                    endX       : dayRect.left + dayRect.width / 2,
                    endY       : dayRect.top + dayRect.height / 2,
                    eventId    : el.id,
                    hit        : document.elementFromPoint(startX, startY)?.closest('.neo-event') === el,
                    sourceDayId: sourceDay.id,
                    startX,
                    startY,
                    targetDayId: targetDay.id
                }
            })
        }

        let drag, sourceScreenshotTaken = false;

        await expect.poll(async () => (drag = await measureDraggedEvent()).hit).toBe(true);
        expect(drag.sourceDayId).toBe(`${monthId}__day__2024-07-23`);
        expect(drag.targetDayId).toBe(`${monthId}__day__2024-07-22`);

        async function startDrag() {
            const sourceDay = page.locator(`#${drag.sourceDayId}`);

            await page.mouse.move(drag.startX, drag.startY);
            await page.mouse.down();
            await page.mouse.move(drag.startX + 10, drag.startY, {steps: 2});
            await expect(sourceDay.locator(':scope > .neo-dragproxy')).toHaveCount(1);

            if (!sourceScreenshotTaken) {
                sourceScreenshotTaken = true;
                await info.attach('month-drag-proxy-source-cell', {
                    body       : await sourceDay.screenshot(),
                    contentType: 'image/png'
                })
            }

            await page.mouse.move(drag.endX, drag.endY, {steps: 15});

            const targetDay = page.locator(`#${drag.targetDayId}`);
            await expect(targetDay.locator(':scope > .neo-dragproxy')).toHaveCount(1);

            return targetDay
        }

        let   targetDay   = await startDrag();
        const proxyLayout = await targetDay.evaluate(el => {
            const proxy = el.querySelector(':scope > .neo-dragproxy');

            return {
                dayNumberOrder: getComputedStyle(el.querySelector(':scope > .neo-day-number')).order,
                proxyIsLast   : el.lastElementChild === proxy,
                proxyOrder    : getComputedStyle(proxy).order
            }
        });

        expect(proxyLayout).toEqual({dayNumberOrder: '-2', proxyIsLast: true, proxyOrder: '-1'});

        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(page.locator(`#${drag.sourceDayId} #${drag.eventId}`)).toHaveCount(1);
        await expectWindow(beforeDrag, 'Escape preserves the shifted week window');

        await expect.poll(async () => (drag = await measureDraggedEvent()).hit).toBe(true);
        targetDay = await startDrag();
        await page.mouse.up();

        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await expect(targetDay.locator(`#${drag.eventId}`)).toHaveCount(1);
        await expectWindow(beforeDrag, 'a completed drop preserves the shifted week window');

        const domEventIds = await targetDay.locator(':scope > .neo-event').evaluateAll(events => events.map(event => event.id)),
              vdomEvents  = await getAppWorker().evaluate(({dayId, viewId}) => {
                  const view = globalThis.Neo.get(viewId),
                        day  = globalThis.Neo.util.VDom.find(view.vdom, dayId).vdom;

                  return day.cn.filter(node => node.cls?.includes('neo-event')).map(node => {
                      const record = view.eventStore.get(node.flag);

                      return {id: node.id, startDate: record.startDate.toISOString(), title: record.title}
                  })
              }, {dayId: drag.targetDayId, viewId: monthId});

        expect(domEventIds).toEqual(vdomEvents.map(event => event.id));
        expect(vdomEvents.map(event => event.title)).toEqual(['Breakfast edited', 'Lunch Break 1', 'Lunch Break 2']);
        expect(vdomEvents.map(event => event.startDate)).toEqual(
            [...vdomEvents.map(event => event.startDate)].sort()
        )
    });

    for (const timezoneId of ['Europe/Berlin', 'Pacific/Auckland']) {
        test.describe(`week-view drop in ${timezoneId}`, () => {
            test.use({timezoneId, viewport: {width: 1280, height: 720}});

            test('a week-view drop lands on the target column', async ({page}) => {
                await page.goto('/test/playwright/component/apps/calendar-basic/index.html');

                const weekLocator = page.locator('.neo-calendar-weekcomponent').first();
                await expect(weekLocator.locator('.neo-event').first()).toBeVisible();

                await expect.poll(() => page.evaluate(() => {
                    const week     = document.querySelector('.neo-calendar-weekcomponent'),
                        scroller = week?.querySelector('.neo-c-w-scrollcontainer'),
                        colCnt   = week?.querySelector('.neo-c-w-column-container');

                    if (!scroller || !colCnt) return false;

                    const expectedScrollLeft = colCnt.getBoundingClientRect().width / 3;
                    return expectedScrollLeft > 0 && Math.abs(scroller.scrollLeft - expectedScrollLeft) < 2;
                }), {message: 'the week view scrolled to its active week'}).toBe(true);

                const getAppWorker = () => page.workers().find(w => w.url().includes('worker/App'));
                const weekId       = await weekLocator.getAttribute('id');

                await expect.poll(() => getAppWorker().evaluate(id =>
                    (globalThis.Neo.manager.DomEvent.items?.[id]?.['drag:start']?.length ?? 0) > 0, weekId
                )).toBe(true);

                const measure = (eventId, selector = '.neo-event.neo-draggable') => page.evaluate(({weekId, eventId, selector}) => {
                    const weekCmp       = document.getElementById(weekId),
                        activeColumns = [...weekCmp.querySelectorAll('.neo-c-w-column')].slice(7, 14),
                        centerOf      = el => {
                            const r = el.getBoundingClientRect();
                            return {x: r.left + r.width / 2, y: r.top + r.height / 2};
                        },
                        isHittable    = el => {
                            const {x, y} = centerOf(el);
                            return document.elementFromPoint(x, y)?.closest('.neo-event') === el;
                        },
                        candidates    = eventId
                            ? [document.getElementById(eventId)].filter(Boolean)
                            : activeColumns.flatMap(col => [...col.querySelectorAll(selector)]),
                        eventEl       = candidates.find(isHittable);

                    if (!eventEl) return {hit: false};

                    const sourceCol = eventEl.closest('.neo-c-w-column'),
                        sourceIdx = activeColumns.indexOf(sourceCol),
                        targetCol = activeColumns[sourceIdx + 1] || activeColumns[sourceIdx - 1],
                        start     = centerOf(eventEl),
                        end       = centerOf(targetCol);

                    return {
                        hit        : true,
                        eventId    : eventEl.id,
                        sourceColId: sourceCol.id,
                        targetColId: targetCol.id,
                        startX     : start.x,
                        startY     : start.y,
                        endX       : end.x,
                        endY       : start.y
                    };
                }, {weekId, eventId, selector});

                let drag;

                // Pick a hittable event in the active week that takes a drag
                await expect.poll(async () => (drag = await measure()).hit,
                    {message: `${timezoneId}: an event in the active week is hittable`}).toBe(true);

                // A part of an event split over midnight takes no drag. Auckland's active week opens with one: the
                // fixture's Saturday event, 09:15 to 16:45 in Berlin, ends there on Sunday at 02:45.
                const eventCount = await weekLocator.locator('.neo-event').count(),
                      part       = await measure(null, '.neo-continues-before');

                expect(part.hit, `${timezoneId}: a part in the active week`).toBe(timezoneId === 'Pacific/Auckland');

                if (part.hit) {
                    await page.mouse.move(part.startX, part.startY);
                    await page.mouse.down();
                    await page.mouse.move(part.endX, part.endY, {steps: 15});
                    await page.mouse.up();
                }

                // Warm-up drag, cancelled with Escape
                await page.mouse.move(drag.startX, drag.startY);
                await page.mouse.down();
                await page.mouse.move(drag.endX, drag.endY, {steps: 15});
                await expect(page.locator('.neo-dragproxy')).toHaveCount(1);
                await page.keyboard.press('Escape');
                await page.mouse.up();
                await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
                await expect(page.locator('body')).not.toHaveClass(/neo-cursor-move/);
                await expect(page.locator(`#${drag.sourceColId} #${drag.eventId}`)).toHaveCount(1);

                // The warm-up ran behind the gesture on the part: the part kept its day and no event was added
                part.hit && await expect(page.locator(`#${part.sourceColId} #${part.eventId}`)).toHaveCount(1);
                await expect(weekLocator.locator('.neo-event')).toHaveCount(eventCount);

                // Escape re-renders the week view: measure the same event again
                const eventId = drag.eventId;
                await expect.poll(async () => (drag = await measure(eventId)).hit,
                    {message: `${timezoneId}: the event is hittable after the cancel`}).toBe(true);

                // Real drag, dropped
                await page.mouse.move(drag.startX, drag.startY);
                await page.mouse.down();
                await page.mouse.move(drag.endX, drag.endY, {steps: 15});
                await expect(page.locator('.neo-dragproxy')).toHaveCount(1);
                await page.mouse.up();
                await expect(page.locator('.neo-dragproxy')).toHaveCount(0);

                await expect(page.locator(`#${drag.targetColId} #${drag.eventId}`), timezoneId).toHaveCount(1);
                await expect(page.locator(`#${drag.sourceColId} #${drag.eventId}`), timezoneId).toHaveCount(0);
            });
        });
    }
});


