import {test, expect} from '../../fixtures.mjs';

const EXAMPLE_URL = '/examples/gantt/taskColumns/index.html';

test.describe('Gantt cell editing', () => {
    test('a start typed into a cell cascades to the successor', async ({page, neuralLink}) => {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

        const
            app       = await neuralLink.connectToApp('GanttTaskColumns'),
            [gantt]   = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']),
            [links]   = await app.findInstances({className: 'Neo.gantt.DependencyStore'}, ['id']),
            readTask  = id => app.callMethod(gantt.id, 'resolveTaskRecord', [id]),
            shortlist = page.locator('.neo-grid-row').filter({has: page.locator('.neo-grid-tree-cell', {hasText: 'Shortlist the headliners'})}),
            startCell = shortlist.locator('[data-field="startDate"]'),
            editor    = page.locator('.neo-grid-editor input');

        // The example offers Start through its Add column menu and shows dates read-only: the added Start column
        // takes edits, and the survey starts with the shortlist
        expect(await app.callMethod(gantt.id, 'addTaskColumn', ['startDate'])).toBe(true);

        const [column] = await app.findInstances({className: 'Neo.gantt.column.StartDate', dataField: 'startDate'}, ['id']);

        await app.setProperties(gantt.id,  {cellEditing: true});
        await app.setProperties(column.id, {editable: true});
        await app.callMethod(links.id, 'add', [{id: 'shortlist-survey', fromId: 'shortlist', toId: 'survey', type: 'SS', lag: 0, lagUnit: 'hour'}]);

        expect((await readTask('shortlist')).startDate).toBe('2027-04-26T00:00:00.000Z');
        expect((await readTask('survey')).startDate).toBe('2027-04-26T00:00:00.000Z');
        await expect(startCell).toHaveText('26 Apr');

        await startCell.dblclick();
        await expect(editor).toBeFocused();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('2027-04-28');
        await page.keyboard.press('Enter');

        await expect(editor).toHaveCount(0);
        await expect(startCell).toHaveText('28 Apr');
        expect((await readTask('shortlist')).startDate).toBe('2027-04-28T00:00:00.000Z');

        // The successor moved with it: the cell edit went through the cascade
        expect((await readTask('survey')).startDate).toBe('2027-04-28T00:00:00.000Z');
        expect(errors).toEqual([])
    })
});
