import {expect, test} from '@playwright/test';

/**
 * @summary Holds each centered slide's entrance at one quarter of its motion for a reliable geometry read.
 * @param {import('@playwright/test').Locator} track
 */
async function holdSlideEntrances(track) {
    await track.evaluate(node => {
        const hold = ({target}) => {
            if (!target.matches('.neo-carousel-item.neo-carousel-translate-x-0')) return;

            const motion = target.getAnimations().find(animation =>
                animation.effect.getKeyframes().some(frame => frame.transform));

            if (motion) {
                motion.pause();
                motion.currentTime = motion.effect.getComputedTiming().activeDuration / 4
            }
        };

        node.addEventListener('animationstart', hold);
        node.addEventListener('transitionrun', hold)
    })
}

/**
 * @summary Pages to the expected photo and asserts which side the incoming slide is painted on.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} track
 * @param {String} direction
 * @param {String} photo
 */
async function expectEntry(page, track, direction, photo) {
    const incoming = track.locator('.neo-carousel-item.neo-carousel-translate-x-0');

    await page.getByRole('button', {name: direction, exact: true}).click();
    await expect(incoming.locator('img')).toHaveAttribute('alt', photo);

    await expect.poll(() => incoming.evaluate(node => {
        if (!node.getAnimations().some(animation => animation.playState === 'paused')) return 0;

        return Math.sign(node.getBoundingClientRect().left - node.parentElement.getBoundingClientRect().left)
    }), `${direction} brings ${photo} in from the expected side`).toBe(direction === 'Next' ? 1 : -1);

    await track.evaluate(node => node.getAnimations({subtree: true}).forEach(animation => animation.finish()))
}

test('Photo Strip enters from the requested side before and after adding a third photo', async ({page}) => {
    await page.setViewportSize({width: 402, height: 714});
    await page.goto('/examples/component/photoStrip/index.html');

    const track = page.locator('.neo-carousel-inner');

    await expect(track.locator('.neo-carousel-item')).toHaveCount(2);
    await holdSlideEntrances(track);
    await expectEntry(page, track, 'Next', 'Night service');
    await expectEntry(page, track, 'Next', 'Observatory');
    await expectEntry(page, track, 'Previous', 'Night service');
    await expectEntry(page, track, 'Previous', 'Observatory');

    await page.getByRole('button', {name: 'Add sample photo', exact: true}).click();
    await expect(track.locator('.neo-carousel-item')).toHaveCount(3);
    await expectEntry(page, track, 'Next', 'Observatory');
    await expectEntry(page, track, 'Next', 'Night service');
    await expectEntry(page, track, 'Previous', 'Observatory')
});
