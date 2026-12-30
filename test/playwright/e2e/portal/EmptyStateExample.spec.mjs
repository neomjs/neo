import {expect, test}     from '../../fixtures.mjs';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';

test.beforeAll(ensureDocsOutput);

for (const host of ['Standalone', 'Portal']) {
    const portal = host === 'Portal';

    test(`${host}: clearing actionText takes the button of the empty state away`, async ({page}) => {
        const errors = [];

        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => message.type() === 'error' && errors.push(message.text()));

        await page.goto(portal ? '/docs/Neo.component.EmptyState' : '/examples/component/emptyState/');
        const stage      = page.locator(portal ? '.class-stage' : '.neo-workbench'),
              emptyState = stage.locator('.neo-empty-state'),
              message    = emptyState.getByText('No recipes match "saffron"', {exact: true});

        await expect(message).toBeVisible({timeout: 45000});
        await expect(emptyState.getByRole('button', {name: 'Clear search', exact: true})).toBeVisible();

        await page.getByRole('textbox', {name: 'actionText', exact: true}).fill('');

        await expect(emptyState.getByRole('button')).toHaveCount(0);
        await expect(message).toBeVisible();
        expect(errors).toEqual([])
    })
}
