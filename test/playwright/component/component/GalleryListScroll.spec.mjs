import {expect, test} from '@playwright/test';

test.use({hasTouch: true, isMobile: true, viewport: {width: 390, height: 844}});

/**
 * @summary Boots the stock Gallery example, waits for Main's pan claim, and reads the selection as a column.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function bootGallery(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto('/examples/component/gallery/index.html');

    const gallery = page.locator('.neo-gallery').first();

    await expect(page.locator('.neo-gallery-item.neo-selected')).toHaveCount(1);

    const id     = await gallery.getAttribute('id'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await expect.poll(() => gallery.evaluate(node => {
        const gesture = Neo.main.addon.Gesture;
        if (!gesture) return false;

        const sequence = gesture.createSequence({
            composedPath: () => [node], isTrusted: false, target: node, timeStamp: performance.now(), type: 'touchstart'
        }, 'touch');

        return sequence.claims.get('pan')?.node === node && sequence.claims.get('swipe')?.node === node
    }), {message: 'Main registered the Gallery pan and swipe before input'}).toBe(true);

    const read = () => worker.evaluate(id => {
              const view  = Neo.get(id),
                    store = view.store,
                    index = store.indexOf(store.get(view.selectionModel.items[0])),
                    count = Math.min(view.maxItems, store.getCount());

              return {column: Math.floor(index / view.amountRows), columns: Math.ceil(count / view.amountRows),
                  depth: view.translateZ, index, spacing: view.getColumnSpacing()}
          }, id),
          seed = column => worker.evaluate(({column, id}) => {
              const view = Neo.get(id);

              view.selectionModel.select(view.getRecordId(view.store.getAt(column * view.amountRows)))
          }, {column, id}),
          box  = await gallery.boundingBox(),
          y    = Math.round(box.y + box.height * 0.55),
          cdp  = await page.context().newCDPSession(page),
          send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});

    // A stroke of `points` x positions, `stepMs` apart, then `restMs` still before the lift. Each event carries its
    // planned time, as the replay harness does, so a slow runner cannot stretch the speed the recognizer fits
    const stroke = async (points, {restMs=0, stepMs=16}={}) => {
        const start = Date.now() / 1000,
              touch = (type, ms, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints, timestamp: start + ms / 1000});

        await touch('touchStart', 0, [{id: 1, x: points[0], y}]);

        for (const [index, x] of points.slice(1).entries()) {
            await page.waitForTimeout(stepMs);
            await touch('touchMove', (index + 1) * stepMs, [{id: 1, x, y}])
        }

        restMs && await page.waitForTimeout(restMs);
        await touch('touchEnd', (points.length - 1) * stepMs + restMs, [])
    };

    // Settled once two reads 400 ms apart agree
    const settle = async () => {
        let previous = null;

        await expect.poll(async () => {
            const current = (await read()).column, same = current === previous;

            previous = current;
            return same
        }, {intervals: [400], timeout: 6000}).toBe(true);

        return previous
    };

    return {box, cdp, errors, gallery, id, read, seed, send, settle, stroke, worker, y}
}

test('a drag moves the selection with the finger by distance, back when it reverses, and no further without a flick (AC-1, AC-2)', async ({page}) => {
    const {box, cdp, errors, read, seed, send, settle, y} = await bootGallery(page);

    try {
        const {columns, spacing} = await read(),
              start              = Math.floor(columns / 2),
              x0                 = Math.round(box.x + box.width * 0.85);

        await seed(start);
        await expect.poll(async () => (await read()).column).toBe(start);

        // Two and a half column pitches to the left, slowly: two columns to the right
        await send('touchStart', {id: 1, x: x0, y});
        for (let step = 1; step <= 10; step++) {
            await page.waitForTimeout(30);
            await send('touchMove', {id: 1, x: Math.round(x0 - spacing * 2.5 * step / 10), y})
        }
        await expect.poll(async () => (await read()).column).toBe(start + 2);

        // Back by one pitch with the finger still down
        await send('touchMove', {id: 1, x: Math.round(x0 - spacing * 1.5), y});
        await expect.poll(async () => (await read()).column).toBe(start + 1);

        // A still finger before the lift publishes no swipe: the drag moved only as far as it went
        await page.waitForTimeout(150);
        await send('touchEnd');

        expect(await settle()).toBe(start + 1);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a flick carries the selection on, a faster one further, and it settles (AC-2)', async ({page}) => {
    const {box, cdp, errors, read, seed, settle, stroke} = await bootGallery(page);

    try {
        const {columns, spacing} = await read(),
              start              = 2,
              x0                 = Math.round(box.x + box.width * 0.8),
              moved              = [];

        for (const pitch of [2, 4]) {
            await seed(start);
            await expect.poll(async () => (await read()).column).toBe(start);

            // Four 16 ms samples covering `pitch` column pitches: twice the distance in the same time is twice the speed
            const travel = spacing * pitch;

            await stroke([0, 1, 2, 3, 4].map(step => Math.round(x0 - travel * step / 4)));
            moved.push(await settle() - start)
        }

        // Beyond the drag's own two columns, and further for the faster flick, without passing the last column
        expect(moved[0]).toBeGreaterThan(2);
        expect(moved[1]).toBeGreaterThan(moved[0]);
        expect(start + moved[1]).toBeLessThanOrEqual(columns - 1);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a touch stops the momentum, and a flick stops at the last column instead of wrapping (AC-3)', async ({page}) => {
    const {box, cdp, errors, read, seed, send, settle, stroke, y} = await bootGallery(page);

    try {
        const {columns, spacing} = await read(),
              x0                 = Math.round(box.x + box.width * 0.8),
              flick              = [0, 1, 2, 3, 4].map(step => Math.round(x0 - spacing * 3 * step / 4));

        await seed(1);
        await expect.poll(async () => (await read()).column).toBe(1);
        await stroke(flick, {stepMs: 12});
        await page.waitForTimeout(150);
        await send('touchStart', {id: 1, x: x0, y});

        const caught = await settle();

        await send('touchEnd');
        expect(caught).toBeLessThan(columns - 1);
        expect(await settle()).toBe(caught);

        await seed(columns - 3);
        await expect.poll(async () => (await read()).column).toBe(columns - 3);
        await stroke(flick, {stepMs: 12});

        expect(await settle()).toBe(columns - 1);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a drag at an incomplete edge stays on the current row (AC-3)', async ({page}) => {
    const {box, cdp, errors, gallery, id, read, stroke, worker} = await bootGallery(page);

    try {
        const firstX = Math.round(box.x + box.width * 0.82);

        // Three rows with 100 items leave an incomplete last column or row, depending on layout.
        for (const {index, orderByRow} of [{index: 97, orderByRow: false}, {index: 99, orderByRow: true}]) {
            const selectedId = await worker.evaluate(({id, index, orderByRow}) => {
                const view = Neo.get(id);

                view.set({maxItems: 100, orderByRow});

                const key = view.getRecordId(view.store.getAt(index));

                view.selectionModel.select(key);
                return view.getItemVnodeId(key)
            }, {id, index, orderByRow});

            const selected = gallery.locator('.neo-gallery-item.neo-selected');

            await expect(gallery.locator('.neo-gallery-item')).toHaveCount(100);
            await expect(selected).toHaveAttribute('id', selectedId);

            const {spacing} = await read();

            await stroke([0, 1, 2, 3, 4].map(step => Math.round(firstX - spacing * 1.45 * step / 4)), {restMs: 175, stepMs: 40});
            expect((await read()).index, `Order by row: ${orderByRow}`).toBe(index);
            await expect(selected).toHaveAttribute('id', selectedId)
        }
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('the catching tap\'s own click stays swallowed when WebKit reports it as a mouse click', async ({page}) => {
    const {box, cdp, errors, id, read, seed, send, settle, stroke, worker, y} = await bootGallery(page);

    try {
        const {spacing} = await read(),
              x0        = Math.round(box.x + box.width * 0.8),
              flick     = [0, 1, 2, 3, 4].map(step => Math.round(x0 - spacing * 3 * step / 4)),
              clicks    = () => worker.evaluate(id => Neo.get(id).itemClicks, id);

        await worker.evaluate(id => {
            const view = Neo.get(id);

            view.itemClicks = 0;
            view.on('itemClick', () => view.itemClicks++)
        }, id);

        await seed(1);
        await expect.poll(async () => (await read()).column).toBe(1);
        await stroke(flick, {stepMs: 12});
        await page.waitForTimeout(150);
        await send('touchStart', {id: 1, x: x0, y});
        await settle();

        // The tap's click as mobile WebKit dispatches it: `pointerType: 'mouse'`, `detail: 1`
        await worker.evaluate(id => Neo.get(id).onClick({detail: 1, id: `${id}__item`, pointerType: 'mouse'}), id);
        expect(await clicks()).toBe(0);

        await send('touchCancel');
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('after a cancelled touch caught a flick, the next mouse click selects on its first attempt', async ({page}) => {
    const {box, cdp, errors, gallery, read, seed, send, settle, stroke, y} = await bootGallery(page);

    try {
        const {spacing} = await read(),
              x0        = Math.round(box.x + box.width * 0.8),
              flick     = [0, 1, 2, 3, 4].map(step => Math.round(x0 - spacing * 3 * step / 4));

        await seed(1);
        await expect.poll(async () => (await read()).column).toBe(1);
        await stroke(flick, {stepMs: 12});
        await page.waitForTimeout(150);
        await send('touchStart', {id: 1, x: x0, y});
        await settle();
        await send('touchCancel');

        // An unselected item whose centre hit-tests to itself
        const target = await gallery.evaluate(node => {
            for (const item of node.querySelectorAll('.neo-gallery-item:not(.neo-selected)')) {
                const {height, left, top, width} = item.getBoundingClientRect(),
                      x                          = left + width / 2, y = top + height / 2;

                if (width > 20 && document.elementFromPoint(x, y)?.closest('.neo-gallery-item') === item) {
                    return {id: item.id, x, y}
                }
            }

            return null
        });

        expect(target, 'a hittable unselected item').toBeTruthy();
        await page.mouse.click(target.x, target.y);
        await expect(gallery.locator('.neo-gallery-item.neo-selected')).toHaveAttribute('id', target.id);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('pinch zoom keeps the selected item fixed and a fresh tap and drag work afterward', async ({page}) => {
    const {box, cdp, errors, gallery, id, read, seed, send, stroke, worker, y} = await bootGallery(page);

    try {
        const {columns, spacing} = await read(),
              start              = Math.floor(columns / 2),
              left               = Math.round(box.x),
              touch              = (id, x) => ({id, x: left + x, y}),
              settleRender       = () => gallery.evaluate(async node => {
                  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                  await Promise.allSettled(node.getAnimations({subtree: true})
                      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
                      .map(animation => animation.finished))
              });

        await expect(gallery).toHaveCSS('touch-action', 'pan-y');
        await seed(start);
        await expect.poll(async () => (await read()).column).toBe(start);
        await settleRender();

        const initial = await read();

        // The midpoint moves more than one column pitch during this spread.
        await send('touchStart', touch(1, 80), touch(2, 122));
        await send('touchMove', touch(1, 222), touch(2, 306));
        await expect.poll(async () => (await read()).depth).toBeGreaterThan(initial.depth + 380);
        expect((await read()).index).toBe(initial.index);

        await send('touchMove', touch(1, 225), touch(2, 246));
        await expect.poll(async () => (await read()).depth).toBeLessThan(initial.depth - 380);
        expect((await read()).index).toBe(initial.index);

        await send('touchEnd', touch(1, 225));
        await send('touchMove', touch(2, 130));
        await send('touchEnd');

        const afterPinch = await read();

        expect(afterPinch.index).toBe(initial.index);

        // The pinch's trailing click selects nothing
        await worker.evaluate(id => {
            const view  = Neo.get(id), store = view.store, index = store.indexOf(store.get(view.selectionModel.items[0])),
                  other = view.getItemVnodeId(view.getRecordId(store.getAt(index + view.amountRows)));

            view.onClick({id: other, detail: 1, path: [{id: other, cls: ['neo-gallery-item']}]})
        }, id);
        expect((await read()).index).toBe(initial.index);
        await settleRender();

        const tap = await gallery.evaluate(node => {
            const rect = node.getBoundingClientRect();

            for (let y = Math.round(rect.top + 30); y < Math.min(innerHeight, rect.bottom) - 10; y += 8) {
                for (let x = Math.round(rect.left + 25); x < Math.min(innerWidth, rect.right) - 10; x += 8) {
                    const item = document.elementFromPoint(x, y)?.closest('.neo-gallery-item');

                    if (item && node.contains(item) && !item.classList.contains('neo-selected')) return {x, y}
                }
            }

            return null
        });

        expect(tap).not.toBeNull();
        await send('touchStart', {id: 3, ...tap});
        await send('touchEnd');
        await expect.poll(async () => (await read()).index).not.toBe(initial.index);
        await settleRender();

        const beforeDrag = await read(),
              origin     = left + 300;

        await stroke(Array.from({length: 11}, (_, i) => Math.round(origin - spacing * 1.25 * i / 10)), {stepMs: 35, restMs: 120});
        await expect.poll(async () => (await read()).column).toBe(beforeDrag.column + 1);
        expect((await read()).depth).toBe(afterPinch.depth);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('after a pinch that dispatched no click, the first mouse click selects', async ({page}) => {
    const {box, cdp, errors, gallery, read, seed, send, y} = await bootGallery(page);

    try {
        const {columns} = await read(),
              start     = Math.floor(columns / 2),
              left      = Math.round(box.x),
              touch     = (id, x) => ({id, x: left + x, y});

        await seed(start);
        await expect.poll(async () => (await read()).column).toBe(start);

        const initial = await read();

        await send('touchStart', touch(1, 80), touch(2, 122));
        await send('touchMove', touch(1, 222), touch(2, 306));
        await expect.poll(async () => (await read()).depth).toBeGreaterThan(initial.depth + 380);
        await send('touchMove', touch(1, 225), touch(2, 246));
        await expect.poll(async () => (await read()).depth).toBeLessThan(initial.depth - 380);
        await send('touchEnd', touch(1, 225));
        await send('touchMove', touch(2, 130));
        await send('touchEnd');

        // A person moves from the touchscreen to the mouse; the pinch's lift marked only its own click
        // out-waits: `catchClickMs` (1000 ms) in src/component/Gallery.mjs, the window a pinch's lift marks
        await page.waitForTimeout(1100);

        // The depth change settles before an item is picked, so the click lands where it was aimed
        await gallery.evaluate(node => Promise.allSettled(node.getAnimations({subtree: true})
            .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
            .map(animation => animation.finished)));

        const target = await gallery.evaluate(node => {
            const rect = node.getBoundingClientRect();

            for (let y = Math.round(rect.top + 30); y < Math.min(innerHeight, rect.bottom) - 10; y += 8) {
                for (let x = Math.round(rect.left + 25); x < Math.min(innerWidth, rect.right) - 10; x += 8) {
                    const item = document.elementFromPoint(x, y)?.closest('.neo-gallery-item');

                    if (item && node.contains(item) && !item.classList.contains('neo-selected')) return {id: item.id, x, y}
                }
            }

            return null
        });

        expect(target, 'a hittable unselected item').toBeTruthy();
        await page.mouse.click(target.x, target.y);
        await expect(gallery.locator('.neo-gallery-item.neo-selected')).toHaveAttribute('id', target.id);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});
