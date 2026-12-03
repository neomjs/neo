import {expect, test} from '@playwright/test';

const cssRoot = '/dist/development/css/src';

const cssSheets = [
    `${cssRoot}/Global.css`,
    `${cssRoot}/util/HighlightJs.css`,
    `${cssRoot}/util/HighlightJsLineNumbers.css`,
    `${cssRoot}/component/wrapper/MonacoEditor.css`
];

test.describe('Code & editor LTR isolation under RTL documents', () => {
    let initialDir;

    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeVisible();

        for (const url of cssSheets) {
            await page.addStyleTag({url});
        }

        initialDir = await page.evaluate(() => {
            const prev = document.documentElement.getAttribute('dir');
            document.documentElement.dir = 'rtl';
            return prev;
        });
    });

    test.afterEach(async ({page}) => {
        await page.evaluate(prev => {
            if (prev === null) {
                document.documentElement.removeAttribute('dir');
            } else {
                document.documentElement.setAttribute('dir', prev);
            }
        }, initialDir);
    });

    test('pre, inline code, HighlightJs blocks, and Monaco containers stay LTR-isolated', async ({page}) => {
        const result = await page.evaluate(async () => {
            const {default: HighlightJs} = await import('/src/util/HighlightJs.mjs');

            const container = document.createElement('div');
            container.style.cssText = 'position:fixed;inset:20px;width:800px;z-index:1000;';

            const plainPre = document.createElement('pre');
            plainPre.id = 'probe-pre';
            plainPre.textContent = 'const a = 1;';

            const paragraph = document.createElement('p');
            paragraph.textContent = 'Arabic text before ';
            const inlineCode = document.createElement('code');
            inlineCode.id = 'probe-inline-code';
            inlineCode.textContent = 'Neo.toast({msg: "hi"})';
            paragraph.append(inlineCode, ' and after');

            const hljsPre = document.createElement('pre');
            hljsPre.id = 'probe-hljs-pre';
            hljsPre.className = 'hljs';
            const hljsCode = document.createElement('code');
            hljsCode.id = 'probe-hljs-code';
            hljsCode.className = 'javascript hljs';
            hljsCode.innerHTML = await HighlightJs.highlightLine(
                'Neo.toast({\n    msg: "RTL check"\n});',
                'javascript'
            );
            hljsPre.append(hljsCode);

            const monaco = document.createElement('div');
            monaco.id = 'probe-monaco';
            monaco.className = 'neo-monaco-editor';
            monaco.style.cssText = 'width:600px;height:120px;';
            monaco.textContent = 'const editor = true;';

            container.append(plainPre, paragraph, hljsPre, monaco);
            document.body.append(container);

            const readStyle = el => {
                const cs = getComputedStyle(el);
                return {
                    direction  : cs.direction,
                    textAlign  : cs.textAlign,
                    unicodeBidi: cs.unicodeBidi
                };
            };

            const preRect     = hljsPre.getBoundingClientRect();
            const numbersCell = hljsCode.querySelector('td.hljs-ln-numbers');
            const codeCell    = hljsCode.querySelector('td.hljs-ln-code');
            const numbersRect = numbersCell.getBoundingClientRect();
            const codeRect    = codeCell.getBoundingClientRect();

            return {
                docDir     : getComputedStyle(document.documentElement).direction,
                plainPre   : readStyle(plainPre),
                inlineCode : readStyle(inlineCode),
                hljsPre    : readStyle(hljsPre),
                hljsCode   : readStyle(hljsCode),
                monaco     : readStyle(monaco),
                preRect    : {left: preRect.left, right: preRect.right, width: preRect.width},
                numbersRect: {left: numbersRect.left, right: numbersRect.right, width: numbersRect.width},
                codeRect   : {left: codeRect.left, right: codeRect.right, width: codeRect.width}
            };
        });

        expect(result.docDir).toBe('rtl');

        for (const key of ['plainPre', 'inlineCode', 'hljsPre', 'hljsCode', 'monaco']) {
            expect(result[key].direction, `${key} direction`).toBe('ltr');
        }

        for (const key of ['plainPre', 'inlineCode', 'hljsPre', 'hljsCode']) {
            expect(result[key].unicodeBidi, `${key} unicodeBidi`).toBe('isolate');
        }

        // Line-number gutter stays on the physical left, followed by the code column, aligned left (not pushed to right edge)
        expect(result.numbersRect.right).toBeLessThanOrEqual(result.codeRect.left);
        expect(result.numbersRect.left - result.preRect.left).toBeLessThan(8);
        expect(result.preRect.right - result.codeRect.right).toBeGreaterThan(200);
    });
});
