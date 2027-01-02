import {test, expect} from '../../fixtures.mjs';

const
    EXAMPLE_URL = '/examples/scheduler/dragAndResize/index.html',
    THEMES      = [
        'neo-theme-neo-dark',
        'neo-theme-neo-light',
        'neo-theme-light',
        'neo-theme-dark',
        'neo-theme-cyberpunk'
    ];

/**
 * @summary Resolves the dedicated App Worker for the current page.
 * @param {import('@playwright/test').Page} page
 * @returns {import('@playwright/test').Worker}
 */
function getAppWorker(page) {
    const worker = page.workers().find(candidate => candidate.url().includes('worker/App'));

    if (!worker) {
        throw new Error('App Worker not found for SchedulerDragAndResize')
    }

    return worker
}

/**
 * @summary Reads an event record and active scheduler state directly from the App Worker.
 * @param {import('@playwright/test').Page} page
 * @param {String} eventId
 * @returns {Promise<{endDate: String, minimumDuration: Number, resourceId: String, snapMinutes: Number, startDate: String, title: String, vanCount: Number}>}
 */
async function readWorkerBooking(page, eventId) {
    await expect.poll(() => page.workers().some(w => w.url().includes('worker/App'))).toBe(true);

    return getAppWorker(page).evaluate(id => {
        const
            scheduler = [...globalThis.Neo.manager.Instance.items.values()]
                .find(inst => inst.className === 'Neo.scheduler.Container'),
            record    = scheduler?.resolveEventRecord(id);

        return {
            endDate        : record?.endDate?.toISOString() ?? null,
            minimumDuration: scheduler?.minimumDuration ?? null,
            resourceId     : record?.resourceId ?? null,
            snapMinutes    : scheduler?.timeAxis?.snapMinutes ?? null,
            startDate      : record?.startDate?.toISOString() ?? null,
            title          : record?.title ?? null,
            vanCount       : scheduler?.store?.getCount() ?? 0
        }
    }, eventId)
}

