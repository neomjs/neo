import {expect, test} from '@playwright/test';

const app = scheme => `/examples/theme/seedLibrary/index.html?theme=neo-theme-vega-${scheme}`;

/**
 * @summary The success toast's background in the theme the body carries now: what a toast without a theme of its own
 * paints, since it mounts under the body.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>}
 */
async function bodySuccessBackground(page) {
    return page.evaluate(() => {
        const probe = document.createElement('div');

        probe.style.backgroundColor = 'var(--neo-toast-success-background-color)';
        document.body.appendChild(probe);

        const colour = getComputedStyle(probe).backgroundColor;

        probe.remove();
        return colour
    })
}

/**
 * @summary Opens the next returned slip of the Seed Library, mends it and deposits it: a toast confirms the landing.
 * @param {import('@playwright/test').Page} page
 * @param {String} slip The title the open slip shows
 * @param {Object} mend Field label to value
 */
async function deposit(page, slip, mend) {
    await page.getByRole('button', {name: 'Next returned slip'}).click();
    await expect(page.locator('.seed-library-slip-title')).toHaveText(`Returned: ${slip}`);

    for (const [name, value] of Object.entries(mend)) {
        await page.getByRole('textbox', {name, exact: true}).fill(value)
    }

    await expect(page.locator('.seed-library-slip .neo-textfield.neo-invalid')).toHaveCount(0);
    await page.getByRole('button', {name: 'Deposit', exact: true}).click()
}

for (const [scheme, other] of [['light', 'dark'], ['dark', 'light']]) {
    test(`${scheme} to ${other}: a toast that shows during a theme switch takes the new theme, and so does the next one`, async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(app(scheme));
        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);

        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        // The toasts stay until the spec has read them: the theme the switch loads can take longer than removeDelay
        await appWorker.evaluate(() => {
            const create = Neo.toast;

            Neo.toast = config => create({...config, removeDelay: null})
        });

        const toasts = page.locator('.neo-toast'),
              label  = other === 'dark' ? 'Dark' : 'Light';

        await deposit(page, 'Lazy Housewife', {Germination: '92', Drawer: 'B-04'});
        await expect(toasts).toHaveText(['Lazy Housewife, 12 packets, is in drawer B-04.']);

        const before = await bodySuccessBackground(page);

        await expect(toasts.first()).toHaveCSS('background-color', before);

        // The switch lands while the toast shows: it paints the new theme and keeps no class of the old one
        await page.getByRole('button', {name: `Switch to Seam and Sprig ${label}`, exact: true}).click();
        await expect(page.locator('.seed-library')).toHaveClass(new RegExp(`neo-theme-vega-${other}`));
        await expect.poll(() => bodySuccessBackground(page)).not.toBe(before);

        const after = await bodySuccessBackground(page);

        await expect(toasts.first()).toHaveCSS('background-color', after);
        await expect(toasts.first()).not.toHaveClass(/neo-theme-/);
        expect(await appWorker.evaluate(id => Neo.getComponent(id).getTheme(), await toasts.first().getAttribute('id')),
            'its getTheme() names what it paints').toBe(`neo-theme-vega-${other}`);

        // A toast created after the switch paints it too
        await deposit(page, 'Boston Marrow', {Harvested: '2025', Packets: '4'});
        await expect(toasts).toHaveCount(2);
        await expect(toasts.filter({hasText: 'Boston Marrow'})).toHaveCSS('background-color', after)
    })
}
