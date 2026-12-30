import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The hiring pipeline example with the opt-in creation and removal controls enabled at runtime: a column's
 * add button opens the shared editor on a draft (Save adds one card, Cancel and Escape add none), and the editor's
 * Delete button and the Delete key ask the built-in confirmation dialog before removing the focused card.
 *
 * Gestures are real pointer and key input; the records and the board are read in the App Worker. Focus is asserted
 * with toBeFocused(), never through the board's own focusedKey note.
 *
 * Run: npm run test-e2e -- test/playwright/e2e/board/CardAddRemove.spec.mjs
 */
const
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

        // Real focus, not just the board's focusedKey note — the new card is the active element
        await expect(page.locator(`[id="${(await read()).id}__card__${added.id}"]`)).toBeFocused();
        expect(errors).toEqual([])
    });

    test('Save under a filter that hides the new card returns the focus to the add button', async ({page}) => {
        const {addButton, editor, errors, read} = await open(page),
              before                            = await read();

        // The active filter hides every card, so the saved card has no rendered card to receive the focus
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            board.store.filters = [{property: 'title', operator: '===', value: 'NoMatch'}]
        });

        await expect(addButton).toBeVisible();
        await addButton.click();

        await expect(editor).toBeVisible();
        await editor.getByLabel('Name').fill('E2E hidden candidate');
        await editor.locator('.neo-board-card-editor-save').click();
        await expect(editor).toBeHidden();

        // The record is in the store (unfiltered count grows), the filter only hides its card
        const after = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            return {
                count  : board.store.allItems?.getCount() ?? board.store.getCount(),
                visible: board.store.getCount()
            }
        });

        expect(after.count).toBe(before.count + 1);
        expect(after.visible).toBe(0);

        // No card to hand the focus to: the default chain returns it to the opener, like after Cancel
        await expect(addButton).toBeFocused();
        expect(errors).toEqual([])
    });

    test('Cancel, Escape and the header X add nothing and return the focus to the add button', async ({page}) => {
        const {addButton, editor, errors, read} = await open(page),
              before                            = await read();

        await addButton.click();
        await editor.getByLabel('Name').fill('Cancelled card');
        await editor.locator('.neo-board-card-editor-cancel').click();
        await expect(editor).toBeHidden();
        expect((await read()).count).toBe(before.count);
        await expect(addButton).toBeFocused(); // Cancel returns the focus to the opener

        await addButton.click();
        await editor.getByLabel('Name').fill('Escaped card');
        await page.keyboard.press('Escape');
        await expect(editor).toBeHidden();
        expect((await read()).count).toBe(before.count);
        await expect(addButton).toBeFocused(); // Escape does the same

        await addButton.click();
        await editor.getByLabel('Name').fill('X-card');
        await editor.locator('button[aria-label="close"]').click();
        await expect(editor).toBeHidden();
        expect((await read()).count).toBe(before.count);
        await expect(addButton).toBeFocused(); // the header X must not strand the focus on body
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
        // The editor closes after the card is gone; the focus must land on the neighbour, not on body
        await expect(card('c-02')).toBeFocused();
        expect(errors).toEqual([])
    });

    test('deleting the last visible card from the editor hands focus to the add button', async ({page}) => {
        const {card, editor, errors, read} = await open(page),
              {id}                         = await read(),
              addButton                    = page.locator(`[id="${id}__col__applied__add"]`);

        // Filter the store down to one visible card: the deletion leaves no survivor anywhere
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            board.store.filters = [{property: 'id', operator: '===', value: 'c-01'}]
        });

        await card('c-01').locator('.neo-board-card-menu-button').click();
        await expect(editor).toBeVisible();

        await editor.locator('.neo-board-card-editor-delete').click();

        const dialog = page.locator('.neo-dialog').filter({hasText: 'Remove cards'});
        await expect(dialog).toBeVisible();
        await dialog.locator('[id*="__confirm-remove-"][id$="__accept"]').click();
        await expect(dialog).toBeHidden();
        await expect(editor).toBeHidden();

        expect((await read()).keys).not.toContain('c-01');
        await expect(addButton).toBeFocused(); // no survivor: the emptied column's add button takes the focus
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

    test('a full column under wipPolicy block refuses the add in the editor', async ({page}) => {
        const {addButton, editor, errors, read} = await open(page),
              before                            = await read();

        // Fill the applied column to its limit at runtime
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            board.wipPolicy = 'block';
            board.getColumn('applied').wipLimit = board.getStatusTotal('applied');
        });

        await addButton.click();
        await editor.getByLabel('Name').fill('Refused candidate');
        await editor.locator('.neo-board-card-editor-save').click();

        await expect(editor.locator('.neo-board-card-editor-refusal')).toBeVisible();
        expect((await read()).count).toBe(before.count); // the refused add wrote nothing
        expect(errors).toEqual([])
    });

    test('a key that exists already is refused and fires no cardAdd', async ({page}) => {
        const {errors, read} = await open(page),
              before         = await read();

        const result = await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            let fired = 0;
            board.on('cardAdd', () => fired++);

            const outcome = board.addCard({status: 'applied', fields: {id: 'c-01', title: 'Dupe'}});

            return {fired, message: outcome?.message ?? null, status: outcome?.status ?? null}
        });

        expect(result.status).toBe('refused');
        expect(result.fired).toBe(0);
        expect((await read()).count).toBe(before.count);
        expect(errors).toEqual([])
    });

    test('removing the focused card leaves the real focus on a neighbour', async ({page}) => {
        const {card, errors, read} = await open(page),
              before               = await read();

        await card('c-02').click();
        await page.keyboard.press('Delete');

        const dialog = page.locator('.neo-dialog').filter({hasText: 'Remove cards'});
        await expect(dialog).toBeVisible();
        await dialog.locator('[id*="__confirm-remove-"][id$="__accept"]').click();
        await expect(dialog).toBeHidden();

        expect((await read()).count).toBe(before.count - 1);

        // Not nowhere and not the board: a card holds the real focus
        const focusedId = await page.evaluate(() => document.activeElement?.id ?? null);
        expect(focusedId).toContain('__card__');
        expect(errors).toEqual([])
    });

    test('removeCard from code does not steal the focus while the user types', async ({page}) => {
        const {card, editor, errors} = await open(page);

        await card('c-01').locator('.neo-board-card-menu-button').click();
        await expect(editor).toBeVisible();

        const nameField = editor.getByLabel('Name');
        await nameField.click();

        // The app removes a different card while the user types in the editor field
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(() => {
            const board = [...globalThis.Neo.manager.Instance.items.values()].find(instance => instance.className === 'Neo.board.Container');

            board.removeCard('c-24');
        });

        await expect(nameField).toBeFocused();
        expect(errors).toEqual([])
    });

    test('Escape answers the question and the next Delete asks a fresh one', async ({page}) => {
        const {card, errors, read} = await open(page),
              before               = await read();

        await card('c-03').click();
        await page.keyboard.press('Delete');

        const dialog = page.locator('.neo-dialog').filter({hasText: 'Remove cards'});
        await expect(dialog).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect((await read()).count).toBe(before.count); // Escape answered false, nothing removed

        // The settled question is gone: the next Delete asks a fresh one
        await card('c-03').click();
        await page.keyboard.press('Delete');
        await expect(dialog).toBeVisible();
        await dialog.locator('[id*="__confirm-remove-"][id$="__cancel"]').click();
        await expect(dialog).toBeHidden();
        expect((await read()).count).toBe(before.count);
        expect(errors).toEqual([])
    });

    test('a folded column hides its add button and unfolding shows it again', async ({page}) => {
        const {addButton, errors, read} = await open(page),
              {id}                      = await read(),
              collapse                  = page.locator(`[id="${id}__col__applied__collapse"]`);

        await expect(addButton).toBeVisible();

        await collapse.click();
        await expect(addButton).toBeHidden();

        await collapse.click();
        await expect(addButton).toBeVisible();
        expect(errors).toEqual([])
    });
});
