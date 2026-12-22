import {expect, test} from '@playwright/test';

const route = '/examples/theme/lastConnection/index.html';

/** @summary Reads painted row order while the native grid recycles its DOM row pool. */
async function stationTimes(page) {
    return page.locator('.connection-grid .neo-grid-row:visible').evaluateAll(rows => rows.map(row => ({
        y: row.getBoundingClientRect().top, time: row.querySelector('[data-field="time"]')?.textContent.trim()
    })).filter(r => r.time).sort((a,b) => a.y-b.y).map(r => r.time))
}

test('arrival crosses midnight and both passenger boards follow their own desk', async ({page, context}) => {
    await page.goto(route);
    const outcome = page.locator('.connection-verdict'), undo = page.getByRole('button', {name: 'Undo', exact: true});
    await expect(outcome).toContainText('8 minutes to change');
    await expect(undo).toBeDisabled();
    await expect.poll(() => stationTimes(page)).toEqual(['23:56','23:59','00:04']);

    const other = await context.newPage();
    await other.goto(route);
    await expect(other.locator('.connection-verdict')).toContainText('8 minutes to change');

    const detach = () => Promise.all([
        page.waitForEvent('popup'), page.getByRole('button', {name: 'Detach board'}).click()
    ]).then(([popup]) => popup);
    let popup = await detach();
    await expect(popup.locator('.connection-verdict')).toContainText('8 minutes to change');
    await page.getByRole('button', {name: 'Delay arrival 6 min'}).click();
    for (const board of [page, popup]) {
        await expect(board.locator('.connection-verdict strong')).toHaveText('Connection missed');
        await expect(board.locator('.connection-verdict')).toContainText('3 minutes short');
        await expect(board.locator('.connection-clocks')).toContainText('Arrive · 3 Dec');
        await expect.poll(() => stationTimes(board)).toEqual(['23:59','00:02','00:04'])
    }
    await expect(other.locator('.connection-verdict')).toContainText('8 minutes to change');
    await popup.close();
    popup = await detach();
    await expect(popup.locator('.connection-verdict')).toContainText('3 minutes short');
    await undo.click();
    await expect(popup.locator('.connection-verdict')).toContainText('8 minutes to change');
    await expect.poll(() => stationTimes(page)).toEqual(['23:56','23:59','00:04']);
    await expect(undo).toBeDisabled()
});

test('native Scheduler keyboard edits respect the five-minute walk at phone width', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route + '?theme=neo-theme-emmy-light');
    const answer = page.locator('.connection-verdict'), train = page.locator('.neo-timeline-bar[data-event-id="22"]');
    await expect(answer).toBeInViewport();
    await expect(page.locator('.connection-desk')).toHaveClass(/neo-theme-emmy-light/);
    await train.focus();
    for (const gap of [7,6,5]) {
        await page.keyboard.press('Control+ArrowRight');
        await expect(answer).toContainText(gap + ' minutes to change')
    }
    await page.keyboard.press('Control+ArrowRight');
    await expect(answer).toContainText('1 minute short');
    await page.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(answer).toContainText('5 minutes to change');
    await page.locator('.connection-mast .neo-button').click();
    await expect(page.locator('.connection-desk')).toHaveClass(/neo-theme-emmy-dark/);
    await expect(answer).toContainText('5 minutes to change');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
});

test('ordinary Enter and Space reach the snap edits without a system modifier', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(route + '?theme=neo-theme-emmy-light');
    const answer = page.locator('.connection-verdict'),
        train    = page.locator('.neo-timeline-bar[data-event-id="22"]'),
        menu     = page.getByRole('menu', {name: 'Scheduling commands'});

    await expect(answer).toContainText('8 minutes to change');
    await train.focus();
    await expect(train).toHaveAttribute('aria-haspopup', 'menu');
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await expect(menu.getByText('Move earlier', {exact: true})).toBeVisible();
    await expect(menu.getByText('Move later', {exact: true})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).not.toBeVisible();
    await expect(train).toBeFocused();
    await expect(answer).toContainText('8 minutes to change');

    await page.keyboard.press('Space');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', {name: 'Move earlier'})).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', {name: 'Move later'})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).not.toBeVisible();
    await expect(answer).toContainText('7 minutes to change');
    await expect(train).toBeFocused();
});
