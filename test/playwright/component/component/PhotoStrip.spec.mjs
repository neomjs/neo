import {expect, test} from '@playwright/test';

const PHONE = {width: 390, height: 844};
const THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-material-light', 'neo-theme-material-dark'];

/**
 * @summary Opens the actual example and resolves its visible controls and active Carousel image.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<Object>}
 */
async function openStrip(page, theme) {
    await page.goto('/examples/component/photoStrip/index.html?theme=' + theme);

    const view = page.locator('.neo-phone-photo-strip.' + theme),
          stage = view.locator('.neo-photo-strip-stage');

    await expect(view.getByRole('heading', {name: 'Photo strip'})).toBeVisible();

    return {
        view,
        stage,
        active  : stage.locator('.neo-carousel-item.neo-carousel-translate-x-0 img'),
        previous: view.getByRole('button', {name: 'Previous', exact: true}),
        next    : view.getByRole('button', {name: 'Next', exact: true}),
        add     : view.getByRole('button', {name: 'Add sample photo', exact: true}),
        progress: view.locator('progress'),
        toast   : page.getByText('Photo added', {exact: true}),
        done    : page.getByRole('button', {name: 'Done', exact: true})
    }
}

/**
 * @summary Waits for Main to resolve a swipe claim for the rendered Carousel.
 * @param {import('@playwright/test').Locator} stage
 */
async function expectSwipeRegistration(stage) {
    await expect.poll(() => stage.evaluate(node => {
        const gesture = Neo.main.addon.Gesture;
        if (!gesture) return false;

        const sequence = gesture.createSequence({
            composedPath: () => [node],
            isTrusted   : false,
            target      : node,
            timeStamp   : performance.now(),
            type        : 'touchstart'
        }, 'touch');

        return sequence.claims.get('swipe')?.node === node
    }), {message: 'Main registered the Carousel swipe before input'}).toBe(true)
}

/**
 * @summary Replays a trusted horizontal swipe at a fixed input cadence independent of runner speed.
 * @param {import('@playwright/test').CDPSession} cdp
 * @param {import('@playwright/test').Locator} target
 * @param {Number[]} positions Horizontal fractions of the target along the contact path
 */
async function swipe(cdp, target, positions) {
    const {x, y, width, height} = await target.boundingBox(),
          start                 = Date.now() / 1000,
          time                  = index => start + index / 60,
          at                    = fraction => [{x: Math.round(x + width * fraction), y: Math.round(y + height * 0.42), id: 1}];

    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', timestamp: time(0), touchPoints: at(positions[0])});
    for (let index = 1; index < positions.length; index++) {
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', timestamp: time(index), touchPoints: at(positions[index])});
        await target.page().evaluate(() => new Promise(requestAnimationFrame))
    }
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', timestamp: time(positions.length), touchPoints: []})
}

/**
 * @summary Activates the button through Chromium's trusted touch-pointer emulation.
 * A raw touch tap can cancel the synthetic swipe's still-active fling instead of producing a click.
 * @param {import('@playwright/test').CDPSession} cdp
 * @param {import('@playwright/test').Locator} target
 */
async function tap(cdp, target) {
    await target.scrollIntoViewIfNeeded();
    const {x, y, width, height} = await target.boundingBox(),
          point                 = {x: Math.round(x + width / 2), y: Math.round(y + height / 2), button: 'left', clickCount: 1};

    await cdp.send('Input.emulateTouchFromMouseEvent', {...point, type: 'mousePressed'});
    await cdp.send('Input.emulateTouchFromMouseEvent', {...point, type: 'mouseReleased'})
}

/**
 * @summary Captures the native Add contact and its click so a lost browser event is distinct from a handler failure.
 * @param {import('@playwright/test').Locator} target
 * @returns {Promise<import('@playwright/test').JSHandle>}
 */
