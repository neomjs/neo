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

test('the shared Grid header menu adds Start once, disables Add task column when empty, and restores hidden Start via Columns (AC-1)', async ({page, neuralLink}, testInfo) => {
    const
        app             = await neuralLink.connectToApp('GanttTaskColumns'),
        [gantt]         = await app.findInstances({ntype: 'gantt'}, ['id', 'columns.id']),
        control         = page.getByRole('button', {name: 'Columns', exact: true}),
        popup           = page.locator('.neo-grid-header-commands:visible'),
        ownerHeader     = page.getByRole('columnheader', {name: 'Owner', exact: true}),
        initialColCount = await ariaColCount(page);

    await expect(control).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('task-columns-default.png')});

    // Right-click Owner header: Add task column sits immediately after Columns with zero dummy cells
    await ownerHeader.click({button: 'right'});
    await expect(popup).toBeVisible();
    const menuLabels = await popup.getByRole('menuitem').allInnerTexts();
    expect(menuLabels.indexOf('Add task column')).toBe(menuLabels.indexOf('Columns') + 1);

    const addTaskItem = popup.getByRole('menuitem', {name: 'Add task column', exact: true});
    await addTaskItem.focus();
    await page.keyboard.press('ArrowRight');
    const startItem = page.locator('.neo-grid-column-choices:visible').getByRole('menuitem', {name: 'Start', exact: true});
    await expect(startItem).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('task-columns-header-menu-add.png')});

    // Activate via keyboard Enter: adds one real Start column and recovers focus to Columns
    await page.keyboard.press('Enter');
    await expect(popup).toHaveCount(0);
    await expect(control).toBeFocused();
    await expect.poll(() => headerLabels(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', 'Start']);
    await expect.poll(() => ariaColCount(page)).toBe(initialColCount + 1);
    await expect.poll(() => firstRowFields(page, 0)).toEqual([
        'outline', 'title', 'owner', 'endDate', 'days', 'percentDone', 'startDate'
    ]);
    await expect.poll(() => splitAlignmentDelta(page)).toBeLessThanOrEqual(1);
    await expect(shortlistStart(page)).toHaveText('26 Apr');
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    // Re-open Columns via keyboard: Start is checked, Add task column is disabled
    await control.press('Enter');
    await expect(popup).toBeVisible();
    const startChoice = popup.getByRole('menuitemcheckbox', {name: 'Start', exact: true});
    await expect(startChoice).toHaveAttribute('aria-checked', 'true');
    await expect(popup.getByRole('menuitem', {name: 'Add task column', exact: true})).toHaveClass(/neo-disabled/);

    // Hiding Start does NOT re-offer it under Add task column; restoring it does not add a second descriptor
    await startChoice.click();
    await expect(startChoice).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('columnheader', {name: 'Start', exact: true})).toHaveCount(0);
    await expect(page.locator('.neo-grid-cell[data-field="startDate"]')).toHaveCount(0);
    await expect(popup.getByRole('menuitem', {name: 'Add task column', exact: true})).toHaveClass(/neo-disabled/);
    await expect.poll(() => ariaColCount(page)).toBe(initialColCount + 1);

    await startChoice.click();
    await expect(startChoice).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('columnheader', {name: 'Start', exact: true})).toBeVisible();
    await expect.poll(() => ariaColCount(page)).toBe(initialColCount + 1);

    const startCount = await page.workers().find(w => w.url().includes('/worker/App')).evaluate(
        id => Neo.get(id).columns.items.filter(col => col.dataField === 'startDate').length,
        gantt.id
    );
    expect(startCount).toBe(1);
    await page.keyboard.press('Escape');
    await expect(control).toBeFocused();

    // Existing toolbar button shares the same catalog and now reports All columns shown
    await page.locator(ADD_BUTTON).click();
    await expect(page.locator(MENU_ITEMS)).toHaveText(['All columns shown'])
});

