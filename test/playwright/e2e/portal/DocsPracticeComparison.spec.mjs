import {createHash}                                      from 'node:crypto';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import path                                              from 'node:path';
import {ensureDocsOutput}                                from '../../util/docsOutput.mjs';
import {expect, test}                                    from '../../fixtures.mjs';

const root = path.resolve(import.meta.dirname, '../../../../docs/output');

test.beforeAll(() => {
    ensureDocsOutput();
    const files      = readdirSync(root, {recursive: true}).map(name => statSync(path.join(root, name))).filter(file => file.isFile()),
          totalBytes = files.reduce((total, file) => total + file.size, 0),
          index      = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'));

    console.log('LESSON_OUTPUT', {totalBytes, classes: index.classes.length, keys: index.practice?.keys?.length || 0})
});

for (const [label, url, title, width, height, theme] of [
    ['store', '/docs-preview/Neo.data.Store/config/pageSize?theme=neo-theme-neo-light', 'pageSize', 1440, 900, 'neo-theme-neo-light'],
    ['grid', '/docs-preview/Neo.grid.Container/config/columns?theme=neo-theme-neo-dark', 'columns', 390, 844, 'neo-theme-neo-dark'],
    ['gridDesk', '/docs/index.html?theme=neo-theme-neo-dark#/reference/Neo.grid.Container/config/columns', 'columns', 1440, 900, 'neo-theme-neo-dark'],
    ['storePhone', '/docs/index.html?theme=neo-theme-neo-light#/reference/Neo.data.Store/config/pageSize', 'pageSize', 390, 844, 'neo-theme-neo-light']
]) {
    test('whole-page reference comparison ' + label, async ({page}) => {
        await page.setViewportSize({width, height});
        await page.goto(url);

        const article = page.locator('.docs-shell .reference-content'),
              present = existsSync(path.join(root, 'practice.json'));

        await expect(article.locator('h1')).toHaveText(title);
        await expect(page.locator('body')).toHaveClass(new RegExp(theme));
        await expect(article.locator('.practice-links')).toHaveCount(present ? 1 : 0);
        await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        });
        const geometry = await article.evaluate(node => ({
                  top         : node.scrollTop, extraWidth: node.scrollWidth - node.clientWidth,
                  scrollHeight: node.scrollHeight, height: node.clientHeight,
                  links       : [...node.querySelectorAll('.practice-links a')].map(a => {
                      const {y, width, height} = a.getBoundingClientRect();
                      return [a.innerText.trim(), y, width, height]
                  })
              })),
              bytes = await page.screenshot({type: 'jpeg', quality: 87, scale: 'css', animations: 'disabled'}),
              chunks = bytes.toString('base64').match(/.{1,4096}/g);

        console.log('LESSON_VIEW', label, JSON.stringify({geometry, sha: createHash('sha256').update(bytes).digest('hex'), count: chunks.length}));
        chunks.forEach((value, i) => console.log('LESSON_FRAME', label, i, value));
        expect(geometry.extraWidth).toBeLessThanOrEqual(1)
    })
}
