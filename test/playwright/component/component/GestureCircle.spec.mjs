import {expect, test} from '@playwright/test';

test.use({hasTouch: true, isMobile: true, viewport: {width: 720, height: 780}});

/**
 * @summary Boots the stock Circle and observes Chromium input and the production gesture wire.
 * @param {import('@playwright/test').Page} page
 * @param {Boolean} [observeOutside=false] Include trusted input that starts beside Circle.
 * @returns {Promise<Object>}
 */
async function bootCircle(page, observeOutside=false) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto('/examples/component/circle/index.html');

    const circle = page.locator('.neo-circle-component'),
          disc   = circle.locator('.neo-circle'),
          proxy  = page.locator('.neo-dragproxy');

    await expect(disc).toBeVisible();
    await expect(circle.locator('.neo-circle-item')).toHaveCount(12);

    const id     = await circle.getAttribute('id'),
          worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          cdp    = await page.context().newCDPSession(page);

    await page.evaluate(({id, observeOutside}) => {
        const root    = document.getElementById(id),
              manager = Neo.worker.Manager,
              send    = manager.sendMessage.bind(manager),
              receipt = window.circleGestureReceipt = {wire: [], native: []};

        manager.sendMessage = (destination, message, transfer) => {
            const {action, data, eventName} = message;
            if (destination === 'app' && action === 'domEvent' && eventName?.startsWith('rotate:') &&
                data?.gestureOwner?.componentId === id) {
                const {contacts, gestureId, phase, rotation, trusted} = data;
                receipt.wire.push({contacts, gestureId, phase, rotation, trusted})
            }

            return send(destination, message, transfer)
        };

        for (const type of ['wheel', 'pointerdown', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel']) {
            window.addEventListener(type, event => {
                if (!event.isTrusted || (!observeOutside && !root.contains(event.target))) return;

                receipt.native.push({
                    type,
                    ...(event.changedTouches && {changed: Array.from(event.changedTouches, touch => touch.identifier)}),
                    deltaY : event.deltaY,
                    touches: Array.from(event.touches ?? [], touch => touch.identifier)
                })
            }, {capture: true, passive: true})
        }
    }, {id, observeOutside});

    const receipt = () => page.evaluate(() => window.circleGestureReceipt),
          readApp = () => worker.evaluate(id => {
              const component = Neo.get(id);
              return {angle: component.rotateZ, index: component.rotationIndex, collapsed: component.collapsed}
          }, id),
          readAngle = () => circle.locator('.neo-circle-center').evaluate(node => {
              const transform = getComputedStyle(node).transform;
              const matrix    = new DOMMatrix(transform === 'none' ? undefined : transform);
              return Math.atan2(matrix.b, matrix.a) * 180 / Math.PI
          }),
          send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});

    const expectMotion = async (angle, index) => {
        await expect.poll(async () => {
            const app = await readApp();
            return {angle: Math.round(app.angle), index: app.index, rendered: Math.round(await readAngle())}
        }).toEqual({angle, index, rendered: angle})
    };

    const wheel = async (delta, angle, index) => {
        const previous = (await receipt()).native.filter(event => event.type === 'wheel').length,
              box      = await disc.boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, delta);
        await expect.poll(async () => (await receipt()).native.filter(event => event.type === 'wheel').slice(previous))
            .toEqual([{type: 'wheel', deltaY: delta, touches: []}]);
        await expectMotion(angle, index)
    };

    await expectMotion(0, 0);
    await wheel(45, 45, 1);

    return {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send, wheel}
}

/**
 * @summary Places a pair at a bearing around a fixed midpoint in the Circle's clear stage region.
 * @param {Number} x
 * @param {Number} y
 * @param {Number} radius
 * @param {Number[]} ids
 * @returns {Function}
 */
function around(x, y, radius=40, ids=[13, 27]) {
    return degrees => {
        const radians = degrees * Math.PI / 180,
              dx      = Math.round(radius * Math.cos(radians)),
              dy      = Math.round(radius * Math.sin(radians));

        return [{id: ids[0], x: x - dx, y: y - dy}, {id: ids[1], x: x + dx, y: y + dy}]
    }
}

/**
 * @param {import('@playwright/test').Locator} circle
 * @returns {Promise<Function>}
 */
