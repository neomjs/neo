import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The hiring pipeline example with the opt-in creation and removal controls enabled at runtime: a column's
 * add button opens the shared editor on a draft (Save adds one card, Cancel and Escape add none), and the editor's
 * Delete button and the Delete key ask the built-in confirmation dialog before removing the focused card.
 *
 * Gestures are real pointer and key input; the records and the board are read in the App Worker.
 * Also captures the Neo Light and Neo Dark screenshots for the pull request.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/CardAddRemove.spec.mjs
 */
const
    SHOTS = 'C:/Users/dark/AppData/Local/Temp/pr-target7/logs',
    // Reads the board from the App Worker: its id, the store count and one column's keys in order
    readBoard = (page, stage = 'applied') => page.workers().find(worker => worker.url().includes('worker/App')).evaluate(stage => {
        const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

        return {
            count  : board.store.getCount(),
            focused: board.selectionModel?.focusedKey ?? null,
            id     : board.id,
            keys   : board.getColumnRecords(stage).map(item => item.id)
        }
    }, stage),
    // Opens the example, enables both controls at runtime and collects console errors
    open = async (page, theme) => {
        const errors = [];

        page.on('console', msg => {
            const {url} = msg.location();
            msg.type() === 'error' && !url?.endsWith('/favicon.ico') && errors.push(`${msg.text()} ${url}`.trim())
        });
        page.on('pageerror', err => errors.push(err.message));

        await page.goto(`/examples/board/cardEditor/index.html${theme ? `?theme=${theme}` : ''}`);
        await page.locator('.neo-board-card').first().waitFor({timeout: 30000});
        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

        const {id} = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            board.cardCreation = true;
            board.cardRemoval  = true;

            return {id: board.id}
        });

        return {
            errors,
            addButton: page.locator(`[id="${id}__col__applied__add"]`),
            card     : key => page.locator(`[id="${id}__card__${key}"]`),
            editor   : page.locator('.neo-board-card-editor'),
            read     : stage => readBoard(page, stage)
        }
    };

test.describe('Board, card editor example: adding and removing cards with the opt-in controls', () => {
    test.setTimeout(120000);
    test.use({viewport: {height: 900, width: 1440}});

    test('the add button opens the editor on a draft and Save adds exactly one card', async ({page}) => {
        const {addButton, editor, errors, read} = await open(page),
              before                            = await read();

        await expect(addButton).toBeVisible();
        await addButton.click();

        await expect(editor).toBeVisible();
        expect((await read()).count).toBe(before.count); // the draft never enters the store

        // The example labels the title field 'Candidate' and carries its own dialog title
        await editor.getByLabel('Name').fill('E2E candidate');
        await editor.locator('.neo-board-card-editor-save').click();

        const after = await read();

        expect(after.count).toBe(before.count + 1);
        expect(after.keys.length).toBe(before.keys.length + 1);

        const added = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board  = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container'),
                  record = board.getColumnRecords('applied').at(-1);

            return {focused: board.selectionModel?.focusedKey, id: record.id, title: record.title}
        });

        expect(added.title).toBe('E2E candidate');
        expect(added.focused).toBe(added.id); // the new card takes focus
        expect(errors).toEqual([])
    });

    test('Cancel and Escape add nothing', async ({page}) => {
        const {addButton, editor, errors, read} = await open(page),
              before                            = await read();

        await addButton.click();
        await editor.getByLabel('Name').fill('Cancelled card');
        await editor.locator('.neo-board-card-editor-cancel').click();
        expect((await read()).count).toBe(before.count);

        await addButton.click();
        await editor.getByLabel('Name').fill('Escaped card');
        await page.keyboard.press('Escape');
        await expect(editor).toBeHidden();
        expect((await read()).count).toBe(before.count);
        expect(errors).toEqual([])
    });

    test('the editor Delete button asks the confirmation dialog once, then removes the card', async ({page}) => {
        const {card, editor, errors, read} = await open(page),
              before                       = await read();

        await card('c-01').locator('.neo-board-card-menu-button').click();
        await expect(editor).toBeVisible();

        const deleteButton = editor.locator('.neo-board-card-editor-delete');
        await expect(deleteButton).toBeVisible();
        await deleteButton.click();

        const dialog = page.locator('.neo-dialog').filter({hasText: 'Remove cards'});
        await expect(dialog).toBeVisible();
        expect((await read()).count).toBe(before.count); // nothing removed before the answer

        await dialog.locator('[id*="__confirm-remove-"][id$="__accept"]').click();

        const after = await read();
        expect(after.count).toBe(before.count - 1);
        expect(after.keys).not.toContain('c-01');
        expect(errors).toEqual([])
    });

    test('the Delete key removes the focused card after the dialog, and Cancel keeps it', async ({page}) => {
        const {card, errors, read} = await open(page),
              before               = await read();

        await card('c-02').click();
        await page.keyboard.press('Delete');

        const dialog = page.locator('.neo-dialog').filter({hasText: 'Remove cards'});
        await expect(dialog).toBeVisible();

        await dialog.locator('[id*="__confirm-remove-"][id$="__cancel"]').click();
        await expect(dialog).toBeHidden();
        expect((await read()).count).toBe(before.count);

        await card('c-02').click(); // focus returns to the card before the next key stroke
        await page.keyboard.press('Delete');
        await expect(dialog).toBeVisible();
        await dialog.locator('[id*="__confirm-remove-"][id$="__accept"]').click();

        const after = await read();
        expect(after.count).toBe(before.count - 1);
        expect(after.keys).not.toContain('c-02');
        expect(errors).toEqual([])
    });

    test('captures the Neo Light and Neo Dark screenshots with the controls visible', async ({page}) => {
        for (const [theme, name] of [['neo-theme-neo-light', 'round31-board-light'], ['neo-theme-neo-dark', 'round31-board-dark']]) {
            const {addButton, errors} = await open(page, theme);

            await expect(addButton).toBeVisible();
            await page.screenshot({path: `${SHOTS}/${name}.png`, fullPage: false});
            expect(errors).toEqual([])
        }
    });
});
