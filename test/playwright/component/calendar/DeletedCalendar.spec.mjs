import {expect, test} from '../../fixtures.mjs';

test.describe('Neo.calendar.view: a deleted calendar', () => {
    let calendar;

    test.afterEach(async ({neo}) => {
        calendar && await neo.destroyComponent(calendar);
        calendar = null
    });

    // Each: the calendars to delete, those which stay, the color of a new event
    for (const [deleted, left, color] of [
        [['Leo'],                  ['Jonas', 'Maya'], 'pink'],   // the next one in the list is selected now
        [['Maya'],                 ['Jonas', 'Leo'],  'orange'], // the last one has no next, so the first one counts
        [['Jonas', 'Leo', 'Maya'], [],                null]      // no calendar, no new event
    ]) test(`without ${deleted.join(', ')} the views open, and a drag adds ${color ? `an event in ${color}` : 'nothing'}`, async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const result = await neo.createComponent({
            calendarStoreConfig: {data: [
                {id: 1, active: true, color: 'orange', name: 'Jonas'},
                {id: 2, active: true, color: 'green',  name: 'Leo'},
                {id: 3, active: true, color: 'pink',   name: 'Maya'}
            ]},
            eventStoreConfig: {data: [
                {calendarId: 1, endDate: '2026-12-22T11:00:00', id: 1, startDate: '2026-12-22T10:00:00', title: 'Jonas'},
                {calendarId: 2, endDate: '2026-12-23T11:00:00', id: 2, startDate: '2026-12-23T10:00:00', title: 'Leo'},
                {calendarId: 3, endDate: '2026-12-24T11:00:00', id: 3, startDate: '2026-12-24T10:00:00', title: 'Maya'}
            ]},
            height    : 700,
            importPath: '../calendar/view/MainContainer.mjs',
            modelData : {currentDate: new Date(2026, 11, 22), endTime: '19:00', startTime: '08:00'},
            ntype     : 'calendar-maincontainer',
            parentId  : 'component-test-viewport',
            width     : 1100
        });

        expect(result.success, 'the calendar should be created').toBe(true);
        calendar = result.id;

        const calendars = page.locator('.neo-calendars-list .neo-list-item'),
              events    = page.locator('.neo-calendar-weekcomponent .neo-event');

        await expect(events).toHaveCount(3);

        for (const name of deleted) {
            await calendars.filter({hasText: name}).locator('.neo-edit-icon').click();
            await page.locator('.neo-button', {hasText: 'Delete'}).click();
            await expect(calendars.filter({hasText: name})).toHaveCount(0)
        }

        await expect(calendars).toHaveText(left);
        await expect(events).toHaveText(left.map(name => new RegExp(name)));

        const column = await page.locator('.neo-calendar-weekcomponent .neo-c-w-column').nth(12).boundingBox(),
              x      = column.x + column.width / 2,
              y      = column.y + 200;

        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + 100, {steps: 10});
        await page.mouse.up();
        // The drag's proxy is one more until the drop
        await expect(events).toHaveCount(left.length + (color ? 1 : 0));
        color && await expect(events.filter({hasText: 'New Event'})).toHaveClass(new RegExp('neo-' + color));

        await page.locator('.neo-button', {hasText: 'Year'}).first().click();

        const year = page.locator('.neo-calendar-yearcomponent');

        await expect(year.getByText('December')).toBeAttached();
        await expect(year.locator('.neo-events-low'), 'one marked day for each event').toHaveCount(left.length + (color ? 1 : 0))
    })
});