function observeActivation(target) {
    return target.evaluateHandle(node => {
        const events = [];
        for (const type of ['pointerdown', 'pointerup', 'click']) {
            node.addEventListener(type, event => {
                if (event.isTrusted && event.pointerType === 'touch') events.push(event.type)
            }, {once: true})
        }
        return events
    })
}

/**
 * @summary Uses the page tab order to focus a visible native control.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} target
 */
async function tabTo(page, target) {
    const stops = await page.locator('button:visible, [tabindex="0"]:visible').count();

    for (let index = 0; index <= stops; index++) {
        if (await target.evaluate(node => node === document.activeElement)) return;
        await page.keyboard.press('Tab')
    }

    await expect(target).toBeFocused()
}

/**
 * @summary Checks the rendered touch target against the required CSS pixel floor.
 * @param {import('@playwright/test').Locator} target
 * @param {Number} minSize
 */
async function expectTarget(target, minSize=24) {
    await expect(target).toBeVisible();
    const {height, width} = await target.boundingBox();

    expect(width).toBeGreaterThanOrEqual(minSize);
    expect(height).toBeGreaterThanOrEqual(minSize)
}

test.describe('Phone Photo Strip motion', () => {
    test.use({viewport: PHONE, reducedMotion: 'no-preference'});

    for (const theme of THEMES) {
        test(`${theme}: keeps the normal slide duration and honors reduced motion`, async ({page}) => {
            const strip = await openStrip(page, theme),
                  slide = strip.stage.locator('.neo-carousel-item.neo-carousel-translate-x-0');

            await expect(slide).toHaveCSS('transition-duration', '0.7s');

            await page.emulateMedia({reducedMotion: 'reduce'});
            await expect(slide).toHaveCSS('transition-duration', '0s');

            await strip.next.click();
            await expect(strip.active).toHaveAttribute('alt', 'Night service');
            await expect(slide).toHaveCSS('animation-name', 'neo-carousel-enter-right');
            await expect(slide).toHaveCSS('animation-duration', '0s')
        })
    }
});

