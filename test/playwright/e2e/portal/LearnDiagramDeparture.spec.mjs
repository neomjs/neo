import {expect, test} from '../../fixtures.mjs';

const DIAGRAM  = '.neo-mermaid svg:not([aria-roledescription="error"])',
      PAGE_URL = '/apps/portal/index.html#/learn/benefits/body/ApplicationEngine';

/**
 * @summary A reader who leaves Learn before a diagram's style sheet arrives takes the diagram's placeholder with them.
 * When the sheet arrives afterwards, nothing draws into the departed placeholder, and returning renders the diagram.
 *
 * Run: npx playwright test portal/LearnDiagramDeparture -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
test('a diagram whose page is left while its sheet is on the way stays quiet, and is there on return', async ({page}) => {
    const held = [];

    await page.route('**/component/wrapper/Mermaid.css*', route => {held.push(() => route.continue())});

    await page.goto(PAGE_URL);
    await expect.poll(() => held.length, {timeout: 30000}).toBeGreaterThan(0);
    await expect(page.locator('.neo-markdown-component .neo-mermaid').first()).toBeAttached();

    await page.locator('.portal-header-toolbar').getByText('Examples', {exact: true}).click();
    await expect(page.locator('.neo-markdown-component .neo-mermaid')).toHaveCount(0);

    const arrived = page.waitForResponse('**/component/wrapper/Mermaid.css*');

    held.splice(0).forEach(release => release());
    await arrived;

    await page.goBack();
    await expect(page.locator(DIAGRAM).first()).toBeVisible({timeout: 30000})
});
