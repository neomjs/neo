import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Reads the day headers of a view which are fully in sight, from left to right.
 * @param {import('@playwright/test').Page} page
 * @param {String} root
 * @returns {Promise<String[]>}
 */
const daysInSight = (page, root) => page.locator(root).evaluate(node => {
    const {left, right} = node.getBoundingClientRect();

    return [...node.querySelectorAll('.neo-header-row > *')]
        .map(cell => ({box: cell.getBoundingClientRect(), text: cell.innerText.replace(/\s+/g, ' ').trim()}))
        .filter(({box}) => box.width > 0 && box.left >= left - 1 && box.right <= right + 1)
        .sort((a, b) => a.box.left - b.box.left)
        .map(({text}) => text)
});

test.describe('Neo.calendar.view.MainContainer: settings in modelData', () => {
    let calendar;

    test.afterEach(async ({neo}) => {
        calendar && await neo.destroyComponent(calendar);
        calendar = null
    });

    test('a calendar starts in its language, on its first day and without weekends, and can switch them', async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const result = await neo.createComponent({
            activeView          : 'week',
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            height              : 600,
            importPath          : '../calendar/view/MainContainer.mjs',
            modelData           : {currentDate: new Date(2026, 11, 22, 12), locale: 'de-DE', showWeekends: false, weekStartDay: 1},
            ntype               : 'calendar-maincontainer',
            parentId            : 'component-test-viewport',
            useSettingsContainer: false,
            weekComponentConfig : {id: 'week-view'},
            width               : 1100
        });

        expect(result.success, 'the calendar should be created').toBe(true);
        calendar = result.id;

        const week     = () => daysInSight(page, '#week-view'),
              workdays = ['Mo 21', 'Di 22', 'Mi 23', 'Do 24', 'Fr 25'];

        await expect.poll(week).toEqual(workdays);
        await expect(page.locator('#week-view .neo-header-row-item'), 'three weeks of workdays, each day once').toHaveCount(15);
        expect(await daysInSight(page, '.neo-dateselector')).toEqual(['Mo', 'Di', 'Mi', 'Do', 'Fr']);

        await neo.setConfig('week-view', {showWeekends: true});
        await expect.poll(week).toEqual([...workdays, 'Sa 26', 'So 27']);

        await neo.setConfig('week-view', {showWeekends: false});
        await expect.poll(week).toEqual(workdays)
    })
});
