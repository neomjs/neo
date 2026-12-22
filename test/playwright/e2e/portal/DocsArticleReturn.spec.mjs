import {createHash}       from 'node:crypto';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

test.beforeAll(ensureDocsOutput);

for (const [label, url, width, height, theme] of [
    ['portal', '/docs-preview/Neo.grid.Container?theme=neo-theme-neo-light', 1440, 900, 'neo-theme-neo-light'],
    ['phone', '/docs/index.html?theme=neo-theme-neo-dark#/reference/Neo.grid.Container', 390, 844, 'neo-theme-neo-dark']
]) {
    test(`record the whole public Grid reference after Back in ${label}`, async ({page}) => {
        await page.setViewportSize({width, height});
        await page.goto(url);

        const article = page.locator('.docs-shell .reference-content'),
              heading = article.locator('h1'),
              link    = article.locator('.member-card-head a').filter({hasText: /^rowHeight$/}),
              offset  = () => article.evaluate(node => node.scrollTop);

        await expect(heading).toHaveText('Neo.grid.Container');
        await expect(page.locator('body')).toHaveClass(new RegExp(theme));
        await page.evaluate(() => document.fonts.ready);
        await link.evaluate(node => node.scrollIntoView({block: 'center'}));
        await expect(link).toBeInViewport();
        const before = await offset();
        expect(before).toBeGreaterThan(200);
        await link.click();
        await expect(heading).toHaveText('rowHeight');
        await expect.poll(offset).toBe(0);
        await page.goBack();
        await expect(heading).toHaveText('Neo.grid.Container');
        await link.waitFor({state: 'attached'});
        await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        });

        const bytes  = await page.screenshot({type: 'jpeg', quality: 91, animations: 'disabled'}),
              after  = await offset(),
              rect   = await link.boundingBox(),
              sha    = createHash('sha256').update(bytes).digest('hex'),
              image  = bytes.toString('base64'),
              chunks = image.match(/.{1,4096}/g);

        console.log('GRID_REPORT', label, JSON.stringify({width, height, before, after, rect, sha, chunks: chunks.length}));
        chunks.forEach((chunk, index) => console.log('GRID_IMAGE', label, index, chunk))
    })
}
