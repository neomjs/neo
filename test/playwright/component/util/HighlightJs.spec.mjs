import {expect, test} from '@playwright/test';

const source = '#!/usr/bin/env node\n/**\n * A multiline comment.\n * @returns {Promise<Boolean>}\n */\n' +
    'const value = `<div class="probe">&amp;</div>\n${true ?\n"yes" : "no"}\nend`;\n\n' +
    'function inspect(input) { return parseInt("42", 10) + /[A-Z]+/.test(input); }\n' +
    'html`<div data-kind="sample">text</div>`;\n';
const cssRoot      = '/dist/development/css';
const commonTokens = Object.fromEntries(['comment', 'meta', 'string', 'keyword', 'doctag', 'ln-numbers']
    .map(token => [token, `.hljs-${token}`]));
const sharedTokens = {
    ...commonTokens,
    plain   : '.hljs-ln-code',
    title   : '.hljs-title:not(.class_)',
    type    : '.hljs-type, .hljs-title.class_',
    number  : '.hljs-number',
    builtin : '.hljs-built_in',
    tag     : '.hljs-tag',
    regexp  : '.hljs-regexp',
    symbol  : '.hljs-bullet',
    code    : '.hljs-code',
    params  : '.hljs-params',
    subst   : '.hljs-subst',
    addition: '.hljs-addition',
    deletion: '.hljs-deletion'
};

