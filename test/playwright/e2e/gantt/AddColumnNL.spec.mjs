import {test, expect} from '../../fixtures.mjs';

const
    EXAMPLE_URL = '/examples/gantt/taskColumns/index.html?theme=neo-theme-neo-light',
    ADD_BUTTON  = '.neo-gantt-add-column',
    MENU_ITEMS  = '.neo-gantt-add-column-menu:visible .neo-list-item';

/**
 * @summary The header labels of the columns locked at the start, left to right.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
function lockedHeaders(page) {
    return page.evaluate(() => [...document.querySelectorAll('.neo-grid-header-button.neo-locked-start')]
        .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
        .map(button => button.innerText.trim()))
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

test.beforeEach(async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(EXAMPLE_URL);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();
    await expect.poll(() => lockedHeaders(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', '+'])
});

// The suite's `workerErrors` fixture fails the test on any worker error, so an add that throws fails here
test('the add-column control adds the start column, its header and its cells (AC-1)', async ({page}) => {
    await expect(page.locator(ADD_BUTTON)).toHaveAttribute('aria-label', 'Add column');
    await page.locator(ADD_BUTTON).click();

    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);
    await page.locator(MENU_ITEMS).filter({hasText: 'Start'}).click();

    await expect.poll(() => lockedHeaders(page)).toEqual(['#', 'Task', 'Owner', 'Finish', 'Days', 'Done', 'Start', '+']);
    await expect(shortlistStart(page)).toHaveText('26 Apr');
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    // Every addable column is shown now: the menu says so
    await page.locator(ADD_BUTTON).click();
    await expect(page.locator(MENU_ITEMS)).toHaveText(['All columns shown'])
});

test('the add-column menu opens and picks from the keyboard (AC-3)', async ({page}) => {
    await page.locator(ADD_BUTTON).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(MENU_ITEMS)).toHaveText(['Start']);

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');

    await expect.poll(() => lockedHeaders(page)).toContain('Start');
    await expect(shortlistStart(page)).toHaveText('26 Apr')
});
