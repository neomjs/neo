import {test, expect} from '../../fixtures.mjs';

const URL = '/examples/tidewatch/';

/**
 * @summary Moves a live, existing pane to a popup using the Dock header.
 * @param {Object} page Opener
 * @param {String} name Tab name
 * @param {String} route Tear-out key
 * @returns {Promise<Object>}
 */
async function popOut(page, name, route) {
    const tab = page.getByRole('tab', {name, exact: true});
    await tab.click();
    const header = page.locator('.neo-tab-header-toolbar').filter({has: tab});
    const action = header.locator('.neo-toolbar-action:has(.fa-window-restore)').filter({visible: true});
    await expect(action).toHaveCount(1);

    const [popup] = await Promise.all([page.waitForEvent('popup'), action.click()]);
    await popup.waitForURL(new RegExp('[?&]tearout=' + route + '(?:&|$)'));
    return popup
}

test('Tidewatch files a draft once and refreshes the detached Gantt and opener Board', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 980});
    const errors = [], httpFailures = [];
    page.context().on('response', response => {
        if (response.status() >= 400) httpFailures.push(`${response.status()} ${response.url()}`)
    });
    const watch = target => {
        target.on('pageerror', error => errors.push(error.message));
        target.on('console', message => {if (message.type() === 'error') errors.push(`${message.text()} (${message.location().url || 'no source URL'})`)})
    };
    watch(page);
    await page.goto(URL);

    const route = await popOut(page, 'Route timeline', 'routes');
    watch(route);
    const routeBar = route.getByRole('button', {name: /^South Weir \(/});
    const slot     = page.getByRole('button', {name: /^South Weir \(/}).filter({visible: true});
    const board    = page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'});
    await expect(routeBar).toBeVisible();
    await expect(board).toContainText('08:30 UTC');
    await slot.hover();
    const before = await routeBar.evaluate(el => el.style.insetInlineStart);
    const source = await slot.evaluate(el => el.style.insetInlineStart);
    const box    = await slot.boundingBox();

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + box.width / 5, box.y + box.height / 2, {steps: 12});
    await page.mouse.up();
    await expect(page.getByRole('status').filter({hasText: 'Draft 08:35 UTC'})).toContainText('not filed');
    await expect(board).toContainText('08:30 UTC');
    expect(await slot.evaluate(el => el.style.insetInlineStart)).toBe(source);
    expect(await routeBar.evaluate(el => el.style.insetInlineStart)).toBe(before);

    const schedule = await popOut(page, 'Crew schedule', 'schedule');
    watch(schedule);
    const status = schedule.getByRole('status').filter({hasText: 'Filed'});
    const file   = schedule.getByRole('button', {name: 'File this move'});
    await expect(status).toContainText('Draft 08:35 UTC');
    await file.click();
    await expect(status).toContainText('R1');
    await expect(file).toBeDisabled();
    await expect(board).toContainText('08:35 UTC');
    await expect.poll(() => routeBar.evaluate(el => el.style.insetInlineStart)).not.toBe(before);

    await schedule.getByLabel('Proposed South Weir slot UTC').selectOption({label: '08:40'});
    await expect(file).toBeEnabled();
    await page.getByRole('button', {name: 'Simulate external update'}).click();
    await expect(status).toContainText('stale draft');
    await expect(file).toBeDisabled();
    await expect(board).toContainText('08:35 UTC');
    expect(errors, `HTTP failures: ${httpFailures.join(', ') || 'none'}`).toEqual([])
});

test('Tidewatch keeps the proposal controls usable in a phone-width Dock', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(URL);
    const propose = page.getByLabel('Proposed South Weir slot UTC'),
          file    = page.getByRole('button', {name: 'File this move'}),
          discard = page.getByRole('button', {name: 'Discard draft'}),
          status  = page.getByRole('status').filter({hasText: 'Filed'});
    const simulate = page.getByRole('button', {name: 'Simulate external update'});
    await expect(simulate).toBeInViewport({ratio: 1});
    expect((await simulate.boundingBox()).width).toBeLessThan(260);
    for (const control of [propose, file, discard]) {
        await expect(control).toBeInViewport({ratio: 1});
        expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    expect(await page.locator('.tidewatch-scheduler-pane').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    await propose.selectOption({label: '08:35'});
    await expect(status).toContainText('Draft 08:35 UTC');
    await page.getByRole('tab', {name: 'Visit board'}).click();
    await expect(page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'})).toContainText('08:30 UTC');
    await page.getByRole('tab', {name: 'Crew schedule'}).click();
    await expect(status).toContainText('Draft 08:35 UTC');
    await expect(file).toBeInViewport({ratio: 1});
    await file.click();
    await expect(status).toContainText('Move filed at R1')
});

test('Tidewatch returns the same live draft when its themed Dock window closes', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 980});
    await page.goto(URL + '?theme=neo-theme-neo-light');
    await page.getByLabel('Proposed South Weir slot UTC').selectOption({label: '08:35'});

    const proposal = view => view.getByRole('status').filter({hasText: 'Filed'});
    const statusId = await proposal(page).getAttribute('id');
    expect(statusId).toBeTruthy();
    await expect(proposal(page)).toContainText('Draft 08:35 UTC');
    const popup = await popOut(page, 'Crew schedule', 'schedule');

    await expect(proposal(popup)).toContainText('Draft 08:35 UTC');
    await expect(proposal(popup)).toHaveAttribute('id', statusId);
    await expect(page.locator('body')).toHaveClass(/neo-theme-neo-light/);
    await expect(popup.locator('body')).toHaveClass(/neo-theme-neo-light/);
    await popup.close({runBeforeUnload: true});
    await expect(proposal(page)).toContainText('Draft 08:35 UTC');
    await expect(proposal(page)).toHaveAttribute('id', statusId);
    const board = page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'});
    await expect(board).toContainText('08:30 UTC');
    await page.getByRole('button', {name: 'File this move'}).click();
    await expect(board).toContainText('08:35 UTC');
});

