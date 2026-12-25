import {expect, test} from '@playwright/test';

/**
 * @summary Native keyboard navigation must use the focused tree item, not the previously selected record.
 * The shipped music library exposes the real App Worker/Main-thread navigation boundary.
 */
test.describe('Neo.tree.List keyboard focus', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/examples/tree/index.html');
        // Rendering can precede Navigator subscription, which establishes the actual roving Tab stop.
        await expect(page.getByRole('treeitem', {name: /The Paper Lanterns/})).toHaveAttribute('tabindex', '0')
    });

    test('Tab entry and Home/End do not make arrows act on an unrelated selection', async ({page}) => {
        const tree    = page.getByRole('tree'),
              lantern = tree.getByRole('treeitem', {name: /The Paper Lanterns/}),
              ferry   = tree.getByRole('treeitem', {name: /Night Ferry/}),
              harbour = tree.getByRole('treeitem', {name: /Harbour Lights/}),
              velvet  = tree.getByRole('treeitem', {name: /Velvet Static/});

        await page.keyboard.press('Tab');
        await expect(lantern).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(ferry).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(harbour).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(ferry).toBeFocused();
        await page.keyboard.press('Home');
        await expect(lantern).toBeFocused();
        await page.keyboard.press('End');
        await expect(velvet).toBeFocused();
        await expect(velvet).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('ArrowRight');
        await expect(velvet).toHaveAttribute('aria-expanded', 'true');
        await expect(velvet).toBeFocused();
        await expect(ferry).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('ArrowRight');
        await expect(tree.getByRole('treeitem', {name: /Signal/})).toBeFocused()
    });

    test('Home and End change the folder that an arrow operates on even with an existing selection', async ({page}) => {
        const tree    = page.getByRole('tree'),
              lantern = tree.getByRole('treeitem', {name: /The Paper Lanterns/}),
              velvet  = tree.getByRole('treeitem', {name: /Velvet Static/});

        await page.keyboard.press('Tab');
        await expect(lantern).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(lantern).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('End');
        await expect(velvet).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(velvet).toHaveAttribute('aria-expanded', 'true');
        await expect(lantern).toHaveAttribute('aria-expanded', 'false');
        await expect(velvet).toBeFocused();
        await page.keyboard.press('Home');
        await expect(lantern).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(lantern).toHaveAttribute('aria-expanded', 'true')
    });

    test('with selection disabled, arrows still move focus and open or close the focused folder', async ({page}) => {
        const tree    = page.getByRole('tree'),
              lantern = tree.getByRole('treeitem', {name: /The Paper Lanterns/}),
              ferry   = tree.getByRole('treeitem', {name: /Night Ferry/}),
              harbour = tree.getByRole('treeitem', {name: /Harbour Lights/});

        const checkbox = page.locator('.neo-checkboxfield').filter({hasText: 'disableSelection'}).getByRole('checkbox');

        await checkbox.focus();
        await page.keyboard.press('Space');
        await expect(checkbox).toBeChecked();
        await lantern.focus();
        await page.keyboard.press('ArrowDown');
        await expect(ferry).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(harbour).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(ferry).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(ferry).toHaveAttribute('aria-expanded', 'false');
        await expect(ferry).toBeFocused();
        await expect(tree.locator('[aria-selected="true"]')).toHaveCount(0)
    });

    test('eight native arrows advance eight items while the App Worker is busy', async ({page}) => {
        const tree    = page.getByRole('tree'),
              tide    = tree.getByRole('treeitem', {name: /Low Tide/}),
              mira    = tree.getByRole('treeitem', {name: /Mira Okafor/}),
              harbour = tree.getByRole('treeitem', {name: /Harbour Lights/}),
              hours   = tree.getByRole('treeitem', {name: /Small Hours/}),
              worker  = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

        await expect(worker).toBeTruthy();
        await tide.click();
        await expect(tide).toHaveAttribute('aria-expanded', 'true');
        await mira.click();
        await expect(mira).toHaveAttribute('aria-expanded', 'true');
        await harbour.click();
        await expect(harbour).toBeFocused();

        // Queue actual browser key events across a busy App Worker, not synthetic model calls.
        await worker.evaluate(() => {
            setTimeout(() => {
                const end = performance.now() + 150;
                while (performance.now() < end) {}
            }, 0)
        });

        for (let i = 0; i < 8; i++) {
            if (i) await page.waitForTimeout(33);
            await page.keyboard.press('ArrowDown')
        }

        await expect(hours).toBeFocused()
    });

    test('a native Home focus jump starts a new arrow sequence while the App Worker is busy', async ({page}) => {
        const tree    = page.getByRole('tree'),
              lantern = tree.getByRole('treeitem', {name: /The Paper Lanterns/}),
              ferry   = tree.getByRole('treeitem', {name: /Night Ferry/}),
              harbour = tree.getByRole('treeitem', {name: /Harbour Lights/}),
              worker  = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

        await expect(worker).toBeTruthy();
        await harbour.click();
        await expect(harbour).toBeFocused();

        await worker.evaluate(() => {
            setTimeout(() => {
                const end = performance.now() + 400;
                while (performance.now() < end) {}
            }, 0)
        });

        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Home');
        await expect(lantern).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(ferry).toBeFocused()
    })
});