test.describe('Scheduler dragAndResize example', () => {
    test('re-plans stops across vans on 15m and 30m snap grids, clamps resize at minimumDuration, and supports keyboard rescheduling', async ({page}) => {
        const consoleErrors = [];
        page.on('console', msg => {
            if (msg.type() === 'error') {
                consoleErrors.push(msg.text())
            }
        });
        page.on('pageerror', err => consoleErrors.push(err.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(EXAMPLE_URL);

        // AC-1: Opens on the depot's day with all ten vans and an instructional status prompt
        await expect(page.locator('.neo-scheduler .neo-grid-cell.neo-locked-start')).toHaveCount(10);
        await expect(page.locator('.neo-scheduler .neo-timeline-track')).toHaveCount(10);
        await expect(page.locator('.depot-status-pill')).toHaveText('Ready');
        await expect(page.locator('.depot-status-text')).toContainText('Drag Stop 14 onto Van 3');

        const initial = await readWorkerBooking(page, 'stop-14');
        expect(initial).toEqual({
            endDate        : '2026-11-20T07:45:00.000Z',
            minimumDuration: 30,
            resourceId     : 'van-4',
            snapMinutes    : 15,
            startDate      : '2026-11-20T07:15:00.000Z',
            title          : 'Stop 14',
            vanCount       : 10
        });

        // Drag Stop 9 right +132 px (preview Moving), return to start, and release -> status restores Ready
        const stop9 = page.locator('.neo-timeline-bar[data-event-id="stop-9"]');
        await expect(stop9).toBeVisible();
        const
            stop9Box = await stop9.boundingBox(),
            s9X      = stop9Box.x + stop9Box.width / 2,
            s9Y      = stop9Box.y + stop9Box.height / 2;

        await page.mouse.move(s9X, s9Y);
        await page.mouse.down();
        await page.mouse.move(s9X + 132, s9Y, {steps: 10});
        await expect(page.locator('.depot-status-pill')).toHaveText('Moving');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 9 → Van 3, 09:30 to 10:45');
        await page.mouse.move(s9X, s9Y, {steps: 10});
        await page.mouse.up();
        await expect(page.locator('.depot-status-pill')).toHaveText('Ready');
        await expect(page.locator('.depot-status-text')).toContainText('Drag Stop 14 onto Van 3');

        // AC-2 & AC-4: Drag Stop 14 from Van 4 (07:15–07:45) onto Van 3 near ~10:17 (snaps to 10:15 on 15-min grid)
        const stop14  = page.locator('.neo-timeline-bar[data-event-id="stop-14"]');
        const van3Row = page.locator('.neo-scheduler .neo-grid-row').filter({hasText: 'Van 3'}).first();
        await expect(stop14).toBeVisible();
        await expect(van3Row).toBeVisible();

        const
            stopBox = await stop14.boundingBox(),
            van3Box = await van3Row.boundingBox(),
            startX  = stopBox.x + stopBox.width / 2,
            startY  = stopBox.y + stopBox.height / 2,
            // +180 min at 2.2 px/min = 396 px; +401 px (+182.3 min) must snap cleanly to +180 min (10:15)
            dropX   = startX + 401,
            dropY   = van3Box.y + van3Box.height / 2;

        // 30-min Stop 14 label renders whole without ellipsis truncation
        const labelFits = await stop14.locator('.neo-timeline-bar-label').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
        expect(labelFits).toBe(true);

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(dropX, dropY, {steps: 14});

        const proxy = page.locator('.neo-dragproxy');
        await expect(proxy).toBeVisible();
        await expect(page.locator('.depot-status-pill')).toHaveText('Moving');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 10:15 to 10:45');
        await expect.poll(() => stop14.evaluate(el => getComputedStyle(el).borderTopStyle)).toBe('dashed');

        await page.mouse.up();
        await expect(proxy).toHaveCount(0);

        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate   : '2026-11-20T10:45:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T10:15:00.000Z'
        });
        await expect(page.locator('.depot-status-pill')).toHaveText('Moved');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 10:15 to 10:45');

        // Pull right edge of already-30-min Stop 14 inward -> clamps at 30m (no change) and restores Moved on release
        const
            clampBox  = await stop14.boundingBox(),
            clampEdge = await stop14.locator('.neo-resizable-end').boundingBox(),
            cx        = clampEdge.x + clampEdge.width / 2,
            cy        = clampBox.y + clampBox.height * 0.75;

        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx - 60, cy, {steps: 8});
        await expect(page.locator('.depot-status-pill')).toHaveText('Resizing');
        await page.mouse.up();
        await expect(page.locator('.depot-status-pill')).toHaveText('Moved');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 10:15 to 10:45');

        // Resize right edge outward by ~+16.4 min (+36 px at 2.2 px/min) -> grows in 15-min steps to 11:00 (45 min)
        const
            movedBox = await stop14.boundingBox(),
            endEdge  = await stop14.locator('.neo-resizable-end').boundingBox(),
            rx       = endEdge.x + endEdge.width / 2,
            ry       = movedBox.y + movedBox.height * 0.75;

        await page.mouse.move(rx, ry);
        await page.mouse.down();
        await page.mouse.move(rx + 36, ry, {steps: 10});
        await expect(proxy).toBeVisible();
        await expect(page.locator('.depot-status-pill')).toHaveText('Resizing');
        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate   : '2026-11-20T11:00:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T10:15:00.000Z'
        });
        await expect(page.locator('.depot-status-pill')).toHaveText('Resized');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 10:15 to 11:00');

        // Resize right edge far left (-140 px, well past startDate) -> clamps at 30-min minimumDuration (10:15 to 10:45)
        const
            grownBox  = await stop14.boundingBox(),
            grownEdge = await stop14.locator('.neo-resizable-end').boundingBox(),
            shrinkX   = grownEdge.x + grownEdge.width / 2,
            shrinkY   = grownBox.y + grownBox.height * 0.75;

        await page.mouse.move(shrinkX, shrinkY);
        await page.mouse.down();
        await page.mouse.move(shrinkX - 140, shrinkY, {steps: 12});
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 10:15 to 10:45');
        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate   : '2026-11-20T10:45:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T10:15:00.000Z'
        });

        // Switch snap grid to 30m in toolbar and verify drag snaps to 30-minute boundary (11:00)
        const snap30 = page.locator('.depot-snap-btn').filter({hasText: '30m'});
        await snap30.click();
        await expect(snap30).toHaveClass(/pressed/);
        await expect.poll(async () => (await readWorkerBooking(page, 'stop-14')).snapMinutes).toBe(30);

        const
            clampedBox = await stop14.boundingBox(),
            move30X    = clampedBox.x + clampedBox.width / 2,
            move30Y    = clampedBox.y + clampedBox.height / 2;

        // +95 px (~43.2 min from 10:15 = 10:58) -> snaps to 07:00 + 240 min = 11:00 on 30-min grid
        await page.mouse.move(move30X, move30Y);
        await page.mouse.down();
        await page.mouse.move(move30X + 95, move30Y, {steps: 10});
        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate   : '2026-11-20T11:30:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T11:00:00.000Z'
        });
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 14 → Van 3, 11:00 to 11:30');

        // AC-3: Ordinary keyboard menu move and resize, then optional immediate shortcut clamping.
        await stop14.focus();
        const menu = page.getByRole('menu', {name: 'Scheduling commands'});
        await page.keyboard.press('Enter');
        await expect(menu.getByRole('menuitem', {name: 'Move earlier'})).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(menu).not.toBeVisible();
        await expect(stop14).toBeFocused();
        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate  : '2026-11-20T11:00:00.000Z',
            startDate: '2026-11-20T10:30:00.000Z'
        });

        await page.keyboard.press('Space');
        await expect(menu.getByRole('menuitem', {name: 'Move earlier'})).toBeFocused();
        await page.keyboard.press('End');
        await expect(menu.getByRole('menuitem', {name: 'Lengthen'})).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(menu).not.toBeVisible();
        await expect(stop14).toBeFocused();
        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate  : '2026-11-20T11:30:00.000Z',
            startDate: '2026-11-20T10:30:00.000Z'
        });

        await page.keyboard.press('Control+Shift+ArrowLeft');
        await page.keyboard.press('Control+Shift+ArrowLeft');
        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate  : '2026-11-20T11:00:00.000Z',
            startDate: '2026-11-20T10:30:00.000Z'
        });

        expect(consoleErrors).toEqual([])
    });

    test('an edge resize dragged diagonally into another van stays on its own row (#22126)', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(EXAMPLE_URL);

        const stop14 = page.locator('.neo-timeline-bar[data-event-id="stop-14"]');
        await expect(stop14).toBeVisible();

        const
            barBox  = await stop14.boundingBox(),
            endEdge = await stop14.locator('.neo-resizable-end').boundingBox(),
            rx      = endEdge.x + endEdge.width / 2,
            ry      = barBox.y + barBox.height / 2,
            proxy   = page.locator('.neo-dragproxy');

        // Grow by +36 px while drifting several rows down
        await page.mouse.move(rx, ry);
        await page.mouse.down();
        await page.mouse.move(rx + 36, ry + barBox.height * 4, {steps: 10});

        await expect(page.locator('.depot-status-pill')).toHaveText('Resizing');
        await expect(page.locator('.depot-status-text')).toContainText('Stop 14 → Van 4,');
        await expect.poll(async () => Math.abs((await proxy.boundingBox()).y - barBox.y)).toBeLessThan(2);

        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate   : '2026-11-20T08:00:00.000Z',
            resourceId: 'van-4'
        })
    });

    test('a van takes one stop at a time: a refused stop goes back and the status line says why', async ({page}) => {
        const consoleErrors = [];
        page.on('console', msg => msg.type() === 'error' && consoleErrors.push(msg.text()));
        page.on('pageerror', err => consoleErrors.push(err.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(EXAMPLE_URL);

        const
            menu    = page.getByRole('menu', {name: 'Scheduling commands'}),
            pill    = page.locator('.depot-status-pill'),
            reason  = 'Van 3 is at Stop 9 from 08:30 to 09:45',
            spoken  = page.locator('.neo-scheduler-live-region'),
            stop14  = page.locator('.neo-timeline-bar[data-event-id="stop-14"]'),
            text    = page.locator('.depot-status-text'),
            van3Row = page.locator('.neo-scheduler .neo-grid-row').filter({hasText: 'Van 3'}).first(),
            times   = async () => {
                const {endDate, resourceId, startDate} = await readWorkerBooking(page, 'stop-14');
                return `${resourceId} ${startDate.slice(11, 16)} ${endDate.slice(11, 16)}`
            },
            // 2.2 px per minute
            dragToVan3 = async minutes => {
                const box = await stop14.boundingBox(), row = await van3Row.boundingBox(), x = box.x + box.width / 2;

                await page.mouse.move(x, box.y + box.height / 2);
                await page.mouse.down();
                await page.mouse.move(x + minutes * 2.2, row.y + row.height / 2, {steps: 12});
                await expect(pill).toHaveText('Moving');
                await page.mouse.up()
            };

        await expect(stop14).toBeVisible();
        await expect(spoken).toHaveCount(0);

        const home = await stop14.boundingBox();

        // 07:15 + 75 minutes is 08:30, where Stop 9 stands
        await dragToVan3(75);
        await expect(pill).toHaveText('Refused');
        await expect(text).toHaveText(reason);
        await expect(spoken).toHaveText(reason);
        await expect.poll(() => stop14.boundingBox()).toEqual(home);
        expect(await times()).toBe('van-4 07:15 07:45');

        // 07:30 is free, and a stop may end when the next one starts
        await dragToVan3(15);
        await expect(pill).toHaveText('Moved');
        await expect(text).toHaveText('Stop 14 → Van 3, 07:30 to 08:00');

        await stop14.focus();
        await page.keyboard.press('Control+ArrowRight');
        await page.keyboard.press('Control+ArrowRight');
        await expect.poll(times).toBe('van-3 08:00 08:30');

        // One step more would reach into Stop 9, by the shortcut and by the menu
        await page.keyboard.press('Control+ArrowRight');
        await expect(pill).toHaveText('Refused');
        await expect(text).toHaveText(reason);

        await page.keyboard.press('Enter');
        await expect(menu.getByRole('menuitem', {name: 'Move earlier'})).toBeFocused();
        await page.keyboard.press('End');
        await expect(menu.getByRole('menuitem', {name: 'Lengthen'})).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(menu).not.toBeVisible();
        await expect(stop14).toBeFocused();
        await expect(pill).toHaveText('Refused');
        expect(await times()).toBe('van-3 08:00 08:30');

        expect(consoleErrors).toEqual([])
    });

    test('in RTL, start and end resize handles mirror onto the RTL time axis and resize their intended edges', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(EXAMPLE_URL);
        await page.evaluate(() => {
            document.documentElement.dir = 'rtl'
        });

        const stop9 = page.locator('.neo-timeline-bar[data-event-id="stop-9"]');
        await expect(stop9).toBeVisible();

        const
            startHandle = stop9.locator('.neo-resizable-start'),
            endHandle   = stop9.locator('.neo-resizable-end'),
            barBox      = await stop9.boundingBox(),
            startBox    = await startHandle.boundingBox(),
            endBox      = await endHandle.boundingBox(),
            barBorders  = await stop9.evaluate(bar => {
                const style = getComputedStyle(bar);
                return {
                    left : parseFloat(style.borderLeftWidth),
                    right: parseFloat(style.borderRightWidth)
                }
            });

        expect(Math.abs((startBox.x + startBox.width) - (barBox.x + barBox.width - barBorders.right)), 'start handle aligns with physical right padding edge in RTL').toBeLessThanOrEqual(1);
        expect(Math.abs(endBox.x - (barBox.x + barBorders.left)), 'end handle aligns with physical left padding edge in RTL').toBeLessThanOrEqual(1);
        expect(endBox.x, 'end handle stays left of start handle in RTL').toBeLessThan(startBox.x);

        const grips = await stop9.evaluate(bar => {
            const
                startAfter = getComputedStyle(bar.querySelector('.neo-resizable-start'), '::after'),
                endAfter   = getComputedStyle(bar.querySelector('.neo-resizable-end'), '::after');

            return {
                endLeft   : endAfter.left,
                startRight: startAfter.right
            }
        });
        expect(grips).toEqual({endLeft: '2px', startRight: '2px'});

        // Drag start handle right (+36 px at 2.2 px/min -> -15m: 08:30 -> 08:15, endDate stays 09:45)
        const
            sx = startBox.x + startBox.width / 2,
            sy = barBox.y + barBox.height / 2;

        await page.mouse.move(sx, sy);
        await page.mouse.down();
        await page.mouse.move(sx + 36, sy, {steps: 10});
        await expect(page.locator('.depot-status-pill')).toHaveText('Resizing');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 9 → Van 3, 08:15 to 09:45');
        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-9')).toMatchObject({
            endDate   : '2026-11-20T09:45:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T08:15:00.000Z'
        });

        // Drag end handle left (-36 px at 2.2 px/min -> +15m: 09:45 -> 10:00, startDate stays 08:15)
        const
            updatedBox = await stop9.boundingBox(),
            endEdge    = await endHandle.boundingBox(),
            ex         = endEdge.x + endEdge.width / 2,
            ey         = updatedBox.y + updatedBox.height / 2;

        await page.mouse.move(ex, ey);
        await page.mouse.down();
        await page.mouse.move(ex - 36, ey, {steps: 10});
        await expect(page.locator('.depot-status-pill')).toHaveText('Resizing');
        await expect(page.locator('.depot-status-text')).toHaveText('Stop 9 → Van 3, 08:15 to 10:00');
        await page.mouse.up();

        await expect.poll(() => readWorkerBooking(page, 'stop-9')).toMatchObject({
            endDate   : '2026-11-20T10:00:00.000Z',
            resourceId: 'van-3',
            startDate : '2026-11-20T08:15:00.000Z'
        })
    });

    test('restores sample stops and snap preset, restores focus to 15m, and announces committed changes only', async ({page}) => {
        const consoleErrors = [];
        page.on('console', msg => {
            if (msg.type() === 'error') {
                consoleErrors.push(msg.text())
            }
        });
        page.on('pageerror', err => consoleErrors.push(err.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(EXAMPLE_URL);

        const
            restoreBtn = page.locator('.depot-restore-btn'),
            liveRegion = page.locator('.depot-sr-only[role="status"][aria-live="polite"]'),
            snap15Btn  = page.locator('.depot-snap-btn', {hasText: '15m'}),
            snap30Btn  = page.locator('.depot-snap-btn', {hasText: '30m'});

        await expect(page.locator('.neo-scheduler .neo-grid-cell.neo-locked-start')).toHaveCount(10);
        await expect(restoreBtn).toBeDisabled();
        await expect(liveRegion).toHaveText('');

        // Selecting a non-default snap preset enables Restore sample
        await snap30Btn.click();
        await expect(snap30Btn).toHaveClass(/pressed/);
        await expect(restoreBtn).toBeEnabled();

        // Clicking Restore sample resets snap preset to 15m, disables itself, announces, and focuses 15m
        await restoreBtn.click();
        await expect(restoreBtn).toBeDisabled();
        await expect(snap15Btn).toHaveClass(/pressed/);
        await expect(liveRegion).toHaveText('Sample schedule restored.');
        await expect(snap15Btn).toBeFocused();

        // Drag Stop 14 onto Van 3: live region must NOT update mid-drag during Moving preview
        const
            stop14  = page.locator('.neo-timeline-bar[data-event-id="stop-14"]'),
            van3Row = page.locator('.neo-scheduler .neo-grid-row').filter({hasText: 'Van 3'}).first(),
            stopBox = await stop14.boundingBox(),
            van3Box = await van3Row.boundingBox(),
            startX  = stopBox.x + stopBox.width / 2,
            startY  = stopBox.y + stopBox.height / 2,
            dropX   = startX + 401,
            dropY   = van3Box.y + van3Box.height / 2;

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(dropX, dropY, {steps: 14});
        await expect(page.locator('.depot-status-pill')).toHaveText('Moving');
        await expect(liveRegion).toHaveText('Sample schedule restored.');

        await page.mouse.up();
        await expect(page.locator('.depot-status-pill')).toHaveText('Moved');
        await expect(liveRegion).toHaveText('Moved: Stop 14 → Van 3, 10:15 to 10:45');
        await expect(restoreBtn).toBeEnabled();

        // Restore sample resets Stop 14, status bar, button state, live region, and focus
        await restoreBtn.click();
        await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
            endDate    : '2026-11-20T07:45:00.000Z',
            resourceId : 'van-4',
            snapMinutes: 15,
            startDate  : '2026-11-20T07:15:00.000Z'
        });
        await expect(page.locator('.depot-status-pill')).toHaveText('Ready');
        await expect(page.locator('.depot-status-text')).toContainText('Drag Stop 14 onto Van 3');
        await expect(restoreBtn).toBeDisabled();
        await expect(liveRegion).toHaveText('Sample schedule restored.');
        await expect(snap15Btn).toBeFocused();
        expect(consoleErrors).toEqual([])
    });

    test('renders cleanly at 390x844 mobile and across all five shipped themes without console errors', async ({page}) => {
        const consoleErrors = [];
        page.on('console', msg => {
            if (msg.type() === 'error') {
                consoleErrors.push(msg.text())
            }
        });
        page.on('pageerror', err => consoleErrors.push(err.message));

        await page.setViewportSize({width: 390, height: 844});

        for (const theme of THEMES) {
            await page.goto(`${EXAMPLE_URL}?theme=${theme}`);
            await expect(page.locator('.neo-scheduler .neo-grid-cell.neo-locked-start')).toHaveCount(10);
            await expect.poll(() => page.locator('.depot-viewport').evaluate((el, cls) => el.classList.contains(cls), theme)).toBe(true);

            // No horizontal document overflow at 390x844
            const docFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
            expect(docFits, `${theme} fits 390px viewport without document overflow`).toBe(true);

            // Every toolbar snap button carries custom non-default styling
            const snapBg = await page.locator('.depot-snap-btn.pressed').evaluate(el => getComputedStyle(el).backgroundColor);
            expect(snapBg).not.toBe('rgba(0, 0, 0, 0)')
        }

        expect(consoleErrors).toEqual([])
    })
});

