import {expect, test} from '../../fixtures.mjs';

test.describe('Neo.calendar.view.SettingsContainer', () => {
    let calendar;

    test.afterEach(async ({neo}) => {
        calendar && await neo.destroyComponent(calendar);
        calendar = null
    });

    test('every box has a name, the last option and the last tab can be reached', async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const result = await neo.createComponent({
            calendarStoreConfig: {data: []},
            eventStoreConfig   : {data: []},
            height             : 480,
            importPath         : '../calendar/view/MainContainer.mjs',
            ntype              : 'calendar-maincontainer',
            parentId           : 'component-test-viewport',
            settingsExpanded   : true,
            width              : 1100
        });

        expect(result.success, 'the calendar should be created').toBe(true);
        calendar = result.id;

        const panel = page.locator('.neo-calendar-settingscontainer'),
              boxes = panel.locator('.neo-checkboxfield .neo-checkbox-value-label');

        await expect(boxes).toHaveText(['default', 'de-DE', 'en-US', 'es-ES', 'fr-FR', 'Sunday', 'Monday', 'showWeekends',
            'scrollNewYearFromTop', 'All sides', 'Left', 'Right', 'X opposite edge', 'Min duration', 'Enable drag', 'Enable edit']);

        await panel.getByText('locale', {exact: true}).hover();
        await page.mouse.wheel(0, 1000);
        await expect(panel.getByText('Enable edit')).toBeInViewport({ratio: 1});

        await panel.locator('.neo-tab-overflow-control').click();
        await page.locator('.neo-menu-list .neo-list-item', {hasText: 'Year'}).click();
        await expect(panel.getByText('eventIndicatorHigh')).toBeInViewport({ratio: 1})
    })
});
