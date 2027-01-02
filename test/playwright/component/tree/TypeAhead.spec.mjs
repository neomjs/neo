import {expect, test} from '@playwright/test';

const
    treeId = 'tree-type-ahead-focus',
    data   = [
        {id: 'alpha',  name: 'Alpha',  parentId: null,     isLeaf: true},
        {id: 'beta',   name: 'Beta',   parentId: null,     isLeaf: true},
        {id: 'folder', name: 'Folder', parentId: null,     isLeaf: false, collapsed: true},
        {id: 'child',  name: 'Child',  parentId: 'folder', isLeaf: true}
    ];

/**
 * @param {import('@playwright/test').Page} page
 * @param {Object} [config]
 */
async function createTree(page, config={}) {
    const result = await page.evaluate(({config, data, treeId}) => Neo.worker.App.createNeoInstance({
        height       : 220,
        id           : treeId,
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
        width    : 320,
        ...config
    }), {config, data, treeId});

    if (!result.success) {
        throw new Error(`Tree creation failed: ${result.error.message}`)
    }

    await expect(page.locator(`#${treeId}__alpha`)).toBeVisible();
    await expect.poll(() => page.evaluate(id => document.getElementById(id)?.$navigator?.autoClick, treeId)).toBe(true)
}

test.describe('Neo.tree.List type-ahead focus', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), treeId);
        expect(result.success).toBe(true)
    });

    test('selectOnFocus does not activate a collapsed folder during type-ahead', async ({page}) => {
        await createTree(page);

        const
            alpha  = page.locator(`#${treeId}__alpha`),
            child  = page.locator(`#${treeId}__child`),
            folder = page.locator(`#${treeId}__folder`);

        await alpha.click();
        await expect(alpha).toBeFocused();
        await page.keyboard.press('f');

        await expect(folder).toBeFocused();
        await expect(folder).toHaveAttribute('aria-selected', 'true');
        await expect(folder).toHaveAttribute('aria-expanded', 'false');
        await expect(child).toHaveCount(0);
        expect(await page.evaluate(id => document.getElementById(id).$navigator.autoClick, treeId)).toBe(true);

        // Ordinary focus navigation keeps the subscribed selectOnFocus behavior after the override.
        await alpha.focus();
        await folder.focus();
        await expect(folder).toHaveAttribute('aria-expanded', 'true');
        await expect(child).toHaveCount(1)
    });

    test('disableSelection moves focus without selecting', async ({page}) => {
        await createTree(page, {disableSelection: true});

        const
            alpha  = page.locator(`#${treeId}__alpha`),
            folder = page.locator(`#${treeId}__folder`);

        await alpha.click();
        await expect(alpha).toBeFocused();
        await expect(alpha).not.toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('f');

        await expect(folder).toBeFocused();
        await expect(folder).not.toHaveAttribute('aria-selected', 'true');
        await expect(folder).toHaveAttribute('aria-expanded', 'false')
    });

    test('pointer item clicks clear the pending prefix', async ({page}) => {
        await createTree(page, {typeAheadTimeout: 10000});

        const
            alpha  = page.locator(`#${treeId}__alpha`),
            beta   = page.locator(`#${treeId}__beta`),
            folder = page.locator(`#${treeId}__folder`);

        await alpha.click();
        await page.keyboard.press('f');
        await expect(folder).toBeFocused();

        await alpha.click();
        await page.keyboard.press('b');
        await expect(beta).toBeFocused()
    })
});