test('hidden Owner, dragged width, reorder, and 900px responsive region survive adding Start via the header menu (AC-2)', async ({page}) => {
    const
        control = page.getByRole('button', {name: 'Columns', exact: true}),
        popup   = page.locator('.neo-grid-header-commands:visible'),
        header  = page.locator('.neo-grid-header-wrapper .neo-grid-header-button').filter({
            has: page.locator('.neo-button-text', {hasText: /^Owner$/})
        }),
        box     = await header.boundingBox(),
        y       = box.y + box.height / 2;

    // Resize Owner wider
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

    // Reorder Owner past Finish
    const
        finish = await page.locator('.neo-grid-header-wrapper .neo-grid-header-button').filter({hasText: /^Finish$/}).boundingBox(),
        start  = await header.boundingBox();
    await page.mouse.move(start.x + start.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(finish.x + finish.width - 8, y, {steps: 60});
    await page.mouse.up();
    await expect.poll(async () => (await headerLabels(page)).indexOf('Owner')).toBeGreaterThan(2);
    const reordered = await firstRowFields(page, 0);
    expect(reordered.indexOf('owner')).toBeGreaterThan(reordered.indexOf('endDate'));

    // Hide Owner via the Columns menu, cross the 900px breakpoint, then add Start via keyboard
    await control.click();
    await popup.getByRole('menuitemcheckbox', {name: 'Owner', exact: true}).click();
    await expect(header).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(control).toBeFocused();

    await page.setViewportSize({width: 900, height: 900});
    await expect.poll(() => firstRowFields(page, 0)).toEqual(['title']);

    await control.focus();
    await control.press('Enter');
    const addTaskItem = popup.getByRole('menuitem', {name: 'Add task column', exact: true});
    await addTaskItem.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.neo-grid-column-choices:visible').getByRole('menuitem', {name: 'Start', exact: true})).toBeVisible();
    await page.keyboard.press('Enter');

    await expect(control).toBeFocused();
    await expect(header).toHaveCount(0);
    await expect.poll(() => firstRowFields(page, 0)).toEqual(['title']);
    await expect.poll(() => firstRowFields(page, 1)).toEqual([
        ...reordered.filter(field => field !== 'title' && field !== 'owner'), 'startDate', 'timeline'
    ]);
    await expect.poll(() => splitAlignmentDelta(page)).toBeLessThanOrEqual(1);

    // Restoring Owner returns it in the 900px center region at its dragged width and reordered slot
    await control.press('Enter');
    await popup.getByRole('menuitemcheckbox', {name: 'Owner', exact: true}).click();
    await expect.poll(() => firstRowFields(page, 1)).toEqual([
        ...reordered.filter(field => field !== 'title'), 'startDate', 'timeline'
    ]);
    await expect.poll(async () => (await header.boundingBox())?.width).toBe(resized);
    await expect.poll(() => ariaColCount(page)).toBe(8)
});

test('two sibling Gantt charts stay isolated and menu-off application and standalone Add column buttons keep working (AC-2, AC-3)', async ({page, neuralLink}, testInfo) => {
    const
        app    = await neuralLink.connectToApp('GanttTaskColumns'),
        [a]    = await app.findInstances({ntype: 'gantt'}, ['id']),
        worker = page.workers().find(w => w.url().includes('/worker/App')),
        popup  = page.locator('.neo-grid-header-commands:visible');

    // Mount a second Gantt chart sharing the same TaskStore with its own headerMenu
    const bId = await worker.evaluate(async id => {
        const
            first  = Neo.get(id),
            second = first.parent.add({
                module        : first.constructor,
                flex          : 1,
                headerMenu    : true,
                rowHeight     : 36,
                store         : first.store,
                addableColumns: {
                    endDate    : null,
                    percentDone: null,
                    startDate  : {dataField: 'startDate', text: 'Start', width: 68, renderer: 'renderTaskDate'}
                },
                taskColumns   : [
                    {dataField: 'title', text: 'Task',  width: 208, type: 'tree'},
                    {dataField: 'owner', text: 'Owner', width: 144}
                ],
                timeAxis      : first.originalConfig.timeAxis
            });
        await second.headerMenuReady;
        return second.id
    }, a.id);

    const
        aRoot = page.locator(`#${a.id}`),
        bRoot = page.locator(`#${bId}`);

    // Open Chart A's header menu via Shift+F10 and add Start
    const aOwnerId = await app.callMethod(a.id, 'getButton', ['owner']);
    await page.locator(`[id="${aOwnerId.id}"]`).focus();
    await page.keyboard.press('Shift+F10');
    await expect(popup).toBeVisible();
    await popup.getByRole('menuitem', {name: 'Add task column', exact: true}).click();
    await page.locator('.neo-grid-column-choices:visible').getByRole('menuitem', {name: 'Start', exact: true}).click();

    await expect(aRoot.getByRole('columnheader', {name: 'Start', exact: true})).toBeVisible();
    await expect(bRoot.getByRole('columnheader', {name: 'Start', exact: true})).toHaveCount(0);

    // Chart B's menu still offers Start cleanly
    await bRoot.getByRole('button', {name: 'Columns', exact: true}).click();
    const bAdd = popup.getByRole('menuitem', {name: 'Add task column', exact: true});
    await expect(bAdd).not.toHaveClass(/neo-disabled/);
    await bAdd.click();
    await expect(page.locator('.neo-grid-column-choices:visible').getByRole('menuitem', {name: 'Start', exact: true})).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Menu-off AC-3: disable headerMenu on Chart B, enable standalone addColumnControl, verify zero dummy cells
    await app.setProperties(bId, {headerMenu: false, addColumnControl: true});
    await expect(bRoot.getByRole('button', {name: 'Columns', exact: true})).toHaveCount(0);
    const standaloneBtn = bRoot.locator('.neo-gantt-add-column-toolbar .neo-gantt-add-column');
    await expect(standaloneBtn).toBeVisible();
    const bColsBefore = await bRoot.locator('[role="treegrid"], [role="grid"]').getAttribute('aria-colcount');
    await standaloneBtn.click();
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();
    await expect(bRoot.getByRole('columnheader', {name: 'Start', exact: true})).toBeVisible();
    await expect.poll(async () => Number(await bRoot.locator('[role="treegrid"], [role="grid"]').getAttribute('aria-colcount')))
        .toBe(Number(bColsBefore) + 1);
    await expect.poll(() => bRoot.locator('.neo-grid-body').first().locator('.neo-grid-row').first()
        .locator('.neo-grid-cell').evaluateAll(cells => cells.map(c => c.getAttribute('data-field'))))
        .toEqual(['title', 'owner', 'startDate']);

    // Menu-off AC-3 on fresh Task Columns viewport: application toolbar AddColumnButton keeps working with headerMenu off
    await page.goto(EXAMPLE_URL);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();
    const
        app2     = await neuralLink.connectToApp('GanttTaskColumns'),
        [gantt2] = await app2.findInstances({ntype: 'gantt'}, ['id']);
    await app2.setProperties(gantt2.id, {headerMenu: false});
    await expect(page.getByRole('button', {name: 'Columns', exact: true})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('task-columns-menu-off.png')});
    const colCountOff = await ariaColCount(page);
    await page.locator(ADD_BUTTON).click();
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();
    await expect.poll(() => headerLabels(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', 'Start']);
    await expect.poll(() => ariaColCount(page)).toBe(colCountOff + 1);
    await expect(shortlistStart(page)).toHaveText('26 Apr')
});
