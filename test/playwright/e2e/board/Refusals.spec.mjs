import {test, expect} from '../../fixtures.mjs';

const columns = [
    {status: 'backlog',     title: 'Backlog'},
    {status: 'ready',       title: 'Ready'},
    {status: 'in-progress', title: 'In progress', wipLimit: 8},
    {status: 'review',      title: 'Review'},
    {status: 'done',        title: 'Done'}
];

/** @summary Opens the swimlanes example with a limit its nine cards in progress already pass, as a refusing board. */
async function open(page, theme='neo-theme-neo-light') {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`/examples/board/swimlanes/index.html?theme=${theme}`);
    await expect(page.locator('.neo-board-card').first()).toBeVisible();

    const id = await page.locator('.neo-board').getAttribute('id');

    await set(page, {id, columns, wipPolicy: 'block'});
    return {
        card  : title => page.locator('.neo-board-card', {hasText: title}),
        column: (status, lane) => page.locator(`[id="${id}__col__${status}__${lane}"]`),
        id
    }
}

/** @summary Writes board configs in the App Worker. */
function set(page, config) {
    return page.evaluate(value => Neo.worker.App.setConfigs(value), config)
}

/** @summary Holds `card` over `column` without releasing it, once the drag it starts is under way. */
async function dragOver(page, card, column) {
    const from = await card.boundingBox(), to = await column.locator('.neo-board-column-body').boundingBox();

    await page.mouse.move(from.x + from.width / 2, from.y + 14);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + 20, {steps: 4});
    await expect(page.locator('.neo-board-card-slot')).toHaveCount(1);
    await page.mouse.move(to.x + to.width / 2, to.y + 50, {steps: 12})
}

test.describe('Board refusals', () => {
    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: a full status marks the column under a held card and takes no drop, in any lane`, async ({page}) => {
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));

            const board  = await open(page, theme),
                  card   = board.card('Audit the colour contrast'),
                  source = board.column('ready', 'Design'),
                  target = board.column('in-progress', 'Design');

            // Two cards in this lane, nine in progress on the board
            await expect(target.locator('.neo-board-column-shown')).toHaveText('2');
            await expect(target.locator('.neo-board-column-count')).toHaveText('9/8');
            await expect(target).toHaveClass(/neo-board-column-wip-exceeded/);

            await dragOver(page, card, target);
            await expect(target).toHaveClass(/neo-board-column-refused/);
            await page.mouse.up();

            await expect(target).not.toHaveClass(/neo-board-column-refused/);
            await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
            await expect(source.locator('.neo-board-card', {hasText: 'Audit the colour contrast'})).toBeVisible();
            await expect(target.locator('.neo-board-card')).toHaveCount(2);
            await expect(page.locator(`[id="${board.id}__live"]`)).toHaveText('In progress is limited to 8 cards');

            // A column that takes the card carries no mark, and the drop lands
            const review = board.column('review', 'Design');
            await dragOver(page, card, review);
            await expect(page.locator('.neo-board-column-refused')).toHaveCount(0);
            await page.mouse.up();
            await expect(review.locator('.neo-board-card', {hasText: 'Audit the colour contrast'})).toBeVisible();
            expect(errors).toEqual([])
        })
    }

    test('a refused Save keeps the editor open with its values and says why', async ({page}) => {
        const board  = await open(page),
              editor = page.locator('.neo-board-card-editor');

        await board.card('Audit the colour contrast').locator('.neo-board-card-menu-button').click();
        await expect(editor).toBeVisible();
        await expect(editor.locator('.neo-board-card-editor-refusal')).toBeHidden();
        await editor.locator('select').first().selectOption({label: 'In progress'});
        await editor.getByRole('button', {name: 'Save'}).click();

        await expect(editor.getByRole('alert')).toHaveText('In progress is limited to 8 cards');
        await expect(editor).toBeVisible();
        await expect(editor.locator('select').first()).toHaveValue(/in-progress$/);

        await editor.getByRole('button', {name: 'Cancel'}).click();
        await expect(editor).toBeHidden();
        await expect(board.column('in-progress', 'Design').locator('.neo-board-card')).toHaveCount(2)
    });

    test('editable switches drag, move keys, rename and Save off and on', async ({page}) => {
        const board  = await open(page),
              card   = board.card('Audit the colour contrast'),
              editor = page.locator('.neo-board-card-editor'),
              ready  = board.column('ready', 'Design'),
              review = board.column('review', 'Design');

        await set(page, {id: board.id, editable: false, wipPolicy: 'mark'});
        await expect(card).toHaveCSS('cursor', 'default');

        const from = await card.boundingBox(), to = await review.boundingBox();
        await page.mouse.move(from.x + from.width / 2, from.y + 14);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width / 2, to.y + 80, {steps: 20});
        await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
        await page.mouse.up();
        await card.click();
        await page.keyboard.press('Control+ArrowRight');
        await page.keyboard.press('F2');
        await expect(page.locator('.neo-board-card-inline-editor')).toHaveCount(0);
        await expect(ready.locator('.neo-board-card')).toHaveCount(2);

        await card.locator('.neo-board-card-menu-button').click();
        await expect(editor.getByRole('button', {name: 'Cancel'})).toBeVisible();
        await expect(editor.getByRole('button', {name: 'Save'})).toHaveCount(0);
        await editor.getByRole('button', {name: 'Cancel'}).click();
        await expect(editor).toBeHidden();

        await set(page, {id: board.id, editable: true});
        await card.click();
        await page.keyboard.press('Control+ArrowRight');
        await expect(board.column('in-progress', 'Design').locator('.neo-board-card', {hasText: 'Audit the colour contrast'})).toBeVisible()
    })
});
