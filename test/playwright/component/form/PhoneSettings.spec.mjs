import {expect, test} from '@playwright/test';

const PHONE = {width: 390, height: 844};
const THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-material-light', 'neo-theme-material-dark'];

/**
 * @summary Opens the real Settings example at phone width and returns its public controls.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<Object>}
 */
async function openSettings(page, theme) {
    await page.goto('/examples/form/settings/index.html?theme=' + theme);

    const view = page.locator('.neo-phone-settings.' + theme);
    await expect(view.getByRole('heading', {name: 'Playback settings'})).toBeVisible();

    const autoplayLabel = view.locator('.neo-switchfield label').filter({hasText: 'Autoplay'}),
          captionsLabel = view.locator('.neo-switchfield label').filter({hasText: 'Captions'});

    return {
        view,
        autoplayLabel,
        captionsLabel,
        autoplay: autoplayLabel.locator('input'),
        captions: captionsLabel.locator('input'),
        volume  : view.getByRole('slider', {name: /Volume/}),
        speed   : view.getByRole('slider', {name: /Playback speed/}),
        auto    : view.getByRole('button', {name: 'Auto', exact: true}),
        low     : view.getByRole('button', {name: '720p', exact: true}),
        high    : view.getByRole('button', {name: '1080p', exact: true}),
        more    : view.getByRole('button', {name: 'More', exact: true}),
        save    : view.getByRole('button', {name: 'Save settings', exact: true}),
        revert  : page.locator('.neo-phone-settings-menu .neo-list-item').filter({hasText: 'Revert changes'})
    }
}

/**
 * @summary Verifies the size of a visible surface that receives actual touch input.
 * @param {import('@playwright/test').Locator} target
 */
async function expectTouchTarget(target) {
    await expect(target).toBeVisible();
    const {width, height} = await target.boundingBox();

    expect(width).toBeGreaterThanOrEqual(24);
    expect(height).toBeGreaterThanOrEqual(24)
}

/**
 * @summary Moves around the public tab order until the requested control receives focus.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} target
 */
async function tabTo(page, target) {
    const stops = await page.locator('button:visible, input:visible, [tabindex="0"]:visible').count();

    for (let index = 0; index <= stops; index++) {
        if (await target.evaluate(node => node === document.activeElement)) return;
        await page.keyboard.press('Tab')
    }

    await expect(target).toBeFocused()
}

test.describe('Phone Settings touch', () => {
    test.use({viewport: PHONE, hasTouch: true, isMobile: true});

    for (const theme of THEMES) {
        test(`${theme}: visible controls save and restore from a phone`, async ({page}) => {
            const app = await openSettings(page, theme);
            const targets = [app.autoplayLabel, app.captionsLabel, app.volume, app.speed, app.auto,
                app.low, app.high, app.more, app.save];
            for (const target of targets) await expectTouchTarget(target);

            await app.autoplayLabel.tap();
            await app.captionsLabel.tap();
            await expect(app.autoplay).not.toBeChecked();
            await expect(app.captions).toBeChecked();

            for (const slider of [app.volume, app.speed]) {
                const before = await slider.inputValue(), {width, height} = await slider.boundingBox();
                await slider.tap({position: {x: Math.floor(width * 0.8), y: Math.floor(height / 2)}});
                await expect(slider).not.toHaveValue(before)
            }

            const volume = await app.volume.inputValue(), speed = await app.speed.inputValue();
            await app.low.tap();
            await expect(app.low).toHaveAttribute('aria-pressed', 'true');
            await app.save.tap();
            await expect(page.getByText('Settings saved', {exact: true})).toBeVisible();

            await app.high.tap();
            await expect(app.high).toHaveAttribute('aria-pressed', 'true');
            await app.more.tap();
            await expectTouchTarget(app.revert);
            await app.revert.tap();
            await expect(app.low).toHaveAttribute('aria-pressed', 'true');
            await expect(app.volume).toHaveValue(volume);
            await expect(app.speed).toHaveValue(speed);
            await expect.poll(() => app.view.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0)
        })
    }
});

test.describe('Phone Settings keyboard', () => {
    test.use({viewport: PHONE, hasTouch: false, isMobile: false});

    test('the tab order reaches switches, sliders, segmented choice, save and revert', async ({page}) => {
        const app = await openSettings(page, 'neo-theme-material-dark');

        for (const input of [app.autoplay, app.captions]) {
            await tabTo(page, input);
            await page.keyboard.press('Space')
        }
        await expect(app.autoplay).not.toBeChecked();
        await expect(app.captions).toBeChecked();

        for (const slider of [app.volume, app.speed]) {
            const before = await slider.inputValue();
            await tabTo(page, slider);
            await page.keyboard.press('ArrowRight');
            await expect(slider).not.toHaveValue(before)
        }

        await tabTo(page, app.auto);
        await page.keyboard.press('ArrowRight');
        await expect(app.low).toBeFocused();
        await page.keyboard.press('Space');
        await expect(app.low).toHaveAttribute('aria-pressed', 'true');

        await tabTo(page, app.save);
        await page.keyboard.press('Enter');
        await expect(page.getByText('Settings saved', {exact: true})).toBeVisible();

        await tabTo(page, app.low);
        await page.keyboard.press('ArrowRight');
        await expect(app.high).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(app.high).toHaveAttribute('aria-pressed', 'true');

        await tabTo(page, app.more);
        await page.keyboard.press('Enter');
        await expect(app.revert).toBeVisible();
        if (!(await app.revert.evaluate(node => node === document.activeElement))) {
            await page.keyboard.press('ArrowDown')
        }
        await expect(app.revert).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(app.low).toHaveAttribute('aria-pressed', 'true')
    });

    test('segmented choice keeps its roving tab stop after the button ripple clears', async ({page}) => {
        const app = await openSettings(page, 'neo-theme-material-dark');

        await tabTo(page, app.auto);
        await page.keyboard.press('ArrowRight');
        await expect(app.low).toBeFocused();
        await page.keyboard.press('Space');
        await expect(app.low).toHaveAttribute('aria-pressed', 'true');
        await expect(app.low.locator('.neo-button-ripple-wrapper')).toHaveCount(1);

        // Leave the segmented group so Navigator records 720p as its roving tab stop, then let the
        // 400ms button ripple DOM wrapper clear (subtree childList mutation inside the toolbar).
        await tabTo(page, app.save);
        await expect(app.low.locator('.neo-button-ripple-wrapper')).toHaveCount(0);

        await expect(app.low).toHaveAttribute('tabindex', '0');
        await expect(app.auto).toHaveAttribute('tabindex', '-1');
        await tabTo(page, app.low);
        await expect(app.low).toBeFocused()
    })
});
