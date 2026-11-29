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
 * @summary Performs a trusted Chromium touch swipe through the Carousel's active bounds.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} stage
 */
async function swipeLeft(page, stage) {
    const box = await stage.boundingBox(), cdp = await page.context().newCDPSession(page);
    const at = fraction => [{x: Math.round(box.x + box.width * fraction), y: Math.round(box.y + box.height * 0.42), id: 1}];

    try {
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: at(0.82)});
        for (const fraction of [0.74, 0.63, 0.51, 0.38, 0.26, 0.15]) {
            await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: at(fraction)});
            await page.evaluate(() => new Promise(requestAnimationFrame))
        }
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    } finally {
        await cdp.detach()
    }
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
 * @summary Checks the rendered touch target against the 24 CSS pixel floor.
 * @param {import('@playwright/test').Locator} target
 */
async function expectTarget(target) {
    await expect(target).toBeVisible();
    const {height, width} = await target.boundingBox();

    expect(width).toBeGreaterThanOrEqual(24);
    expect(height).toBeGreaterThanOrEqual(24)
}

test.describe('Phone Photo Strip touch', () => {
    test.use({viewport: PHONE, hasTouch: true, isMobile: true, reducedMotion: 'reduce'});

    for (const theme of THEMES) {
        test(`${theme}: page with a touch button and a trusted swipe`, async ({page}) => {
            const strip = await openStrip(page, theme);
            for (const button of [strip.previous, strip.next]) await expectTarget(button);

            await expect(strip.active).toHaveAttribute('alt', 'Observatory');
            await strip.next.tap();
            await expect(strip.active).toHaveAttribute('alt', 'Night service');
            await swipeLeft(page, strip.stage);
            await expect(strip.active).toHaveAttribute('alt', 'Observatory')
        });

        test(`${theme}: page by touch, add a sample and dismiss the toast`, async ({page}) => {
            const strip = await openStrip(page, theme);
            await expectTarget(strip.add);
            await strip.next.tap();
            await expect(strip.active).toHaveAttribute('alt', 'Night service');
            await strip.add.tap();
            await expect(strip.add, 'the touch tap starts the upload').toBeDisabled();
            await expect(strip.progress).toBeVisible();
            await expect.poll(() => strip.progress.evaluate(node => node.value > 0 && node.value < node.max)).toBe(true);
            await expect(strip.progress).toHaveAttribute('value', '100');
            await expect(strip.active).toHaveAttribute('alt', 'Night edition');
            await expect.poll(() => strip.active.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
            await expect(strip.toast).toBeVisible();
            await expectTarget(strip.done);
            await strip.done.tap();
            await expect(strip.toast).toHaveCount(0);
            await expect(strip.progress).toBeHidden();
            await expect.poll(() => strip.view.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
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