test('a stale command and a newly read-only owner cannot mutate a booking', async ({page}) => {
    await page.goto(EXAMPLE_URL);
    const stop = page.locator('.neo-timeline-bar[data-event-id="stop-14"]'),
        menu   = page.getByRole('menu', {name: 'Scheduling commands'});

    await expect(stop).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
    const worker = getAppWorker(page);
    await worker.evaluate(async () => {
        const {default: BarEditMenu} = await import('../timeline/BarEditMenu.mjs');
        class CustomMenu extends BarEditMenu {
            static config = {className: 'Neo.test.timeline.CustomMenu'}
        }
        const owner = [...Neo.manager.Instance.items.values()]
            .find(inst => inst.className === 'Neo.scheduler.Container');
        owner.barEditMenuConfig = {module: Neo.setupClass(CustomMenu), cls: ['custom-edit-menu']}
    });
    await stop.focus();
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitem', {name: 'Move earlier'})).toBeFocused();
    await expect(menu).toHaveClass(/custom-edit-menu/);
    const before = await readWorkerBooking(page, 'stop-14');

    const refused = await worker.evaluate(() => {
        const owner = [...Neo.manager.Instance.items.values()]
            .find(inst => inst.className === 'Neo.scheduler.Container'),
            commandMenu = owner.keyboardNavigation.editMenu,
            oldHandler = commandMenu.store.getAt(0).handler;

        // Same booking identity, but the menu opening belongs to the old resource.
        const first = owner.eventStore.get('stop-14');
        first.resourceId = 'van-3';
        oldHandler();
        const unchanged = first.startDate.toISOString();

        owner.keyboardEditable = false;
        oldHandler();
        return {unchanged, readOnly: first.startDate.toISOString()}
    });

    expect(refused).toEqual({unchanged: before.startDate, readOnly: before.startDate});
    await expect(menu).not.toBeVisible();
    await expect(stop).not.toHaveAttribute('aria-haspopup', 'menu');
    await stop.focus();
    await page.keyboard.press('Enter');
    await expect(menu).not.toBeVisible();
    await expect.poll(() => readWorkerBooking(page, 'stop-14')).toMatchObject({
        startDate: before.startDate, endDate: before.endDate, resourceId: 'van-3'
    })
});
