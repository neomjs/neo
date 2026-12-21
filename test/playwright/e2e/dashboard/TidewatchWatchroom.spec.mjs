import {expect, test} from '../../fixtures.mjs';

const route = '/examples/tidewatchWatchroom/';

/** @summary Finds an action by its visible label rather than its position in a pane. */
const button = (page, name) => page.getByRole('button', {name, exact: true});

/**
 * @summary Selects a real Dock pane and moves its live instance to another window.
 * @param {Object} page Watchroom window.
 * @param {String} name Visible tab name.
 * @param {String} target Expected tear-out route key.
 * @returns {Promise<Object>} The detached browser window.
 */
async function popOut(page, name, target) {
    const tab = page.locator('.neo-tab-header-button').filter({hasText: name});
    await tab.click();
    const box             = await tab.boundingBox(),
          x               = box.x + box.width / 2,
          y               = box.y + box.height / 2,
          {width, height} = page.viewportSize(),
          opening         = page.waitForEvent('popup');

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 14, y + 8, {steps: 5});
    await page.mouse.move(x + 20, y + 28, {steps: 5});
    await page.mouse.move(width + 160, height + 120, {steps: 36});
    const popup = await opening;
    await popup.waitForURL(new RegExp('[?&]tearout=' + target + '(?:[&#]|$)'));
    await page.mouse.up();
    return popup
}

/**
 * @summary Starts the same exercise through the visible Workroom UI on a clean profile.
 * @param {Object} page Watchroom window.
 */
async function openDispatch(page) {
    await page.setViewportSize({width: 1440, height: 1040});
    await page.goto(route + '#/dock');
    await button(page, 'Start Stormglass exercise').click();
    await expect(page.getByRole('heading', {name: 'Dispatch bridge'})).toBeVisible()
}

test('Watchroom carries a native booking draft to a detached Scheduler and refuses a stale draft', async ({page}) => {
    await openDispatch(page);

    const bar      = page.locator('.tw-native-crew .neo-timeline-bar').filter({hasText: 'South Weir'}),
          revision = page.locator('.tw-dock-badge'),
          draft    = page.locator('.tw-move-draft');

    await expect(bar).toBeVisible();
    const before = await bar.evaluate(el => el.style.insetInlineStart);
    const bounds = await bar.boundingBox();
    const center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 6, center.y, {steps: 2});
    await page.mouse.move(center.x + 20, center.y, {steps: 10});
    await page.mouse.up();

    await expect(draft).toContainText('not filed');
    await expect(page.getByLabel('Proposed start UTC')).toHaveValue('08:35');
    await expect(revision).toContainText('R0');
    expect(await bar.evaluate(el => el.style.insetInlineStart)).toBe(before);
    await page.getByLabel('Manual move reason').fill('Give the shore crew five minutes to load.');

    const editor = await popOut(page, 'Crew schedule', 'schedule');
    await expect(editor.getByLabel('Proposed start UTC')).toHaveValue('08:35');
    await expect(editor.getByLabel('Manual move reason')).toHaveValue('Give the shore crew five minutes to load.');
    await button(editor, 'File this move').click();
    await expect(editor.locator('.tw-move-draft')).toContainText('Move filed at R1.');
    await expect(revision).toContainText('R1');
    await expect(button(editor, 'File this move')).toHaveCount(0);
    await editor.close({runBeforeUnload: true});

    await page.locator('.neo-tab-header-button').filter({hasText: 'Crew schedule'}).click();
    await expect.poll(() => bar.evaluate(el => el.style.insetInlineStart)).not.toBe(before);
    await button(page, 'South Weir').click();
    await button(page, 'Propose move for selected visit').click();
    await page.getByLabel('Proposed start UTC').fill('08:30');
    // The summary is the App Worker's acknowledgement, not just the input DOM value.
    await expect(draft.locator('.tw-move-summary')).toContainText('· 08:30');
    await page.getByLabel('Manual move reason').fill('Compare a return to the original slot.');
    await expect(button(page, 'File this move')).toBeEnabled();

    const newerWatch = await page.context().newPage();
    await newerWatch.goto(route + '#/stormglass');
    await button(newerWatch, 'Fill today’s board').click();
    await newerWatch.getByLabel('Release reason').fill('File the complete plan on the current revision.');
    await button(newerWatch, 'Publish storm plan').click();
    await expect(draft).toContainText('The watch changed. Discard this draft');
    await expect(button(page, 'File this move')).toBeDisabled();
    await expect(revision).toContainText('R2')
});

test('Watchroom returns a visit from the 390px field route and closes the same visit in the opener', async ({page}) => {
    await openDispatch(page);
    const desk = await page.context().newPage();
    await desk.goto(route + '#/stormglass');
    await button(desk, 'Fill today’s board').click();
    await desk.getByLabel('Release reason').fill('File the five visits against the current forecast.');
    await button(desk, 'Publish storm plan').click();
    await expect(page.locator('.tw-dock-badge')).toContainText('R1');
    await button(desk, 'Compound hit').click();
    await button(desk, 'Log Compound hit observation').click();
    await expect(page.locator('.tw-dock-badge')).toContainText('R2');
    await button(desk, 'Shield the plan').click();
    await desk.getByLabel('Release reason').fill('Protect the viable visits without changing the observation.');
    await button(desk, 'Publish storm plan').click();
    await expect(page.locator('.tw-dock-badge')).toContainText('R3');

    await button(page, 'Sedge Basin on map').click();
    await desk.goto(route + '#/shift/SB');
    await button(desk, '→ 08:20').click();
    // Do not dispatch using the prior render's revision after advancing the clock.
    await expect(button(desk, 'Dispatch crew')).toHaveAttribute('data-revision', '4');
    await expect(desk.locator('.shift-storage:visible')).toContainText('Saved locally');
    await button(desk, 'Dispatch crew').click();
    await expect(page.getByRole('link', {name: 'Open field visit'})).toHaveAttribute('href', '#/field/SB');
    const [handset] = await Promise.all([page.waitForEvent('popup'), button(page, 'Open handset window').click()]);
    await handset.setViewportSize({width: 390, height: 844});
    await expect(handset).toHaveURL(/#\/field\/SB$/);
    await expect(handset.getByText('Take the Sedge control sample', {exact: true})).toBeVisible();
    await expect(handset.locator('.field-mission')).toHaveCSS('border-top-style', 'solid');
    await expect(handset.locator('.field-mission')).toHaveCSS('border-top-width', '2px');
    await handset.getByLabel('Handheld oxygen (mg/L)').fill('5.8');
    await button(handset, 'Log observation').click();
    await expect(handset.locator('.field-reading')).toContainText('5.8 mg/L');
    await button(desk, '→ 08:40').click();
    await expect(button(handset, 'Mark crew returned')).toBeEnabled();
    await button(handset, 'Mark crew returned').click();
    await expect(handset.getByText('The crew has already returned.', {exact: false})).toBeVisible();
    await page.locator('.neo-tab-header-button').filter({hasText: 'Visit board'}).click();
    const card = page.locator('.tw-native-board .neo-board-card').filter({hasText: 'Sedge Basin'});
    await expect(card).toBeVisible();
    await expect.poll(() => card.evaluate(el => el.closest('.neo-board-column')?.innerText.split('\n')[0])).toBe('Closed')
});
