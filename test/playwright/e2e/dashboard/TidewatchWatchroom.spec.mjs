import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

const route = '/examples/tidewatchWatchroom/';

/** @summary Finds an action by its visible label rather than its position in a pane. */
const button = (page, name) => page.getByRole('button', {name, exact: true});

/**
 * @summary Tells whether a canvas worker draws the estuary map. Without one the map shows its still picture.
 * @param {Object} browser
 * @param {Object} page Watchroom window.
 * @returns {Promise<Boolean>}
 */
async function isMapDrawn(browser, page) {
    const worker = await attachPageSharedAppWorker({browser, page});

    try {
        return await worker.evaluate(() => Neo.manager.Component.items.some(item =>
            item.className.endsWith('.EstuaryCanvas') && item.isCanvasReady))
    } finally {
        await worker.close()
    }
}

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
          opening         = page.waitForEvent('popup', {timeout: 10000});

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 14, y + 8, {steps: 5});
    await page.mouse.move(x + 20, y + 28, {steps: 5});
    await page.mouse.move(width + 160, height + 120, {steps: 36});
    const popup = await opening;
    await popup.waitForURL(new RegExp('[?&]tearout=' + target + '(?:[&#]|$)'), {timeout: 10000});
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
    await expect(page.getByRole('heading', {name: 'Dispatch bridge'})).toBeVisible();
    await expect(page.locator('.estuary-canvas')).toHaveAttribute('data-visual', 'worker')
}

test('A weather disruption blocks both pinning and dispatch of an invalid booking', async () => {
    const {default: Shift} = await import('../../../../examples/tidewatchWatchroom/shift/Shift.mjs');
    const start            = Shift.newShift(),
          booked = Shift.applyCommand(start, {type: 'book', id: 'j-oxy', crew: 'tern', start: 485, expectedRevision: 0}),
          advanced = Shift.applyCommand(booked.state, {type: 'advance', to: 485, expectedRevision: 1}),
          issue = Shift.workQueue(advanced.state).find(visit => visit.id === 'j-oxy');

    expect(booked.ok).toBe(true);
    expect(advanced.ok).toBe(true);
    expect(issue.problem).toContain('Tern can no longer take this visit');

    for (const type of ['pin', 'dispatch']) {
        const denied = Shift.applyCommand(advanced.state, {type, id: 'j-oxy', expectedRevision: 2});
        expect(denied.ok).toBe(false);
        expect(denied.state.revision).toBe(2)
    }
});

test('An unreplayable watch opens a fresh ledger that can be saved', async ({page}) => {
    await page.goto(route + '#/dock');
    // Let the first worker finish opening its database before seeding the old journal.
    await expect(button(page, 'Start Stormglass exercise')).toBeEnabled();
    await page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('tidewatch-field-operations', 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error)
        });

        await new Promise((resolve, reject) => {
            const txn = db.transaction('casebooks', 'readwrite');
            // Earlier code allowed this dispatch after Tern became unavailable.
            txn.objectStore('casebooks').put({
                stamp: 'old-watch',
                book : {version: 1, sealed: [], active: {number: 1, journal: [
                    {type: 'book', id: 'j-oxy', crew: 'tern', start: 485, expectedRevision: 0},
                    {type: 'advance', to: 485, expectedRevision: 1},
                    {type: 'dispatch', id: 'j-oxy', expectedRevision: 2}
                ]}}
            }, 'king-tide');
            txn.oncomplete = resolve;
            txn.onabort = () => reject(txn.error)
        });

        db.close()
    });

    await page.reload();
    await expect(page.getByRole('status').filter({hasText: 'The saved watch could not be replayed'})).toBeVisible();
    await button(page, 'Start Stormglass exercise').click();
    await expect(button(page, 'Start Stormglass exercise')).toBeHidden();
    await page.reload();
    await expect(page.getByRole('heading', {name: 'Dispatch bridge'})).toBeVisible();
    await expect(page.getByRole('status').filter({hasText: 'The saved watch could not be replayed'})).toHaveCount(0);
    await expect(button(page, 'Start Stormglass exercise')).toBeHidden()
});

