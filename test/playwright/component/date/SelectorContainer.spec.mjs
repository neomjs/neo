import {test, expect} from '../../fixtures.mjs';

let componentId;

/**
 * @summary Creates a `Neo.date.SelectorContainer` in the component test viewport via public worker config.
 * @param {Object} neo
 * @param {Object} [config={}]
 * @returns {Promise<String>}
 */
async function createSelectorContainer(neo, config={}) {
    const result = await neo.createComponent({
        importPath   : '../date/SelectorContainer.mjs',
        ntype        : 'date-selector',
        parentId     : 'component-test-viewport',
        height       : 280,
        locale       : 'en-US',
        useAnimations: false,
        value        : '2023-10-18',
        width        : 300,
        ...config
    });

    expect(result.success, 'SelectorContainer instance should be created').toBe(true);
    componentId = result.id;

    return componentId
}

test.describe('Neo.date.SelectorContainer', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        if (componentId) {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
            componentId = null
        }
    });

    test('renders the initial weekday value with .neo-selected and names the month and year in the header', async ({page, neo}) => {
        await createSelectorContainer(neo, {value: '2023-10-18'});

        const root         = page.locator(`#${componentId}`),
              header       = root.locator('.neo-header-toolbar'),
              selectedCell = root.locator('[id$="__2023-10-18"]');

        await expect(root).toBeVisible();
        await expect(header).toContainText('Oct');
        await expect(header).toContainText('2023');
        await expect(selectedCell).toHaveClass(/neo-selected/);
        await expect(root.locator('.neo-day-view .neo-selected')).toHaveCount(1)
    });

    test('applies showWeekends, showDisabledDays, minValue, and maxValue to the rendered grid', async ({page, neo}) => {
        await createSelectorContainer(neo, {value: '2023-10-18'});

        const root        = page.locator(`#${componentId}`),
              headerCells = root.locator('.neo-day-view .neo-header-row .neo-cell'),
              weekendDays = root.locator('.neo-day-view .neo-weekend'),
              overflowDay = root.locator('.neo-day-view .neo-row:last-child .neo-cell.neo-disabled .neo-cell-content').last();

        // Default showWeekends: true renders all 7 columns including Saturday and Sunday
        await expect(headerCells).toHaveCount(7);
        await expect(headerCells).toHaveText(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
        expect(await weekendDays.count()).toBeGreaterThan(0);

        // showWeekends: false removes Saturday and Sunday columns
        await neo.setConfig(componentId, {showWeekends: false});
        await expect(headerCells).toHaveCount(5);
        await expect(headerCells).toHaveText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
        await expect(weekendDays).toHaveCount(0);

        await neo.setConfig(componentId, {showWeekends: true});
        await expect(headerCells).toHaveCount(7);

        // showDisabledDays toggles adjacent-month day numbers
        await expect(overflowDay).not.toHaveText('');
        await neo.setConfig(componentId, {showDisabledDays: false});
        await expect(overflowDay).toHaveText('');

        // minValue and maxValue mark out-of-range days .neo-disabled
        await neo.setConfig(componentId, {maxValue: '2023-10-20', minValue: '2023-10-10'});
        await expect(root.locator('[id$="__2023-10-09"]')).toHaveClass(/neo-disabled/);
        await expect(root.locator('[id$="__2023-10-10"]')).not.toHaveClass(/neo-disabled/);
        await expect(root.locator('[id$="__2023-10-20"]')).not.toHaveClass(/neo-disabled/);
        await expect(root.locator('[id$="__2023-10-21"]')).toHaveClass(/neo-disabled/)
    });

    test('moves the mounted grid and header on value change, day click, arrow keys, and month buttons', async ({page, neo}) => {
        await createSelectorContainer(neo, {value: '2023-10-18'});

        const root    = page.locator(`#${componentId}`),
              header  = root.locator('.neo-header-toolbar'),
              nextBtn = header.locator('.neo-button').last();

        // Programmatic value change on mounted instance moves month, header, and selection
        await neo.setConfig(componentId, {value: '2024-09-12'});
        await expect(header).toContainText('Sep');
        await expect(header).toContainText('2024');
        await expect(root.locator('[id$="__2024-09-12"]')).toHaveClass(/neo-selected/);
        await expect(root.locator('[id$="__2023-10-18"]')).toHaveCount(0);

        // Clicking an enabled day cell sets value and moves .neo-selected
        await root.locator('[id$="__2024-09-20"]').click();
        await expect.poll(() => neo.getConfig(componentId, ['value'])).toEqual(['2024-09-20']);
        await expect(root.locator('[id$="__2024-09-20"]')).toHaveClass(/neo-selected/);
        await expect(root.locator('[id$="__2024-09-12"]')).not.toHaveClass(/neo-selected/);

        // Arrow-key navigation moves selection and focus
        await root.locator('[id$="__2024-09-20"]').focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => neo.getConfig(componentId, ['value'])).toEqual(['2024-09-21']);
        await expect(root.locator('[id$="__2024-09-21"]')).toHaveClass(/neo-selected/);
        await expect(root.locator('[id$="__2024-09-21"]')).toBeFocused();

        // Header Next button advances month and updates header + selected day
        await nextBtn.click();
        await expect(header).toContainText('Oct');
        await expect(header).toContainText('2024');
        await expect.poll(() => neo.getConfig(componentId, ['value'])).toEqual(['2024-10-21']);
        await expect(root.locator('[id$="__2024-10-21"]')).toHaveClass(/neo-selected/)
    })
});
