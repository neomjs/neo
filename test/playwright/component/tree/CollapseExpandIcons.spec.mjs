import {expect, test} from '@playwright/test';

/**
 * @summary Verifies `Neo.tree.List` collapse-all and expand-all action icons render unclipped,
 * remain hit-testable above open sticky folder headers (`zIndex: 10000 + level`), and toggle folder state.
 *
 * Run: npx playwright test component/tree/CollapseExpandIcons -c test/playwright/playwright.config.component.mjs --workers=1
 */

const
    TREE_ID = 'tree-collapse-expand-icons',
    DATA    = [
        {id: 'src',    name: 'src',       parentId: null,     isLeaf: false, collapsed: false},
        {id: 'button', name: 'button',    parentId: 'src',    isLeaf: false, collapsed: false},
        {id: 'base',   name: 'Base.mjs',  parentId: 'button', isLeaf: true},
        {id: 'split',  name: 'Split.mjs', parentId: 'button', isLeaf: true},
        {id: 'form',   name: 'form',      parentId: 'src',    isLeaf: false, collapsed: true},
        {id: 'field',  name: 'Base.mjs',  parentId: 'form',   isLeaf: true}
    ];

/**
 * @summary Measures each collapse/expand-all icon box against `.neo-tree-list` and hit-tests its center point.
 * @param {import('@playwright/test').Locator} tree
 * @returns {Promise<Object>}
 */
async function measureActionIcons(tree) {
    return tree.evaluate(node => {
        const treeRect = node.getBoundingClientRect(),
              inspect  = selector => {
                  const item    = node.querySelector(selector),
                        rect    = item.getBoundingClientRect(),
                        cx      = rect.left + rect.width / 2,
                        cy      = rect.top  + rect.height / 2,
                        hitNode = document.elementFromPoint(cx, cy);

                  return {
                      clientWidth : item.clientWidth,
                      scrollWidth : item.scrollWidth,
                      insideBounds: (
                          rect.left   >= treeRect.left   &&
                          rect.right  <= treeRect.right  &&
                          rect.top    >= treeRect.top    &&
                          rect.bottom <= treeRect.bottom
                      ),
                      hitMatchesItem: Boolean(hitNode && (hitNode === item || item.contains(hitNode))),
                      hitClassName  : hitNode?.className ?? null
                  }
              };

        return {
            treeOverflowX: node.scrollWidth - node.clientWidth,
            collapseAll  : inspect('.neo-treelist-collapse-all-icon'),
            expandAll    : inspect('.neo-treelist-expand-all-icon')
        }
    })
}

test.describe('Neo.tree.List collapse/expand-all action icons', () => {
    let componentId;

    test.beforeEach(async ({page}) => {
        componentId = null;
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        componentId = await page.evaluate(data => Neo.worker.App.createNeoInstance({
            height    : 220,
            id        : 'tree-collapse-expand-icons',
            importPath: '../tree/List.mjs',
            ntype     : 'treelist',
            parentId  : 'component-test-viewport',
            store     : {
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
            width: 320
        }).then(result => {
            if (!result.success) {
                throw new Error(`Tree creation failed: ${result.error.message}`)
            }
            return result.id
        }), DATA);

        await expect(page.locator(`#${TREE_ID} .neo-list-item`).first()).toBeVisible()
    });

    test.afterEach(async ({page}) => {
        if (componentId) {
            const result = await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), componentId);
            expect(result.success).toBe(true)
        }
    });

    test('icons fit unclipped above sticky open folders and collapse/expand all folders on click', async ({page}) => {
        const tree        = page.locator(`#${TREE_ID}`),
              collapseBtn = tree.locator('.neo-treelist-collapse-all-icon'),
              expandBtn   = tree.locator('.neo-treelist-expand-all-icon'),
              openFolders = tree.locator('.neo-list-folder.neo-folder-open');

        await expect(openFolders).toHaveCount(2);

        const metrics = await measureActionIcons(tree);

        expect(metrics.treeOverflowX).toBeLessThanOrEqual(0);
        for (const [name, icon] of Object.entries({collapseAll: metrics.collapseAll, expandAll: metrics.expandAll})) {
            expect(icon.scrollWidth,    `${name} has no horizontal overflow`).toBeLessThanOrEqual(icon.clientWidth);
            expect(icon.insideBounds,   `${name} stays inside .neo-tree-list`).toBe(true);
            expect(icon.hitMatchesItem, `${name} is hit-testable above sticky headers (hit: ${icon.hitClassName})`).toBe(true)
        }

        await collapseBtn.click();
        await expect(openFolders).toHaveCount(0);

        await expandBtn.click();
        await expect(openFolders).toHaveCount(3)
    })
});

test.describe('Kitchen Sink Tree card action icons', () => {
    test('render unclipped and clickable in neo-theme-neo-light', async ({page}) => {
        await page.goto('/examples/theme/kitchenSink/index.html?theme=neo-theme-neo-light');

        const tree = page.locator('.neo-kitchen-sink-card .neo-tree-list').first();
        await expect(tree).toBeVisible();
        await tree.scrollIntoViewIfNeeded();

        const metrics = await measureActionIcons(tree);

        expect(metrics.treeOverflowX).toBeLessThanOrEqual(0);
        expect(metrics.collapseAll.scrollWidth).toBeLessThanOrEqual(metrics.collapseAll.clientWidth);
        expect(metrics.collapseAll.insideBounds).toBe(true);
        expect(metrics.collapseAll.hitMatchesItem).toBe(true);
        expect(metrics.expandAll.scrollWidth).toBeLessThanOrEqual(metrics.expandAll.clientWidth);
        expect(metrics.expandAll.insideBounds).toBe(true);
        expect(metrics.expandAll.hitMatchesItem).toBe(true);

        await tree.locator('.neo-treelist-collapse-all-icon').click();
        await expect(tree.locator('.neo-list-folder.neo-folder-open')).toHaveCount(0);

        await tree.locator('.neo-treelist-expand-all-icon').click();
        await expect(tree.locator('.neo-list-folder.neo-folder-open')).toHaveCount(3)
    })
});
