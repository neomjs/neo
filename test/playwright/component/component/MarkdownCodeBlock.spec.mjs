import {expect, test} from '@playwright/test';

const jsCode = [
    '// Highlighted JavaScript block',
    'class Agent extends Base {',
    '    greet(name) {',
    '        return "Hello, " + name + " #" + 42;',
    '    }',
    '}'
].join('\n');

const cppCode   = 'int main() { return 0; }';
const plainCode = 'plain-line-without-language-tag';
const longLine  = 'const longStreamingCodeLine = "' + 'NEO_MJS_STREAMING_MARKDOWN_'.repeat(12) + '";';

const sampleMarkdown = [
    '```javascript',
    jsCode,
    '```',
    '',
    '```c++',
    cppCode,
    '```',
    '',
    '```',
    plainCode,
    '```',
    '',
    '```js',
    longLine,
    '```'
].join('\n');

/**
 * @summary Resolves a CSS custom property into its computed RGB color string inside the active theme.
 * @param {import('@playwright/test').Page} page
 * @param {String} tokenName
 * @returns {Promise<String>}
 */
async function resolveThemeColor(page, tokenName) {
    return page.evaluate(name => {
        const probe = document.createElement('span');

        probe.style.color = `var(${name})`;
        document.body.appendChild(probe);

        const resolved = getComputedStyle(probe).color;

        probe.remove();
        return resolved
    }, tokenName)
}

for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
    test(`${theme}: renders code headers, highlights tokens with theme colors, and copies exact source (settled and open)`, async ({page}) => {
        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`test/playwright/component/apps/empty-viewport/index.html?theme=${theme}`);
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        // Spy navigator.clipboard.writeText deterministically in headless Chromium.
        await page.evaluate(() => {
            window.__copiedTexts = [];

            const mockClipboard = {
                writeText: async text => {
                    window.__copiedTexts.push(text)
                }
            };

            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : mockClipboard
            })
        });

        const openStreamingMarkdown = `${sampleMarkdown}\n\n\`\`\`js\nconst streamedLine1 = 1;\nconst partialLine`;

        const id = await page.evaluate(async value => {
            const result = await Neo.worker.App.createNeoInstance({
                importPath: '../component/markdown/Component.mjs',
                ntype     : 'markdown-vdom',
                parentId  : 'component-test-viewport',
                style     : {padding: '24px'},
                value,
                virtualize: false
            });

            if (!result.success) {
                throw new Error(`Component creation failed: ${result.error.message}`)
            }

            return result.id
        }, openStreamingMarkdown);

        try {
            const root   = page.locator(`#${id}`),
                  blocks = root.locator('.neo-md-code-block');

            await expect(blocks).toHaveCount(5);

            // Wait for lazy HighlightJs bundle to color the JavaScript block.
            const jsBlock  = blocks.nth(0),
                  jsCodeEl = jsBlock.locator('code.hljs');

            await expect(jsCodeEl).toBeVisible();
            await expect(jsCodeEl.locator('.hljs-keyword').first()).toBeVisible();
            await expect(jsCodeEl).toHaveText(jsCode);

            // Verify header chrome: language badge present on named fences, omitted on anonymous fence.
            await expect(jsBlock.locator('.neo-md-code-lang')).toHaveText('javascript');
            await expect(jsBlock.locator('.neo-md-code-copy')).toHaveText('Copy');

            const cppBlock = blocks.nth(1);

            await expect(cppBlock.locator('.neo-md-code-lang')).toHaveText('c++');
            await expect(cppBlock.locator('code')).toHaveText(cppCode);
            await expect(cppBlock.locator('code')).not.toHaveClass(/\bhljs\b/);

            const plainBlock = blocks.nth(2);

            await expect(plainBlock.locator('.neo-md-code-lang')).toHaveCount(0);
            await expect(plainBlock.locator('.neo-md-code-copy')).toHaveText('Copy');
            await expect(plainBlock.locator('code')).toHaveText(plainCode);

            // Verify computed token colors match the active theme's --neo-highlight-* tokens and are distinct.
            const [expectedKeyword, expectedString, expectedComment, expectedTitle, expectedType] = await Promise.all([
                resolveThemeColor(page, '--neo-highlight-keyword-color'),
                resolveThemeColor(page, '--neo-highlight-string-color'),
                resolveThemeColor(page, '--neo-highlight-comment-color'),
                resolveThemeColor(page, '--neo-highlight-title-color'),
                resolveThemeColor(page, '--neo-highlight-type-color')
            ]);

            await expect(jsCodeEl.locator('.hljs-keyword').first()).toHaveCSS('color', expectedKeyword);
            await expect(jsCodeEl.locator('.hljs-string').first()).toHaveCSS('color', expectedString);
            await expect(jsCodeEl.locator('.hljs-comment').first()).toHaveCSS('color', expectedComment);
            await expect(jsCodeEl.locator('.hljs-title.function_').first()).toHaveCSS('color', expectedTitle);
            await expect(jsCodeEl.locator('.hljs-title.class_').first()).toHaveCSS('color', expectedType);

            expect(new Set([expectedKeyword, expectedString, expectedComment, expectedTitle, expectedType]).size)
                .toBeGreaterThanOrEqual(3);

            // Click Copy on the settled JavaScript block: writes exact raw source and shows "Copied" feedback.
            const copyBtn = jsBlock.locator('.neo-md-code-copy');

            await copyBtn.click();
            await expect(copyBtn).toHaveText('Copied');
            await expect(copyBtn).toHaveClass(/\bneo-copied\b/);

            expect(await page.evaluate(() => window.__copiedTexts)).toEqual([jsCode]);

            // Click Copy on the anonymous block as well.
            const plainCopyBtn = plainBlock.locator('.neo-md-code-copy');

            await plainCopyBtn.click();
            await expect(plainCopyBtn).toHaveText('Copied');
            expect(await page.evaluate(() => window.__copiedTexts)).toEqual([jsCode, plainCode]);

            // Click Copy on the OPEN streaming block: copies what has arrived so far.
            const openBlock   = blocks.nth(4),
                  openCopyBtn = openBlock.locator('.neo-md-code-copy');

            await expect(openBlock.locator('code.hljs')).toHaveText('const streamedLine1 = 1;\nconst partialLine');
            await openCopyBtn.click();
            await expect(openCopyBtn).toHaveText('Copied');
            expect(await page.evaluate(() => window.__copiedTexts)).toEqual([
                jsCode,
                plainCode,
                'const streamedLine1 = 1;\nconst partialLine'
            ])
        } finally {
            await page.evaluate(componentId => Neo.worker.App.destroyNeoInstance(componentId), id)
        }
    })
}

