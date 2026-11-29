import {expect, test} from '@playwright/test';

const APP   = '/examples/theme/kitchenSink/index.html',
      DARK  = 'neo-theme-neo-dark',
      LIGHT = 'neo-theme-neo-light';

/**
 * @summary Opens the kitchen sink on a theme and collects every console error and page error it raises.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 * @returns {Promise<Object>}
 */
async function openKitchenSink(page, theme) {
    const errors = [];

    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(`${APP}?theme=${theme}`);

    const view = page.locator('.neo-kitchen-sink');

    await expect(view.locator('.neo-kitchen-sink-card')).toHaveCount(22);

    return {errors, view}
}

/**
 * @summary Sets the viewport's theme inside the App worker, the one write the switcher makes, without moving focus.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function switchTheme(page, theme) {
    const worker = page.workers().find(candidate => candidate.url().includes('/worker/App.mjs')),
          id     = await page.locator('.neo-kitchen-sink').getAttribute('id');

    expect(worker, 'the example runs its own App worker').toBeDefined();
    await worker.evaluate(([viewportId, value]) => {Neo.getComponent(viewportId).theme = value}, [id, theme])
}

test.describe('Theme kitchen sink', () => {
    test('a switch repaints the cards and keeps a selection, an edit and an open picker', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, LIGHT),
              blair          = view.locator('.neo-list-item', {hasText: 'Blair'}),
              project        = view.getByLabel('Project', {exact: true}),
              status         = view.getByLabel('Status', {exact: true}),
              picker         = page.locator('.neo-picker-container'),
              ink            = () => project.evaluate(input => getComputedStyle(input).color);

        await expect(view).toHaveClass(new RegExp(`\\b${LIGHT}\\b`));

        const lightInk = await ink();

        await blair.click();
        await expect(blair).toHaveClass(/\bneo-selected\b/);
        await project.fill('Atlas 2');
        await status.click();
        await status.press('ArrowDown');
        await expect(picker).toBeVisible();

        await switchTheme(page, DARK);

        await expect(view).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        await expect.poll(ink, {message: 'the field reads the dark text role'}).not.toBe(lightInk);
        await expect(blair).toHaveClass(/\bneo-selected\b/);
        await expect(project).toHaveValue('Atlas 2');
        await expect(picker).toBeVisible();
        await expect(picker).toHaveClass(new RegExp(`\\b${DARK}\\b`));
        expect(errors).toEqual([])
    });

    test('the filter narrows the cards by family or purpose', async ({page}) => {
        const {errors, view} = await openKitchenSink(page, DARK),
              filter         = view.getByPlaceholder('Filter by family or purpose'),
              visible        = view.locator('.neo-kitchen-sink-card:visible h2');

        await filter.fill('time');
        await expect(visible).toHaveText(['Calendar', 'Gantt', 'Scheduler', 'Timeline'], {useInnerText: true});

        await filter.fill('');
        await expect(visible).toHaveCount(22);
        expect(errors).toEqual([])
    })
});