test('Tidewatch keeps an unfiled draft in its own window while the first window reloads', async ({page}) => {
    await page.goto(URL);
    await page.getByLabel('Proposed South Weir slot UTC').selectOption({label: '08:35'});

    const popup    = await popOut(page, 'Crew schedule', 'schedule'),
          proposal = view => view.getByRole('status').filter({hasText: 'Filed'}),
          board    = page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'});

    await expect(proposal(popup)).toContainText('Draft 08:35 UTC');
    await page.reload();

    await expect(board).toContainText('08:30 UTC');
    await expect(page.getByRole('tab', {name: 'Crew schedule', exact: true})).toHaveCount(0);
    await expect(proposal(popup), 'the draft survives the reload').toContainText('Draft 08:35 UTC');

    await popup.getByRole('button', {name: 'File this move'}).click();
    await expect(board, 'and filing it reaches the reloaded page').toContainText('08:35 UTC')
});

test('Tidewatch bar labels use the visit name when it fits and one letter on a phone', async ({page}) => {
    const labels = cls => page.locator(`.${cls} .neo-timeline-bar-label`);

    for (const viewport of [{width: 1280, height: 800}, {width: 1440, height: 900}]) {
        await page.setViewportSize(viewport);
        await page.goto(URL);
        await page.getByRole('tab', {name: 'Crew schedule'}).click();
        await expect(labels('tidewatch-schedule')).toHaveText(['North Jetty', 'South Weir']);
        await page.getByRole('tab', {name: 'Route timeline'}).click();
        await expect(labels('tidewatch-timeline')).toHaveText(['North Jetty', 'South Weir'])
    }

    await page.setViewportSize({width: 390, height: 844});
    await page.goto(URL);
    await page.getByRole('tab', {name: 'Crew schedule'}).click();
    await expect(labels('tidewatch-schedule')).toHaveText(['N', 'S']);
    await page.getByRole('tab', {name: 'Route timeline'}).click();
    await expect(labels('tidewatch-timeline')).toHaveText(['N', 'S'])
});

test('Tidewatch stages any exact slot without dragging and files it only once', async ({page}) => {
    for (const width of [1440, 390]) {
        await page.setViewportSize({width, height: 844});
        await page.goto(URL);
        const status = page.getByRole('status').filter({hasText: 'Filed'}),
              slot   = page.getByLabel('Proposed South Weir slot UTC');

        await expect(slot).toBeVisible();
        await expect(slot.locator('option')).toHaveText([
            'Select…', '08:25', '08:35', '08:40', '08:45', '08:50', '08:55', '09:00',
            '09:05', '09:10', '09:15', '09:20'
        ]);
        if (width === 1440) {
            await slot.focus();
            await page.keyboard.press('Home');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Enter')
        } else {
            // The native select supports a discrete click/tap, never a drag.
            await slot.selectOption({label: '08:25'})
        }
        await expect(status).toContainText('Draft 08:25 UTC');
        const discard = page.getByRole('button', {name: 'Discard draft'}),
              file    = page.getByRole('button', {name: 'File this move'});
        await discard.click();
        await expect(status).toContainText('Filed 08:30 UTC · R0.');
        await expect(status).not.toContainText('Draft');
        await expect(slot.locator('option:checked')).toHaveText('Select…');
        await expect(file).toBeDisabled();
        await expect(discard).toBeDisabled();
        await slot.selectOption({label: '08:25'});
        await expect(status).toContainText('Draft 08:25 UTC');
        if (width === 1440) {
            const popup = await popOut(page, 'Crew schedule', 'schedule'),
                  filed = popup.getByRole('status').filter({hasText: 'Filed'}),
                  file  = popup.getByRole('button', {name: 'File this move'});
            await expect(filed).toContainText('Draft 08:25 UTC');
            await expect(popup.getByLabel('Proposed South Weir slot UTC').locator('option:checked')).toHaveText('08:25');
            await file.click();
            await expect(filed).toContainText('R1');
            await expect(file).toBeDisabled();
            await expect(page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'})).toContainText('08:25 UTC');
            await popup.close({runBeforeUnload: true})
        } else {
            await page.getByRole('tab', {name: 'Visit board'}).click();
            await expect(page.locator('.tidewatch-board .neo-board-card').filter({hasText: 'South Weir'})).toContainText('08:30 UTC');
            await page.getByRole('tab', {name: 'Crew schedule'}).click();
            await expect(status).toContainText('Draft 08:25 UTC');
            await page.getByRole('button', {name: 'File this move'}).click();
            await expect(status).toContainText('R1')
        }
        await expect(status).toContainText('Filed 08:25 UTC · R1.');
        await slot.selectOption({label: '09:20'});
        await expect(status).toContainText('Draft 09:20 UTC, not filed.');
        await file.click();
        await expect(status).toContainText('Filed 09:20 UTC · R2.');
        await expect(slot.locator('option:checked')).toHaveText('Select…');
        await expect(slot.locator('option').filter({hasText: /^09:20$/})).toHaveCount(0);
        await expect(slot.locator('option').filter({hasText: /^08:25$/})).toHaveCount(1);
        await expect(file).toBeDisabled();
        await expect(discard).toBeDisabled()
    }
});
