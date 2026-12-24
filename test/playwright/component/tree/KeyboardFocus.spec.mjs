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
    })
});
