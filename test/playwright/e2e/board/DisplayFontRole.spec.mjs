import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Verifies the `--neo-font-family-display` role resolves to Mnemosyne's serif stack on
 * display headings, column summaries, and dialog titles while preserving the sans stack on body
 * labels and cards, and matches each theme's sans stack in Neo and Material.
 */

const THEMES = ['neo-theme-neo-light', 'neo-theme-material-light', 'neo-theme-mnemosyne-light'];

/**
 * @summary Routes `neo-config.json` so any tested theme class is admitted by the example.
 * @param {import('@playwright/test').Page} page
 * @param {String} theme
 */
async function admitTheme(page, theme) {
    await page.route('**/neo-config.json', async route => {
        const response = await route.fetch(),
              config   = await response.json();

        config.themes = [...new Set([...(config.themes || []), theme])];
        await route.fulfill({response, json: config})
    })
}

test.describe('Display font family role (--neo-font-family-display)', () => {
    for (const theme of THEMES) {
        test(`salesPipeline applies display and sans roles accurately in ${theme}`, async ({page}) => {
            await admitTheme(page, theme);
            await page.goto(`/examples/board/salesPipeline/index.html?theme=${theme}`);

            const title   = page.locator('.sales-pipeline-title'),
                  summary = page.locator('.neo-board-column-summary').first(),
                  colName = page.locator('.neo-board-column-title').first(),
                  advance = page.locator('.sales-pipeline-advance .neo-button-text'),
                  card    = page.locator('.neo-board-card-title').first();

            await expect(title).toBeVisible({timeout: 30000});
            await expect(summary).not.toBeEmpty();
            await expect(card).toBeVisible();
            await page.evaluate(() => document.fonts.ready);

            const fonts = await page.evaluate(() => ({
                advance: getComputedStyle(document.querySelector('.sales-pipeline-advance .neo-button-text')).fontFamily,
                card   : getComputedStyle(document.querySelector('.neo-board-card-title')).fontFamily,
                colName: getComputedStyle(document.querySelector('.neo-board-column-title')).fontFamily,
                sans   : getComputedStyle(document.querySelector('.sales-pipeline-viewport')).getPropertyValue('--neo-font-family-sans').trim(),
                summary: getComputedStyle(document.querySelector('.neo-board-column-summary')).fontFamily,
                title  : getComputedStyle(document.querySelector('.sales-pipeline-title')).fontFamily
            }));

            if (theme === 'neo-theme-mnemosyne-light') {
                expect(fonts.title).toMatch(/Source Serif 4|Iowan Old Style/);
                expect(fonts.summary).toMatch(/Source Serif 4|Iowan Old Style/);
                expect(fonts.colName).toContain('Source Sans 3');
                expect(fonts.advance).toContain('Source Sans 3');
                expect(fonts.card).toContain('Source Sans 3');
            } else {
                const expectedSans = theme === 'neo-theme-material-light' ? 'Roboto' : 'Source Sans 3';

                expect(fonts.title).toContain(expectedSans);
                expect(fonts.summary).toContain(expectedSans);
                expect(fonts.colName).toContain(expectedSans);
                expect(fonts.advance).toContain(expectedSans);
                expect(fonts.card).toContain(expectedSans);
                expect(fonts.title).toBe(fonts.card);
                expect(fonts.summary).toBe(fonts.colName);
            }
        });

        test(`dialog header applies display role in ${theme}`, async ({page}) => {
            await admitTheme(page, theme);
            await page.goto(`/examples/dialog/index.html?theme=${theme}`);

            const header = page.locator(`.neo-dialog.${theme} .neo-panel-header-text`);

            await expect(header).toBeVisible({timeout: 30000});
            await expect(header).not.toBeEmpty();
            await page.evaluate(() => document.fonts.ready);

            const headerFont = await header.evaluate(el => getComputedStyle(el).fontFamily);

            if (theme === 'neo-theme-mnemosyne-light') {
                expect(headerFont).toMatch(/Source Serif 4|Iowan Old Style/);
            } else {
                const expectedSans = theme === 'neo-theme-material-light' ? 'Roboto' : 'Source Sans 3';

                expect(headerFont).toContain(expectedSans);
            }
        });
    }
});
