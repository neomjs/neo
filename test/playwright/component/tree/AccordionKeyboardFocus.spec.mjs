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
              notifications = tree.getByRole('treeitem', {name: /Notifications/}),
              email         = tree.getByRole('treeitem', {name: /Email/}),
              selectionName = page.locator('.tree-settings-selection-name');

        await page.keyboard.press('Tab');
        await expect(account).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');
        await expect(selectionName).toHaveText('Profile');
        await expect(notifications).toHaveAttribute('aria-expanded', 'false');
        await expect(email).toHaveCount(0);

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

        // Right acts on the focused row (Notifications), not the selected row (Profile), and mounts its children.
        await page.keyboard.press('ArrowRight');
        await expect(notifications).toHaveAttribute('aria-expanded', 'true');
        await expect(notifications).toBeFocused();
        await expect(email).toBeVisible();
        await expect(profile).toHaveAttribute('aria-selected', 'true');
        await expect(selectionName).toHaveText('Profile');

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

        // Left closes the focused open group, actually unmounting Profile; the selected leaf stays selected.
        await page.keyboard.press('ArrowLeft');
        await expect(account).toHaveAttribute('aria-expanded', 'false');
        await expect(account).toBeFocused();
        await expect(profile).toHaveCount(0);
        await expect(selectionName).toHaveText('Profile');

        // Re-expanding the group restores the selected leaf with its selection intact.
        await page.keyboard.press('ArrowRight');
        await expect(account).toHaveAttribute('aria-expanded', 'true');
        await expect(profile).toBeVisible();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // A second Right on the opened Notifications group moves focus and selection into its first child.
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(notifications).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(email).toBeFocused();
        await expect(email).toHaveAttribute('aria-selected', 'true');
        await expect(selectionName).toHaveText('Email')
    });

    test('split focus and selection rows follow the split-row key transitions', async ({page}) => {
        const tree          = page.getByRole('tree'),
              account       = tree.getByRole('treeitem', {name: /Account/}),
              profile       = tree.getByRole('treeitem', {name: /Profile/}),
              password      = tree.getByRole('treeitem', {name: /Password/}),
              twoStep       = tree.getByRole('treeitem', {name: /Two-step sign-in/}),
              notifications = tree.getByRole('treeitem', {name: /Notifications/}),
              privacy       = tree.getByRole('treeitem', {name: /Privacy/}),
              appearance    = tree.getByRole('treeitem', {name: /Appearance/}),
              selectionName = page.locator('.tree-settings-selection-name');

        await page.keyboard.press('Tab');
        await expect(account).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // ArrowDown x 3 moves focus to Two-step sign-in while selection stays on Profile.
        await page.keyboard.press('ArrowDown');
        await expect(profile).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(password).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(twoStep).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');

        // Right acts on the focused row: focus and selection land together on its next sibling.
        await page.keyboard.press('ArrowRight');
        await expect(notifications).toBeFocused();
        await expect(notifications).toHaveAttribute('aria-selected', 'true');
        await expect(profile).not.toHaveAttribute('aria-selected', 'true');
        await expect(selectionName).toHaveText('Notifications');

        // Split focus/selection again: focus moves to Appearance while selection stays on Notifications.
        await page.keyboard.press('ArrowDown');
        await expect(privacy).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(appearance).toBeFocused();
        await expect(notifications).toHaveAttribute('aria-selected', 'true');

        // Left acts on the focused row's previous sibling (Privacy), not on the old selection (Notifications).
        await page.keyboard.press('ArrowLeft');
        await expect(privacy).toBeFocused();
        await expect(privacy).toHaveAttribute('aria-selected', 'true');
        await expect(notifications).not.toHaveAttribute('aria-selected', 'true');
        await expect(selectionName).toHaveText('Privacy')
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
    });

    test('native Right arrows advance every step while the App Worker is busy', async ({page}) => {
        const tree          = page.getByRole('tree'),
              account       = tree.getByRole('treeitem', {name: /Account/}),
              profile       = tree.getByRole('treeitem', {name: /Profile/}),
              notifications = tree.getByRole('treeitem', {name: /Notifications/}),
              quietHours    = tree.getByRole('treeitem', {name: /Quiet hours/}),
              selectionName = page.locator('.tree-settings-selection-name'),
              worker        = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

        await expect(worker).toBeTruthy();
        await page.keyboard.press('Tab');
        await expect(account).toBeFocused();
        await expect(profile).toHaveAttribute('aria-selected', 'true');
        await expect(notifications).toHaveAttribute('aria-expanded', 'false');

        // Queue actual browser key events across a busy App Worker, not synthetic model calls.
        await worker.evaluate(() => {
            setTimeout(() => {
                const end = performance.now() + 150;
                while (performance.now() < end) {}
            }, 0)
        });

        // Account -> Profile -> Password -> Two-step -> Notifications -> open Notifications -> Email -> Mobile push -> Quiet hours.
        for (let i = 0; i < 8; i++) {
            if (i) await page.waitForTimeout(33);
            await page.keyboard.press('ArrowRight')
        }

        await expect(quietHours).toBeFocused();
        await expect(quietHours).toHaveAttribute('aria-selected', 'true');
        await expect(notifications).toHaveAttribute('aria-expanded', 'true');
        await expect(selectionName).toHaveText('Quiet hours')
    })
});
