import {expect, test}     from '../../fixtures.mjs';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';

test.beforeAll(ensureDocsOutput);

for (const host of ['Standalone', 'Portal']) {
    const portal = host === 'Portal';

    test(`${host}: choosing a calendar view skips a disabled choice`, async ({page}) => {
        const errors = [];

        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => message.type() === 'error' && errors.push(message.text()));

        await page.goto(portal ? '/docs/Neo.button.Segmented' : '/examples/button/segmented/');
        const stage = page.locator(portal ? '.class-stage' : '.neo-workbench'),
              group = stage.getByRole('toolbar', {name: 'Calendar view'}),
              week  = group.getByRole('button', {name: 'Week'}),
              year  = group.getByRole('button', {name: 'Year'});

        await expect(week).toHaveAttribute('aria-pressed', 'true', {timeout: 45000});
        await week.click();
        await week.press('ArrowRight');
        await expect(year).toBeFocused();
        await expect(week).toHaveAttribute('aria-pressed', 'true');
        await year.press('Space');
        await expect(year).toHaveAttribute('aria-pressed', 'true');
        expect(errors).toEqual([])
    });

    test(`${host}: format selections survive filtering, including a zero-count choice`, async ({page}) => {
        const errors = [];

        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => message.type() === 'error' && errors.push(message.text()));

        await page.goto(portal ? '/docs/Neo.list.ValuePicker' : '/examples/list/valuePicker/');
        const stage = page.locator(portal ? '.class-stage' : '.neo-workbench'),
              list  = stage.getByRole('listbox'),
              books = list.getByRole('option', {name: 'Books, 5 matches'});

        await expect(list.getByRole('option', {name: 'Guides, 0 matches', selected: true})).toBeVisible({timeout: 45000});
        await books.click();
        await expect(books).toHaveAttribute('aria-selected', 'true');

        const search = page.getByRole('textbox', {name: 'searchValue', exact: true});
        await search.fill('Papers');
        await search.press('Tab');

        await expect(list.getByRole('option', {name: 'Papers, 8 matches'})).toBeVisible();
        await expect(list.getByRole('option')).toHaveCount(3);
        await expect(books).toHaveAttribute('aria-selected', 'true');
        await expect(list.getByRole('option', {name: 'Guides, 0 matches', selected: true})).toBeVisible();
        await books.click();
        await expect(books).toHaveCount(0);
        expect(errors).toEqual([])
    })
}