test.describe('Phone Photo Strip touch', () => {
    test.use({viewport: PHONE, hasTouch: true, isMobile: true, reducedMotion: 'reduce'});

    test('short phone fits upload controls and a wide viewport retains the desktop stage', async ({page}) => {
        await page.setViewportSize({width: 320, height: 568});
        const strip = await openStrip(page, 'neo-theme-neo-dark');

        await expect(strip.stage).toHaveCSS('height', '304px');
        await expect(strip.view.locator('.neo-carousel-translate-x-0 .neo-photo-strip-caption')).toBeInViewport({ratio: 1});
        for (const button of [strip.previous, strip.next, strip.add]) {
            await expectTarget(button, 44);
            await expect(button).toBeInViewport({ratio: 1})
        }
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

        await strip.add.tap();
        await expect(strip.progress).toBeVisible();
        await expect(strip.progress).toBeInViewport({ratio: 1});
        await expect(strip.progress).toHaveAttribute('value', '100');
        await expect(strip.done).toBeInViewport({ratio: 1});
        await strip.done.tap();
        await expect(strip.toast).toHaveCount(0);
        await expect(strip.progress).toBeHidden();
        await expect(strip.next).toBeFocused();

        await page.setViewportSize({width: 1280, height: 720});
        await expect(strip.stage).toHaveCSS('height', '280px')
    });

    test('a vertical touch on the photo scrolls the overflowing example natively', async ({page}) => {
        await page.setViewportSize({width: 320, height: 360});

        const strip = await openStrip(page, 'neo-theme-neo-dark'),
              cdp   = await page.context().newCDPSession(page);

        try {
            await expectSwipeRegistration(strip.stage);
            await expect(strip.active).toHaveAttribute('alt', 'Observatory');
            await expect.poll(() => strip.view.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);

            const {x, y, width, height} = await strip.stage.boundingBox(),
                  point                 = offset => [{id: 1, x: x + width / 2, y: y + height * 0.65 - offset}],
                  start                 = Date.now() / 1000;

            await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', timestamp: start, touchPoints: point(0)});
            for (let step = 1; step <= 5; step++) {
                await cdp.send('Input.dispatchTouchEvent', {
                    type: 'touchMove', timestamp: start + step / 60, touchPoints: point(step * 24)
                })
            }
            await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', timestamp: start + 6 / 60, touchPoints: []});

            await expect.poll(() => strip.view.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
            await expect(strip.active).toHaveAttribute('alt', 'Observatory')
        } finally {
            await cdp.detach()
        }
    });

    for (const theme of THEMES) {
        test(`${theme}: swipe, upload, page in both directions and dismiss with touch`, async ({page}) => {
            const strip = await openStrip(page, theme),
                  cdp   = await page.context().newCDPSession(page),
                  left  = [0.82, 0.74, 0.63, 0.51, 0.38, 0.26, 0.15],
                  right = left.slice().reverse();

            try {
                await expect(strip.stage).toHaveCSS('height', '480px');
                for (const button of [strip.previous, strip.next, strip.add]) await expectTarget(button);

                await expect(strip.progress).toBeHidden();
                await expect(strip.active).toHaveAttribute('alt', 'Observatory');
                await expectSwipeRegistration(strip.stage);
                await tap(cdp, strip.next);
                await expect(strip.active).toHaveAttribute('alt', 'Night service');
                await swipe(cdp, strip.stage, left);
                await expect(strip.active).toHaveAttribute('alt', 'Observatory');

                const activation = await observeActivation(strip.add);
                try {
                    await tap(cdp, strip.add);
                    await expect.poll(() => activation.jsonValue()).toEqual(['pointerdown', 'pointerup', 'click'])
                } finally {
                    await activation.dispose()
                }

                await expect(strip.progress).toBeVisible();
                await expect.poll(() => strip.progress.evaluate(node => node.value > 0 && node.value < node.max)).toBe(true);
                await expect(strip.progress).toHaveAttribute('value', '100');
                await expect(strip.active).toHaveAttribute('alt', 'Night edition');
                await expect.poll(() => strip.active.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
                const added = strip.view.getByRole('button', {name: 'Sample added', exact: true});
                await expect(added).toBeDisabled();

                await expect(strip.toast).toBeVisible();
                await expectTarget(strip.done);
                await tap(cdp, strip.done);
                await expect(strip.toast).toHaveCount(0);
                await expect(strip.progress).toBeHidden();
                await expect(added).toBeDisabled();
                await expect(strip.next).toBeFocused();

                await swipe(cdp, strip.stage, left);
                await expect(strip.active).toHaveAttribute('alt', 'Observatory');
                await swipe(cdp, strip.stage, right);
                await expect(strip.active).toHaveAttribute('alt', 'Night edition');
                await swipe(cdp, strip.stage, right);
                await expect(strip.active).toHaveAttribute('alt', 'Night service');

                await expect.poll(() => strip.view.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
            } finally {
                await cdp.detach()
            }
        })
    }
});

test.describe('Phone Photo Strip keyboard', () => {
    test.use({viewport: PHONE, hasTouch: false, isMobile: false, reducedMotion: 'reduce'});

    test('tab order pages, adds a sample and dismisses the completion toast', async ({page}) => {
        const strip = await openStrip(page, 'neo-theme-material-dark');

        await tabTo(page, strip.next);
        await page.keyboard.press('Enter');
        await expect(strip.active).toHaveAttribute('alt', 'Night service');
        await tabTo(page, strip.previous);
        await page.keyboard.press('Space');
        await expect(strip.active).toHaveAttribute('alt', 'Observatory');

        await tabTo(page, strip.add);
        await page.keyboard.press('Enter');
        await expect(strip.toast).toBeVisible();
        await expect(strip.active).toHaveAttribute('alt', 'Night edition');
        await tabTo(page, strip.done);
        await page.keyboard.press('Enter');
        await expect(strip.toast).toHaveCount(0);
        await expect(strip.progress).toBeHidden();
        await expect(strip.next).toBeFocused()
    })
});
