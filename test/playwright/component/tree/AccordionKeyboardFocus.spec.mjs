import {expect, test} from '@playwright/test';

/**
 * @summary Native Left/Right in the accordion tree must act on the focused row, not the selected row.
 * The shipped settings accordion exposes the real focus/selection split on a tree with collapsed groups.
 */
test.describe('Neo.tree.Accordion keyboard focus', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/examples/treeAccordion/index.html');
        await expect(page.getByRole('treeitem', {name: /Account/})).toHaveAttribute('tabindex', '0')
    });

    test('Right opens the focused closed group and Left closes the focused open group while selection stays on another row', async ({page}) => {
        const tree          = page.getByRole('tree'),
              account       = tree.getByRole('treeitem', {name: /Account/}),
              profile       = tree.getByRole('treeitem', {name: /Profile/}),
              password      = tree.getByRole('treeitem', {name: /Password/}),
              twoStep       = tree.getByRole('treeitem', {name: /Two-step sign-in/}),
              notifications = tree.getByRole('treeitem', {name: /Notifications/});

        await page.keyboard.press('Tab');
        await expect(account).toBeFocused();

        // Move focus down the visible rows. Up/Down are owned by the Navigator and must not move selection.
        await page.keyboard.press('ArrowDown');
        await expect(profile).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('ArrowDown');
        await expect(password).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(twoStep).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(notifications).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // Right acts on the focused row (Notifications), not the selected row (Profile).
        await page.keyboard.press('ArrowRight');
        await expect(notifications).toHaveAttribute('aria-expanded', 'true');
        await expect(notifications).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // Move focus back to the open Account group; selection still stays on Profile.
        await page.keyboard.press('ArrowUp');
        await expect(twoStep).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(password).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(profile).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(account).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // Left closes the focused open group; the selected leaf stays selected.
        await page.keyboard.press('ArrowLeft');
        await expect(account).toHaveAttribute('aria-expanded', 'false');
        await expect(account).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true')
    });

    test('Right on an expanded group moves to its first child and Left on a child moves to its parent, moving focus and selection together', async ({page}) => {
        const tree    = page.getByRole('tree'),
              account = tree.getByRole('treeitem', {name: /Account/}),
              profile = tree.getByRole('treeitem', {name: /Profile/});

        await page.keyboard.press('Tab');
        await expect(account).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(profile).toBeFocused();

        // Left on a leaf moves to its parent: focus and selection land together.
        await page.keyboard.press('ArrowLeft');
        await expect(account).toBeFocused();
        await expect(account).toHaveAttribute('aria-selected', 'true');

        // Right on an expanded group moves to its first visible child: focus and selection land together.
        await page.keyboard.press('ArrowRight');
        await expect(profile).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true')
    })
});