test('Watchroom carries a native booking draft to a detached Scheduler and refuses a stale draft', async ({page}) => {
    await openDispatch(page);

    const bar      = page.locator('.tw-native-crew .neo-timeline-bar').filter({hasText: 'South Weir'}),
          revision = page.locator('.tw-dock-badge'),
          draft    = page.locator('.tw-move-draft');

    await expect(bar).toBeVisible();
    const schedule = page.locator('.tw-native-crew');
    await expect.poll(() => schedule.evaluate(grid => {
        const bottom = grid.querySelector('.neo-grid-body').getBoundingClientRect().bottom;
        const rows   = [...grid.querySelectorAll('[role="rowgroup"] [role="row"]')];
        return {
            visible: rows.filter(row => row.getBoundingClientRect().bottom <= bottom + 1).length,
            clipped: [...grid.querySelectorAll('.neo-timeline-bar-label')]
                .filter(label => label.scrollWidth > label.clientWidth + 1)
                .map(label => label.textContent)
        }
    })).toEqual({visible: 3, clipped: []});

    const before = await bar.evaluate(el => el.style.insetInlineStart);
    const bounds = await bar.boundingBox();
    const center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x + 6, center.y, {steps: 2});
    await page.mouse.move(center.x + 28, center.y, {steps: 10});
    await page.mouse.up();

    await expect(draft).toContainText('not filed');
    await expect(page.getByLabel('Proposed start UTC')).toHaveValue('08:35');
    await expect(revision).toContainText('R0');
    expect(await bar.evaluate(el => el.style.insetInlineStart)).toBe(before);
    const reason = page.getByLabel('Manual move reason');
    await reason.pressSequentially('Give the shore crew five minutes to load.');
    await expect(reason).toBeFocused();
    await expect(reason).toHaveValue('Give the shore crew five minutes to load.');
    // The full third row must still fit after the draft fields open.
    await expect.poll(() => schedule.evaluate(grid => {
        const bottom = grid.querySelector('.neo-grid-body').getBoundingClientRect().bottom;
        const rows   = [...grid.querySelectorAll('[role="rowgroup"] [role="row"]')];
        return rows.filter(row => row.getBoundingClientRect().bottom <= bottom + 1).length
    })).toBe(3);

    const editor = await popOut(page, 'Crew schedule', 'schedule');
    await expect(editor.getByLabel('Proposed start UTC')).toHaveValue('08:35');
    await expect(editor.getByLabel('Manual move reason')).toHaveValue('Give the shore crew five minutes to load.');
    await button(editor, 'File this move').click();
    await expect(editor.locator('.tw-move-draft')).toContainText('Move filed at R1.');
    await expect(revision).toContainText('R1');
    await expect(button(editor, 'File this move')).toBeHidden();
    await editor.close({runBeforeUnload: true});

    await page.locator('.neo-tab-header-button').filter({hasText: 'Crew schedule'}).click();
    await expect.poll(() => bar.evaluate(el => el.style.insetInlineStart)).not.toBe(before);
    await button(page, 'South Weir').click();
    await button(page, 'Propose move for selected visit').click();
    await expect(page.getByLabel('Proposed start UTC')).toBeVisible();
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

test('Watchroom keeps a detached Scheduler on its watch through a reload, with the unfiled booking', async ({browser, page}) => {
    await openDispatch(page);
    await expect.poll(() => isMapDrawn(browser, page), {message: 'the map is drawn'}).toBe(true);
    await button(page, 'South Weir').click();
    await button(page, 'Propose move for selected visit').click();
    await page.getByLabel('Manual move reason').fill('Give the shore crew five minutes to load.');

    const editor = await popOut(page, 'Crew schedule', 'schedule'),
          marked = editor.locator('.neo-timeline-bar-highlighted'),
          tab    = page.locator('.neo-tab-header-button').filter({hasText: 'Crew schedule'});
    await expect(marked).toHaveText('South Weir');

    await page.reload();

    await expect(page.locator('.tw-dock-badge')).toContainText('R0');
    await expect.poll(() => isMapDrawn(browser, page), {message: 'the map is drawn again', timeout: 20000}).toBe(true);
    await expect(button(page, 'South Weir')).toHaveAttribute('aria-pressed', 'true');
    await expect(tab).toHaveCount(0);
    await expect(editor.getByLabel('Manual move reason')).toHaveValue('Give the shore crew five minutes to load.');

    await button(page, 'Sedge Basin').click();
    await expect(marked, 'a visit picked on the reloaded page').toHaveText('Sedge Basin');
    await editor.locator('.neo-timeline-bar').filter({hasText: 'North Jetty'}).click();
    await expect(button(page, 'North Jetty'), 'a visit picked in the other window').toHaveAttribute('aria-pressed', 'true');

    await button(editor, 'File this move').click();
    await expect(page.locator('.tw-dock-badge')).toContainText('R1');
    await editor.close({runBeforeUnload: true});
    await expect(tab).toBeVisible()
});

test('A Stormglass slot handle survives successive pointer moves without filing', async ({page}) => {
    await page.goto(route + '#/stormglass');
    await button(page, 'Start Stormglass exercise').click();
    await button(page, 'Fill today’s board').click();
    await page.getByRole('button', {name: /^Move (Sedge Basin|Outer Estuary|Morrow Creek|South Weir)$/}).first().click();

    const slider           = page.getByRole('slider', {name: /^Move .* start$/}),
          original         = await slider.elementHandle(),
          box              = await slider.boundingBox(),
          y                = box.y + box.height / 2,
          {max, min, step} = await slider.evaluate(({max, min, step}) => ({max: +max, min: +min, step: +step}));

    await page.mouse.move(box.x + box.width * 0.3, y);
    await page.mouse.down();

    // Every step repaints the panel around the handle: it has to stay under the pointer, there and back
    for (const ratio of [0.65, 0.2]) {
        await page.mouse.move(box.x + box.width * ratio, y, {steps: 6});
        await expect.poll(async () => Math.abs(await slider.inputValue() - min - (max - min) * ratio)).toBeLessThan(step)
    }

    await page.mouse.up();

    expect(await original.evaluate(element => element.isConnected)).toBe(true);
    await expect(page.locator('.storm-revision')).toContainText('LIVE R0')
});

test('A Stormglass weather button keeps the focus when Enter repaints the panel', async ({page}) => {
    await page.goto(route + '#/stormglass');
    await button(page, 'Start Stormglass exercise').click();

    const stronger = button(page, 'Stronger');

    await stronger.focus();
    await page.keyboard.press('Enter');
    await expect(stronger).toHaveAttribute('aria-pressed', 'true');
    await expect(stronger).toBeFocused()
});

test('Watchroom returns a visit from the 390px field route and closes the same visit in the opener', async ({page}) => {
    const desk = await page.context().newPage();
    await desk.goto(route + '#/stormglass');
    await expect(desk.getByRole('heading', {name: 'Start the Stormglass watch'})).toBeVisible();
    await button(desk, 'Start Stormglass exercise').click();
    await page.goto(route + '#/dock');
    await expect(page.getByRole('heading', {name: 'Dispatch bridge'})).toBeVisible();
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
    const board  = page.getByRole('group', {name: 'Visit workflow board'}),
          closed = board.getByRole('list', {name: 'Closed, 1 card'});

    await expect(closed.getByRole('listitem').filter({hasText: 'Sedge Basin'})).toBeVisible()
});
