import {expect, test} from '@playwright/test';

/**
 * @summary Exercises the public CommandPalette through the two apps that ship it, including the
 * owner's command handlers, live search feedback, keyboard navigation and focus restoration.
 */
test.describe('Neo.dialog.CommandPalette', () => {
    test('Workstation filters and runs commands, and keeps search focused for unavailable results', async ({page}) => {
        await page.goto('/apps/workstation/index.html');

        const opener  = page.getByRole('button', {name: 'Start tour', exact: true}),
              palette = page.locator('.neo-command-palette'),
              search  = palette.getByRole('combobox', {name: 'Search commands'}),
              choices = palette.getByRole('listbox', {name: 'Commands'});

        await opener.focus();
        await opener.press('Alt+Shift+K');
        await expect(search).toBeFocused();
        await expect(choices).toBeVisible();
        await expect(search).toHaveAttribute('aria-controls', await choices.getAttribute('id'));
        await search.fill('planning');
        await palette.getByRole('option', {name: 'Show planning'}).click();
        await expect(page.locator('.workstation-pane-board')).toBeVisible();
        await expect(opener).toBeFocused();

        await opener.press('Alt+Shift+K');
        const paletteId = await palette.getAttribute('id');

        await page.evaluate(id => Neo.worker.App.setConfigs({id, query: 'operations'}), paletteId);
        await expect(search).toHaveValue('operations');
        await search.press('ArrowDown');
        const operations = palette.getByRole('option', {name: 'Show operations'});

        await expect(search).toHaveAttribute('aria-activedescendant', await operations.getAttribute('id'));
        await search.press('Enter');
        await expect(page.getByRole('tab', {name: '100k Matrix'})).toBeVisible();
        await expect(opener).toBeFocused();

        await opener.press('Alt+Shift+K');
        await search.press('ArrowDown');
        await expect(search).toHaveAttribute('aria-activedescendant', /neo-/);
        await search.fill('no matching palette action');
        await expect(palette.getByRole('status')).toHaveText('No matching commands');
        await expect(search).not.toHaveAttribute('aria-activedescendant', /./);
        await search.press('Enter');
        await expect(search).toBeFocused();

        await page.evaluate(id => Neo.worker.App.setConfigs({
            id,
            query   : '',
            commands: [{id: 'unavailable', name: 'Unavailable plan', handler: 'onShowPlanning', available: false}]
        }), await palette.getAttribute('id'));

        const unavailable = palette.getByRole('option', {name: 'Unavailable plan (unavailable)'});

        await expect(unavailable).toBeVisible();
        await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
        await search.press('ArrowDown');
        await search.press('Enter');
        await expect(search).toBeFocused();
        await expect(page.locator('.workstation-pane-board')).toHaveCount(0);
        await search.press('Escape');
        await expect(palette).toBeHidden();
        await expect(opener).toBeFocused()
    });

    test('Web Desktop changes scheme through its command and reopens with that scheme', async ({page}) => {
        await page.goto('/apps/webdesktop/index.html');
        await page.getByText('Alex Morgan', {exact: true}).click();

        const opener  = page.getByRole('button', {name: 'Commands', exact: true}),
              palette = page.locator('.neo-command-palette'),
              search  = palette.getByRole('combobox', {name: 'Search commands'}),
              theme   = /neo-theme-neo-(light|dark)/;

        await opener.click();
        await expect(search).toBeFocused();
        await expect(palette).toHaveClass(theme);
        const before = (await palette.getAttribute('class')).match(theme)[0];

        await search.fill('theme');
        await search.press('ArrowDown');
        const command = palette.getByRole('option', {name: 'Switch theme'});

        await expect(search).toHaveAttribute('aria-activedescendant', await command.getAttribute('id'));
        await search.press('Enter');
        await expect(opener).toBeFocused();

        await opener.click();
        await expect(palette).toHaveClass(theme);
        await expect(palette).not.toHaveClass(new RegExp(before));
        await expect(search).toBeFocused();
        await search.press('Escape');
        await expect(opener).toBeFocused()
    });
});
