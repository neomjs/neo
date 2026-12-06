import {test, expect} from '../../fixtures.mjs';

const
    EXAMPLE_URL = '/examples/gantt/taskColumns/index.html?theme=neo-theme-neo-light',
    ADD_BUTTON  = '.tc-toolbar .neo-gantt-add-column',
    MENU_ITEMS  = '.neo-gantt-add-column-menu:visible .neo-list-item';

/**
 * @summary Header labels in a region toolbar, left to right.
 * @param {import('@playwright/test').Page} page
 * @param {String} [selector='.neo-grid-header-button.neo-locked-start']
 * @returns {Promise<String[]>}
 */
function headerLabels(page, selector='.neo-grid-header-button.neo-locked-start') {
    return page.evaluate(sel => [...document.querySelectorAll(sel)]
        .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
        .map(button => button.innerText.trim()), selector)
}

/**
 * @summary Data fields of every rendered cell in the first row of a grid body region (`0` = start, `1` = center).
 * @param {import('@playwright/test').Page} page
 * @param {Number} bodyIndex
 * @returns {Promise<String[]>}
 */
function firstRowFields(page, bodyIndex) {
    return page.evaluate(idx => {
        const body = document.querySelectorAll('.neo-grid-body')[idx],
              row  = body?.querySelector('.neo-grid-row');
        if (!row) return [];
        return [...row.querySelectorAll('.neo-grid-cell')]
            .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
            .map(cell => cell.getAttribute('data-field') || '')
    }, bodyIndex)
}

/**
 * @summary Current ARIA column count declared on the Gantt's grid/treegrid wrapper.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Number>}
 */
function ariaColCount(page) {
    return page.evaluate(() => Number(document.querySelector('[role="treegrid"], [role="grid"]')?.getAttribute('aria-colcount')))
}

/**
 * @summary Pixel difference between the right edge of the locked-start header and locked-start body.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Number>}
 */
function splitAlignmentDelta(page) {
    return page.evaluate(() => {
        const headerStart = document.querySelector('.neo-grid-header-wrapper .neo-grid-header-toolbar'),
              bodyStart   = document.querySelector('.neo-grid-body');
        if (!headerStart || !bodyStart) return Number.POSITIVE_INFINITY;
        return Math.abs(headerStart.getBoundingClientRect().right - bodyStart.getBoundingClientRect().right)
    })
}

/**
 * @summary The start cell of the row titled "Shortlist the headliners".
 * @param {import('@playwright/test').Page} page
 * @returns {import('@playwright/test').Locator}
 */
function shortlistStart(page) {
    return page.locator('.neo-grid-row')
        .filter({has: page.locator('.neo-grid-tree-cell', {hasText: 'Shortlist the headliners'})})
        .locator('[data-field="startDate"]')
}

test.beforeEach(async ({page, neuralLink}) => {
    await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}));
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(EXAMPLE_URL);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();
    await expect.poll(() => headerLabels(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done'])
});