for (const theme of ['light', 'dark', 'neo-light', 'neo-dark', 'material-light', 'material-dark', 'standalone-light', 'standalone-dark']) {
    test(`${theme}: rendered tokens, multiline spans and gutter meet AA`, async ({page}, info) => {
        const roleFamily = /^(neo|material)-/.exec(theme)?.[1],
              standalone = theme.startsWith('standalone-');

        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeVisible();

        if (roleFamily) {
            await page.addStyleTag({url: `${cssRoot}/theme-${roleFamily}/Global.css`})
        }

        for (const name of ['HighlightJs', 'HighlightJsLineNumbers']) {
            await page.addStyleTag({url: `${cssRoot}/src/util/${name}.css`});

            if (!standalone) {
                await page.addStyleTag({url: `${cssRoot}/theme-base/util/${name}.css`});

                if (!roleFamily) {
                    await page.addStyleTag({url: `${cssRoot}/theme-${theme}/util/${name}.css`})
                }
            }
        }

        if (theme === 'neo-dark') {
            await page.addStyleTag({url: `${cssRoot}/theme-neo/util/HighlightJs.css`})
        }

        if (standalone) {
            await page.addStyleTag({url: `/resources/lib/highlightjs-custom-${theme.endsWith('light') ? 'github' : 'dark'}-theme.css`})
        }

        await page.evaluate(async ({source, theme}) => {
            const {default: HighlightJs} = await import('/src/util/HighlightJs.mjs');
            const node                   = document.createElement('pre');
            node.id = 'highlight-contrast';
            node.className = `hljs neo-theme-${theme.replace('standalone-', '')}`;
            node.style.cssText = 'position:fixed;inset:20px;z-index:1000;padding:20px';
            node.innerHTML = await HighlightJs.highlightLine(source, 'javascript');

            document.body.append(node)
        }, {source, theme});

        const code = page.locator('#highlight-contrast');
        expect(await code.textContent()).toBe(source);

        if (roleFamily) {
            await code.evaluate(async root => {
                const {default: HighlightJs} = await import('/src/util/HighlightJs.mjs');
                const {default: LineNumbers} = await import('/src/util/HighlightJsLineNumbers.mjs');

                root.insertAdjacentHTML('beforeend', await HighlightJs.highlightLine('- A `sample` with [a link](https://example.com)', 'markdown'));
                // The bundle excludes the Diff grammar. Exercise its styled spans as CSS controls.
                root.insertAdjacentHTML('beforeend', LineNumbers.addLineNumbers(
                    '<span class="hljs-addition">+ new value</span>\n<span class="hljs-deletion">- old value</span>'))
            })
        }

        const readContrast = () => code.evaluate((root, tokens) => {
            // CSSOM can return a role colour in OKLCH. Let the browser resolve it into the sRGB space used here.
            const canvas = document.createElement('canvas'),
                  ctx    = canvas.getContext('2d', {willReadFrequently: true}),
                  rgba   = color => {
                      ctx.clearRect(0, 0, 1, 1);
                      ctx.fillStyle = color;
                      ctx.fillRect(0, 0, 1, 1);

                      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;

                      return [r, g, b, a / 255]
                  };
            const blend = (foreground, background) => foreground.slice(0, 3).map((value, i) =>
                value * (foreground[3] ?? 1) + background[i] * (1 - (foreground[3] ?? 1)));
            const luminance = rgb => rgb.map(value => {
                value /= 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
            }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);

            return Object.entries(tokens).map(([token, selector]) => {
                const nodes = [...root.querySelectorAll(selector)];
                return {token, samples: nodes.map(node => {
                    const ancestors = [];
                    for (let current = node; current; current = current.parentElement) ancestors.unshift(current);
                    const background = ancestors.reduce((color, ancestor) =>
                        blend(rgba(getComputedStyle(ancestor).backgroundColor), color), [255, 255, 255]);
                    const style  = getComputedStyle(node), foreground = blend(rgba(style.color), background);
                    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
                    return {
                        color      : style.color,
                        background,
                        highlighted: Boolean(node.closest('tr.neo-highlighted-line')),
                        ratio      : (values[0] + 0.05) / (values[1] + 0.05)
                    }
                })}
            })
        }, roleFamily ? sharedTokens : commonTokens);

        const normal = await readContrast();
        let highlighted;

        if (theme === 'neo-dark') {
            const releasedColors = {regexp: 'rgb(165, 214, 255)', string: 'rgb(165, 214, 255)', title: 'rgb(210, 168, 255)'};

            for (const [token, color] of Object.entries(releasedColors)) {
                expect(normal.find(entry => entry.token === token).samples.map(sample => sample.color))
                    .toEqual(expect.arrayContaining([color]))
            }
        }

        if (roleFamily) {
            const firstBlock = code.locator('.hljs-ln').first(),
                  control    = firstBlock.locator('.hljs-ln-numbers[data-line-number="10"]'),
                  initial    = await control.evaluate(element => getComputedStyle(element).backgroundColor);

            await code.evaluate(root => {
                const unmarked = root.querySelector('.hljs-ln-numbers[data-line-number="10"]').parentElement;
                // Main's HighlightJS add-on sets the marker on the row containing the first numbered cell.
                for (const number of root.querySelectorAll('.hljs-ln-numbers')) {
                    if (number.parentElement !== unmarked) number.parentElement.classList.add('neo-highlighted-line')
                }
            });
            highlighted = await readContrast();

            const line = firstBlock.locator('.hljs-ln-numbers[data-line-number="6"]'),
                  fill = await line.evaluate(element => getComputedStyle(element).backgroundColor);

            await expect(firstBlock.locator('.hljs-ln-code[data-line-number="6"]')).toHaveCSS('background-color', fill);
            await expect(control).toHaveCSS('background-color', initial);
            expect(fill).not.toBe(initial)
        }

        await info.attach('computed-contrast', {body: JSON.stringify({normal, highlighted}, null, 2), contentType: 'application/json'});
        await code.screenshot({path: info.outputPath(`${theme}.png`)});

        for (const measures of [normal, ...(highlighted ? [highlighted] : [])]) {
            for (const {token, samples} of measures) {
                expect(samples.some(sample => sample.highlighted === (measures === highlighted)), `${theme} renders ${token}`).toBe(true);
                for (const sample of samples) expect(sample.ratio, `${theme} ${token} ${JSON.stringify(sample)}`).toBeGreaterThanOrEqual(4.5)
            }
        }
        for (const line of [2, 3, 4, 5]) {
            await expect(code.locator(`.hljs-ln-code[data-line-number="${line}"] .hljs-comment`).first()).toBeVisible()
        }
        for (const line of [6, 7, 8, 9]) {
            await expect(code.locator(`.hljs-ln-code[data-line-number="${line}"] .hljs-string`).first()).toBeVisible()
        }
        expect(await code.locator('.hljs-ln-n').first().evaluate(node => getComputedStyle(node, '::before').content)).toBe('"1"');
    })
}
