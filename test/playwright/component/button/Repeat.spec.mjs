import {expect, test} from '@playwright/test';

test.use({hasTouch: true, viewport: {width: 1100, height: 800}});

/**
 * @summary Boots the stock Gallery example and records the events its Move right button's handler runs for.
 * Each entry is the event type that ran the handler: `click` for an activation, `press:start` for a repeat.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function bootGallery(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto('/examples/component/gallery/index.html');

    const button = page.getByRole('button', {name: 'Move right', exact: true});

    await expect(button).toBeVisible();
    await expect(page.locator('.neo-gallery-item').first()).toBeAttached();

    // The press family reaches Main after the button mounts, so input waits for its claim
    await expect.poll(() => button.evaluate(node => {
        const gesture = Neo.main.addon.Gesture;
        if (!gesture) return false;

        const sequence = gesture.createSequence({
            composedPath: () => [node],
            isTrusted   : false,
            target      : node,
            timeStamp   : performance.now(),
            type        : 'touchstart'
        }, 'touch');

        return sequence.claims.get('press')?.node === node
    }), {message: 'Main registered the button press before input'}).toBe(true);

    const buttonId = await button.getAttribute('id'),
          worker   = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs'));

    await worker.evaluate(id => {
        const button        = Neo.get(id),
              {callHandler} = button;

        button.handlerRuns = [];
        button.callHandler = function(data) {
            this.handlerRuns.push(data?.type);
            return callHandler.call(this, data)
        }
    }, buttonId);

    const box    = await button.boundingBox(),
          center = {x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2)},
          cdp    = await page.context().newCDPSession(page),
          runs   = () => worker.evaluate(id => Neo.get(id).handlerRuns, buttonId),
          send   = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});

    // A repeat stopped once two reads half a second apart agree
    const expectSettled = async () => {
        await page.waitForTimeout(300);

        const settled = await runs();

        await page.waitForTimeout(500);
        expect(await runs()).toEqual(settled);

        return settled
    };

    return {button, cdp, center, errors, expectSettled, runs, send}
}

test('a tap on a repeating button steps once (AC-1)', async ({page}) => {
    const {button, cdp, errors, expectSettled, runs} = await bootGallery(page);

    try {
        await button.tap();
        await expect.poll(runs).toEqual(['click']);

        expect(await expectSettled()).toEqual(['click']);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a held touch repeats until release, which adds no step (AC-2, AC-3, AC-5)', async ({page}) => {
    const {cdp, center, errors, expectSettled, runs, send} = await bootGallery(page);

    try {
        await send('touchStart', {...center, id: 1});
        // The Gesture addon holds 500 ms before press:start, then the button steps every 100 ms
        await expect.poll(async () => (await runs()).length, {timeout: 3000}).toBeGreaterThanOrEqual(4);
        await send('touchEnd');

        const settled = await expectSettled();

        expect(settled.every(type => type === 'press:start')).toBe(true);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('sliding off a held touch ends the repeat (AC-2)', async ({page}) => {
    const {cdp, center, errors, expectSettled, runs, send} = await bootGallery(page);

    try {
        await send('touchStart', {...center, id: 1});
        await expect.poll(async () => (await runs()).length, {timeout: 3000}).toBeGreaterThanOrEqual(2);
        // Past the press's 8 px move tolerance, with the finger still down
        await send('touchMove', {x: center.x + 40, y: center.y, id: 1});

        const settled = await expectSettled();

        await send('touchEnd');
        await page.waitForTimeout(300);

        expect(await runs()).toEqual(settled);
        expect(settled.every(type => type === 'press:start')).toBe(true);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a fresh tap right after a cancelled hold steps once (AC-1)', async ({page}) => {
    const {button, cdp, center, errors, runs, send} = await bootGallery(page);

    try {
        await send('touchStart', {...center, id: 1});
        await expect.poll(async () => (await runs()).length, {timeout: 3000}).toBeGreaterThanOrEqual(2);
        await send('touchCancel');
        // Within the release window, which only the hold's own click may close
        await page.waitForTimeout(150);

        const held = (await runs()).length;

        await button.tap();
        await expect.poll(async () => (await runs()).slice(held)).toEqual(['click']);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('Enter right after a cancelled hold steps once (AC-1)', async ({page}) => {
    const {button, cdp, center, errors, runs, send} = await bootGallery(page);

    try {
        await send('touchStart', {...center, id: 1});
        await expect.poll(async () => (await runs()).length, {timeout: 3000}).toBeGreaterThanOrEqual(2);
        await send('touchCancel');
        // Within the release window: a keyboard click carries `detail` 0 and is its own activation
        await page.waitForTimeout(150);

        const held = (await runs()).length;

        await button.focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await runs()).slice(held)).toEqual(['click']);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});

test('a held mouse button repeats, and the click its release dispatches adds no step (AC-3)', async ({page}) => {
    const {cdp, center, errors, expectSettled, runs} = await bootGallery(page);

    try {
        await page.mouse.move(center.x, center.y);
        await page.mouse.down();
        await expect.poll(async () => (await runs()).length, {timeout: 3000}).toBeGreaterThanOrEqual(3);
        await page.mouse.up();

        const settled = await expectSettled();

        expect(settled.every(type => type === 'press:start')).toBe(true);
        expect(errors).toEqual([])
    } finally {
        await cdp.detach()
    }
});
