import {expect, test} from '@playwright/test';

const
    TREE_ID = 'tree-type-ahead-focus',
    DATA    = [
        {id: 'alpha',  name: 'Alpha',  parentId: null,     isLeaf: true},
        {id: 'folder', name: 'Folder', parentId: null,     isLeaf: false, collapsed: true},
        {id: 'child',  name: 'Child',  parentId: 'folder', isLeaf: true}
    ];

test.describe('Neo.tree.List type-ahead focus', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const result = await page.evaluate(data => Neo.worker.App.createNeoInstance({
            height       : 220,
            id           : 'tree-type-ahead-focus',
            importPath   : '../tree/List.mjs',
            ntype        : 'treelist',
            parentId     : 'component-test-viewport',
            selectOnFocus: true,
            store        : {
                model: {
                    fields: [
                        {name: 'id',        type: 'String'},
                        {name: 'name',      type: 'String'},
                        {name: 'parentId',  type: 'String'},
                        {name: 'isLeaf',    type: 'Boolean'},
                        {name: 'collapsed', type: 'Boolean'}
                    ]
                },
                data
            },
            typeAhead: true,
            width    : 320
        }), DATA);

        if (!result.success) {
            throw new Error(`Tree creation failed: ${result.error.message}`)
        }

        await expect(page.locator(`#${TREE_ID}__alpha`)).toBeVisible();
        await expect.poll(() => page.evaluate(id => document.getElementById(id)?.$navigator?.autoClick, TREE_ID)).toBe(true)
    });

    test.afterEach(async ({page}) => {
        const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), TREE_ID);
        expect(result.success).toBe(true)
    });

    test('selectOnFocus does not activate a collapsed folder during type-ahead', async ({page}) => {
        const
            alpha  = page.locator(`#${TREE_ID}__alpha`),
            child  = page.locator(`#${TREE_ID}__child`),
            folder = page.locator(`#${TREE_ID}__folder`);

        await alpha.click();
        await expect(alpha).toBeFocused();
        await page.keyboard.press('f');

        await expect(folder).toBeFocused();
        await expect(folder).toHaveAttribute('aria-selected', 'true');
        await expect(folder).toHaveAttribute('aria-expanded', 'false');
        await expect(child).toHaveCount(0);
        expect(await page.evaluate(id => document.getElementById(id).$navigator.autoClick, TREE_ID)).toBe(true);

        // Ordinary focus navigation keeps the subscribed selectOnFocus behavior after the override.
        await alpha.focus();
        await folder.focus();
        await expect(folder).toHaveAttribute('aria-expanded', 'true');
        await expect(child).toHaveCount(1)
    })
});