async function circlePair(circle) {
    const box = await circle.boundingBox();

    return around(Math.round(box.x + box.width * .30), Math.round(box.y + box.height * .27))
}

/**
 * @param {Object} fixture
 * @param {Object[]} pair
 * @returns {Promise<Number>}
 */
async function startPair({receipt, send}, pair) {
    await send('touchStart', pair[0]);
    await send('touchStart', ...pair);
    return lastPhase(receipt, 'start', 0)
}

/**
 * @param {Function} receipt
 * @param {String} phase
 * @param {Number} rotation
 * @returns {Promise<Number>}
 */
async function lastPhase(receipt, phase, rotation) {
    let event;
    await expect.poll(async () => {
        event = (await receipt()).wire.at(-1);
        return event && {phase: event.phase, trusted: event.trusted, rotation: Math.round(event.rotation)}
    }).toEqual({phase, trusted: true, rotation});

    return event.gestureId
}

test('touch keeps the chosen presentation and mouse hover still expands Circle', async ({page}) => {
    await page.setViewportSize({width: 402, height: 714});

    const {cdp, circle, errors, readApp} = await bootCircle(page),
          collapsed = () => expect.poll(async () => (await readApp()).collapsed),
          disc      = circle.locator('.neo-circle-front .neo-circle'),
          actions   = page.locator('.neo-circle-stage-actions'),
          expand    = actions.getByRole('button', {name: 'Expand', exact: true}),
          collapse  = actions.getByRole('button', {name: 'Collapse', exact: true}),
          paint     = () => circle.evaluate(node => {
              const outer  = node.querySelector('.neo-outer-circle'),
                    center = node.querySelector('.neo-circle-center'),
                    ring   = outer.getBoundingClientRect(),
                    box    = node.getBoundingClientRect(),
                    scale  = parseFloat(getComputedStyle(center).scale) || 1,
                    width  = parseFloat(getComputedStyle(outer).width) * scale,
                    x      = ring.left + ring.width / 2,
                    y      = ring.top + ring.height / 2,
                    radius = width / 2,
                    active = element => element.getAnimations().some(animation =>
                        animation.effect?.getComputedTiming().iterations !== Infinity && animation.playState === 'running');

              return {
                  fits: x - radius >= box.left && x + radius <= box.right &&
                      y - radius >= box.top && y + radius <= box.bottom,
                  opacity: Array.from(node.querySelectorAll('.neo-circle-item'), item => Number(getComputedStyle(item).opacity)),
                  renderedPortraits: Array.from(node.querySelectorAll('.neo-circle-item'))
                      .filter(item => item.getClientRects().length > 0).length,
                  settled: !active(outer) && !active(center),
                  width
              }
          });

    try {
        await expect(expand).toBeInViewport({ratio: 1});
        await expect(collapse).toBeInViewport({ratio: 1});
        await collapse.tap();
        await collapsed().toBe(true);
        await expect.poll(async () => {
            const state = await paint();
            return {opacity: state.opacity, renderedPortraits: state.renderedPortraits, settled: state.settled}
        }).toEqual({opacity: Array(12).fill(0), renderedPortraits: 0, settled: true});
        const baseline = await paint();

        const box = await disc.boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await collapsed().toBe(true);

        await expand.tap();
        await collapsed().toBe(false);
        await expect.poll(async () => {
            const expanded = await paint();

            return {
                fits             : expanded.fits,
                opacity          : expanded.opacity,
                renderedPortraits: expanded.renderedPortraits,
                settled          : expanded.settled,
                wider            : expanded.width > baseline.width
            }
        }).toEqual({
            fits             : true,
            opacity          : Array(12).fill(1),
            renderedPortraits: 12,
            settled          : true,
            wider            : true
        });

        await collapse.tap();
        await collapsed().toBe(true);
        await expect.poll(paint).toEqual(baseline);
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await collapsed().toBe(true);
        await expect.poll(paint).toEqual(baseline);

        await page.mouse.move(0, 0);
        const next = await disc.boundingBox();
        await page.mouse.move(next.x + next.width / 2, next.y + next.height / 2);
        await collapsed().toBe(false);
        await page.mouse.move(0, 0);
        await collapsed().toBe(true);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a long press on the disc toggles the presentation on touch (#22806)', async ({page}) => {
    await page.setViewportSize({width: 402, height: 714});

    const {cdp, circle, errors, readApp, send} = await bootCircle(page),
          collapsed                            = () => expect.poll(async () => (await readApp()).collapsed),
          disc                                 = circle.locator('.neo-circle-front .neo-circle'),
          collapse                             = page.locator('.neo-circle-stage-actions').getByRole('button', {name: 'Collapse', exact: true});

    // The press fires while the finger is still down, after the hold, so the state is polled during the contact
    const longPress = async expected => {
        const box   = await disc.boundingBox(),
              point = {x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1};

        await send('touchStart', point);
        await collapsed().toBe(expected);
        await send('touchEnd')
    };

    try {
        await collapse.tap();
        await collapsed().toBe(true);

        await longPress(false);
        await longPress(true);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a long press on an outer item of a non-draggable Circle leaves the presentation alone (#22806)', async ({page}) => {
    await page.setViewportSize({width: 402, height: 714});

    const {cdp, circle, errors, send} = await bootCircle(page),
          worker                      = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          sourceId                    = await circle.getAttribute('id');

    // A non-draggable Circle from the example's own configs, in the original's place: no item drag claims the hold
    const id = await worker.evaluate(sourceId => {
        const original = Neo.get(sourceId),
              parent   = Neo.getComponent(original.parentId),
              index    = parent.indexOf(sourceId),
              clone    = Neo.cloneNeoInstance(original, {draggable: false, parentId: parent.id});

        parent.removeAt(index);
        parent.insert(index, clone);
        return clone.id
    }, sourceId);

    const readCollapsed = () => worker.evaluate(id => Neo.get(id).collapsed, id),
          item          = page.locator(`#${id} .neo-circle-item`).first();

    try {
        await expect(page.locator(`#${id} .neo-circle-item`)).toHaveCount(12);
        await worker.evaluate(id => Neo.get(id).expand(), id);
        await expect.poll(async () => Number(await item.evaluate(node => getComputedStyle(node).opacity))).toBe(1);
        expect(await readCollapsed()).toBe(false);

        const box = await item.boundingBox();

        await send('touchStart', {x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1});
        // Out-waits the Gesture addon's 500 ms press hold (`pressHoldMs`), then releases
        await page.waitForTimeout(700);
        await send('touchEnd');

        expect(await readCollapsed()).toBe(false);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('real Circle applies signed two-contact turns from its wheel angle and clamps both limits', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});

    const fixture                                                   = await bootCircle(page),
          {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send} = fixture;

    try {
        await page.getByText('Collapse', {exact: true}).click();
        await expect.poll(async () => (await readApp()).collapsed).toBe(true);
        await expect.poll(() => circle.evaluate(node => {
            const stage = node.closest('.neo-example-container').getBoundingClientRect(),
                  disc  = node.querySelector('.neo-circle').getBoundingClientRect();

            return disc.left >= stage.left && disc.right <= stage.right &&
                disc.top >= stage.top && disc.bottom <= stage.bottom
        })).toBe(true);

        const pair  = await circlePair(circle),
              owner = await startPair(fixture, pair(0));

        for (const [rotation, angle, index] of [[30, 75, 2], [-30, 15, 0], [60, 90, 3], [-60, 0, 0]]) {
            await send('touchMove', ...pair(rotation));
            expect(await lastPhase(receipt, 'move', rotation)).toBe(owner);
            await expectMotion(angle, index);
            await expect(proxy).toHaveCount(0)
        }

        await send('touchEnd');
        expect(await lastPhase(receipt, 'end', -60)).toBe(owner);

        await page.getByText('Expand', {exact: true}).click();
        await expect.poll(async () => (await readApp()).collapsed).toBe(false);

        const expandedPair = await circlePair(circle),
              expandedTurn = await startPair(fixture, expandedPair(0));

        await send('touchMove', ...expandedPair(35));
        expect(await lastPhase(receipt, 'move', 35)).toBe(expandedTurn);
        await expectMotion(35, 1);
        await send('touchEnd');
        expect(await lastPhase(receipt, 'end', 35)).toBe(expandedTurn);
        await expectMotion(35, 1);

        const input = await receipt();
        expect(input.native.filter(event => event.type === 'pointerdown')).toHaveLength(4);
        expect(input.native.filter(event => event.type === 'pointercancel')).toHaveLength(0);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('each partial lift preserves Circle motion, and a replacement pair can turn then cancel', async ({page}) => {
    const fixture                                                                   = await bootCircle(page),
          {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send, wheel} = fixture;

    try {
        const pair = await circlePair(circle);

        for (const [trial, lift] of [0, 1].entries()) {
            const start = trial === 0 ? 45 : 75,
                  turn  = trial === 0 ? 75 : 45,
                  index = trial === 0 ? 2 : 1,
                  delta = trial === 0 ? 30 : -30,
                  owner = await startPair(fixture, pair(0)),
                  moved = pair(delta);

            await expectMotion(start, trial === 0 ? 1 : 2);
            await send('touchMove', ...moved);
            expect(await lastPhase(receipt, 'move', delta)).toBe(owner);
            await expectMotion(turn, index);

            await send('touchEnd', moved[lift]);
            expect(await lastPhase(receipt, 'end', delta)).toBe(owner);

            const survivor = {...moved[1 - lift], x: moved[1 - lift].x + 4},
                  terminal = (await receipt()).wire.length;

            await expect.poll(async () => (await receipt()).native.filter(event => event.type === 'touchend').at(-1)?.touches)
                .toEqual([survivor.id]);
            await send('touchMove', survivor);
            await expect.poll(async () => (await receipt()).native.filter(event => event.type === 'touchmove').at(-1)?.touches)
                .toEqual([survivor.id]);
            expect((await receipt()).wire).toHaveLength(terminal);
            await expectMotion(turn, index);

            const newPair  = around(survivor.x - 40, survivor.y, 40, [survivor.id, 29]),
                  next     = trial === 0 ? -30 : 30,
                  contacts = newPair(180);

            expect(await circle.evaluate((node, points) => points.every(({x, y}) =>
                node.contains(document.elementFromPoint(x, y))), contacts)).toBe(true);

            await send('touchStart', ...contacts);
            await expect.poll(async () => (await receipt()).native.filter(event => event.type === 'touchstart').at(-1))
                .toMatchObject({touches: [survivor.id, 29], changed: [29]});

            const replacement = await lastPhase(receipt, 'start', 0);
            expect(replacement).not.toBe(owner);
            await expectMotion(turn, index);

            await send('touchMove', ...newPair(180 + next));
            expect(await lastPhase(receipt, 'move', next)).toBe(replacement);
            await expectMotion(start, trial === 0 ? 1 : 2);

            await send('touchCancel');
            expect(await lastPhase(receipt, 'cancel', next)).toBe(replacement);
            await expectMotion(turn, index);
            await expect(proxy).toHaveCount(0)
        }

        expect((await receipt()).wire.filter(event => event.phase === 'cancel')).toHaveLength(2);
        await wheel(-10, 35, 1);
        await page.getByText('Reset Rotation', {exact: true}).click();
        await expectMotion(0, 0);
        await page.getByText('Collapse', {exact: true}).click();
        await expect.poll(async () => (await readApp()).collapsed).toBe(true);
        await page.getByText('Expand', {exact: true}).click();
        await expect.poll(async () => (await readApp()).collapsed).toBe(false);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('scrolling beside Circle stays native when a second touch joins, and fresh pairs rotate either presentation', async ({page}) => {
    const fixture                                                   = await bootCircle(page, true),
          {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send} = fixture;

    try {
        const front = circle.locator('.neo-circle-front'),
              host  = circle.locator('..');

        // Give the stock example's surrounding surface real overflow without overriding Circle's
        // own touch-action policy or adding a JS scroll handler.
        const originalStyle = await host.evaluate(node => {
            const style  = node.style.cssText,
                  spacer = document.createElement('div');

            Object.assign(node.style, {display: 'block', height: '460px', flex: 'none', overflowY: 'auto', paddingInlineStart: '32px'});
            spacer.dataset.testid = 'native-scroll-spacer';
            Object.assign(spacer.style, {height: '900px', pointerEvents: 'none'});
            node.append(spacer);

            return style
        });
        await expect.poll(() => host.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
        await expect.poll(() => circle.evaluate(node => getComputedStyle(node).touchAction)).toBe('none');

        const box    = await circle.boundingBox(),
              frame  = await host.boundingBox(),
              x      = Math.round((frame.x + box.x) / 2),
              y      = Math.round(box.y + 285),
              point  = (id, dx, dy) => ({id, x: x + dx, y: y + dy}),
              native = async type => (await receipt()).native.filter(event => event.type === type);

        const first = point(13, 0, 0);
        expect(first.x).toBeLessThan(box.x);
        expect(await host.evaluate((node, {x, y}) => {
            const hit = document.elementFromPoint(x, y);
            return node.contains(hit) && !hit.closest('.neo-circle-component')
        }, first)).toBe(true);

        await send('touchStart', first);
        for (let step = 1; step <= 5; step++) {
            await send('touchMove', point(13, 0, -23 * step))
        }

        await expect.poll(() => host.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
        await expect.poll(async () => (await native('pointercancel')).length).toBeGreaterThan(0);

        const movedCircle = await circle.boundingBox(),
              late        = {...point(27, 85, -87), x: Math.round(movedCircle.x + movedCircle.width * .30)};
        expect(await circle.evaluate((node, {x, y}) => node.contains(document.elementFromPoint(x, y)), late)).toBe(true);
        await send('touchStart', point(13, 0, -115), late);
        await expect.poll(async () => (await native('touchstart')).at(-1)).toMatchObject({touches: [13, 27], changed: [27]});
        await send('touchMove', point(13, 0, -145), {...late, y: late.y - 21});
        await expect.poll(async () => (await native('touchmove')).some(event => event.touches.length === 2)).toBe(true);
        await send('touchEnd');
        await expect.poll(async () => (await native('touchend')).at(-1)?.touches).toEqual([]);

        expect((await receipt()).wire).toEqual([]);
        await expectMotion(45, 1);
        await expect(proxy).toHaveCount(0);

        // Restore the stock layout before the independent rotation gestures.
        await host.getByTestId('native-scroll-spacer').evaluate((spacer, style) => {
            spacer.parentElement.style.cssText = style;
            spacer.remove()
        }, originalStyle);

        for (const [label, collapsed, turn, angle, index] of [
            ['Collapse', true, 30, 75, 2], ['Expand', false, -30, 45, 1]
        ]) {
            await page.getByRole('button', {name: label, exact: true}).tap();
            await expect.poll(async () => (await readApp()).collapsed).toBe(collapsed);
            await expect.poll(() => front.evaluate(node => node.classList.contains('neo-circle-collapsed'))).toBe(collapsed);

            const pair  = await circlePair(circle),
                  owner = await startPair(fixture, pair(0));

            await send('touchMove', ...pair(turn));
            expect(await lastPhase(receipt, 'move', turn)).toBe(owner);
            await expectMotion(angle, index);
            await send('touchEnd');
            expect(await lastPhase(receipt, 'end', turn)).toBe(owner);
            await expectMotion(angle, index)
        }

        expect((await receipt()).wire.filter(event => event.phase === 'start')).toHaveLength(2);
        await expect(proxy).toHaveCount(0);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

/**
 * @summary Completes the preceding wheel hover and waits for a fresh expansion before choosing an item.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} circle
 * @param {Function} readApp
 * @param {Boolean} [touch=false]
 */
async function expandForDrag(page, circle, readApp, touch=false) {
    const front  = circle.locator('.neo-circle-front'),
          expand = page.getByRole('button', {name: 'Expand', exact: true});

    await page.mouse.move(0, 0);
    await expect.poll(async () => (await readApp()).collapsed).toBe(true);
    await expect(front).toHaveClass(/neo-circle-collapsed/);

    if (touch) {
        await expand.tap()
    } else {
        await expand.click()
    }

    await expect.poll(async () => (await readApp()).collapsed).toBe(false);
    await expect(front).not.toHaveClass(/neo-circle-collapsed/);
}

test('Circle rotation takes over its active item drag and suppresses a competing drag', async ({page}) => {
    const fixture                                                   = await bootCircle(page),
          {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send} = fixture;

    const startItemDrag = async () => {
        let item;

        await expect.poll(async () => {
            item = await circle.locator('.neo-circle-item.neo-draggable').evaluateAll(items => {
                for (const candidate of items) {
                    const rect = candidate.getBoundingClientRect(),
                          x    = rect.x + rect.width / 2,
                          y    = rect.y + rect.height / 2;

                    if (document.elementFromPoint(x, y)?.closest('.neo-circle-item') === candidate) {
                        return {x, y}
                    }
                }

                return null
            });

            return Boolean(item)
        }).toBe(true);

        await page.mouse.move(item.x, item.y);
        await page.mouse.down();
        await page.mouse.move(item.x + 48, item.y + 5, {steps: 6})
    };

    await expandForDrag(page, circle, readApp);

    await page.evaluate(() => {
        const addon  = Neo.main.addon.DragDrop,
              cancel = addon.cancelDrag.bind(addon);

        window.circleCancelledDrags = [];
        addon.cancelDrag = data => {
            const result = cancel(data);

            if (data?.gestureId != null) {
                window.circleCancelledDrags.push({gestureId: data.gestureId, result})
            }

            return result
        }
    });

    const readDragId  = () => page.evaluate(() => Neo.main.addon.DragDrop.gestureId),
          readCancels = () => page.evaluate(() => window.circleCancelledDrags);

    try {
        await startItemDrag();
        await expect(proxy).toHaveCount(1);
        await expect.poll(() => circle.evaluate(node => getComputedStyle(node).pointerEvents)).toBe('auto');
        const dragId = await readDragId();

        const pair  = await circlePair(circle),
              owner = await startPair(fixture, pair(0));
        await expect.poll(readCancels).toEqual([{gestureId: dragId, result: true}]);
        await expect(proxy).toHaveCount(0);
        await page.mouse.up();

        await startItemDrag();
        await expect.poll(readDragId).toBeGreaterThan(dragId);
        const nextId = await readDragId();
        await expect.poll(async () => (await readCancels()).map(({gestureId}) => gestureId)).toEqual([dragId, nextId]);
        await expect(proxy).toHaveCount(0);
        await page.mouse.up();

        await send('touchMove', ...pair(30));
        expect(await lastPhase(receipt, 'move', 30)).toBe(owner);
        await expectMotion(75, 2);
        await send('touchEnd');
        expect(await lastPhase(receipt, 'end', 30)).toBe(owner);
        await expect(proxy).toHaveCount(0);
        expect(errors).toEqual([])
    } finally {
        await page.mouse.up();
        await cdp.detach()
    }
});

test('a second touch takes over a held Circle item drag and rotates without its proxy', async ({page}, testInfo) => {
    await page.setViewportSize({width: 390, height: 844});

    const {cdp, circle, errors, expectMotion, proxy, readApp, receipt, send} = await bootCircle(page),
          snapshots = [];

    await expandForDrag(page, circle, readApp, true);

    await page.evaluate(async () => {
        const addon  = Neo.main.addon.DragDrop,
              cancel = addon.cancelDrag.bind(addon);

        await addon.getPointerSensor();
        window.circleGestureReceipt.cancelledDrags = [];
        window.circleGestureReceipt.pointerCancels = [];

        window.addEventListener('pointercancel', event => {
            if (event.isTrusted && event.pointerType === 'touch') {
                window.circleGestureReceipt.pointerCancels.push(event.pointerId)
            }
        }, {capture: true, passive: true});

        addon.cancelDrag = data => {
            const result = cancel(data);

            window.circleGestureReceipt.cancelledDrags.push({gestureId: data?.gestureId, result});
            return result
        }
    });

    const readDrag = () => page.evaluate(() => {
        const addon  = Neo.main.addon.DragDrop,
              sensor = addon.pointerSensor;

        return {
            cancelled  : addon.dragCancelled,
            dragging   : sensor.dragging,
            gestureId  : addon.gestureId,
            held       : Boolean(sensor.pointerDownTime && Date.now() - sensor.pointerDownTime >= sensor.touchDelay),
            item       : sensor.currentElement?.id ?? null,
            pointerType: sensor.pointerType
        }
    });

    let item, touchActive = false;

    try {
        await expect.poll(async () => {
            item = await circle.locator('.neo-circle-item.neo-draggable').evaluateAll(items => {
                for (const node of items) {
                    const {left, top, width, height} = node.getBoundingClientRect(),
                          x     = Math.round(left + width / 2),
                          y     = Math.round(top + height / 2),
                          stage = node.closest('.neo-circle-component').getBoundingClientRect(),
                          dir   = x < (stage.left + stage.right) / 2 ? 1 : -1,
                          src   = node.querySelector('img')?.getAttribute('src');

                    if (src && y > stage.top + 30 && y < stage.bottom - 30 &&
                        x + 66 * dir > stage.left && x + 66 * dir < stage.right &&
                        document.elementFromPoint(x, y)?.closest('.neo-circle-item') === node) {
                        return {dir, id: node.id, src, x, y}
                    }
                }

                return null
            });

            return Boolean(item)
        }).toBe(true);

        const first = {id: 13, x: item.x, y: item.y};
        await send('touchStart', first);
        touchActive = true;
        await expect.poll(readDrag).toMatchObject({dragging: true, held: true, item: item.id, pointerType: 'touch'});
        await expect(proxy).toBeVisible();
        await expect(proxy.locator('img')).toHaveAttribute('src', item.src);

        const drag = await readDrag(),
              held = {...first, x: first.x + 18 * item.dir},
              before = await proxy.boundingBox();

        expect(drag.gestureId).toEqual(expect.any(Number));
        expect((await receipt()).native.filter(event => event.type === 'touchstart')).toMatchObject([
            {changed: [13], touches: [13]}
        ]);
        expect((await receipt()).wire).toEqual([]);
        snapshots.push({phase: 'armed', ...drag});

        await send('touchMove', held);
        await expect.poll(async () => ((await proxy.boundingBox())?.x - before.x) * item.dir).toBeGreaterThan(10);
        snapshots.push({phase: 'moved', ...await readDrag()});

        // The real proxy can cover targets near the still-held finger. Select a second
        // coordinate that the browser actually delivers to Circle before pressing it.
        let second;
        await expect.poll(async () => {
            second = await circle.evaluate((node, first) => {
                const {left, right} = node.getBoundingClientRect();

                for (const distance of [48, 64, 80, 96, 112, 128]) {
                    for (const dir of [1, -1]) {
                        const x = first.x + distance * dir;
                        if (x > left && x < right && node.contains(document.elementFromPoint(x, first.y))) {
                            return {x, dir, radius: distance / 2}
                        }
                    }
                }

                return null
            }, held);
            return second !== null
        }, {message: 'the active drag must leave a real Circle target for the second touch'}).toBe(true);

        const bearing = second.dir === 1 ? 0 : 180,
              pair    = around((held.x + second.x) / 2, held.y, second.radius);

        await send('touchStart', ...pair(bearing));
        await expect.poll(async () => (await receipt()).native.filter(event => event.type === 'touchstart').at(-1))
            .toMatchObject({changed: [27], touches: [13, 27]});
        const owner = await lastPhase(receipt, 'start', 0);

        await expect.poll(async () => (await receipt()).cancelledDrags).toEqual([{gestureId: drag.gestureId, result: true}]);
        await expect.poll(readDrag).toMatchObject({cancelled: true, gestureId: drag.gestureId});
        await expect(proxy).toHaveCount(0);
        await expectMotion(45, 1);
        snapshots.push({phase: 'takeover', ...await readDrag()});

        await send('touchMove', ...pair(bearing + 30));
        expect(await lastPhase(receipt, 'move', 30)).toBe(owner);
        await expectMotion(75, 2);
        await expect(proxy).toHaveCount(0);

        await send('touchEnd');
        touchActive = false;
        expect(await lastPhase(receipt, 'end', 30)).toBe(owner);
        await expect.poll(readDrag).toMatchObject({dragging: false, item: null, pointerType: null});
        await expectMotion(75, 2);
        await expect(proxy).toHaveCount(0);
        expect((await receipt()).pointerCancels).toEqual([]);
        expect((await receipt()).cancelledDrags).toEqual([{gestureId: drag.gestureId, result: true}]);
        expect(errors).toEqual([])
    } finally {
        await testInfo.attach('Circle drag takeover', {body: JSON.stringify({item, snapshots, input: await receipt()}, null, 2), contentType: 'application/json'});
        if (touchActive) await send('touchCancel');
        await cdp.detach()
    }
});