// The suite's `workerErrors` fixture fails the test on any worker error, so an add that throws fails here
test('the toolbar Add column menu adds Start with zero dummy header or blank body column (AC-1, AC-2, AC-4)', async ({page}) => {
    await expect(page.locator('.neo-gantt-add-column-toolbar')).toHaveCount(0);
    await expect(page.locator(ADD_BUTTON)).toHaveText('Add column');
    await expect.poll(() => firstRowFields(page, 0)).toEqual([
        'outline', 'title', 'owner', 'endDate', 'days', 'percentDone'
    ]);
    await expect.poll(() => splitAlignmentDelta(page)).toBeLessThanOrEqual(1);

    const initialColCount = await ariaColCount(page);

    await page.locator(ADD_BUTTON).click();
    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();

    await expect.poll(() => headerLabels(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', 'Start']);
    await expect.poll(() => ariaColCount(page)).toBe(initialColCount + 1);
    await expect.poll(() => firstRowFields(page, 0)).toEqual([
        'outline', 'title', 'owner', 'endDate', 'days', 'percentDone', 'startDate'
    ]);
    await expect.poll(() => splitAlignmentDelta(page)).toBeLessThanOrEqual(1);
    await expect(shortlistStart(page)).toHaveText('26 Apr');
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    // Every addable column is shown now: the menu says so
    await page.locator(ADD_BUTTON).click();
    await expect(page.locator(MENU_ITEMS)).toHaveText(['All columns shown'])
});

test('Owner keeps its resized width and order while hidden across a breakpoint and an added task field', async ({page, neuralLink}, testInfo) => {
    const app       = await neuralLink.connectToApp('GanttTaskColumns'),
          [gantt]   = await app.findInstances({ntype: 'gantt'}, ['columns.id']),
          columnsId = gantt.properties['columns.id'],
          getOwner  = () => app.callMethod(columnsId, 'get', ['owner']),
          owner     = await getOwner(),
          header    = page.locator('.neo-grid-header-wrapper .neo-grid-header-button').filter({
              has: page.locator('.neo-button-text', {hasText: /^Owner$/})
          }),
          box       = await header.boundingBox(),
          y         = box.y + box.height / 2;

    const handle = header.locator('.neo-resizable-right');
    await expect(async () => {
        await header.hover();
        await header.hover({position: {x: box.width - 3, y: box.height / 2}});
        await expect(handle).toBeVisible({timeout: 1000})
    }).toPass({timeout: 5000});
    await handle.hover();
    const grip = await handle.boundingBox();
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2 + 35, y, {steps: 35});
    await page.mouse.up();
    await expect.poll(async () => (await header.boundingBox()).width).toBeGreaterThan(box.width + 20);
    const resized = (await header.boundingBox()).width;

    const finish = await page.locator('.neo-grid-header-wrapper .neo-grid-header-button').filter({hasText: /^Finish$/}).boundingBox(),
          start  = await header.boundingBox();
    await page.mouse.move(start.x + start.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(finish.x + finish.width - 8, y, {steps: 60});
    await page.mouse.up();
    await expect.poll(async () => (await headerLabels(page)).indexOf('Owner')).toBeGreaterThan(2);
    await expect(page.locator('.neo-is-dragging, .neo-dragproxy')).toHaveCount(0);
    await expect(page.locator('.neo-grid-body .tc-owner-name').first()).toBeVisible();
    const reordered = await firstRowFields(page, 0);
    expect(reordered.indexOf('owner')).toBeGreaterThan(reordered.indexOf('endDate'));
    const compactOrder = [...reordered.filter(field => field !== 'title'), 'timeline'];
    await page.screenshot({path: testInfo.outputPath('owner-shown.png')});
    await app.setProperties(owner.id, {hidden: true});
    await expect(header).toHaveCount(0);
    await expect(page.locator('.neo-grid-cell[data-field="owner"]')).toHaveCount(0);
    await expect.poll(() => ariaColCount(page)).toBe(7);
    await page.screenshot({path: testInfo.outputPath('owner-hidden.png')});
    await page.setViewportSize({width: 900, height: 900});
    await expect.poll(() => firstRowFields(page, 0)).toEqual(['title']);
    await app.setProperties(owner.id, {hidden: false});
    await expect.poll(() => firstRowFields(page, 1)).toEqual(compactOrder);
    await expect.poll(async () => (await header.boundingBox())?.width).toBe(resized);
    expect((await getOwner()).id).toBe(owner.id);

    await app.setProperties(owner.id, {hidden: true});
    await page.locator(ADD_BUTTON).click();
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();
    await expect.poll(() => firstRowFields(page, 1)).toEqual(['outline', 'endDate', 'days', 'percentDone', 'startDate', 'timeline']);
    const retained = await getOwner();
    expect(retained.hidden).toBe(true);
    await app.setProperties(retained.id, {hidden: false});
    await expect.poll(async () => (await header.boundingBox())?.width).toBe(resized);
    await expect.poll(() => ariaColCount(page)).toBe(8)
});

test('the Add column menu opens, dismisses on Escape, and picks from the keyboard returning focus to the same button (AC-3)', async ({page}) => {
    const button = page.locator(ADD_BUTTON);

    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);

    await page.keyboard.press('Escape');
    await expect(page.locator(MENU_ITEMS)).toHaveCount(0);
    await expect(button).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');

    await expect.poll(() => headerLabels(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', 'Start']);
    await expect(shortlistStart(page)).toHaveText('26 Apr');
    await expect(button).toBeFocused()
});

test('at narrow viewport width under responsiveLockPolicy, every region shows only real fields with zero dummy column (AC-3)', async ({page}) => {
    await page.setViewportSize({width: 900, height: 900});

    await expect.poll(() => firstRowFields(page, 0)).toEqual(['title']);
    await expect.poll(() => firstRowFields(page, 1)).toEqual([
        'outline', 'owner', 'endDate', 'days', 'percentDone', 'timeline'
    ]);

    await page.locator(ADD_BUTTON).click();
    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();

    await expect.poll(() => firstRowFields(page, 1)).toEqual([
        'outline', 'owner', 'endDate', 'days', 'percentDone', 'startDate', 'timeline'
    ]);
    await expect.poll(() => firstRowFields(page, 0)).toEqual(['title'])
});
