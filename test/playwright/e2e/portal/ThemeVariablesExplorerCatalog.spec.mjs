
import {expect, test} from '../../fixtures.mjs';
import {selectBuild}  from '../utils/portalExamplesCatalog.mjs';

const
    PORTAL = '/apps/portal/index.html',
    RECORD = 'theme-variables-explorer',
    IMAGE  = 'theme-variables-explorer-14.jpg';
    
test.describe('Theme Variables Explorer catalog integration', () => {
    test('the Explorer is listed in Components with its cover and correct launch destination', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${PORTAL}#/examples`);
        await selectBuild(page, 'Dev mode');

        const components = page.locator('.portal-examples-sidebar nav.portal-examples-group-index-list')
            .getByRole('link', {name: /^More components, /});

        await expect(components).toBeVisible();
        await components.click();

        const card = page.locator(`.portal-examples-group-page:visible .portal-examples-list [data-record-id="${RECORD}"]`);

        await expect(card).toBeVisible();
        await expect(card.getByRole('link', {name: 'Theme Variables Explorer', exact: true}))
            .toHaveAttribute('href', 'https://neomjs.com/examples/theme/variables/index.html?theme=neo-theme-neo-dark');

        await expect.poll(async () => card.locator('.preview-image').evaluate(node =>
            getComputedStyle(node).backgroundImage
        )).toContain(IMAGE);
    });
});