test('phone viewport (390px): long code lines scroll horizontally inside pre while header stays anchored with zero page overflow', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto('test/playwright/component/apps/empty-viewport/index.html?theme=neo-theme-neo-light');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});

    const id = await page.evaluate(async value => {
        const result = await Neo.worker.App.createNeoInstance({
            importPath: '../component/markdown/Component.mjs',
            ntype     : 'markdown-vdom',
            parentId  : 'component-test-viewport',
            style     : {padding: '16px'},
            value,
            virtualize: false
        });

        if (!result.success) {
            throw new Error(`Component creation failed: ${result.error.message}`)
        }

        return result.id
    }, sampleMarkdown);

    try {
        const root      = page.locator(`#${id}`),
              longBlock = root.locator('.neo-md-code-block').nth(3);

        await expect(longBlock.locator('code.hljs')).toBeVisible();

        const metrics = await page.evaluate(([preSel, hdrSel, btnSel]) => {
            const preEl = document.querySelectorAll(preSel)[3],
                  hdrEl = document.querySelectorAll(hdrSel)[3],
                  btnEl = document.querySelectorAll(btnSel)[3];

            preEl.scrollLeft = 200;

            return {
                docOverflow : document.documentElement.scrollWidth - document.documentElement.clientWidth,
                preScrollW  : preEl.scrollWidth,
                preClientW  : preEl.clientWidth,
                preScrollL  : preEl.scrollLeft,
                headerRight : hdrEl.getBoundingClientRect().right,
                copyBtnRight: btnEl.getBoundingClientRect().right,
                viewportW   : window.innerWidth
            }
        }, ['.neo-md-code', '.neo-md-code-header', '.neo-md-code-copy']);

        expect(metrics.docOverflow).toBeLessThanOrEqual(0);
        expect(metrics.preScrollW).toBeGreaterThan(metrics.preClientW);
        expect(metrics.preScrollL).toBeGreaterThan(0);
        expect(metrics.headerRight).toBeLessThanOrEqual(metrics.viewportW);
        expect(metrics.copyBtnRight).toBeLessThanOrEqual(metrics.headerRight + 1)
    } finally {
        await page.evaluate(componentId => Neo.worker.App.destroyNeoInstance(componentId), id)
    }
});
