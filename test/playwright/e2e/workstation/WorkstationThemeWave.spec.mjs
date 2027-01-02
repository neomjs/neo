import {expect, test} from '../../fixtures.mjs';

/**
 * @summary One click on the Workstation's theme button sends one circle through the main window and a torn-out pane's window.
 *
 * Both are real browser windows with a frame of their own (`viewport: null`), and the App Worker works out from their places what
 * each has to draw. The arm notes the reveal each window registers and turns it back into px of the screen, where both have to be the
 * same circle, begun at the same moment. The unit spec of `Neo.manager.Window#startReveal()` owns the arithmetic for other places and sizes.
 */
test.use({viewport: null});

const HEADER = '.neo-tab-header-toolbar',
      PANE   = 'Live Event Stream',
      TAB    = '.neo-tab-header-button';

/** @summary Notes every reveal a window registers, and reports the window's place as a pointer that leaves the page would. */
const observe = page => page.evaluate(() => {
    const root = document.documentElement, animate = root.animate.bind(root);

    window.reveals = [];

    root.animate = (keyframes, options) => {
        const effect = animate(keyframes, options);

        // The start is noted right away: the engine cancels its effects at the end, and a cancelled one has none
        options?.pseudoElement === '::view-transition-new(root)' && queueMicrotask(() => window.reveals.push({
            began: Date.now() - performance.now() + effect.startTime, keyframes, options
        }));

        return effect
    };

    Neo.main.addon.WindowPosition.publishGeometry()
});

/** @summary The circle a window draws, in px of the screen, and the wall clock moment at which it began. */
const readCircle = page => page.evaluate(() => {
    const [{began, keyframes, options}] = window.reveals,
          {innerHeight, innerWidth}     = window,
          [radius, x, y]                = keyframes[1].clipPath.match(/-?[\d.]+(?=%)/g).map(value => Number(value) / 100);

    return {
        began,
        duration: options.duration,
        radius  : radius * Math.hypot(innerWidth, innerHeight) / Math.SQRT2,
        x       : window.screenX + x * innerWidth,
        y       : window.screenY + window.outerHeight - innerHeight + y * innerHeight
    }
});

test('the theme button sends one circle through the main window and a torn-out pane', async ({context, page}) => {
    await page.goto('/apps/workstation/index.html');
    await page.waitForSelector(`${TAB}.neo-draggable`, {timeout: 60000});

    const header = page.locator(HEADER).filter({has: page.locator(TAB, {hasText: PANE})}).first(),
          opens  = context.waitForEvent('page', {timeout: 45000});

    await header.locator(TAB, {hasText: PANE}).click();
    await header.locator('.neo-toolbar-action:has(span[class*="window-restore"])').click();

    const popup = await opens;

    await expect(popup.locator('.neo-grid-row').first()).toBeVisible({timeout: 45000});
    await observe(page);
    await observe(popup);

    await expect(popup.locator('.neo-theme-blue-slate-dark').first()).toBeAttached();

    const clicked = Date.now();

    await page.getByRole('button', {name: 'Light mode'}).click();

    for (const [name, target] of [['main', page], ['torn-out', popup]]) {
        await expect.poll(() => target.evaluate(() => window.reveals.length), `the ${name} window draws the reveal`).toBe(1);
        await expect(target.locator('.neo-theme-blue-slate-light').first()).toBeAttached()
    }

    const [first, second] = await Promise.all([page, popup].map(readCircle));

    expect(Math.hypot(first.x - second.x, first.y - second.y), 'the same place on the screen').toBeLessThan(1.5);
    expect(Math.abs(first.radius - second.radius), 'and the same size').toBeLessThan(1.5);
    expect(second.duration).toBe(first.duration);
    expect(first.began).toBeGreaterThan(clicked);
    expect(Math.abs(first.began - second.began), 'at every moment, for both began together').toBeLessThan(5);

    await expect(popup.locator('.neo-theme-blue-slate-dark')).toHaveCount(0)
});
