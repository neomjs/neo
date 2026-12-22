import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The swimlanes example: the card editor moves one card into another lane at an exact position, through
 * the same `board.moveCard` the drag zone uses.
 *
 * The lane and position controls are native selects, chosen with Playwright's `selectOption` (the input and change
 * events a pointer selection produces); every other step is a click. No drag and no Ctrl+Arrow shortcut is used.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/CardEditorLanes.spec.mjs
 */

/**
 * @summary Opens the example, collects console errors, and reads the board from the App Worker.
 * @param {Object} page
 * @returns {Promise<Object>}
 */
const open = async page => {
    const errors = [];

    page.on('console', msg => {
        const {url} = msg.location();
        msg.type() === 'error' && !url?.endsWith('/favicon.ico') && errors.push(`${msg.text()} ${url}`.trim())
    });
    page.on('pageerror', err => errors.push(err.message));

    await page.goto('/examples/board/swimlanes/index.html');
    await page.locator('.neo-board-card').first().waitFor({timeout: 30000});
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    const app = page.workers().find(worker => worker.url().includes('worker/App'));

    const snapshot = key => app.evaluate(key => {
        const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container'),
              ids   = column => board.getColumnRecords(column.status, column.lane).map(item => item.id),
              item  = key ? board.store.get(key) : null;

        return {
            design: ids({status: 'backlog', lane: 'Design'}),
            id    : board.id,
            mobile: ids({status: 'backlog', lane: 'Mobile'}),
            moved : item ? {lane: item.team, status: item.status, title: item.title} : null
        }
    }, key);

    return {app, errors, snapshot}
};

test.describe('Board, swimlanes example: the card editor places a card in another lane', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 900, width: 1440}});

    test('a lane change lands at the top of the chosen lane and keeps focus on the record', async ({page}) => {
        const {errors, snapshot} = await open(page),
              before             = await snapshot(),
              key                = before.design[0],
              boardId            = before.id;

        expect(key, 'Design holds a card to move').toBeTruthy();
        expect(before.mobile).not.toContain(key);

        await page.locator(`[id="${boardId}__card__${key}"] .neo-board-card-menu-button`).click();

        const editor = page.locator('.neo-board-card-editor');
        await expect(editor).toBeVisible();

        // The board's lane control is named for its laneField; the model also has a plain `lane` field
        await editor.locator('select[name="team"]').selectOption({label: 'Mobile'});
        await editor.getByLabel('Move to position').selectOption({index: 0});
        await editor.getByRole('button', {name: 'Save'}).click();
        await expect(editor).toBeHidden();

        const after = await snapshot(key);

        expect(after.moved, 'the same record took the new lane').toMatchObject({lane: 'Mobile', status: 'backlog'});
        expect(after.mobile[0], 'it landed first in the lane').toBe(key);
        expect(after.design).not.toContain(key);

        await expect(page.locator(`[id="${boardId}__live"]`))
            .toContainText(`${after.moved.title} moved to Backlog, position 1 of ${after.mobile.length}`);
        await expect.poll(() => page.evaluate(id => document.activeElement?.closest(`[id$="__card__${id}"]`)?.id, key),
            {message: 'focus returns to the moved card by record key'}).toBeTruthy();

        expect(errors).toEqual([])
    })
});
