import {expect, test}     from '../../fixtures.mjs';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';

test.beforeAll(ensureDocsOutput);

for (const host of ['Standalone', 'Portal']) {
    const portal = host === 'Portal';

    test(`${host}: typing another icon class swaps the icon`, async ({page}) => {
        const errors = [];

        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => message.type() === 'error' && errors.push(message.text()));

        await page.goto(portal ? '/docs/Neo.component.Icon' : '/examples/component/icon/');
        const stage = page.locator(portal ? '.class-stage' : '.neo-workbench'),
              icon  = stage.locator('i.neo-icon');

        await expect(icon).toHaveClass(/fa-house/, {timeout: 45000});

        const field = page.getByRole('textbox', {name: 'cellIconCls', exact: true});
        await field.fill('fa fa-heart');
        await field.press('Tab');

        await expect(icon).toHaveClass(/fa-heart/);
        await expect(icon).not.toHaveClass(/fa-house/);
        expect(errors).toEqual([])
    })
}
