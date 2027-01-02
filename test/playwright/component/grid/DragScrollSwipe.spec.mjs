import {test, expect} from '@playwright/test';

/**
 * A quick stroke of a finger, the way people swipe, over a grid on a phone. The browser takes every stroke that the
 * page leaves to it. Up and down it scrolls the rows itself. Sideways it has nothing to scroll, since the columns
 * follow the scrollbar below the view, so `Neo.main.addon.GridDragScroll` has to take that stroke with its first move.
 * Only trusted touches show this: synthetic events don't let the browser take anything.
 */
test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});

/**
 * @param {import('@playwright/test').Page} page
 * @param {String} url
 * @returns {Promise<Object>} the finger, and what it moved
 */
async function openGrid(page, url) {
    await page.goto(url);
    await expect(page.locator('.neo-grid-row').nth(3)).toBeVisible({timeout: 30000});
    await expect.poll(() => page.evaluate(() => Neo.main?.addon?.GridDragScroll?.registrations?.size ?? 0)).toBeGreaterThan(0);

    const cdp  = await page.context().newCDPSession(page),
          send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {touchPoints, type});

    return {
        /** A point on a cell, in a row that leaves the finger room in every direction. The first layout takes a moment. */
        async cellAt(selector) {
            const handle = await page.waitForFunction(selector => {
                for (const cell of document.querySelectorAll(selector)) {
                    const {height, x, y} = cell.getBoundingClientRect(),
                          point          = {x: Math.round(x + 40), y: Math.round(y + height / 2)};

                    if (point.y > 400 && point.y < 640 && cell.contains(document.elementFromPoint(point.x, point.y))) {
                        return point
                    }
                }
            }, selector);

            return handle.jsonValue()
        },

        /** Where the grid stands, once nothing moves it any more. */
        async position() {
            let previous = null;

            await expect.poll(async () => {
                const last = previous;

                previous = await page.evaluate(() => [
                    document.querySelector('.neo-grid-horizontal-scrollbar').scrollLeft,
                    document.querySelector('.neo-grid-view').scrollTop
                ]);

                return String(previous) === String(last)
            }, {intervals: [200], timeout: 10000}).toBe(true);

            return {columns: previous[0], rows: previous[1]}
        },

        /** Ten moves in `ms`. Without a `rest` the first one is on its way with the contact, however busy the page is. */
        async stroke({x, y}, {dx=0, dy=0, ms=100, rest=0}) {
            const move  = step => send('touchMove', {x: x + dx * step / 10, y: y + dy * step / 10}),
                  start = send('touchStart', {x, y});

            rest && await start.then(() => page.waitForTimeout(rest));
            await Promise.all([start, move(1)]);

            for (let step = 2; step <= 10; step++) {
                await page.waitForTimeout(ms / 10);
                await move(step)
            }

            await send('touchEnd')
        }
    }
}

test.describe('grid drag-to-scroll — a quick swipe on a phone', () => {
    const centre = '.neo-grid-body.neo-mouse-drag-scroll .neo-grid-cell',
          locked = '.neo-grid-body:not(.neo-mouse-drag-scroll) .neo-grid-cell';

    test('a swipe sideways moves the columns there and back and leaves the rows, also from a locked column', async ({page}) => {
        const grid = await openGrid(page, '/examples/grid/orderReviewDesk/index.html'),
              from = await grid.cellAt(centre);

        expect(await grid.position()).toEqual({columns: 0, rows: 0});

        // The finger drifts up a little, as a thumb does
        await grid.stroke({...from, x: 330}, {dx: -200, dy: -40});

        const left = await grid.position();
        expect(left.columns, 'the columns follow the finger').toBeGreaterThan(150);
        expect(left.rows, 'the rows stay').toBe(0);

        await grid.stroke({...from, x: 100}, {dx: 120});
        expect((await grid.position()).columns, 'and back').toBeLessThan(left.columns - 80);

        const before = (await grid.position()).columns;
        await grid.stroke({...await grid.cellAt(locked), x: 110}, {dx: -100});
        expect((await grid.position()).columns, 'a locked column stands still, but takes the swipe').toBeGreaterThan(before + 60)
    });

    test('a swipe up stays with the browser and leaves the columns', async ({page}) => {
        const grid = await openGrid(page, '/examples/grid/orderReviewDesk/index.html');

        await page.evaluate(() => {
            window.takenByBrowser = 0;
            document.addEventListener('pointercancel', () => window.takenByBrowser++, {capture: true})
        });

        await grid.stroke(await grid.cellAt(centre), {dx: -30, dy: -200});

        const {columns, rows} = await grid.position();
        expect(rows).toBeGreaterThan(120);
        expect(columns).toBe(0);
        expect(await page.evaluate(() => window.takenByBrowser)).toBe(1)
    });

    test('after a rest the finger moves the grid in every direction', async ({page}) => {
        const grid = await openGrid(page, '/examples/grid/orderReviewDesk/index.html');

        await grid.stroke({...await grid.cellAt(centre), x: 330}, {dx: -160, dy: -80, ms: 250, rest: 200});

        const {columns, rows} = await grid.position();
        expect(columns).toBeGreaterThan(100);
        expect(rows).toBeGreaterThan(40)
    });

    test('a grid whose columns all fit leaves a swipe sideways to the page', async ({page}) => {
        const grid = await openGrid(page, 'test/playwright/component/apps/grid-focus/index.html');

        await page.evaluate(() => {
            window.takenByPage = [];
            window.addEventListener('touchmove', event => window.takenByPage.push(event.defaultPrevented), {passive: true})
        });

        await grid.stroke({...await grid.cellAt(centre), x: 300}, {dx: -180});

        const prevented = await page.evaluate(() => window.takenByPage);
        expect(prevented.length).toBeGreaterThan(0);
        expect(prevented).not.toContain(true)
    })
});
